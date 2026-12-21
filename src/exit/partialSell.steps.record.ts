import type { Contract } from 'ethers';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { insertTrade, getExitState, recordLandedExitSell } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { asTradeId, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { exitConfig } from './config.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import type { ExitStateRow } from './strategyMath.ts';
import { monitorClosed, persistMonitorState, recordIntentSell } from './liveState.ts';
import { dustThresholdFor, landedSaleEndsFailures, teardownGenuineClose, beginPendingClose } from './positionMemory.ts';
import type { PartialSellRun } from './partialSell.steps.ts';

export async function recordPartial(
    ctx: ChainContext,
    run: PartialSellRun,
    sellLock: SellLockHeld,
    txHash: string,
    pRec: ExitAttemptRecorder,
    actualSellAmount: bigint,
): Promise<void> {
    const { dex, tokenAddress, feeTier, tiers, state, currentMultiple, ref } = run;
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
        run.partialRowId = intentPartial.rowId;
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
        run.partialRowId = recorded.rowId;
        for (const { index } of tiers) state.completedTierIndices.add(index);
        if (!txHash) persistMonitorState(state);
    }
}

export async function closeAfterPartial(ctx: ChainContext, run: PartialSellRun, sellLock: SellLockHeld, token: Contract, txHash: string): Promise<boolean> {
    const { tokenAddress, tiers, state, ref } = run;
    const totalPctSold = tiers.reduce((sum, t) => sum + t.tier.percent, 0);

    // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): balance-is-truth after the partial sale. A sale that left the
    // wallet at or below dust (a tier clamped to the whole balance) closed the position: a trade position's
    // close waits for the sale to be final at the confirmation depth (exit_state kept until then), an
    // intent-identity position or a sale with no hash closes at once. A failed read keeps it open (fail safe).
    let heldAfter = -1n;
    try {
        heldAfter = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.balance-reread-failed' },
            'Could not re-read the balance after the partial sell: the position stays open (fail safe)',
        );
    }
    if (heldAfter >= 0n && heldAfter <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
        if (ref.kind === 'trade' && txHash) {
            run.closeSaved = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
            beginPendingClose(ctx, tokenAddress, ref);
            run.partialClosePending = true;
        } else {
            teardownGenuineClose(ctx, tokenAddress, ref);
        }
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                txHash,
                heldBalance: heldAfter.toString(),
                closePending: run.partialClosePending,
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
}
