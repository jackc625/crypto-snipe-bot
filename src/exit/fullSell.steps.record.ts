import type { Contract } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { insertTrade, recordLandedExitSell, type InsertTradeParams } from '../infra/db/index.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { asTradeId, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { recordIntentSell } from './liveState.ts';
import { dustThresholdFor, forgetNonClosingStreak } from './positionMemory.ts';
import type { FullSellRun } from './fullSell.steps.ts';

export async function recordSell(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    txHash: string | null,
    soldAmountIn: bigint,
): Promise<{ postSellBalance: bigint; stillHeldAfterSell: boolean }> {
    const { dex, tokenAddress, feeTier, ref, report, recOf } = run;
    // op:exit.full.executed names the success-criterion-4 op. D-OP-DB-TRUTH:
    // this log is for FILTERING confirmed-exit events, NOT proof an exit happened
    // — the ground truth is the trades.amount_out row + the on-chain receipt below.
    ctx.log.info({ token: tokenAddress, reason: run.reason, txHash, op: 'exit.full.executed' }, 'Exit sell TX confirmed');
    if (report) report.txHash = txHash;

    // Decode receipt for amountOut, gasCost, blockNumber (D-01, D-03, D-06).
    // sendTxWithRetry has a single multi-chain dispatch path that delegates
    // to the per-chain MevStrategy and always returns a real on-chain tx hash
    // (Promise<string>); the legacy single-chain Flashbots branch that could
    // return void was deleted in Phase 21.1 (D-DELETE-LEGACY). The `if (txHash)`
    // guard below is now belt-and-suspenders against a strategy returning an
    // empty string, not the removed void path.
    let receiptData: { amountOut: string | null; gasCost: string | null; blockNumber: number | null } = {
        amountOut: null,
        gasCost: null,
        blockNumber: null,
    };
    if (txHash) {
        receiptData = await decodeReceipt(txHash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
        // op:exit.receipt.decoded makes receipt decoding filterable (EXIT-LIVE-10).
        // D-OP-DB-TRUTH: this log MUST NOT be read as exit-success proof — the DB
        // trades.amount_out row + on-chain receipt remain the only ground truth.
        ctx.log.info(
            {
                token: tokenAddress,
                txHash,
                amountOut: receiptData.amountOut,
                blockNumber: receiptData.blockNumber,
                op: 'exit.receipt.decoded',
            },
            'Exit sell receipt decoded',
        );
    }

    // Finding D balance-truth teardown (D-BALANCE-IS-TRUTH). Even on the "success" path the submit-report
    // can lie (a fee-on-transfer remainder, a partial fill, a late-landed bundle that only sold part).
    // Re-fetch balanceOf and let it, not the report, decide teardown. Plan 24-17 Task 10 (AUD-EXIT-017,
    // OD-42, D-36): read BEFORE the sell row is written, so the row says what happened: a sell that left
    // the position held above dust is recorded as the partial sale it was (action 'partial_sell'), never
    // as a 'sell' of a closed position; the buy row is set 'sold' only by the close below.
    const postSellBalance: bigint = await token.balanceOf(ctx.wallet.address);
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    const stillHeldAfterSell = postSellBalance > dust;
    // The exit attempt whose hash landed: the one that recorded it, else the step that returned it (the public
    // fallback when it ran, else the private sell): a settle can report our own repriced copy of the sell,
    // signed outside this run, as the sell that mined.
    const landedRec = recOf(txHash) ?? run.fallbackRec ?? run.privRec;

    // Record sell trade
    const sellRow: InsertTradeParams = {
        token: tokenAddress.toLowerCase(),
        chain: ctx.chain.name,
        action: txHash && stillHeldAfterSell ? 'partial_sell' : 'sell',
        txHash: txHash || null,
        block: receiptData.blockNumber,
        timestamp: Math.floor(Date.now() / 1000),
        // Finding A: the recorded amountIn is what was ACTUALLY sold — the
        // original balance for a private-landed sell, or the re-fetched held
        // balance for a public-mempool fallback (sell-only-held). 0n when the
        // guard aborted a fallback on an already-closed position.
        amountIn: soldAmountIn.toString(),
        amountOut: receiptData.amountOut,
        gasCost: receiptData.gasCost,
        priceAtAction: null,
        status: 'sold',
        poolType: dex.dexType,
        feeTier: feeTier,
        dexName: dex.name,
        // Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's buy row, for its cost share.
        buyTradeId: asTradeId(ref),
    };
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a position monitored under its buy intent (no trades
    // row yet) keeps the sell for its closed records before the row write is tried; a refused
    // write (the trades fault) is alerted and the exit carries on (the sell landed).
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): a landed sell's row is written in ONE transaction with its exit
    // attempt's resolution, keyed by the transaction hash (a second write of the hash is a no-op).
    const intentSell = recordIntentSell(ref, sellRow);
    if (intentSell) {
        try {
            if (txHash) intentSell.rowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;
            else {
                const ins = insertTrade.run(sellRow) as { lastInsertRowid?: number | bigint } | undefined;
                if (ins?.lastInsertRowid !== undefined) intentSell.rowId = Number(ins.lastInsertRowid);
            }
        } catch (writeErr) {
            ctx.log.error(
                { err: writeErr, token: tokenAddress, ...positionLogFields(ref), txHash, op: 'exit.sell.row-write-failed' },
                "The sell landed, but its trades row could not be written: kept in memory for the position's closed records",
            );
            alertNoWait(
                ctx,
                `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the sell ${String(txHash)} landed, but its trades row could not be written (${writeErr instanceof Error ? writeErr.message : String(writeErr)}); it is kept in memory and written with the position's closed records.`,
            );
        }
        run.sellRowId = intentSell.rowId;
    } else if (txHash) {
        run.sellRowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;
    } else {
        const sellInsert = insertTrade.run(sellRow);
        const sellRowid = (sellInsert as { lastInsertRowid?: number | bigint } | undefined)?.lastInsertRowid;
        run.sellRowId = sellRowid === undefined ? null : Number(sellRowid);
    }
    // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): a sell of the position landed, so its non-closing alert
    // streak ends (a later non-closing reason alerts again).
    if (txHash) forgetNonClosingStreak(ctx.chain.name, ref);
    return { postSellBalance, stillHeldAfterSell };
}
