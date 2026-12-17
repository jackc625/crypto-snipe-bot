// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { ethers, Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import {
    tryAcquireSellLock,
    releaseSellLock,
    registerExitMonitor,
    tryEnqueuePosition,
    releasePositionQueue,
    type SellLockRelease,
} from '../infra/concurrency/exitManager.ts';
import { withNonceLock, createNonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import {
    insertTrade,
    upsertExitState,
    rebaselineExitState,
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
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { asTradeId, positionKey, positionLabel, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';
import { bindExitMonitorArm } from './monitorArm.ts';
import { nonceLockOptsForExit, SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import { type PartialTier, tierTargetKey, exitConfig } from './config.ts';
import { probeAmountFor, probePricePerToken, boundedProbePrice } from './pricing.ts';
import { attemptCreatedBlock, ExitAttemptRecorder } from './attemptRecorder.ts';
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
import { buildV2SellTx, buildV3SellTx, takeoverInput, ExitPreemptedByAntiRug, ensureApproval } from './sellTx.ts';
import { liveExitStates, monitorClosed, persistMonitorState, recordIntentSell } from './liveState.ts';
import {
    reorgedSellState,
    settleReorgedSell,
    sellRowForRemoval,
    removedRowText,
    logRemovedSellRow,
    deleteRemovedSellRow,
    restoreHeldOrAlert,
} from './reorg.ts';
import { routineSellFloor, routineSellNotSent, probeQuoteNull, probeQuoteOk, sellQuoteUsable } from './sellFloor.ts';
import { readProbeDecimals, usableBaseline, dustThresholdFor, landedSaleEndsFailures, teardownGenuineClose, beginPendingClose } from './positionMemory.ts';
import { rearmPollOrAlert } from './nonClosing.ts';
import { watchExitAttempt } from './attempts.ts';
import { executeFullSell } from './fullSell.ts';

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
