import { logger } from './logger';
import { EPOCH } from '../guards/epoch';
import { registerSingleton } from '../guards/singleton';
import type { NonceLockTicket } from './nonceAuthority';

const log = logger.child({ module: 'exitManager' });

// ── Per-token selling mutex ──────────────────────────────────────────
// JavaScript is single-threaded. The "race" occurs when two async interval
// callbacks both evaluate their sell condition as true in rapid succession.
// The check-and-set on the Map is synchronous and atomic within a single
// event loop tick.
//
// Multi-chain: keys are "chain:tokenAddress" composites to prevent
// cross-chain collisions. Legacy single-arg overloads preserved.

registerSingleton('exitManager', __filename, EPOCH);

// ── Same-token anti-rug upgrade (Phase 24 plan 24-05, AUD-EXIT-014; OD-45, D-03; AC-40) ──────
// The entry of a held sell lock carries the in-flight exit's nonce-lock ticket. An anti-rug exit
// that finds the lock held by a routine exit of the same token no longer gives up: it requests an
// upgrade (requestAntiRugUpgrade), which promotes the ticket (a queued wallet-lock waiter of that
// exit moves to the priority lane at once; every later acquisition of it takes the priority lane;
// a full exit holding the wallet lock switches to anti-rug settings at its next attempt boundary,
// and a partial sell yields without signing), and waits for the POSITION's result: when the
// in-flight exit releases the sell lock, the lock passes straight to the waiting anti-rug dispatch
// (no poll tick or other exit can take it in between), whose handoff re-reads the balance and, when
// the in-flight exit made no anti-rug-settings attempt and the position is still held, sells the
// remainder with a full anti-rug sell.

/** What the waiting anti-rug dispatch learns when the in-flight exit hands it the sell lock. */
export interface SellLockHandoff {
    /** True when the in-flight exit made an attempt with anti-rug settings after the upgrade. */
    antiRugAttempted: boolean;
    /**
     * AUD-TX-032 (OD-45, D-03, D-93): the in-flight exit's run ticket. Its wallet hold passes to the
     * dispatch with the sell lock, and the handoff calls finish() once it has made its last
     * acquisition.
     */
    run: NonceLockTicket | null;
}

/** How a release ended (see {@link releaseSellLock}). */
export type SellLockRelease = 'released' | 'handed-off' | 'upgrade-cancelled';

interface UpgradeRequest {
    handoff: (h: SellLockHandoff) => Promise<boolean>;
    signal: AbortSignal | undefined;
    promise: Promise<boolean>;
    resolve(v: boolean): void;
}

interface SellLockEntry {
    /** The in-flight exit run's nonce-lock ticket; null for an exit an upgrade cannot reach. */
    ticket: NonceLockTicket | null;
    antiRugAttempted: boolean;
    upgrade: UpgradeRequest | null;
    /** Plan 24-18 Task 4 (AUD-EXIT-008, D-47): the exit holding the lock (its reason), for a refused caller's report. */
    holder: string;
}

const sellingTokens = new Map<string, SellLockEntry>();

function sellLockKey(chainOrToken: string, tokenAddress?: string): string {
    return tokenAddress ? `${chainOrToken}:${tokenAddress.toLowerCase()}` : chainOrToken.toLowerCase();
}

export function tryAcquireSellLock(tokenAddress: string): boolean;
export function tryAcquireSellLock(chainName: string, tokenAddress: string, opts?: { ticket?: NonceLockTicket; holder?: string }): boolean;
export function tryAcquireSellLock(chainOrToken: string, tokenAddress?: string, opts: { ticket?: NonceLockTicket; holder?: string } = {}): boolean {
    const key = sellLockKey(chainOrToken, tokenAddress);
    if (sellingTokens.has(key)) return false;
    sellingTokens.set(key, { ticket: opts.ticket ?? null, antiRugAttempted: false, upgrade: null, holder: opts.holder ?? 'exit' });
    return true;
}

/** Plan 24-18 Task 4 (AUD-EXIT-008, D-47): the exit holding the token's sell lock (its reason), or null when free. */
export function sellLockHolder(chainName: string, tokenAddress: string): string | null {
    return sellingTokens.get(sellLockKey(chainName, tokenAddress))?.holder ?? null;
}

/**
 * Release the per-token sell lock. When an anti-rug upgrade waits (requestAntiRugUpgrade) and its
 * caller has not given up, the lock is not freed: it passes in this same synchronous step to the
 * waiting dispatch, whose handoff runs next and frees the lock when it ends ('handed-off'). When the
 * waiting dispatch gave up (its watchdog aborted), the lock is freed and 'upgrade-cancelled' tells
 * the in-flight exit to re-arm the token's poll if the position is still held (the anti-rug
 * dispatch cleared its timers). Otherwise 'released'.
 */
export function releaseSellLock(tokenAddress: string): SellLockRelease;
export function releaseSellLock(chainName: string, tokenAddress: string): SellLockRelease;
export function releaseSellLock(chainOrToken: string, tokenAddress?: string): SellLockRelease {
    const key = sellLockKey(chainOrToken, tokenAddress);
    const entry = sellingTokens.get(key);
    const up = entry?.upgrade ?? null;
    if (entry === undefined || up === null) {
        sellingTokens.delete(key);
        return 'released';
    }
    if (up.signal?.aborted) {
        sellingTokens.delete(key);
        up.resolve(false);
        log.warn(
            { key, op: 'exit.antirug.upgrade-cancelled' },
            'The in-flight exit ended after the anti-rug dispatch gave up; the sell lock is freed and the in-flight exit keeps the position monitored',
        );
        return 'upgrade-cancelled';
    }
    const handoff: SellLockHandoff = { antiRugAttempted: entry.antiRugAttempted, run: entry.ticket };
    // The dispatch owns the lock now (no ticket: an upgrade cannot reach it, and a second anti-rug
    // dispatch arriving now is refused as before).
    sellingTokens.set(key, { ticket: null, antiRugAttempted: false, upgrade: null, holder: 'anti-rug' });
    log.info({ key, antiRugAttempted: handoff.antiRugAttempted, op: 'exit.antirug.handoff' }, 'Sell lock handed straight to the waiting anti-rug dispatch');
    void Promise.resolve()
        .then(() => up.handoff(handoff))
        .then(
            (v) => up.resolve(v),
            (err: unknown) => {
                log.error({ key, err, op: 'exit.antirug.handoff-failed' }, 'The anti-rug handoff threw; the dispatch reports failure');
                up.resolve(false);
            },
        )
        .finally(() => {
            releaseSellLock(chainOrToken, tokenAddress as string);
        });
    return 'handed-off';
}

/**
 * An anti-rug exit found the sell lock held (AUD-EXIT-014, OD-45, D-03; AC-40). Returns null when
 * no exit an upgrade can reach holds the lock (none, an anti-rug exit, or a handoff in progress):
 * the caller runs its normal path. Otherwise it promotes the in-flight exit's ticket (a repeat
 * request joins the pending one; it takes over the handoff and signal only when the pending
 * requester gave up, AUD-EXIT-038) and returns a promise of the POSITION's
 * result, which `handoff` computes once the in-flight exit hands over the sell lock. The promise
 * never rejects (a throwing handoff resolves false).
 */
export function requestAntiRugUpgrade(
    chainName: string,
    tokenAddress: string,
    handoff: (h: SellLockHandoff) => Promise<boolean>,
    signal?: AbortSignal,
): Promise<boolean> | null {
    const key = sellLockKey(chainName, tokenAddress);
    const entry = sellingTokens.get(key);
    if (entry === undefined || entry.ticket === null) return null;
    if (entry.upgrade !== null) {
        entry.ticket.promote();
        // Plan 24-27 Task 5 (AUD-EXIT-038, WR-13): a pending upgrade whose requester gave up (its signal aborted)
        // takes the live requester's handoff and signal, keeping the promise, so the release hands the sell lock to
        // the dispatch still waiting instead of freeing it with no handoff.
        if (entry.upgrade.signal?.aborted === true && signal?.aborted !== true) {
            entry.upgrade.handoff = handoff;
            entry.upgrade.signal = signal;
            log.info(
                { key, op: 'exit.antirug.upgrade-rejoined' },
                'The anti-rug dispatch that requested the upgrade gave up; the live dispatch takes its handoff',
            );
        }
        return entry.upgrade.promise;
    }
    let resolve!: (v: boolean) => void;
    const promise = new Promise<boolean>((r) => (resolve = r));
    entry.upgrade = { handoff, signal, promise, resolve };
    entry.ticket.promote();
    log.info({ key, op: 'exit.antirug.upgrade-requested' }, 'Anti-rug exit upgrades the in-flight routine exit of the same token');
    const waiting = upgradeWaiters.get(key);
    if (waiting) {
        upgradeWaiters.delete(key);
        for (const wake of waiting) wake();
    }
    return promise;
}

// ── Upgrade-flag readers (D-57, D-58; 24-12's settle helper reads both) ──────────────────────
const upgradeWaiters = new Map<string, Array<() => void>>();

/** True while the in-flight exit holding {chain, token}'s sell lock has been upgraded by an anti-rug exit. */
export function antiRugUpgradeRequested(chainName: string, tokenAddress: string): boolean {
    return sellingTokens.get(sellLockKey(chainName, tokenAddress))?.upgrade != null;
}

/** A wait for an anti-rug upgrade of one {chain, token} (whenAntiRugUpgradeRequested). */
export interface AntiRugUpgradeWait {
    /** Resolves when the upgrade arrives (at once if it already has). Never rejects. */
    promise: Promise<void>;
    /**
     * AUD-EXIT-029 (IN-12): removes this waiter from the token's list (its promise then stays pending).
     * The waiting settle calls it when it ends, so a later, unrelated upgrade of the token wakes nothing of
     * it. A repeat call changes nothing.
     */
    dispose(): void;
}

/**
 * Waits for an anti-rug exit to upgrade the in-flight exit of {chain, token} (the flag
 * {@link antiRugUpgradeRequested} reads), at once if it already has. The caller disposes the wait when
 * it stops waiting.
 */
export function whenAntiRugUpgradeRequested(chainName: string, tokenAddress: string): AntiRugUpgradeWait {
    const key = sellLockKey(chainName, tokenAddress);
    if (antiRugUpgradeRequested(chainName, tokenAddress)) return { promise: Promise.resolve(), dispose: () => {} };
    let wake!: () => void;
    const promise = new Promise<void>((resolve) => (wake = resolve));
    const list = upgradeWaiters.get(key) ?? [];
    list.push(wake);
    upgradeWaiters.set(key, list);
    const dispose = (): void => {
        const current = upgradeWaiters.get(key);
        if (current === undefined) return;
        const i = current.indexOf(wake);
        if (i < 0) return;
        current.splice(i, 1);
        if (current.length === 0) upgradeWaiters.delete(key);
    };
    return { promise, dispose };
}

/** The in-flight exit of {chain, token} made an attempt with anti-rug settings (see SellLockHandoff). */
export function markAntiRugAttempt(chainName: string, tokenAddress: string): void {
    const entry = sellingTokens.get(sellLockKey(chainName, tokenAddress));
    if (entry) entry.antiRugAttempted = true;
}

// ── Per-position queued/in-flight lock (Phase 21.2 / Finding C) ──────────
// SIBLING of the sell-lock Map above, NOT a replacement. The sell-lock is
// acquired INSIDE executeFullSell for the brief window of a single submit; it
// is released the moment that submit settles. The serial ExitWorker, however,
// needs a lock that spans the ENTIRE lifetime a position is "owned" by the
// worker — from the instant a poll tick enqueues it, through the queue wait,
// through the (possibly multi-attempt) drain, until the sell fully settles.
// Without this wider lock the SAME position could be enqueued by a later poll
// tick while its first enqueue is still queued/in-flight → a re-entrant
// self-sell (double-spend class). Same single-threaded check-and-set atomicity
// reasoning as the sell-lock Map: the get/set on this Map is synchronous within
// one event-loop tick, so two concurrent poll ticks for the same position
// cannot both observe an unlocked state.
//
// Keyed identically ("chain:tokenAddress" composite, lowercased) so it lines up
// with the sell-lock / timer-registry / nonce-authority keying conventions.

const queuedPositions = new Map<string, boolean>();

function positionKey(chainName: string, tokenAddress: string): string {
    return `${chainName}:${tokenAddress.toLowerCase()}`;
}

/**
 * Acquire the per-position worker lock for {chain, token}. Returns true if the
 * caller now OWNS the position (it was free); false if it is already
 * queued/in-flight (the caller must skip — no re-entrant self-sell). The lock
 * is held across the whole enqueue→drain→settle lifetime and released via
 * {@link releasePositionQueue}.
 */
export function tryEnqueuePosition(chainName: string, tokenAddress: string): boolean {
    const key = positionKey(chainName, tokenAddress);
    if (queuedPositions.get(key)) return false;
    queuedPositions.set(key, true);
    return true;
}

/**
 * Release the per-position worker lock for {chain, token} after the sell
 * settles, so a future GENUINE re-trigger can enqueue the position again.
 */
export function releasePositionQueue(chainName: string, tokenAddress: string): void {
    queuedPositions.delete(positionKey(chainName, tokenAddress));
}

/**
 * Test-only: clear both the sell-lock and per-position-queue Maps so each test
 * starts from a clean state (underscore prefix signals test-only — mirrors
 * `_resetNonceChainsForTesting` in nonceAuthority.ts).
 */
export function _resetSellLocksForTesting(): void {
    sellingTokens.clear();
    queuedPositions.clear();
    upgradeWaiters.clear();
}

// ── Timer registry ───────────────────────────────────────────────────
// Tracks all active setInterval/setTimeout handles keyed by token address.
// Multi-chain: keys are "chain:tokenAddress" composites.
// When any exit mechanism fires (stop-loss, take-profit, timed sell),
// clearAllTimersForToken() cancels the others to prevent double-sells.

interface TokenTimers {
    stopLossInterval?: ReturnType<typeof setInterval>;
    takeProfitInterval?: ReturnType<typeof setInterval>;
    timedSellTimeout?: ReturnType<typeof setTimeout>;
    exitMonitorInterval?: ReturnType<typeof setInterval>;
}

const timerRegistry = new Map<string, TokenTimers>();

export function registerStopLoss(token: string, interval: ReturnType<typeof setInterval>): void;
export function registerStopLoss(chainName: string, token: string, interval: ReturnType<typeof setInterval>): void;
export function registerStopLoss(
    chainOrToken: string,
    tokenOrInterval: string | ReturnType<typeof setInterval>,
    interval?: ReturnType<typeof setInterval>,
): void {
    let key: string;
    let timerHandle: ReturnType<typeof setInterval>;
    if (interval !== undefined && typeof tokenOrInterval === 'string') {
        // Multi-chain overload: (chainName, token, interval)
        key = `${chainOrToken}:${tokenOrInterval.toLowerCase()}`;
        timerHandle = interval;
    } else {
        // Legacy overload: (token, interval)
        key = chainOrToken.toLowerCase();
        timerHandle = tokenOrInterval as ReturnType<typeof setInterval>;
    }
    const entry = timerRegistry.get(key) || {};
    entry.stopLossInterval = timerHandle;
    timerRegistry.set(key, entry);
}

export function registerTakeProfit(token: string, interval: ReturnType<typeof setInterval>): void;
export function registerTakeProfit(chainName: string, token: string, interval: ReturnType<typeof setInterval>): void;
export function registerTakeProfit(
    chainOrToken: string,
    tokenOrInterval: string | ReturnType<typeof setInterval>,
    interval?: ReturnType<typeof setInterval>,
): void {
    let key: string;
    let timerHandle: ReturnType<typeof setInterval>;
    if (interval !== undefined && typeof tokenOrInterval === 'string') {
        key = `${chainOrToken}:${tokenOrInterval.toLowerCase()}`;
        timerHandle = interval;
    } else {
        key = chainOrToken.toLowerCase();
        timerHandle = tokenOrInterval as ReturnType<typeof setInterval>;
    }
    const entry = timerRegistry.get(key) || {};
    entry.takeProfitInterval = timerHandle;
    timerRegistry.set(key, entry);
}

export function registerTimedSell(token: string, timeout: ReturnType<typeof setTimeout>): void;
export function registerTimedSell(chainName: string, token: string, timeout: ReturnType<typeof setTimeout>): void;
export function registerTimedSell(chainOrToken: string, tokenOrTimeout: string | ReturnType<typeof setTimeout>, timeout?: ReturnType<typeof setTimeout>): void {
    let key: string;
    let timerHandle: ReturnType<typeof setTimeout>;
    if (timeout !== undefined && typeof tokenOrTimeout === 'string') {
        key = `${chainOrToken}:${tokenOrTimeout.toLowerCase()}`;
        timerHandle = timeout;
    } else {
        key = chainOrToken.toLowerCase();
        timerHandle = tokenOrTimeout as ReturnType<typeof setTimeout>;
    }
    const entry = timerRegistry.get(key) || {};
    entry.timedSellTimeout = timerHandle;
    timerRegistry.set(key, entry);
}

// --- Phase 7: Unified exit monitor timer (single interval per position) ---
//
// Phase 24 plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): the exit-monitor intervals are kept per
// POSITION (src/utils/positionRef.ts positionKey: 'trade:<id>' or 'intent:<id>') under their
// "chain:token" key, so a second open trade of a token (a deliberate buy of a held token) no longer
// replaces the first trade's monitor: re-registering a position replaces only that position's own
// interval. A caller that names no position registers the token's single default one (the old
// one-per-token behaviour, for callers that never hold two). Clearing a token (a whole-balance exit,
// a dashboard sell, the anti-rug exit) still clears every position of it.

const DEFAULT_POSITION = 'token';
const exitMonitors = new Map<string, Map<string, ReturnType<typeof setInterval>>>();

export function registerExitMonitor(
    chainName: string,
    tokenAddress: string,
    interval: ReturnType<typeof setInterval>,
    position: string = DEFAULT_POSITION,
): void {
    const key = `${chainName}:${tokenAddress.toLowerCase()}`;
    // Clear the token's legacy timers and this position's previous interval (safety: prevents leak).
    const existing = timerRegistry.get(key);
    if (existing) {
        if (existing.stopLossInterval) clearInterval(existing.stopLossInterval);
        if (existing.takeProfitInterval) clearInterval(existing.takeProfitInterval);
        if (existing.timedSellTimeout) clearTimeout(existing.timedSellTimeout);
        timerRegistry.delete(key);
    }
    let positions = exitMonitors.get(key);
    if (!positions) exitMonitors.set(key, (positions = new Map()));
    const previous = positions.get(position);
    if (previous) clearInterval(previous);
    positions.set(position, interval);
}

/** Move a position's exit-monitor interval to its new key (an intent-identity position rebound to its trade row). */
export function rebindExitMonitor(chainName: string, fromPosition: string, toPosition: string): boolean {
    for (const [key, positions] of exitMonitors) {
        if (!key.startsWith(`${chainName}:`)) continue;
        const interval = positions.get(fromPosition);
        if (!interval) continue;
        positions.delete(fromPosition);
        const previous = positions.get(toPosition);
        if (previous && previous !== interval) clearInterval(previous);
        positions.set(toPosition, interval);
        return true;
    }
    return false;
}

/** Stop one position's exit monitor, leaving the token's other positions polled. */
export function clearExitMonitor(chainName: string, tokenAddress: string, position: string): void {
    const key = `${chainName}:${tokenAddress.toLowerCase()}`;
    const positions = exitMonitors.get(key);
    const interval = positions?.get(position);
    if (!positions || !interval) return;
    clearInterval(interval);
    positions.delete(position);
    if (positions.size === 0) exitMonitors.delete(key);
}

function clearExitMonitorsForKey(key: string): void {
    const positions = exitMonitors.get(key);
    if (!positions) return;
    for (const interval of positions.values()) clearInterval(interval);
    exitMonitors.delete(key);
}

/**
 * Phase 21.2 / Finding D (D-FAILED-EXIT-KEEP-MONITORING) — report whether a
 * routine exit-monitor poll interval is currently armed for {chain, token}.
 *
 * The anti-rug live-exit path calls {@link clearAllTimersForToken} BEFORE the
 * sell (exitTrigger.ts:222) to eliminate the poll-loop race. If that anti-rug
 * sell then FAILS on a STILL-HELD position, the balance-truth catch must RE-ARM
 * the routine poll timer (a still-held position must end with BOTH anti-rug
 * registered AND a poll timer armed). This predicate lets the catch re-arm ONLY
 * when the timer was actually cleared — it never double-arms a position whose
 * routine interval is still running (e.g. a failed trailing-stop, where the
 * interval was never cleared because routine triggers return 'continue').
 *
 * Keyed identically to the timer registry ("chain:token" composite, lowercased).
 */
export function hasExitMonitorTimer(chainName: string, tokenAddress: string, position?: string): boolean {
    const key = `${chainName}:${tokenAddress.toLowerCase()}`;
    const positions = exitMonitors.get(key);
    if (!positions) return false;
    // Plan 24-10 Task 8 (AUD-EXIT-018): with a position named, that position's own monitor; else any.
    return position === undefined ? positions.size > 0 : positions.has(position);
}

export function clearAllTimersForToken(token: string): void;
export function clearAllTimersForToken(chainName: string, token: string): void;
export function clearAllTimersForToken(chainOrToken: string, token?: string): void {
    const key = token ? `${chainOrToken}:${token.toLowerCase()}` : chainOrToken.toLowerCase();
    clearExitMonitorsForKey(key);
    const entry = timerRegistry.get(key);
    if (!entry) return;
    if (entry.stopLossInterval) clearInterval(entry.stopLossInterval);
    if (entry.takeProfitInterval) clearInterval(entry.takeProfitInterval);
    if (entry.timedSellTimeout) clearTimeout(entry.timedSellTimeout);
    if (entry.exitMonitorInterval) clearInterval(entry.exitMonitorInterval);
    timerRegistry.delete(key);
}

export function clearAllTimers(): void {
    for (const key of Array.from(exitMonitors.keys())) clearExitMonitorsForKey(key);
    const keys = Array.from(timerRegistry.keys());
    for (const key of keys) {
        const entry = timerRegistry.get(key);
        if (!entry) continue;
        if (entry.stopLossInterval) clearInterval(entry.stopLossInterval);
        if (entry.takeProfitInterval) clearInterval(entry.takeProfitInterval);
        if (entry.timedSellTimeout) clearTimeout(entry.timedSellTimeout);
        if (entry.exitMonitorInterval) clearInterval(entry.exitMonitorInterval);
        timerRegistry.delete(key);
    }
}
