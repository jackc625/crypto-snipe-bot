import type { ChainContext, DexConfig } from '../chain/index.ts';
import { tryEnqueuePosition, releasePositionQueue } from '../infra/concurrency/exitManager.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import type { ExitStateData } from './strategyMath.ts';
import { executeFullSell } from './fullSell.ts';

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
        for (; i > 0; i--) {
            const prev = this.queue[i - 1];
            if (prev === undefined || !(prev.rank > rank)) break;
        }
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
                const next = this.queue.shift();
                if (next === undefined) break;
                const { item } = next;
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
