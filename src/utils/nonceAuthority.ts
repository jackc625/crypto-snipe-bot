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
// Each wallet has one `WalletLock`: the current holder and its queue of waiters.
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
import { logger } from './logger';

registerSingleton('nonceAuthority', __filename, EPOCH);

const log = logger.child({ module: 'nonce-authority' });

/** Which queue a waiter joins. Both lanes are served in arrival order. */
export type NonceLockLane = 'priority' | 'routine';

export type NonceLockErrorCode = 'NONCE_LOCK_REENTRANT' | 'NONCE_LOCK_WAIT_TIMEOUT' | 'NONCE_LOCK_PREEMPTED';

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

interface Waiter {
    readonly lane: NonceLockLane;
    readonly op: string;
    /** Make this waiter the holder and let its op start (called from a release). */
    grant(holder: Holder): void;
}

interface WalletLock {
    holder: Holder | null;
    /** Waiters in arrival order. */
    queue: Waiter[];
}

// One lock per wallet address (lowercased).
const locks = new Map<string, WalletLock>();
// The wallet keys the current async call chain holds.
const held = new AsyncLocalStorage<ReadonlyMap<string, Holder>>();

function lockFor(key: string): WalletLock {
    let lock = locks.get(key);
    if (!lock) {
        lock = { holder: null, queue: [] };
        locks.set(key, lock);
    }
    return lock;
}

/** Take the lock now if it is free, else queue and resolve when it is handed over. */
function acquire(key: string, lane: NonceLockLane, op: string): Promise<Holder> {
    const lock = lockFor(key);
    if (lock.holder === null && lock.queue.length === 0) {
        const holder: Holder = { key, lane, op, active: true };
        lock.holder = holder;
        return Promise.resolve(holder);
    }
    return new Promise<Holder>((resolve) => {
        lock.queue.push({ lane, op, grant: resolve });
    });
}

/** Release the holder's lock and hand it to the next waiter in one synchronous step. */
function release(key: string, holder: Holder): void {
    const lock = locks.get(key);
    if (!lock || lock.holder !== holder) return;
    const next = lock.queue.shift();
    if (!next) {
        lock.holder = null;
        locks.delete(key);
        return;
    }
    const nextHolder: Holder = { key, lane: next.lane, op: next.op, active: true };
    lock.holder = nextHolder;
    next.grant(nextHolder);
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
 * @param opts the lane to wait in and the op's dotted name
 * @returns the op's resolution; rejects with the op's error
 * @throws NonceLockError `NONCE_LOCK_REENTRANT` when the caller already holds
 *         this wallet's lock (a nested acquire), without waiting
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
    const holder = await acquire(key, lane, opName);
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

const NO_YIELD_SCOPE: NonceLockScope = {
    yieldRequested: () => false,
    stepAside: async () => {},
};

/**
 * The calling op's view of its own hold on `walletAddress`'s lock, or null when
 * the caller holds no lock for that wallet.
 */
export function currentNonceLockScope(walletAddress: string): NonceLockScope | null {
    const holder = held.getStore()?.get(walletAddress.toLowerCase());
    if (!holder || !holder.active) return null;
    return NO_YIELD_SCOPE;
}

/**
 * Test-only hook: clears all per-wallet locks so tests start from a clean
 * state. Underscore prefix signals test-only (mirrors `_resetForTesting` in
 * circuitBreaker.ts / `_resetRegistryForTesting` in detector.ts).
 */
export function _resetNonceChainsForTesting(): void {
    locks.clear();
}
