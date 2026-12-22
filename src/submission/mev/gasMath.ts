import { type JsonRpcProvider, Interface, Transaction, formatUnits } from 'ethers';
import { applyGasMultiplier, type StrategyChainConfig, type FeeLeg } from './types.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import { log, type ReconcileLogger, buildReconcileConfig } from './reconcileConfig.ts';
import { settingsEnv } from '../../config/envNumber.ts';
import { decodeResult } from '../../infra/contractRead.ts';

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
    const tipCeilingWei = buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, 1, leg, ctx.chain).maxPriorityFeeCeilingWei;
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

/** The oracle's ABI text (`as const`, so decodeResult types the answer) and its Interface for the encode. */
const L1_FEE_ORACLE_ABI_TEXT = ['function getL1Fee(bytes _data) view returns (uint256)'] as const;
const L1_FEE_ORACLE_ABI = new Interface(L1_FEE_ORACLE_ABI_TEXT);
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
        // Plan 28-07 (QUAL-03, AC-8): the answer typed from the ABI text, role shared (an oracle read).
        return decodeResult(
            { chain: ctx.chain, log: sink, alert: opts.alert },
            { address: oracle, abi: L1_FEE_ORACLE_ABI_TEXT, fn: 'getL1Fee', data: raw, role: 'shared' },
        );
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
