import type { JsonRpcProvider, TransactionReceipt } from 'ethers';
import type { StrategyChainConfig } from './mev/types.ts';
import type { BidCeilings, FeeBid, ReconcileLogger } from './mev/reconciliation.ts';
import { currentNonceLockScope, type NonceTakeoverGrant, type NonceTakeoverResult } from '../infra/concurrency/nonceAuthority.ts';
import { readEnvNumber } from '../config/envNumber.ts';

/** What settleUnderLock needs of the caller's chain context (a ChainContext satisfies it). */
export interface SettleContext {
    chain: StrategyChainConfig & { displayName?: string; blockTimeMs?: number };
    httpProvider: JsonRpcProvider;
    log?: ReconcileLogger;
}

/** The sent transaction, as ethers returns it from a send (a TransactionResponse has every field). */
export interface SentTransaction {
    hash: string;
    nonce: number;
    to: string | null;
    data: string;
    value: bigint;
    gasLimit: bigint;
    chainId: bigint;
    type: number | null;
    maxFeePerGas?: bigint | null;
    maxPriorityFeePerGas?: bigint | null;
    gasPrice?: bigint | null;
    /**
     * AUD-TX-073 (OD-93, D-58): the signed bytes of a send whose broadcast got no answer (set by broadcastSigned only),
     * which the settle re-sends while the nonce is pending. Absent on every send a node answered.
     */
    unansweredRaw?: string;
}

export interface SettleOptions {
    /**
     * The caller's write-ahead record (24-10's buy intent hook): called synchronously with each
     * replacement's hash, its nonce and its validity window BEFORE the replacement is broadcast. A throw
     * sends nothing (the settle keeps waiting on the hashes it already has, with the lock held).
     */
    onSigned?: (hash: string, nonce: number, validity: { deadlineTs?: number; takeover?: { by: string } }) => void;
    /** The swap deadline the transaction carries (a replacement keeps the same calldata), if any. */
    deadlineTs?: number;
    /** The operator alert channel (default: the chain's Telegram alert, sendCtxAlert or sendChainAlert). */
    alert?: (msg: string) => Promise<void>;
    /** A short name of what is settling, for logs and alerts (default 'transaction'). */
    what?: string;
    /** D-57: what the transaction is (named in the takeover grant: the taker re-sends a same-token approval). */
    kind?: 'buy' | 'approval' | 'sell';
    /** D-57: the token the transaction trades or approves. */
    token?: string;
    /** D-57: an approval's spender. */
    spender?: string;
    /**
     * D-57 (a taker's settle): the lender's hashes at the same nonce. A receipt for one of them means the
     * stuck transaction mined first: the outcome is 'lost-race'.
     */
    priorHashes?: readonly string[];
    /**
     * D-57 / D-58 (b), AC-40: a routine exit's anti-rug upgrade signal for its chain and token (24-05
     * antiRugUpgradeRequested / whenAntiRugUpgradeRequested). When it reads true at a wait and the
     * anti-rug ceilings make the takeover bid valid, the settle returns 'antirug-takeover-due'. AUD-EXIT-029
     * (IN-12): each wait whenRequested() gives is disposed when the settle ends.
     */
    antiRugUpgraded?: { requested(): boolean; whenRequested(): { promise: Promise<void>; dispose(): void } };
    /**
     * AUD-TX-039 (D-426): the first check signs a replacement at once instead of after the wait bound (the
     * bloXroute cancel: `sent` is the last relayed transaction priced at its bid, and the replacement is the
     * 0-value transfer the `sent` shape describes). When the ceiling blocks it, the wallet is marked stuck and
     * alerted at that first check (D-05).
     */
    replaceAtOnce?: boolean;
}

/**
 * D-58 (a): the lock ops that may take a settling nonce over: the anti-rug exit's two acquisitions
 * (nonceLockOptsForExit('anti-rug', step)) and, since plan 24-18 Task 6 (AUD-API-004, OD-65; OD-17, OD-54),
 * Emergency Sell All's two (nonceLockOptsForExit('operator-emergency', step)): an emergency sell takes over a
 * settling public buy, approval or fallback sell like an anti-rug sell.
 */
export const TAKEOVER_ELIGIBLE_OPS: ReadonlySet<string> = new Set(['antirug.approve', 'antirug.sell', 'operator.emergency-approve', 'operator.emergency-sell']);

/** True for a lock op that may take a settling nonce over (D-57, D-58). */
export function isTakeoverEligibleOp(op: string): boolean {
    return TAKEOVER_ELIGIBLE_OPS.has(op);
}

/** The payload of a takeover grant this helper lends (D-57): what the taker needs to sign on the nonce. */
export interface TakeoverPayload {
    readonly chain: string;
    readonly nonce: number;
    /** The settling transaction's highest bid at the nonce: the taker bids at least the replacement bump (replacementBid) above it. */
    readonly previousBid: FeeBid;
    readonly feeMarket: 'eip1559' | 'legacy';
    /** The anti-rug ceilings the takeover bid is held under (total and sell tip). */
    readonly ceilings: BidCeilings;
    /** Every hash signed at the nonce: the lender's, its own prior hashes, and every taker's recorded so far (read live). */
    readonly hashes: readonly string[];
    readonly kind?: 'buy' | 'approval' | 'sell';
    readonly token?: string;
    readonly spender?: string;
    /** The lock op of the settle that lent the nonce. */
    readonly ownerOp: string;
    /**
     * Call with the takeover transaction's hash after signing it and BEFORE any send: it reaches the
     * lender's write-ahead record (onSigned, tagged takeover) synchronously. Plan 24-31 (AUD-EXIT-049): a lender
     * that cannot record it is logged and alerted here and never throws to the taker (an anti-rug sell still goes).
     * `token` is the taker's token, named in the lender's alert. `lastTargetBlock` (a Flashbots bundle
     * transaction, AUD-TX-040): the last block it can land in; past it the hash no longer stops the lender's
     * own replacement ladder.
     */
    recordSigned(hash: string, nonce: number, info?: { token?: string; lastTargetBlock?: number }): void;
    /**
     * Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05, D-57): take back a hash recordSigned reported whose
     * transaction certainly never reached the network (a simulation revert, an explicit relay or node refusal), so it
     * no longer counts as a taker transaction that can still land and the lender's own replacement ladder (D-05) runs
     * again. The lender's write-ahead record keeps the hash (tagged takeover; it never lands). Never called after a
     * send that may have gone out.
     */
    withdrawSigned(hash: string): void;
}

export const lentPayloads = new WeakSet<object>();

/** The takeover payload of a grant this helper lent, else null (a grant from another lender, or none). */
export function takeoverPayloadOf(grant: NonceTakeoverGrant | null): TakeoverPayload | null {
    if (grant === null || typeof grant.payload !== 'object' || grant.payload === null || !lentPayloads.has(grant.payload)) return null;
    return grant.payload as TakeoverPayload;
}

/**
 * The takeover grant the calling lock holder of `walletAddress` on `chain` was handed with its payload, else null
 * (read it first in every exit acquisition body). AUD-TX-037 (CR-15, D-257): the lock is per chain, so a grant
 * is always of the caller's own chain; a payload of another chain is never returned all the same.
 */
export function currentTakeover(chain: string, walletAddress: string): { grant: NonceTakeoverGrant; payload: TakeoverPayload } | null {
    const grant = currentNonceLockScope(chain, walletAddress)?.takeoverGrant() ?? null;
    const payload = takeoverPayloadOf(grant);
    return grant !== null && payload !== null && payload.chain.toLowerCase() === chain.toLowerCase() ? { grant, payload } : null;
}

/** Settle a takeover grant (first settle wins); a no-op without one. */
export function settleTakeover(t: { grant: NonceTakeoverGrant } | null | undefined, result: NonceTakeoverResult): void {
    t?.grant.settle(result);
}

/** How a settle ended; the nonce is settled in every case. */
export type SettleOutcome =
    /** A status-1 receipt for `hash`, one of ours (the original, a replacement, or our own repriced copy). */
    | { kind: 'mined'; hash: string; receipt: TransactionReceipt; replaced: boolean }
    /** A status-0 receipt for `hash`, one of ours: gas paid, nothing executed. */
    | { kind: 'reverted'; hash: string; receipt: TransactionReceipt }
    /** The nonce was consumed by a transaction that is not ours (`hash` null when the scan could not find it). */
    | { kind: 'nonce-consumed'; nonce: number; hash: string | null; receipt: TransactionReceipt | null }
    /**
     * D-57: the nonce was consumed by the anti-rug op this settle lent it to; nothing of ours executed. OD-88: also when
     * the taker's transaction could not be read until the attribution deadline; it may then have re-sent our own
     * approval, so a caller reads the chain again (the allowance, the balance) before it acts.
     */
    | { kind: 'preempted-by-antirug'; nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string }
    /** D-57 / D-58 (b): a taker's prior hash (the stuck transaction it tried to take over) mined first. */
    | { kind: 'lost-race'; nonce: number; hash: string; receipt: TransactionReceipt }
    /**
     * D-57 / D-58 (b), AC-40: the caller was upgraded to anti-rug while its transaction settles; it takes the
     * nonce over inside its current acquisition with this grant payload. The nonce is NOT settled yet.
     */
    | { kind: 'antirug-takeover-due'; nonce: number; grant: TakeoverPayload };

/** The settle bound of one send (PUBLIC_TX_WAIT_MS), read per settle. */
export function publicTxWaitMs(): number {
    return readEnvNumber('PUBLIC_TX_WAIT_MS');
}
