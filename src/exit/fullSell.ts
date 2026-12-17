import { Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import { readEnvNumber, settingsEnv } from '../config/envNumber.ts';
import type { ChainContext, DexConfig, DexConfigV2, DexConfigV3 } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { delay } from '../infra/timers.ts';
import { ExitAbort, exitLadderBudgetMs, isExitAbort, type ExitBudget } from './exitBudget.ts';
import {
    tryAcquireSellLock,
    releaseSellLock,
    requestAntiRugUpgrade,
    markAntiRugAttempt,
    sellLockHolder,
    type SellLockHandoff,
    type SellLockHeld,
    type SellLockRelease,
} from '../infra/concurrency/exitManager.ts';
import { withNonceLock, createNonceLockTicket, type NonceLockErrorCode, type NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import { insertTrade, getExitState, deleteExitState, updateTradeBlockById, markExitAttemptReorgedOut, recordLandedExitSell } from '../infra/db/index.ts';
import type { FinalityHandler } from '../submission/mev/types.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { reconcileInclusion, buildReconcileConfig, startInclusionRecheck, type ReconcileOutcome } from '../submission/mev/reconciliation.ts';
import { bundleTargetBlocks, waitPastTargetBlock } from '../submission/mev/flashbots.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { asTradeId, positionLabel, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';
import {
    type FullSellReason,
    isOperatorSellReason,
    type FullSellReport,
    nonceLockOptsForExit,
    privateAttemptBudget,
    ANTIRUG_PRIVATE_MIN_OUT,
    lockWaitEnded,
    SELL_TX_DEADLINE_SEC,
    PUBLIC_SELL_DEADLINE_SEC,
} from './sellPolicy.ts';
import { privateSellSignedHook, attemptCreatedBlock, ExitAttemptRecorder } from './attemptRecorder.ts';
import type { ExitStateData, ExitStateRow } from './strategyMath.ts';
import {
    buildV2SellTx,
    buildV3SellTx,
    ExitPreemptedByAntiRug,
    exitLegForReason,
    ensureApproval,
    submitPrivateSell,
    type PrivateSellUpgrade,
} from './sellTx.ts';
import { readOriginalTokenAmount, monitorClosed, recordIntentSell } from './liveState.ts';
import {
    reorgedSellState,
    settleReorgedSell,
    sellRowForRemoval,
    removedRowText,
    logRemovedSellRow,
    deleteRemovedSellRow,
    restoreHeldOrAlert,
} from './reorg.ts';
import { routineSellFloor, emergencySellFloor, routineSellNotSent, sellQuoteUsable } from './sellFloor.ts';
import {
    dustThresholdFor,
    isRoutinePaused,
    landedSaleEndsFailures,
    privateMissAlert,
    forgetNonClosingStreak,
    teardownGenuineClose,
    beginPendingClose,
} from './positionMemory.ts';
import { executePublicFallbackSell } from './publicFallbackV2.ts';
import { executePublicFallbackSellV3 } from './publicFallbackV3.ts';
import {
    type NonClosingReason,
    type NonClosingPosition,
    type NonClosingOpts,
    handleNonClosingExit,
    routinePausedSkip,
    rearmPollIfHeld,
    rearmPollOrAlert,
} from './nonClosing.ts';
import { watchExitAttempt } from './attempts.ts';

/**
 * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): when an exit's watchdog gives the exit up (aborts its
 * give-up signal), for the worker watchdog (src/bot.ts installExitWatchdog) and the anti-rug dispatch
 * (src/anti-rug/exitTrigger.ts). It is the exit's own ladder bound (exitLadderBudgetMs over its reason's private
 * attempts), so a missed private attempt still reaches the public fallback. WATCHDOG_BUDGET_MS is a floor under it,
 * never the budget itself.
 */
export function exitGiveUpMs(ctx: ChainContext, reason: FullSellReason): number {
    const floor = readEnvNumber('WATCHDOG_BUDGET_MS');
    let ladder: number;
    try {
        ladder = exitLadderBudgetMs(ctx, privateAttemptBudget(reason));
    } catch (err) {
        // The exit is still attempted: a bound that cannot be computed falls back to the floor, logged.
        ctx.log.error(
            { err, reason, floorMs: floor, op: 'exit.watchdog.ladder-unknown' },
            'The exit ladder bound could not be computed: the watchdog gives up at WATCHDOG_BUDGET_MS',
        );
        return floor;
    }
    return Math.max(floor, ladder);
}

/**
 * Execute a full sell of remaining token balance.
 * Per D-05: sell entire remaining balance after partial sells.
 *
 * Phase 21.2 / Finding A inclusion ladder (D-EXIT-INCLUSION + D-FALLBACK-TRIGGER +
 * D-FALLBACK-NO-DOUBLE-SELL): the exit (1) escalates PRIVATELY with the independent
 * sell-leg ceiling (reason-aware attempts), (2) runs the no-double-sell guard
 * (reconcileInclusion on the last private attempt + a re-fetched balanceOf) if not
 * landed, then (3) falls back to a guaranteed nonce-locked public-mempool sell.
 * The public fallback is an ENGINE PATH, not a bypass flag (D-ROLLBACK).
 *
 * Phase 21.2 / Finding D balance-truth teardown (D-FAILED-EXIT-KEEP-MONITORING +
 * D-BALANCE-IS-TRUTH + D-PERSIST-FAILED-HELD): on BOTH the success path AND the
 * catch the teardown decision is gated on a RE-FETCHED balanceOf. balanceOf <=
 * dust → genuine close (teardownGenuineClose). balanceOf > dust → still held
 * (handleNonClosingExit, plan 24-17 Task 5: KEEP anti-rug + re-arm the poll timer + persist
 * exit_failed_held; bounded routine retries, anti-rug always fires).
 */
export async function executeFullSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    reason: FullSellReason,
    ref: PositionRef,
    reasonDetail: string,
    opts: { signal?: AbortSignal; monitor?: ExitStateData; report?: FullSellReport; budget?: ExitBudget } = {},
): Promise<boolean> {
    const report = opts.report;
    const budget = opts.budget;
    // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the caller's give-up signal (the anti-rug
    // dispatch's watchdog, src/anti-rug/exitTrigger.ts; the exit worker's watchdog,
    // src/utils/exitWatchdog.ts) goes to every wallet nonce-lock acquire of this exit: the approval
    // wraps, the private sell and the public fallback. A caller that gave up has its queued acquire
    // removed at once, so this exit never signs after it. AUD-EXIT-014 (OD-45, D-03): every
    // acquisition of this exit run also carries the run's ticket, which an anti-rug exit of the same
    // token promotes (requestAntiRugUpgrade).
    const ticket = createNonceLockTicket();
    // Plan 24-28 Task 1 (AUD-API-030, IN-41): the dashboard job reads from the run's ticket whether this exit waits for
    // the wallet at any of its acquisitions.
    budget?.attachTicket(ticket);
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget is checked at the start of every locked
    // body of this exit (withNonceLock's atBody, after the grant and before the body's own first statement): a
    // swap or fallback-sell body starts the clock if no approval did, then checks it; an approval body checks it
    // once started (its clock starts only right before an approval is signed, ensureApproval's beforeSign).
    const atBody =
        budget === undefined
            ? undefined
            : (op: string): void => {
                  budget.enter();
                  if (op.endsWith('approve')) {
                      if (budget.startedAt !== null) budget.check();
                      return;
                  }
                  budget.begin('sell-acquisition');
                  budget.check();
              };
    const lockOpts: NonceLockOptions = { signal: opts.signal, ticket, ...(atBody === undefined ? {} : { atBody }) };
    // An anti-rug exit's own run cannot be upgraded (no ticket on its sell-lock entry), so a second
    // anti-rug dispatch of the token while it runs is refused as before (AUD-ANTIRUG-003's claim).
    const sellLock = tryAcquireSellLock(ctx.chain.name, tokenAddress, { ticket: reason === 'anti-rug' ? undefined : ticket, holder: reason });
    if (!sellLock) {
        // AUD-EXIT-014 (OD-45, D-03; AC-40): an anti-rug exit is no longer refused while a routine
        // exit of the same token holds the sell lock. It upgrades that exit (anti-rug settings,
        // priority lane, a partial sell yields) and reports the POSITION's result: the in-flight exit
        // hands it the sell lock when it ends, and the handoff re-reads the balance and sells any
        // remainder with a full anti-rug sell unless the in-flight exit already made an anti-rug
        // attempt. It waits inside this dispatch's watchdog (opts.signal); a watchdog abort cancels
        // the handoff, and the in-flight exit keeps the position monitored.
        if (reason === 'anti-rug') {
            const upgraded = requestAntiRugUpgrade(
                ctx.chain.name,
                tokenAddress,
                (h) => antiRugHandoff(ctx, dex, tokenAddress, feeTier, ref, reasonDetail, h, lockOpts),
                opts.signal,
            );
            if (upgraded !== null) {
                ctx.log.info(
                    { token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.antirug.upgraded-inflight' },
                    "Anti-rug exit upgraded the in-flight exit of the same token; waiting for the position's result",
                );
                const done = await upgraded;
                if (report) Object.assign(report, { sold: done, reason: done ? null : 'the in-flight exit it upgraded left the position held' });
                return done;
            }
        }
        const holder = sellLockHolder(ctx.chain.name, tokenAddress) ?? 'another';
        ctx.log.info({ token: tokenAddress, reason, holder, op: 'exit.sell-lock.held' }, 'Another exit already handling token, skipping');
        // Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): a caller that cleared the token's poll first (the dashboard
        // force-sell, Emergency Sell All) gets it re-armed when the position is still held. Not while a partial
        // sell holds the lock: a monitor armed now would load the stored tiers without the one in flight and
        // could sell that tier again; the partial sell re-arms the poll itself when it ends.
        if (reason !== 'anti-rug' && holder !== 'partial-sell') await rearmPollOrAlert(ctx, dex, tokenAddress, feeTier, ref);
        if (report) Object.assign(report, { sold: false, reason: `sell lock held by the ${holder} exit` });
        return false;
    }
    try {
        // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): an exit queued by a monitor whose position was closed
        // before it ran does nothing (checked with the sell lock held, so no close of the token runs meanwhile):
        // no balance read, no sale, no write. A re-entry into the token is never sold under the closed trade.
        if (opts.monitor !== undefined && monitorClosed(opts.monitor)) {
            ctx.log.info(
                { token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.queued.closed-skip' },
                'Queued exit dropped: its position was closed after it was queued',
            );
            if (report) Object.assign(report, { sold: false, reason: 'position already closed' });
            return false;
        }
        // Finding D bounded-routine-retry gate (D-FAILED-EXIT-KEEP-MONITORING): a position whose routine
        // retries are PAUSED (EXIT_ROUTINE_MAX_FAILURES consecutive failures) submits no ROUTINE exit (no
        // more gas burn); ANTI-RUG exits ALWAYS bypass the pause. Plan 24-17 Task 5 (AUD-EXIT-007, OD-40,
        // D-35): the refusal re-reads the balance (a balance at or below dust is a genuine close, torn
        // down) and keeps the monitor armed, with no failure write, no count and no alert
        // (routinePausedSkip). It runs with the token's sell lock held, so its teardown can never race an
        // in-flight exit of the token (whose close waits for the confirmation depth, AUD-EXIT-020).
        // Plan 24-18 Task 4 (AUD-EXIT-008, OD-41, D-47): an operator sell (dashboard force-sell, Emergency Sell
        // All) bypasses the pause too: the pause alert tells the operator to act manually, and this is the act.
        if (reason !== 'anti-rug' && !isOperatorSellReason(reason) && isRoutinePaused(ctx.chain.name, tokenAddress)) {
            await routinePausedSkip(ctx, { dex, tokenAddress, feeTier, ref }, reason);
            if (report) Object.assign(report, { sold: false, reason: 'routine retries paused' });
            return false;
        }
        const done = await fullSellLocked(ctx, dex, tokenAddress, feeTier, reason, ref, reasonDetail, lockOpts, sellLock, report, budget);
        if (report && done) Object.assign(report, { sold: true, reason: null });
        else if (report && report.sold === null) Object.assign(report, { sold: false, reason: report.reason ?? 'not sold (see the log)' });
        return done;
    } finally {
        const released: SellLockRelease = releaseSellLock(ctx.chain.name, tokenAddress);
        // AUD-TX-032 (OD-45, D-03, D-93): the run has made its last acquisition, so its wallet hold
        // ends. When the sell lock went straight to a waiting anti-rug dispatch, the hold passes with
        // it: antiRugHandoff ends it after its own sell, so no routine waiter runs in between.
        if (released !== 'handed-off') ticket.finish();
        if (released === 'upgrade-cancelled') await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
    }
}

/**
 * AUD-EXIT-014: the waiting anti-rug dispatch's side of the handoff, run with the sell lock just
 * passed to it. The position's result: at or below dust it is closed (true, no further sell); above
 * it, when the in-flight exit made no anti-rug-settings attempt (a partial sell, signed or yielded,
 * or a routine exit that ended before an attempt boundary), the remainder is sold by the normal
 * anti-rug body of executeFullSell, whose failure path keeps the position failed-held, monitored and
 * registered; when the in-flight exit already sold with anti-rug settings and the position is still
 * held, false (that exit's own failed-held handling ran, under the anti-rug reason; the poll is
 * re-armed here if it is not armed).
 */
async function antiRugHandoff(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    ref: PositionRef,
    reasonDetail: string,
    h: SellLockHandoff,
    lockOpts: NonceLockOptions,
): Promise<boolean> {
    // AUD-TX-032 (OD-45, D-03, D-93): the in-flight exit's run handed its wallet hold over with the
    // sell lock; it ends once this handoff has made its last acquisition (the remainder sell's own
    // run holds the wallet between that sell's acquisitions).
    try {
        return await antiRugHandoffBody(ctx, dex, tokenAddress, feeTier, ref, reasonDetail, h, lockOpts);
    } finally {
        h.run?.finish();
    }
}

/** The handoff itself (see {@link antiRugHandoff}). */
async function antiRugHandoffBody(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    ref: PositionRef,
    reasonDetail: string,
    h: SellLockHandoff,
    lockOpts: NonceLockOptions,
): Promise<boolean> {
    if (lockOpts.signal?.aborted) return false;
    const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    if (held <= dust) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-closed' },
            'Upgraded anti-rug exit: the position is closed',
        );
        return true;
    }
    if (h.antiRugAttempted) {
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-still-held' },
            'Upgraded anti-rug exit: the in-flight exit sold with anti-rug settings and the position is still held',
        );
        await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
        return false;
    }
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-remainder' },
        'Upgraded anti-rug exit: selling the remainder with a full anti-rug sell',
    );
    const run = createNonceLockTicket();
    try {
        return await fullSellLocked(ctx, dex, tokenAddress, feeTier, 'anti-rug', ref, reasonDetail, { signal: lockOpts.signal, ticket: run }, h.held);
    } finally {
        run.finish();
    }
}

/**
 * The body of {@link executeFullSell}, run with the token's sell lock held: `sellLock` is the proof (D-03),
 * which its lock-bound helpers take in turn.
 */
async function fullSellLocked(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    reason: FullSellReason,
    ref: PositionRef,
    reasonDetail: string,
    lockOpts: NonceLockOptions,
    sellLock: SellLockHeld,
    report?: FullSellReport,
    budget?: ExitBudget,
): Promise<boolean> {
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
    let announcement: string | null = null;
    const markSigned = (): void => {
        attempt.signedAny = true;
        if (!attempt.announced && announcement !== null) {
            attempt.announced = true;
            alertNoWait(ctx, announcement);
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
        if (reason === 'anti-rug' || ticket?.promoted !== true) return;
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), from: reason, op: 'exit.full.upgraded-to-antirug' },
            'Routine exit upgraded by an anti-rug exit of the same token: continuing with anti-rug settings',
        );
        reason = 'anti-rug';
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
    let sellRowId: number | null = null;
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the exit attempts of this run (the private sell, the public
    // fallback), each recorded before its first send; one still unresolved at the end is re-checked each block.
    let privRec: ExitAttemptRecorder | null = null;
    let fallbackRec: ExitAttemptRecorder | null = null;
    const recOf = (hash: string | null): ExitAttemptRecorder | null => [fallbackRec, privRec].find((r) => r !== null && r.owns(hash)) ?? null;
    // An upper bound of the landed sell's signed swap deadline (set once the ladder knows its leg).
    let sellDeadlineSec: number | null = null;
    let sellRowSettled!: () => void;
    const sellRowReady = new Promise<void>((r) => (sellRowSettled = r));
    // AUD-EXIT-020 (OD-42, D-36): a landed sell that closed the position tears down only the parts
    // that can be undone at once (the row says sold, the poll timers stop, anti-rug unregisters); the
    // exit_state row (the restart state) is deleted only once the sell's inclusion reaches
    // <PREFIX>_CONFIRM_DEPTH and a re-read balance is still at or below dust (closePending).
    let closePending = false;
    const finishClose = (): void => {
        if (ref.kind === 'trade') deleteExitState.run(ref.tradeId);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.full.final-teardown' },
            'Sell final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
        );
    };
    const onSellFinality: FinalityHandler = async (outcome, info) => {
        await Promise.race([sellRowReady, delay('exit.full-sell-row-wait', 120_000, { unref: true })]);
        if (outcome.kind === 'final') {
            if (!closePending) return;
            closePending = false;
            const heldAtDepth: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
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
            if (sellRowId !== null) updateTradeBlockById.run(outcome.blockNumber, sellRowId);
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), sellRowId, hash: info.hash, block: outcome.blockNumber, op: 'exit.sell.relanded' },
                'Sell relanded in another block after a reorg',
            );
            return;
        }
        const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        if (held <= (await dustAtSell())) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: held.toString(), op: 'exit.sell.reorged-closed' },
                'Sell reorged out, but the wallet no longer holds the position; nothing to restore',
            );
            if (closePending) {
                closePending = false;
                finishClose();
            }
            return;
        }
        closePending = false;
        // AUD-TX-031: decide the sell row's fate from chain truth before the restore's one alert.
        const deadlineSec = sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
        const state = sellRowId !== null ? await reorgedSellState(ctx, outcome, info, deadlineSec) : 'landed';
        const removable = state === 'cannot-land' && sellRowId !== null ? await sellRowForRemoval(ctx, sellRowId) : null;
        if (removable) logRemovedSellRow(ctx, removable, 'reorged-out', info.hash);
        const note = removable
            ? `The sell can no longer land: ${removedRowText(removable)}`
            : state === 'can-land'
              ? `The sell could still land, so its trade row ${String(sellRowId)} is kept until it lands again or can no longer land.`
              : '';
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', savedExitState, note);
        if (removable) {
            deleteRemovedSellRow(ctx, removable);
            const r = recOf(info.hash);
            if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
            return;
        }
        if (state !== 'can-land' || sellRowId === null) return;
        const settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, sellRowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    sellRowId,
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
        const later = await sellRowForRemoval(ctx, sellRowId);
        if (!later) return;
        logRemovedSellRow(ctx, later, 'reorged-out', info.hash);
        alertNoWait(ctx, `*[REORG]* ${tokenAddress} sell ${info.hash} was reorged out and can no longer land: ${removedRowText(later)}`);
        deleteRemovedSellRow(ctx, later);
        const r = recOf(info.hash);
        if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
    };

    try {
        adoptUpgrade();
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);

        if (balance === 0n) {
            ctx.log.info({ token: tokenAddress, reason, op: 'exit.cleanup.zero-balance' }, 'Zero balance, cleaning up');
            // GENUINE close (no balance) → teardown (D-BALANCE-IS-TRUTH).
            teardownGenuineClose(ctx, tokenAddress, ref);
            return true;
        }

        // Phase 19 / Plan 19-05 — elevated-gas branch for anti-rug exits per
        // ANTIRUG-08. The gas multiplier (default 2.0×) reflects the higher
        // urgency of front-running a rug pull. All other reasons use the
        // chain's standard gas multiplier (unchanged behavior).
        //
        // Phase 19 Gap-1 closure (2026-05-24): the gas multiplier is
        // threaded into the MEV strategy via the sendTxWithRetry sixth
        // argument. When reason='anti-rug', the chain's anti-rug
        // multiplier (default 2.0 — see CHAIN_TEMPLATES) elevates the
        // EIP-1559 maxFee/priorityFee (or legacy gasPrice) of the
        // populated tx to improve race odds against the rug-puller.
        // For all other reasons, no multiplier is passed (raw feeData,
        // preserving prior behavior for trailing-stop / stop-loss /
        // urgency-market-sell).
        // Plan 24-18 Task 6 (D-48): Emergency Sell All runs at anti-rug speed (the anti-rug gas multiplier).
        const gasMultiplier = reason === 'anti-rug' || reason === 'operator-emergency' ? ctx.chain.antiRug.gasMultiplier : undefined;

        const gasLimit = ctx.chain.gas.maxGasLimit;

        if (!(dex.dexType === 'v3' && feeTier != null) && dex.dexType !== 'v2') {
            ctx.log.error({ token: tokenAddress, dexType: dex.dexType }, 'Unknown DEX type for sell');
            // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): a refusal, so a failed exit (counted, alerted once per
            // streak, routine-paused at EXIT_ROUTINE_MAX_FAILURES), with the position kept armed.
            await nonClosing(position, reason, 'unknown-dex', { detail: `${dex.name}, ${dex.dexType}${dex.dexType === 'v3' ? ', no fee tier' : ''}` });
            return false;
        }

        // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): a routine sell's floor from a fresh sell
        // quote of the amount sold, taken before anything is signed. With no usable floor nothing is
        // approved or sent: not a failed exit (handleNonClosingExit uncounted: no exit_failure_count, no
        // routine pause); the position stays held with its poll armed and the next poll tries again.
        let routineFloor: bigint | null = null;
        if (reason !== 'anti-rug') {
            // Plan 24-18 Task 6 (AUD-API-004, D-48): Emergency Sell All's floor is 15% under the same net quote.
            const f =
                reason === 'operator-emergency'
                    ? await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance)
                    : await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
            if (!f.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, reason, balance, f.cause);
                // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the enumerated no-floor outcome; nothing of this
                // attempt is signed yet, so it is not a failed exit (24-16's rule; plan check round 3). Plan
                // 24-18 Task 6: Emergency Sell All names it no-sell-quote (the same uncounted outcome).
                await nonClosing(position, reason, reason === 'operator-emergency' ? 'no-sell-quote' : 'no-floor', {
                    countsAsFailure: attempt.signedAny,
                    detail: f.cause,
                });
                return false;
            }
            sellQuoteUsable(ctx, tokenAddress, ref);
            routineFloor = f.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason,
                    ...positionLogFields(ref),
                    amountIn: balance.toString(),
                    quote: f.quote.toString(),
                    floor: f.floor.toString(),
                    slippageBps: f.slippageBps,
                    op: 'exit.sell.floor',
                },
                'Routine sell floor from a fresh sell quote of the amount sold',
            );
        }
        // The private sell's amountOutMin at build time: 0 only for an anti-rug exit (an exit an
        // anti-rug exit of the same token upgraded is one, AUD-EXIT-014), the routine floor otherwise.
        const privateSellMinOut = (): bigint => {
            if (reason === 'anti-rug' || ticket?.promoted === true) return ANTIRUG_PRIVATE_MIN_OUT;
            if (routineFloor === null) throw new Error('a routine private sell was built with no floor');
            return routineFloor;
        };

        // Build txBuilder for MEV-protected submission. The private-leg approval
        // signs a tx, so it routes through withNonceLock too (D-NONCE-AUTHORITY-ALL
        // — EVERY signing site, including approvals).
        let txBuilder: () => Promise<TransactionRequest>;
        let approvedAtExit = false;
        // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget starts right before an exit-time approval
        // is signed (the exit's first acquisition that signs), and is checked there.
        const approvalBeforeSign =
            budget === undefined
                ? undefined
                : (): void => {
                      budget.begin('approval-acquisition');
                      budget.check();
                  };
        if (dex.dexType === 'v3' && feeTier != null) {
            // Plan 24-12 Task 10 (D-57): the takeover grant is read first, whatever the call-time reason.
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    approvedAtExit = await ensureApproval(
                        token,
                        dex.swapRouterAddress,
                        balance,
                        ctx.wallet.address,
                        ctx,
                        takeover,
                        tokenAddress,
                        { reason, ticket },
                        approvalBeforeSign,
                    );
                    if (approvedAtExit) markSigned();
                },
                { ...nonceLockOptsForExit(reason, 'approve', ticket), ...lockOpts },
            );
            txBuilder = buildV3SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, feeTier, gasLimit, privateSellMinOut);
        } else {
            const v2 = dex as DexConfigV2;
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    approvedAtExit = await ensureApproval(
                        token,
                        v2.routerAddress,
                        balance,
                        ctx.wallet.address,
                        ctx,
                        takeover,
                        tokenAddress,
                        { reason, ticket },
                        approvalBeforeSign,
                    );
                    if (approvedAtExit) markSigned();
                },
                { ...nonceLockOptsForExit(reason, 'approve', ticket), ...lockOpts },
            );
            txBuilder = buildV2SellTx(v2, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, gasLimit, privateSellMinOut);
        }
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): an exit-time approval can take blocks to settle,
        // so a routine floor taken before it is stale; it is taken again from a fresh sell quote after
        // the approval settled, right before the sell. With no usable floor then, nothing is sent (the
        // same no-floor rule as above, D-28: not a failed exit, the next poll tries again).
        if (approvedAtExit && routineFloor !== null && reason !== 'operator-emergency' && !(reason === 'anti-rug' || ticket?.promoted === true)) {
            const g = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
            if (!g.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, reason, balance, g.cause);
                // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the no-floor outcome after this attempt signed its
                // exit-time approval: an attempt that signed counts once (the default through signedAny).
                await nonClosing(position, reason, 'no-floor', { countsAsFailure: attempt.signedAny, detail: g.cause });
                return false;
            }
            routineFloor = g.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason,
                    ...positionLogFields(ref),
                    amountIn: balance.toString(),
                    quote: g.quote.toString(),
                    floor: g.floor.toString(),
                    slippageBps: g.slippageBps,
                    op: 'exit.sell.floor-requoted',
                },
                'Routine sell floor taken again after the exit-time approval settled (D-32)',
            );
        }

        // ---------------------------------------------------------------------
        // Finding A inclusion ladder (Phase 21.2 / Plan 21.2-06): private escalate
        // → no-double-sell guard → public-mempool fallback. The ladder resolves to
        // a real on-chain tx hash (or null for a no-new-tx close, e.g. the private
        // bundle landed late or the balance is already 0), plus the amount actually
        // sold (`soldAmountIn`).
        // ---------------------------------------------------------------------
        ctx.log.info({ token: tokenAddress, reason, op: 'exit.full.submitted' }, 'Submitting exit sell via MEV-protected path');
        // Phase 19 / Plan 19-05 — D-VIS-LIVE-EXIT prefixes the live anti-rug
        // alert with `*[ANTI-RUG EXIT]*`. Existing reasons keep the prior
        // `*{reason}:*` heading shape (unchanged behavior).
        const alertHeader = reason === 'anti-rug' ? '*[ANTI-RUG EXIT]*' : `*${reason}:*`;
        // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): sent with the attempt's first signature (now, when an
        // exit-time approval was already signed), never by an attempt that signs nothing.
        announcement = `${alertHeader} ${reasonDetail}`;
        if (attempt.signedAny) markSigned();

        let txHash: string | null = null;
        let soldAmountIn: bigint = balance;

        // (1) PRIVATE escalation with the INDEPENDENT sell-leg ceiling, reason-aware
        // attempt budget (anti-rug → 1 quick attempt; routine → MEV_SELL_FALLBACK_
        // ATTEMPTS). escalatePrivateSell normalizes not-landed into a structured
        // result (it does NOT throw) so the ladder can fall through to the public
        // fallback — the GUARANTEED inclusion lever (D-EXIT-INCLUSION).
        const attempts = privateAttemptBudget(reason);
        // INT-NONCE-SELL fix (v6.17 milestone audit): submit the private sell
        // through the per-wallet nonce lock (submitPrivateSell), mirroring the buy
        // seam. Previously this called escalatePrivateSell directly — the ONE
        // signing site executeFullSell left outside withNonceLock after the CR-01
        // worker fix removed the outer lock (D-NONCE-AUTHORITY-ALL).
        if (reason === 'anti-rug') markAntiRugAttempt(ctx.chain.name, tokenAddress);
        const upgrade: PrivateSellUpgrade | undefined =
            ticket && reason !== 'anti-rug'
                ? {
                      ticket,
                      antiRug: () => ({ attempts: privateAttemptBudget('anti-rug'), gasMultiplier: ctx.chain.antiRug.gasMultiplier }),
                      onAntiRugAttempt: () => markAntiRugAttempt(ctx.chain.name, tokenAddress),
                  }
                : undefined;
        // AUD-TX-010 (OD-55, D-17): the sell is priced on its leg (the anti-rug leg for an anti-rug exit).
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the private sell's exit attempt, recorded synchronously with its
        // first signed hash before any send (the strategy's onSigned).
        const createdBlock = await attemptCreatedBlock(ctx);
        const pRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, reason === 'anti-rug' ? 'antirug' : 'full', balance, createdBlock, SELL_TX_DEADLINE_SEC);
        privRec = pRec;
        // Plan 24-18 Task 6 (AUD-API-004, D-48): right before the private sell is signed (its build, inside the
        // swap's locked body) a dashboard sell checks its budget, and Emergency Sell All takes its 15% floor
        // again from a fresh quote (the quote before the lock may be blocks old); with no usable quote nothing is
        // signed (no-sell-quote). The budget is checked again after that quote returns.
        const baseBuilder = txBuilder;
        const sellBuilder =
            budget === undefined && reason !== 'operator-emergency'
                ? baseBuilder
                : async (): Promise<TransactionRequest> => {
                      budget?.check();
                      if (reason === 'operator-emergency' && ticket?.promoted !== true) {
                          const g = await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
                          if (!g.ok) throw new ExitAbort('no-sell-quote', g.cause);
                          routineFloor = g.floor;
                          ctx.log.info(
                              {
                                  token: tokenAddress,
                                  reason,
                                  ...positionLogFields(ref),
                                  amountIn: balance.toString(),
                                  quote: g.quote.toString(),
                                  floor: g.floor.toString(),
                                  slippageBps: g.slippageBps,
                                  op: 'exit.sell.floor-requoted',
                              },
                              'Emergency sell floor taken again from a fresh quote right before the sell is signed',
                          );
                      }
                      budget?.check();
                      return baseBuilder();
                  };
        // Plan 24-27 Task 4 (AUD-EXIT-034, CR-09): the no-double-sell guard's reconcile (2a) and balance re-read
        // (2b) run inside the private sell's lock hold (submitPrivateSell's afterMiss): a buy or any other op of
        // the wallet that would sign at the nonce the missed attempt left free waits until the guard decided.
        let guard: { recon: ReconcileOutcome | null; held: bigint } | null = null;
        // Plan 24-28 Task 2 (AUD-API-022, 24-REVIEW.md WR-39, D-06): a dashboard sell's budget is checked again right
        // after the strategy signed the attempt and before anything of it is sent (the strategy's onSigned hook, inside
        // this sell's wallet lock): the strategy's own reads after the build (nonce, fees) can outlast the budget, and a
        // budget that ended there signs nothing that reaches the network (the throw stops the attempt before its send;
        // the exit ends budget-expired). Plan 24-30 (AUD-TX-052, D-600): a bloXroute nonce cancel's transfer is recorded
        // on the attempt, tagged; it is not this sell, so no budget check and the sell is not marked signed by it. Plan
        // 24-31 (T-24-11213, D-635): the same for a D-57 taker's transaction tagged takeover (privateSellSignedHook).
        const priv = await submitPrivateSell(
            ctx,
            sellBuilder,
            attempts,
            gasMultiplier,
            onSellFinality,
            { ...nonceLockOptsForExit(reason, 'sell', ticket), ...lockOpts },
            upgrade,
            exitLegForReason(reason),
            privateSellSignedHook({ onSigned: pRec.onSigned, markSigned, budget }),
            (prior) => pRec.contest(prior),
            async (missed) => {
                let recon: ReconcileOutcome | null = null;
                if (missed.lastSignedHash && missed.lastNonce != null) {
                    const rcfg = buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain);
                    // Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625; replaces D-466): no second confirm window
                    // under the lock. The escalation already ran the window on this attempt. When the last attempt is
                    // a Flashbots bundle, wait only until the head is past its last target block (after it the bundle
                    // cannot land), then reconcile once with window 0 and release. The wait's bound is elapsed time from
                    // existing settings: the head is past lastTargetBlock (that head + MEV_BUY_TARGET_BLOCKS) about
                    // MEV_BUY_TARGET_BLOCKS + 1 block times after the read that planned it, and RPC_TIMEOUT_MS covers
                    // that read and propagation. waitForHead fixes its end when it starts, logs a failed read and polls
                    // on within the bound, and never sleeps past the end, so a failed or non-advancing head read cannot
                    // extend it (the wait ends at the bound plus at most the one head read in flight). A release at the
                    // bound while the last bundle could still land in a late block is safe: under the lock the public
                    // fallback signs at the same nonce, so a late private landing and the fallback cannot both mine.
                    if (missed.lastTargetBlock !== undefined) {
                        const plannedAt = missed.lastTargetPlannedAt ?? Date.now();
                        const boundMs = Math.max(
                            0,
                            plannedAt + (bundleTargetBlocks() + 1) * ctx.chain.blockTimeMs + readEnvNumber('RPC_TIMEOUT_MS') - Date.now(),
                        );
                        const end = await waitPastTargetBlock(ctx.httpProvider, missed.lastTargetBlock, boundMs, rcfg.pollMs);
                        ctx.log.info(
                            {
                                token: tokenAddress,
                                reason,
                                end,
                                lastTargetBlock: missed.lastTargetBlock,
                                boundMs,
                                signedTxHash: missed.lastSignedHash,
                                submittedNonce: missed.lastNonce,
                                op: 'exit.guard.target-wait',
                            },
                            end === 'passed'
                                ? "No-double-sell guard: the last private attempt's last target block has passed; reconciling it once"
                                : "No-double-sell guard: the bound for the last private attempt's last target block passed; reconciling it once (the public fallback signs at the same nonce)",
                        );
                    }
                    // AUD-TX-051 (CR-14, D-57): a last attempt that is a takeover left unsettled is reconciled
                    // against its lender's receipts too (one nonce, one transaction).
                    recon = await reconcileInclusion(
                        missed.lastSignedHash,
                        missed.lastNonce,
                        ctx.wallet,
                        ctx.httpProvider,
                        0,
                        rcfg.pollMs,
                        missed.lastLenderHashes !== undefined && missed.lastLenderHashes.length > 0 ? { lenderHashes: missed.lastLenderHashes } : {},
                    );
                }
                const held: bigint = recon?.outcome === 'included' ? -1n : await token.balanceOf(ctx.wallet.address);
                guard = { recon, held };
            },
        );
        adoptUpgrade();
        // Plan 24-27 slice 6 (AUD-EXIT-047): a private escalation that ended missed is alerted here, once per failure
        // streak, naming what the exit does next (the helper no longer alerts it on every poll).
        if (!priv.landed && priv.missed) privateMissAlert(ctx, tokenAddress, ref, reason, priv.missed);

        if (priv.landed && priv.txHash) {
            // The private bundle landed (possibly late-reconciled by 21.1). Done.
            txHash = priv.txHash;
            sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
            ctx.log.info({ token: tokenAddress, reason, txHash, op: 'exit.full.private-landed' }, 'Private exit bundle landed');
        } else {
            // (2) NO-DOUBLE-SELL GUARD before going public (D-FALLBACK-NO-DOUBLE-SELL).
            // (2a) Reconcile the last private attempt against chain state. CR-02 fix
            // (21.2-12): priv.lastSignedHash/lastNonce are now the ACTUALLY-BROADCAST
            // tx the strategy sent (surfaced via the BroadcastHandle side-channel) —
            // NOT a throwaway local pre-sign — so reconcileInclusion probes a hash
            // that REALLY hit the chain and can actually detect a late land.
            //   * 'included'        → the private bundle landed late (the LADYS /
            //                         STOP-THE-LINE-02 false-negative class). ABORT the
            //                         public fallback and treat it as a landed sell.
            //   * 'landed-not-ours' → the nonce was consumed but our hash has no
            //                         receipt yet — we CANNOT prove our private sell
            //                         did NOT land. FAIL SAFE toward not-selling-twice
            //                         (CR-02 interim mitigation): do NOT run the public
            //                         fallback on the optimistic balanceOf snapshot;
            //                         keep monitoring (balanceOf truth re-decides
            //                         teardown). A double-sell is the unrecoverable
            //                         harm; a delayed retry is recoverable.
            //   * 'reverted'/'not-landed' → fall through to the balanceOf-truth guard
            //                         (2b): the sell genuinely did not consume the
            //                         tokens, so the re-fetched held balance is the
            //                         authoritative amount to sell.
            // A bounded window/poll from the sell-leg reconcile config.
            let privateInclusionInconclusive = false;
            // The guard's own reads, taken under the private sell's lock hold (above).
            const g: { recon: ReconcileOutcome | null; held: bigint } = guard ?? { recon: null, held: await token.balanceOf(ctx.wallet.address) };
            const recon = g.recon;
            if (recon !== null) {
                if (recon.outcome === 'lost-race') {
                    // The lender (the settling transaction the takeover raced) mined at that nonce: our sell
                    // there can no longer land, so it did not sell. Not inconclusive: the balanceOf-truth
                    // guard (2b) and the public fallback below go on, on the next nonce (the fallback's
                    // takeover check settles a grant still open as lost-race).
                    ctx.log.warn(
                        {
                            token: tokenAddress,
                            reason,
                            signedTxHash: priv.lastSignedHash,
                            submittedNonce: priv.lastNonce,
                            minedPriorHash: recon.hash,
                            op: 'exit.fallback.lost-race',
                        },
                        'No-double-sell guard: the takeover lost the race (the settling transaction mined at its nonce) — our private sell did not land; going on to the public fallback',
                    );
                } else if (recon.outcome === 'included') {
                    txHash = recon.hash ?? priv.lastSignedHash ?? null;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
                    ctx.log.info(
                        { token: tokenAddress, reason, txHash, op: 'exit.fallback.aborted.late-land' },
                        'No-double-sell guard: the private bundle landed late — aborting the public fallback',
                    );
                    alertNoWait(
                        ctx,
                        `*[EXIT GUARD]* ${reason}: private bundle landed late (reconciled) — public fallback ABORTED ` + `to prevent a double-sell.`,
                    );
                } else if (recon.outcome === 'landed-not-ours') {
                    // The submitted nonce was consumed but our broadcast hash has no
                    // receipt. We cannot prove the private sell did NOT land →
                    // FAIL SAFE: do NOT run the public fallback (a double-sell is the
                    // unrecoverable harm). Keep the position held + monitored; the
                    // next poll (or anti-rug) re-evaluates against balanceOf truth.
                    privateInclusionInconclusive = true;
                    ctx.log.warn(
                        {
                            token: tokenAddress,
                            reason,
                            signedTxHash: priv.lastSignedHash,
                            submittedNonce: priv.lastNonce,
                            op: 'exit.fallback.failsafe.inconclusive',
                        },
                        'No-double-sell guard: private inclusion INCONCLUSIVE (landed-not-ours) — failing SAFE, NOT running the public fallback (avoid double-sell)',
                    );
                    alertNoWait(
                        ctx,
                        `*[EXIT GUARD]* ${reason}: private inclusion is INCONCLUSIVE (nonce consumed, our receipt not visible) — ` +
                            `public fallback DEFERRED to avoid a double-sell. Position stays held + monitored; it will retry on the next ` +
                            `poll cycle (anti-rug always still fires). Remediation: inspect whether the private sell landed.`,
                    );
                }
            }

            // CR-02 fail-safe (NF-01): an inconclusive private inclusion must NOT
            // proceed to the public fallback (a double-sell is the unrecoverable harm).
            // But do NOT bare-return — for an anti-rug exit the poll timer was cleared
            // BEFORE the sell (exitTrigger) and is never re-armed by a bare return, and
            // exit_failed_held is never persisted, so the still-held position would be
            // stranded at runtime AND dropped on restart (regressing S-1 / T-21.2-DROPRUG).
            // Apply the SAME balanceOf-truth teardown as the still-held/catch paths:
            // genuine close → tear down; still held → keep anti-rug + RE-ARM the poll
            // timer + persist exit_failed_held. The public fallback stays skipped either way.
            if (privateInclusionInconclusive) {
                const heldNow: bigint = g.held;
                const dustNow = await dustThresholdFor(ctx, tokenAddress, ref);
                if (heldNow <= dustNow) {
                    // The nonce-consuming tx actually closed the position (our private
                    // sell landed after all) — tear down as a genuine close.
                    teardownGenuineClose(ctx, tokenAddress, ref);
                    return true;
                }
                // Still held → KEEP anti-rug + re-arm the poll timer + persist
                // exit_failed_held (restart-resumable), exactly like the still-held path.
                await nonClosing(position, reason, 'private-inconclusive', { heldBalance: heldNow, heldAboveDust: true });
                return false;
            }

            // (2b) If still not resolved, balanceOf is the authoritative truth.
            // Re-fetch the on-chain held balance and sell ONLY what is still held.
            if (txHash === null) {
                const held: bigint = g.held;
                if (held === 0n) {
                    // Already sold (private landed, or a manual/competing sell). Abort
                    // the public fallback — nothing to sell (T-21.2-SELLNOTHING).
                    ctx.log.info(
                        { token: tokenAddress, reason, op: 'exit.fallback.aborted.zero-held' },
                        'No-double-sell guard: re-fetched balance is 0 — aborting the public fallback (already sold)',
                    );
                    alertNoWait(ctx, `*[EXIT GUARD]* ${reason}: re-fetched balance is 0 — public fallback ABORTED (position already closed).`);
                    // txHash stays null; the success teardown below treats it as a close.
                    soldAmountIn = 0n;
                } else if (dex.dexType === 'v2') {
                    // (3) PUBLIC-MEMPOOL FALLBACK (the GUARANTEED exit). Sell ONLY the
                    // re-fetched held balance via the fee-on-transfer-safe router call,
                    // reason-aware slippage, every submit nonce-locked. Plan 24-27 Task 2 (AUD-EXIT-030,
                    // AUD-EXIT-031, D-250): floored at the net-of-tax quote and refused (exit.sell.no-floor)
                    // when that quote fails or the floor would be 0, for every reason, exactly as the V3
                    // fallback below: nothing is sent and the position stays held and armed; the private
                    // sends already signed make it count once.
                    fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
                    budget?.check();
                    // AUD-EXIT-037 (WR-12): a promotion since the private leg is adopted right before the fallback.
                    adoptUpgrade();
                    const v2 = await executePublicFallbackSell(
                        ctx,
                        dex,
                        token,
                        tokenAddress,
                        held,
                        reason,
                        ref,
                        lockOpts,
                        markSellSigned,
                        fallbackRec,
                        fallbackBeforeSend,
                    );
                    if (!v2.sent) {
                        await nonClosing(position, reason, 'v2-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v2.cause });
                        return false;
                    }
                    soldAmountIn = held;
                    txHash = v2.hash;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                } else {
                    // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): the V3 public fallback, one
                    // SwapRouter02 exactInputSingle whose amountOutMinimum is floorFromQuote of a fresh V3
                    // quote of the held amount at the reason's slippage, settled under the leg's ceilings
                    // (D-17, D-57/D-58 as the V2 fallback). Refused (exit.sell.no-floor) when that quote
                    // fails or the floor would be 0: nothing is sent and the position stays held and
                    // armed; the private sends already signed make it count once (case (b)).
                    fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
                    budget?.check();
                    adoptUpgrade();
                    const v3 = await executePublicFallbackSellV3(
                        ctx,
                        dex as DexConfigV3,
                        token,
                        tokenAddress,
                        held,
                        feeTier as number,
                        reason,
                        ref,
                        lockOpts,
                        markSellSigned,
                        fallbackRec,
                        fallbackBeforeSend,
                    );
                    if (!v3.sent) {
                        await nonClosing(position, reason, 'v3-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v3.cause });
                        return false;
                    }
                    soldAmountIn = held;
                    txHash = v3.hash;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                }
            }
        }

        // op:exit.full.executed names the success-criterion-4 op. D-OP-DB-TRUTH:
        // this log is for FILTERING confirmed-exit events, NOT proof an exit happened
        // — the ground truth is the trades.amount_out row + the on-chain receipt below.
        ctx.log.info({ token: tokenAddress, reason, txHash, op: 'exit.full.executed' }, 'Exit sell TX confirmed');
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
        const landedRec = recOf(txHash) ?? fallbackRec ?? privRec;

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
            sellRowId = intentSell.rowId;
        } else if (txHash) {
            sellRowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;
        } else {
            const sellInsert = insertTrade.run(sellRow);
            const sellRowid = (sellInsert as { lastInsertRowid?: number | bigint } | undefined)?.lastInsertRowid;
            sellRowId = sellRowid === undefined ? null : Number(sellRowid);
        }
        // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): a sell of the position landed, so its non-closing alert
        // streak ends (a later non-closing reason alerts again).
        if (txHash) forgetNonClosingStreak(ctx.chain.name, ref);
        // Finding D balance-truth teardown (D-BALANCE-IS-TRUTH), SUCCESS PATH, decided by the balance read above:
        // <= dust: genuine close; > dust: still held (keep anti-rug, re-arm the timer, persist exit_failed_held).
        if (!stillHeldAfterSell) {
            if (ref.kind === 'intent') {
                // No exit_state row to keep until the confirmation depth: the close of an intent-identity
                // position resolves its buy intent closed-before-row at once (teardownIntentClose).
                teardownGenuineClose(ctx, tokenAddress, ref);
            } else if (txHash) {
                // AUD-EXIT-020 (OD-42, D-36): the close of a sell of ours waits for the confirmation
                // depth before its exit_state is deleted (onSellFinality). The private leg's
                // inclusion is already re-checked by the shared reconciliation; a late-landed private
                // sell (the guard's reconcile) and a public fallback sell are watched here.
                // AUD-EXIT-023 (OD-42, D-36): the monitor is closed from here; a restore at depth re-arms a fresh one.
                // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): with the in-memory part of the teardown (the monitor
                // state, the decimals cache, the alert streak), as a genuine close.
                beginPendingClose(ctx, tokenAddress, ref);
                closePending = true;
                let watched = priv.landed && priv.txHash === txHash;
                if (!watched) {
                    let nonce: number | undefined;
                    if (priv.lastSignedHash === txHash && priv.lastNonce != null) nonce = priv.lastNonce;
                    else {
                        try {
                            nonce = (await ctx.httpProvider.getTransaction(txHash))?.nonce;
                        } catch (err) {
                            ctx.log.warn(
                                { token: tokenAddress, ...positionLogFields(ref), txHash, err, op: 'exit.full.close-nonce-read-failed' },
                                "Could not read the landed sell's nonce for its finality re-check; closing now",
                            );
                        }
                    }
                    if (nonce != null) {
                        startInclusionRecheck({
                            hash: txHash,
                            submittedNonce: nonce,
                            receipt: null,
                            lastTargetBlock: null,
                            wallet: ctx.wallet,
                            provider: ctx.httpProvider,
                            finality: {
                                depth: ctx.chain.confirmDepth ?? 3,
                                blockTimeMs: ctx.chain.blockTimeMs ?? 12_000,
                                alert: (m: string) => sendCtxAlert(ctx, m),
                            },
                            onFinality: onSellFinality,
                        });
                        watched = true;
                    }
                }
                if (!watched) {
                    // The sell's nonce could not be read, so no re-check can run: close now, as before.
                    closePending = false;
                    finishClose();
                }
                ctx.log.info(
                    { token: tokenAddress, ...positionLogFields(ref), txHash, watched, op: 'exit.full.close-pending' },
                    'Position closed; exit_state is kept until the sell is final at the confirmation depth',
                );
            } else {
                teardownGenuineClose(ctx, tokenAddress, ref);
            }
            const confirmHeader = reason === 'anti-rug' ? '*[ANTI-RUG EXIT] confirmed*' : `*${reason} confirmed*`;
            alertNoWait(ctx, confirmHeader);
            return true;
        }
        // The sell "succeeded" but the position is STILL HELD (dust check). Keep
        // monitoring rather than tear down — the trade row already recorded the
        // partial sell above; the position keeps anti-rug + a poll timer.
        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a sale landed, so this is not a failed exit (not counted, no
        // pause), and it ends the run of failed exits (the count is reset); the operator is told once per such
        // sale that the wallet still holds the position. (A sale that closed the position resets nothing: its
        // exit_state goes at the confirmation depth, and a reorg that restores it means the sale did not land.)
        if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);
        await nonClosing(position, reason, 'still-held-after-sell', { heldBalance: postSellBalance, heldAboveDust: true, countsAsFailure: false });
        alertNoWait(
            ctx,
            `${reason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${reason}`} sell left tokens:* \`${tokenAddress}\`: a sell landed but the wallet still holds more than dust (balance ${postSellBalance.toString()}). Not a failed exit: the position stays monitored, anti-rug is kept and the poll timer is armed.`,
        );
        return false;
    } catch (e) {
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
                    reason,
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
            const taken = [fallbackRec, privRec].find((r) => r !== null && e.outcome.cancelledHashes.some((h) => r.owns(h)));
            taken?.resolve('preempted-by-antirug', {
                takeoverHash: e.outcome.takeoverHash,
                takenBy: e.outcome.takenBy,
                nonce: e.outcome.nonce,
                cancelledHashes: e.outcome.cancelledHashes,
            });
            // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-57, D-58, OD-17, OD-54): the takeover cancel
            // gets the balance-truth handling but is never a failed exit, signed or not.
            await nonClosing(position, reason, 'preempted-by-antirug', { countsAsFailure: false });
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
                { token: tokenAddress, reason, ...positionLogFields(ref), why: e.why, signedAny: attempt.signedAny, op: 'exit.dashboard-sell.stopped' },
                `Dashboard sell stopped without signing further: ${e.message}`,
            );
            await nonClosing(position, reason, e.why, { countsAsFailure: attempt.signedAny, detail: e.message });
            if (report) report.reason = e.why;
            return false;
        }
        if (lockWaitEnded(e) && report) report.heldBy = (e as { heldBy?: string | null }).heldBy ?? null;
        if (lockWaitEnded(e) && !attempt.signedAny) {
            ctx.log.warn(
                { token: tokenAddress, reason, ...positionLogFields(ref), code: (e as { code: NonceLockErrorCode }).code, op: 'exit.lock-wait.not-counted' },
                'Exit ended at a wallet lock wait before anything was signed: not a failed exit',
            );
            await nonClosing(position, reason, 'lock-wait-ended', { countsAsFailure: false });
            return false;
        }
        // Plan 24-27 Task 4 (AUD-EXIT-042, IN-09): a lock wait that ended after part of this attempt was signed (the
        // public fallback's acquisition, its caller having given up) is a failed exit named for what happened,
        // counted once: 'lock-wait-ended', with its own alert, never the generic 'exit-error'.
        if (lockWaitEnded(e)) {
            const code = (e as { code: NonceLockErrorCode }).code;
            ctx.log.warn(
                { token: tokenAddress, reason, ...positionLogFields(ref), code, op: 'exit.lock-wait.after-signature' },
                'Exit ended at a wallet lock wait after part of it was signed: a counted failed exit',
            );
            await nonClosing(position, reason, 'lock-wait-ended', { detail: `${code}: ${e instanceof Error ? e.message : String(e)}` });
            return false;
        }
        ctx.log.error({ err: e, token: tokenAddress, reason, op: 'exit.full.failed' }, 'Exit sell failed');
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
            const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
            heldBalance = await token.balanceOf(ctx.wallet.address);
        } catch (balErr) {
            // The re-fetch ITSELF failed (RPC down mid-failure). FAIL SAFE toward
            // "still held" — NEVER tear down rug protection on a balance we could
            // not confirm as zero. Treat as held with a sentinel non-zero balance.
            ctx.log.error(
                { err: balErr, token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.failed.balance-refetch-failed' },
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
                { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: heldBalance.toString(), op: 'exit.failed.but-closed' },
                'Exit threw but balanceOf confirms the position is CLOSED — tearing down',
            );
            // teardownGenuineClose marks the trade 'sold' (the position is closed,
            // not failed) + clears timers + deletes exit_state + unsubscribes.
            teardownGenuineClose(ctx, tokenAddress, ref);
            const failHeader =
                reason === 'anti-rug' ? '*[ANTI-RUG EXIT]* sell reported failure but position closed' : `*${reason}* sell reported failure but position closed`;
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
        await nonClosing(position, reason, 'exit-error', { heldBalance, heldAboveDust: true, detail: errMsg });
        return false;
    } finally {
        sellRowSettled();
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): an attempt this run did not settle is decided from chain truth,
        // re-checked each block.
        for (const r of [privRec as ExitAttemptRecorder | null, fallbackRec as ExitAttemptRecorder | null])
            if (r !== null && r.id !== null && r.unresolved()) watchExitAttempt(ctx, r.id);
    }
}
