import { readEnvNumber } from '../../config/envNumber.ts';
import type { TimerHandle } from '../timers.ts';

declare const nonceHeldBrand: unique symbol;

/**
 * Proof that the caller holds a wallet's nonce lock on a chain (Phase 27 plan 27-23, CONTEXT D-03, NAC-5):
 * withNonceLock hands one to its op. A helper extracted from a money-path function that must run under
 * its caller's nonce lock takes it as a parameter, so a call from outside the lock does not compile. It
 * is one plain value at run time (no check reads it); `key` is the lock's chain:wallet key. Only
 * withNonceLock makes one; a token is never stored or used after its op ends (review checks both).
 */
export interface NonceLockHeld {
    readonly [nonceHeldBrand]: true;
    readonly key: string;
}

/** Which queue a waiter joins. The priority queue is served first; each queue in arrival order. */
export type NonceLockLane = 'priority' | 'routine';

export type NonceLockErrorCode = 'NONCE_LOCK_REENTRANT' | 'NONCE_LOCK_WAIT_TIMEOUT' | 'NONCE_LOCK_ABORTED' | 'NONCE_LOCK_PREEMPTED';

/** The setting that bounds a wait in each lane (D-06; 24-FIX-PROTOCOL.md section 11). */
export const WAIT_BOUND_KEY: Readonly<Record<NonceLockLane, string>> = {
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
     * Plan 27-27 (CONTEXT D-42): the token withNonceLock made for this hold and handed to its op, the same
     * value (no new token is made). A settle that finds its lock through this scope passes it, right after
     * its own lock checks, to the helpers that sign, replace, lend the nonce, step aside or yield.
     */
    readonly held: NonceLockHeld;
    /**
     * A routine holder between attempts (D-03): when a priority waiter is queued, hand it the lock,
     * wait at the head of the routine queue (bounded by NONCE_LOCK_WAIT_MS), and resume holding the
     * lock. Resolves at once with nothing done when no priority waiter is queued or the holder is not
     * routine. Rejects NONCE_LOCK_WAIT_TIMEOUT when the wait back reached its bound; the holder then
     * no longer holds the lock and must not sign.
     */
    stepAside(): Promise<void>;
}

export interface Holder {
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
export interface RunHold {
    readonly run: TicketState;
    timer: TimerHandle | null;
    detachAbort: (() => void) | null;
}

/** A lent nonce (D-57): the grant, its first settle, the taker test and the lender's wake-up. */
export interface GrantState {
    readonly view: NonceTakeoverGrant;
    result: NonceTakeoverResult | null;
    readonly eligible: (op: string) => boolean;
    readonly lender: Holder;
    readonly resolveLender: (r: NonceTakeoverResult) => void;
}

/** A whenYieldRequested listener of a holder. */
export interface YieldListener {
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
export interface Waiter {
    /** The queue it waits in; a ticket promotion moves it from 'routine' to 'priority'. */
    lane: NonceLockLane;
    op: string;
    state: 'queued' | 'granted' | 'rejected';
    timer: TimerHandle | null;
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

export interface TicketState extends NonceLockTicket {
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
export const RUN_HOLD_BOUND_KEY = 'WATCHDOG_BUDGET_MS';

export interface WalletLock {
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
