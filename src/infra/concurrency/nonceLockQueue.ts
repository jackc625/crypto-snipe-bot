import { readEnvNumber } from '../../config/envNumber.ts';
import { logger } from '../logger.ts';
import { clear, once } from '../timers.ts';
import { sendTelegramAlert } from '../notifier.ts';
import {
    type NonceLockLane,
    WAIT_BOUND_KEY,
    NonceLockError,
    type NonceLockTicket,
    type Holder,
    type GrantState,
    type YieldListener,
    type Waiter,
    type TicketState,
    type WalletLock,
    type StuckWalletMark,
} from './nonceLockTypes.ts';

export const log = logger.child({ module: 'nonce-authority' });

/** Tickets made by createNonceLockTicket (only those carry a run hold). */
export const runTickets = new WeakSet<TicketState>();

/** The exit run of an acquisition: its ticket when createNonceLockTicket made it, else null. */
export function runOf(ticket: NonceLockTicket | TicketState | null | undefined): TicketState | null {
    return ticket && runTickets.has(ticket as TicketState) ? (ticket as TicketState) : null;
}

/** The anti-rug op of a routine exit step (the values nonceLockOptsForExit('anti-rug', step) returns). */
export function promotedOp(op: string): string {
    if (op === 'exit.sell') return 'antirug.sell';
    if (op === 'exit.approve') return 'antirug.approve';
    return op.startsWith('antirug.') ? op : `antirug.${op}`;
}

// Stuck marks per chain and wallet (AUD-TX-037, D-257: keyed `<chain>:<wallet>` like the locks).
export const stuckWallets = new Map<string, StuckWalletMark>();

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
export function lockKey(chain: string, walletAddress: string): string {
    if (typeof chain !== 'string' || !/^[A-Za-z0-9_-]+$/.test(chain))
        throw new Error(`nonce lock: the chain must be a chain name such as 'eth', got ${JSON.stringify(chain)}`);
    if (typeof walletAddress !== 'string' || walletAddress === '')
        throw new Error(`nonce lock: the wallet address must be a non-empty string, got ${JSON.stringify(walletAddress)}`);
    return `${chain.toLowerCase()}:${walletAddress.toLowerCase()}`;
}

/** The chain and wallet of a lock key (log fields and marks). */
export function idsOf(key: string): { chain: string; wallet: string } {
    const i = key.indexOf(':');
    return { chain: key.slice(0, i), wallet: key.slice(i + 1) };
}

/** Send an alert without ever letting its failure (or a synchronous throw) touch the lock. */
export function alertSafely(message: string): void {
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
    return r === undefined ? 'aborted' : reasonText(r);
}

/** Plan 28-11 (QUAL-01): an abort reason that is not an Error, as String() gives it (any value a caller passed). */
function reasonText(value: unknown): string {
    return String(value);
}

/** The NONCE_LOCK_ABORTED error, logged once with the stage the abort reached. */
export function abortedError(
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
export function notifyYieldListeners(lock: WalletLock): void {
    if (lock.yieldListeners.length === 0) return;
    const keep: YieldListener[] = [];
    for (const l of lock.yieldListeners) {
        if (lock.holder === l.holder && lock.priority.some((w) => l.eligible === undefined || l.eligible(w.op))) l.resolve();
        else keep.push(l);
    }
    lock.yieldListeners = keep;
}

/** Drop the listeners of a holder that no longer holds the lock (their promises stay pending). */
export function dropYieldListeners(lock: WalletLock, holder: Holder): void {
    if (lock.yieldListeners.length > 0) lock.yieldListeners = lock.yieldListeners.filter((l) => l.holder !== holder);
}

/** Take the waiter out of whichever queue holds it (one synchronous step). */
export function unqueue(lock: WalletLock, w: Waiter): void {
    for (const q of [lock.priority, lock.routine]) {
        const i = q.indexOf(w);
        if (i >= 0) q.splice(i, 1);
    }
}

/**
 * Queue a waiter (one synchronous step). Its wait timer and its abort listener remove it from
 * whichever queue holds it at the moment they fire (after a promotion, the priority queue) and
 * reject it, each only while it is still queued.
 */
export function enqueue(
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
        if (w.timer !== null) clear(w.timer);
        w.timer = null;
        w.detachAbort?.();
        w.detachAbort = null;
        if (ticket && ticket.waiter?.w === w) ticket.waiter = null;
        w.reject(err);
    };
    w.armTimer = () => {
        if (w.timer !== null) clear(w.timer);
        const boundKey = WAIT_BOUND_KEY[w.lane];
        const boundMs = readEnvNumber(boundKey);
        const timer = once(
            'nonce.lock.wait-bound',
            boundMs,
            () => {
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
            },
            { unref: true },
        );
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
        w.detachAbort = () => {
            signal.removeEventListener('abort', onAbort);
        };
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
 * Hand the lock to `next` (already out of its queue) in one synchronous step: marked granted, its
 * timer cleared and its abort listener detached before it is resolved, with `grant` attached for a
 * takeover taker (D-57).
 */
export function grantTo(lock: WalletLock, key: string, next: Waiter, grant: GrantState | null): void {
    next.state = 'granted';
    if (next.timer !== null) clear(next.timer);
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
