import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { hasExitMonitorTimer } from '../infra/concurrency/exitManager.ts';
import { getExitState, markExitFailedHeld } from '../infra/db/index.ts';
import { positionKey, positionLabel, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { armResumeExitMonitor } from './monitorArm.ts';
import { type FullSellReason, routineMaxFailures } from './sellPolicy.ts';
import type { ExitStateRow } from './strategyMath.ts';
import { intentPositions } from './liveState.ts';
import { floorStateKey } from './sellFloor.ts';
import { dustThresholdFor, routinePausedPositions, pauseKey, nonClosingAlerted, teardownGenuineClose } from './positionMemory.ts';

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-57 for the takeover cancel): why a full sell ended
 * without closing the position. Each value is one distinct alert reason of a streak.
 */
export type NonClosingReason =
    | 'unknown-dex'
    | 'no-floor'
    // Plan 24-27 Task 2 (AUD-EXIT-030, D-250): the V2 public fallback refused for want of a floor.
    | 'v2-fallback-no-floor'
    | 'v3-fallback-no-floor'
    | 'private-inconclusive'
    | 'still-held-after-sell'
    | 'lock-wait-ended'
    | 'preempted-by-antirug'
    | 'exit-error'
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's enumerated no-signature outcomes.
    | 'budget-expired'
    | 'no-sell-quote';

/** The position an exit outcome is about (what the re-arm and the records need). */
export interface NonClosingPosition {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    ref: PositionRef;
}

export interface NonClosingOpts {
    /**
     * Whether this outcome is a failed exit. Default true (D-35: saved exit_failed_held, counted, alerted,
     * routine-paused at EXIT_ROUTINE_MAX_FAILURES). False exactly for the enumerated no-signature outcomes
     * reached with the attempt's signedAny flag false (the pre-send no-floor, a lock wait that ended
     * NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED before anything was signed) and for the takeover
     * cancel (preempted-by-antirug, D-57), and for a landed sale that left the position held
     * (still-held-after-sell, plan 24-27 AUD-EXIT-036: a sale landed, so not a failed exit; its caller sends
     * its alert): no exit_failed_held, no count, never the routine pause, no alert of its own.
     * executeFullSell picks it by name; no call site picks it by hand.
     */
    countsAsFailure?: boolean;
    /** The balance already re-read by the caller (-1n: the read failed, assumed held); read here when absent. */
    heldBalance?: bigint;
    /**
     * The caller already judged `heldBalance` above dust (its own dust check, with its fail-safe on a
     * failed decimals read, AUD-EXIT-022): it is not judged again here.
     */
    heldAboveDust?: boolean;
    /** What the alert adds after the reason (an error message, the DEX, the cause of a refused floor). */
    detail?: string;
}

/** The truthful alert of a counted non-closing outcome (sent once per reason per streak). */
function nonClosingAlertText(
    tokenAddress: string,
    exitReason: FullSellReason,
    why: NonClosingReason,
    held: bigint,
    failureCount: number,
    detail: string | undefined,
): string {
    const header = exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${exitReason}`;
    const kept = `The position is STILL HELD (balance ${held < 0n ? 'unknown, assumed held' : held.toString()}); anti-rug protection is kept and the poll timer is armed (failure ${failureCount}/${routineMaxFailures()}); this alert is not repeated while the same reason recurs.`;
    const d = detail ? ` (${detail})` : '';
    switch (why) {
        case 'unknown-dex':
            return `${header} exit not built:* \`${tokenAddress}\`: unknown DEX or fee tier${d}; no sell can be built for it. ${kept} Inspect the position.`;
        case 'v2-fallback-no-floor':
            return `${header} public fallback not sent:* \`${tokenAddress}\`: the private sell did not land and the V2 public fallback has no usable floor (a public sell is never sent at amountOutMin 0)${d}. ${kept}`;
        case 'v3-fallback-no-floor':
            return `${header} public fallback not sent:* \`${tokenAddress}\`: the private sell did not land and the V3 public fallback has no usable quote for its floor${d}. ${kept}`;
        case 'no-floor':
            return `${header} sell not sent:* \`${tokenAddress}\`: no usable floor after an exit-time approval${d}. ${kept}`;
        case 'private-inconclusive':
            return `${header} exit inconclusive:* \`${tokenAddress}\`: the private sell's inclusion could not be proven either way, so no public sell was sent (a double sell is avoided). ${kept}`;
        case 'still-held-after-sell':
            return `${header} sell left tokens:* \`${tokenAddress}\`: a sell landed but the wallet still holds more than dust. ${kept}`;
        case 'lock-wait-ended':
            return `${header} exit not sent:* \`${tokenAddress}\`: its wallet lock wait ended after part of the exit was signed${d}. ${kept}`;
        case 'preempted-by-antirug':
            return `${header} exit cancelled:* \`${tokenAddress}\`: an anti-rug op took its nonce over. ${kept}`;
        case 'exit-error':
            return `${exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT] sell failed:*' : `*${exitReason} sell failed:*`} \`${tokenAddress}\`${d}. ${kept}`;
        case 'budget-expired':
            return `${header} sell stopped:* \`${tokenAddress}\`: the dashboard sell's budget expired after part of the exit was signed${d}. ${kept}`;
        case 'no-sell-quote':
            return `${header} sell not sent:* \`${tokenAddress}\`: no usable sell quote for its floor after part of the exit was signed${d}. ${kept}`;
    }
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35, D-23; D-57 and D-58 for the takeover cancel): the ONE
 * handling of every full-sell outcome that does not close the position (an unknown DEX or fee tier, a
 * V3 private miss whose public fallback had no floor, the pre-send no-floor, an inconclusive private
 * inclusion, a sell that left tokens, a lock wait that ended, the takeover cancel, an exception). It
 * re-reads the balance (balance-is-truth): at or below dust the position is closed and torn down as a
 * genuine close. Above it the position stays `pending` (D-23) and its monitor is re-armed when a caller
 * (the anti-rug dispatch, the dashboard) cleared it; anti-rug stays registered.
 *
 * A counted outcome (countsAsFailure, default true) is a failed exit: exit_status 'exit_failed_held' and
 * exit_failure_count + 1 (markExitFailedHeld; an intent-identity position counts in memory), the routine
 * pause engaged once the count reaches EXIT_ROUTINE_MAX_FAILURES for a reason other than anti-rug (with
 * its one alert, when it engages), and one truthful alert naming the reason, sent only when the reason
 * is new to the position's streak (no outcome alerts on every poll; repeats log exit.failed.held only).
 * An uncounted outcome writes nothing, counts nothing, never pauses and sends no alert of its own (the
 * no-floor and lock-timeout outcomes have their own, and the settle sent the takeover's).
 * Returns 'closed' when the re-read balance closed the position, else 'held'.
 */
export async function handleNonClosingExit(
    ctx: ChainContext,
    p: NonClosingPosition,
    exitReason: FullSellReason,
    why: NonClosingReason,
    opts: NonClosingOpts = {},
): Promise<'closed' | 'held'> {
    const { dex, tokenAddress, feeTier, ref } = p;
    const countsAsFailure = opts.countsAsFailure ?? true;
    let held: bigint;
    if (opts.heldBalance !== undefined) {
        held = opts.heldBalance;
    } else {
        try {
            held = await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            });
        } catch (balErr) {
            ctx.log.error(
                { err: balErr, token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.balance-refetch-failed' },
                'Could not re-read balanceOf after a non-closing exit: failing safe to KEEP monitoring (never strip protection on an unknown balance)',
            );
            held = -1n;
        }
    }
    if (opts.heldAboveDust !== true && held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.nonclosing.closed' },
            'Non-closing exit outcome, but the re-read balance is at or below dust: a genuine close',
        );
        teardownGenuineClose(ctx, tokenAddress, ref);
        return 'closed';
    }

    if (!countsAsFailure) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.nonclosing.uncounted' },
            'Exit ended without closing the position and without a failed exit (nothing of the attempt was signed, a takeover cancelled it, or a landed sale left tokens): no failure recorded; the position stays pending and armed',
        );
        if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
            ctx.log.info(
                { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
                'Re-arming the routine poll timer for a still-held position',
            );
            await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
        }
        return 'held';
    }

    // Persist the distinct lifecycle status + increment the consecutive-failure counter (DB v7). The
    // exit_state row survives, so a restart resumes the position. Plan 24-10 (AUD-BUY-002, D-12): an
    // intent-identity position has no exit_state row; its counter is kept in memory (intentPositions).
    let failureCount = 0;
    if (ref.kind === 'intent') {
        const pos = intentPositions.get(ref.intentId);
        if (pos) failureCount = ++pos.failureCount;
    } else {
        markExitFailedHeld.run(ref.tradeId);
        try {
            const row = getExitState.get(ref.tradeId) as (ExitStateRow & { exit_failure_count?: number }) | undefined;
            failureCount = row?.exit_failure_count ?? 0;
        } catch {
            /* leave 0: still monitored, just not paused yet */
        }
    }

    const streakKey = floorStateKey(ctx.chain.name, ref);
    const alertKey = `${exitReason === 'anti-rug' ? 'anti-rug' : 'routine'}:${why}`;
    let streak = nonClosingAlerted.get(streakKey);
    if (!streak) {
        streak = new Set<string>();
        nonClosingAlerted.set(streakKey, streak);
    }
    const alertNow = !streak.has(alertKey);
    streak.add(alertKey);
    ctx.log.error(
        {
            token: tokenAddress,
            reason: exitReason,
            why,
            ...positionLogFields(ref),
            heldBalance: held.toString(),
            failureCount,
            alerted: alertNow,
            detail: opts.detail,
            op: 'exit.failed.held',
        },
        'Exit FAILED on a STILL-HELD position — keeping anti-rug + the poll timer (balance-is-truth)',
    );

    // RE-ARM the routine poll timer if it was cleared (the anti-rug dispatch and the dashboard clear it
    // before the sell). A routine poll's own interval was never cleared, so it is not armed twice.
    if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
            'Re-arming the routine poll timer for a still-held position (was cleared before the exit)',
        );
        await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
    }

    if (alertNow) alertNoWait(ctx, nonClosingAlertText(tokenAddress, exitReason, why, held, failureCount, opts.detail));

    // Bounded ROUTINE retries (D-FAILED-EXIT-KEEP-MONITORING). Anti-rug NEVER pauses. The pause engages
    // once, with its one alert, when the counted failure that reaches the ceiling arrives.
    const key = pauseKey(ctx.chain.name, tokenAddress);
    if (exitReason !== 'anti-rug' && failureCount >= routineMaxFailures() && !routinePausedPositions.has(key)) {
        routinePausedPositions.add(key);
        ctx.log.fatal(
            {
                token: tokenAddress,
                reason: exitReason,
                why,
                ...positionLogFields(ref),
                failureCount,
                max: routineMaxFailures(),
                op: 'exit.failed.held.routine-paused',
            },
            'ROUTINE exit retries PAUSED after consecutive failures — anti-rug emergency exits still fire',
        );
        alertNoWait(
            ctx,
            `*[EXIT ROUTINE PAUSED]* ${exitReason}: ${failureCount} consecutive failed exits on a still-held position. ` +
                `Routine retries are PAUSED to stop burning gas; anti-rug emergency exits STILL fire. ` +
                `Remediation: inspect the position (sell-reverting? honeypot?) and resume manually.`,
        );
    }
    return 'held';
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; plan check round 4 diff check): a routine exit of a
 * position whose routine exits are already paused. Not a new failure (the counted failure that engaged
 * the pause wrote exit_failed_held and sent the pause alert): the balance is re-read (at or below dust
 * it is a genuine close, torn down as today), the monitor and anti-rug stay armed, and it logs
 * exit.routine.paused-skip at info; no write, no exit_failure_count increment, no alert.
 */
export async function routinePausedSkip(ctx: ChainContext, p: NonClosingPosition, reason: FullSellReason): Promise<void> {
    const { dex, tokenAddress, feeTier, ref } = p;
    let held = -1n;
    try {
        held = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.routine.paused-balance-failed' },
            'Could not read the balance of a paused position; keeping it armed (fail safe)',
        );
    }
    if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
        ctx.log.info(
            { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.routine.paused-closed' },
            'Paused position: the re-read balance is at or below dust, a genuine close',
        );
        teardownGenuineClose(ctx, tokenAddress, ref);
        return;
    }
    if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
        await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
    }
    ctx.log.info(
        { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.routine.paused-skip' },
        'Routine exit retries are paused for this position — skipping submit (anti-rug would still fire)',
    );
}

/** Re-arm the token's poll when the position is still held and no poll is armed (AUD-EXIT-014). */
export async function rearmPollIfHeld(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, ref: PositionRef): Promise<void> {
    if (hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) return;
    try {
        const held = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
        if (held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;
    } catch (err) {
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), err, op: 'exit.antirug.rearm-balance-failed' },
            'Could not read the balance before re-arming; re-arming (fail safe)',
        );
    }
    if (hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) return;
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
        'Re-arming the routine poll timer for a still-held position (the anti-rug dispatch cleared it and gave up)',
    );
    await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
}

/**
 * Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): {@link rearmPollIfHeld} for a caller whose own outcome is already
 * decided (a refused sell, a partial sell that ended): a re-arm that throws never changes that outcome; it is
 * logged and alerted, because the still-held position is then left with no poll.
 */
export async function rearmPollOrAlert(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, ref: PositionRef): Promise<void> {
    try {
        await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
    } catch (err) {
        ctx.log.error(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.rearm.failed' },
            'Could not re-arm the poll of a position that may still be held: it has no exit poll',
        );
        alertNoWait(
            ctx,
            `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): its exit poll could not be re-armed (${err instanceof Error ? err.message : String(err)}); it may have no stop-loss, trailing or urgency exit until the bot restarts. Inspect it.`,
        );
    }
}
