import type { Contract, TransactionRequest } from 'ethers';
import { readNow } from '../infra/guardReads.ts';
import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import type { FinalityHandler } from '../submission/mev/types.ts';
import { sendTxWithRetry } from '../submission/txManager.ts';
import { hasUnresolvedExitAttempt } from '../infra/db/index.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { nonceLockOptsForExit, SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import { tierTargetKey } from './config.ts';
import { attemptCreatedBlock, ExitAttemptRecorder } from './attemptRecorder.ts';
import { buildV2SellTx, buildV3SellTx, takeoverInput, ensureApproval } from './sellTx.ts';
import { monitorClosed } from './liveState.ts';
import { routineSellFloor, routineSellNotSent, sellQuoteUsable } from './sellFloor.ts';
import type { PartialSellRun } from './partialSell.steps.ts';

export function partialSellAllowed(ctx: ChainContext, sellLock: SellLockHeld, run: PartialSellRun): boolean {
    const { tokenAddress, state, ref } = run;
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
    return true;
}

export async function floorAndApprove(
    ctx: ChainContext,
    run: PartialSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    actualSellAmount: bigint,
): Promise<(() => Promise<TransactionRequest>) | false> {
    const { dex, tokenAddress, feeTier, state, ticket, ref, yieldToAntiRug } = run;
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
                    run.yielded = true;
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
                    run.yielded = true;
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

    if (readNow(() => run.yielded || ticket.promoted)) return yieldToAntiRug('approve');
    // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): after an exit-time approval the floor is taken
    // again from a fresh sell quote, right before the sell; with none usable nothing is sent.
    if (readNow(() => partialApproved)) {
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
    return txBuilder;
}

export async function submitPartial(
    ctx: ChainContext,
    run: PartialSellRun,
    sellLock: SellLockHeld,
    txBuilder: () => Promise<TransactionRequest>,
    actualSellAmount: bigint,
    onPartialFinality: FinalityHandler,
): Promise<false | { txHash: string; pRec: ExitAttemptRecorder }> {
    const { tokenAddress, tiers, currentMultiple, ticket, ref, yieldToAntiRug } = run;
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
    run.partialRec = pRec;
    const txHash = await withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // Plan 24-12 Task 10 (D-57): the grant first (a partial sell holds one only once promoted, and
            // a promoted body returns here without signing, leaving it unsettled).
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            if (ticket.promoted) {
                run.yielded = true;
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
    if (run.yielded || txHash === null) return yieldToAntiRug('sell');
    run.partialDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;

    ctx.log.info({ token: tokenAddress, tiers: tierLabels, txHash, op: 'exit.partial.executed' }, 'Partial sell TX confirmed');
    return { txHash, pRec };
}
