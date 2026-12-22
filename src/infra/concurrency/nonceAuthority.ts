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
// the head of the priority queue first, else the routine queue (D-02, AC-24). An exit run takes the
// lock more than once (its approval check, its sell, its public fallback); while a priority exit run
// that has not finished is between two of its acquisitions it keeps the wallet, so no routine waiter
// (a routine holder that stepped aside for it included) is served in between, bounded by the exit's
// watchdog (AUD-TX-032, OD-45, D-03, D-93; see RunHold).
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
// Keying (AUD-TX-037, CR-15, D-257): one lock per chain and wallet, keyed
// `<chain>:<wallet>` (both lowercased, so checksummed / non-checksummed /
// mixed-case addresses for the same wallet share one lock — see
// exitManager.ts:19-21, detector.ts registry). Every chain context signs with the
// same key, but each chain has its own nonce space: an operation of one chain
// never waits behind another chain's, and a takeover (D-57) can only lend a
// nonce to an operation of the same chain. The stuck-wallet marks are keyed the
// same way.
//
// `withNonceLock` MUST stay a function declaration in this module with the chain
// at argument index 0, the wallet address (the lock key) at index 1 and the op at
// index 2: the signing census (scripts/check-signing-census.ts) only recognizes a
// lock call whose callee is that declaration (Pitfall 4), and reads those positions.
import { AsyncLocalStorage } from 'node:async_hooks';
import { EPOCH } from '../epoch.ts';
import { registerSingleton } from '../singleton.ts';
import { readEnvNumber } from '../../config/envNumber.ts';
import { clear, once } from '../timers.ts';
import {
    type NonceLockLane,
    NonceLockError,
    type NonceLockOptions,
    type NonceLockTicket,
    type NonceTakeoverResult,
    type NonceLockScope,
    type NonceLockHeld,
    type Holder,
    type RunHold,
    type GrantState,
    type TicketState,
    RUN_HOLD_BOUND_KEY,
    type WalletLock,
} from './nonceLockTypes.ts';
import {
    log,
    runTickets,
    runOf,
    promotedOp,
    stuckWallets,
    lockKey,
    idsOf,
    alertSafely,
    abortedError,
    notifyYieldListeners,
    dropYieldListeners,
    unqueue,
    enqueue,
    grantTo,
} from './nonceLockQueue.ts';
export { assertNonceLockBounds, NonceLockError } from './nonceLockTypes.ts';
export type {
    NonceLockLane,
    NonceLockErrorCode,
    NonceLockOptions,
    NonceLockTicket,
    NonceTakeoverGrant,
    NonceTakeoverResult,
    NonceLockScope,
    NonceLockHeld,
    StuckWalletMark,
} from './nonceLockTypes.ts';
export { markWalletStuck, clearWalletStuck, getStuckWallets } from './nonceLockQueue.ts';

registerSingleton('nonceAuthority', import.meta.filename, EPOCH);

/** A new exit-run ticket (see {@link NonceLockTicket}). */
export function createNonceLockTicket(): NonceLockTicket {
    const t: TicketState = {
        promoted: false,
        waiter: null,
        finished: false,
        priorityAt: null,
        holdKeys: new Set<string>(),
        finish: () => {
            if (t.finished) return;
            t.finished = true;
            for (const key of [...t.holdKeys]) endRunHold(key, t, 'finished');
        },
        promote: () => {
            if (t.promoted) return;
            t.promoted = true;
            if (t.priorityAt === null) t.priorityAt = Date.now();
            const q = t.waiter;
            if (q === null || q.w.state !== 'queued' || q.w.lane === 'priority') return;
            const lock = locks.get(q.key);
            if (!lock) return;
            // One synchronous step: out of the routine queue, onto the priority tail, renamed, re-timed.
            const w = q.w;
            unqueue(lock, w);
            const fromOp = w.op;
            w.lane = 'priority';
            w.op = promotedOp(fromOp);
            lock.priority.push(w);
            w.armTimer();
            log.info(
                { op: 'nonce.lock.promoted', ...idsOf(q.key), lane: 'priority', fromOp, toOp: w.op },
                `Nonce-lock waiter ${fromOp} promoted to the priority lane as ${w.op} (anti-rug upgrade)`,
            );
            notifyYieldListeners(lock);
        },
    };
    runTickets.add(t);
    return t;
}

// One lock per chain and wallet (key `<chain>:<wallet>`, see lockKey).
const locks = new Map<string, WalletLock>();
// The wallet keys the current async call chain holds.
const held = new AsyncLocalStorage<ReadonlyMap<string, Holder>>();
// D-42: the token withNonceLock made for each hold, so its scope (currentNonceLockScope) carries the same one.
const heldTokens = new WeakMap<Holder, NonceLockHeld>();

function lockFor(key: string): WalletLock {
    let lock = locks.get(key);
    if (!lock) {
        lock = { holder: null, priority: [], routine: [], yieldListeners: [], runHolds: [] };
        locks.set(key, lock);
    }
    return lock;
}

/**
 * Take the lock now if it is free, else queue and resolve when it is handed over. A queued waiter
 * gets an unref'd timer at its lane's bound (NONCE_LOCK_WAIT_MS or NONCE_LOCK_PRIORITY_WAIT_MS, read
 * at acquire time) and, when the caller passed a signal, an abort listener; either one removes it
 * from the queue and rejects it (D-06), so a waiter whose wait ended never runs later.
 */
function acquire(key: string, lane: NonceLockLane, op: string, signal: AbortSignal | undefined, ticket?: NonceLockTicket): Promise<Holder> {
    const lock = lockFor(key);
    if (signal?.aborted) return Promise.reject(abortedError(key, lock.holder?.op ?? null, op, 'before-queue', signal));
    // A free lock is taken at once, except by a routine op while a priority exit run holds the
    // wallet between its acquisitions (AUD-TX-032, D-93); a priority op takes a free lock even then.
    const free = lock.holder === null && lock.priority.length === 0 && (lane === 'priority' || (lock.routine.length === 0 && lock.runHolds.length === 0));
    if (free) {
        const holder: Holder = { key, lane, op, active: true, grant: null, run: runOf(ticket), signal };
        lock.holder = holder;
        return Promise.resolve(holder);
    }
    return new Promise<Holder>((resolve, reject) => {
        enqueue(lock, key, lane, op, signal, (ticket as TicketState | undefined) ?? null, null, resolve, reject, 'tail');
    });
}

/**
 * Release the holder's lock and hand it to the next waiter in one synchronous step: the waiter is
 * marked granted, its timer cleared and its abort listener detached before it is resolved, so a
 * timer or abort due on the same tick finds it no longer queued and does nothing.
 *
 * AUD-TX-044 (IN-20): the holder is cleared first, so nothing after it can leave the wallet locked. The
 * exit run's hold is then created before the lock is served (so it still keeps routine waiters out), inside
 * a try: a hold that cannot be created (its bound unreadable) is logged and alerted, and the lock is served
 * without it.
 */
function release(key: string, holder: Holder): void {
    const lock = locks.get(key);
    if (!lock || lock.holder !== holder) return;
    lock.holder = null;
    dropYieldListeners(lock, holder);
    try {
        holdForRun(lock, key, holder);
    } catch (err) {
        const msg =
            `Nonce-lock: the exit run of ${holder.op} could not keep wallet ${key} between its acquisitions (${err instanceof Error ? err.message : String(err)}); ` +
            `the lock is released without the hold, so a routine waiter may be served before the exit's next acquisition. Remediation: fix ${RUN_HOLD_BOUND_KEY}.`;
        log.error({ op: 'nonce.lock.run-hold.failed', ...idsOf(key), holder: holder.op, boundKey: RUN_HOLD_BOUND_KEY, err }, msg);
        alertSafely(`*[NONCE LOCK] Run hold failed:* ${msg}`);
    }
    dispatchFree(lock, key);
}

/**
 * Hand a free lock to the next waiter in one synchronous step: the head of the priority queue
 * first; the head of the routine queue only while no priority exit run holds the wallet between its
 * acquisitions (AUD-TX-032, D-93). A lock with no waiter and no hold is dropped.
 */
function dispatchFree(lock: WalletLock, key: string): void {
    if (lock.holder !== null) return;
    const next = lock.priority.shift() ?? (lock.runHolds.length === 0 ? lock.routine.shift() : undefined);
    if (next) {
        grantTo(lock, key, next, null);
        return;
    }
    if (lock.routine.length === 0 && lock.runHolds.length === 0 && locks.get(key) === lock) locks.delete(key);
}

/**
 * AUD-TX-032 (OD-45, D-03, D-93): a priority-lane acquisition of an exit run that has not finished
 * is releasing: the run keeps the wallet until it has finished every acquisition it needs (its
 * approval check, its sell, its public fallback), so a routine waiter (a routine holder that stepped
 * aside for it included) is not served in between. The hold ends at the run's finish(), at its
 * signal's abort (the exit's watchdog) or at WATCHDOG_BUDGET_MS from the run's first priority
 * request, whichever comes first. One hold per run and wallet; nothing is held for a run that has
 * finished, whose signal already aborted, or whose bound has passed.
 */
function holdForRun(lock: WalletLock, key: string, holder: Holder): void {
    const run = holder.run;
    if (holder.lane !== 'priority' || run === null || run.finished || holder.signal?.aborted) return;
    if (lock.runHolds.some((h) => h.run === run)) return;
    const boundMs = readEnvNumber(RUN_HOLD_BOUND_KEY);
    const startedAt = run.priorityAt ?? Date.now();
    const remainingMs = startedAt + boundMs - Date.now();
    if (remainingMs <= 0) return;
    const h: RunHold = { run, timer: null, detachAbort: null };
    const timer = once(
        'nonce.lock.run-hold-bound',
        remainingMs,
        () => {
            endRunHold(key, run, 'bound');
        },
        { unref: true },
    );
    h.timer = timer;
    const signal = holder.signal;
    if (signal) {
        const onAbort = (): void => {
            endRunHold(key, run, 'aborted');
        };
        signal.addEventListener('abort', onAbort, { once: true });
        h.detachAbort = () => {
            signal.removeEventListener('abort', onAbort);
        };
    }
    lock.runHolds.push(h);
    run.holdKeys.add(key);
    log.info(
        {
            op: 'nonce.lock.run-hold',
            ...idsOf(key),
            holder: holder.op,
            routineWaiting: lock.routine.map((w) => w.op),
            remainingMs,
            boundKey: RUN_HOLD_BOUND_KEY,
        },
        `Nonce-lock: the exit run of ${holder.op} keeps wallet ${key} between its acquisitions; routine waiters wait until it finishes (at most ${remainingMs} ms)`,
    );
}

/** End `run`'s hold on wallet `key` (finished, aborted or bound) and serve the lock if it is free. */
function endRunHold(key: string, run: TicketState, cause: 'finished' | 'aborted' | 'bound'): void {
    run.holdKeys.delete(key);
    const lock = locks.get(key);
    if (!lock) return;
    // Plan 28-12 (QUAL-07, D-NONCE-AUTHORITY-ALL): the hold is read once; none of run's (index -1) returns as before.
    const i = lock.runHolds.findIndex((r) => r.run === run);
    const h = lock.runHolds[i];
    if (h === undefined) return;
    lock.runHolds.splice(i, 1);
    if (h.timer !== null) clear(h.timer);
    h.timer = null;
    h.detachAbort?.();
    h.detachAbort = null;
    const fields = { op: 'nonce.lock.run-hold.ended', ...idsOf(key), cause, routineWaiting: lock.routine.map((w) => w.op) };
    if (cause === 'bound')
        log.warn(
            { ...fields, boundKey: RUN_HOLD_BOUND_KEY },
            `Nonce-lock: an exit run's hold on wallet ${key} reached ${RUN_HOLD_BOUND_KEY}; routine waiters are served again`,
        );
    else log.info(fields, `Nonce-lock: an exit run's hold on wallet ${key} ended (${cause})`);
    dispatchFree(lock, key);
}

/**
 * The one end of a takeover taker's turn (D-57), whichever way it ended: its op returned, threw, or
 * its signal aborted after the grant before the op started. A grant settled 'taken' or 'lost-race'
 * releases as usual, the lender waiting (no timer) at the head of the routine queue; an unsettled
 * grant passes straight to the next eligible priority waiter, or the lock returns straight to the
 * lender, so no routine or ineligible waiter runs while the lent nonce is unsettled.
 */
function finishTakerTurn(key: string, taker: Holder): void {
    const lock = locks.get(key);
    const g = taker.grant;
    if (!lock || lock.holder !== taker || g === null) return;
    taker.active = false;
    dropYieldListeners(lock, taker);
    const settled = g.result !== null && g.result.status !== 'unused';
    if (settled) {
        const result = g.result as NonceTakeoverResult;
        enqueue(
            lock,
            key,
            'routine',
            g.lender.op,
            undefined,
            null,
            g.lender,
            () => {
                g.resolveLender(result);
            },
            () => {},
            'head',
            false,
        );
        release(key, taker);
        return;
    }
    const i = lock.priority.findIndex((q) => g.eligible(q.op));
    const w = lock.priority[i];
    if (w !== undefined) {
        lock.priority.splice(i, 1);
        grantTo(lock, key, w, g);
        return;
    }
    lock.holder = g.lender;
    g.lender.active = true;
    g.resolveLender({ status: 'unused' });
}

/** lendToPriority for `holder` (see {@link NonceLockScope.lendToPriority}). */
function lendToPriorityFor(
    key: string,
    holder: Holder,
    grant: { nonce: number; payload: unknown },
    eligible: (op: string) => boolean,
): Promise<NonceTakeoverResult> {
    const lock = locks.get(key);
    if (!lock || lock.holder !== holder || !holder.active)
        throw new Error(`lendToPriority: wallet ${key}: the caller (${holder.op}) is not the active holder of the lock`);
    // Plan 28-12 (QUAL-07, D-NONCE-AUTHORITY-ALL): the waiter is read once, before anything changes; none eligible throws as before.
    const i = lock.priority.findIndex((q) => eligible(q.op));
    const w = lock.priority[i];
    if (w === undefined)
        throw new Error(
            `lendToPriority: wallet ${key}: no eligible priority waiter is queued (priority ops: ${lock.priority.map((q) => q.op).join(', ') || 'none'})`,
        );
    return new Promise<NonceTakeoverResult>((resolve) => {
        // One synchronous step: the holder lent (inactive), the first eligible waiter out of the
        // priority queue and granted with the grant attached.
        holder.active = false;
        dropYieldListeners(lock, holder);
        const g: GrantState = {
            view: {
                ...idsOf(key),
                nonce: grant.nonce,
                payload: grant.payload,
                settle: (result: NonceTakeoverResult) => {
                    if (g.result === null) g.result = result;
                },
            },
            result: null,
            eligible,
            lender: holder,
            resolveLender: resolve,
        };
        lock.priority.splice(i, 1);
        log.info(
            { op: 'nonce.lock.lent', ...idsOf(key), lender: holder.op, taker: w.op, nonce: grant.nonce },
            `Nonce-lock holder ${holder.op} lends its lock (nonce ${grant.nonce}) to ${w.op}`,
        );
        grantTo(lock, key, w, g);
    });
}

/** stepAside for `holder` (see {@link NonceLockScope.stepAside}). */
async function stepAsideFor(key: string, holder: Holder): Promise<void> {
    const lock = locks.get(key);
    if (!lock || lock.holder !== holder || !holder.active || holder.lane !== 'routine') return;
    // Plan 28-12 (QUAL-07): the priority queue's head, read once; an empty queue returns as before.
    const head = lock.priority[0];
    if (head === undefined) return;
    log.info(
        { op: 'nonce.lock.step-aside', ...idsOf(key), holder: holder.op, to: head.op },
        `Nonce-lock holder ${holder.op} steps aside for ${head.op} between attempts`,
    );
    // One synchronous step: inactive, re-queued at the head of the routine queue, lock handed over.
    const back = new Promise<Holder>((resolve, reject) => {
        holder.active = false;
        enqueue(lock, key, 'routine', holder.op, undefined, null, holder, resolve, reject, 'head');
        release(key, holder);
    });
    await back;
    log.info(
        { op: 'nonce.lock.step-aside.resumed', ...idsOf(key), holder: holder.op },
        `Nonce-lock holder ${holder.op} holds the lock again after stepping aside`,
    );
}

/**
 * Serialize a signing operation per chain and wallet. No two ops for the same
 * wallet on the same chain run their bodies concurrently — the next starts only
 * after the current one settles (resolves OR rejects). Ops for DIFFERENT wallet
 * addresses, or for one wallet on DIFFERENT chains (each chain has its own nonce
 * space, AUD-TX-037, D-257), are independent and may run concurrently.
 *
 * The op itself is responsible for re-fetching the 'latest' nonce per attempt
 * (D-NONCE-SAFE-RETRY); this lock only guarantees no two ops run at once for one
 * wallet, so no two ever contend for a nonce. Never use ethers `NonceManager`.
 *
 * @param chain the chain the op signs on (its ChainContext's chain.name; any case — keyed lowercase)
 * @param walletAddress the signing wallet's address (any case — keyed lowercase)
 * @param op the signing operation to run under the chain's wallet lock; it receives the
 *        {@link NonceLockHeld} token, which an op that calls no lock-bound helper may ignore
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
export async function withNonceLock<T>(chain: string, walletAddress: string, op: (held: NonceLockHeld) => Promise<T>, opts: NonceLockOptions = {}): Promise<T> {
    const key = lockKey(chain, walletAddress);
    // A promoted ticket (AUD-EXIT-014) always waits in the priority lane under the anti-rug op name.
    const promoted = opts.ticket?.promoted === true;
    const lane = promoted ? 'priority' : (opts.lane ?? 'routine');
    const opName = promoted ? promotedOp(opts.op ?? 'unnamed') : (opts.op ?? 'unnamed');
    // Re-entrancy check (OD-17, D-02, AC-21). It runs synchronously, before the
    // first await: an op that already holds this wallet's lock and asks for it
    // again, anywhere down its awaited call chain, would wait on itself forever
    // and freeze every later op of the wallet. It fails at once instead.
    const mine = held.getStore()?.get(key);
    if (mine?.active) {
        log.error(
            { op: 'nonce.lock.reentrant', ...idsOf(key), heldBy: mine.op, requestedBy: opName },
            `Re-entrant withNonceLock: ${key} is already held by ${mine.op}; a nested acquire would deadlock`,
        );
        throw new NonceLockError('NONCE_LOCK_REENTRANT', `Re-entrant withNonceLock: ${key} is already held by ${mine.op}; a nested acquire would deadlock`, {
            ...idsOf(key),
            heldBy: mine.op,
            requestedBy: opName,
        });
    }
    // AUD-TX-032 (D-93): the bound of the run's hold counts from its first priority request.
    const run = runOf(opts.ticket);
    if (run !== null && lane === 'priority' && run.priorityAt === null) run.priorityAt = Date.now();
    const holder = await acquire(key, lane, opName, opts.signal, opts.ticket);
    // Grant boundary (D-06): a caller that gave up after the lock was granted but before its op
    // started never runs its op; the lock passes straight to the next waiter (a takeover taker's
    // turn ends through finishTakerTurn instead, so its grant is not lost, D-57).
    if (opts.signal?.aborted) {
        if (holder.grant !== null) {
            finishTakerTurn(key, holder);
        } else {
            holder.active = false;
            release(key, holder);
        }
        throw abortedError(key, locks.get(key)?.holder?.op ?? null, opName, 'granted', opts.signal);
    }
    const store = new Map(held.getStore() ?? []);
    store.set(key, holder);
    const atBody = opts.atBody;
    // D-03: the op's proof that it holds this lock (the one place a NonceLockHeld is made).
    const token = { key } as NonceLockHeld;
    heldTokens.set(holder, token);
    try {
        return await held.run(
            store,
            atBody === undefined
                ? op
                : async (h: NonceLockHeld) => {
                      atBody(opName);
                      return op(h);
                  },
            token,
        );
    } finally {
        // A continuation created inside op that runs after this point must not
        // count as holding the lock.
        if (holder.grant !== null) {
            finishTakerTurn(key, holder);
        } else {
            holder.active = false;
            release(key, holder);
        }
    }
}

/**
 * The calling op's view of its own hold on `walletAddress`'s lock on `chain`, or null when
 * the caller holds no lock for that wallet on that chain (or no longer holds it).
 *
 * yieldRequested() reads true while a priority-lane waiter (an anti-rug exit) is queued behind
 * this holder (D-02): a buy escalation reads it at each attempt boundary and gives up once its
 * attempt can no longer land (src/utils/mevStrategies/reconciliation.ts). It reads the live queue
 * on every call, and false once the hold has ended. stepAside() hands the lock to the queued
 * priority waiter and takes it back after it (a routine sell escalation between attempts, D-03).
 */
export function currentNonceLockScope(chain: string, walletAddress: string): NonceLockScope | null {
    const key = lockKey(chain, walletAddress);
    const holder = held.getStore()?.get(key);
    const token = holder === undefined ? undefined : heldTokens.get(holder);
    if (!holder || !holder.active || token === undefined) return null;
    return {
        held: token,
        lane: holder.lane,
        op: holder.op,
        yieldRequested: () => {
            if (!holder.active) return false;
            const lock = locks.get(key);
            return lock !== undefined && lock.holder === holder && lock.priority.length > 0;
        },
        stepAside: () => stepAsideFor(key, holder),
        whenYieldRequested: (eligible?: (op: string) => boolean) =>
            new Promise<void>((resolve) => {
                const lock = locks.get(key);
                if (!lock || lock.holder !== holder) return;
                lock.yieldListeners.push({ holder, eligible, resolve });
                notifyYieldListeners(lock);
            }),
        priorityWaiterOps: () => {
            const lock = locks.get(key);
            return lock === undefined || lock.holder !== holder ? [] : lock.priority.map((w) => w.op);
        },
        isActive: () => holder.active,
        lendToPriority: (grant: { nonce: number; payload: unknown }, eligible: (op: string) => boolean) => lendToPriorityFor(key, holder, grant, eligible),
        takeoverGrant: () => holder.grant?.view ?? null,
    };
}

/**
 * Plan 24-18 Task 6 (AUD-API-004, D-48): the op holding `walletAddress`'s lock on `chain` now, or null when it is
 * free (an Emergency Sell All position waiting for the wallet names it).
 */
export function nonceLockHolderOp(chain: string, walletAddress: string): string | null {
    return locks.get(lockKey(chain, walletAddress))?.holder?.op ?? null;
}

/**
 * Plan 24-28 Task 1 (AUD-API-030, 24-REVIEW.md IN-41): whether an acquisition of the exit run `ticket` is queued on a
 * wallet lock now, and the op holding that lock (null while nobody holds it). Null when the run has no queued
 * acquisition: it holds the lock, runs between acquisitions, or has not asked yet. Read only (the Emergency Sell All
 * job's row view: "waiting for the wallet" at any acquisition, not only before the run's first locked body).
 */
export function ticketLockWait(ticket: NonceLockTicket): { holderOp: string | null } | null {
    const run = runOf(ticket);
    const q = run?.waiter ?? null;
    if (q === null || q.w.state !== 'queued') return null;
    return { holderOp: locks.get(q.key)?.holder?.op ?? null };
}

/**
 * Test-only hook: clears all per-wallet locks so tests start from a clean
 * state. Underscore prefix signals test-only (mirrors `_resetForTesting` in
 * circuitBreaker.ts / `_resetRegistryForTesting` in detector.ts).
 */
export function _resetNonceChainsForTesting(): void {
    for (const lock of locks.values()) {
        for (const h of lock.runHolds) {
            if (h.timer !== null) clear(h.timer);
            h.detachAbort?.();
        }
    }
    locks.clear();
    stuckWallets.clear();
}
