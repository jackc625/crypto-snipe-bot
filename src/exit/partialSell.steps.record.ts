import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { insertTrade, recordLandedExitSell } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { asTradeId, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { monitorClosed, persistMonitorState, recordIntentSell } from './liveState.ts';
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
