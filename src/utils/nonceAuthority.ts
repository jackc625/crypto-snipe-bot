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
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { readEnvNumber } from './envNumber.ts';
import { logger } from '../infra/logger.ts';
import { sendTelegramAlert } from '../infra/notifier.ts';

registerSingleton('nonceAuthority', import.meta.filename, EPOCH);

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
    /** AUD-TX-037 (D-257): the chain whose wallet lock this is (lowercased), or null when the raiser did not name it. */
    readonly chain: string | null;
    /** The wallet whose lock this is (lowercased). */
    readonly wallet: string;
    /** The op holding the lock when this error was raised, or null. */
    readonly heldBy: string | null;
    /** The op that asked for the lock. */
    readonly requestedBy: string;

    constructor(
        code: NonceLockErrorCode,
        message: string,
        fields: { chain?: string; wallet: string; heldBy: string | null; requestedBy: string },
        cause?: unknown,
    ) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'NonceLockError';
        this.code = code;
        this.chain = fields.chain ?? null;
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
    /**
     * The exit run this acquisition belongs to (AUD-EXIT-014, OD-45, D-03): while the waiter is
     * queued, {@link NonceLockTicket.promote} moves it to the priority queue in one synchronous step.
     */
    ticket?: NonceLockTicket;
    /**
     * Plan 24-18 Task 6 (AUD-API-004, D-48): called once the lock is granted, inside the hold and before `op`'s
     * first statement, with this acquisition's op name. A throw ends the hold without running `op` (a takeover
     * taker's grant is left unsettled and passes on, as when `op` throws): a dashboard sell's budget checks there.
     */
    atBody?: (op: string) => void;
}

/**
 * One exit run's handle on its wallet nonce-lock acquisitions (AUD-EXIT-014, OD-45, D-03). An
 * anti-rug exit of the same token upgrades the run by calling promote(): a waiter of the run still
 * queued in the routine lane moves to the tail of the priority queue at once (its op renamed to the
 * anti-rug op of its step, its wait timer re-armed at NONCE_LOCK_PRIORITY_WAIT_MS from the
 * promotion, one `nonce.lock.promoted` log record), and every later acquisition of the run takes the
 * priority lane (`nonceLockOptsForExit` reads `promoted`). A run holding the lock reads `promoted`
 * at its next attempt boundary.
 */
export interface NonceLockTicket {
    /** True once promote() was called. */
    readonly promoted: boolean;
    /** Upgrade the run to the priority lane. A repeat call changes nothing. */
    promote(): void;
    /**
     * AUD-TX-032 (OD-45, D-03, D-93): the exit run has ended (it will make no further acquisition).
     * Ends the hold the run keeps on its wallet between its priority acquisitions (see
     * {@link withNonceLock}), so the routine waiters it kept out are served again. A repeat call
     * changes nothing.
     */
    finish(): void;
}

/**
 * A settling nonce a lock holder lends to a queued priority waiter (D-57, D-58; 24-12 builds the
 * takeover on it). The payload is opaque here: 24-12 defines it. The taker settles the grant once
 * it has signed on the nonce ('taken', with its hash) or found it consumed ('lost-race'); the first
 * settle wins.
 */
export interface NonceTakeoverGrant {
    /** AUD-TX-037 (D-257): the chain of the lent nonce (lowercased), always the taker's own chain. */
    readonly chain: string;
    /** The wallet (lowercased). */
    readonly wallet: string;
    readonly nonce: number;
    readonly payload: unknown;
    settle(result: NonceTakeoverResult): void;
}

/** How a lent nonce ended, as the lender learns it when it holds the lock again. */
export type NonceTakeoverResult = { status: 'taken'; hash: string } | { status: 'lost-race' } | { status: 'unused' };

/** What a lock holder can ask about its own hold (see {@link currentNonceLockScope}). */
export interface NonceLockScope {
    /** The lane this holder was granted from. */
    readonly lane: NonceLockLane;
    /**
     * Plan 24-12 Task 10 (D-57): this holder's op name (a promoted waiter's is its anti-rug name). The
     * settle helper names it as the owner of a settling nonce in its takeover grant and stuck mark.
     */
    readonly op: string;
    /** True while another op waits for this wallet and wants this holder to make room. */
    yieldRequested(): boolean;
    /**
     * D-57 / D-58: resolves as soon as a priority waiter whose op `eligible` accepts (any priority
     * waiter when it is omitted) is queued behind this holder, at once if one already is; a waiter
     * moved into the priority queue by a ticket promotion counts from the promotion. Never rejects;
     * its listener is dropped when the holder releases (the promise then stays pending).
     */
    whenYieldRequested(eligible?: (op: string) => boolean): Promise<void>;
    /** D-57: the op of each queued priority waiter, in queue order. */
    priorityWaiterOps(): readonly string[];
    /** D-57: false while this holder has lent its lock (lendToPriority), true otherwise while it holds it. */
    isActive(): boolean;
    /**
     * D-57: lend the lock, with a takeover grant for `grant.nonce`, to the FIRST queued priority
     * waiter whose op `eligible` accepts, in one synchronous step: the holder is marked lent
     * (inactive), that waiter is taken out of the priority queue (ineligible priority waiters keep
     * their places) and granted the lock with the grant attached. Throws a programming error, and
     * changes nothing, when the caller is not the active holder or no eligible priority waiter is
     * queued. Every way the taker's turn ends (its op returns, throws, or its signal aborts after the
     * grant before the op starts) follows one rule: a grant settled 'taken' or 'lost-race' releases
     * the lock as usual (priority queue first, in arrival order) with the lender waiting at the head
     * of the routine queue; an unsettled grant passes straight to the next eligible priority waiter,
     * or, when there is none, the lock returns straight to the lender ahead of every other waiter, so
     * no routine or ineligible waiter runs while the lent nonce is unsettled. Resolves when the lender
     * holds the lock again, with the taker's result or { status: 'unused' }. The lender waits with no
     * wait timer and its caller's signal does not cancel it.
     */
    lendToPriority(grant: { nonce: number; payload: unknown }, eligible: (op: string) => boolean): Promise<NonceTakeoverResult>;
    /** D-57: inside a priority op that was handed a takeover grant, that grant; else null. */
    takeoverGrant(): NonceTakeoverGrant | null;
    /**
     * A routine holder between attempts (D-03): when a priority waiter is queued, hand it the lock,
     * wait at the head of the routine queue (bounded by NONCE_LOCK_WAIT_MS), and resume holding the
     * lock. Resolves at once with nothing done when no priority waiter is queued or the holder is not
     * routine. Rejects NONCE_LOCK_WAIT_TIMEOUT when the wait back reached its bound; the holder then
     * no longer holds the lock and must not sign.
     */
    stepAside(): Promise<void>;
}

interface Holder {
    readonly key: string;
    lane: NonceLockLane;
    op: string;
    /** True from the grant until the op settles (false while it has stepped aside or lent the lock). */
    active: boolean;
    /** D-57: the takeover grant this holder was handed (a taker), else null. */
    grant: GrantState | null;
    /** AUD-TX-032 (D-93): the exit run this acquisition belongs to (its ticket), else null. */
    run: TicketState | null;
    /** AUD-TX-032 (D-93): the acquisition's give-up signal (the exit's watchdog), if any. */
    signal: AbortSignal | undefined;
}

/**
 * AUD-TX-032 (OD-45, D-03, D-93): a priority exit run's hold on its wallet between two of its own
 * acquisitions (an anti-rug exit takes the lock for its approval check, then again for its sell, and
 * again for a public fallback). While any hold is in place a free lock is not handed to a routine
 * waiter (a routine holder that stepped aside for the exit included); priority waiters are served as
 * always. A hold ends when its run finishes (ticket.finish()), when the acquisition's signal aborts
 * (the exit's watchdog), or at WATCHDOG_BUDGET_MS from the moment the run first asked for the lock in
 * the priority lane, whichever comes first, so no run keeps routine waiters out past that bound.
 */
interface RunHold {
    readonly run: TicketState;
    timer: ReturnType<typeof setTimeout> | null;
    detachAbort: (() => void) | null;
}

/** A lent nonce (D-57): the grant, its first settle, the taker test and the lender's wake-up. */
interface GrantState {
    readonly view: NonceTakeoverGrant;
    result: NonceTakeoverResult | null;
    readonly eligible: (op: string) => boolean;
    readonly lender: Holder;
    readonly resolveLender: (r: NonceTakeoverResult) => void;
}

/** A whenYieldRequested listener of a holder. */
interface YieldListener {
    holder: Holder;
    eligible: ((op: string) => boolean) | undefined;
    resolve: () => void;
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
    /** The queue it waits in; a ticket promotion moves it from 'routine' to 'priority'. */
    lane: NonceLockLane;
    op: string;
    state: 'queued' | 'granted' | 'rejected';
    timer: ReturnType<typeof setTimeout> | null;
    detachAbort: (() => void) | null;
    /** Arms (or re-arms) the wait timer at the bound of the waiter's current lane, from now. */
    armTimer: () => void;
    /** A holder stepping aside waits as this waiter and is granted back as the same holder. */
    resume: Holder | null;
    /** AUD-TX-032 (D-93): the exit run of the acquisition (its ticket), else null. */
    run: TicketState | null;
    /** AUD-TX-032 (D-93): the acquisition's give-up signal, if any. */
    signal: AbortSignal | undefined;
    resolve(holder: Holder): void;
    reject(err: NonceLockError): void;
}

interface TicketState extends NonceLockTicket {
    promoted: boolean;
    /** The run's waiter while it is queued, else null. */
    waiter: { key: string; w: Waiter } | null;
    /** AUD-TX-032 (D-93): true once finish() was called. */
    finished: boolean;
    /**
     * AUD-TX-032 (D-93): epoch ms the run first asked for a lock in the priority lane (or was
     * promoted), else null; its holds end at this time + WATCHDOG_BUDGET_MS at the latest.
     */
    priorityAt: number | null;
    /** AUD-TX-032 (D-93): the wallets on which this run holds the lock between acquisitions. */
    holdKeys: Set<string>;
}

/** AUD-TX-032 (D-93): the bound of a run's hold: the exit watchdog's budget (default 60000 ms). */
const RUN_HOLD_BOUND_KEY = 'WATCHDOG_BUDGET_MS';

/** Tickets made by createNonceLockTicket (only those carry a run hold). */
const runTickets = new WeakSet<TicketState>();

/** The exit run of an acquisition: its ticket when createNonceLockTicket made it, else null. */
function runOf(ticket: NonceLockTicket | TicketState | null | undefined): TicketState | null {
    return ticket && runTickets.has(ticket as TicketState) ? (ticket as TicketState) : null;
}

/** The anti-rug op of a routine exit step (the values nonceLockOptsForExit('anti-rug', step) returns). */
function promotedOp(op: string): string {
    if (op === 'exit.sell') return 'antirug.sell';
    if (op === 'exit.approve') return 'antirug.approve';
    return op.startsWith('antirug.') ? op : `antirug.${op}`;
}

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

interface WalletLock {
    holder: Holder | null;
    /** Priority-lane waiters (anti-rug exits) in arrival order; served before any routine waiter. */
    priority: Waiter[];
    /** Routine-lane waiters in arrival order. */
    routine: Waiter[];
    /** whenYieldRequested listeners of the current holder. */
    yieldListeners: YieldListener[];
    /** AUD-TX-032 (D-93): priority exit runs holding the wallet between their acquisitions. */
    runHolds: RunHold[];
}

/**
 * Plan 24-12 Task 10 (D-04, D-05; review L289@0b6e6a0): a wallet whose lock holder is settling a public
 * transaction that the fee ceiling keeps from being replaced. The lock stays held until that nonce
 * settles (D-05), so the wallet is quarantined; the mark makes the quarantine visible: GET /api/health
 * lists it (stuckWallets) and a lock-wait timeout on the wallet names the stuck nonce. Set and cleared
 * only by the settle helper (src/utils/txSettle.ts settleUnderLock).
 */
export interface StuckWalletMark {
    chain: string;
    /** The wallet address (lowercased). */
    wallet: string;
    nonce: number;
    /** The newest hash signed at that nonce. */
    hash: string;
    /** Epoch ms the settle first found no valid replacement under the ceiling. */
    since: number;
    reason: string;
    /** Plan 24-12 Task 10 (D-57): the op holding the lock on that nonce (its settle's owner). */
    ownerOp: string;
    /**
     * Plan 24-12 Task 10 (D-57, D-58; plan check round 3): true only while the settling transaction is
     * actually stuck with no takeover possible: its wait bound elapsed with no receipt, the nonce
     * unconsumed and no valid replacement under the anti-rug ceiling (an anti-rug or Emergency Sell All
     * transaction stuck at that ceiling, or a takeover bid that does not fit it). False for a stuck buy,
     * approval or fallback sell that a queued anti-rug op can still take over, and again once a valid
     * replacement is signed.
     */
    takeoverBlocked: boolean;
}

// Stuck marks per chain and wallet (AUD-TX-037, D-257: keyed `<chain>:<wallet>` like the locks).
const stuckWallets = new Map<string, StuckWalletMark>();

/** Mark (or update) `walletAddress` on `chain` as stuck behind an unsettled nonce (see {@link StuckWalletMark}). */
export function markWalletStuck(chain: string, walletAddress: string, mark: Omit<StuckWalletMark, 'wallet' | 'chain'>): void {
    const key = lockKey(chain, walletAddress);
    stuckWallets.set(key, { ...mark, ...idsOf(key) });
}

/** Clear the wallet's stuck mark on `chain` (its nonce settled). A wallet with no mark there is left as it is. */
export function clearWalletStuck(chain: string, walletAddress: string): void {
    stuckWallets.delete(lockKey(chain, walletAddress));
}

/** Every stuck wallet now, oldest mark first (a copy). */
export function getStuckWallets(): StuckWalletMark[] {
    return [...stuckWallets.values()].sort((a, b) => a.since - b.since).map((m) => ({ ...m }));
}

/** The lock-timeout alert's note on a stuck wallet ('' when the wallet carries no mark). */
function stuckNote(key: string): string {
    const m = stuckWallets.get(key);
    if (!m) return '';
    return ` The wallet is STUCK behind nonce ${m.nonce} (transaction ${m.hash}, unsettled since ${new Date(m.since).toISOString()}: ${m.reason}); the holder keeps the lock until that nonce settles.`;
}

/**
 * AUD-TX-037 (CR-15, D-257): the lock (and stuck-mark) key of `walletAddress` on `chain`: `<chain>:<wallet>`,
 * both lowercased. A chain that is not a non-empty name of letters, digits, '-' or '_' (an unset chain
 * included) is a programming error and throws: an unscoped lock would share one nonce space across chains.
 */
function lockKey(chain: string, walletAddress: string): string {
    if (typeof chain !== 'string' || !/^[A-Za-z0-9_-]+$/.test(chain))
        throw new Error(`nonce lock: the chain must be a chain name such as 'eth', got ${JSON.stringify(chain)}`);
    if (typeof walletAddress !== 'string' || walletAddress === '')
        throw new Error(`nonce lock: the wallet address must be a non-empty string, got ${JSON.stringify(walletAddress)}`);
    return `${chain.toLowerCase()}:${walletAddress.toLowerCase()}`;
}

/** The chain and wallet of a lock key (log fields and marks). */
function idsOf(key: string): { chain: string; wallet: string } {
    const i = key.indexOf(':');
    return { chain: key.slice(0, i), wallet: key.slice(i + 1) };
}

// One lock per chain and wallet (key `<chain>:<wallet>`, see lockKey).
const locks = new Map<string, WalletLock>();
// The wallet keys the current async call chain holds.
const held = new AsyncLocalStorage<ReadonlyMap<string, Holder>>();

function lockFor(key: string): WalletLock {
    let lock = locks.get(key);
    if (!lock) {
        lock = { holder: null, priority: [], routine: [], yieldListeners: [], runHolds: [] };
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
function abortedError(
    key: string,
    heldBy: string | null,
    requestedBy: string,
    stage: 'before-queue' | 'queued' | 'granted',
    signal: AbortSignal,
): NonceLockError {
    const reason = abortReason(signal);
    const message = `withNonceLock aborted: ${requestedBy} gave up on wallet ${key} (${stage === 'granted' ? 'after the lock was granted, before its op started' : stage === 'queued' ? 'while queued' : 'before queueing'}; held by ${heldBy ?? 'nobody'}): ${reason}; it did not run and will not run later`;
    log.warn({ op: 'nonce.lock.wait-aborted', ...idsOf(key), heldBy, requestedBy, stage, reason }, message);
    return new NonceLockError('NONCE_LOCK_ABORTED', message, { ...idsOf(key), heldBy, requestedBy });
}

/** Resolve every listener of the current holder whose test a queued priority waiter now passes. */
function notifyYieldListeners(lock: WalletLock): void {
    if (lock.yieldListeners.length === 0) return;
    const keep: YieldListener[] = [];
    for (const l of lock.yieldListeners) {
        if (lock.holder === l.holder && lock.priority.some((w) => l.eligible === undefined || l.eligible(w.op))) l.resolve();
        else keep.push(l);
    }
    lock.yieldListeners = keep;
}

/** Drop the listeners of a holder that no longer holds the lock (their promises stay pending). */
function dropYieldListeners(lock: WalletLock, holder: Holder): void {
    if (lock.yieldListeners.length > 0) lock.yieldListeners = lock.yieldListeners.filter((l) => l.holder !== holder);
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
 * Queue a waiter (one synchronous step). Its wait timer and its abort listener remove it from
 * whichever queue holds it at the moment they fire (after a promotion, the priority queue) and
 * reject it, each only while it is still queued.
 */
function enqueue(
    lock: WalletLock,
    key: string,
    lane: NonceLockLane,
    op: string,
    signal: AbortSignal | undefined,
    ticket: TicketState | null,
    resume: Holder | null,
    resolve: (h: Holder) => void,
    reject: (e: NonceLockError) => void,
    at: 'tail' | 'head',
    timed = true,
): void {
    const w: Waiter = { lane, op, state: 'queued', timer: null, detachAbort: null, armTimer: () => {}, resume, run: runOf(ticket), signal, resolve, reject };
    // The rejection paths: each acts only on a still-queued waiter, takes it out of whichever queue
    // holds it (unqueue) and finishes in one step.
    const end = (err: NonceLockError): void => {
        w.state = 'rejected';
        if (w.timer !== null) clearTimeout(w.timer);
        w.timer = null;
        w.detachAbort?.();
        w.detachAbort = null;
        if (ticket && ticket.waiter?.w === w) ticket.waiter = null;
        w.reject(err);
    };
    w.armTimer = () => {
        if (w.timer !== null) clearTimeout(w.timer);
        const boundKey = WAIT_BOUND_KEY[w.lane];
        const boundMs = readEnvNumber(boundKey);
        const timer = setTimeout(() => {
            if (w.state !== 'queued') return;
            const heldBy = lock.holder?.op ?? null;
            const message = `withNonceLock wait timeout: ${w.op} waited ${boundMs} ms for wallet ${key}, held by ${heldBy ?? 'nobody'}; it did not run and will not run later`;
            const stuck = stuckWallets.get(key);
            log.error(
                {
                    op: 'nonce.lock.wait-timeout',
                    ...idsOf(key),
                    heldBy,
                    requestedBy: w.op,
                    lane: w.lane,
                    boundMs,
                    boundKey,
                    ...(stuck ? { stuckNonce: stuck.nonce, stuckHash: stuck.hash } : {}),
                },
                message,
            );
            alertSafely(
                `*[NONCE LOCK] Wait timeout:* ${w.op} waited ${boundMs} ms for wallet \`${key}\`, held by ${heldBy ?? 'nobody'}; ` +
                    `it was dropped and will not run. Remediation: a hold this long means the holder is stuck; check RPC/relay ` +
                    `health and the holder's logs (op ${heldBy ?? 'unknown'}). The bound is ${boundKey}.${stuckNote(key)}`,
            );
            unqueue(lock, w);
            end(new NonceLockError('NONCE_LOCK_WAIT_TIMEOUT', message, { ...idsOf(key), heldBy, requestedBy: w.op }));
        }, boundMs);
        if (typeof timer.unref === 'function') timer.unref();
        w.timer = timer;
    };
    // A lender waiting to hold its lock again has no wait timer (D-57: it is a started holder, not a
    // new waiter; its bound is its nonce settling).
    if (!timed) w.armTimer = () => {};
    w.armTimer();
    if (signal) {
        const onAbort = (): void => {
            if (w.state !== 'queued') return;
            unqueue(lock, w);
            end(abortedError(key, lock.holder?.op ?? null, w.op, 'queued', signal));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        w.detachAbort = () => signal.removeEventListener('abort', onAbort);
    }
    const q = lane === 'priority' ? lock.priority : lock.routine;
    if (at === 'head') q.unshift(w);
    else q.push(w);
    if (ticket) ticket.waiter = { key, w };
    if (lane === 'priority') notifyYieldListeners(lock);
    // A ticket promoted before this acquisition queued (case (b)) already chose the priority lane
    // through nonceLockOptsForExit; promoting a queued routine waiter of a promoted ticket here keeps
    // the rule that a promoted run never waits in the routine lane.
    if (ticket?.promoted && lane === 'routine') {
        ticket.promoted = false;
        ticket.promote();
    }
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
    const timer = setTimeout(() => endRunHold(key, run, 'bound'), remainingMs);
    if (typeof timer.unref === 'function') timer.unref();
    h.timer = timer;
    const signal = holder.signal;
    if (signal) {
        const onAbort = (): void => endRunHold(key, run, 'aborted');
        signal.addEventListener('abort', onAbort, { once: true });
        h.detachAbort = () => signal.removeEventListener('abort', onAbort);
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
    const i = lock.runHolds.findIndex((h) => h.run === run);
    if (i < 0) return;
    const [h] = lock.runHolds.splice(i, 1);
    if (h.timer !== null) clearTimeout(h.timer);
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
 * Hand the lock to `next` (already out of its queue) in one synchronous step: marked granted, its
 * timer cleared and its abort listener detached before it is resolved, with `grant` attached for a
 * takeover taker (D-57).
 */
function grantTo(lock: WalletLock, key: string, next: Waiter, grant: GrantState | null): void {
    next.state = 'granted';
    if (next.timer !== null) clearTimeout(next.timer);
    next.timer = null;
    next.detachAbort?.();
    next.detachAbort = null;
    let nextHolder: Holder;
    if (next.resume !== null) {
        // A holder that stepped aside is granted back as itself (its async chain's store holds it).
        nextHolder = next.resume;
        nextHolder.active = true;
    } else {
        nextHolder = { key, lane: next.lane, op: next.op, active: true, grant, run: next.run, signal: next.signal };
    }
    lock.holder = nextHolder;
    next.resolve(nextHolder);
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
            () => g.resolveLender(result),
            () => {},
            'head',
            false,
        );
        release(key, taker);
        return;
    }
    const i = lock.priority.findIndex((w) => g.eligible(w.op));
    if (i >= 0) {
        const [w] = lock.priority.splice(i, 1);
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
    const i = lock.priority.findIndex((w) => eligible(w.op));
    if (i < 0)
        throw new Error(
            `lendToPriority: wallet ${key}: no eligible priority waiter is queued (priority ops: ${lock.priority.map((w) => w.op).join(', ') || 'none'})`,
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
        const [w] = lock.priority.splice(i, 1);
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
    if (!lock || lock.holder !== holder || !holder.active || holder.lane !== 'routine' || lock.priority.length === 0) return;
    const head = lock.priority[0];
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
 * @param op the signing operation to run under the chain's wallet lock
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
export async function withNonceLock<T>(chain: string, walletAddress: string, op: () => Promise<T>, opts: NonceLockOptions = {}): Promise<T> {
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
    try {
        return await held.run(
            store,
            atBody === undefined
                ? op
                : async () => {
                      atBody(opName);
                      return op();
                  },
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
    if (!holder || !holder.active) return null;
    return {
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
            if (h.timer !== null) clearTimeout(h.timer);
            h.detachAbort?.();
        }
    }
    locks.clear();
    stuckWallets.clear();
}
