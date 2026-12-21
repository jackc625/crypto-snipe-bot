import { ethers } from 'ethers';
// Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE): the buy-time
// entry affordability gate reuses the SAME no-float bigint fee scaling the MEV
// strategies use (applyGasMultiplier), so the buy-time worst-case-public-exit gas
// math and the runtime sell reserve agree on the spelling. We deliberately apply
// the entry-gate-specific EXIT_GATE_SELL_GAS_BUFFER (default 2.0) rather than the
// runtime SELL_GAS_BASEFEE_BUFFER (1.5): a buy-time gate should be STRICTLY MORE
// conservative than the live clamp (D-QUALITY-FIRST — refuse a marginal entry
// rather than risk an unexitable one). applyGasMultiplier guarantees no float
// drift and is the banned-v5-pattern-safe scaling helper.
import { applyGasMultiplier } from '../submission/mev/types.ts';
import { FeeMarketUnavailableError, latestFeeMarket } from '../submission/mev/gasMath.ts';
import { ENV_NUMBER_SPECS, readEnvNumber } from '../config/envNumber.ts';
import { type PreflightChain, errorText, type PreflightResult } from './checkResult.ts';

// Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE) constants.
//
// EXIT_GATE_SELL_GAS_BUFFER default — the base-fee multiplier applied when pricing
// the worst-case GUARANTEED PUBLIC exit gas at buy time. Matches config.ts:192 +
// .env.example:250 (default 2.0). The gate prices a NORMAL-priced public sell
// (baseFee × this buffer), NOT a high private priority fee — that is the whole
// point of Finding A: the always-available exit must always be affordable.
// Plan 24-09 Task 1 (AUD-DB-001, D-20): one default per key, the parser's (src/utils/envNumber.ts).
const EXIT_GATE_SELL_GAS_BUFFER_DEFAULT = ENV_NUMBER_SPECS.EXIT_GATE_SELL_GAS_BUFFER.default as number;

// 21.3-02 / STOP-THE-LINE-05-C / D-BUY-AFFORDABILITY-EXTEND: the base-fee
// multiplier on a DELIBERATE buy's worst-case PUBLIC-FALLBACK buy gas reserve.
// A deliberate buy may broadcast a normal-priced public buy if the private
// submission misses; the entry gate (deliberate mode only) reserves that gas so
// the deliberate path never strands its own fallback. Registered required:false
// in config.ts / .env.example (21.3-00); default mirrors the sell-gate buffer (2.0).
const DELIBERATE_BUY_GAS_BUFFER_DEFAULT = ENV_NUMBER_SPECS.DELIBERATE_BUY_GAS_BUFFER.default as number;

// One-time ERC-20 approval gas the public exit may need (the private MEV strategy
// already holds its approval, but the guaranteed PUBLIC fallback the gate prices
// against may have to approve first). A standard ERC-20 approve is ~46k gas; we
// reserve a generous 60k (D-QUALITY-FIRST — over-reserve a touch rather than
// strand the exit's approval). Reserved at the same normal public-sell price.
const EXIT_GATE_APPROVAL_GAS_LIMIT = 60_000n;

const EXIT_GATE_DOC = 'docs/operations/going-live.md';

// ---------------------------------------------------------------------------
// Buy-time entry affordability gate — Finding A / D-EXIT-AFFORDABILITY-GATE
// (Phase 21.2 / Plan 21.2-08, STOP-THE-LINE-04-A)
// ---------------------------------------------------------------------------

/** Inputs for the worst-case GUARANTEED-public-exit gas (the entry-gate term). */
export interface WorstCasePublicExitGasInputs {
    /** The real base fee in wei (latestFeeMarket: the latest block baseFeePerGas, or the legacy gas price; AUD-TX-007). */
    baseFeeWei: bigint;
    /** Gas limit reserved for the eventual sell (ctx.chain.gas.maxGasLimit). */
    sellGasLimit: bigint;
    /** One-time ERC-20 approval gas the PUBLIC exit may need. Defaults to the
     *  entry-gate's generous 60k reserve. */
    approvalGasLimit?: bigint;
    /** Base-fee multiplier (EXIT_GATE_SELL_GAS_BUFFER). Defaults to 2.0. */
    sellGasBuffer?: number;
}

/**
 * The worst-case GUARANTEED-public-exit gas the buy-time entry gate must reserve
 * (Finding A / D-EXIT-AFFORDABILITY-GATE).
 *
 *   worstCasePublicSellGas = (sellGasLimit + approvalGasLimit) × (baseFee × buffer)
 *
 * The exit's GUARANTEED inclusion path is the PUBLIC-mempool sell — a NORMAL-PRICED
 * tx (base fee × a modest buffer, NO high private priority fee). That is the whole
 * point of Finding A: the always-available exit must always be affordable, so the
 * gate prices THAT, not the optimistic private priority-fee path. Pricing the
 * private CEILING (e.g. 25 gwei) would both over-reserve AND mis-target what the
 * guaranteed exit actually costs.
 *
 * All scaling uses the shared fractional-bigint `applyGasMultiplier` helper (no
 * float drift, banned-v5-pattern-safe) — the SAME spelling the MEV strategies and
 * the runtime sell reserve (computePublicExitReserveWei) use, so the buy-time gate
 * and the runtime clamp agree on the math. The gate's buffer (EXIT_GATE_SELL_GAS_-
 * BUFFER, default 2.0) is deliberately ≥ the runtime SELL_GAS_BASEFEE_BUFFER (1.5):
 * a buy-time gate should be STRICTLY MORE conservative than the live clamp.
 */
export function computeWorstCasePublicExitGas(inputs: WorstCasePublicExitGasInputs): bigint {
    const { baseFeeWei, sellGasLimit, approvalGasLimit = EXIT_GATE_APPROVAL_GAS_LIMIT, sellGasBuffer = EXIT_GATE_SELL_GAS_BUFFER_DEFAULT } = inputs;
    // Normal-priced public exit: base fee × buffer (NO private priority-fee term).
    const bufferedBaseFee = (applyGasMultiplier(baseFeeWei, sellGasBuffer) ?? baseFeeWei) as bigint;
    // A public sell may need a one-time approval; reserve its gas at the same price.
    return (sellGasLimit + approvalGasLimit) * bufferedBaseFee;
}

/** EXIT_GATE_SELL_GAS_BUFFER through the one strict parser (plan 24-09 Task 1, AUD-DB-001, D-19,
 *  D-20): unset or empty means the default 2; a malformed or non-positive value throws
 *  EnvNumberError (the boot already refused it, src/bot.ts assertEnvNumbers), never a silent
 *  fallback to the default. */
function parseExitGateBuffer(): number {
    return readEnvNumber('EXIT_GATE_SELL_GAS_BUFFER');
}

/** DELIBERATE_BUY_GAS_BUFFER through the one strict parser (plan 24-09 Task 1): the base-fee
 *  multiplier on the DELIBERATE buy's worst-case public-fallback gas reserve (default 2). */
function parseDeliberateBuyBuffer(): number {
    return readEnvNumber('DELIBERATE_BUY_GAS_BUFFER');
}

/**
 * The entry gate's fee inputs (AUD-TX-007, OD-55, D-17), read for the chain's CONFIGURED fee market
 * through the one shared helper the strategies use (latestFeeMarket):
 *   - eip1559: `baseFeeWei` is the REAL latest block base fee (never maxFeePerGas - maxPriorityFeePerGas,
 *     which is exactly 2 x base); the worst-case BUY gas is priced at the most the buy can be
 *     submitted at, 2 x base + the market priority fee (the strategies' maxFeePerGas cap), so the gate
 *     never UNDER-reserves the buy;
 *   - legacy (BSC): the gas price is both the base price and the most the buy pays.
 * A failed read throws FeeMarketUnavailableError (logged by the helper); the gate refuses (fail closed).
 */
async function readEntryFees(chain: PreflightChain): Promise<{ baseFeeWei: bigint; maxBuyFeeWei: bigint }> {
    const market = await latestFeeMarket({ chain, httpProvider: chain.httpProvider });
    if (market.kind === 'legacy') return { baseFeeWei: market.gasPriceWei, maxBuyFeeWei: market.gasPriceWei };
    const feeData = await chain.httpProvider.getFeeData();
    return { baseFeeWei: market.baseFeeWei, maxBuyFeeWei: 2n * market.baseFeeWei + (feeData.maxPriorityFeePerGas ?? 0n) };
}

/**
 * The hard buy-time entry affordability gate (Finding A / D-EXIT-AFFORDABILITY-GATE,
 * STOP-THE-LINE-04-A): NEVER enter a position the wallet cannot guarantee an exit
 * from. Refuses the snipe unless:
 *
 *   balance >= snipeValue + worstCaseBuyGas + worstCasePublicSellGas + cushion
 *
 * where
 *   worstCaseBuyGas        = maxGasLimit × maxFeePerGas         (the most the buy can pay)
 *   worstCasePublicSellGas = (maxGasLimit + approvalGas) × (baseFee × EXIT_GATE_SELL_GAS_BUFFER)
 *                            — a NORMAL-priced GUARANTEED public sell (Finding A)
 *   cushion                = parseEther(gasBuffer)              (the per-chain fixed cushion)
 *
 * Posture mirrors `checkWalletBalance` (same parseEther + per-chain gasBuffer
 * idiom) and FAILS CLOSED on any RPC error in the balance/fee fetch (a thin or
 * unknown balance refuses the snipe — never enter what you cannot prove you can
 * exit). All math is bigint (no float; T-21.2-GATE-FLOAT). The result is a pure
 * PreflightResult; the snipe path (bot.ts) logs D-ALERTS + skips on passed:false.
 *
 * Exported so bot.ts can call it at BOTH the V2 and V3 buy submit sites without
 * duplicating the formula (the thin-wallet trap is identical on both paths).
 *
 * 21.3-02 / STOP-THE-LINE-05-C / D-BUY-AFFORDABILITY-EXTEND — MODE-AWARE:
 *   - mode='snipe' (DEFAULT): a genuine snipe has NO public fallback, so it
 *     reserves ZERO public-buy gas it will never use. The floor is BYTE-FOR-BYTE
 *     the 21.2 floor (snipeValue + worstCaseBuyGas + worstCasePublicSellGas +
 *     cushion). Defaulting to 'snipe' keeps every existing call site unchanged
 *     until plan 03 threads the deliberate mode through.
 *   - mode='deliberate': a deliberate buy's worst case INCLUDES a public broadcast
 *     (the private-first submission may miss → public fallback). The gate adds a
 *     worstCasePublicBuyGas term so the deliberate path never strands its own
 *     fallback. That term REUSES computeWorstCasePublicExitGas with
 *     approvalGasLimit:0n (a buy spends ETH — no ERC-20 approve) and the
 *     DELIBERATE_BUY_GAS_BUFFER multiplier (default 2.0). The deliberate floor is
 *     therefore strictly GREATER than the snipe floor for the same balance/fee.
 *
 * The fail-closed-on-RPC-error posture is preserved for BOTH modes.
 */
export async function checkEntryExitAffordability(
    chain: PreflightChain,
    mode: 'snipe' | 'deliberate' = 'snipe',
    // 21.3-06 / CR-01: the ACTUAL buy value to price the floor against. A deliberate
    // buy's spend (scripts/deliberate-buy.ts → an arbitrary parseEther(amountArg))
    // can be MUCH larger than chain.snipeAmount; pricing the floor on snipeAmount
    // (the pre-CR-01 bug) lets a too-large deliberate buy PASS and then strand its
    // own exit. Defaults to parseEther(chain.snipeAmount) so the snipe call sites
    // (which pass nothing) are BYTE-FOR-BYTE unchanged.
    buyValueWei?: bigint,
): Promise<PreflightResult> {
    const sellGasBuffer = parseExitGateBuffer();
    const sellGasLimit = chain.gas.maxGasLimit;
    try {
        // Fail-closed posture: both reads inside the try so a throw on EITHER
        // refuses the snipe (T-21.2-GATE-RPCFAIL). Parallel for one round-trip.
        const [balance, fees] = await Promise.all([chain.httpProvider.getBalance(chain.wallet.address), readEntryFees(chain)]);
        const { baseFeeWei, maxBuyFeeWei } = fees;

        // 21.3-06 / CR-01: price the floor against the REAL buy value. buyValueWei is
        // the operator's actual deliberate spend (threaded from executeDeliberateBuy);
        // when omitted (every snipe call site) it defaults to parseEther(chain.snipeAmount)
        // so the snipe floor is byte-for-byte the pre-21.3-06 value.
        const snipeValue = buyValueWei ?? ethers.parseEther(chain.snipeAmount);
        // Worst-case BUY gas: the most the buy can pay (maxFeePerGas / gasPrice).
        const worstCaseBuyGas = sellGasLimit * maxBuyFeeWei;
        // Worst-case GUARANTEED PUBLIC sell gas (Finding A — normal-priced, + approval).
        const worstCasePublicSellGas = computeWorstCasePublicExitGas({
            baseFeeWei,
            sellGasLimit,
            approvalGasLimit: EXIT_GATE_APPROVAL_GAS_LIMIT,
            sellGasBuffer,
        });
        // 21.3-02 / D-BUY-AFFORDABILITY-EXTEND — MODE-AWARE public-BUY-gas reserve:
        //   - deliberate: reserve the deliberate buy's OWN worst-case public-fallback
        //     gas, REUSING the single-source-of-truth helper with approvalGasLimit:0n
        //     (a buy spends ETH — no ERC-20 approve) + DELIBERATE_BUY_GAS_BUFFER.
        //   - snipe: ZERO — a genuine snipe has no public fallback to reserve for.
        const worstCasePublicBuyGas =
            mode === 'deliberate'
                ? computeWorstCasePublicExitGas({
                      baseFeeWei,
                      sellGasLimit, // the buy gas limit == chain.gas.maxGasLimit (same limit)
                      approvalGasLimit: 0n, // a buy needs no approve — spends ETH directly
                      sellGasBuffer: parseDeliberateBuyBuffer(),
                  })
                : 0n;
        // Per-chain fixed cushion (same parseEther(gasBuffer) idiom as checkWalletBalance).
        const cushion = ethers.parseEther(chain.gasBuffer);

        const floor = snipeValue + worstCaseBuyGas + worstCasePublicSellGas + worstCasePublicBuyGas + cushion;
        const passed = balance >= floor;

        return {
            chain: chain.name,
            check: 'entry-exit-affordability',
            passed,
            reason: passed
                ? undefined
                : `entry-exit-affordability (${mode}): wallet cannot guarantee an exit — balance ${ethers.formatEther(balance)} < floor ${ethers.formatEther(floor)} ${chain.nativeCurrency} (snipe ${ethers.formatEther(snipeValue)} + worstCaseBuyGas ${ethers.formatEther(worstCaseBuyGas)} + worstCasePublicSellGas ${ethers.formatEther(worstCasePublicSellGas)} + worstCasePublicBuyGas ${ethers.formatEther(worstCasePublicBuyGas)} + cushion ${ethers.formatEther(cushion)}); refusing buy — top up the wallet or lower the snipe amount, see ${EXIT_GATE_DOC}`,
            details: {
                mode,
                balance: ethers.formatEther(balance),
                floor: ethers.formatEther(floor),
                snipeValue: ethers.formatEther(snipeValue),
                worstCaseBuyGas: ethers.formatEther(worstCaseBuyGas),
                worstCasePublicSellGas: ethers.formatEther(worstCasePublicSellGas),
                worstCasePublicBuyGas: ethers.formatEther(worstCasePublicBuyGas),
                cushion: ethers.formatEther(cushion),
                baseFeeWei: baseFeeWei.toString(),
                maxBuyFeeWei: maxBuyFeeWei.toString(),
                sellGasLimit: sellGasLimit.toString(),
                approvalGasLimit: EXIT_GATE_APPROVAL_GAS_LIMIT.toString(),
                sellGasBuffer,
                chainNativeCurrency: chain.nativeCurrency,
            },
        };
    } catch (err) {
        // AUD-TX-007 (D-17): the chain's fee market could not be read (logged by latestFeeMarket as
        // mev.fee.basefee-unavailable / mev.fee.gasprice-unavailable): nothing can be priced, refuse.
        if (err instanceof FeeMarketUnavailableError) {
            return {
                chain: chain.name,
                check: 'entry-exit-affordability',
                passed: false,
                reason: `entry-exit-affordability (${mode}): ${errorText(err)} Refusing buy (fail-closed) — see ${EXIT_GATE_DOC}`,
                details: { mode, op: err.op, feeMarket: chain.gas.type, sellGasLimit: sellGasLimit.toString() },
            };
        }
        // FAIL CLOSED (T-21.2-GATE-RPCFAIL): any RPC error refuses the snipe
        // rather than risk an unexitable entry. Mirrors checkWalletBalance:181-193.
        return {
            chain: chain.name,
            check: 'entry-exit-affordability',
            passed: false,
            reason: `entry-exit-affordability (${mode}) check threw: ${errorText(err)} — refusing buy (fail-closed; never enter what you cannot prove you can exit) — see ${EXIT_GATE_DOC}`,
            details: {
                mode,
                err: errorText(err),
                snipeAmount: chain.snipeAmount,
                sellGasLimit: sellGasLimit.toString(),
                gasBuffer: chain.gasBuffer,
            },
        };
    }
}
