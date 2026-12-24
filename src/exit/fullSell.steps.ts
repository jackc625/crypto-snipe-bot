import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { delay } from '../infra/timers.ts';
import { isExitAbort, type ExitBudget } from './exitBudget.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { NonceLockErrorCode, NonceLockOptions, NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { getExitState, deleteExitState, updateTradeBlockById, markExitAttemptReorgedOut } from '../infra/db/index.ts';
import type { FinalityHandler } from '../submission/mev/types.ts';
import { positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { type FullSellReason, type FullSellReport, lockWaitEnded, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import type { ExitStateRow } from './strategyMath.ts';
import { ExitPreemptedByAntiRug } from './sellTx.ts';
import { readOriginalTokenAmount } from './liveState.ts';
import {
    reorgedSellState,
    settleReorgedSell,
    sellRowForRemoval,
    removedRowText,
    logRemovedSellRow,
    deleteRemovedSellRow,
    restoreHeldOrAlert,
} from './reorg.ts';
import { dustThresholdFor, teardownGenuineClose } from './positionMemory.ts';
import { type NonClosingReason, type NonClosingPosition, type NonClosingOpts, handleNonClosingExit } from './nonClosing.ts';

export interface FullSellRun {
    readonly dex: DexConfig;
    readonly tokenAddress: string;
    readonly feeTier: number | null;
    reason: FullSellReason;
    readonly ref: PositionRef;
    readonly reasonDetail: string;
    readonly lockOpts: NonceLockOptions;
    readonly report: FullSellReport | undefined;
    readonly budget: ExitBudget | undefined;
    readonly ticket: NonceLockTicket | undefined;
    readonly position: NonClosingPosition;
    readonly attempt: { signedAny: boolean; announced: boolean };
    announcement: string | null;
    readonly savedExitState: ExitStateRow | undefined;
    sellRowId: number | null;
    privRec: ExitAttemptRecorder | null;
    fallbackRec: ExitAttemptRecorder | null;
    sellDeadlineSec: number | null;
    readonly sellRowReady: Promise<void>;
    readonly sellRowSettled: () => void;
    closePending: boolean;
    routineFloor: bigint | null;
    readonly nonClosing: (p: NonClosingPosition, r: FullSellReason, why: NonClosingReason, o?: NonClosingOpts) => Promise<'closed' | 'held'>;
    readonly markSigned: () => void;
    readonly markSellSigned: () => void;
    readonly fallbackBeforeSend: (() => void) | undefined;
    readonly adoptUpgrade: () => void;
    readonly dustAtSell: () => Promise<bigint>;
    readonly recOf: (hash: string | null) => ExitAttemptRecorder | null;
    readonly finishClose: () => void;
}

export function openFullSellRun(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    reason: FullSellReason,
    ref: PositionRef,
    reasonDetail: string,
    lockOpts: NonceLockOptions,
    sellLock: SellLockHeld,
    report: FullSellReport | undefined,
    budget: ExitBudget | undefined,
): FullSellRun {
    const ticket = lockOpts.ticket;
    // Plan 24-18 Task 4 (AUD-EXIT-008, D-47): every outcome that leaves the position held names its reason in
    // the caller's report (the same name handleNonClosingExit logs, with its detail).
    const nonClosing = async (p: NonClosingPosition, r: FullSellReason, why: NonClosingReason, o: NonClosingOpts = {}): Promise<'closed' | 'held'> => {
        if (report) Object.assign(report, { sold: false, why, reason: o.detail !== undefined ? `${why}: ${o.detail}` : why });
        const v = await handleNonClosingExit(ctx, p, r, why, o);
        if (report && v === 'closed') report.sold = true;
        return v;
    };
    // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): the attempt's signedAny flag, set synchronously when
    // any transaction of this attempt (an exit-time approval, a private sell, the public fallback's
    // approval or sell, a takeover send) is signed, before its broadcast. An enumerated no-signature
    // outcome reached with it set is a failed exit after all (counted once, the default). The exit's
    // announcement alert goes out with its first signature, so an attempt that signs nothing sends no
    // alert of its own (its outcome's alert, once per streak, is handleNonClosingExit's).
    const attempt = { signedAny: false, announced: false };
    const markSigned = (): void => {
        attempt.signedAny = true;
        if (!attempt.announced && run.announcement !== null) {
            attempt.announced = true;
            alertNoWait(ctx, run.announcement);
        }
    };
    const position: NonClosingPosition = { dex, tokenAddress, feeTier, ref };
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a public-fallback signature is a sell signature (a budget expiry
    // after it means the position is settling, not given up).
    const markSellSigned = (): void => {
        markSigned();
        budget?.markSellSigned();
    };
    // Plan 24-28 slice 2 (AUD-API-032, the WR-39 window on the public fallback, D-06): a dashboard sell's budget is
    // checked again right after the fallback sell is signed and before anything of it is sent (inside the fallback's
    // wallet lock; the plain and the takeover path). The body's own reads after its start check (fee overrides, the
    // populate: nonce and gas) can outlast the budget; a budget that ended there sends nothing (ExitAbort
    // 'budget-expired'), and a check that passes marks the sell signed in the same step, so the job never gives up a
    // row whose fallback sell then goes out.
    const fallbackBeforeSend =
        budget === undefined
            ? undefined
            : (): void => {
                  budget.check();
                  budget.markSellSigned();
              };
    // AUD-EXIT-014 (OD-45, D-03): an exit an anti-rug exit of the same token upgraded is an anti-rug
    // exit from then on (attempt budget, gas multiplier, fallback slippage, failed-held handling).
    const adoptUpgrade = (): void => {
        if (run.reason === 'anti-rug' || ticket?.promoted !== true) return;
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), from: run.reason, op: 'exit.full.upgraded-to-antirug' },
            'Routine exit upgraded by an anti-rug exit of the same token: continuing with anti-rug settings',
        );
        run.reason = 'anti-rug';
    };

    // AUD-TX-012 (OD-54, D-04): the private sell's inclusion is provisional. Its re-check at the
    // chain's confirmation depth calls this repair: a relanded sell updates its row's block; a sell
    // reorged out while the wallet still holds the position restores it as held. AUD-TX-031
    // (REORG-REVIEW-01): the reorged-out sell's own row is removed (every column logged and named in
    // the alert first) once the sell can no longer land, never kept as 'failed'. The exit_state row
    // and the original token amount (the dust threshold's base) are read now, before any teardown can
    // delete them; the threshold itself (AUD-EXIT-022) is computed when the finality outcome needs it.
    const savedExitState = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;
    const originalAtSell = readOriginalTokenAmount(ref);
    const dustAtSell = (): Promise<bigint> => dustThresholdFor(ctx, tokenAddress, ref, originalAtSell);
    const recOf = (hash: string | null): ExitAttemptRecorder | null => [run.fallbackRec, run.privRec].find((r) => r !== null && r.owns(hash)) ?? null;
    let sellRowSettled!: () => void;
    const sellRowReady = new Promise<void>((r) => (sellRowSettled = r));
    // AUD-EXIT-020 (OD-42, D-36): a landed sell that closed the position tears down only the parts
    // that can be undone at once (the row says sold, the poll timers stop, anti-rug unregisters); the
    // exit_state row (the restart state) is deleted only once the sell's inclusion reaches
    // <PREFIX>_CONFIRM_DEPTH and a re-read balance is still at or below dust (closePending).
    const finishClose = (): void => {
        if (ref.kind === 'trade') deleteExitState.run(ref.tradeId);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.full.final-teardown' },
            'Sell final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
        );
    };
    const run: FullSellRun = {
        dex,
        tokenAddress,
        feeTier,
        reason,
        ref,
        reasonDetail,
        lockOpts,
        report,
        budget,
        ticket,
        position,
        attempt,
        announcement: null,
        savedExitState,
        sellRowId: null,
        // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the exit attempts of this run (the private sell, the public
        // fallback), each recorded before its first send; one still unresolved at the end is re-checked each block.
        privRec: null,
        fallbackRec: null,
        // An upper bound of the landed sell's signed swap deadline (set once the ladder knows its leg).
        sellDeadlineSec: null,
        sellRowReady,
        sellRowSettled,
        closePending: false,
        routineFloor: null,
        nonClosing,
        markSigned,
        markSellSigned,
        fallbackBeforeSend,
        adoptUpgrade,
        dustAtSell,
        recOf,
        finishClose,
    };
    return run;
}

export async function exitAfterError(ctx: ChainContext, run: FullSellRun, sellLock: SellLockHeld, e: unknown): Promise<boolean> {
    const { tokenAddress, ref, report, position, attempt, nonClosing } = run;
    if (e instanceof ExitPreemptedByAntiRug) {
        // Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-57, D-58): this routine exit's settling
        // public transaction was taken over by an anti-rug op (of another position, or of this token's own
        // exit before it upgraded this one). Nothing of it executed, and it is NOT a failed exit: no
        // exit_failed_held write, no exit_failure_count increment, no circuit-breaker slot (the anti-rug
        // dispatch that took the nonce records only its own outcome), and no alert (the settle sent the
        // one tx.preempted.antirug alert naming both transactions). The position stays pending with its
        // monitor and anti-rug registration armed; the per-token sell lock is released below and the next
        // poll re-evaluates.
        ctx.log.warn(
            {
                token: tokenAddress,
                reason: run.reason,
                ...positionLogFields(ref),
                what: e.what,
                nonce: e.outcome.nonce,
                takeoverHash: e.outcome.takeoverHash,
                takenBy: e.outcome.takenBy,
                op: 'exit.preempted-by-antirug',
            },
            'Exit attempt cancelled: an anti-rug op took its settling nonce over; the position stays pending and armed (not a failed exit)',
        );
        // Plan 24-17 Task 10 (D-57, OD-17, OD-54): the attempt whose transaction was taken over resolves
        // preempted-by-antirug, the takeover hash in its outcome (never failed or not-landed, no failure count).
        const taken = [run.fallbackRec, run.privRec].find((r) => r !== null && e.outcome.cancelledHashes.some((h) => r.owns(h)));
        taken?.resolve('preempted-by-antirug', {
            takeoverHash: e.outcome.takeoverHash,
            takenBy: e.outcome.takenBy,
            nonce: e.outcome.nonce,
            cancelledHashes: e.outcome.cancelledHashes,
        });
        // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-57, D-58, OD-17, OD-54): the takeover cancel
        // gets the balance-truth handling but is never a failed exit, signed or not.
        await nonClosing(position, run.reason, 'preempted-by-antirug', { countsAsFailure: false });
        return false;
    }
    // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35, D-06): a wallet lock wait that ended
    // NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED (24-05) before anything of this attempt was signed
    // is an enumerated no-signature outcome, recognized by its code and nothing else: not a failed
    // exit (the wait-timeout alert, or the caller that gave up, is its report); the next poll
    // re-evaluates. Any other exception, one before the first signature included, is counted below.
    // Plan 24-18 Task 6 (AUD-API-004, D-48; 24-17 Task 5's rule): a dashboard sell's locked body ended without
    // signing (its budget expired, a takeover body's grant left unsettled included; or no fresh floor quote):
    // an enumerated no-signature outcome, recognized by name, not a failed exit unless part of this attempt
    // (an exit-time approval) was signed, which counts once.
    if (isExitAbort(e)) {
        ctx.log.warn(
            { token: tokenAddress, reason: run.reason, ...positionLogFields(ref), why: e.why, signedAny: attempt.signedAny, op: 'exit.dashboard-sell.stopped' },
            `Dashboard sell stopped without signing further: ${e.message}`,
        );
        await nonClosing(position, run.reason, e.why, { countsAsFailure: attempt.signedAny, detail: e.message });
        if (report) report.reason = e.why;
        return false;
    }
    if (lockWaitEnded(e) && report) report.heldBy = (e as { heldBy?: string | null }).heldBy ?? null;
    if (lockWaitEnded(e) && !attempt.signedAny) {
        ctx.log.warn(
            {
                token: tokenAddress,
                reason: run.reason,
                ...positionLogFields(ref),
                code: (e as { code: NonceLockErrorCode }).code,
                op: 'exit.lock-wait.not-counted',
            },
            'Exit ended at a wallet lock wait before anything was signed: not a failed exit',
        );
        await nonClosing(position, run.reason, 'lock-wait-ended', { countsAsFailure: false });
        return false;
    }
    // Plan 24-27 Task 4 (AUD-EXIT-042, IN-09): a lock wait that ended after part of this attempt was signed (the
    // public fallback's acquisition, its caller having given up) is a failed exit named for what happened,
    // counted once: 'lock-wait-ended', with its own alert, never the generic 'exit-error'.
    if (lockWaitEnded(e)) {
        const code = (e as { code: NonceLockErrorCode }).code;
        ctx.log.warn(
            { token: tokenAddress, reason: run.reason, ...positionLogFields(ref), code, op: 'exit.lock-wait.after-signature' },
            'Exit ended at a wallet lock wait after part of it was signed: a counted failed exit',
        );
        await nonClosing(position, run.reason, 'lock-wait-ended', { detail: `${code}: ${e instanceof Error ? e.message : String(e)}` });
        return false;
    }
    ctx.log.error({ err: e, token: tokenAddress, reason: run.reason, op: 'exit.full.failed' }, 'Exit sell failed');
    // Finding D balance-truth teardown (D-FAILED-EXIT-KEEP-MONITORING +
    // D-BALANCE-IS-TRUTH) — CATCH PATH. The OLD code unconditionally tore
    // down here (updateTradeStatus('failed') + clearAllTimersForToken +
    // deleteExitState + unsubscribeAntiRug), STRIPPING rug protection from a
    // still-held position (the LADYS harm). Now the on-chain balanceOf gates
    // the decision: re-fetch it (the only signal that did not lie) and only
    // tear down when the position is genuinely closed.
    //
    // PRESERVE the `e instanceof Error ? e.message : String(e)` guard:
    // Flashbots bundle.wait() rejects with a BARE STRING, not an Error
    // (RESEARCH Finding B root cause). The error message is computed up front
    // so it is available on either branch.
    const errMsg = e instanceof Error ? e.message : String(e);
    let heldBalance: bigint;
    try {
        heldBalance = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
    } catch (balErr) {
        // The re-fetch ITSELF failed (RPC down mid-failure). FAIL SAFE toward
        // "still held" — NEVER tear down rug protection on a balance we could
        // not confirm as zero. Treat as held with a sentinel non-zero balance.
        ctx.log.error(
            { err: balErr, token: tokenAddress, reason: run.reason, ...positionLogFields(ref), op: 'exit.failed.balance-refetch-failed' },
            'Could not re-fetch balanceOf after a failed exit — failing safe to KEEP monitoring (never strip protection on an unknown balance)',
        );
        heldBalance = -1n; // sentinel: unknown but assumed held (definitely > dust)
    }

    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    if (heldBalance >= 0n && heldBalance <= dust) {
        // GENUINE close confirmed by balanceOf (the submit threw, but the
        // position is actually closed — e.g. a late-landed sell + a throwing
        // post-step). Tear down exactly as a real close.
        ctx.log.info(
            { token: tokenAddress, reason: run.reason, ...positionLogFields(ref), heldBalance: heldBalance.toString(), op: 'exit.failed.but-closed' },
            'Exit threw but balanceOf confirms the position is CLOSED — tearing down',
        );
        // teardownGenuineClose marks the trade 'sold' (the position is closed,
        // not failed) + clears timers + deletes exit_state + unsubscribes.
        teardownGenuineClose(ctx, tokenAddress, ref);
        const failHeader =
            run.reason === 'anti-rug'
                ? '*[ANTI-RUG EXIT]* sell reported failure but position closed'
                : `*${run.reason}* sell reported failure but position closed`;
        alertNoWait(ctx, `${failHeader}: ${errMsg}`);
        if (report) Object.assign(report, { sold: true, reason: `the sell reported failure but the balance shows the position closed: ${errMsg}` });
        return false;
    }

    // STILL HELD (balanceOf > dust, or unknown/sentinel). KEEP anti-rug + the
    // poll timer + persist exit_failed_held (the crown-jewel invariant): do NOT
    // delete exit_state and do NOT unsubscribe anti-rug. Phase 24 plan 24-09 Task 6
    // (AUD-DB-003, OD-64, D-23): the trades row stays 'pending' (a position the wallet
    // still holds is open, so every risk limit, the dashboard and resume see it); the
    // exit failure is shown from exit_state (exit_status 'exit_failed_held').
    // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): counted, the error named in the one alert of its streak.
    await nonClosing(position, run.reason, 'exit-error', { heldBalance, heldAboveDust: true, detail: errMsg });
    return false;
}

export function sellFinalityHandler(ctx: ChainContext, run: FullSellRun): FinalityHandler {
    const { tokenAddress, ref, savedExitState, sellRowReady, dustAtSell, recOf, finishClose } = run;
    return async (outcome, info) => {
        await Promise.race([sellRowReady, delay('exit.full-sell-row-wait', 120_000, { unref: true })]);
        if (outcome.kind === 'final') {
            if (!run.closePending) return;
            run.closePending = false;
            const heldAtDepth = await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            });
            if (heldAtDepth <= (await dustAtSell())) {
                finishClose();
                return;
            }
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: heldAtDepth.toString(), op: 'exit.full.held-at-depth' },
                'Sell final, but the re-read balance is above dust: the position is restored as held',
            );
            await restoreHeldOrAlert(ctx, ref, tokenAddress, 'held-at-depth', savedExitState);
            return;
        }
        if (outcome.kind === 'relanded') {
            if (run.sellRowId !== null) updateTradeBlockById.run(outcome.blockNumber, run.sellRowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    sellRowId: run.sellRowId,
                    hash: info.hash,
                    block: outcome.blockNumber,
                    op: 'exit.sell.relanded',
                },
                'Sell relanded in another block after a reorg',
            );
            return;
        }
        const held = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
        if (held <= (await dustAtSell())) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: held.toString(), op: 'exit.sell.reorged-closed' },
                'Sell reorged out, but the wallet no longer holds the position; nothing to restore',
            );
            if (run.closePending) {
                run.closePending = false;
                finishClose();
            }
            return;
        }
        run.closePending = false;
        // AUD-TX-031: decide the sell row's fate from chain truth before the restore's one alert.
        const deadlineSec = run.sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
        const state = run.sellRowId !== null ? await reorgedSellState(ctx, outcome, info, deadlineSec) : 'landed';
        const removable = state === 'cannot-land' && run.sellRowId !== null ? await sellRowForRemoval(ctx, run.sellRowId) : null;
        if (removable) logRemovedSellRow(ctx, removable, 'reorged-out', info.hash);
        const note = removable
            ? `The sell can no longer land: ${removedRowText(removable)}`
            : state === 'can-land'
              ? `The sell could still land, so its trade row ${String(run.sellRowId)} is kept until it lands again or can no longer land.`
              : '';
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', savedExitState, note);
        if (removable) {
            deleteRemovedSellRow(ctx, removable);
            const r = recOf(info.hash);
            if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
            return;
        }
        if (state !== 'can-land' || run.sellRowId === null) return;
        const settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, run.sellRowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    sellRowId: run.sellRowId,
                    hash: info.hash,
                    block: r?.blockNumber ?? null,
                    op: 'exit.sell.relanded-after-reorg',
                },
                'The reorged-out sell landed again; its trade row stays',
            );
            alertNoWait(
                ctx,
                `*[REORG]* ${tokenAddress} sell ${info.hash} landed again after the reorg; its trade row stays and the restored monitor sees the balance.`,
            );
            return;
        }
        const later = await sellRowForRemoval(ctx, run.sellRowId);
        if (!later) return;
        logRemovedSellRow(ctx, later, 'reorged-out', info.hash);
        alertNoWait(ctx, `*[REORG]* ${tokenAddress} sell ${info.hash} was reorged out and can no longer land: ${removedRowText(later)}`);
        deleteRemovedSellRow(ctx, later);
        const r = recOf(info.hash);
        if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
    };
}
