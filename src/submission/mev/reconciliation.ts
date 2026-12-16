// src/utils/mevStrategies/reconciliation.ts
// Phase 21.1 / STOP-THE-LINE-02 — the single shared nonce-safe-retry +
// inclusion-reconciliation helper (D-SHARED-HELPER). The three MEV strategies
// (flashbots / bloXroute / passthrough — wired in plan 21.1-04) become thin
// wrappers that supply a per-strategy `submit` closure and call into
// `submitWithReconciliation`; this module owns:
//   - D-NONCE-SAFE-RETRY: re-fetch getTransactionCount('latest') each attempt;
//     STOP-and-reconcile when it advances past the submitted nonce (the
//     double-spend guard) — never base+attempt.
//   - D-RECONCILE-RECEIPT: receipt-primary, nonce-corroborating reconciliation.
//     status===1 → included, status===0 → mined-but-reverted (genuine failure,
//     NO same-nonce resubmit), receipt null + nonce check → not-landed /
//     landed-not-ours.
//   - D-CONFIRM-WINDOW: a bounded `while (Date.now() < deadline)` poll over
//     confirmWindowMs with its OWN pollMs sleep (NOT the provider's internal
//     pollingInterval).
//   - D-FEE-ESCALATION: per-retry maxPriorityFeePerGas bump, clamped to
//     min(the leg's tip ceiling, affordabilityBound) where the affordability
//     bound reserves the eventual sell on a buy so the exit leg can submit. If
//     even attempt-0 cannot afford the reserve → alert + throw before submitting
//     (Pitfall 7 — never strand the exit). The clamp is the FINAL authority on
//     the actually-submitted fee (CR-01 fix): the live market priority rate is
//     folded INTO the desired fee BEFORE the clamp (so the bid stays competitive)
//     and the strategies use AttemptContext.priorityFeeWei DIRECTLY with NO
//     second max() against the unclamped chain rate — that second max() is the
//     CR-01 bypass that defeated the ceiling on the buy path.
//   - D-ALERTS: every genuine-failure outcome logs a dotted `op:` + sendCtxAlert.
//
// The `MevStrategy` interface (types.ts) is UNCHANGED — this helper is an
// implementation detail behind it. Fee math reuses `applyGasMultiplier` from
// types.ts (do NOT reimplement). ethers v6 spellings ONLY — the v5 patterns
// banned by test/unit/ethersV5PatternsAbsent.test.ts (the v5 call-static
// accessor, the v5 big-number class, the v5 providers namespace, and the
// @ ethersproject scoped imports) are NOT used here; v6 uses
// contract.method.staticCall(...), native bigint, and top-level ethers exports.
import type { JsonRpcProvider, Wallet, TransactionReceipt } from 'ethers';
import { Interface, Transaction, isError, parseUnits, formatUnits } from 'ethers';
import { EscalationUpgradedError, ReplacementBelowBumpError, applyGasMultiplier } from './types.ts';
import type { BroadcastHandle as SharedBroadcastHandle, FinalityConfig, FinalityHandler, InclusionInfo, StrategyChainConfig, FeeLeg } from './types.ts';
import { logger } from '../../infra/logger.ts';
import { NonceLockError, currentNonceLockScope } from '../../infra/concurrency/nonceAuthority.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import { ENV_NUMBER_SPECS, readEnvNumber } from '../../config/envNumber.ts';

// -----------------------------------------------------------------------------
// The chain's fee market (Phase 24 plan 24-12, AUD-TX-007, OD-55, D-17; review L288@0b6e6a0).
// -----------------------------------------------------------------------------

/**
 * What a chain charges per gas right now, read for the chain's CONFIGURED fee market
 * (`ctx.chain.gas.type`, src/chainRegistry.ts), never inferred from which fee fields a node answers:
 *   - `eip1559`: the latest block's real `baseFeePerGas`;
 *   - `legacy`:  the node's `eth_gasPrice` (BSC), with no base fee asked for or required.
 */
export type FeeMarket = { kind: 'eip1559'; baseFeeWei: bigint } | { kind: 'legacy'; gasPriceWei: bigint };

/** The fee read failed, so nothing may be priced or sent this attempt (fail closed, the D-09 rule). */
export class FeeMarketUnavailableError extends Error {
    readonly op: 'mev.fee.basefee-unavailable' | 'mev.fee.gasprice-unavailable' | 'mev.fee.l1fee-unavailable';
    readonly code = 'FEE_MARKET_UNAVAILABLE';
    constructor(op: 'mev.fee.basefee-unavailable' | 'mev.fee.gasprice-unavailable' | 'mev.fee.l1fee-unavailable', message: string) {
        super(message);
        this.op = op;
        this.name = 'FeeMarketUnavailableError';
    }
}

/**
 * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): a send refused because its base fee (legacy: gas price)
 * is above its leg's total gas-price ceiling. Nothing was priced, signed or sent.
 */
export class GasPriceCeilingError extends Error {
    readonly leg: FeeLeg;
    readonly knob: string;
    readonly ceilingWei: bigint;
    readonly priceWei: bigint;
    readonly code = 'GAS_PRICE_ABOVE_CEILING';
    constructor(leg: FeeLeg, knob: string, ceilingWei: bigint, priceWei: bigint, message: string) {
        super(message);
        this.leg = leg;
        this.knob = knob;
        this.ceilingWei = ceilingWei;
        this.priceWei = priceWei;
        this.name = 'GasPriceCeilingError';
    }
}

/**
 * The leg's total gas-price ceiling and the key that sets it: <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI for an
 * anti-rug sell, <PREFIX>_MAX_GAS_PRICE_GWEI otherwise. A chain with no ceiling configured throws
 * (fail closed: never price a send without one).
 */
export function gasPriceCeiling(chain: StrategyChainConfig, leg: FeeLeg): { wei: bigint; knob: string } {
    const antiRug = leg === 'antirug-sell';
    const knob = `${chain.name.toUpperCase()}_${antiRug ? 'ANTIRUG_' : ''}MAX_GAS_PRICE_GWEI`;
    const wei = antiRug ? chain.gas.antiRugMaxGasPriceWei : chain.gas.maxGasPriceWei;
    if (typeof wei !== 'bigint' || wei <= 0n) {
        throw new Error(`The total gas-price ceiling ${knob} is not configured on ${chain.name} (the chain registry sets it); no send is priced without it`);
    }
    return { wei, knob };
}

/**
 * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): run once per send, before anything is priced or signed.
 * A base fee (legacy: gas price) above the leg's ceiling means no fee at or below the ceiling can be
 * included: the send is refused (op mev.fee.total-ceiling, logged and alerted naming the knob) by a
 * GasPriceCeilingError. Otherwise returns the ceiling, which every fee field of the send is clamped to
 * (capFeeToCeiling), so no transaction ever bids above it. (Decision D-67: the submitted maxFeePerGas
 * keeps its 2 x base headroom only up to the ceiling; a literal "refuse when 2 x base + tip is above the
 * ceiling" would refuse sends whose real price is far below it.)
 */
export async function enforceGasPriceCeiling(
    ctx: { chain: StrategyChainConfig },
    market: FeeMarket,
    leg: FeeLeg,
    opts: { alert?: (msg: string) => Promise<void>; logSink?: ReconcileLogger } = {},
): Promise<bigint> {
    const sink = opts.logSink ?? log;
    const { wei: ceilingWei, knob } = gasPriceCeiling(ctx.chain, leg);
    const priceWei = feeMarketBaseWei(market);
    if (priceWei <= ceilingWei) return ceilingWei;
    const what = market.kind === 'eip1559' ? 'base fee' : 'gas price';
    const legText = leg === 'buy' ? 'buy' : leg === 'sell' ? 'sell' : 'anti-rug sell';
    const msg =
        `*${legText === 'buy' ? 'Buy' : legText === 'sell' ? 'Sell' : 'Anti-rug sell'} NOT SENT* on ${ctx.chain.name}: the ${what} (${formatUnits(priceWei, 'gwei')} gwei) ` +
        `is above the ${legText}'s total gas-price ceiling ${knob} (${formatUnits(ceilingWei, 'gwei')} gwei); nothing was signed or sent. ` +
        `It is tried again when gas falls; raise ${knob} only if a spike like this is worth paying.`;
    sink.error(
        {
            op: 'mev.fee.total-ceiling',
            chain: ctx.chain.name,
            leg,
            knob,
            ceilingWei: ceilingWei.toString(),
            priceWei: priceWei.toString(),
            feeMarket: market.kind,
        },
        msg,
    );
    if (opts.alert) {
        try {
            await opts.alert(msg);
        } catch (alertErr) {
            sink.error({ op: 'mev.fee.total-ceiling', chain: ctx.chain.name, err: alertErr }, 'Gas-price ceiling refusal alert could not be sent');
        }
    }
    throw new GasPriceCeilingError(leg, knob, ceilingWei, priceWei, msg);
}

/**
 * The fee fields of one transaction, clamped to the leg's ceiling (AUD-TX-019): maxFeePerGas and the
 * priority fee (never above maxFeePerGas), or the legacy gas price. Below the ceiling nothing changes.
 */
export function capFeeToCeiling(
    fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
    ceilingWei: bigint,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
export function capFeeToCeiling(fee: { gasPrice: bigint }, ceilingWei: bigint): { gasPrice: bigint };
export function capFeeToCeiling(
    fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint },
    ceilingWei: bigint,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint } {
    if ('gasPrice' in fee) return { gasPrice: fee.gasPrice < ceilingWei ? fee.gasPrice : ceilingWei };
    const maxFeePerGas = fee.maxFeePerGas < ceilingWei ? fee.maxFeePerGas : ceilingWei;
    return { maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas < maxFeePerGas ? fee.maxPriorityFeePerGas : maxFeePerGas };
}

/**
 * The fee overrides of a PUBLIC send that the wallet signs itself (the exit's public fallback sell, the
 * deliberate public buy): the same fee ethers would fill (2 x the latest base fee + the node's priority
 * fee; legacy: the gas price), read here and clamped to the leg's ceiling, and refused above it
 * (enforceGasPriceCeiling). Plan 24-12 Task 5 (AUD-TX-019): no send bypasses the ceiling.
 */
export async function publicFeeOverrides(
    ctx: { chain: StrategyChainConfig; httpProvider: Pick<JsonRpcProvider, 'getBlock' | 'send' | 'getFeeData'> },
    leg: FeeLeg,
    opts: { alert?: (msg: string) => Promise<void>; logSink?: ReconcileLogger } = {},
): Promise<{ type: 2; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { type: 0; gasPrice: bigint }> {
    const market = await latestFeeMarket(ctx, opts);
    const ceilingWei = await enforceGasPriceCeiling(ctx, market, leg, opts);
    if (market.kind === 'legacy') return { type: 0, ...capFeeToCeiling({ gasPrice: market.gasPriceWei }, ceilingWei) };
    const feeData = await withTimeout(() => ctx.httpProvider.getFeeData(), rpcTimeoutMs(), `fee data (${ctx.chain.name})`);
    // AUD-TX-049 (IN-25, D-17): the node's priority fee is held at the leg's tip ceiling
    // (MEV_BUY_MAX_PRIORITY_FEE_GWEI or MEV_SELL_MAX_PRIORITY_FEE_GWEI), as every other send's tip is.
    const tipCeilingWei = buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, 1, leg, ctx.chain).maxPriorityFeeCeilingWei;
    const nodePriority = feeData.maxPriorityFeePerGas ?? 0n;
    const priority = nodePriority < tipCeilingWei ? nodePriority : tipCeilingWei;
    if (priority < nodePriority) {
        (opts.logSink ?? log).info(
            { op: 'tx.public.tip-capped', chain: ctx.chain.name, leg, suggestedTipWei: nodePriority.toString(), tipCeilingWei: tipCeilingWei.toString() },
            "Public send: the node's suggested priority fee is above the leg's tip ceiling; capped to it",
        );
    }
    return { type: 2, ...capFeeToCeiling({ maxFeePerGas: 2n * market.baseFeeWei + priority, maxPriorityFeePerGas: priority }, ceilingWei) };
}

/** The per-gas price the affordability and reserve math uses: the real base fee, or the legacy gas price. */
export function feeMarketBaseWei(m: FeeMarket): bigint {
    return m.kind === 'eip1559' ? m.baseFeeWei : m.gasPriceWei;
}

/**
 * Read the chain's fee market (AUD-TX-007: affordability and reserves use the REAL latest base fee,
 * never maxFeePerGas - maxPriorityFeePerGas from ethers getFeeData, which is exactly 2 x base).
 *
 * The read is bounded by RPC_TIMEOUT_MS (the bot's provider bounds the request, AUD-TX-008; this
 * wall-clock bound frees the caller too). A failed or timed-out read, or an `eip1559` chain whose
 * latest block carries no `baseFeePerGas` (a misconfigured or wrong-chain RPC), never falls back to a
 * default or to the old doubled estimate: it logs `mev.fee.basefee-unavailable` (legacy:
 * `mev.fee.gasprice-unavailable`), alerts through `opts.alert` when the caller supplies one, and
 * throws FeeMarketUnavailableError, so the buy or the affordability check is refused for this attempt.
 */
export async function latestFeeMarket(
    ctx: {
        chain: { name: string; gas: { type: 'eip1559' | 'legacy' } };
        httpProvider: Pick<JsonRpcProvider, 'getBlock' | 'send'>;
    },
    opts: { alert?: (msg: string) => Promise<void>; logSink?: ReconcileLogger } = {},
): Promise<FeeMarket> {
    const sink = opts.logSink ?? log;
    const timeoutMs = rpcTimeoutMs();
    const refuse = async (op: FeeMarketUnavailableError['op'], why: string, err?: unknown): Promise<never> => {
        const msg =
            `Fee read refused on ${ctx.chain.name}: ${why}. Nothing is priced or sent this attempt (fail closed); ` +
            `check the chain's RPC (${op === 'mev.fee.basefee-unavailable' ? 'an EIP-1559 chain must serve blocks with baseFeePerGas' : 'eth_gasPrice must answer'}).`;
        sink.error({ op, chain: ctx.chain.name, feeMarket: ctx.chain.gas.type, why, err }, msg);
        if (opts.alert) {
            try {
                await opts.alert(msg);
            } catch (alertErr) {
                sink.error({ op, chain: ctx.chain.name, err: alertErr }, 'Fee-read refusal alert could not be sent');
            }
        }
        throw new FeeMarketUnavailableError(op, msg);
    };
    if (ctx.chain.gas.type === 'legacy') {
        let raw: unknown;
        try {
            raw = await withTimeout(() => ctx.httpProvider.send('eth_gasPrice', []), timeoutMs, `eth_gasPrice (${ctx.chain.name})`);
        } catch (err) {
            return refuse('mev.fee.gasprice-unavailable', `eth_gasPrice failed (${err instanceof Error ? err.message : String(err)})`, err);
        }
        let gasPriceWei: bigint;
        try {
            gasPriceWei = BigInt(String(raw));
        } catch (err) {
            return refuse('mev.fee.gasprice-unavailable', `eth_gasPrice answered a non-number (${String(raw)})`, err);
        }
        if (gasPriceWei < 0n) return refuse('mev.fee.gasprice-unavailable', `eth_gasPrice answered a negative value (${gasPriceWei})`);
        return { kind: 'legacy', gasPriceWei };
    }
    let block: Awaited<ReturnType<JsonRpcProvider['getBlock']>>;
    try {
        block = await withTimeout(() => ctx.httpProvider.getBlock('latest'), timeoutMs, `latest block base fee (${ctx.chain.name})`);
    } catch (err) {
        return refuse('mev.fee.basefee-unavailable', `the latest block read failed (${err instanceof Error ? err.message : String(err)})`, err);
    }
    if (!block) return refuse('mev.fee.basefee-unavailable', 'the node answered no latest block');
    if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) {
        return refuse('mev.fee.basefee-unavailable', `the latest block (${block.number}) carries no baseFeePerGas on a chain configured eip1559`);
    }
    return { kind: 'eip1559', baseFeeWei: block.baseFeePerGas };
}

/**
 * Phase 24 plan 24-12 (AUD-TX-021, OD-55, D-17): the chains whose every transaction also pays an L1
 * data fee on top of its L2 gas, with the oracle that prices it. Base (OP Stack) answers it from the
 * GasPriceOracle predeploy, getL1Fee(bytes) of an unsigned RLP-encoded transaction. (Arbitrum's L1
 * cost is part of its gas estimate, which the chain's maxGasLimit already covers.)
 */
export const L1_FEE_ORACLES: Readonly<Record<string, string>> = { base: '0x420000000000000000000000000000000000000F' };

const L1_FEE_ORACLE_ABI = new Interface(['function getL1Fee(bytes _data) view returns (uint256)']);
const REPRESENTATIVE_SELL_ABI = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

/**
 * A representative exit sell for the L1 data-fee read: an unsigned EIP-1559 V2 sell with the chain's
 * maxGasLimit, every argument and fee field filled with non-zero bytes (a zero byte costs less L1
 * data gas than a non-zero one), so the fee read is an upper bound for the bot's own sells.
 */
function representativeSellTx(chainId: bigint, maxGasLimit: bigint): string {
    const word = (BigInt(1) << BigInt(255)) - BigInt(1);
    const addr = '0x' + 'ff'.repeat(20);
    const data = REPRESENTATIVE_SELL_ABI.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [word, word, [addr, addr], addr, word]);
    return Transaction.from({
        type: 2,
        chainId,
        nonce: 0xffffffff,
        maxPriorityFeePerGas: BigInt('0xffffffffffff'),
        maxFeePerGas: BigInt('0xffffffffffff'),
        gasLimit: maxGasLimit,
        to: addr,
        value: 0n,
        data,
    }).unsignedSerialized;
}

/**
 * AUD-TX-021 (OD-55, D-17): the L1 data fee the eventual sell pays on a chain that charges one (Base),
 * read from the chain's oracle for a representative sell (representativeSellTx), bounded by
 * RPC_TIMEOUT_MS; 0 on every other chain. A failed read never ignores the fee: it logs
 * mev.fee.l1fee-unavailable, alerts through opts.alert, and throws FeeMarketUnavailableError, so the
 * buy is refused as unaffordable for this attempt.
 */
export async function exitL1FeeWei(
    ctx: {
        chain: { name: string; gas: { maxGasLimit: bigint } };
        httpProvider: Pick<JsonRpcProvider, 'call' | 'getNetwork'>;
    },
    opts: { alert?: (msg: string) => Promise<void>; logSink?: ReconcileLogger } = {},
): Promise<bigint> {
    const oracle = L1_FEE_ORACLES[ctx.chain.name];
    if (oracle === undefined) return 0n;
    const sink = opts.logSink ?? log;
    try {
        const chainId = (await withTimeout(() => ctx.httpProvider.getNetwork(), rpcTimeoutMs(), `network (${ctx.chain.name})`)).chainId;
        const data = L1_FEE_ORACLE_ABI.encodeFunctionData('getL1Fee', [representativeSellTx(chainId, ctx.chain.gas.maxGasLimit)]);
        const raw = await withTimeout(() => ctx.httpProvider.call({ to: oracle, data }), rpcTimeoutMs(), `L1 data fee (${ctx.chain.name})`);
        const [fee] = L1_FEE_ORACLE_ABI.decodeFunctionResult('getL1Fee', raw) as unknown as [bigint];
        return BigInt(fee);
    } catch (err) {
        // ethers' short message (the full one embeds the whole encoded call), capped for the alert.
        const why = (err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? err.message) : String(err)).slice(0, 160);
        const msg =
            `MEV submit unaffordable on ${ctx.chain.name}: the L1 data fee of the exit could not be read from the GasPriceOracle (${oracle}: ${why}). ` +
            'The buy is refused rather than ignoring the fee (fail closed); check the chain RPC.';
        sink.error({ op: 'mev.fee.l1fee-unavailable', chain: ctx.chain.name, oracle, err }, msg);
        if (opts.alert) {
            try {
                await opts.alert(msg);
            } catch (alertErr) {
                sink.error({ op: 'mev.fee.l1fee-unavailable', chain: ctx.chain.name, err: alertErr }, 'L1-fee refusal alert could not be sent');
            }
        }
        throw new FeeMarketUnavailableError('mev.fee.l1fee-unavailable', msg);
    }
}

/** Multiplier padding the reserved sell base-fee so a modest base-fee rise
 *  between the buy and the eventual sell does not strand the exit (1.5×).
 *  Exported so the entry-gate (21.2-08) and the config tests can compute the
 *  identical GUARANTEED public-exit reserve via {@link computePublicExitReserveWei}. */
export const SELL_GAS_BASEFEE_BUFFER = 1.5;

const log = logger.child({ module: 'mev-reconciliation' });

// -----------------------------------------------------------------------------
// Generous-but-safe defaults (RESEARCH §Q7 :244-250). The bot runs unchanged with all unset.
// Plan 24-23 Task 4 (AUD-DB-033, WR-34): the numeric ones are the spec defaults of the one strict
// parser (src/utils/envNumber.ts ENV_NUMBER_SPECS), which .env.example documents (AC-62).
// -----------------------------------------------------------------------------
function specDefault(key: string): number {
    const d = ENV_NUMBER_SPECS[key]?.default;
    if (typeof d !== 'number') throw new Error(`reconciliation: ${key} has no numeric default in ENV_NUMBER_SPECS`);
    return d;
}

export const MEV_RECONCILE_DEFAULTS = {
    /** Bounded confirm-window (ms) to poll receipt+nonce before declaring a bundle genuinely not-landed (~3-4 ETH blocks). */
    confirmWindowMs: specDefault('MEV_CONFIRM_WINDOW_MS'),
    /** Poll interval (ms) within the confirm-window. */
    pollMs: specDefault('MEV_CONFIRM_POLL_MS'),
    /** BUY-leg priority-fee ceiling (gwei, MEV_BUY_MAX_PRIORITY_FEE_GWEI), independent of the
     *  sell ceiling (plan 24-12, AUD-TX-010: the old shared cap key was read nowhere and is
     *  deleted). 21.3 / D-PRIVATE-INCLUSION-HARDEN mech 3: at a 0.25-gwei base fee a buy that
     *  must land needs more priority-fee HEADROOM than the legacy 5-gwei cap, but this raises
     *  the ceiling INPUT only — computeAffordablePriorityFee STILL clamps the bid to
     *  min(ceiling, affordabilityBound) (Pitfall 5 / CR-01: try harder, never overspend). */
    buyMaxPriorityFeeGwei: specDefault('MEV_BUY_MAX_PRIORITY_FEE_GWEI'),
    /** Independent SELL-leg priority-fee ceiling (gwei), decoupled from the buy ceiling
     *  (Finding A, MEV_SELL_MAX_PRIORITY_FEE_GWEI). A calm-gas thin-wallet exit may bid
     *  HARDER privately than the 5-gwei buy cap — but the affordability bound STILL clamps
     *  the final bid (Pitfall 5: "try harder, never overspend"); the public fallback (21.2-06)
     *  is the guaranteed inclusion lever, not an over-bid private one. */
    sellMaxPriorityFeeGwei: specDefault('MEV_SELL_MAX_PRIORITY_FEE_GWEI'),
    // The per-retry tip step and the first attempt's tip are per chain since plan 24-12 Task 6
    // (AUD-TX-016, OD-55, D-17): <PREFIX>_PRIORITY_FEE_STEP_GWEI / <PREFIX>_PRIORITY_FEE_FLOOR_GWEI, read
    // by the chain registry into chain.gas. The former global MEV_PRIORITY_FEE_STEP_GWEI is deleted.
    /** When true, the affordability bound always reserves sellGasLimit × fee so the exit leg can submit. */
    reserveSellGas: true,
} as const;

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

/** The longest the re-check follows a relanded inclusion before it stops (rounds of depth blocks). */
const MAX_RECHECK_ROUNDS = 3;

/**
 * AUD-TX-012 (OD-54, D-04): re-check a reported inclusion at the chain's confirmation depth. The
 * inclusion was reported as provisional (the caller already has the hash); this task records the
 * inclusion block hash, polls the head through the bounded provider once per block time until it
 * reaches inclusion + depth - 1, then re-reads the receipt with reconcileInclusion:
 *   - same block hash -> final;
 *   - a status-1 receipt in another block -> relanded (logged mev.inclusion.reorged and alerted,
 *     then followed again at depth, at most MAX_RECHECK_ROUNDS rounds);
 *   - no receipt, or a status-0 one -> reorged-out (logged mev.inclusion.reorged; alerted here only
 *     when the caller supplied no onFinality, which then owns the one alert with its own context).
 * The caller's onFinality gets the outcome. The task has its own runner and contains its own
 * failures (D-01 at the source; no global handler is relied on): it gives up after
 * depth x block time x 3 with an alert that the re-check could not complete, and every error ends in
 * the .catch below (op mev.inclusion.recheck-failed, alerted), so it never becomes an unhandled
 * rejection. It never takes the nonce lock (it signs nothing).
 */
export function startInclusionRecheck(args: {
    hash: string;
    submittedNonce: number;
    /** The inclusion receipt when the reconcile read it; otherwise the task reads it first. */
    receipt?: TransactionReceipt | null;
    lastTargetBlock: number | null;
    wallet: Wallet;
    provider: JsonRpcProvider;
    finality: FinalityConfig;
    onFinality?: FinalityHandler;
    logSink?: ReconcileLogger;
}): void {
    const { hash, submittedNonce, wallet, provider, finality, onFinality } = args;
    const sink = args.logSink ?? log;
    const depth = Math.max(1, Math.floor(finality.depth));
    const blockTimeMs = Math.max(1, Math.floor(finality.blockTimeMs));
    const run = async (): Promise<void> => {
        let base: { blockNumber: number; blockHash: string } | null =
            args.receipt && args.receipt.status === 1 ? { blockNumber: args.receipt.blockNumber, blockHash: args.receipt.blockHash } : null;
        for (let round = 0; round < MAX_RECHECK_ROUNDS; round++) {
            const giveUpAt = Date.now() + depth * blockTimeMs * 3;
            for (;;) {
                if (!base) {
                    const r = await provider.getTransactionReceipt(hash);
                    if (r && r.status === 1) base = { blockNumber: r.blockNumber, blockHash: r.blockHash };
                }
                if (base && (await provider.getBlockNumber()) >= base.blockNumber + depth - 1) break;
                if (Date.now() >= giveUpAt) {
                    const msg = `Inclusion re-check could not complete for ${hash}: the chain did not reach the confirmation depth (${depth}) within ${Math.round((depth * blockTimeMs * 3) / 1000)} s. The transaction stays recorded as included; check it on the explorer.`;
                    sink.error({ op: 'mev.inclusion.recheck-timeout', hash, submittedNonce, depth, inclusionBlock: base?.blockNumber ?? null }, msg);
                    await finality.alert(msg);
                    return;
                }
                await sleep(blockTimeMs);
            }
            if (!base) return;
            const info: InclusionInfo = {
                hash,
                submittedNonce,
                blockNumber: base.blockNumber,
                blockHash: base.blockHash,
                lastTargetBlock: args.lastTargetBlock,
            };
            const outcome = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, blockTimeMs);
            if (outcome.outcome === 'included' && outcome.receipt && outcome.receipt.blockHash === base.blockHash) {
                if (onFinality) await onFinality({ kind: 'final' }, info);
                return;
            }
            if (outcome.outcome === 'included' && outcome.receipt) {
                const r = outcome.receipt;
                const msg = `*[REORG]* transaction ${hash} was reorged out of block ${base.blockNumber} and landed again in block ${r.blockNumber}; the bot follows it to the confirmation depth again.`;
                sink.warn(
                    {
                        op: 'mev.inclusion.reorged',
                        outcome: 'relanded',
                        hash,
                        fromBlock: base.blockNumber,
                        fromBlockHash: base.blockHash,
                        toBlock: r.blockNumber,
                        toBlockHash: r.blockHash,
                    },
                    msg,
                );
                await finality.alert(msg);
                if (onFinality) await onFinality({ kind: 'relanded', blockNumber: r.blockNumber, blockHash: r.blockHash }, info);
                base = { blockNumber: r.blockNumber, blockHash: r.blockHash };
                continue;
            }
            const nonceConsumedByOther = outcome.outcome === 'landed-not-ours' || outcome.outcome === 'reverted';
            const msg = `*[REORG]* transaction ${hash} was reorged out of block ${base.blockNumber} and has no receipt now${nonceConsumedByOther ? ' (its nonce was used by another transaction)' : ''}.`;
            sink.warn(
                {
                    op: 'mev.inclusion.reorged',
                    outcome: 'reorged-out',
                    hash,
                    fromBlock: base.blockNumber,
                    fromBlockHash: base.blockHash,
                    nonceConsumedByOther,
                    reconcile: outcome.outcome,
                },
                msg,
            );
            if (onFinality) await onFinality({ kind: 'reorged-out', nonceConsumedByOther }, info);
            else await finality.alert(msg);
            return;
        }
    };
    void run().catch(async (err) => {
        try {
            const msg = `Inclusion re-check failed for ${hash}: ${err instanceof Error ? err.message : String(err)}. The transaction stays recorded as included; check it on the explorer.`;
            sink.error({ op: 'mev.inclusion.recheck-failed', hash, submittedNonce, err }, msg);
            await finality.alert(msg);
        } catch (alertErr) {
            log.error({ op: 'mev.inclusion.recheck-failed', hash, err: alertErr }, 'Inclusion re-check failure alert could not be sent');
        }
    });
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
        const receipt = err.receipt;
        const hash = err.hash ?? receipt?.hash ?? err.replacement?.hash ?? null;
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

export interface ReconcileConfig {
    /** AUD-TX-037 (CR-15, D-257): the chain the send signs on (chain.name); the wallet lock read here is that chain's. */
    chain: string;
    confirmWindowMs: number; // MEV_CONFIRM_WINDOW_MS
    pollMs: number; // MEV_CONFIRM_POLL_MS
    maxRetries: number;
    // fee-escalation knobs + affordability inputs:
    maxPriorityFeeCeilingWei: bigint; // the leg's tip ceiling: MEV_BUY_ or MEV_SELL_MAX_PRIORITY_FEE_GWEI
    /**
     * AUD-TX-016 (OD-55, D-17): the chain's tip schedule (chain.gas, from <PREFIX>_PRIORITY_FEE_STEP_GWEI
     * and <PREFIX>_PRIORITY_FEE_FLOOR_GWEI): attempt n bids at least priorityFeeFloorWei + n x
     * priorityFeeStepWei, or the market tip if higher, before the clamps.
     */
    priorityFeeStepWei: bigint;
    priorityFeeFloorWei: bigint;
    /** The chain's step key (e.g. ETH_PRIORITY_FEE_STEP_GWEI), named by the budget-exhausted alert. */
    priorityFeeStepKey: string;
    reserveSellGas: boolean; // MEV_RESERVE_SELL_GAS
    sellGasLimit: bigint; // ctx.chain.gas.maxGasLimit
    /**
     * AUD-TX-021 (OD-55, D-17): the priority fee the exit reserve counts for the eventual sell, the
     * sell tip ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) whatever this send's leg, so the exit can bid up
     * to its ceiling.
     */
    sellPriorityReserveWei: bigint;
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
    const same = (x: unknown, y: unknown): boolean => String(x ?? '').toLowerCase() === String(y ?? '').toLowerCase();
    if (!same(fresh.to, first.to) || BigInt(String(fresh.value ?? 0)) !== BigInt(String(first.value ?? 0))) {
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

/** The minimal pino-like sink the helper logs through. */
export interface ReconcileLogger {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
}

/** Outcome of the pure reconciliation probe. */
export interface ReconcileOutcome {
    /** 'lost-race' (AUD-TX-050): only with `lenderHashes`; `hash` is then the lender's mined hash. */
    outcome: 'included' | 'reverted' | 'not-landed' | 'landed-not-ours' | 'lost-race';
    hash?: string;
    receipt?: TransactionReceipt;
}

/**
 * Optional side-channel for {@link submitWithReconciliation} (Phase 21.2-12 /
 * CR-02). The helper's RETURN value stays the bare landed hash (unchanged for
 * every existing caller + test), but a caller that needs the ACTUALLY-BROADCAST
 * tx handle even on a THROW (genuine not-landed / ceiling-hit) passes one of
 * these: the helper writes the LAST attempt's broadcast signed-tx hash + the
 * submitted nonce into it after every submit. The exit ladder's no-double-sell
 * guard (escalatePrivateSell → exitEngine guard 2a) reads these to reconcile the
 * REAL broadcast tx — NOT a throwaway locally pre-signed tx (the CR-02 bug).
 */
export type BroadcastHandle = SharedBroadcastHandle;

/**
 * Build a {@link ReconcileConfig} from the process env (or any env-like map),
 * applying the RESEARCH §Q7 generous-but-safe defaults. This is the single
 * place env vars are parsed into the helper config — the config tests assert
 * each var CONTROLS this parsed value (default vs override), satisfying D-04.
 *
 * The numeric keys are read through the one strict parser (plan 24-23 Task 4, AUD-DB-033,
 * WR-34; src/utils/envNumber.ts readEnvNumber): unset or empty means the default, and a malformed or
 * out-of-range value (`45s`, `2.5.0`, `abc`) throws EnvNumberError naming the key (the boot and the
 * preflight's settings stage refuse it first). Gwei values are converted to wei via
 * `parseUnits(..., 'gwei')` (at most 9 decimals, so exact). `MEV_RESERVE_SELL_GAS` is
 * boolean: only the literal `'false'` (case-insensitive) disables the reserve;
 * unset/anything-else keeps the safe default `true`.
 *
 * `leg` (plan 24-12, AUD-TX-010, OD-55, D-17: the strategies pass the leg of each send) selects
 * the priority-fee ceiling and whether the eventual sell is reserved:
 *   - `'buy'`  → `MEV_BUY_MAX_PRIORITY_FEE_GWEI` (default 25), and the affordability bound
 *     reserves the eventual sell (`MEV_RESERVE_SELL_GAS`, default true).
 *   - `'sell'` and `'antirug-sell'` → `MEV_SELL_MAX_PRIORITY_FEE_GWEI` (default 25), and no
 *     reserve: a sell is the exit, there is no further sell to keep gas for. (24-12 Task 5
 *     gives the anti-rug leg its own, higher total gas-price ceiling.)
 * The ceiling is an INPUT only: `computeAffordablePriorityFee`'s affordability bound still
 * clamps the final bid (Pitfall 5: try harder, never overspend). The former shared tip-cap key
 * was read nowhere and is deleted (AUD-TX-010); no key replaces it.
 *
 * @param env       env-like map (defaults to process.env).
 * @param sellGasLimit the per-chain sell gas limit (ctx.chain.gas.maxGasLimit).
 * @param maxRetries  retry budget (defaults to 3, matching the strategy default).
 * @param leg         the send's leg (default 'buy').
 * @param chain       the chain the send is on (AUD-TX-016, OD-55, D-17): its tip schedule
 *                    (chain.gas.priorityFeeFloorWei / priorityFeeStepWei, from the registry). Required:
 *                    a missing schedule throws (fail closed, never another chain's numbers).
 */
export function buildReconcileConfig(
    env: Record<string, string | undefined> = process.env,
    sellGasLimit: bigint,
    maxRetries = 3,
    leg: 'buy' | 'sell' | 'antirug-sell' = 'buy',
    chain: Pick<StrategyChainConfig, 'name' | 'gas'>,
): ReconcileConfig {
    // AUD-TX-016 (OD-55, D-17): the tip schedule is the chain's own; with none there is no safe default.
    const stepWei = chain?.gas?.priorityFeeStepWei;
    const floorWei = chain?.gas?.priorityFeeFloorWei;
    if (typeof stepWei !== 'bigint' || typeof floorWei !== 'bigint' || stepWei <= 0n || floorWei <= 0n) {
        throw new Error(
            `buildReconcileConfig: no tip schedule for chain ${chain?.name ?? '(none)'}: <PREFIX>_PRIORITY_FEE_STEP_GWEI and <PREFIX>_PRIORITY_FEE_FLOOR_GWEI must reach chain.gas (src/chainRegistry.ts)`,
        );
    }
    const confirmWindowMs = readEnvNumber('MEV_CONFIRM_WINDOW_MS', env);
    const pollMs = readEnvNumber('MEV_CONFIRM_POLL_MS', env);
    // AUD-TX-010 (OD-55, D-17): each leg reads its own ceiling, the sell legs the sell ceiling, both
    // through the strict parser (AUD-DB-033) and gweiToWei (no float drift). This raises the ceiling
    // INPUT only — the affordability clamp in computeAffordablePriorityFee STILL binds (Pitfall 5).
    const isSellLeg = leg === 'sell' || leg === 'antirug-sell';
    const ceilingGwei = isSellLeg ? readEnvNumber('MEV_SELL_MAX_PRIORITY_FEE_GWEI', env) : readEnvNumber('MEV_BUY_MAX_PRIORITY_FEE_GWEI', env);
    // AUD-TX-010: a sell reserves no gas for a further sell (it is the exit); a buy reserves its exit.
    const reserveSellGas = isSellLeg ? false : parseBoolDefaultTrue(env.MEV_RESERVE_SELL_GAS);

    // AUD-TX-021 (OD-55, D-17): the exit reserve counts the sell's priority fee at the sell tip ceiling.
    const sellPriorityReserveGwei = readEnvNumber('MEV_SELL_MAX_PRIORITY_FEE_GWEI', env);

    return {
        chain: chain.name,
        confirmWindowMs,
        pollMs,
        maxRetries,
        maxPriorityFeeCeilingWei: gweiToWei(ceilingGwei),
        priorityFeeStepWei: stepWei,
        priorityFeeFloorWei: floorWei,
        priorityFeeStepKey: `${chain.name.toUpperCase()}_PRIORITY_FEE_STEP_GWEI`,
        reserveSellGas,
        sellGasLimit,
        sellPriorityReserveWei: gweiToWei(sellPriorityReserveGwei),
    };
}

// -----------------------------------------------------------------------------
// Affordability bound (D-FEE-ESCALATION, RESEARCH §Q7 :234-240). The load-bearing
// safety mechanism: the escalated maxPriorityFeePerGas is clamped so that, after
// this buy, the wallet still holds enough to pay the eventual sell gas.
//
//   snipeValue + buyGasLimit×(baseFee + priorityFee) + reservedSellGas <= walletBalance
//   reservedSellGas = computePublicExitReserveWei = sellGasLimit × (baseFee×sellGasBuffer)  (when reserveSellGas)
//
// Finding A: the reserve targets the GUARANTEED PUBLIC exit (normal-priced), NOT the
// private priority-fee CEILING (the pre-Finding-A `+ priorityFeeCeiling` term that
// over-reserved AND mis-targeted). The ceiling now only clamps the SUBMITTED bid.
//
// Solve for the max affordable priorityFee, then clamp the desired (escalated)
// fee to min(absolute ceiling, affordabilityBound). A negative/zero affordable
// fee means even the cheapest viable buy strands the sell → unaffordable.
// -----------------------------------------------------------------------------

export interface AffordabilityInputs {
    /** Desired escalated maxPriorityFeePerGas for this attempt (pre-clamp). */
    desiredPriorityFeeWei: bigint;
    /** The leg's tip ceiling (MEV_BUY_MAX_PRIORITY_FEE_GWEI or MEV_SELL_MAX_PRIORITY_FEE_GWEI). */
    ceilingWei: bigint;
    /** Wallet balance (provider.getBalance). */
    walletBalanceWei: bigint;
    /** Native value sent with the buy (e.g. snipe amount); 0n if none. */
    snipeValueWei: bigint;
    /** The real base fee (latestFeeMarket: the latest block baseFeePerGas, or the legacy gas price; AUD-TX-007). */
    baseFeeWei: bigint;
    /** Gas limit of the buy tx. */
    buyGasLimit: bigint;
    /** Gas limit reserved for the eventual sell (ctx.chain.gas.maxGasLimit). */
    sellGasLimit: bigint;
    /** When true, reserve sellGasLimit × fee for the exit leg. */
    reserveSellGas: boolean;
    /** AUD-TX-021 (D-17): the eventual sell's priority fee the reserve counts (the sell tip ceiling). */
    sellPriorityReserveWei: bigint;
    /** AUD-TX-021 (D-17): the eventual sell's L1 data fee (exitL1FeeWei: Base; 0 elsewhere). */
    l1ExitFeeWei: bigint;
}

export interface AffordabilityResult {
    /** The clamped priority fee to actually use; only meaningful when affordable. */
    priorityFeeWei: bigint;
    /** False when even the minimum viable buy would strand the sell reserve. */
    affordable: boolean;
    /** The affordability-bound priority fee (max the wallet can afford after reserve). */
    affordabilityBoundWei: bigint;
}

/** Inputs for the GUARANTEED-public-exit gas reserve (Finding A retarget). */
export interface PublicExitReserveInputs {
    /** The real base fee (latestFeeMarket: the latest block baseFeePerGas, or the legacy gas price; AUD-TX-007). */
    baseFeeWei: bigint;
    /** Gas limit reserved for the eventual sell (ctx.chain.gas.maxGasLimit). */
    sellGasLimit: bigint;
    /** Optional one-time ERC-20 approval gas limit for the public exit (entry-gate / 21.2-08
     *  use). Defaults to 0n — the private MEV strategies already hold their approval. */
    approvalGasLimit?: bigint;
    /**
     * AUD-TX-021 (OD-55, D-17): the priority fee the eventual sell pays per gas, the sell tip ceiling
     * (MEV_SELL_MAX_PRIORITY_FEE_GWEI). Required: an exit reserve that leaves it out under-reserves.
     */
    sellPriorityFeeWei: bigint;
    /** AUD-TX-021 (OD-55, D-17): the eventual sell's L1 data fee (Base; 0 on other chains), buffered like the base fee. */
    l1FeeWei: bigint;
}

/**
 * The GUARANTEED public-exit gas reserve (Finding A / D-EXIT-AFFORDABILITY-GATE).
 *
 * The exit's GUARANTEED inclusion path is the PUBLIC mempool sell — a NORMAL-PRICED
 * tx (base fee × a modest buffer, no high private priority fee). So the affordability
 * reserve must target THAT, not the private CEILING priority fee. Reserving the
 * private ceiling (the pre-Finding-A bug) both OVER-reserves (refusing affordable
 * buys) and MIS-targets (it is not what the guaranteed exit actually costs).
 *
 *   reserve = (sellGasLimit + approvalGasLimit) × (baseFee × SELL_GAS_BASEFEE_BUFFER)
 *
 * The base-fee buffer pads a modest base-fee rise between buy and sell. All scaling
 * uses the shared fractional-bigint `applyGasMultiplier` helper (no float drift,
 * banned-v5-pattern-safe). This is the single source of truth the entry gate (21.2-08)
 * reuses so the buy-time gate and the runtime reserve agree.
 */
export function computePublicExitReserveWei(inputs: PublicExitReserveInputs): bigint {
    const { baseFeeWei, sellGasLimit, approvalGasLimit = 0n, sellPriorityFeeWei, l1FeeWei } = inputs;
    // The buffered base fee pads a base-fee rise between the buy and the sell.
    const bufferedSellBaseFee = (applyGasMultiplier(baseFeeWei, SELL_GAS_BASEFEE_BUFFER) ?? baseFeeWei) as bigint;
    // AUD-TX-021 (OD-55, D-17; supersedes the Phase 21.2 Finding A reserve, which left the sell's priority
    // fee out): the sell pays its priority fee on every gas unit too, counted at the sell tip ceiling so
    // the exit can bid up to it; on Base it also pays an L1 data fee, buffered like the base fee. A
    // public sell may need a one-time approval; its gas is reserved at the same price.
    const bufferedL1Fee = (applyGasMultiplier(l1FeeWei, SELL_GAS_BASEFEE_BUFFER) ?? l1FeeWei) as bigint;
    return (sellGasLimit + approvalGasLimit) * (bufferedSellBaseFee + sellPriorityFeeWei) + bufferedL1Fee;
}

/**
 * Compute the affordable, clamped maxPriorityFeePerGas. Exported so the
 * stranded-exit harm-prevention test (#5) can assert the clamp + the
 * attempt-0-unaffordable detection directly.
 *
 * The reserve (`computePublicExitReserveWei`) targets the GUARANTEED public exit
 * (`SELL_GAS_BASEFEE_BUFFER` × base fee, a normal-priced tx) — NOT the private
 * priority-fee ceiling (Finding A retarget). The buffer pads a modest base-fee
 * rise between buy and sell so the public exit does not get stranded.
 */
export function computeAffordablePriorityFee(inputs: AffordabilityInputs): AffordabilityResult {
    const {
        desiredPriorityFeeWei,
        ceilingWei,
        walletBalanceWei,
        snipeValueWei,
        baseFeeWei,
        buyGasLimit,
        sellGasLimit,
        reserveSellGas,
        sellPriorityReserveWei,
        l1ExitFeeWei,
    } = inputs;

    // First clamp the desired fee to the operator's absolute hard ceiling.
    const ceilingClamped = desiredPriorityFeeWei > ceilingWei ? ceilingWei : desiredPriorityFeeWei;

    // Reserve enough for the eventual sell. Finding A (D-EXIT-AFFORDABILITY-GATE):
    // the GUARANTEED exit is the PUBLIC-mempool sell — a normal-priced tx (base fee ×
    // buffer, NO high private priority fee). So the reserve targets THAT, via the
    // shared single-source-of-truth helper. The pre-Finding-A reserve used the private
    // CEILING priority fee (`+ ceilingWei`), which both OVER-reserved (refusing
    // affordable buys / re-opening the thin-wallet trap) AND mis-targeted (the ceiling
    // is not what the guaranteed exit actually costs). `ceilingWei` no longer feeds the
    // reserve — it only clamps the SUBMITTED bid below.
    const reservedSellGas = reserveSellGas
        ? computePublicExitReserveWei({ baseFeeWei, sellGasLimit, sellPriorityFeeWei: sellPriorityReserveWei, l1FeeWei: l1ExitFeeWei })
        : 0n;

    // affordabilityBound: the max priorityFee such that
    //   snipeValue + buyGasLimit×(baseFee + priorityFee) + reservedSellGas <= walletBalance
    // => priorityFee <= (walletBalance - snipeValue - reservedSellGas - buyGasLimit×baseFee) / buyGasLimit
    const headroom = walletBalanceWei - snipeValueWei - reservedSellGas - buyGasLimit * baseFeeWei;

    if (headroom <= 0n || buyGasLimit <= 0n) {
        // Even at zero priority fee the wallet cannot cover the buy + sell reserve.
        return { priorityFeeWei: 0n, affordable: false, affordabilityBoundWei: 0n };
    }

    const affordabilityBoundWei = headroom / buyGasLimit;
    const priorityFeeWei = ceilingClamped < affordabilityBoundWei ? ceilingClamped : affordabilityBoundWei;

    return { priorityFeeWei, affordable: true, affordabilityBoundWei };
}

/**
 * The longest {@link reconcileInclusion} can run with a confirm window of `windowMs` (plan 24-18, the dashboard
 * sell budget in src/utils/exitBudget.ts). The window itself; then, because the deadline is checked only between
 * polls, the last poll started inside the window (its receipt read and its nonce read), the final receipt read
 * after the window and the one extra nonce read when the window's last nonce read failed: four sequential reads,
 * each bounded by RPC_TIMEOUT_MS (src/utils/provider.ts). The poll sleep never crosses the deadline.
 */
export function reconcileInclusionBoundMs(windowMs: number): number {
    return Math.max(0, windowMs) + 4 * rpcTimeoutMs();
}

/**
 * Pure reconciliation probe — receipt-primary, nonce-corroborating
 * (D-RECONCILE-RECEIPT, RESEARCH §Q3/Q4/Q5). Probes the deterministic signed-tx
 * hash receipt first; on a null receipt it corroborates with the on-chain nonce
 * ('latest' — NEVER 'pending') and polls a bounded window.
 *
 *   receipt.status===1                         → 'included' (return real hash)
 *   receipt.status===0                         → 'reverted' (genuine failure)
 *   receipt null, latest === submittedNonce    → not-yet-mined; keep polling,
 *                                                 then 'not-landed' at deadline
 *   receipt null, latest  >  submittedNonce     → nonce consumed but our hash has
 *                                                 no receipt → 'landed-not-ours'
 *   (AUD-TX-050) receipt null, latest > submittedNonce, a receipt for one of
 *   opts.lenderHashes                           → 'lost-race' (the takeover's lender
 *                                                 mined first; `hash` is its hash)
 *
 * Both receipt AND nonce are required signals; this is NOT `waitForTransaction`
 * keyed on receipt alone. Uses a manual bounded `while (Date.now() < deadline)`
 * poll with its own pollMs sleep.
 */
export async function reconcileInclusion(
    signedTxHash: string,
    submittedNonce: number,
    wallet: Wallet,
    provider: JsonRpcProvider,
    windowMs: number,
    pollMs: number,
    opts: { stopWhen?: () => boolean; lenderHashes?: readonly string[] } = {},
): Promise<ReconcileOutcome> {
    const deadline = Date.now() + windowMs;
    const lenderHashes = opts.lenderHashes ?? [];

    // AUD-TX-008 (OD-54, D-04): every provider call is bounded by RPC_TIMEOUT_MS (src/utils/provider.ts),
    // so a read inside the window can fail with a TIMEOUT (or any RPC error). A failed read gives no
    // information for that poll: it is logged and the window goes on, so one hung or failed call can
    // neither stretch the window nor end the attempt with its outcome unknown. The reads after the
    // window (the final receipt, and a nonce read when the last one in the window failed) are not
    // caught: an outcome is never decided on reads that all failed.
    const readOrNull = async <T>(read: string, call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
        try {
            return { ok: true, value: await call() };
        } catch (err) {
            log.warn(
                { op: 'mev.reconcile.rpc-error', read, signedTxHash, submittedNonce, err },
                'reconcileInclusion: a chain read failed inside the confirm window — no information this poll, polling on',
            );
            return { ok: false };
        }
    };

    // Probe at least once even if windowMs is ~0 (do/while).
    let sawAdvancedNonce = false;
    let lastNonceReadFailed = false;
    do {
        const receiptRead = await readOrNull('getTransactionReceipt', () => provider.getTransactionReceipt(signedTxHash));
        const receipt = receiptRead.ok ? receiptRead.value : null;
        if (receipt) {
            if (receipt.status === 1) {
                return { outcome: 'included', hash: signedTxHash, receipt };
            }
            if (receipt.status === 0) {
                return { outcome: 'reverted', receipt };
            }
            // status null (pre-Byzantium / unknown) — treat as not-yet-determined; keep polling.
        }

        // Receipt not yet visible — corroborate with the on-chain nonce.
        const nonceRead = await readOrNull('getTransactionCount', () => provider.getTransactionCount(wallet.address, 'latest'));
        lastNonceReadFailed = !nonceRead.ok;
        if (nonceRead.ok) {
            const latest = nonceRead.value;
            if (latest > submittedNonce) {
                // Nonce consumed but our hash has no receipt yet. Keep polling within the
                // window for the receipt to propagate; if it never appears, the nonce was
                // consumed by some OTHER tx (manual/competing) → 'landed-not-ours'.
                sawAdvancedNonce = true;
                // AUD-TX-050 (CR-14, D-57): a takeover attempt's lender (the settling transaction it races) that
                // mined is what consumed the nonce: a lost race, never landed-not-ours (one nonce, one transaction).
                for (const h of lenderHashes) {
                    const lenderRead = await readOrNull('getTransactionReceipt', () => provider.getTransactionReceipt(h));
                    if (lenderRead.ok && lenderRead.value) return { outcome: 'lost-race', hash: h, receipt: lenderRead.value };
                }
            } else if (latest < submittedNonce) {
                // Should be impossible under the re-fetch scheme. Surface the anomaly
                // (project memory: don't dismiss anomalies) but treat as not-landed.
                log.warn(
                    { op: 'mev.reconcile.nonce-anomaly', latest, submittedNonce, signedTxHash },
                    'reconcileInclusion: on-chain nonce is BELOW the submitted nonce (unexpected)',
                );
            }
        }

        if (Date.now() >= deadline) break;
        // AUD-TX-003 (D-02): the caller may end the window early (a buy whose attempt an anti-rug exit
        // now waits behind); never while the nonce has advanced (the receipt may still be propagating).
        if (!sawAdvancedNonce && opts.stopWhen?.()) break;
        await sleep(pollMs);
    } while (Date.now() < deadline);

    // Final receipt check after the loop (covers the propagation-lag tail where the
    // nonce advanced mid-window and the receipt lands on the very last poll).
    const finalReceipt = await provider.getTransactionReceipt(signedTxHash);
    if (finalReceipt) {
        if (finalReceipt.status === 1) return { outcome: 'included', hash: signedTxHash, receipt: finalReceipt };
        if (finalReceipt.status === 0) return { outcome: 'reverted', receipt: finalReceipt };
    }

    // The window's last nonce read failed: read it once more (not caught), so 'not-landed' is never
    // reported for a nonce another transaction consumed.
    if (!sawAdvancedNonce && lastNonceReadFailed) {
        const latest = await provider.getTransactionCount(wallet.address, 'latest');
        if (latest > submittedNonce) sawAdvancedNonce = true;
    }

    // AUD-TX-050: the lender's receipts once more after the window (not caught, as the reads above).
    if (sawAdvancedNonce) {
        for (const h of lenderHashes) {
            const lenderReceipt = await provider.getTransactionReceipt(h);
            if (lenderReceipt) return { outcome: 'lost-race', hash: h, receipt: lenderReceipt };
        }
    }

    return { outcome: sawAdvancedNonce ? 'landed-not-ours' : 'not-landed' };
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

/**
 * Shared nonce-safe-retry + inclusion-reconciliation loop for all MEV strategies
 * (D-NONCE-SAFE-RETRY + D-RECONCILE-RECEIPT + D-CONFIRM-WINDOW + D-FEE-ESCALATION).
 * Replaces the base+attempt loop entirely.
 *
 * Per attempt:
 *   1. Re-fetch getTransactionCount('latest') as THIS attempt's nonce. If it has
 *      advanced past the PREVIOUS attempt's submitted nonce → STOP and reconcile
 *      the previous signedTxHash (do NOT submit again — the double-spend guard).
 *   2. Compute the desired priorityFee = max(step × (attempt+1), the live
 *      market priority rate `feeInputs.chainPriorityWei`) and CLAMP it to
 *      min(ceiling, affordabilityBound) which always reserves sellGasLimit × fee.
 *      The clamped value is the FINAL submitted fee (CR-01 — strategies use it
 *      directly, no second max() vs the unclamped chain rate). If attempt-0
 *      cannot afford the reserve → alert + throw before submitting.
 *   3. Build the AttemptContext and call the per-strategy `submit`. If
 *      result.nativeConfirmed → return the signed hash (strategy keeps its own
 *      included-path op log).
 *   4. Else reconcile over the confirm-window:
 *        included      → op:'mev.reconcile.included' + return the real hash
 *        reverted      → alert + op:'mev.reconcile.mined-but-reverted' + throw
 *        landed-not-ours → alert + op:'mev.reconcile.landed-not-ours' + throw
 *        not-landed    → escalate (next attempt, refetched/same nonce) unless the
 *                        ceiling is already hit → alert + op:'mev.escalation.ceiling-hit' + throw
 *
 * @param submit   per-strategy: simulate (staticCall/eth_callBundle), then submit
 *                 at AttemptContext.nonce + priorityFee, returning the signed-tx
 *                 hash + nativeConfirmed. MUST NOT itself retry.
 * @param feeInputs supplies the affordability inputs that are constant across
 *                 attempts (wallet balance, baseFee, snipe value, buy gas limit)
 *                 PLUS `chainPriorityWei` — the live market priority rate
 *                 (already multiplier-scaled by the strategy). The helper folds
 *                 it into the desired fee BEFORE the affordability/ceiling clamp
 *                 so the bid stays competitive without escaping the clamp
 *                 (CR-01 fix — the clamp is the final authority on the submitted
 *                 fee; the strategies must NOT re-introduce the unclamped chain
 *                 rate via a second max()).
 * @returns the REAL on-chain tx hash once reconciled-included.
 * @throws  on mined-but-reverted, ceiling-hit-not-included, landed-not-ours, or
 *          attempt-0-unaffordable — each with a structured op + alert.
 */
export async function submitWithReconciliation(
    submit: (a: AttemptContext) => Promise<SubmitResult>,
    wallet: Wallet,
    provider: JsonRpcProvider,
    cfg: ReconcileConfig,
    feeInputs: {
        walletBalanceWei: bigint;
        baseFeeWei: bigint;
        snipeValueWei: bigint;
        buyGasLimit: bigint;
        /** Live market priority rate (already multiplier-scaled by the strategy);
         *  folded into the desired fee BEFORE the clamp (CR-01). 0n if unknown. */
        chainPriorityWei: bigint;
        /** AUD-TX-021 (D-17): the eventual sell's L1 data fee (exitL1FeeWei: Base; 0n elsewhere). */
        l1ExitFeeWei: bigint;
    },
    logSink: ReconcileLogger = log,
    alert: (msg: string) => Promise<void> = async () => {},
    broadcast?: BroadcastHandle,
): Promise<string> {
    // The nonce the PREVIOUS attempt submitted (so we can detect advancement).
    let prevSubmittedNonce: number | null = null;
    let prevSignedTxHash: string | null = null;
    /** AUD-TX-018: the fee fields of the last attempt the strategy signed, and its nonce (kept across a step-aside). */
    let lastSignedBid: { nonce: number; bid: FeeBid } | null = null;
    let prevLastTargetBlock: number | null = null;
    // Plan 24-27 slice 6 (AUD-EXIT-047): the end of an escalation that missed (the tip ceiling or the affordability bound
    // reached, or the attempt budget run out). It is recorded on the handle (BroadcastHandle.missed) and alerted here,
    // unless the caller alerts it itself (missAlertByCaller: the exit's private sell, whose public fallback follows and
    // whose alert is sent once per failure streak).
    const missedEnd = async (cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string): Promise<void> => {
        if (broadcast) broadcast.missed = { cause, attempts };
        if (broadcast?.missAlertByCaller === true) return;
        await alert(msg);
    };
    // AUD-TX-012 (OD-54, D-04): every inclusion this helper reports is provisional; when the caller's
    // handle carries the chain's finality config (src/utils/txManager.ts), it is re-checked at depth
    // in the background and the caller's onFinality gets the outcome. Reporting is not delayed.
    const watchInclusion = (hash: string, submittedNonce: number, receipt: TransactionReceipt | null | undefined, lastTargetBlock: number | null): void => {
        if (!broadcast?.finality) return;
        startInclusionRecheck({
            hash,
            submittedNonce,
            receipt,
            lastTargetBlock,
            wallet,
            provider,
            finality: broadcast.finality,
            onFinality: broadcast.onFinality,
            logSink,
        });
    };

    // AUD-TX-003 (OD-17, D-02): a buy escalation yields the wallet to an anti-rug exit queued in the
    // lock's priority lane (yieldRequested), but only once its current attempt can no longer land:
    // it waits with the strategy's own bound (Flashbots: head past the attempt's last target block),
    // re-decides the attempt from chain truth (receipt and nonce), and then gives up with
    // NONCE_LOCK_PREEMPTED, releasing the lock with no further attempt signed. An attempt that landed
    // is reported as landed, never dropped. The lock scope reads the live queue on every call.
    const buyScope = broadcast?.leg === 'buy' ? currentNonceLockScope(cfg.chain, wallet.address) : null;
    // AUD-TX-010 (D-17): the leg also names the knob that bounds the bid in the operator texts.
    const feeLeg = broadcast?.leg ?? 'buy';
    let prevWaitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null = null;
    /** AUD-TX-050: the previous attempt's lender hashes (a takeover left unsettled), else null. */
    let prevLenderHashes: readonly string[] | null = null;
    /** AUD-TX-050: a lost takeover race re-signs on the next nonce once, outside the attempt budget. */
    let lostRaceResigned = false;
    /** null: no yield (none requested, or the attempt could still land); else the attempt's outcome, or a throw. */
    const preemptIfCannotLand = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null | undefined,
        attempt: number,
    ): Promise<ReconcileOutcome | null> => {
        if (buyScope === null || !waitUntilCannotLand || !buyScope.yieldRequested()) return null;
        const end = await waitUntilCannotLand();
        if (end !== 'passed') {
            logSink.warn(
                { op: 'mev.escalation.yield-deferred', attempt, signedTxHash: hash, submittedNonce },
                'An anti-rug exit waits for the wallet, but this buy attempt could still land (its last target block did not pass within the bound) — not yielding yet',
            );
            return null;
        }
        const last = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
        if (last.outcome !== 'not-landed') return last;
        const msg =
            `MEV buy escalation preempted after attempt ${attempt}: an anti-rug exit waits for the wallet, and this attempt ` +
            `can no longer land (head past its last target block, no receipt, nonce not advanced); no further attempt is signed.`;
        logSink.warn({ op: 'mev.escalation.preempted', attempt, signedTxHash: hash, submittedNonce }, msg);
        throw new NonceLockError('NONCE_LOCK_PREEMPTED', msg, {
            chain: cfg.chain,
            wallet: wallet.address.toLowerCase(),
            heldBy: 'buy escalation',
            requestedBy: 'priority lane (anti-rug exit)',
        });
    };

    // AUD-EXIT-014 (OD-45, D-03): a private SELL escalation acts at an attempt boundary, once its
    // current attempt can no longer land (Flashbots: head past its last target block, then no receipt
    // and nonce not advanced, decided through reconcileInclusion), in one of two ways. Upgraded by an
    // anti-rug exit of the same token (broadcast.upgradeRequested), it ends with
    // EscalationUpgradedError so the exit continues with anti-rug settings under the same lock hold. A
    // routine one with a priority waiter queued behind it steps aside (the waiter runs), then resumes
    // with its remaining budget and a re-read nonce (D-03). A public-route attempt has no "can no longer
    // land" wait, so it never acts mid-flight (Pitfall 12: it settles first). A landed attempt is
    // reported as landed.
    //
    // The nonce after a step-aside (D-03 "then the routine sell continues with a re-read nonce"): the
    // previous attempt was decided not landed BEFORE the hand-over (head past its last target block,
    // no receipt, nonce not advanced), so it can never land, and the priority op is expected to
    // consume that nonce. On resuming, the previous hash is reconciled once more without resubmitting
    // (a receipt found now, against every expectation, is reported for what it is: landed or reverted);
    // with no receipt the advanced nonce is the priority op's, and the escalation goes on at the
    // re-read nonce. Taking that advanced nonce as a lost race (the plain nonce-advanced branch) would
    // end the sell with a false "landed-not-ours" alarm and skip its public fallback every time.
    // After its LAST attempt (no further attempt follows) a routine sell does not step aside: its
    // escalation ends at once, and the decided attempt is cleared from the caller's handle, so the
    // no-double-sell guard does not read the nonce the priority op is about to consume as a sale of ours
    // (that would skip the public fallback). Since plan 24-27 (AUD-EXIT-034) that guard runs inside the
    // private sell's lock hold (src/exitEngine.ts submitPrivateSell's afterMiss), so the lock is released
    // once the guard decided. Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625; replaces D-466): the
    // guard does not run a second confirm window. It waits only until the head is past the last
    // attempt's Flashbots lastTargetBlock (a bounded wait), reconciles that attempt once with window 0
    // and releases the lock, so a queued priority op waits at most that residual wait. Basis: under the
    // lock the public fallback signs at the same nonce, so a late private landing and the fallback
    // cannot both mine.
    // The AUD-EXIT-014 attempt-boundary rules apply to the private sell escalation (escalatePrivateSell
    // sets sellEscalation), not to every send on a sell leg (plan 24-12: the leg is the fee leg).
    const sellScope = broadcast?.sellEscalation === true ? currentNonceLockScope(cfg.chain, wallet.address) : null;
    const upgradeRequested = broadcast?.sellEscalation === true ? (broadcast.upgradeRequested ?? null) : null;
    const sellWantsBoundary = (): boolean =>
        (upgradeRequested?.() ?? false) || (sellScope !== null && sellScope.lane === 'routine' && sellScope.yieldRequested());
    /**
     * null: nothing to do (or the attempt could still land); 'stepped-aside'; 'decided-not-landed'
     * (no further attempt follows, see above); else the attempt's outcome, or a throw.
     */
    const sellBoundary = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null | undefined,
        attempt: number,
        more: boolean,
    ): Promise<ReconcileOutcome | 'stepped-aside' | 'decided-not-landed' | null> => {
        if (broadcast?.sellEscalation !== true || !waitUntilCannotLand || !sellWantsBoundary()) return null;
        const end = await waitUntilCannotLand();
        if (end !== 'passed') {
            logSink.warn(
                { op: 'mev.escalation.boundary-deferred', attempt, signedTxHash: hash, submittedNonce },
                'This sell attempt could still land (its last target block did not pass within the bound) — not upgrading or stepping aside yet',
            );
            return null;
        }
        const last = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
        if (last.outcome !== 'not-landed') return last;
        if (upgradeRequested?.()) {
            const msg = `MEV sell escalation upgraded after attempt ${attempt}: an anti-rug exit of the same token took it over, and this attempt can no longer land; the exit continues with anti-rug settings.`;
            logSink.warn({ op: 'mev.escalation.upgraded', attempt, signedTxHash: hash, submittedNonce }, msg);
            throw new EscalationUpgradedError(msg);
        }
        if (sellScope === null || sellScope.lane !== 'routine' || !sellScope.yieldRequested()) return null;
        if (!more) {
            logSink.info(
                { op: 'mev.escalation.decided-not-landed', attempt, signedTxHash: hash, submittedNonce },
                'A priority (anti-rug) op waits for the wallet and this last sell attempt can no longer land — ending the escalation now instead of stepping aside',
            );
            if (broadcast && broadcast.signedTxHash === hash) {
                broadcast.signedTxHash = undefined;
                broadcast.submittedNonce = undefined;
                broadcast.lenderHashes = undefined;
                // Plan 24-31 (AUD-EXIT-050, D-625): the decided attempt's target block goes with it.
                broadcast.lastTargetBlock = undefined;
                broadcast.lastTargetPlannedAt = undefined;
            }
            return 'decided-not-landed';
        }
        logSink.info(
            { op: 'mev.escalation.step-aside', attempt, signedTxHash: hash, submittedNonce },
            'A priority (anti-rug) op waits for the wallet and this sell attempt can no longer land — stepping aside, then resuming with a re-read nonce',
        );
        await sellScope.stepAside();
        return 'stepped-aside';
    };
    /** The wallet's 'latest' nonce read past ethers' request cache (see the exported freshNonce). */
    const walletFreshNonce = (): Promise<number> => freshNonce(provider, wallet.address);
    /**
     * After a step-aside: re-read the nonce (uncached) and, when it advanced past the previous
     * attempt's, reconcile that attempt's hash once more without resubmitting. Returns its outcome
     * when a receipt is found (landed or reverted), else the re-read nonce the next attempt signs at.
     */
    const resumeAfterStepAside = async (hash: string, submittedNonce: number, attempt: number): Promise<{ decided: ReconcileOutcome } | { nonce: number }> => {
        const latest = await walletFreshNonce();
        if (latest > submittedNonce) {
            const again = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
            if (again.outcome === 'included' || again.outcome === 'reverted') return { decided: again };
        }
        logSink.info(
            { op: 'mev.escalation.resumed', attempt, signedTxHash: hash, submittedNonce, nonce: latest },
            'Resumed after stepping aside: the previous attempt has no receipt — continuing at the re-read nonce',
        );
        return { nonce: latest };
    };
    /** Set after a step-aside: the nonce the next attempt signs at (read uncached), used once. */
    let resumeNonce: number | null = null;

    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
        // (1) Re-fetch 'latest' as THIS attempt's nonce (D-NONCE-SAFE-RETRY).
        // Plan 24-12 Task 12 (D-57, D-04; the 24-05 step-aside rule widened to every attempt): read past ethers'
        // 250 ms identical-request cache. The settle helper returns at a transaction's first receipt, so the next
        // signing op can start within 250 ms of a nonce read taken just before that transaction mined (a
        // takeover consumed the lent nonce, or our own previous send landed); a cached read would give back the
        // consumed nonce and the attempt would be signed on it (a bundle that can never land, read as
        // landed-not-ours, so an anti-rug exit would fail safe without selling).
        let nonce = resumeNonce ?? (await walletFreshNonce());
        resumeNonce = null;

        // If the nonce advanced past what we last submitted, something landed →
        // STOP and reconcile the previous signed hash. NEVER submit a new tx here
        // (that is the double-spend the base+attempt scheme caused).
        if (prevSubmittedNonce !== null && prevSignedTxHash !== null && nonce > prevSubmittedNonce) {
            logSink.info(
                { op: 'mev.reconcile.nonce-advanced', nonce, prevSubmittedNonce, attempt },
                'Nonce advanced past the last submitted nonce — reconciling without resubmit',
            );
            const outcome = await reconcileInclusion(
                prevSignedTxHash,
                prevSubmittedNonce,
                wallet,
                provider,
                cfg.confirmWindowMs,
                cfg.pollMs,
                prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {},
            );
            if (outcome.outcome === 'lost-race') {
                // AUD-TX-050 (CR-14, D-57): the previous attempt was a takeover and its lender mined first. This
                // attempt signs on the re-read nonce (the strategy settles the grant lost-race and bids normally).
                logSink.warn(
                    {
                        op: 'mev.reconcile.lost-race',
                        attempt,
                        submittedNonce: prevSubmittedNonce,
                        signedTxHash: prevSignedTxHash,
                        minedPriorHash: outcome.hash,
                        nonce,
                    },
                    'The takeover lost the race: the settling transaction mined first; signing this attempt on the next nonce',
                );
                prevSubmittedNonce = null;
                prevSignedTxHash = null;
                prevLastTargetBlock = null;
                prevWaitUntilCannotLand = null;
                prevLenderHashes = null;
            } else {
                const landed = await resolveOutcome(outcome, prevSignedTxHash, logSink, alert, { attempt, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, outcome.receipt, prevLastTargetBlock);
                return landed;
            }
        }

        // AUD-TX-003 (D-02): before signing a further buy attempt, yield to a queued anti-rug exit once
        // the previous attempt can no longer land (a late landing found here is reported as landed).
        if (prevSubmittedNonce !== null && prevSignedTxHash !== null) {
            const decided = await preemptIfCannotLand(prevSignedTxHash, prevSubmittedNonce, prevWaitUntilCannotLand, attempt - 1);
            if (decided !== null) {
                const landed = await resolveOutcome(decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, decided.receipt, prevLastTargetBlock);
                return landed;
            }
            const atBoundary = await sellBoundary(prevSignedTxHash, prevSubmittedNonce, prevWaitUntilCannotLand, attempt - 1, true);
            if (atBoundary === 'stepped-aside') {
                // The previous attempt was decided not landed before the lock was handed over; reconcile it
                // once more, then (no receipt) this attempt signs at the re-read nonce.
                const again = await resumeAfterStepAside(prevSignedTxHash, prevSubmittedNonce, attempt - 1);
                if ('decided' in again) {
                    const landed = await resolveOutcome(again.decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                    watchInclusion(landed, prevSubmittedNonce, again.decided.receipt, prevLastTargetBlock);
                    return landed;
                }
                prevSubmittedNonce = null;
                prevSignedTxHash = null;
                nonce = again.nonce;
            } else if (atBoundary !== null && atBoundary !== 'decided-not-landed') {
                const landed = await resolveOutcome(atBoundary, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, atBoundary.receipt, prevLastTargetBlock);
                return landed;
            }
        }

        // (2) Escalate the priority fee for this attempt, then clamp by affordability.
        // AUD-TX-016 (OD-55, D-17): the chain's own schedule. Attempt 0 bids the chain's floor and each
        // retry adds the chain's step:
        //   escalated = floor + step × attempt   (ETH 1 / 1 gwei: step × (attempt + 1), unchanged).
        const escalatedPriorityFeeWei = cfg.priorityFeeFloorWei + cfg.priorityFeeStepWei * BigInt(attempt);

        // CR-01 fix: fold the live market priority rate (already multiplier-scaled by
        // the strategy) INTO the desired fee BEFORE the clamp, so the bid stays
        // competitive with the going rate without escaping the affordability/ceiling
        // clamp. The clamp below is then the FINAL authority on the submitted fee —
        // the strategies use aff.priorityFeeWei DIRECTLY (NO second max() against the
        // unclamped chain rate, which was the CR-01 bypass that defeated the ceiling
        // and the sell-gas reserve on the buy path).
        const desiredPriorityFeeWei = feeInputs.chainPriorityWei > escalatedPriorityFeeWei ? feeInputs.chainPriorityWei : escalatedPriorityFeeWei;

        const aff = computeAffordablePriorityFee({
            desiredPriorityFeeWei,
            ceilingWei: cfg.maxPriorityFeeCeilingWei,
            walletBalanceWei: feeInputs.walletBalanceWei,
            snipeValueWei: feeInputs.snipeValueWei,
            baseFeeWei: feeInputs.baseFeeWei,
            buyGasLimit: feeInputs.buyGasLimit,
            sellGasLimit: cfg.sellGasLimit,
            reserveSellGas: cfg.reserveSellGas,
            sellPriorityReserveWei: cfg.sellPriorityReserveWei,
            l1ExitFeeWei: feeInputs.l1ExitFeeWei,
        });

        if (!aff.affordable) {
            // Even the cheapest viable buy would strand the sell reserve (Pitfall 7).
            const msg = `MEV submit unaffordable: wallet balance cannot cover the buy and reserve sell gas (attempt ${attempt}). Top up the wallet or lower the snipe amount before retrying.`;
            logSink.error(
                {
                    op: 'mev.escalation.unaffordable',
                    attempt,
                    walletBalanceWei: feeInputs.walletBalanceWei.toString(),
                    snipeValueWei: feeInputs.snipeValueWei.toString(),
                    buyGasLimit: feeInputs.buyGasLimit.toString(),
                    sellGasLimit: cfg.sellGasLimit.toString(),
                    // AUD-TX-021 (D-17): what the exit reserve counted besides the buffered base fee.
                    sellPriorityReserveWei: cfg.sellPriorityReserveWei.toString(),
                    l1ExitFeeWei: feeInputs.l1ExitFeeWei.toString(),
                },
                'Affordability bound rejects submit — reserving sell gas would be impossible',
            );
            await alert(msg);
            throw new Error(msg);
        }

        // Detect whether we can bid no higher: the clamped fee we are about to submit
        // is already at the absolute ceiling OR at the affordability bound (CR-01: the
        // clamp is the final authority, so the fail-clean trigger must read the
        // CLAMPED submitted fee, not the raw pre-clamp escalation). Once the clamp is
        // binding, a further escalation step cannot raise the submitted fee, so a
        // not-landed outcome means we fail cleanly rather than spin pointless retries.
        const ceilingHit = aff.priorityFeeWei >= cfg.maxPriorityFeeCeilingWei || aff.priorityFeeWei >= aff.affordabilityBoundWei;

        // (3) Submit this attempt via the per-strategy closure.
        // AUD-TX-018 (OD-55, D-17): a retry at the nonce the last attempt signed at is a replacement; the
        // strategy prices it through replacementBid (at least 12.5% over that bid, capped by the leg's tip
        // ceiling or the affordability bound below it, and the total ceiling), or signs nothing.
        const tipCapBoundByWallet = aff.affordabilityBoundWei < cfg.maxPriorityFeeCeilingWei;
        const a: AttemptContext = {
            attempt,
            nonce,
            priorityFeeWei: aff.priorityFeeWei,
            previousBid: lastSignedBid !== null && lastSignedBid.nonce === nonce ? lastSignedBid.bid : undefined,
            tipCapWei: tipCapBoundByWallet ? aff.affordabilityBoundWei : cfg.maxPriorityFeeCeilingWei,
            tipCapKnob: tipCapBoundByWallet
                ? 'the affordability bound (wallet balance)'
                : feeLeg === 'buy'
                  ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI'
                  : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI',
        };
        let result: SubmitResult;
        try {
            result = await submit(a);
        } catch (err) {
            if (!(err instanceof ReplacementBelowBumpError)) throw err;
            const msg =
                `MEV retry NOT SENT on attempt ${attempt}: ${err.message}. The previous transaction at nonce ${err.nonce} stays pending and may still land; ` +
                `nothing else was signed. Raise ${err.blockedBy.knob} only if a higher bid is worth paying, or wait for it to settle.`;
            logSink.error(
                {
                    op: 'mev.replacement.below-bump',
                    attempt,
                    nonce: err.nonce,
                    leg: feeLeg,
                    field: err.blockedBy.field,
                    neededWei: err.blockedBy.neededWei.toString(),
                    capWei: err.blockedBy.capWei.toString(),
                    knob: err.blockedBy.knob,
                    previousHash: prevSignedTxHash,
                },
                msg,
            );
            // The operator alert goes through the send's own alert channel (the strategies pass no helper
            // alert; the caller's finality alert is the one that reaches the operator), as the fee-read and
            // ceiling refusals do.
            const sendAlert = broadcast?.finality?.alert ?? alert;
            try {
                await sendAlert(msg);
            } catch (alertErr) {
                logSink.error({ op: 'mev.replacement.below-bump', attempt, err: alertErr }, 'Below-bump alert could not be sent');
            }
            throw new Error(msg);
        }
        if (result.bid) lastSignedBid = { nonce: result.submittedNonce, bid: result.bid };
        prevSubmittedNonce = result.submittedNonce;
        prevSignedTxHash = result.signedTxHash;
        prevLastTargetBlock = result.lastTargetBlock ?? null;
        prevWaitUntilCannotLand = result.waitUntilCannotLand ?? null;
        prevLenderHashes = result.lenderHashes !== undefined && result.lenderHashes.length > 0 ? result.lenderHashes : null;
        // CR-02 (21.2-12): record the ACTUALLY-BROADCAST handle of this attempt into
        // the caller's side-channel so the no-double-sell guard reconciles the REAL
        // broadcast tx — even if a later attempt throws (ceiling-hit / not-landed),
        // the last broadcast attempt's hash + nonce remain available to the caller.
        if (broadcast) {
            broadcast.signedTxHash = result.signedTxHash;
            broadcast.submittedNonce = result.submittedNonce;
            // AUD-TX-051 (CR-14, D-57): this attempt's lender hashes (a takeover left unsettled), else none.
            broadcast.lenderHashes = prevLenderHashes ?? undefined;
        }

        if (result.revertedHash !== undefined) {
            // AUD-TX-011 (D-04): the strategy's classified wait error proved the attempt mined and
            // reverted (status 0). A genuine failure: never a same-nonce resubmit.
            const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt}; not resubmitting the same nonce.`;
            logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash, minedTxHash: result.revertedHash }, msg);
            await alert(msg);
            throw new Error(msg);
        }

        if (result.nativeConfirmed) {
            // The strategy's own native confirm succeeded; it preserves its own
            // included-path op log (e.g. flashbots.bundle.included).
            // AUD-TX-020 (OD-54, D-04): a native confirmation is not proof of success (the Flashbots
            // library decides BundleIncluded from the target block's transaction list alone), so the
            // receipt of the signed hash is read first: status 0 is a revert (never a same-nonce
            // resubmit); status 1 returns the hash; no receipt yet (or a failed read) is decided from
            // chain truth by the reconcile below, as any unconfirmed attempt is.
            let nativeReceipt: TransactionReceipt | null = null;
            try {
                nativeReceipt = await provider.getTransactionReceipt(result.signedTxHash);
            } catch (err) {
                logSink.warn(
                    { op: 'mev.native-confirm.receipt-error', attempt, signedTxHash: result.signedTxHash, err },
                    'Native confirm reported included, but its receipt read failed — deciding from chain state',
                );
            }
            if (nativeReceipt && nativeReceipt.status === 0) {
                const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt} (native confirm said included); not resubmitting the same nonce.`;
                logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash, nativeConfirmed: true }, msg);
                await alert(msg);
                throw new Error(msg);
            }
            if (nativeReceipt && nativeReceipt.status === 1) {
                watchInclusion(result.signedTxHash, result.submittedNonce, nativeReceipt, prevLastTargetBlock);
                return result.signedTxHash;
            }
            logSink.warn(
                { op: 'mev.native-confirm.no-receipt', attempt, signedTxHash: result.signedTxHash },
                'Native confirm reported included, but no receipt is visible yet — reconciling against chain state',
            );
        }

        // (4) Native confirm did NOT report success → reconcile against chain state. AUD-TX-003 (D-02):
        // for a buy that can yield, the confirm window ends early once an anti-rug exit waits; the
        // attempt is then decided only once it can no longer land (preemptIfCannotLand), and if the
        // exit left the queue meanwhile the full window runs after all.
        const yieldStop = { hit: false };
        let outcome = await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs, {
            // AUD-TX-050 (CR-14, D-57): a takeover left unsettled is reconciled against its lender's receipts too.
            ...(prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {}),
            ...((buyScope !== null || broadcast?.sellEscalation === true) && result.waitUntilCannotLand
                ? {
                      stopWhen: () => {
                          yieldStop.hit = buyScope !== null ? buyScope.yieldRequested() : sellWantsBoundary();
                          return yieldStop.hit;
                      },
                  }
                : {}),
        });
        let steppedAside = false;
        if (yieldStop.hit && outcome.outcome === 'not-landed') {
            if (buyScope !== null) {
                const decided = await preemptIfCannotLand(result.signedTxHash, result.submittedNonce, result.waitUntilCannotLand, attempt);
                outcome = decided ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs));
            } else {
                const atBoundary = await sellBoundary(
                    result.signedTxHash,
                    result.submittedNonce,
                    result.waitUntilCannotLand,
                    attempt,
                    !ceilingHit && attempt < cfg.maxRetries,
                );
                if (atBoundary === 'stepped-aside') {
                    const again = await resumeAfterStepAside(result.signedTxHash, result.submittedNonce, attempt);
                    if ('decided' in again) {
                        outcome = again.decided;
                    } else {
                        steppedAside = true;
                        resumeNonce = again.nonce;
                        outcome = { outcome: 'not-landed' };
                    }
                } else if (atBoundary === 'decided-not-landed') {
                    outcome = { outcome: 'not-landed' };
                } else {
                    outcome =
                        atBoundary ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs));
                }
            }
        }
        if (steppedAside) {
            // Decided not landed before the hand-over and re-checked after it (see the boundary above): the
            // next attempt signs at a re-read nonce, never treating the waiter's consumed nonce as ours.
            prevSubmittedNonce = null;
            prevSignedTxHash = null;
        }

        if (outcome.outcome === 'lost-race') {
            // AUD-TX-050 (CR-14, D-57): the takeover's lender mined first, after the strategy's own race window:
            // a lost race, never landed-not-ours. The sell is re-signed on the next nonce at once, one attempt
            // outside the attempt budget (the strategy settles the grant lost-race and bids normally there).
            logSink.warn(
                {
                    op: 'mev.reconcile.lost-race',
                    attempt,
                    submittedNonce: result.submittedNonce,
                    signedTxHash: result.signedTxHash,
                    minedPriorHash: outcome.hash,
                },
                'The takeover lost the race: the settling transaction mined first; re-signing on the next nonce',
            );
            if (lostRaceResigned) {
                const msg = `MEV takeover at nonce ${result.submittedNonce} reported a second lost race on attempt ${attempt}; a takeover grant is settled once, failing loudly.`;
                logSink.error({ op: 'mev.reconcile.lost-race-repeated', attempt, submittedNonce: result.submittedNonce }, msg);
                await alert(msg);
                throw new Error(msg);
            }
            lostRaceResigned = true;
            prevSubmittedNonce = null;
            prevSignedTxHash = null;
            prevLastTargetBlock = null;
            prevWaitUntilCannotLand = null;
            prevLenderHashes = null;
            attempt--;
            continue;
        }

        if (outcome.outcome === 'included') {
            logSink.info(
                { op: 'mev.reconcile.included', minedTxHash: outcome.hash, attempt },
                'Reconciled late inclusion — native confirm lied "not included" but the tx landed',
            );
            watchInclusion(outcome.hash as string, result.submittedNonce, outcome.receipt, prevLastTargetBlock);
            return outcome.hash as string;
        }
        if (outcome.outcome === 'reverted') {
            const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt}; not resubmitting the same nonce.`;
            logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash }, msg);
            await alert(msg);
            throw new Error(msg);
        }
        if (outcome.outcome === 'landed-not-ours') {
            const msg = `MEV nonce ${result.submittedNonce} was consumed by a different tx (no receipt for our hash) on attempt ${attempt}; failing loudly to avoid a double-action.`;
            logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt, submittedNonce: result.submittedNonce }, msg);
            await alert(msg);
            throw new Error(msg);
        }

        // outcome === 'not-landed' → genuinely not included this attempt.
        if (ceilingHit) {
            // AUD-TX-010 (OD-55, D-17): the text names the knob that bound the bid: the leg's tip ceiling,
            // or, when the wallet's balance stopped the bid below it, the affordability bound.
            const ceilingKnob = feeLeg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI';
            const boundByWallet = aff.priorityFeeWei < cfg.maxPriorityFeeCeilingWei;
            const msg = boundByWallet
                ? `MEV bundle not included after ${attempt + 1} attempt(s); the bid is at what the wallet can afford (a ${aff.priorityFeeWei.toString()} wei priority fee, the affordability bound, below the ${cfg.maxPriorityFeeCeilingWei.toString()} wei ${ceilingKnob} ceiling). Top up the wallet or resubmit manually.`
                : `MEV bundle not included after ${attempt + 1} attempt(s); priority-fee ceiling (${cfg.maxPriorityFeeCeilingWei.toString()} wei) reached. Raise ${ceilingKnob} (within affordability) or resubmit manually.`;
            logSink.error(
                {
                    op: 'mev.escalation.ceiling-hit',
                    attempt,
                    ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
                    leg: feeLeg,
                    boundBy: boundByWallet ? 'affordability' : ceilingKnob,
                },
                msg,
            );
            await missedEnd(boundByWallet ? 'affordability' : 'ceiling', attempt + 1, msg);
            throw new Error(msg);
        }
        if (attempt >= cfg.maxRetries) {
            // AUD-TX-029 (D-52): the attempt budget ran out while the bid was still below the ceiling, so
            // the knobs that bind are the attempt budget and the per-retry tip step, not the ceiling.
            const msg = budgetExhaustedMessage(attempt + 1, aff.priorityFeeWei, cfg.maxPriorityFeeCeilingWei, cfg.priorityFeeStepKey);
            logSink.error(
                {
                    op: 'mev.escalation.budget-exhausted',
                    attempt,
                    attemptsUsed: attempt + 1,
                    highestPriorityFeeWei: aff.priorityFeeWei.toString(),
                    ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
                },
                msg,
            );
            await missedEnd('budget', attempt + 1, msg);
            throw new Error(msg);
        }

        logSink.warn(
            { op: 'mev.reconcile.not-landed', attempt, nextPriorityFeeStepWei: cfg.priorityFeeStepWei.toString() },
            'Bundle genuinely not landed this attempt — escalating priority fee and retrying',
        );
        // Loop continues: next attempt re-fetches the nonce (same/advanced) and escalates.
    }

    // Loop exhausted without an included/error outcome (defensive — the ceiling/
    // maxRetries guard above normally throws first; a negative budget makes no attempt at all).
    // AUD-TX-029: this is the attempt budget, never the ceiling.
    const msg = `MEV submit exhausted ${Math.max(0, cfg.maxRetries + 1)} attempts without inclusion: attempt budget exhausted. Raise the attempt budget (MEV_SELL_FALLBACK_ATTEMPTS for routine sells) or resubmit manually.`;
    if (cfg.maxRetries < 0) {
        // A budget of 0 (MEV_SELL_FALLBACK_ATTEMPTS=0: straight to the public fallback) signs nothing here.
        // Nothing failed to land, so the operator is not alerted: with the helper's alerts reaching the
        // operator (AUD-TX-046), every exit poll would otherwise send "exhausted 0 attempts ... raise the
        // budget" for a budget the operator set. The caller still gets the throw and takes its fallback.
        logSink.info(
            { op: 'mev.escalation.no-private-attempts', maxRetries: cfg.maxRetries },
            'The private attempt budget is 0: no private attempt was signed; the caller takes its public fallback',
        );
        throw new Error(msg);
    }
    logSink.error(
        {
            op: 'mev.escalation.budget-exhausted',
            maxRetries: cfg.maxRetries,
            attemptsUsed: Math.max(0, cfg.maxRetries + 1),
            ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
        },
        msg,
    );
    await missedEnd('budget', Math.max(0, cfg.maxRetries + 1), msg);
    throw new Error(msg);
}

/** AUD-TX-029 (D-52): the operator text of an escalation that ran out of attempts below the ceiling. */
function budgetExhaustedMessage(attemptsUsed: number, highestFeeWei: bigint, ceilingWei: bigint, stepKey: string): string {
    return (
        `MEV bundle not included after ${attemptsUsed} attempt(s): attempt budget exhausted at a ${highestFeeWei.toString()} wei priority fee, ` +
        `below the ${ceilingWei.toString()} wei ceiling. Raise the attempt budget (MEV_SELL_FALLBACK_ATTEMPTS for routine sells) ` +
        `or the per-retry tip step (${stepKey}), or resubmit manually.`
    );
}

/**
 * Resolve a reconciliation outcome reached via the nonce-advanced short-circuit
 * (step 1) into a returned hash or a thrown genuine failure. Shares the exact
 * op:/alert vocabulary with the main loop.
 */
async function resolveOutcome(
    outcome: ReconcileOutcome,
    signedTxHash: string,
    logSink: ReconcileLogger,
    alert: (msg: string) => Promise<void>,
    meta: { attempt: number; ceilingHit: boolean },
): Promise<string> {
    if (outcome.outcome === 'included') {
        logSink.info(
            { op: 'mev.reconcile.included', minedTxHash: outcome.hash, attempt: meta.attempt },
            'Reconciled inclusion after nonce advanced — the prior attempt landed',
        );
        return outcome.hash as string;
    }
    if (outcome.outcome === 'reverted') {
        const msg = `MEV tx mined but REVERTED (status 0) (nonce-advanced reconcile, attempt ${meta.attempt}).`;
        logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt: meta.attempt, signedTxHash }, msg);
        await alert(msg);
        throw new Error(msg);
    }
    if (outcome.outcome === 'landed-not-ours') {
        const msg = `MEV nonce advanced but our hash has no receipt (landed-not-ours, attempt ${meta.attempt}); failing loudly.`;
        logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt: meta.attempt, signedTxHash }, msg);
        await alert(msg);
        throw new Error(msg);
    }
    // not-landed despite an advanced nonce: the nonce moved but neither our receipt
    // nor a competing consumer is visible. Treat as landed-not-ours (loud failure)
    // rather than silently resubmitting (which would risk a double-action).
    const msg = `MEV nonce advanced but reconciliation found no receipt within the window (attempt ${meta.attempt}); failing loudly to avoid a double-action.`;
    logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt: meta.attempt, signedTxHash }, msg);
    await alert(msg);
    throw new Error(msg);
}

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBoolDefaultTrue(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return raw.trim().toLowerCase() !== 'false';
}

/** Convert a gwei number (possibly fractional) to a wei bigint via parseUnits. */
function gweiToWei(gwei: number): bigint {
    // parseUnits needs a string; cap fractional precision to 9 (gwei has 9 decimals
    // to wei) so e.g. 1.5 gwei → 1_500_000_000 wei without float drift.
    return parseUnits(gwei.toFixed(9), 'gwei');
}
