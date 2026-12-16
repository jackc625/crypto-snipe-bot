// src/utils/txSettle.ts
// Phase 24 plan 24-12 Task 10 (D-04, D-05; OD-54; review concerns L289 and L290 @0b6e6a0): the one
// settle helper of a public transaction sent inside the wallet nonce lock. Every public wait inside
// withNonceLock (the passthrough strategy, the deliberate public buy, the exit approvals and the public
// fallback sell, and 24-16's approvals) settles through settleUnderLock, which:
//   - waits for a receipt of ANY hash signed at the nonce, bounded by PUBLIC_TX_WAIT_MS per send;
//   - decides the outcome from chain truth, never from an ethers wait() error (ethers 6.16.0 returns a
//     contract-method send as a ContractTransactionResponse that cannot see a replacement at all): a
//     receipt of one of its hashes is its outcome (status 1 mined, status 0 reverted); a nonce consumed
//     by a transaction it did not sign is found by a bounded block scan, and our own repriced copy of the
//     same transaction (same target, calldata and value) is our outcome under that copy's hash;
//   - while the nonce is still pending at the bound, resends it on the same nonce with the bid
//     replacementBid gives (both fee fields at least 12.5% higher on an EIP-1559 market, the one gas
//     price on a legacy one, capped by the leg's ceilings), each replacement's hash handed to the
//     caller's onSigned BEFORE it is broadcast (a throwing onSigned sends nothing), and alerts;
//   - when the ceiling blocks a valid replacement, keeps the lock (D-05): the wallet is marked stuck
//     (nonceAuthority.markWalletStuck, reported by GET /api/health), alerted at most once per
//     10 x PUBLIC_TX_WAIT_MS, re-checked every block with a replacement retried whenever one fits, and
//     on settling the mark is cleared and a recovery alert sent.
// It never returns while the nonce is unsettled, so the caller never releases the lock on an unsettled
// nonce. It signs only with `signer`, an explicit parameter: the signer of the caller's own lock (the
// caller awaits it inside withNonceLock(ctx.chain.name, <that signer>.address, ...)), passed as a parameter so the signing
// census can tie the replacement site to the caller's lock key; it refuses to sign when that lock is not held.
//
// D-57 / D-58 takeover (plan 24-12 Task 10; OD-17, OD-54; D-02, D-05): while a settle whose leg is not
// 'antirug-sell' (a buy, an approval or a routine sell) waits, every wait races the per-block re-check
// with the lock's whenYieldRequested(isTakeoverEligibleOp) and the caller's anti-rug upgrade signal, and
// once a takeover-eligible op (TAKEOVER_ELIGIBLE_OPS) is queued behind it, below the routine ceiling or
// at it, it signs no further replacement of its own: when the takeover bid (replacementBid in takeover
// mode, under the anti-rug ceilings) is a valid replacement it lends the lock with a takeover grant
// (nonceAuthority lendToPriority), and when it holds the lock again decides from chain truth: a receipt
// for one of its own hashes is its outcome; the nonce consumed by the taker's hash returns
// 'preempted-by-antirug' with ONE alert naming both transactions. A routine exit upgraded by the anti-rug
// exit of its token gets 'antirug-takeover-due' (the grant, not lent) instead. A settle on the
// 'antirug-sell' leg is never lent (AC-24 arrival order): it keeps its own D-05 ladder under the anti-rug
// ceiling, and marks the wallet takeoverBlocked only once its wait bound elapsed with no valid
// replacement. A taker's settle passes the lender's hashes as priorHashes: a receipt for one of them is
// the outcome 'lost-race' (the stuck transaction mined first).

import type { JsonRpcProvider, TransactionReceipt, Wallet } from 'ethers';
import { formatUnits, keccak256 } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import type { FeeLeg, StrategyChainConfig } from '../submission/mev/types.ts';
import {
    buildReconcileConfig,
    capFeeToCeiling,
    feeMarketBaseWei,
    gasPriceCeiling,
    latestFeeMarket,
    replacementBid,
    type BidCeilings,
    type FeeBid,
    type FeeMarket,
    type ReconcileLogger,
} from '../submission/mev/reconciliation.ts';
import {
    clearWalletStuck,
    currentNonceLockScope,
    markWalletStuck,
    type NonceLockScope,
    type NonceTakeoverGrant,
    type NonceTakeoverResult,
} from '../infra/concurrency/nonceAuthority.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { sendChainAlert, sendCtxAlert } from '../infra/notifier.ts';
import { logger } from '../infra/logger.ts';

const log = logger.child({ module: 'tx-settle' });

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

const lentPayloads = new WeakSet<object>();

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
    /** D-57: the nonce was consumed by the anti-rug op this settle lent it to; nothing of ours executed. */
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

/**
 * The longest block range the consumed-nonce scan reads back from the head. Plan 24-31 (AUD-EXIT-052, WR-68):
 * exported as the one bound for the exit attempt's nonce scan too, when its start block is unknown and the node
 * refuses historical state (src/exitEngine.ts exitAttemptScanStart).
 */
export const MAX_SCAN_BLOCKS = 256;
/** Scans in a row that may find no transaction at the consumed nonce before the settle stops looking. */
const MAX_EMPTY_SCANS = 3;

const sameAddr = (a: string | null | undefined, b: string | null | undefined): boolean => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function bidOf(sent: SentTransaction): FeeBid {
    if (sent.type === 2 || (sent.maxFeePerGas != null && sent.gasPrice == null)) {
        return { maxFeePerGas: BigInt(sent.maxFeePerGas ?? 0n), maxPriorityFeePerGas: BigInt(sent.maxPriorityFeePerGas ?? 0n) };
    }
    return { gasPrice: BigInt(sent.gasPrice ?? 0n) };
}

function gwei(x: bigint): string {
    return formatUnits(x, 'gwei');
}

function bidText(b: FeeBid): string {
    return 'gasPrice' in b ? `gasPrice ${gwei(b.gasPrice)} gwei` : `maxFee ${gwei(b.maxFeePerGas)} gwei, tip ${gwei(b.maxPriorityFeePerGas)} gwei`;
}

/** AUD-TX-041: each fee field the higher of the two bids (one fee market; a mixed pair keeps `b`). */
function higherBid(a: FeeBid, b: FeeBid): FeeBid {
    if ('gasPrice' in a && 'gasPrice' in b) return { gasPrice: a.gasPrice > b.gasPrice ? a.gasPrice : b.gasPrice };
    if (!('gasPrice' in a) && !('gasPrice' in b)) {
        return {
            maxFeePerGas: a.maxFeePerGas > b.maxFeePerGas ? a.maxFeePerGas : b.maxFeePerGas,
            maxPriorityFeePerGas: a.maxPriorityFeePerGas > b.maxPriorityFeePerGas ? a.maxPriorityFeePerGas : b.maxPriorityFeePerGas,
        };
    }
    return b;
}

/** The node's own error text of a failed RPC call (ethers keeps it under info.error), else the error's message. */
function nodeErrorText(err: unknown): string {
    const e = err as { info?: { error?: { message?: unknown } }; error?: { message?: unknown }; shortMessage?: unknown; message?: unknown } | null;
    const text = e?.info?.error?.message ?? e?.error?.message ?? e?.shortMessage ?? e?.message;
    return typeof text === 'string' && text !== '' ? text : String(err);
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => {
        const t = setTimeout(r, ms);
        if (typeof t.unref === 'function') t.unref();
    });
}

/** One bounded RPC read; a failure is logged and read as `undefined` (the settle keeps the lock and tries again). */
async function bounded<T>(sink: ReconcileLogger, what: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
        return await withTimeout(fn, rpcTimeoutMs(), what);
    } catch (err) {
        sink.warn({ op: 'tx.settle.read-failed', what, err }, `Settle read failed (${what}); retrying at the next check with the lock held`);
        return undefined;
    }
}

/** The bid this settle would sign now with no previous one, capped by the leg's total ceiling. */
async function marketBid(ctx: SettleContext, sink: ReconcileLogger, market: FeeMarket, ceilingWei: bigint): Promise<FeeBid | undefined> {
    if (market.kind === 'legacy') return capFeeToCeiling({ gasPrice: market.gasPriceWei }, ceilingWei);
    const feeData = await bounded(sink, 'fee data', () => ctx.httpProvider.getFeeData());
    if (feeData === undefined) return undefined;
    const tip = feeData.maxPriorityFeePerGas ?? 0n;
    return capFeeToCeiling({ maxFeePerGas: 2n * market.baseFeeWei + tip, maxPriorityFeePerGas: tip }, ceilingWei);
}

/**
 * Settle a public transaction sent by `signer` inside its wallet lock (see the file header). `leg` prices
 * any replacement (its total ceiling <PREFIX>_MAX_GAS_PRICE_GWEI, or the anti-rug one; its tip
 * ceiling). Returns only once the nonce is settled, except 'antirug-takeover-due' (the caller takes the
 * nonce over inside the same acquisition).
 */
export async function settleUnderLock(
    sent: SentTransaction,
    signer: Wallet,
    ctx: SettleContext,
    leg: FeeLeg,
    opts: SettleOptions = {},
): Promise<SettleOutcome> {
    const sink: ReconcileLogger = ctx.log ?? log;
    const wallet = signer.address;
    const nonce = sent.nonce;
    const what = opts.what ?? 'transaction';
    // AUD-TX-043 (WR-28, D-33): an alert is sent and never awaited. The settle holds the wallet lock, and its
    // next poll, replacement or lend never waits on the operator channel (a stalled Telegram call included);
    // a failed send is logged.
    const alert = (msg: string): void => {
        void (async () => {
            if (opts.alert) await opts.alert(msg);
            else if (ctx.chain.displayName) await sendCtxAlert(ctx as unknown as ChainContext, msg);
            else await sendChainAlert(`[${ctx.chain.name.toUpperCase()}]`, msg);
        })().catch((err: unknown) => {
            sink.warn({ op: 'tx.settle.alert-failed', err }, 'Settle alert could not be sent');
        });
    };
    // The caller's own hold of the wallet lock (read once: while lent it reads inactive, and the scope
    // object stays this holder's).
    const scope: NonceLockScope | null = currentNonceLockScope(ctx.chain.name, wallet);
    const ownerOp = scope?.op ?? 'unlocked';
    // D-58: an anti-rug (or, from 24-18, Emergency Sell All) settle is never lent (AC-24 arrival order).
    const lendable = leg !== 'antirug-sell' && scope !== null;
    const boundMs = publicTxWaitMs();
    // Plan 24-12 Task 12 (AUD-EXIT-009; D-02's intent): the chain is re-read at most every 4 s (ethers'
    // default polling cadence, what the replaced wait() calls polled at), at the block time on faster chains:
    // an exit approval or fallback sell settled here notices its receipt no later than its old wait() did
    // (on ETH a 12 s block-time poll would add up to 8 s to every exit, the anti-rug one included).
    const pollMs = Math.max(500, Math.min(ctx.chain.blockTimeMs ?? 12_000, 4_000));
    const feeMarket: 'eip1559' | 'legacy' = ctx.chain.gas.type;
    const hashes: string[] = [sent.hash];
    const prior: readonly string[] = opts.priorHashes ?? [];
    /** D-57: the hashes a taker signed on this nonce (reported through the grant's recordSigned), with the taker's op. */
    const takeoverHashes: Array<{ hash: string; by: string; token?: string; lastTargetBlock?: number }> = [];
    let lastBid: FeeBid = bidOf(sent);
    let waitStart = Date.now();
    const startBlock = (await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber())) ?? null;
    let stuckSince: number | null = null;
    /** True while the ceiling blocks a valid replacement: the settle re-tries one every block. */
    let blocked = opts.replaceAtOnce === true;
    let lastStuckAlertAt: number | null = null;
    /** AUD-TX-041: the last tx.replace.broadcast-failed alert (at most once per 10 x the bound). */
    let lastBroadcastAlertAt: number | null = null;
    /** tx.stuck.antirug-blocked: the last alert per waiting eligible op (at most once per 10 x the bound each). */
    const blockedAlertAt = new Map<string, number>();
    let emptyScans = 0;
    /**
     * Plan 24-31 (AUD-TX-054, CR-23; D-04): when a check first saw latest > nonce. From then the nonce is decided and only
     * its attribution remains, bounded by PUBLIC_TX_WAIT_MS (boundMs) from this moment: time counts, not passes.
     */
    let consumedSeenAt: number | null = null;
    /** The hashes signed at this nonce, for log lines (each element under a named hash field). */
    const signedList = (): Array<{ hash: string }> => hashes.map((hash) => ({ hash }));
    const eligibleWaiter = (): string | undefined => (lendable && scope !== null ? scope.priorityWaiterOps().find(isTakeoverEligibleOp) : undefined);
    const upgraded = (): boolean => lendable && (opts.antiRugUpgraded?.requested() ?? false);
    /**
     * AUD-TX-045 (IN-21): one upgrade wait per settle and one yield listener per lend cycle (a lend drops the
     * holder's listeners), the same two raced on every poll. AUD-EXIT-029 (IN-12): the upgrade wait is
     * disposed when the settle ends (on every return and throw).
     */
    let upgradeWait: { promise: Promise<void>; dispose(): void } | null = null;
    let yieldWait: Promise<void> | null = null;

    const mark = (reason: string, takeoverBlocked: boolean): void => {
        if (stuckSince === null) stuckSince = Date.now();
        markWalletStuck(ctx.chain.name, wallet, { nonce, hash: hashes[hashes.length - 1], since: stuckSince, reason, ownerOp: ownerOp, takeoverBlocked });
    };

    const finish = async (outcome: SettleOutcome): Promise<SettleOutcome> => {
        if (stuckSince !== null) {
            clearWalletStuck(ctx.chain.name, wallet);
            const msg =
                `*[WALLET RECOVERED]* ${ctx.chain.name}: nonce ${nonce} of wallet \`${wallet}\` settled (${outcome.kind}${'hash' in outcome && outcome.hash ? ` ${outcome.hash}` : ''}) ` +
                `after ${Math.round((Date.now() - stuckSince) / 1000)} s stuck; the wallet lock is released and the wallet signs again.`;
            sink.info({ op: 'tx.stuck.recovered', chain: ctx.chain.name, wallet, nonce, outcome: outcome.kind, stuckMs: Date.now() - stuckSince }, msg);
            alert(msg);
        }
        sink.info(
            {
                op: 'tx.settle.settled',
                chain: ctx.chain.name,
                wallet,
                nonce,
                outcome: outcome.kind,
                hash: 'hash' in outcome ? outcome.hash : null,
                signed: signedList(),
                what,
            },
            `Settled ${what} at nonce ${nonce}: ${outcome.kind}`,
        );
        return outcome;
    };

    /** D-57: the nonce was consumed by the taker's hash: ONE alert naming both transactions, the stuck mark cleared. */
    const preempted = async (t: { hash: string; by: string; token?: string }): Promise<SettleOutcome> => {
        if (stuckSince !== null) {
            clearWalletStuck(ctx.chain.name, wallet);
            stuckSince = null;
        }
        const msg =
            `*[TX TAKEN OVER BY ANTI-RUG]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} of wallet \`${wallet}\` ` +
            `(${hashes.join(', ')}; op ${ownerOp}) was cancelled: the anti-rug op ${t.by}${t.token ? ` of \`${t.token}\`` : ''} took the nonce over with ${t.hash}, which mined. ` +
            `Nothing of the cancelled ${what} executed.`;
        sink.warn(
            {
                op: 'tx.preempted.antirug',
                chain: ctx.chain.name,
                wallet,
                nonce,
                cancelled: signedList(),
                ownerOp: ownerOp,
                takeoverHash: t.hash,
                takenBy: t.by,
                token: opts.token ?? null,
                takerToken: t.token ?? null,
            },
            msg,
        );
        alert(msg);
        return finish({ kind: 'preempted-by-antirug', nonce, cancelledHashes: [...hashes], takeoverHash: t.hash, takenBy: t.by });
    };

    /**
     * AUD-TX-040 (WR-25, D-05, D-57): true while a taker's transaction on this nonce can still land, so the
     * settle signs no replacement of its own over it: a public or bloXroute taker transaction (no last
     * target block) until the nonce settles; a Flashbots bundle transaction only until the head passes its
     * last target block. A dead bundle hash no longer closes the D-05 ladder (its replacement, stuck mark
     * and alert). A failed head read counts as "can still land" (the next check reads again).
     */
    const takerMayStillLand = async (): Promise<boolean> => {
        if (takeoverHashes.length === 0) return false;
        if (takeoverHashes.some((t) => t.lastTargetBlock === undefined)) return true;
        const head = await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber());
        if (head === undefined) return true;
        return takeoverHashes.some((t) => t.lastTargetBlock !== undefined && head <= t.lastTargetBlock);
    };

    /**
     * AUD-TX-047 (IN-23, D-57): the taker's mined transaction is ours in substance (the same target, calldata
     * and value: the taker re-sent this very approval), so what this settle sent took effect under the
     * taker's hash. 'unknown' when the transaction read failed (decided at the next check, the lock held).
     */
    const takerSentOurs = async (hash: string): Promise<boolean | 'unknown'> => {
        const tx = await bounded(sink, `transaction ${hash}`, () => ctx.httpProvider.getTransaction(hash));
        if (tx === undefined) return 'unknown';
        if (tx === null) return false;
        return sameAddr(tx.to, sent.to) && String(tx.data).toLowerCase() === String(sent.data).toLowerCase() && BigInt(tx.value) === BigInt(sent.value);
    };

    /** D-57 / AUD-TX-047: the taker's hash mined: our outcome when it re-sent our transaction, else preempted (undefined: decide at the next check). */
    const takenOver = async (t: { hash: string; by: string; token?: string }, r: TransactionReceipt): Promise<SettleOutcome | undefined> => {
        const same = await takerSentOurs(t.hash);
        if (same === 'unknown') return undefined;
        if (!same) return preempted(t);
        if (stuckSince !== null) {
            clearWalletStuck(ctx.chain.name, wallet);
            stuckSince = null;
        }
        const lenderHashes = [...hashes];
        hashes.push(t.hash);
        const executed = r.status === 1;
        const msg =
            `*[TX TAKEN OVER BY ANTI-RUG]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} of wallet \`${wallet}\` ` +
            `(${lenderHashes.join(', ')}; op ${ownerOp}) was re-sent unchanged (same target, calldata and value) by the anti-rug op ${t.by} as ${t.hash}, which mined` +
            (executed ? `: the ${what} took effect under that hash.` : ` and REVERTED (status 0): gas paid, nothing executed.`);
        sink.warn(
            {
                op: 'tx.takeover.same-transaction',
                chain: ctx.chain.name,
                wallet,
                nonce,
                hash: t.hash,
                takenBy: t.by,
                signed: signedList(),
                ownerOp: ownerOp,
                status: r.status,
            },
            msg,
        );
        alert(msg);
        return finish(executed ? { kind: 'mined', hash: t.hash, receipt: r, replaced: true } : { kind: 'reverted', hash: t.hash, receipt: r });
    };

    /**
     * The transaction that consumed the nonce, from a bounded scan of the blocks since the send.
     * AUD-TX-042 (WR-27, D-04): 'incomplete' when a block read failed and nothing was found in the blocks
     * that were read: the scan decides nothing (the missed block may hold our own copy), so it is never
     * counted as an empty scan. With no start block (its read failed at the send) it reads back
     * MAX_SCAN_BLOCKS from the head, not 3. Plan 24-31 (AUD-TX-054, CR-23): newest first, it still reads on past a
     * failed block read to the older blocks (a lagging tip block must not hide an older readable one that holds the
     * consumer), and checks the attribution deadline before each read: past it, the pass ends 'incomplete'.
     */
    const findConsumer = async (
        head: number,
        deadline: number,
    ): Promise<{ kind: 'found'; hash: string; ours: boolean } | { kind: 'none' } | { kind: 'incomplete'; failedReads: number; deadlineHit: boolean }> => {
        const from = startBlock === null ? Math.max(0, head - MAX_SCAN_BLOCKS) : Math.max(0, startBlock - 3, head - MAX_SCAN_BLOCKS);
        let failedReads = 0;
        for (let n = head; n >= from; n--) {
            if (Date.now() >= deadline) return { kind: 'incomplete', failedReads, deadlineHit: true };
            const block = await bounded(sink, `block ${n}`, () => ctx.httpProvider.getBlock(n, true));
            if (!block) {
                failedReads += 1;
                continue;
            }
            for (const tx of block.prefetchedTransactions) {
                if (!sameAddr(tx.from, wallet) || tx.nonce !== nonce) continue;
                const ours =
                    sameAddr(tx.to, sent.to) && String(tx.data).toLowerCase() === String(sent.data).toLowerCase() && BigInt(tx.value) === BigInt(sent.value);
                return { kind: 'found', hash: tx.hash, ours };
            }
        }
        return failedReads > 0 ? { kind: 'incomplete', failedReads, deadlineHit: false } : { kind: 'none' };
    };

    /** Sign and send one same-nonce replacement at `bid`; true once it was broadcast. */
    const sendReplacement = async (bid: FeeBid): Promise<boolean> => {
        if (scope === null || !scope.isActive()) {
            throw new Error(
                `settleUnderLock: the wallet lock of ${wallet} is not held by this settle; a replacement at nonce ${nonce} is never signed outside it`,
            );
        }
        // D-58 (b): an eligible op queued on the same tick as the wait bound takes the nonce; no further
        // replacement of ours is signed once one is queued.
        if (eligibleWaiter() !== undefined) return false;
        const raw = await signer.signTransaction({
            type: 'gasPrice' in bid ? 0 : 2,
            chainId: sent.chainId,
            nonce,
            to: sent.to,
            data: sent.data,
            value: sent.value,
            gasLimit: sent.gasLimit,
            ...bid,
        });
        const hash = keccak256(raw);
        // AUD-TX-041 (WR-26): a hash already signed at this nonce (the same bid signed again) is not recorded
        // or pushed a second time; only a new hash reaches the caller's write-ahead record.
        const known = hashes.some((h) => h.toLowerCase() === hash.toLowerCase());
        if (!known) {
            try {
                opts.onSigned?.(hash, nonce, { deadlineTs: opts.deadlineTs });
            } catch (err) {
                const msg = `*[TX NOT REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${hashes[hashes.length - 1]}) is still unmined, and its replacement could not be recorded before broadcast (${err instanceof Error ? err.message : String(err)}); nothing was sent. The wallet lock is kept; the next check tries again.`;
                sink.error({ op: 'tx.replace.record-failed', chain: ctx.chain.name, wallet, nonce, hash, err }, msg);
                alert(msg);
                return false;
            }
            hashes.push(hash);
        }
        try {
            await withTimeout(() => ctx.httpProvider.broadcastTransaction(raw), rpcTimeoutMs(), 'broadcast replacement');
        } catch (err) {
            // AUD-TX-041 (WR-26, D-05): the broadcast failed (refused, or timed out and maybe accepted). The bid
            // is treated as possibly live: the last bid rises to it field by field, so the next replacement
            // clears it by the bump; the settle re-tries every check (blocked), the wallet is marked stuck, and
            // the operator is alerted with the node's text at most once per 10 x the bound.
            lastBid = higherBid(lastBid, bid);
            blocked = true;
            const nodeText = nodeErrorText(err);
            mark(`replacement ${hash} at ${bidText(bid)} could not be broadcast: ${nodeText}`, false);
            const now = Date.now();
            const msg =
                `*[TX REPLACEMENT NOT BROADCAST]* ${ctx.chain.name}: the ${what} at nonce ${nonce} of wallet \`${wallet}\` is unmined after ${Math.round((now - waitStart) / 1000)} s; ` +
                `its replacement ${hash} at ${bidText(bid)} could not be broadcast: ${nodeText}. The wallet lock is KEPT (D-05) and the wallet is marked stuck; ` +
                `the bot re-checks every block and sends a higher replacement while one fits under the ceiling, and recovers by itself when the nonce settles.`;
            sink.error(
                { op: 'tx.replace.broadcast-failed', chain: ctx.chain.name, wallet, nonce, hash, bid: bidText(bid), nodeError: nodeText, leg, err },
                msg,
            );
            if (lastBroadcastAlertAt === null || now - lastBroadcastAlertAt >= 10 * boundMs) {
                lastBroadcastAlertAt = now;
                alert(msg);
            }
            return false;
        }
        const prev = lastBid;
        lastBid = bid;
        const msg =
            `*[TX REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} was unmined after ${Math.round((Date.now() - waitStart) / 1000)} s; ` +
            `resent on the same nonce as ${hash} at ${bidText(bid)} (was ${bidText(prev)}). The wallet lock is kept until the nonce settles.`;
        blocked = false;
        // Plan check round 3: once a valid replacement is signed the wallet is no longer takeover-blocked.
        if (stuckSince !== null) mark(`replaced at ${bidText(bid)}; waiting for it to mine`, false);
        sink.warn(
            {
                op: 'tx.replaced.stuck',
                chain: ctx.chain.name,
                wallet,
                nonce,
                hash,
                prevSignedTxHash: hashes[hashes.length - 2],
                bid: bidText(bid),
                previousBid: bidText(prev),
                leg,
            },
            msg,
        );
        alert(msg);
        waitStart = Date.now();
        return true;
    };

    /** The anti-rug ceilings (total and sell tip) a takeover of this nonce is held under, or undefined (logged). */
    const antirugCeilings = (): (BidCeilings & { knob: string }) | undefined => {
        try {
            const c = gasPriceCeiling(ctx.chain, 'antirug-sell');
            return {
                totalWei: c.wei,
                tipWei: buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, 1, 'antirug-sell', ctx.chain).maxPriorityFeeCeilingWei,
                knob: c.knob,
            };
        } catch (err) {
            sink.error(
                { op: 'tx.takeover.config-failed', chain: ctx.chain.name, wallet, nonce, err },
                'The anti-rug ceilings could not be read; no takeover this check (the lock is kept)',
            );
            return undefined;
        }
    };

    /** D-57: the takeover bid over the settling transaction, under the anti-rug ceilings (undefined: a read failed). */
    const takeoverBid = async (): Promise<{ r: ReturnType<typeof replacementBid>; ceilings: BidCeilings; knob: string } | undefined> => {
        const c = antirugCeilings();
        if (c === undefined) return undefined;
        let market: FeeMarket;
        try {
            market = await latestFeeMarket(ctx, { logSink: sink });
        } catch {
            return undefined;
        }
        const bidNow = await marketBid(ctx, sink, market, c.totalWei);
        if (bidNow === undefined) return undefined;
        const r =
            feeMarketBaseWei(market) > c.totalWei
                ? ({
                      kind: 'below-bump',
                      field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',
                      neededWei: feeMarketBaseWei(market),
                      capWei: c.totalWei,
                  } as const)
                : replacementBid(lastBid, bidNow, { tipWei: c.tipWei, totalWei: c.totalWei }, feeMarket, { takeover: true });
        return { r, ceilings: { tipWei: c.tipWei, totalWei: c.totalWei }, knob: c.knob };
    };

    /** AUD-EXIT-049: the lender's record of a taker's hash failed (logged each time, alerted once per settle). */
    let takeoverRecordAlerted = false;
    const takeoverRecordFailed = (takerOp: string, hash: string, n: number, err: unknown): void => {
        sink.error(
            { op: 'tx.takeover.record-failed', where: 'settle', chain: ctx.chain.name, wallet, nonce: n, hash, takerOp, lenderOp: ownerOp, leg, err },
            `The ${what} at nonce ${n} (op ${ownerOp}) could not record the takeover transaction ${hash} of ${takerOp} in its write-ahead record; the takeover is sent anyway`,
        );
        if (takeoverRecordAlerted) return;
        takeoverRecordAlerted = true;
        alert(
            `*[TAKEOVER NOT RECORDED]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${n} (op ${ownerOp}) of wallet \`${wallet}\` could not record ` +
                `the anti-rug transaction ${hash} (${takerOp}) that takes its nonce over (${err instanceof Error ? err.message : String(err)}). The anti-rug transaction is sent anyway. ` +
                `If the bot restarts before this nonce settles, check the wallet's transaction at nonce ${n} by hand.`,
        );
    };

    const payloadFor = (takerOp: string, ceilings: BidCeilings): TakeoverPayload => {
        const p: TakeoverPayload = {
            chain: ctx.chain.name,
            nonce,
            previousBid: lastBid,
            feeMarket,
            ceilings,
            // AUD-TX-048 (IN-24): read live, not a snapshot at lend time. A taker that signed on this nonce and
            // left the grant unsettled recorded its hash (takeoverHashes); the next taker of the nonce, whether
            // the grant passes to it straight or is lent again, races that hash too, so its mining is a lost race.
            get hashes(): readonly string[] {
                return [...hashes, ...prior, ...takeoverHashes.map((t) => t.hash)];
            },
            kind: opts.kind,
            token: opts.token,
            spender: opts.spender,
            ownerOp: ownerOp,
            recordSigned: (hash: string, n: number, info?: { token?: string; lastTargetBlock?: number }) => {
                // D-57: the lender's write-ahead record gets the tagged hash before the taker's send. Plan 24-31 Task 1
                // (AUD-EXIT-049, 24-REVIEW.md WR-66, WR-75, D-57): a lender that cannot record it (a busy or failing
                // database) never stops the taker: an anti-rug sell must still go. The failure is logged and alerted
                // (once per settle, never awaited) and the taker sends; its own exit attempt holds its hash.
                try {
                    opts.onSigned?.(hash, n, { takeover: { by: takerOp } });
                } catch (err) {
                    takeoverRecordFailed(takerOp, hash, n, err);
                }
                takeoverHashes.push({
                    hash,
                    by: takerOp,
                    token: info?.token,
                    ...(info?.lastTargetBlock !== undefined ? { lastTargetBlock: info.lastTargetBlock } : {}),
                });
            },
            withdrawSigned: (hash: string) => {
                const i = takeoverHashes.findIndex((t) => t.hash.toLowerCase() === hash.toLowerCase());
                if (i < 0) return;
                const [gone] = takeoverHashes.splice(i, 1);
                sink.warn(
                    { op: 'tx.takeover.withdrawn', chain: ctx.chain.name, wallet, nonce, hash: gone.hash, takerOp: gone.by, lenderOp: ownerOp, leg },
                    `The takeover transaction ${gone.hash} of ${gone.by} never reached the network (refused before any send): it no longer holds back this settle's own replacements`,
                );
            },
        };
        lentPayloads.add(p);
        return p;
    };

    /**
     * D-57 case (ii), and an anti-rug settle at its ceiling: the bound elapsed with no valid replacement
     * and no takeover possible. Marks the wallet takeoverBlocked and, while an eligible op waits, alerts
     * tx.stuck.antirug-blocked (at most once per 10 x the bound per waiting op).
     */
    const takeoverBlockedNow = async (needed: { field: string; neededWei: bigint; capWei: bigint }, knob: string): Promise<void> => {
        const reason = `no valid replacement fits: ${needed.field} needs at least ${gwei(needed.neededWei)} gwei, above ${knob} (${gwei(needed.capWei)} gwei)`;
        mark(reason, true);
        const waiter = scope?.priorityWaiterOps().find(isTakeoverEligibleOp);
        if (waiter === undefined) return;
        const now = Date.now();
        const last = blockedAlertAt.get(waiter);
        if (last !== undefined && now - last < 10 * boundMs) return;
        blockedAlertAt.set(waiter, now);
        const msg =
            `*[ANTI-RUG BLOCKED BY STUCK NONCE]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} (${hashes[hashes.length - 1]}; op ${ownerOp}) of wallet \`${wallet}\` ` +
            `is unmined after ${Math.round((now - waitStart) / 1000)} s and cannot be taken over: ${reason}. The waiting ${waiter} cannot sign until this nonce settles; ` +
            `its own watchdog alert names its token. Options: wait, or stop the bot, raise ${knob} and restart.`;
        sink.error(
            {
                op: 'tx.stuck.antirug-blocked',
                chain: ctx.chain.name,
                wallet,
                nonce,
                hash: hashes[hashes.length - 1],
                ownerOp: ownerOp,
                waiting: waiter,
                token: opts.token ?? null,
                field: needed.field,
                neededWei: needed.neededWei.toString(),
                capWei: needed.capWei.toString(),
                knob,
                leg,
            },
            msg,
        );
        alert(msg);
    };

    try {
        for (;;) {
            // Chain truth, nonce first: a receipt mined between the two reads is then seen as ours.
            const latest = await bounded(sink, 'latest nonce', () => ctx.httpProvider.getTransactionCount(wallet, 'latest'));
            for (const h of hashes) {
                const r = await bounded(sink, `receipt ${h}`, () => ctx.httpProvider.getTransactionReceipt(h));
                if (r)
                    return finish(
                        r.status === 1 ? { kind: 'mined', hash: h, receipt: r, replaced: h !== sent.hash } : { kind: 'reverted', hash: h, receipt: r },
                    );
            }
            for (const h of prior) {
                const r = await bounded(sink, `receipt ${h}`, () => ctx.httpProvider.getTransactionReceipt(h));
                if (r) return finish({ kind: 'lost-race', nonce, hash: h, receipt: r });
            }
            let undecided = false;
            for (const t of takeoverHashes) {
                const r = await bounded(sink, `receipt ${t.hash}`, () => ctx.httpProvider.getTransactionReceipt(t.hash));
                if (r) {
                    const o = await takenOver(t, r);
                    if (o !== undefined) return o;
                    undecided = true;
                    break;
                }
            }
            if (undecided) {
                await sleep(pollMs);
                continue;
            }
            // Plan 24-31 (AUD-TX-054, CR-23; D-04): a nonce seen consumed stays decided through a failed nonce read (a
            // consumed nonce is never lent or replaced on a missing read); a read at or below it (a reorg) starts over.
            if (latest !== undefined && latest <= nonce) consumedSeenAt = null;
            const consumed = latest !== undefined ? latest > nonce : consumedSeenAt !== null;
            if (consumed) {
                if (consumedSeenAt === null) consumedSeenAt = Date.now();
                const seenAt = consumedSeenAt;
                const deadline = seenAt + boundMs;
                // Past the deadline, whatever the head read or the last pass returned: the nonce is decided and its consumer
                // could not be attributed in time. Callers treat a null hash as before (a buy intent or exit attempt is
                // decided later from chain truth outside the lock, D-599); the lock is released.
                const unattributed = (): Promise<SettleOutcome> => {
                    sink.warn(
                        {
                            op: 'tx.settle.nonce-consumed',
                            chain: ctx.chain.name,
                            wallet,
                            nonce,
                            hash: null,
                            attribution: 'incomplete',
                            consumedForMs: Date.now() - seenAt,
                            signed: signedList(),
                        },
                        `Nonce ${nonce} was consumed, and the transaction at it could not be attributed within ${Math.round(boundMs / 1000)} s (PUBLIC_TX_WAIT_MS) of first seeing it consumed; releasing the lock`,
                    );
                    return finish({ kind: 'nonce-consumed', nonce, hash: null, receipt: null });
                };
                if (Date.now() >= deadline) return unattributed();
                const head = await bounded(sink, 'block number', () => ctx.httpProvider.getBlockNumber());
                const scan = head === undefined ? null : await findConsumer(head, deadline);
                const found = scan !== null && scan.kind === 'found' ? scan : null;
                if (scan !== null && scan.kind === 'incomplete') {
                    // AUD-TX-042: a block could not be read (or the deadline ended the pass), so this scan proves nothing; the
                    // lock is kept and the next check scans again, until the attribution deadline.
                    sink.warn(
                        {
                            op: 'tx.settle.scan-incomplete',
                            chain: ctx.chain.name,
                            wallet,
                            nonce,
                            head,
                            failedReads: scan.failedReads,
                            deadlineHit: scan.deadlineHit,
                            signed: signedList(),
                        },
                        `Nonce ${nonce} was consumed, but ${scan.failedReads} block read(s) of the scan failed${scan.deadlineHit ? ' and the attribution deadline ended it' : ''}; scanning again at the next check with the lock held`,
                    );
                } else if (found) {
                    const r = await bounded(sink, `receipt ${found.hash}`, () => ctx.httpProvider.getTransactionReceipt(found.hash));
                    const taken = takeoverHashes.find((t) => t.hash.toLowerCase() === found.hash.toLowerCase());
                    if (r && taken) {
                        const o = await takenOver(taken, r);
                        if (o !== undefined) return o;
                    }
                    if (r && prior.some((h) => h.toLowerCase() === found.hash.toLowerCase()))
                        return finish({ kind: 'lost-race', nonce, hash: found.hash, receipt: r });
                    if (r && found.ours) {
                        hashes.push(found.hash);
                        sink.info(
                            { op: 'tx.settle.repriced-landed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signedTxHash: sent.hash },
                            `Our ${what} at nonce ${nonce} landed under a repriced copy ${found.hash} (same target, calldata and value)`,
                        );
                        return finish(
                            r.status === 1
                                ? { kind: 'mined', hash: found.hash, receipt: r, replaced: true }
                                : { kind: 'reverted', hash: found.hash, receipt: r },
                        );
                    }
                    if (r) {
                        sink.warn(
                            { op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: found.hash, signed: signedList() },
                            `Nonce ${nonce} was consumed by ${found.hash}, which is not our ${what}`,
                        );
                        return finish({ kind: 'nonce-consumed', nonce, hash: found.hash, receipt: r });
                    }
                } else if (head !== undefined) {
                    emptyScans += 1;
                    if (emptyScans >= MAX_EMPTY_SCANS) {
                        sink.warn(
                            { op: 'tx.settle.nonce-consumed', chain: ctx.chain.name, wallet, nonce, hash: null, signed: signedList() },
                            `Nonce ${nonce} was consumed, and no transaction at it was found in the last ${MAX_SCAN_BLOCKS} blocks`,
                        );
                        return finish({ kind: 'nonce-consumed', nonce, hash: null, receipt: null });
                    }
                }
                if (Date.now() >= deadline) return unattributed();
            } else if (eligibleWaiter() !== undefined || upgraded()) {
                // D-57 / D-58 (b): a takeover-eligible op waits (or this routine exit was upgraded): below the
                // routine ceiling or at it, no further replacement of ours is signed.
                const t = await takeoverBid();
                if (t !== undefined && t.r.kind === 'bid') {
                    if (upgraded()) {
                        const grant = payloadFor(ownerOp, t.ceilings);
                        if (stuckSince !== null) {
                            clearWalletStuck(ctx.chain.name, wallet);
                            stuckSince = null;
                        }
                        sink.warn(
                            {
                                op: 'tx.settle.antirug-takeover-due',
                                chain: ctx.chain.name,
                                wallet,
                                nonce,
                                signed: signedList(),
                                ownerOp: ownerOp,
                                token: opts.token ?? null,
                            },
                            `The ${what} at nonce ${nonce} is still settling and its exit was upgraded to anti-rug: the exit takes the nonce over itself`,
                        );
                        return { kind: 'antirug-takeover-due', nonce, grant };
                    }
                    // Synchronous from the queue read to the lend: the eligible waiter is still queued.
                    const takerOp = eligibleWaiter();
                    if (takerOp !== undefined && scope !== null) {
                        if (stuckSince !== null) mark(`lent to ${takerOp} for a takeover`, false);
                        sink.info(
                            {
                                op: 'tx.takeover.lend',
                                chain: ctx.chain.name,
                                wallet,
                                nonce,
                                signed: signedList(),
                                ownerOp: ownerOp,
                                takenBy: takerOp,
                                bid: bidText(t.r.bid),
                            },
                            `Lending nonce ${nonce} (the settling ${what}) to ${takerOp} for a takeover`,
                        );
                        const result = await scope.lendToPriority({ nonce, payload: payloadFor(takerOp, t.ceilings) }, isTakeoverEligibleOp);
                        // AUD-TX-045: the lend dropped this holder's yield listener (its promise stays pending).
                        yieldWait = null;
                        if (result.status === 'taken' && !takeoverHashes.some((x) => x.hash.toLowerCase() === result.hash.toLowerCase()))
                            takeoverHashes.push({ hash: result.hash, by: takerOp });
                        sink.info(
                            { op: 'tx.takeover.returned', chain: ctx.chain.name, wallet, nonce, status: result.status },
                            `Nonce ${nonce} came back from ${takerOp}: ${result.status}`,
                        );
                        continue; // re-read the chain at once: the taken hash, our own hashes, the nonce
                    }
                } else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - waitStart >= boundMs) {
                    await takeoverBlockedNow(t.r, t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob);
                }
            } else if ((Date.now() - waitStart >= boundMs || blocked) && !(await takerMayStillLand())) {
                // Still pending at the bound (or stuck at the ceiling: re-tried every block). A nonce a taker
                // signed on (an unsettled grant came back) is never outbid by a replacement of ours while the
                // taker's transaction can still land (AUD-TX-040: a Flashbots one only until its last target block).
                await tryReplace();
            }
            if (lendable && scope !== null && eligibleWaiter() === undefined && !upgraded()) {
                // D-58 (b): every wait races the per-block re-check with an eligible op queueing and the upgrade.
                if (upgradeWait === null && opts.antiRugUpgraded) {
                    const u = opts.antiRugUpgraded.whenRequested();
                    upgradeWait = u;
                    // Resolved: the upgrade arrived (and left its waiter list); a later wait takes a fresh one.
                    void u.promise.then(() => {
                        if (upgradeWait === u) upgradeWait = null;
                    });
                }
                if (yieldWait === null) {
                    const w = scope.whenYieldRequested(isTakeoverEligibleOp);
                    yieldWait = w;
                    // Resolved: an eligible op queued; the next wait after it takes a fresh listener.
                    void w.then(() => {
                        if (yieldWait === w) yieldWait = null;
                    });
                }
                await Promise.race([sleep(pollMs), yieldWait, ...(upgradeWait !== null ? [upgradeWait.promise] : [])]);
            } else {
                await sleep(pollMs);
            }
        }
    } finally {
        upgradeWait?.dispose();
    }

    async function tryReplace(): Promise<void> {
        let ceiling: { wei: bigint; knob: string };
        let tipCeilingWei: bigint;
        try {
            ceiling = gasPriceCeiling(ctx.chain, leg);
            tipCeilingWei = buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, 1, leg, ctx.chain).maxPriorityFeeCeilingWei;
        } catch (err) {
            sink.error(
                { op: 'tx.replace.config-failed', chain: ctx.chain.name, wallet, nonce, err },
                'The replacement ceilings could not be read; waiting with the lock held',
            );
            return;
        }
        let market: FeeMarket;
        try {
            market = await latestFeeMarket(ctx, { logSink: sink });
        } catch {
            return; // logged by latestFeeMarket; the next check tries again with the lock held
        }
        const bidNow = await marketBid(ctx, sink, market, ceiling.wei);
        if (bidNow === undefined) return;
        const r =
            feeMarketBaseWei(market) > ceiling.wei
                ? ({
                      kind: 'below-bump',
                      field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',
                      neededWei: feeMarketBaseWei(market),
                      capWei: ceiling.wei,
                  } as const)
                : replacementBid(lastBid, bidNow, { tipWei: tipCeilingWei, totalWei: ceiling.wei }, feeMarket);
        if (r.kind === 'bid') {
            await sendReplacement(r.bid);
            return;
        }
        // D-05: the ceiling blocks a valid replacement. Keep the lock; the wallet is quarantined, visibly.
        const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI') : ceiling.knob;
        const now = Date.now();
        blocked = true;
        const reason = `a valid replacement needs ${r.field} at least ${gwei(r.neededWei)} gwei, above ${knob} (${gwei(r.capWei)} gwei)`;
        // D-57: an anti-rug settle stuck at its own (the anti-rug) ceiling cannot be taken over by anyone
        // (takeoverBlocked); a buy, approval or routine sell stuck at its routine ceiling still can.
        if (leg === 'antirug-sell') await takeoverBlockedNow(r, knob);
        else mark(reason, false);
        if (lastStuckAlertAt === null || now - lastStuckAlertAt >= 10 * boundMs) {
            lastStuckAlertAt = now;
            const msg =
                `*[WALLET STUCK]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${hashes[hashes.length - 1]}) of wallet \`${wallet}\` is unmined after ` +
                `${Math.round((now - waitStart) / 1000)} s and cannot be replaced: ${reason}. The wallet lock is KEPT (D-05): no other buy or sell ` +
                `signs on this wallet until the nonce settles; their lock waits fail with an alert naming this nonce. The bot re-checks every block and ` +
                `replaces it as soon as a valid bump fits, and recovers by itself when it mines. Options: wait, or stop the bot, raise ${knob} and restart.`;
            sink.error(
                {
                    op: 'tx.stuck.ceiling',
                    chain: ctx.chain.name,
                    wallet,
                    nonce,
                    hash: hashes[hashes.length - 1],
                    knob,
                    field: r.field,
                    neededWei: r.neededWei.toString(),
                    capWei: r.capWei.toString(),
                    leg,
                },
                msg,
            );
            alert(msg);
        }
    }
}
