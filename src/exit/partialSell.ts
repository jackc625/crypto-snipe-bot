import { Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { tryAcquireSellLock, releaseSellLock, type SellLockRelease } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, createNonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import {
    insertTrade,
    upsertExitState,
    getExitState,
    deleteExitState,
    updateTradeBlockById,
    markExitAttemptReorgedOut,
    hasUnresolvedExitAttempt,
    recordLandedExitSell,
} from '../infra/db/index.ts';
import type { FinalityHandler, FinalityOutcome, InclusionInfo } from '../submission/mev/types.ts';
import { sendTxWithRetry } from '../submission/txManager.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { asTradeId, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';
import { nonceLockOptsForExit, SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import { type PartialTier, tierTargetKey, exitConfig } from './config.ts';
import { attemptCreatedBlock, ExitAttemptRecorder } from './attemptRecorder.ts';
import { type ExitStateData, type ExitStateRow, stateRef, serializeExitState, deserializeExitState } from './strategyMath.ts';
import { buildV2SellTx, buildV3SellTx, takeoverInput, ExitPreemptedByAntiRug, ensureApproval } from './sellTx.ts';
import { monitorClosed, persistMonitorState, recordIntentSell } from './liveState.ts';
import {
    reorgedSellState,
    settleReorgedSell,
    sellRowForRemoval,
    removedRowText,
    logRemovedSellRow,
    deleteRemovedSellRow,
    restoreHeldOrAlert,
} from './reorg.ts';
import { routineSellFloor, routineSellNotSent, sellQuoteUsable } from './sellFloor.ts';
import { dustThresholdFor, landedSaleEndsFailures, teardownGenuineClose, beginPendingClose } from './positionMemory.ts';
import { rearmPollOrAlert } from './nonClosing.ts';
import { watchExitAttempt } from './attempts.ts';

/**
 * Execute a partial sell for one or more tiers combined.
 * Per D-07: percentage of ORIGINAL buy amount.
 * Per D-08: combined into single TX for gap sells.
 * Per D-09: same V2/V3 sell path with reduced amount.
 * Per D-10: recorded as 'partial_sell' trade row.
 * Per D-11: high-water mark NOT reset after partial sell.
 * Routes through sendTxWithRetry for MEV protection.
 * On failure: logs warning, does NOT kill the exit monitor (Pitfall 6).
 */
export async function executePartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): Promise<boolean> {
    // AUD-EXIT-014 (OD-45, D-03): the partial sell's nonce-lock ticket. An anti-rug exit of the same
    // token promotes it (requestAntiRugUpgrade): each locked body reads the flag as its first
    // statement and, when set, returns without signing; the partial then resolves false (nothing
    // sold, no tier completed, no failure recorded) and the anti-rug dispatch, handed the sell lock,
    // sells the position.
    const ticket = createNonceLockTicket();
    if (!tryAcquireSellLock(ctx.chain.name, tokenAddress, { ticket, holder: 'partial-sell' })) {
        ctx.log.info({ token: tokenAddress }, 'Sell lock held, skipping partial sell this cycle');
        return false;
    }
    let yielded = false;
    const yieldToAntiRug = (stage: string): false => {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), stage, op: 'exit.partial.yielded-to-antirug' },
            'Partial sell yields to an anti-rug exit of the same token: nothing signed',
        );
        return false;
    };

    // AUD-TX-031 (OD-54, D-04; REORG-REVIEW-01): the partial sell's inclusion is provisional. Its
    // re-check at the chain's confirmation depth calls this repair: a relanded sell updates its row's
    // block; a reorged-out sell changes nothing while it could still land (its row stays and its
    // tiers stay completed, so the tier is never sold twice), and once it can no longer land its
    // partial_sell row is removed (every column logged and named in the one alert first) and its
    // tiers are reopened in memory and in exit_state, so the poll can sell them again. It never takes
    // the nonce lock (it signs nothing).
    const ref = stateRef(state);
    const tierIndices = tiers.map((t) => t.index);
    let partialRowId: number | null = null;
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the partial sell's exit attempt (recorded before its first send).
    let partialRec: ExitAttemptRecorder | null = null;
    let partialDeadlineSec: number | null = null;
    let partialRowSettled!: () => void;
    const partialRowReady = new Promise<void>((r) => (partialRowSettled = r));
    // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): a partial sell that left the wallet at or below dust closed the
    // position; its exit_state row (the restart state, read here as `closeSaved`) is kept until the sell is
    // final at the confirmation depth, as a full sell's close (AUD-EXIT-020, D-36).
    let partialClosePending = false;
    let closeSaved: ExitStateRow | undefined;
    const onPartialFinality: FinalityHandler = async (outcome, info) => {
        await Promise.race([
            partialRowReady,
            new Promise<void>((r) => {
                const t = setTimeout(r, 120_000);
                if (t.unref) t.unref();
            }),
        ]);
        if (outcome.kind === 'final') {
            if (!partialClosePending || ref.kind !== 'trade') return;
            partialClosePending = false;
            const heldAtDepth: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
            if (heldAtDepth <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
                deleteExitState.run(ref.tradeId);
                ctx.log.info(
                    { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, op: 'exit.partial.final-teardown' },
                    'The partial sell that closed the position is final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
                );
                return;
            }
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: heldAtDepth.toString(), op: 'exit.partial.held-at-depth' },
                'The partial sell that closed the position is final, but the re-read balance is above dust: the position is restored as held',
            );
            await restoreHeldOrAlert(ctx, ref, tokenAddress, 'held-at-depth', closeSaved);
            return;
        }
        await repairPartialAfterReorg(outcome, info);
        if (!partialClosePending || outcome.kind === 'relanded') return;
        // A reorg of the sell that closed the position: the balance decides. Still at or below dust, the close
        // stays pending (the sell may land again); above it (or unreadable), the position is restored as held.
        let held = -1n;
        try {
            held = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.reorg-balance-failed' },
                'Could not re-read the balance after a reorg of the partial sell that closed the position: restoring it as held (fail safe)',
            );
        }
        if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;
        partialClosePending = false;
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', closeSaved);
    };
    const repairPartialAfterReorg = async (outcome: Exclude<FinalityOutcome, { kind: 'final' }>, info: InclusionInfo): Promise<void> => {
        if (partialRowId === null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, outcome: outcome.kind, op: 'exit.partial.reorged-unbound' },
                'Partial sell inclusion changed after a reorg, but the partial sell wrote no row; nothing to repair',
            );
            return;
        }
        const rowId = partialRowId;
        if (outcome.kind === 'relanded') {
            updateTradeBlockById.run(outcome.blockNumber, rowId);
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), rowId, hash: info.hash, block: outcome.blockNumber, op: 'exit.partial.relanded' },
                'Partial sell relanded in another block after a reorg',
            );
            return;
        }
        const deadlineSec = partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        let settled = await reorgedSellState(ctx, outcome, info, deadlineSec);
        if (settled === 'can-land') {
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    lastTargetBlock: info.lastTargetBlock,
                    op: 'exit.partial.reorged-pending',
                },
                'Partial sell reorged out, but it could still land: its row and completed tiers stay until it lands again or can no longer land',
            );
            settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        }
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, rowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    block: r?.blockNumber ?? null,
                    op: 'exit.partial.relanded-after-reorg',
                },
                'The reorged-out partial sell landed again; its row and tiers stay',
            );
            return;
        }
        const row = await sellRowForRemoval(ctx, rowId);
        if (!row) return;
        logRemovedSellRow(ctx, row, 'reorged-out', info.hash);
        if (partialRec?.id != null) markExitAttemptReorgedOut(partialRec.id, { hash: info.hash });
        const labels = tiers.map((t) => `${t.tier.multiple}x:${t.tier.percent}%`).join('+');
        alertNoWait(
            ctx,
            `*[REORG]* \`${tokenAddress}\` partial sell (${labels}) was reorged out of the chain and can no longer land: ${removedRowText(row)}; the take-profit target(s) can be sold again.`,
        );
        deleteRemovedSellRow(ctx, row);
        for (const i of tierIndices) state.completedTierIndices.delete(i);
        const stored = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;
        if (stored) {
            const fresh = deserializeExitState(stored);
            for (const i of tierIndices) fresh.completedTierIndices.delete(i);
            upsertExitState.run(serializeExitState(fresh));
        }
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), tiers: tierIndices, stored: stored !== undefined, op: 'exit.partial.reorged-tiers-reopened' },
            'Reorged-out partial sell: its tiers are reopened',
        );
    };

    try {
        // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a partial sell dispatched by a monitor whose position was
        // closed before it got the sell lock does nothing (no balance read, no sale, no write).
        if (monitorClosed(state)) {
            ctx.log.info(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.closed-skip' },
                'Partial sell dropped: its position was closed after it was dispatched',
            );
            return false;
        }
        // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): while an exit attempt of this position is unresolved (its
        // sale may have landed and is not recorded yet), no partial sell is sent: a tier is never sold twice.
        if (hasUnresolvedExitAttempt(ref)) {
            ctx.log.info(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.attempt-unresolved' },
                'An exit attempt of this position is still unresolved: no partial sell this cycle',
            );
            return false;
        }
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);

        // Clamp sell amount to actual balance (Pitfall 7: gap sell exceed)
        const actualSellAmount = sellAmount > balance ? balance : sellAmount;
        if (actualSellAmount === 0n) {
            ctx.log.warn({ token: tokenAddress }, 'Partial sell amount is 0, skipping');
            return false;
        }

        const gasLimit = ctx.chain.gas.maxGasLimit;

        // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): the partial sell's floor from a fresh sell
        // quote of the amount it sells, before anything is signed; with no usable floor nothing is sent
        // and the next poll tries again (a partial failure is never counted, Pitfall 6).
        if (!(dex.dexType === 'v3' && feeTier != null) && dex.dexType !== 'v2') {
            ctx.log.error({ token: tokenAddress }, 'Unknown DEX type for partial sell');
            return false;
        }
        if (ticket.promoted) return yieldToAntiRug('floor');
        const f = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref, sellTaxBps: state.sellTaxBps }, actualSellAmount);
        if (!f.ok) {
            await routineSellNotSent(ctx, tokenAddress, ref, 'partial-sell', actualSellAmount, f.cause);
            return false;
        }
        sellQuoteUsable(ctx, tokenAddress, ref);
        let partialFloor = f.floor;
        let partialApproved = false;
        ctx.log.info(
            {
                token: tokenAddress,
                reason: 'partial-sell',
                ...positionLogFields(ref),
                amountIn: actualSellAmount.toString(),
                quote: f.quote.toString(),
                floor: partialFloor.toString(),
                slippageBps: f.slippageBps,
                op: 'exit.sell.floor',
            },
            'Routine sell floor from a fresh sell quote of the amount sold',
        );
        // Build txBuilder for MEV-protected submission. Phase 21.2-07
        // (D-NONCE-AUTHORITY-ALL): the partial-sell approval is a signing tx, so
        // it routes through withNonceLock — EVERY signing site is serialized by
        // the per-wallet nonce authority (RESEARCH Q4 lists executePartialSell +
        // its ensureApproval explicitly). Without this, a partial-sell approval
        // could contend for the nonce with a concurrent full-exit/buy.
        let txBuilder: () => Promise<TransactionRequest>;
        if (dex.dexType === 'v3' && feeTier != null) {
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    // Plan 24-12 Task 10 (D-57): the grant first; a promoted body returns without signing and
                    // leaves it unsettled (finishTakerTurn hands it on).
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    if (ticket.promoted) {
                        yielded = true;
                        return;
                    }
                    partialApproved = await ensureApproval(token, dex.swapRouterAddress, actualSellAmount, ctx.wallet.address, ctx, takeover, tokenAddress, {
                        reason: 'partial-sell',
                        ticket,
                    });
                },
                nonceLockOptsForExit('partial-sell', 'approve', ticket),
            );
            txBuilder = buildV3SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, actualSellAmount, feeTier, gasLimit, () => partialFloor);
        } else if (dex.dexType === 'v2') {
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    if (ticket.promoted) {
                        yielded = true;
                        return;
                    }
                    partialApproved = await ensureApproval(token, dex.routerAddress, actualSellAmount, ctx.wallet.address, ctx, takeover, tokenAddress, {
                        reason: 'partial-sell',
                        ticket,
                    });
                },
                nonceLockOptsForExit('partial-sell', 'approve', ticket),
            );
            txBuilder = buildV2SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, actualSellAmount, gasLimit, () => partialFloor);
        } else {
            ctx.log.error({ token: tokenAddress }, 'Unknown DEX type for partial sell');
            return false;
        }

        if (yielded || ticket.promoted) return yieldToAntiRug('approve');
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): after an exit-time approval the floor is taken
        // again from a fresh sell quote, right before the sell; with none usable nothing is sent.
        if (partialApproved) {
            const g = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref, sellTaxBps: state.sellTaxBps }, actualSellAmount);
            if (!g.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, 'partial-sell', actualSellAmount, g.cause);
                return false;
            }
            partialFloor = g.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason: 'partial-sell',
                    ...positionLogFields(ref),
                    amountIn: actualSellAmount.toString(),
                    quote: g.quote.toString(),
                    floor: g.floor.toString(),
                    slippageBps: g.slippageBps,
                    op: 'exit.sell.floor-requoted',
                },
                'Routine sell floor taken again after the exit-time approval settled (D-32)',
            );
        }
        const tierLabels = tiers.map((t) => `${t.tier.multiple}x:${t.tier.percent}%`).join('+');
        ctx.log.info({ token: tokenAddress, tiers: tierLabels, op: 'exit.partial.submitted' }, 'Submitting partial sell via MEV-protected path');
        alertNoWait(ctx, `*Partial sell:* ${tierLabels} at ${currentMultiple.toFixed(2)}x`);

        // Submit via sendTxWithRetry for MEV protection, nonce-locked so the
        // submit serializes with every other signing site (D-NONCE-AUTHORITY-ALL).
        // The partial-sell catch (below, Pitfall 6) already leaves the position
        // OPEN on failure — it does NOT tear down anti-rug or delete exit_state —
        // so it inherits the no-double-sell + balance-truth posture: a failed
        // partial sell simply retries on the next poll cycle (the clamp to the
        // re-fetched balance prevents selling more than is held). Verified by
        // antiRugReason.test.ts Test 7 (source) + Test 8 (runtime).
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the attempt row is written with the first signed hash, before any
        // send; a write that fails sends nothing (a take-profit is not a protective sell).
        const pRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'partial', actualSellAmount, await attemptCreatedBlock(ctx), SELL_TX_DEADLINE_SEC, {
            tierTarget: JSON.stringify(tiers.map((t) => tierTargetKey(t.tier.multiple))),
            failClosed: true,
        });
        partialRec = pRec;
        const txHash = await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                // Plan 24-12 Task 10 (D-57): the grant first (a partial sell holds one only once promoted, and
                // a promoted body returns here without signing, leaving it unsettled).
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                if (ticket.promoted) {
                    yielded = true;
                    return null;
                }
                // AUD-TX-010 (OD-55, D-17): a partial sell is a sell: the sell tip ceiling, no further sell reserved.
                if (takeover !== null) pRec.contest(takeover.payload.hashes);
                return sendTxWithRetry(txBuilder, ctx, undefined, undefined, undefined, undefined, {
                    onFinality: onPartialFinality,
                    onSigned: pRec.onSigned,
                    leg: takeover !== null ? 'antirug-sell' : 'sell',
                    ...(takeover !== null ? { takeover: takeoverInput(takeover, tokenAddress) } : {}),
                });
            },
            nonceLockOptsForExit('partial-sell', 'sell', ticket),
        );
        if (yielded || txHash === null) return yieldToAntiRug('sell');
        partialDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;

        ctx.log.info({ token: tokenAddress, tiers: tierLabels, txHash, op: 'exit.partial.executed' }, 'Partial sell TX confirmed');

        // Decode receipt for amountOut, gasCost, blockNumber (D-01, D-03, D-06).
        // sendTxWithRetry always returns a real on-chain tx hash (Promise<string>)
        // via the multi-chain strategy dispatch; the legacy void path was deleted
        // in Phase 21.1 (D-DELETE-LEGACY). The `if (txHash)` guard is belt-and-
        // suspenders against an empty-string hash, not the removed void path.
        let receiptData: { amountOut: string | null; gasCost: string | null; blockNumber: number | null } = {
            amountOut: null,
            gasCost: null,
            blockNumber: null,
        };
        if (txHash) {
            receiptData = await decodeReceipt(txHash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
        }

        // D-10: Record each partial sell as separate trade row
        const partialRow: InsertTradeParams = {
            token: tokenAddress.toLowerCase(),
            chain: ctx.chain.name,
            action: 'partial_sell',
            txHash: txHash || null,
            block: receiptData.blockNumber,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: actualSellAmount.toString(),
            amountOut: receiptData.amountOut,
            gasCost: receiptData.gasCost,
            priceAtAction: currentMultiple.toString(),
            status: 'sold',
            poolType: dex.dexType,
            feeTier: feeTier,
            dexName: dex.name,
            // Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's buy row, for its cost share.
            buyTradeId: asTradeId(ref),
        };
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a position monitored under its buy intent (no trades
        // row yet) marks its tiers completed and keeps the partial sell for its closed records BEFORE
        // the row write is tried, so a refused write (the trades fault) can never make the poll sell
        // the same tier again; the refusal is alerted. It has no exit_state row to persist.
        const intentPartial = recordIntentSell(ref, partialRow);
        if (intentPartial) {
            for (const { index } of tiers) state.completedTierIndices.add(index);
            try {
                if (txHash) intentPartial.rowId = recordLandedExitSell(pRec.id, partialRow).rowId;
                else {
                    const ins = insertTrade.run(partialRow) as { lastInsertRowid?: number | bigint } | undefined;
                    if (ins?.lastInsertRowid !== undefined) intentPartial.rowId = Number(ins.lastInsertRowid);
                }
            } catch (writeErr) {
                ctx.log.error(
                    { err: writeErr, token: tokenAddress, ...positionLogFields(ref), txHash, op: 'exit.partial.row-write-failed' },
                    "The partial sell landed, but its trades row could not be written: kept in memory for the position's closed records",
                );
                alertNoWait(
                    ctx,
                    `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the partial sell ${String(txHash)} landed, but its trades row could not be written (${writeErr instanceof Error ? writeErr.message : String(writeErr)}); its tiers are marked sold and it is written with the position's closed records.`,
                );
            }
            partialRowId = intentPartial.rowId;
        } else {
            // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the partial_sell row, the completed tiers (D-11: the
            // high-water mark is NOT reset) and the attempt's resolution in ONE transaction, keyed by the hash; the
            // in-memory tiers are marked once it committed. A crash before it leaves the attempt for boot
            // reconciliation, which records the tier from chain truth (it is never sold again).
            const marked = new Set(state.completedTierIndices);
            for (const { index } of tiers) marked.add(index);
            const recorded = txHash
                ? recordLandedExitSell(pRec.id, partialRow, () => {
                      if (!monitorClosed(state)) persistMonitorState({ ...state, completedTierIndices: marked });
                  })
                : { rowId: Number(insertTrade.run(partialRow).lastInsertRowid) };
            partialRowId = recorded.rowId;
            for (const { index } of tiers) state.completedTierIndices.add(index);
            if (!txHash) persistMonitorState(state);
        }

        const totalPctSold = tiers.reduce((sum, t) => sum + t.tier.percent, 0);

        // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): balance-is-truth after the partial sale. A sale that left the
        // wallet at or below dust (a tier clamped to the whole balance) closed the position: a trade position's
        // close waits for the sale to be final at the confirmation depth (exit_state kept until then), an
        // intent-identity position or a sale with no hash closes at once. A failed read keeps it open (fail safe).
        let heldAfter = -1n;
        try {
            heldAfter = await token.balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.balance-reread-failed' },
                'Could not re-read the balance after the partial sell: the position stays open (fail safe)',
            );
        }
        if (heldAfter >= 0n && heldAfter <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
            if (ref.kind === 'trade' && txHash) {
                closeSaved = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
                beginPendingClose(ctx, tokenAddress, ref);
                partialClosePending = true;
            } else {
                teardownGenuineClose(ctx, tokenAddress, ref);
            }
            ctx.log.info(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    txHash,
                    heldBalance: heldAfter.toString(),
                    closePending: partialClosePending,
                    op: 'exit.partial.closed-position',
                },
                'The partial sell left the wallet at or below dust: the position is closed',
            );
            alertNoWait(
                ctx,
                `*Partial sell confirmed:* sold ${totalPctSold}% (the whole remaining balance) | the wallet holds no more than dust: the position is closed`,
            );
            return true;
        }

        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a landed partial sale that leaves the position held ends its run
        // of failed exits.
        if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);
        const remainingPct =
            100 -
            Array.from(state.completedTierIndices).reduce((sum, i) => {
                const tier = exitConfig.partialSellTiers[i];
                return tier ? sum + tier.percent : sum;
            }, 0);

        alertNoWait(ctx, `*Partial sell confirmed:* sold ${totalPctSold}% | Remaining: ${remainingPct}% trailing`);
        return true;
    } catch (e) {
        if (e instanceof ExitPreemptedByAntiRug) {
            // Plan 24-12 Task 12 (D-57): the partial sell's settling approval was taken over by an anti-rug op;
            // nothing executed, nothing is counted, the next poll re-evaluates (the settle sent the one alert).
            ctx.log.warn(
                {
                    token: tokenAddress,
                    what: e.what,
                    nonce: e.outcome.nonce,
                    takeoverHash: e.outcome.takeoverHash,
                    takenBy: e.outcome.takenBy,
                    op: 'exit.preempted-by-antirug',
                },
                'Partial sell cancelled: an anti-rug op took its settling nonce over',
            );
            if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))
                partialRec.resolve('preempted-by-antirug', { takeoverHash: e.outcome.takeoverHash, takenBy: e.outcome.takenBy, nonce: e.outcome.nonce });
            return false;
        }
        // Pitfall 6: partial sell failure does NOT kill exit monitor
        ctx.log.warn({ err: e, token: tokenAddress, op: 'exit.partial.failed' }, 'Partial sell failed, will retry next cycle');
        return false;
    } finally {
        partialRowSettled();
        // Plan 24-17 Task 10 (D-36): an attempt this sell did not settle is decided from chain truth each block.
        const pr = partialRec as ExitAttemptRecorder | null;
        if (pr !== null && pr.id !== null && pr.unresolved()) watchExitAttempt(ctx, pr.id);
        const released: SellLockRelease = releaseSellLock(ctx.chain.name, tokenAddress);
        // AUD-TX-032 (D-93): as in executeFullSell, the run's wallet hold ends here unless it passed
        // to the waiting anti-rug dispatch with the sell lock.
        if (released !== 'handed-off') ticket.finish();
        // Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): a caller that cleared the token's poll while this partial
        // held the sell lock (a refused force-sell or Emergency Sell All) left the position with no poll; it
        // is re-armed here, once the partial's tiers are stored, when the position is still held. Not when the
        // lock went to a waiting anti-rug dispatch (its own outcome re-arms), nor for a closed monitor.
        if (released === 'upgrade-cancelled' || (released !== 'handed-off' && !monitorClosed(state)))
            await rearmPollOrAlert(ctx, dex, tokenAddress, feeTier, ref);
    }
}
