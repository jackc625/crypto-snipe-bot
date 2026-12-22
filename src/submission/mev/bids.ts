import { type JsonRpcProvider, type TransactionReceipt, isError, formatUnits } from 'ethers';
import { mayBeMissing } from '../../infra/guardReads.ts';
import { ReplacementBelowBumpError } from './types.ts';
import type { ReconcileLogger, BroadcastHandle } from './reconcileConfig.ts';

// -----------------------------------------------------------------------------
// Public types (RESEARCH §Q8 signatures — copied verbatim in shape).
// -----------------------------------------------------------------------------

export interface SubmitResult {
    /** The deterministic signed-tx hash for this attempt (block-independent). */
    signedTxHash: string;
    /** The nonce this attempt submitted (for the off-by-one guard). */
    submittedNonce: number;
    /** Strategy's own confirmation signal: did its native wait/relay report success? */
    nativeConfirmed: boolean;
    /**
     * AUD-TX-011 (OD-54, D-04): the strategy's native wait already proved this attempt reverted
     * (a CALL_EXCEPTION, or our own repriced replacement mined with receipt status 0). The helper
     * then reports mined-but-reverted without a reconcile window (never a same-nonce resubmit).
     */
    revertedHash?: string;
    /** AUD-TX-012: a Flashbots bundle's last target block (it cannot land after it); unset elsewhere. */
    lastTargetBlock?: number;
    /**
     * AUD-TX-003 (OD-17, D-02): wait, bounded, until this attempt can no longer land; 'passed' once it
     * cannot (a Flashbots bundle: the head is past its last target block), 'bound' if the bound came
     * first. Only a strategy whose attempts stop being able to land supplies it (Flashbots); a public
     * transaction can land until it is mined, replaced or its nonce is taken (Pitfall 12), so the
     * public strategies supply none and a buy on them never yields mid-escalation.
     */
    waitUntilCannotLand?: () => Promise<'passed' | 'bound'>;
    /**
     * AUD-TX-050 (CR-14, D-57): a takeover attempt whose grant is still unsettled when the strategy returns
     * it: the hashes of the settling (lender's) transaction it races. The helper's reconcile then reads the
     * lender's receipts too: a nonce advance one of them explains is a lost race (the lender mined first),
     * never landed-not-ours, and the sell is re-signed on the next nonce. Unset on every other attempt.
     */
    lenderHashes?: readonly string[];
    /**
     * AUD-TX-018 (OD-55, D-17): the fee fields this attempt signed (public and relayed strategies), so a
     * retry at the same nonce bids at least 12.5% above them (replacementBid). Unset: no replacement rule
     * (a Flashbots bundle is a new bundle, not a mempool replacement).
     */
    bid?: FeeBid;
}

/**
 * The classified outcome of an ethers v6 `TransactionResponse.wait()` error (AUD-TX-011, OD-54,
 * D-04: wait() errors are classified, so a replacement receipt is used):
 *   - `landed`   TRANSACTION_REPLACED with reason "repriced" (the same to, data and value: our own
 *                swap at a higher fee) and a status-1 receipt: our swap landed under `hash`, the
 *                replacement's hash;
 *   - `reverted` CALL_EXCEPTION (the wait read a status-0 receipt), or our own repriced replacement
 *                mined with status 0: `hash` is the hash that mined;
 *   - `unknown`  anything else (a timeout, an RPC error, a replacement by a different transaction,
 *                "cancelled" or "replaced"): the outcome is decided from receipt and nonce
 *                (reconcileInclusion), never from the error.
 */
export type WaitErrorClass = { kind: 'landed'; hash: string; receipt: TransactionReceipt } | { kind: 'reverted'; hash: string | null } | { kind: 'unknown' };

export function classifyWaitError(err: unknown): WaitErrorClass {
    if (isError(err, 'TRANSACTION_REPLACED')) {
        const receipt = mayBeMissing(err.receipt);
        const hash = mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null;
        if (err.reason === 'repriced' && receipt && hash) {
            if (receipt.status === 1) return { kind: 'landed', hash, receipt };
            if (receipt.status === 0) return { kind: 'reverted', hash };
        }
        return { kind: 'unknown' };
    }
    if (isError(err, 'CALL_EXCEPTION')) {
        const receipt = (err as { receipt?: TransactionReceipt | null }).receipt ?? null;
        return { kind: 'reverted', hash: receipt?.hash ?? null };
    }
    return { kind: 'unknown' };
}

export interface AttemptContext {
    attempt: number;
    nonce: number; // re-fetched 'latest' this attempt
    priorityFeeWei: bigint; // escalated this attempt, post-clamp
    /**
     * AUD-TX-018 (OD-55, D-17): the fee fields the last attempt signed at THIS nonce, when one did (a
     * same-nonce retry): a public or relayed strategy prices this attempt through replacementBid, so it
     * bids at least 12.5% above them (or signs nothing). Unset for a fresh nonce.
     */
    previousBid?: FeeBid;
    /**
     * AUD-TX-018: the highest priority fee this attempt may bid (the leg's tip ceiling or, below it, the
     * affordability bound), which caps a replacement's raised tip as it caps the escalated one.
     */
    tipCapWei?: bigint;
    /** The key (or 'affordability bound') tipCapWei comes from, named when it blocks a replacement. */
    tipCapKnob?: string;
}

/** `String(value ?? fallback)`: the value's text, or `fallback` when it is null or undefined. */
export function textOr(value: unknown, fallback: string): string {
    const text = String(value);
    return value === undefined || value === null ? fallback : text;
}

/**
 * Plan 24-12 Task 9 (AUD-BUY-018, OD-32, D-16): the transaction one attempt signs. Attempt 0 signs the
 * first build; a later attempt of an escalation whose handle carries `rebuild` (a buy) calls it and
 * signs the fresh calldata (its own swap deadline), keeping everything else of the first build (the
 * capped gas limit, the target and the value). A rebuild that changes the target or the value throws
 * (fail closed: a retry never becomes a different transaction).
 */
export async function attemptRequest<T extends { to?: unknown; value?: unknown; data?: unknown }>(
    a: { attempt: number },
    first: T,
    broadcast?: { rebuild?: () => Promise<{ to?: unknown; value?: unknown; data?: unknown }> },
): Promise<T> {
    if (a.attempt === 0 || !broadcast?.rebuild) return first;
    const fresh = await broadcast.rebuild();
    const same = (x: unknown, y: unknown): boolean => textOr(x, '').toLowerCase() === textOr(y, '').toLowerCase();
    if (!same(fresh.to, first.to) || BigInt(textOr(fresh.value, '0')) !== BigInt(textOr(first.value, '0'))) {
        throw new Error(`attemptRequest: the rebuilt transaction of attempt ${a.attempt} changed its target or value; not signed`);
    }
    return { ...first, data: fresh.data };
}

/** One transaction's fee fields: EIP-1559 the fee cap and the tip; legacy the one gas price. */
export type FeeBid = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint };

/** The caps a replacement bid is held under: the tip (EIP-1559) and the total (maxFeePerGas, or gasPrice). */
export interface BidCeilings {
    tipWei: bigint;
    totalWei: bigint;
}

export type ReplacementBidResult =
    { kind: 'bid'; bid: FeeBid } | { kind: 'below-bump'; field: 'maxFeePerGas' | 'maxPriorityFeePerGas' | 'gasPrice'; neededWei: bigint; capWei: bigint };

/**
 * The replacement bump, as a fraction: +12.5% (9/8). geth's pool (and BSC's and op-geth's) refuses a
 * same-nonce replacement whose fee fields do not rise by at least 10% (txpool PriceBump); 12.5% clears
 * it with a margin. The ONE place the factor lives (24-FIX-PROTOCOL.md section 11): every same-nonce
 * replacement and every takeover bid is computed by replacementBid.
 */
const REPLACEMENT_BUMP_NUM = 9n;
const REPLACEMENT_BUMP_DEN = 8n;

/** x raised by the replacement bump, rounded up (integer wei). */
function bumped(x: bigint): bigint {
    return (x * REPLACEMENT_BUMP_NUM + REPLACEMENT_BUMP_DEN - 1n) / REPLACEMENT_BUMP_DEN;
}

const minBig = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/**
 * Plan 24-12 Task 7 (AUD-TX-018, OD-55, D-17): the bid of a same-nonce retry, the one rule every
 * replacement uses. Each fee field is next = max(market, previous x 1.125) (integer, rounded up), then
 * capped: on an EIP-1559 market maxFeePerGas by ceilings.totalWei and maxPriorityFeePerGas by
 * ceilings.tipWei (and never above maxFeePerGas); on a legacy market (BSC: one gasPrice field, geth's
 * replacement rule compares it) the gas price by ceilings.totalWei. If a cap leaves any field under the
 * bump, the result is 'below-bump' (the field, the bid it needed and the cap): the caller signs nothing
 * at that nonce. `market` is the bid this attempt would make with no previous one (the escalated,
 * clamped fee).
 *
 * Plan 24-12 Task 10 (D-57, D-58; OD-17, OD-54): `mode.takeover` prices the anti-rug transaction that
 * takes a settling public transaction's nonce over. `ceilings` are then the anti-rug ones (totalWei
 * <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI, tipWei the sell tip ceiling), and the tip ceiling is lifted only
 * as far as the bump over the settling transaction's tip requires (never above maxFeePerGas): a tip that
 * the bump needs above the sell tip ceiling is not a reason to leave the nonce stuck. The total ceiling
 * is never lifted.
 */
export function replacementBid(
    previous: FeeBid,
    market: FeeBid,
    ceilings: BidCeilings,
    feeMarket: 'eip1559' | 'legacy',
    mode: { takeover?: boolean } = {},
): ReplacementBidResult {
    if (feeMarket === 'legacy') {
        if (!('gasPrice' in previous) || !('gasPrice' in market)) throw new Error('replacementBid: a legacy fee market bids gasPrice only');
        const neededWei = bumped(previous.gasPrice);
        const gasPrice = minBig(maxBig(market.gasPrice, neededWei), ceilings.totalWei);
        if (gasPrice < neededWei) return { kind: 'below-bump', field: 'gasPrice', neededWei, capWei: ceilings.totalWei };
        return { kind: 'bid', bid: { gasPrice } };
    }
    if ('gasPrice' in previous || 'gasPrice' in market) throw new Error('replacementBid: an EIP-1559 fee market bids maxFeePerGas and maxPriorityFeePerGas');
    const neededMax = bumped(previous.maxFeePerGas);
    const neededTip = bumped(previous.maxPriorityFeePerGas);
    const maxFeePerGas = minBig(maxBig(market.maxFeePerGas, neededMax), ceilings.totalWei);
    if (maxFeePerGas < neededMax) return { kind: 'below-bump', field: 'maxFeePerGas', neededWei: neededMax, capWei: ceilings.totalWei };
    const tipCap = minBig(mode.takeover === true ? maxBig(ceilings.tipWei, neededTip) : ceilings.tipWei, maxFeePerGas);
    const maxPriorityFeePerGas = minBig(maxBig(market.maxPriorityFeePerGas, neededTip), tipCap);
    if (maxPriorityFeePerGas < neededTip) return { kind: 'below-bump', field: 'maxPriorityFeePerGas', neededWei: neededTip, capWei: tipCap };
    return { kind: 'bid', bid: { maxFeePerGas, maxPriorityFeePerGas } };
}

/**
 * The bid of one strategy attempt: its own `market` fields when the nonce is fresh, else the
 * replacementBid over the previous bid at this nonce, or a ReplacementBelowBumpError (nothing signed)
 * naming the field and the key that capped it.
 */
export function attemptBid(a: AttemptContext, market: FeeBid, totalCeiling: { wei: bigint; knob: string }, feeMarket: 'eip1559' | 'legacy'): FeeBid {
    if (!a.previousBid) return market;
    const tipCapWei = a.tipCapWei ?? ('maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n);
    const r = replacementBid(a.previousBid, market, { tipWei: tipCapWei, totalWei: totalCeiling.wei }, feeMarket);
    if (r.kind === 'bid') return r.bid;
    const knob = r.field === 'maxPriorityFeePerGas' ? (a.tipCapKnob ?? 'the tip ceiling') : totalCeiling.knob;
    throw new ReplacementBelowBumpError(
        a.nonce,
        { field: r.field, neededWei: r.neededWei, capWei: r.capWei, knob },
        `a same-nonce replacement at nonce ${a.nonce} needs ${r.field} at least ${formatUnits(r.neededWei, 'gwei')} gwei (12.5% above the previous bid), ` +
            `but ${knob} caps it at ${formatUnits(r.capWei, 'gwei')} gwei`,
    );
}

/**
 * The wallet's 'latest' nonce read past ethers' 250 ms identical-request cache. The settle helper and the
 * strategies' takeover checks return at a transaction's first receipt, so a nonce read taken just before
 * that transaction mined can still be in the cache when the next op (a step-aside priority op, or a
 * lost-race re-sign) reads the nonce: a cached read would give back the consumed nonce and the next
 * transaction would be signed on it (a bundle that can never land, a public send refused as "nonce too
 * low"). A raw JSON-RPC send is not cached (it is bounded by RPC_TIMEOUT_MS like every call).
 * Plan 24-26 (AUD-TX-038, CR-16): exported for the passthrough, Flashbots and bloXroute lost-race
 * re-signs, which read through the cache before.
 */
export async function freshNonce(provider: JsonRpcProvider, address: string): Promise<number> {
    const raw = provider as unknown as { send?: (method: string, params: unknown[]) => Promise<unknown> };
    if (typeof raw.send !== 'function') return provider.getTransactionCount(address, 'latest');
    return Number(BigInt(String(await raw.send('eth_getTransactionCount', [address, 'latest']))));
}

/**
 * AUD-TX-046 (IN-22): the alert a strategy hands submitWithReconciliation, so the helper's outcome alerts
 * (mined-but-reverted, landed-not-ours, ceiling-hit, budget-exhausted, unaffordable) reach the operator
 * through the send's own channel (the caller's finality alert, sendCtxAlert from src/utils/txManager.ts).
 * It is sent and never awaited (D-33; AUD-TX-043): the helper awaits it while the wallet lock is held, and
 * nothing that follows (a bloXroute cancel, the lock release) waits on the operator channel; a failed send
 * is logged. With no finality alert on the handle it sends nothing.
 */
export function strategyHelperAlert(broadcast: BroadcastHandle | undefined, logSink: ReconcileLogger): (msg: string) => Promise<void> {
    return (msg: string): Promise<void> => {
        const send = broadcast?.finality?.alert;
        if (send) {
            void (async () => send(msg))().catch((err: unknown) => {
                logSink.warn({ op: 'mev.alert.failed', err }, 'Reconciliation alert could not be sent');
            });
        }
        return Promise.resolve();
    };
}
