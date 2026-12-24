import { sendCtxAlert } from '../infra/notifier.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { startExitMonitor } from '../exit/exitEngine.ts';
import { approvePrivately } from '../submission/privateApproval.ts';
import { tradeRef } from '../chain/positionRef.ts';
import type { DexConfig, ChainContext } from '../chain/index.ts';
import { snapshotLpBaseline } from '../anti-rug/lpBaseline.ts';
import { registerAntiRugPosition } from '../anti-rug/detector.ts';
import { alertErrorText, contain } from '../infra/escalate.ts';

// ---------------------------------------------------------------------------
// armPositionMonitoring — the SINGLE shared register->monitor helper for a
// landed V2 position (Phase 21.3 / Plan 21.3-05, STOP-THE-LINE-06).
//
// Extracted VERBATIM from the snipe handler's inline register->monitor block
// (handleNewPairForChain :908-947) so the V2 snipe handler AND
// executeDeliberateBuy share ONE wiring and can NEVER drift again. A landed buy
// — snipe OR deliberate — MUST arm the exit monitor (startExitMonitor) AND
// register anti-rug protection (snapshotLpBaseline + registerAntiRugPosition) or
// the held position is left UNMONITORED / RUG-UNPROTECTED (the LADYS-class harm
// v6.17 exists to prevent).
//
// ORDERING (preserved from the snipe): startExitMonitor is awaited BEFORE the
// snapshotLpBaseline/registerAntiRugPosition try/catch, so an anti-rug baseline
// failure NEVER costs the exit monitor — the exit monitor stays armed even when
// the baseline snapshot throws (the catch logs op:'antirug.baseline-snapshot-
// failed' and SKIPS the register, leaving the position anti-rug-UNMONITORED but
// still exit-monitored).
//
// The CR-03 `await registerAntiRugPosition` is preserved verbatim: without the
// await its rejection becomes an unhandled promise rejection that bypasses the
// surrounding try/catch — the documented op:'antirug.baseline-snapshot-failed'
// log never fires and the position appears registered when it is not.
//
// Phase 24 plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66):
// the helper now arms the V2 snipe, the V3 snipe (feeTier) and the deliberate
// buy, always for the id its own trades insert returned (never "the latest
// pending row of this token"). The LP baseline is read BEFORE that insert and
// stored in the same transaction as the trades row (writeLandedBuy), so a hard
// kill can no longer leave a recorded position with no baseline; baselineStored
// says it is there. Only when that read failed does this helper take the
// snapshot itself (a second chance after the row, as before the fix).
// ---------------------------------------------------------------------------
export async function armPositionMonitoring(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    pairAddress: string,
    tradeId: number,
    originalTokenAmount: bigint,
    buyAmountNative: string,
    feeTier: number | null,
    baselineStored: boolean,
    sellTaxBps?: number,
): Promise<void> {
    // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): the buy's measured sell tax (its honeypot verdict)
    // rides on the position for its net-of-tax V2 sell floor; a buy with none assumes the chain maximum.
    await startExitMonitor(ctx, dex, tokenAddress, feeTier, buyAmountNative, tradeRef(tradeId), originalTokenAmount, sellTaxBps);

    // Phase 19 / Plan 19-05 — parallel anti-rug attach. registerAntiRugPosition
    // hooks the position into the per-chain anti-rug WS dispatch table from its
    // stored baseline. On baseline failure, the catch logs
    // op='antirug.baseline-snapshot-failed' and SKIPS the register — the position
    // is left UNMONITORED for anti-rug (alerted, D-44) but the standard exit
    // monitor remains active.
    try {
        if (!baselineStored) await snapshotLpBaseline(ctx, dex, tradeId, pairAddress, feeTier);
        // CR-03: registerAntiRugPosition is async (awaits
        // startChainAntiRugListener → backfillSinceLastSeen which
        // performs RPC + DB writes). Without await, rejections
        // become unhandled promise rejections and bypass the
        // surrounding try/catch — the documented
        // op='antirug.baseline-snapshot-failed' log path never
        // fires and the position appears registered when it isn't.
        await registerAntiRugPosition(ctx, dex, tokenAddress, pairAddress, tradeRef(tradeId), feeTier);
    } catch (err) {
        ctx.log.error(
            {
                err,
                op: 'antirug.baseline-snapshot-failed',
                tradeId,
                pair: pairAddress,
                feeTier,
            },
            'Anti-rug baseline snapshot failed; position UNMONITORED',
        );
        // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): a skipped registration alerts.
        alertAntiRugNotArmed(ctx, tokenAddress, tradeId, err);
    }

    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31; review L381@0b6e6a0): approve-at-buy. Started only
    // now, after the exit monitor and the anti-rug registration are armed, and never awaited by the buy
    // handler (contained: a failure is logged and alerted, and the first exit approves instead).
    contain(
        approveAtBuy(ctx, dex, tokenAddress, tradeId, originalTokenAmount),
        ctx,
        'approval.at-buy.failed',
        `APPROVE-AT-BUY FAILED for ${tokenAddress}: the position is armed; its first exit approves the sell router instead`,
        { token: tokenAddress, tradeId },
    );
}

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17; D-57, D-58): right after a buy lands and is armed,
 * one approval of the received balance to the router the position sells through (the stored DEX: the V2
 * router or SwapRouter02), privately and under the routine total ceiling, in the routine lane of the
 * wallet lock (approvePrivately). Its private settle steps aside for a queued anti-rug op at an attempt
 * boundary. On a public-only chain a queued anti-rug op may take its settling nonce over (D-57, D-58):
 * then nothing of it executed, it is not a failure and is not retried; the allowance is re-read (the
 * anti-rug exit may have re-sent this very approval) and any shortfall is left to the exit-time
 * approval (D-31).
 */
async function approveAtBuy(ctx: ChainContext, dex: DexConfig, tokenAddress: string, tradeId: number, amount: bigint): Promise<void> {
    if (amount <= 0n) return;
    const spender = dex.dexType === 'v3' ? dex.swapRouterAddress : dex.routerAddress;
    ctx.log.info(
        { op: 'approval.at-buy.start', token: tokenAddress, tradeId, spender, amount: amount.toString() },
        'Approve-at-buy started (the position is armed)',
    );
    const result = await approvePrivately(ctx, tokenAddress, spender, amount, 'sell', { caller: 'bot.approveAtBuy' });
    if (result.kind === 'sent-public') throw new Error('approveAtBuy: the approval was handed back unsettled');
    if (result.kind === 'preempted-by-antirug') {
        const allowance = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'allowance',
            args: [ctx.wallet.address, spender],
            runner: ctx.httpProvider,
            role: 'held',
        });
        ctx.log.warn(
            {
                op: 'approval.preempted-by-antirug',
                token: tokenAddress,
                tradeId,
                spender,
                nonce: result.nonce,
                takenBy: result.takenBy,
                takeoverHash: result.takeoverHash,
                allowance: allowance.toString(),
                short: allowance < amount,
            },
            'Approve-at-buy was taken over by an anti-rug op: no failure, no retry; any short allowance is left to the exit-time approval',
        );
        return;
    }
    ctx.log.info(
        { op: 'approval.at-buy.settled', token: tokenAddress, tradeId, spender, amount: amount.toString(), hash: result.hash },
        'Approve-at-buy landed',
    );
}

/**
 * Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): a position left without anti-rug (its LP
 * baseline could not be taken, or its registration failed) alerts the operator once, naming the
 * token and the chain (was: an error log line only). Not awaited (D-33).
 */
export function alertAntiRugNotArmed(ctx: ChainContext, tokenAddress: string, tradeId: number, err: unknown): void {
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042): redacted and bounded first (alertErrorText).
    const reason = alertErrorText(err);
    void Promise.resolve()
        .then(() =>
            sendCtxAlert(
                ctx,
                `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${tokenAddress.toLowerCase()} (trade ${tradeId}) has NO anti-rug protection: its LP baseline snapshot or registration failed (${reason}). The exit monitor still runs; check the position.`,
            ),
        )
        .catch((alertErr: unknown) => {
            ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
        });
}
