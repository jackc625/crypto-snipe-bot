// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { ethers, Contract } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { registerExitMonitor, tryEnqueuePosition, releasePositionQueue } from '../infra/concurrency/exitManager.ts';
import { upsertExitState, rebaselineExitState, getExitState } from '../infra/db/index.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { asTradeId, positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { bindExitMonitorArm } from './monitorArm.ts';
import { type PartialTier, exitConfig } from './config.ts';
import { probeAmountFor, probePricePerToken, boundedProbePrice } from './pricing.ts';
import {
    type ExitStateData,
    type ExitStateRow,
    VolatilityTracker,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    stateRef,
    serializeExitState,
    deserializeExitState,
} from './strategyMath.ts';
import { liveExitStates, monitorClosed, persistMonitorState } from './liveState.ts';
import { probeQuoteNull, probeQuoteOk } from './sellFloor.ts';
import { readProbeDecimals, usableBaseline } from './positionMemory.ts';
import { executeFullSell } from './fullSell.ts';
import { executePartialSell } from './partialSell.ts';

// Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the position reference every exit link
// carries (its trades row, or its buy intent while that row cannot be written).
export { asTradeId, positionKey, type PositionRef } from '../chain/positionRef.ts';
export {
    isOperatorSellReason,
    nonceLockOptsForExit,
    privateAttemptBudget,
    emergencySlippagePct,
    fallbackSlippagePct,
    ANTIRUG_PRIVATE_MIN_OUT,
} from './sellPolicy.ts';
export type { FullSellReason, FullSellReport } from './sellPolicy.ts';
export { tierTargetKey, parsePartialSellTargets, buildExitConfig, exitConfig } from './config.ts';
export type { PartialTier, ExitConfig } from './config.ts';
export { queryPrice, probeAmountFor, probePricePerToken } from './pricing.ts';
export { privateSellSignedHook, fallbackSellSignedHook, ExitAttemptRecorder } from './attemptRecorder.ts';
export type { AttemptSigned } from './attemptRecorder.ts';
export {
    VolatilityTracker,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    stateRef,
    serializeExitState,
    deserializeExitState,
} from './strategyMath.ts';
export type { ExitStateData, ExitStateRow } from './strategyMath.ts';
export { buildV2SellTx, buildV3SellTx, ExitPreemptedByAntiRug, exitLegForReason, ensureApproval, submitPrivateSell } from './sellTx.ts';
export type { ExitSettleOpts, PrivateSellUpgrade } from './sellTx.ts';
export { registerIntentPosition, liveExitState } from './liveState.ts';
export type { IntentSellRecord } from './liveState.ts';
export { restoreHeldAfterReorg } from './reorg.ts';
export { sellQuoteForFloor, routineSellFloor, emergencySellFloor } from './sellFloor.ts';
export type { SellQuotePosition, RoutineFloor } from './sellFloor.ts';
export { isRoutinePaused, _positionMemoryForTesting, _resetRoutinePauseForTesting, rebindExitPosition, stopMonitoringReorgedBuy } from './positionMemory.ts';
export type { NonClosingReason } from './nonClosing.ts';
export { decideExitAttempt, watchExitAttempt, reconcileExitAttempts } from './attempts.ts';
export { exitGiveUpMs, executeFullSell } from './fullSell.ts';
export { executePartialSell } from './partialSell.ts';

/**
 * Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): a position whose state carries no stored probe (an
 * exit_state row written before schema 13) is re-armed UNBASELINED (D-29): its old entry price and
 * high-water mark were measured with an unknown probe in another unit, so they are dropped, with the
 * trailing activation and the volatility samples; a new probe (one-thousandth of the original token
 * amount) is set and the next good quote is the new baseline. The row is rewritten in place and ONE
 * alert names the token. Completed partial tiers are kept.
 */
/**
 * Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): a resumed position whose completed-tier record predates
 * schema 14 (tiers_legacy): its partial take-profit sells are suspended until it closes; one alert at
 * resume says so in plain words, with the manual route. Stop-loss, trailing, urgency and anti-rug run.
 */
function legacyTiersSuspended(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(stateRef(state)), legacyTierList: state.legacyTierList, op: 'exit.tiers.legacy-suspended' },
        'Partial take-profit sells suspended: the completed-tier record predates the upgrade and cannot be matched to target values',
    );
    alertNoWait(
        ctx,
        `\`${tokenAddress}\` on ${ctx.chain.name}: partial take-profit sells are suspended because its completed-tier record from before this upgrade cannot be matched to target values; ` +
            `stop-loss, trailing, urgency and anti-rug still protect it; to take partial profit, sell from the dashboard (single sell); the suspension ends when the position closes`,
    );
}

function rebaselineLegacyState(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    const ref = stateRef(state);
    state.entryPrice = null;
    state.highWaterMark = null;
    state.trailingActivated = false;
    state.volatilityTracker = new VolatilityTracker();
    state.probeAmountRaw = probeAmountFor(state.originalTokenAmount);
    delete state.tokenDecimals;
    if (ref.kind === 'trade') rebaselineExitState.run({ tradeId: ref.tradeId, probeAmountRaw: state.probeAmountRaw.toString() });
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(ref), probeAmountRaw: state.probeAmountRaw.toString(), op: 'exit.monitor.legacy-rebaselined' },
        'Exit state from before the Phase 24 price fix: re-armed unbaselined with a stored probe; stop-loss and trailing start at the next good quote',
    );
    alertNoWait(ctx, `${tokenAddress}: stop-loss history reset after the Phase 24 price fix; new baseline at the next good quote`);
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): one poll cycle at a time per position. A tick that
 * comes while the previous cycle of the same position is still running is skipped (logged at debug,
 * op exit.poll.skipped-in-flight), so a slow quote or sell decision can never stack overlapping cycles
 * on the one shared state.
 */
function pollTick(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
    clear: () => void,
): () => Promise<void> {
    let inFlight = false;
    return async () => {
        if (inFlight) {
            ctx.log.debug(
                { token: tokenAddress, ...positionLogFields(stateRef(state)), op: 'exit.poll.skipped-in-flight' },
                'Exit poll tick skipped: the previous cycle is still running',
            );
            return;
        }
        inFlight = true;
        try {
            // EXIT-LIVE-01: budget-vs-actual poll telemetry. The engine runs ONE setInterval PER open
            // position, so each cycle evaluates exactly one position → positions:1. `overruns` (plural —
            // locked CONTEXT schema) is durationMs > the configured pollIntervalMs budget.
            const t0 = performance.now();
            const result = await pollExitStrategy(ctx, dex, tokenAddress, feeTier, buyAmountWei, state);
            const durationMs = performance.now() - t0;
            ctx.log.info(
                {
                    op: 'exit.poll.cycle',
                    token: tokenAddress,
                    positions: 1,
                    durationMs,
                    budgetMs: exitConfig.pollIntervalMs,
                    overruns: durationMs > exitConfig.pollIntervalMs,
                },
                'Exit poll cycle',
            );
            // Finding C: a trigger ENQUEUES on the serial worker and returns 'continue', so the interval
            // stays armed; it is cleared only on a genuine close (the 'exited' seam).
            if (result === 'exited') clear();
        } catch (e) {
            ctx.log.error({ err: e, token: tokenAddress }, 'Exit engine poll error');
        } finally {
            inFlight = false;
        }
    };
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): with no usable price this poll, the urgency exit still
 * fires on schedule (its sell's floor comes from the separate held-amount sell quote, D-28; with that
 * unusable too, 24-16's no-floor outcome applies). Returns whether it was enqueued.
 */
function urgencyWithoutPrice(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, state: ExitStateData): boolean {
    if (computeUrgencyMultiplier(state.urgencyStartTs, Date.now()) > 0) return false;
    const detail = 'Urgency market sell at 30min deadline | no usable price quote';
    ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
    enqueueExit({ ctx, dex, tokenAddress, feeTier, ref: stateRef(state), reason: 'urgency-market-sell', reasonDetail: detail, monitor: state });
    return true;
}

// ---------------------------------------------------------------------------
// ExitWorker — serial priority-queue drainer (Phase 21.2 / Finding C)
// D-DECOUPLE-SERIAL-WORKER + D-EXIT-PRIORITY
// ---------------------------------------------------------------------------
//
// THE PROBLEM (Finding C): the 4-attempt sell reconciliation used to run
// synchronously INSIDE pollExitStrategy, blocking the WHOLE poll cycle for
// ~222s (exit.poll.cycle overruns:true). With multiple open positions, NONE
// were polled or exited during that window — one exit's retries starved every
// other position's monitoring.
//
// THE FIX: a poll tick that detects a trigger ENQUEUES {tradeId, reason,
// priority} and returns 'continue' IMMEDIATELY (cadence preserved). A SINGLE
// serial ExitWorker drains a priority queue, submitting ONE sell at a time:
//   * serial-by-construction → nonce-safe for the single wallet (no two submits
//     ever contend for the nonce). SINGLE-LEVEL LOCKING (21.2-12 / CR-01 fix):
//     the drain does NOT wrap the submit in an OUTER withNonceLock — that caused
//     a re-entrant deadlock against executeFullSell's own per-signing-site locks
//     (a non-reentrant promise-chain mutex; the inner acquire chained behind the
//     still-pending outer run, which could not settle until the inner resolved).
//     The authority layer is enforced WHERE the signing happens — every signing
//     site inside executeFullSell (approval, public fallback, partial submit) is
//     individually wrapped in withNonceLock(ctx.chain.name, ctx.wallet.address, ...).
//   * a per-position lock (tryEnqueuePosition/releasePositionQueue in
//     exitManager.ts) prevents the SAME position being enqueued/sold twice
//     (no re-entrant self-sell).
//
// Priority (reason → rank): urgency-market-sell(1) = stop-loss(1) >
// trailing-stop(2). The queue orders the THREE ROUTINE triggers against each
// other (urgency/stop-loss before trailing).
//
// WR-03 (21.2-13) — ANTI-RUG IS NOT QUEUED. The anti-rug exit runs on a DIRECT,
// wall-clock-BOUNDED path (anti-rug/exitTrigger.ts → bounded executeFullSell),
// NOT through this worker — deliberately, for immediacy (a rug is happening NOW;
// routing it behind possibly-queued routine exits would delay the most
// time-critical exit). Rank 0 is therefore RESERVED but NOT EXERCISED in
// production: nothing enqueues an 'anti-rug' item, so the "late anti-rug jumps the
// queue" pre-emption never occurs. (Earlier comments claimed it did — corrected
// here to match the code.) WR-02 bounds the direct anti-rug path with the same
// WATCHDOG_BUDGET_MS the worker watchdog uses, so it is liveness-bounded WITHOUT
// being queued. partial-sell is decoupled to a dedicated non-blocking submit
// (WR-06) — also not via this worker — so rank 3 is likewise reserved/unused here.
//
// This plan ships the worker + queue + per-position lock + poll-tick
// conversion. It does NOT change WHAT executeFullSell does on submit — the
// inclusion ladder (21.2-06) and the balance-truth catch (21.2-07) build on
// this same drain path, sequenced after.

/** Exit reasons the worker can submit (mirrors executeFullSell's reason union). */
export type ExitReason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug';

/** A queued exit: everything the drain loop needs to call executeFullSell. */
export interface ExitWorkItem {
    ctx: ChainContext;
    dex: DexConfig;
    chain?: string; // optional convenience; ctx.chain.name is canonical
    tokenAddress: string;
    feeTier: number | null;
    /** Plan 24-10 Task 4 (AUD-BUY-002, D-12): the position (its trades row, or its buy intent). */
    ref: PositionRef;
    reason: ExitReason;
    reasonDetail: string;
    priority?: number; // explicit override; otherwise derived from reason
    /**
     * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the monitor state that queued this exit. The exit is
     * dropped when that monitor's position was closed before the exit runs.
     */
    monitor?: ExitStateData;
}

/**
 * reason → priority rank (lower = drained first). urgency and stop-loss share
 * rank 1; trailing-stop is rank 2 (drained after them).
 *
 * WR-03 (21.2-13): rank 0 ('anti-rug') is RESERVED but NOT EXERCISED — the
 * anti-rug exit runs on the direct, wall-clock-bounded path (exitTrigger.ts), NOT
 * through this worker, so nothing ever enqueues an 'anti-rug' item. The mapping
 * is kept here (single source of truth for ExitReason → rank) for completeness
 * and so that IF a future plan chose to enqueue anti-rug it would pre-empt
 * correctly; today the queue only ever ranks the three routine triggers.
 */
function reasonRank(reason: ExitReason): number {
    switch (reason) {
        case 'anti-rug':
            return 0; // reserved — anti-rug is NOT queued (WR-03)
        case 'urgency-market-sell':
            return 1;
        case 'stop-loss':
            return 1;
        case 'trailing-stop':
            return 2;
        default:
            return 3;
    }
}

/**
 * The signature of the sell executor the worker drives. Production binds this to
 * the real `executeFullSell`; tests substitute a controllable executor via
 * `_setSellExecutorForTesting` to observe serialization/priority/lock effects
 * without driving the full MEV submit path.
 */
type SellExecutor = (item: ExitWorkItem, signal?: AbortSignal) => Promise<boolean>;

/**
 * The watchdog wrapper the drain loop applies around each per-item submit
 * (Phase 21.2-09 / Finding B, D-WATCHDOG-ABORT). It receives the work item (so
 * it can use the item's own ctx/log for a per-chain alert) and a thunk that
 * runs the (nonce-locked) submit. A budget-overrunning submit is freed via
 * `Promise.race` and the wrapper resolves (e.g. to `false`) so the drain loop
 * KEEPS the bot alive moving to the next queued exit; the stuck position stays
 * held + monitored (21.2-07). The default below is identity (no bounding) so the
 * worker is fully functional even before bot.ts installs the real watchdog and
 * so the worker's own unit tests are unaffected.
 */
// Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the thunk takes the watchdog's give-up signal,
// which the submit passes to every wallet nonce-lock acquire, so an exit the watchdog abandons is
// removed from the lock queue and never signs later.
export type ExitWatchdog = (item: ExitWorkItem, op: (signal: AbortSignal) => Promise<boolean>) => Promise<boolean>;

const identityWatchdog: ExitWatchdog = (_item, op) => op(new AbortController().signal);

const realSellExecutor: SellExecutor = (i, signal) =>
    executeFullSell(i.ctx, i.dex, i.tokenAddress, i.feeTier, i.reason, i.ref, i.reasonDetail, { signal, monitor: i.monitor });

class ExitWorker {
    /** Priority queue kept sorted ascending by rank; stable within a rank (FIFO). */
    private readonly queue: { item: ExitWorkItem; rank: number; seq: number }[] = [];
    private running = false;
    private seq = 0;
    private executor: SellExecutor = realSellExecutor;
    /** Liveness net around each submit (D-WATCHDOG-ABORT); identity until wired. */
    private watchdog: ExitWatchdog = identityWatchdog;

    /** Test seam — substitute the sell executor. */
    setExecutor(fn: SellExecutor): void {
        this.executor = fn;
    }

    /**
     * Install the wall-clock watchdog wrapper applied around each submit
     * (bot.ts owns the policy: budget, Promise.race abort, alert). Process-level
     * liveness is a bot-orchestrator concern (RESEARCH responsibility map), so
     * the worker only exposes the seam; it does not own the budget/alerting.
     */
    setWatchdog(fn: ExitWatchdog): void {
        this.watchdog = fn;
    }

    /** Test seam — reset to a clean state between tests. */
    reset(): void {
        this.queue.length = 0;
        this.running = false;
        this.seq = 0;
        this.executor = realSellExecutor;
        this.watchdog = identityWatchdog;
    }

    /**
     * Enqueue an exit. Skips (returns false) if this position is already
     * queued/in-flight (per-position lock). Otherwise inserts by priority and
     * kicks the drain loop if idle. Returns true if the item was enqueued.
     */
    enqueue(item: ExitWorkItem): boolean {
        const chain = item.ctx.chain.name;
        // Per-position lock: held across the ENTIRE enqueue→drain→settle lifetime
        // (released in the drain loop's finally) so a later poll tick cannot
        // re-enqueue the same position → no re-entrant self-sell.
        if (!tryEnqueuePosition(chain, item.tokenAddress)) {
            item.ctx.log.info(
                { token: item.tokenAddress, reason: item.reason, op: 'exit.worker.skip-duplicate' },
                'Position already queued/in-flight, skipping duplicate enqueue',
            );
            return false;
        }

        const rank = item.priority ?? reasonRank(item.reason);
        const entry = { item, rank, seq: this.seq++ };
        // Insert maintaining ascending rank, FIFO within a rank (stable).
        let i = this.queue.length;
        while (i > 0 && this.queue[i - 1].rank > rank) i--;
        this.queue.splice(i, 0, entry);

        item.ctx.log.info({ token: item.tokenAddress, reason: item.reason, rank, queueDepth: this.queue.length, op: 'exit.worker.enqueued' }, 'Exit enqueued');

        if (!this.running) {
            // Kick the drain loop. We deliberately do NOT await it here — the
            // caller (a poll tick) must return immediately (Finding C).
            void this.drain();
        }
        return true;
    }

    /**
     * Drain loop: dequeue the highest-priority item, submit ONE sell (bounded by
     * the watchdog), release the per-position lock, then continue — strictly one
     * sell at a time. A failed/thrown submit never breaks the loop; the
     * per-position lock is always released in finally.
     */
    private async drain(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            while (this.queue.length > 0) {
                const { item } = this.queue.shift()!;
                const chain = item.ctx.chain.name;
                try {
                    // SINGLE-LEVEL LOCKING (Phase 21.2-12 / CR-01 fix). The worker
                    // does NOT wrap the executor in withNonceLock. executeFullSell
                    // (the default executor) already routes EVERY one of its signing
                    // sites — the private-leg approval (exitEngine.ts:826/829), the
                    // public-fallback approval + swap (executePublicFallbackSell:
                    // 529/538), and executePartialSell's approval + submit — through
                    // withNonceLock(ctx.chain.name, ctx.wallet.address, ...) INTERNALLY. The serial
                    // drain is additionally nonce-safe by construction (one submit at
                    // a time), so the per-wallet authority invariant holds without an
                    // OUTER lock here.
                    //
                    // WHY DOUBLE-LOCKING DEADLOCKS (the CR-01 regression this fixes):
                    // withNonceLock is a NON-REENTRANT promise-chain mutex
                    // (nonceAuthority.ts). If the drain took the wallet's lock for the
                    // WHOLE submit, executeFullSell's inner acquire of the SAME wallet
                    // lock (for its approval / fallback) would chain `.then(op)` behind
                    // the still-pending OUTER run promise — but that outer promise
                    // cannot settle until executeFullSell returns, which is itself
                    // awaiting the inner op → PERMANENT DEADLOCK on every worker-driven
                    // routine exit. The watchdog would free the drain loop, but the
                    // orphaned executeFullSell would never reach its
                    // finally{releaseSellLock}, stranding the per-token sell-lock and
                    // blocking even the DIRECT anti-rug emergency exit for that token.
                    //
                    // The watchdog stays at the worker level (so the whole submit is
                    // wall-clock-bounded — D-WATCHDOG-ABORT) but OUTSIDE any nonce
                    // lock. A budget overrun frees the drain loop; the next queued
                    // exit's own internal locks serialize it correctly. Identity
                    // watchdog until bot.ts installs the real one, so the worker is
                    // correct standalone.
                    await this.watchdog(item, (signal) => this.executor(item, signal));
                } catch (e) {
                    item.ctx.log.error(
                        { err: e, token: item.tokenAddress, reason: item.reason, op: 'exit.worker.submit-failed' },
                        'Exit worker submit failed (loop continues)',
                    );
                } finally {
                    // Release the per-position lock AFTER the sell fully settles
                    // so a future genuine re-trigger can enqueue again.
                    releasePositionQueue(chain, item.tokenAddress);
                }
            }
        } finally {
            this.running = false;
            // A late enqueue that arrived after the while-condition saw an empty
            // queue but before running flipped false would otherwise stall; re-
            // check and restart the loop if anything slipped in.
            if (this.queue.length > 0) void this.drain();
        }
    }
}

registerSingleton('exitEngine', import.meta.filename, EPOCH);
const exitWorker = new ExitWorker();

/**
 * Enqueue an exit for the serial worker (Finding C). A poll tick that detects a
 * trigger calls this and returns 'continue' immediately — it NEVER awaits the
 * sell inline. The worker drains by priority (anti-rug first), one nonce-locked
 * sell at a time, with a per-position lock preventing re-entrant self-sell.
 *
 * @returns true if the exit was enqueued; false if skipped as a duplicate
 *          (position already queued/in-flight).
 */
export function enqueueExit(item: ExitWorkItem): boolean {
    return exitWorker.enqueue(item);
}

/** Test-only: substitute the worker's sell executor (observability seam). */
export function _setSellExecutorForTesting(fn: (item: ExitWorkItem) => Promise<boolean>): void {
    exitWorker.setExecutor(fn);
}

/**
 * Install the wall-clock watchdog wrapper applied around each worker submit
 * (Phase 21.2-09 / Finding B, D-WATCHDOG-ABORT). bot.ts owns the policy (budget,
 * Promise.race abort, Telegram alert) and installs it once at startup; the
 * worker only holds the seam. Default behavior (before install) is identity —
 * the worker is fully functional unbounded, the watchdog only ADDS the liveness
 * net.
 */
export function setExitWorkerWatchdog(fn: ExitWatchdog): void {
    exitWorker.setWatchdog(fn);
}

/** Test-only: install a watchdog wrapper for observability tests. */
export function _setExitWatchdogForTesting(fn: ExitWatchdog): void {
    exitWorker.setWatchdog(fn);
}

/** Test-only: reset the worker to a clean state between tests. */
export function _resetExitWorkerForTesting(): void {
    exitWorker.reset();
}

// ---------------------------------------------------------------------------
// dispatchPartialSell — NON-BLOCKING partial-sell dispatch (Phase 21.2-13 / WR-06)
// ---------------------------------------------------------------------------
//
// WR-06: executePartialSell was `await`ed INLINE on the poll tick. It calls
// sendTxWithRetry → submitWithReconciliation, which polls a bounded confirm window
// (default 45s) PER attempt, so a partial-sell trigger BLOCKED that position's
// poll cycle (and serialized on withNonceLock) for tens of seconds — reintroducing
// the overruns:true poll-loop starvation Finding C removed, for partial sells.
//
// THE FIX (mirrors the full-sell triggers' enqueue-and-return): the poll tick
// calls this and RETURNS 'continue' immediately — it never awaits the confirm
// window inline. executePartialSell runs OFF the poll critical path. Its OWN
// guarantees are unchanged and make this safe:
//   * the per-token sell lock (tryAcquireSellLock, acquired at entry / released in
//     finally) is held for the whole submit, so a later poll tick that re-detects
//     the same unfilled tier is SKIPPED while this is in flight (no duplicate
//     partial; no re-entrant self-sell).
//   * it clamps to the RE-FETCHED on-chain balance (sell only what is held) and
//     nonce-locks the submit (D-NONCE-AUTHORITY-ALL).
//   * on success it mutates the SHARED state.completedTierIndices + records the
//     trade row; the next poll tick persists the updated tiers (and stops
//     re-detecting them). On failure it leaves the position OPEN (Pitfall 6).
//
// The detached promise is given a `.catch` so a rejection can never become an
// unhandled-rejection that crashes the process (the awaited path inside already
// try/catches; this is belt-and-suspenders for the detach boundary).
export function dispatchPartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): void {
    void executePartialSell(ctx, dex, tokenAddress, feeTier, sellAmount, tiers, state, currentMultiple)
        .then((success) => {
            if (success) {
                ctx.log.info(
                    {
                        token: tokenAddress,
                        tiers: tiers.map((t) => `${t.tier.multiple}x`).join(','),
                        priceMultiple: currentMultiple.toFixed(2),
                        op: 'exit.partial.dispatched.completed',
                    },
                    'Partial sell completed (off the poll tick)',
                );
                // Persist the tier completions the partial mutated onto `state` so a
                // restart resumes with them recorded (the poll tick that fired this
                // already returned; persist here on completion). An intent-identity
                // position has no exit_state row (plan 24-10).
                persistMonitorState(state);
            }
        })
        .catch((e: unknown) => {
            ctx.log.error(
                { err: e, token: tokenAddress, op: 'exit.partial.dispatched.error' },
                'Detached partial sell rejected (position left open, will retry next cycle)',
            );
        });
}

/**
 * Format detailed exit reason for Telegram notification.
 * Per D-26: includes strategy context.
 */
export function formatExitReason(
    reason: string,
    ctx: { entryPrice: number; highWaterMark: number; currentPrice: number; priceMultiple: number; effectivePct?: number },
): string {
    const pnlPct = (((ctx.currentPrice - ctx.entryPrice) / ctx.entryPrice) * 100).toFixed(1);
    const sign = ctx.currentPrice >= ctx.entryPrice ? '+' : '';

    switch (reason) {
        case 'trailing-stop': {
            const pullback = (((ctx.highWaterMark - ctx.currentPrice) / ctx.highWaterMark) * 100).toFixed(1);
            return `Trailing stop: peak ${ctx.highWaterMark.toFixed(0)}, pullback ${pullback}% (threshold ${ctx.effectivePct?.toFixed(1)}%) | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        }
        case 'stop-loss':
            return `Fixed stop-loss at ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        case 'urgency-market-sell':
            return `Urgency market sell at 30min deadline | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        default:
            return `Exit: ${reason} at ${ctx.priceMultiple.toFixed(2)}x`;
    }
}

// ---------------------------------------------------------------------------
// Unified Poll Loop & Entry Points
// ---------------------------------------------------------------------------

/**
 * Single poll cycle for a position. Evaluates all 4 exit behaviors in deterministic order:
 * 1. Query price
 * 2. Update high-water mark + volatility tracker
 * 3. Check partial sell tiers (D-06 through D-11)
 * 4. Compute effective trailing stop % (volatility + urgency)
 * 5. Check trailing stop trigger (D-01 through D-05)
 * 6. Below 2x: fixed stop-loss check
 * 7. Urgency hard exit at 30 minutes (D-16 through D-20)
 * 8. Persist state to DB
 *
 * This is called every 5 seconds per position (D-04).
 */
function intentLogFields(state: ExitStateData): { position?: string; intentId?: number } {
    // Plan 24-10: an intent-identity position names itself on its trigger lines; a trade position's
    // lines are unchanged.
    const ref = stateRef(state);
    return ref.kind === 'intent' ? { position: positionKey(ref), intentId: ref.intentId } : {};
}

async function pollExitStrategy(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
): Promise<'continue' | 'exited'> {
    // Step 1: Query price. Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): WETH wei per whole token from
    // the position's stored probe (one-thousandth of the held raw balance at arming) and decimals. Task 3
    // (AUD-EXIT-015, D-30): never the buy amount; a state with no stored probe is re-baselined first.
    void buyAmountWei;
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a closed position's monitor does nothing ('exited' clears its timer).
    if (monitorClosed(state)) return 'exited';
    const ref = stateRef(state);
    if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
    const baselined = state.entryPrice !== null && state.highWaterMark !== null;
    const probe = state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount);
    const decimals = state.tokenDecimals ?? (await readProbeDecimals(ctx, tokenAddress, ref));
    if (state.probeAmountRaw !== undefined && state.tokenDecimals === undefined && decimals !== null) {
        state.tokenDecimals = decimals;
        persistMonitorState(state);
    }
    // Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): the quote is bounded by RPC_TIMEOUT_MS; a timeout is a
    // null quote (it counts toward the D-29 streak), so a slow RPC never holds the poll for ethers' 300 s.
    const quoted = decimals === null ? null : await boundedProbePrice(ctx, dex, tokenAddress, feeTier, probe, decimals, ref);
    // AUD-EXIT-023: the position was closed while this poll awaited its reads: nothing more (no trigger, no
    // partial sell, no exit_state write for the closed trade).
    if (monitorClosed(state)) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.poll.closed-skip' },
            'Exit poll ended: the position was closed while the poll was in flight',
        );
        return 'exited';
    }
    // A NaN or Infinity price is no price (D-30); before the baseline, a 0 is not one either.
    const currentPrice = quoted !== null && Number.isFinite(quoted) && (baselined || quoted > 0) ? quoted : null;
    if (currentPrice === null) {
        if (quoted !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(quoted), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        // Plan 24-17 Task 1 (AUD-EXIT-002, D-29): counted toward the null-quote streak alert. Task 2
        // (D-30): the urgency exit still fires on schedule without a price.
        await probeQuoteNull(ctx, tokenAddress, ref, baselined);
        urgencyWithoutPrice(ctx, dex, tokenAddress, feeTier, state);
        return 'continue';
    }
    probeQuoteOk(ctx, tokenAddress, ref);

    // Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): an unbaselined monitor takes its baseline from the
    // first good quote (entry price and high-water mark both that price), persisted at once; the
    // urgency window keeps counting from the buy (urgencyStartTs is never moved).
    if (state.entryPrice === null || state.highWaterMark === null) {
        state.entryPrice = currentPrice;
        state.highWaterMark = currentPrice;
        persistMonitorState(state);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), entryPrice: currentPrice.toFixed(0), op: 'exit.monitor.baselined' },
            'Exit monitor baselined at the first good price quote',
        );
    }
    const entryPrice = state.entryPrice;
    const priceMultiple = currentPrice / entryPrice;

    // Step 2: Update high-water mark (D-02) and volatility tracker (D-15)
    if (currentPrice > state.highWaterMark) {
        state.highWaterMark = currentPrice;
    }
    const highWaterMark = state.highWaterMark;
    state.volatilityTracker.addSample(currentPrice);

    // Step 3: Detect partial sell tiers (D-06 through D-11). WR-06: the partial
    // submit runs OFF the poll critical path (dispatchPartialSell, never awaited
    // inline). NF-02: only DETECT here and DEFER the dispatch to the END of the
    // tick (after the full-exit checks). Each full-exit trigger (trailing/stop/
    // urgency) ENQUEUES + returns 'continue' BEFORE the deferred dispatch, so a
    // same-tick full exit PREEMPTS the partial (a full exit makes the partial moot
    // — it must not be silently no-op'd by the partial holding the per-token
    // sell-lock, which was the prior same-tick behavior).
    let pendingPartial: { sellAmount: bigint; unfilledTiers: { tier: PartialTier; index: number }[] } | null = null;
    if (exitConfig.partialSellTiers.length > 0) {
        // Plan 24-17 Task 9 (AUD-EXIT-025, D-36): a legacy tier row's partial-tier sells are suspended.
        const unfilledTiers = state.tiersLegacy === true ? [] : getUnfilledTiers(exitConfig.partialSellTiers, state.completedTierIndices, priceMultiple);
        if (unfilledTiers.length > 0) {
            // D-08: combine all missed tiers into a single transaction.
            pendingPartial = {
                sellAmount: calculatePartialSellAmount(state.originalTokenAmount, unfilledTiers),
                unfilledTiers,
            };
        }
    }

    // Step 4: Compute effective trailing stop %
    const volMultiplier = state.volatilityTracker.getMultiplier();
    const urgencyMult = computeUrgencyMultiplier(state.urgencyStartTs, Date.now());
    const effectivePct = computeEffectiveTrailingPct(exitConfig.trailingStopPct, volMultiplier, urgencyMult);

    // Step 5: Check trailing stop (only active at >= 2x per D-01)
    if (state.trailingActivated) {
        const triggerPrice = highWaterMark * (1 - effectivePct / 100);
        if (currentPrice <= triggerPrice) {
            const detail = formatExitReason('trailing-stop', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
                effectivePct,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.trailing-stop' }, 'Trailing stop triggered');
            // Finding C: ENQUEUE + return immediately — never await the sell on
            // the poll critical path. The serial ExitWorker drains it (priority
            // anti-rug>urgency=stop-loss>trailing) one nonce-locked sell at a
            // time; the per-position lock skips a duplicate enqueue if this
            // position is already queued/in-flight. We return 'continue' (NOT
            // 'exited') so the interval stays armed — the position keeps polling
            // until a GENUINE close tears it down (worker/teardown, 21.2-07).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'trailing-stop',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    } else if (priceMultiple >= 2.0) {
        // D-01: Activate trailing stop at 2x
        state.trailingActivated = true;
        ctx.log.info({ token: tokenAddress, priceMultiple: priceMultiple.toFixed(2), op: 'exit.trailing.activated' }, 'Trailing stop activated at 2x');
    }

    // Step 6: Below 2x: fixed stop-loss (D-01)
    if (!state.trailingActivated) {
        const fixedStopPrice = entryPrice * (1 - exitConfig.stopLossPct / 100);
        if (currentPrice <= fixedStopPrice) {
            const detail = formatExitReason('stop-loss', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.stop-loss' }, 'Fixed stop-loss triggered');
            // Finding C: enqueue + return 'continue' (see trailing-stop note).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'stop-loss',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    }

    // Step 7: Urgency hard exit at 30 minutes (D-17, D-20)
    if (urgencyMult <= 0.0) {
        const detail = formatExitReason('urgency-market-sell', {
            entryPrice: entryPrice,
            highWaterMark: highWaterMark,
            currentPrice,
            priceMultiple,
        });
        ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
        // Finding C: enqueue + return 'continue' (see trailing-stop note).
        enqueueExit({
            ctx,
            dex,
            tokenAddress,
            feeTier,
            ref: stateRef(state),
            reason: 'urgency-market-sell',
            reasonDetail: detail,
            monitor: state,
        });
        return 'continue';
    }

    // NF-02: dispatch the partial NOW — reaching here means NO full exit fired this
    // tick (each full-exit trigger returns 'continue' on fire), so the partial is
    // not preempted. Runs OFF the poll critical path (WR-06); the per-token
    // sell-lock still prevents a duplicate partial while one is in flight.
    if (pendingPartial) {
        dispatchPartialSell(ctx, dex, tokenAddress, feeTier, pendingPartial.sellAmount, pendingPartial.unfilledTiers, state, priceMultiple);
    }

    // Step 8: Persist state to DB for restart resilience (D-23). An intent-identity position keeps its
    // state in memory only (plan 24-10: exit_state references trades(id)); it is seeded into exit_state
    // when the position is rebound to its trade row.
    persistMonitorState(state);

    ctx.log.debug(
        {
            token: tokenAddress,
            priceMultiple: priceMultiple.toFixed(3),
            hwm: highWaterMark.toFixed(0),
            trailing: state.trailingActivated,
            effectivePct: effectivePct.toFixed(1),
            volMult: volMultiplier.toFixed(2),
            urgencyMult: urgencyMult.toFixed(3),
        },
        'Exit engine tick',
    );

    return 'continue';
}

/**
 * Start unified exit monitoring for a position. Creates a single 5s setInterval
 * that handles all 4 exit behaviors (D-21). Replaces the 3 separate monitor calls
 * (monitorStopLoss + monitorTakeProfit + scheduleTimedSell) and their V3 variants.
 *
 * @param ctx - Chain context (provider, wallet, chain config)
 * @param dex - DEX config (V2 or V3 discriminated union)
 * @param tokenAddress - Token contract address
 * @param feeTier - V3 fee tier (null for V2)
 * @param buyAmountNative - Amount spent to buy (native currency string, e.g. '0.01')
 * @param tradeId - Trade row ID from DB for exit_state linkage
 * @param originalTokenAmount - Token amount received from buy (BigInt)
 * @param sellTaxBps - Plan 24-16 Task 1 (AUD-EXIT-001, D-28): the sell tax the buy's honeypot verdict
 *   measured (bps), carried on the position for its net-of-tax V2 sell floor; omitted when none
 */
export async function startExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
    originalTokenAmount: bigint,
    sellTaxBps?: number,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a trade reference behaves exactly as before; an intent
    // reference (a landed buy whose trades row cannot be written yet) keeps its state in memory and
    // writes no exit_state row (it references trades(id)).
    const tradeId = asTradeId(ref) ?? 0;

    // Query initial price for entry_price baseline. Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): a
    // failed first quote no longer leaves the position unmonitored. The monitor is armed UNBASELINED
    // (entry price and high-water mark null, saved as NULL), its interval starts, stop-loss and trailing
    // wait for the first good quote, which sets the baseline, the urgency exit counts from now (the
    // buy), and EXIT_NULL_QUOTE_ALERT_COUNT consecutive null quotes (this one included) send one alert.
    // Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price is WETH wei per whole token from a probe of
    // one-thousandth of the held raw balance, with the token's decimals read once; both are kept with
    // the entry. A 0, NaN or Infinity probe price is rejected (unbaselined, re-probed next poll).
    const probeAmountRaw = probeAmountFor(originalTokenAmount);
    const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
    const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
    const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
    if (entryPrice === null) {
        if (entryQuote !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(entryQuote), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
            'Exit monitor armed UNBASELINED: the first price quote failed; stop-loss and trailing start at the first good quote',
        );
        await probeQuoteNull(ctx, tokenAddress, ref, false);
    } else {
        probeQuoteOk(ctx, tokenAddress, ref);
    }

    // Build initial state
    const state: ExitStateData = {
        tradeId,
        ...(ref.kind === 'intent' ? { ref } : {}),
        entryPrice,
        highWaterMark: entryPrice,
        trailingActivated: false,
        completedTierIndices: new Set(),
        originalTokenAmount,
        urgencyStartTs: Date.now(),
        volatilityTracker: new VolatilityTracker(),
        ...(sellTaxBps !== undefined ? { sellTaxBps } : {}),
        probeAmountRaw,
        ...(tokenDecimals !== null ? { tokenDecimals } : {}),
    };

    // Seed volatility tracker with first sample (an unbaselined monitor's first sample is its first good quote)
    if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);

    // Persist initial state (D-23); an intent-identity state stays in memory.
    if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));
    liveExitStates.set(positionKey(ref), state);

    ctx.log.info(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            entryPrice: entryPrice === null ? null : entryPrice.toFixed(0),
            dex: dex.name,
            feeTier,
            pollMs: exitConfig.pollIntervalMs,
            trailingStopPct: exitConfig.trailingStopPct,
            tiers: exitConfig.partialSellTiers.map((t) => `${t.multiple}x:${t.percent}%`).join(',') || 'none',
            op: 'exit.monitor.started',
        },
        'Exit monitor started',
    );

    // Create the unified poll interval (D-04: 5s, D-21: single loop); plan 24-17 Task 4 (AUD-EXIT-005):
    // one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    // Register in timer registry for cleanup on shutdown/external sell
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

/**
 * Resume exit monitoring for a pending trade after bot restart.
 * Loads exit_state from DB (D-23, D-24) and resumes the poll loop.
 * If no exit_state row exists (trade was bought before Phase 7),
 * creates initial state as if the monitor just started.
 */
export async function resumeExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    const tradeId = asTradeId(ref) ?? 0;

    // Try loading persisted state. Plan 24-10 (AUD-BUY-002, D-12): an intent-identity position has
    // no exit_state row; its monitor's in-memory state (kept while its timer was cleared) resumes.
    const memory = ref.kind === 'intent' ? liveExitStates.get(positionKey(ref)) : undefined;
    const row = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;

    let state: ExitStateData;
    if (memory) {
        state = memory;
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from its in-memory state',
        );
    } else if (row) {
        state = deserializeExitState(row);
        // Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): resume (and the re-arm after a failed exit, which
        // comes through here) uses the stored probe, decimals and sell tax, never the current snipe
        // amount; a row with no stored probe (written before schema 13) is re-baselined unbaselined.
        if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
        if (state.tiersLegacy === true) legacyTiersSuspended(ctx, tokenAddress, state);
        ctx.log.info(
            {
                token: tokenAddress,
                tradeId,
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                trailing: state.trailingActivated,
                completedTiers: Array.from(state.completedTierIndices),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from DB state',
        );
    } else {
        // No exit_state row -- trade predates Phase 7. Start fresh. Plan 24-17 Task 1 (AUD-EXIT-002, D-29):
        // a failed quote arms the monitor unbaselined here too, never "skipping" the position. Task 2 (D-30):
        // the probe is one-thousandth of the held balance, with the decimals read once.
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);
        const probeAmountRaw = probeAmountFor(balance);
        const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
        const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
        const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
        if (entryPrice === null) {
            ctx.log.error(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
                'Exit monitor resumed UNBASELINED: the price quote failed; stop-loss and trailing start at the first good quote',
            );
            await probeQuoteNull(ctx, tokenAddress, ref, false);
        } else {
            probeQuoteOk(ctx, tokenAddress, ref);
        }

        // The original token amount is the balance (best available approximation), read above.
        state = {
            tradeId,
            ...(ref.kind === 'intent' ? { ref } : {}),
            entryPrice,
            highWaterMark: entryPrice,
            trailingActivated: false,
            completedTierIndices: new Set(),
            originalTokenAmount: balance,
            urgencyStartTs: Date.now(),
            volatilityTracker: new VolatilityTracker(),
            probeAmountRaw,
            ...(tokenDecimals !== null ? { tokenDecimals } : {}),
        };
        if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);
        if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));

        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), entryPrice: entryPrice === null ? null : entryPrice.toFixed(0) },
            'Created fresh exit state for pre-Phase7 trade',
        );
    }

    // Start poll loop (same as startExitMonitor but using loaded/created state); plan 24-17 Task 4
    // (AUD-EXIT-005): one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    liveExitStates.set(positionKey(ref), state);
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

// Plan 27-10 REFACTOR R1 (D-32; named import-time exception E5): bind the monitor re-arm the sell paths
// call (armResumeExitMonitor, armStartExitMonitor). It stores two function references and does no I/O;
// it comes after registerSingleton, so a refused second copy cannot rebind.
bindExitMonitorArm({ resumeExitMonitor, startExitMonitor });
