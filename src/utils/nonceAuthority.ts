// src/utils/nonceAuthority.ts
//
// Per-wallet nonce-serialization authority (D-NONCE-AUTHORITY-ALL, Phase 21.2
// Finding C). The spine that eliminates the nonce-collision / double-spend class
// bot-wide.
//
// ── Why a per-wallet lock ─────────────────────────────────────────────────────
// JavaScript is single-threaded, but signing is async: two `await`ed submit
// paths for the SAME wallet can interleave at their await points and both end up
// asking the RPC for `getTransactionCount('latest')`, get the same value, and
// sign two txs against one nonce — a double-spend / nonce collision. Every
// signing op for one wallet runs strictly after the previous one settles, so no
// two ever contend for a nonce.
//
// ── Structure (Phase 24 plan 24-05, RESEARCH Pattern 1) ──────────────────────
// Each wallet has one `WalletLock`: the current holder and two FIFO queues of waiters, the
// priority lane (anti-rug exits) and the routine lane (everything else). A release hands the lock to
// the head of the priority queue first, else the routine queue (D-02, AC-24).
// Every state change of a lock (taking it, handing it to the next waiter, adding
// or removing a waiter) happens in one synchronous step with no `await` in
// between, so two callers can never both act on one lock state (the same
// atomicity reasoning as the sell-lock Map in `exitManager.ts`).
//
// The keys the CURRENT async call chain holds are kept in an AsyncLocalStorage
// store, entered only with `run()` (never `enterWith()`, which is experimental
// and leaks into later event handlers). A holder is marked inactive when its op
// settles, so a continuation that inherited the store but runs after the release
// does not count as holding the lock.
//
// ── COMPOSES WITH the re-fetch-'latest'-per-attempt scheme (D-NONCE-SAFE-RETRY)
// This lock does NOT compute or cache nonces. The op passed in still re-fetches
// `provider.getTransactionCount(wallet.address, 'latest')` per attempt exactly as
// `reconciliation.ts` does. The lock only guarantees those re-fetches never run
// concurrently for one wallet. It is additive to 21.1's scheme, not a
// replacement.
//
// ── DO NOT use ethers `NonceManager` ─────────────────────────────────────────
// `NonceManager` optimistically predicts/caches nonces locally; that is the
// OPPOSITE discipline to D-NONCE-SAFE-RETRY (which deliberately re-fetches
// 'latest' and stops on advance). `NonceManager` would fight the re-fetch scheme
// and reintroduce the very collisions this module prevents. It is intentionally
// absent here.
//
// Keying mirrors the rest of the codebase: `wallet.address.toLowerCase()`
// (lowercase so checksummed / non-checksummed / mixed-case addresses for the
// same wallet share one lock — see exitManager.ts:19-21, detector.ts registry).
//
// `withNonceLock` MUST stay a function declaration in this module with the op at
// argument index 1: the signing census (scripts/check-signing-census.ts) only
// recognizes a lock call whose callee is that declaration (Pitfall 4).
import { AsyncLocalStorage } from 'node:async_hooks';
import { EPOCH } from '../guards/epoch';
import { registerSingleton } from '../guards/singleton';
import { readEnvNumber } from './envNumber';
import { logger } from './logger';
import { sendTelegramAlert } from './notifier';

registerSingleton('nonceAuthority', __filename, EPOCH);

const log = logger.child({ module: 'nonce-authority' });

/** Which queue a waiter joins. The priority queue is served first; each queue in arrival order. */
export type NonceLockLane = 'priority' | 'routine';

export type NonceLockErrorCode = 'NONCE_LOCK_REENTRANT' | 'NONCE_LOCK_WAIT_TIMEOUT' | 'NONCE_LOCK_ABORTED' | 'NONCE_LOCK_PREEMPTED';

/** The setting that bounds a wait in each lane (D-06; 24-FIX-PROTOCOL.md section 11). */
const WAIT_BOUND_KEY: Readonly<Record<NonceLockLane, string>> = {
    routine: 'NONCE_LOCK_WAIT_MS',
    priority: 'NONCE_LOCK_PRIORITY_WAIT_MS',
};

/**
 * Reads both lock-wait bounds once, so a malformed value refuses boot (startMultiChainBot) instead of
 * failing the first contended signing op. Throws EnvNumberError naming the key, the value and the range.
 */
export function assertNonceLockBounds(): void {
    readEnvNumber(WAIT_BOUND_KEY.routine);
    readEnvNumber(WAIT_BOUND_KEY.priority);
}

/** A typed nonce-lock failure (same shape as ProcessLockError in processLock.ts). */
export class NonceLockError extends Error {
    readonly code: NonceLockErrorCode;
    /** The wallet whose lock this is (lowercased). */
    readonly wallet: string;
    /** The op holding the lock when this error was raised, or null. */
    readonly heldBy: string | null;
    /** The op that asked for the lock. */
    readonly requestedBy: string;

    constructor(
        code: NonceLockErrorCode,
        message: string,
        fields: { wallet: string; heldBy: string | null; requestedBy: string },
        cause?: unknown,
    ) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'NonceLockError';
        this.code = code;
        this.wallet = fields.wallet;
        this.heldBy = fields.heldBy;
        this.requestedBy = fields.requestedBy;
    }
}

/** Options of {@link withNonceLock}. */
export interface NonceLockOptions {
    /** Queue to wait in. Default 'routine'. */
    lane?: NonceLockLane;
    /** Dotted name of the operation, used in logs and errors. Default 'unnamed'. */
    op?: string;
    /**
     * The caller's own give-up (D-06): already aborted, the call rejects at once with
     * NONCE_LOCK_ABORTED; aborted while queued, the waiter is removed at once and rejects the same
     * way; aborted after the lock was granted but before the op's first statement, the op never runs
     * and the lock passes straight to the next waiter. Once the op has started, an abort does not
     * release the lock early (the op's calls are bounded by D-04's per-call timeouts).
     */
    signal?: AbortSignal;
}

/** What a lock holder can ask about its own hold (see {@link currentNonceLockScope}). */
export interface NonceLockScope {
    /** True while another op waits for this wallet and wants this holder to make room. */
    yieldRequested(): boolean;
    /** Hand the lock to the waiting op and take it back after it. */
    stepAside(): Promise<void>;
}

interface Holder {
    readonly key: string;
    readonly lane: NonceLockLane;
    readonly op: string;
    /** True from the grant until the op settles. */
    active: boolean;
}

/**
 * A queued acquire. Exactly one of three things ends its wait, each in one synchronous step that
 * first checks `state` is still 'queued' (grant boundary, review L130@0b6e6a0): a release grants it
 * (the lock is handed over, its timer cleared and its abort listener detached together), its wait
 * timer rejects it with NONCE_LOCK_WAIT_TIMEOUT, or its caller's signal rejects it with
 * NONCE_LOCK_ABORTED (each of those two takes it out of the queue first). So a waiter is either
 * granted and runs, or rejected and never runs; never both and never neither.
 */
interface Waiter {
    readonly lane: NonceLockLane;
    readonly op: string;
    state: 'queued' | 'granted' | 'rejected';
    timer: ReturnType<typeof setTimeout> | null;
    detachAbort: (() => void) | null;
    resolve(holder: Holder): void;
    reject(err: NonceLockError): void;
}

interface WalletLock {
    holder: Holder | null;
    /** Priority-lane waiters (anti-rug exits) in arrival order; served before any routine waiter. */
    priority: Waiter[];
    /** Routine-lane waiters in arrival order. */
    routine: Waiter[];
}

// One lock per wallet address (lowercased).
const locks = new Map<string, WalletLock>();
// The wallet keys the current async call chain holds.
const held = new AsyncLocalStorage<ReadonlyMap<string, Holder>>();

function lockFor(key: string): WalletLock {
    let lock = locks.get(key);
    if (!lock) {
        lock = { holder: null, priority: [], routine: [] };
        locks.set(key, lock);
    }
    return lock;
}

/** Send an alert without ever letting its failure (or a synchronous throw) touch the lock. */
function alertSafely(message: string): void {
    try {
        void sendTelegramAlert(message).catch((err: unknown) => {
            log.warn({ op: 'nonce.lock.alert-failed', err }, 'Nonce-lock alert failed');
        });
    } catch (err) {
        log.warn({ op: 'nonce.lock.alert-failed', err }, 'Nonce-lock alert failed');
    }
}

function abortReason(signal: AbortSignal): string {
    const r: unknown = signal.reason;
    if (r instanceof Error) return r.message;
    return r === undefined ? 'aborted' : String(r);
}

/** The NONCE_LOCK_ABORTED error, logged once with the stage the abort reached. */
function abortedError(key: string, heldBy: string | null, requestedBy: string, stage: 'before-queue' | 'queued' | 'granted', signal: AbortSignal): NonceLockError {
    const reason = abortReason(signal);
    const message = `withNonceLock aborted: ${requestedBy} gave up on wallet ${key} (${stage === 'granted' ? 'after the lock was granted, before its op started' : stage === 'queued' ? 'while queued' : 'before queueing'}; held by ${heldBy ?? 'nobody'}): ${reason}; it did not run and will not run later`;
    log.warn({ op: 'nonce.lock.wait-aborted', wallet: key, heldBy, requestedBy, stage, reason }, message);
    return new NonceLockError('NONCE_LOCK_ABORTED', message, { wallet: key, heldBy, requestedBy });
}

/** Take the waiter out of whichever queue holds it (one synchronous step). */
function unqueue(lock: WalletLock, w: Waiter): void {
    for (const q of [lock.priority, lock.routine]) {
        const i = q.indexOf(w);
        if (i >= 0) q.splice(i, 1);
    }
}

/**
 * Take the lock now if it is free, else queue and resolve when it is handed over. A queued waiter
 * gets an unref'd timer at its lane's bound (NONCE_LOCK_WAIT_MS or NONCE_LOCK_PRIORITY_WAIT_MS, read
 * at acquire time) and, when the caller passed a signal, an abort listener; either one removes it
 * from the queue and rejects it (D-06), so a waiter whose wait ended never runs later.
 */
function acquire(key: string, lane: NonceLockLane, op: string, signal: AbortSignal | undefined): Promise<Holder> {
    const lock = lockFor(key);
    if (signal?.aborted) return Promise.reject(abortedError(key, lock.holder?.op ?? null, op, 'before-queue', signal));
    if (lock.holder === null && lock.priority.length === 0 && lock.routine.length === 0) {
        const holder: Holder = { key, lane, op, active: true };
        lock.holder = holder;
        return Promise.resolve(holder);
    }
    const boundKey = WAIT_BOUND_KEY[lane];
    const boundMs = readEnvNumber(boundKey);
    return new Promise<Holder>((resolve, reject) => {
        const w: Waiter = { lane, op, state: 'queued', timer: null, detachAbort: null, resolve, reject };
        // The rejection paths: each acts only on a still-queued waiter and finishes in one step.
        const end = (err: NonceLockError): void => {
            unqueue(lock, w);
            w.state = 'rejected';
            if (w.timer !== null) clearTimeout(w.timer);
            w.timer = null;
            w.detachAbort?.();
            w.detachAbort = null;
            w.reject(err);
        };
        const timer = setTimeout(() => {
            if (w.state !== 'queued') return;
            const heldBy = lock.holder?.op ?? null;
            const message = `withNonceLock wait timeout: ${op} waited ${boundMs} ms for wallet ${key}, held by ${heldBy ?? 'nobody'}; it did not run and will not run later`;
            log.error({ op: 'nonce.lock.wait-timeout', wallet: key, heldBy, requestedBy: op, lane, boundMs, boundKey }, message);
            alertSafely(
                `*[NONCE LOCK] Wait timeout:* ${op} waited ${boundMs} ms for wallet \`${key}\`, held by ${heldBy ?? 'nobody'}; ` +
                    `it was dropped and will not run. Remediation: a hold this long means the holder is stuck; check RPC/relay ` +
                    `health and the holder's logs (op ${heldBy ?? 'unknown'}). The bound is ${boundKey}.`,
            );
            end(new NonceLockError('NONCE_LOCK_WAIT_TIMEOUT', message, { wallet: key, heldBy, requestedBy: op }));
        }, boundMs);
        if (typeof timer.unref === 'function') timer.unref();
        w.timer = timer;
        if (signal) {
            const onAbort = (): void => {
                if (w.state !== 'queued') return;
                end(abortedError(key, lock.holder?.op ?? null, op, 'queued', signal));
            };
            signal.addEventListener('abort', onAbort, { once: true });
            w.detachAbort = () => signal.removeEventListener('abort', onAbort);
        }
        (lane === 'priority' ? lock.priority : lock.routine).push(w);
    });
}

/**
 * Release the holder's lock and hand it to the next waiter in one synchronous step: the waiter is
 * marked granted, its timer cleared and its abort listener detached before it is resolved, so a
 * timer or abort due on the same tick finds it no longer queued and does nothing.
 */
function release(key: string, holder: Holder): void {
    const lock = locks.get(key);
    if (!lock || lock.holder !== holder) return;
    const next = lock.priority.shift() ?? lock.routine.shift();
    if (!next) {
        lock.holder = null;
        locks.delete(key);
        return;
    }
    next.state = 'granted';
    if (next.timer !== null) clearTimeout(next.timer);
    next.timer = null;
    next.detachAbort?.();
    next.detachAbort = null;
    const nextHolder: Holder = { key, lane: next.lane, op: next.op, active: true };
    lock.holder = nextHolder;
    next.resolve(nextHolder);
}

/**
 * Serialize a signing operation per wallet. No two ops for the same wallet run
 * their bodies concurrently — the next starts only after the current one settles
 * (resolves OR rejects). Ops for DIFFERENT wallet addresses are independent and
 * may run concurrently.
 *
 * The op itself is responsible for re-fetching the 'latest' nonce per attempt
 * (D-NONCE-SAFE-RETRY); this lock only guarantees no two ops run at once for one
 * wallet, so no two ever contend for a nonce. Never use ethers `NonceManager`.
 *
 * @param walletAddress the signing wallet's address (any case — keyed lowercase)
 * @param op the signing operation to run under the per-wallet lock
 * @param opts the lane to wait in, the op's dotted name and the caller's abort signal
 * @returns the op's resolution; rejects with the op's error
 * @throws NonceLockError `NONCE_LOCK_REENTRANT` when the caller already holds
 *         this wallet's lock (a nested acquire), without waiting;
 *         `NONCE_LOCK_WAIT_TIMEOUT` when the wait reached its lane's bound
 *         (NONCE_LOCK_WAIT_MS or NONCE_LOCK_PRIORITY_WAIT_MS; logged
 *         nonce.lock.wait-timeout and alerted); `NONCE_LOCK_ABORTED` when the
 *         caller's signal aborted before the op started (logged
 *         nonce.lock.wait-aborted). In both of the last two the op never runs.
 */
export async function withNonceLock<T>(walletAddress: string, op: () => Promise<T>, opts: NonceLockOptions = {}): Promise<T> {
    const key = walletAddress.toLowerCase();
    const lane = opts.lane ?? 'routine';
    const opName = opts.op ?? 'unnamed';
    // Re-entrancy check (OD-17, D-02, AC-21). It runs synchronously, before the
    // first await: an op that already holds this wallet's lock and asks for it
    // again, anywhere down its awaited call chain, would wait on itself forever
    // and freeze every later op of the wallet. It fails at once instead.
    const mine = held.getStore()?.get(key);
    if (mine?.active) {
        log.error(
            { op: 'nonce.lock.reentrant', wallet: key, heldBy: mine.op, requestedBy: opName },
            `Re-entrant withNonceLock: ${key} is already held by ${mine.op}; a nested acquire would deadlock`,
        );
        throw new NonceLockError(
            'NONCE_LOCK_REENTRANT',
            `Re-entrant withNonceLock: ${key} is already held by ${mine.op}; a nested acquire would deadlock`,
            { wallet: key, heldBy: mine.op, requestedBy: opName },
        );
    }
    const holder = await acquire(key, lane, opName, opts.signal);
    // Grant boundary (D-06): a caller that gave up after the lock was granted but before its op
    // started never runs its op; the lock passes straight to the next waiter.
    if (opts.signal?.aborted) {
        holder.active = false;
        release(key, holder);
        throw abortedError(key, locks.get(key)?.holder?.op ?? null, opName, 'granted', opts.signal);
    }
    const store = new Map(held.getStore() ?? []);
    store.set(key, holder);
    try {
        return await held.run(store, op);
    } finally {
        // A continuation created inside op that runs after this point must not
        // count as holding the lock.
        holder.active = false;
        release(key, holder);
    }
}

/**
 * The calling op's view of its own hold on `walletAddress`'s lock, or null when
 * the caller holds no lock for that wallet (or no longer holds it).
 *
 * yieldRequested() reads true while a priority-lane waiter (an anti-rug exit) is queued behind
 * this holder (D-02): a buy escalation reads it at each attempt boundary and gives up once its
 * attempt can no longer land (src/utils/mevStrategies/reconciliation.ts). It reads the live queue
 * on every call, and false once the hold has ended. stepAside() is a no-op until plan 24-05 Task 7
 * (routine sell escalations, D-03).
 */
export function currentNonceLockScope(walletAddress: string): NonceLockScope | null {
    const key = walletAddress.toLowerCase();
    const holder = held.getStore()?.get(key);
    if (!holder || !holder.active) return null;
    return {
        yieldRequested: () => {
            if (!holder.active) return false;
            const lock = locks.get(key);
            return lock !== undefined && lock.holder === holder && lock.priority.length > 0;
        },
        stepAside: async () => {},
    };
}

/**
 * Test-only hook: clears all per-wallet locks so tests start from a clean
 * state. Underscore prefix signals test-only (mirrors `_resetForTesting` in
 * circuitBreaker.ts / `_resetRegistryForTesting` in detector.ts).
 */
export function _resetNonceChainsForTesting(): void {
    locks.clear();
}
