import { type TransactionReceipt, parseUnits } from 'ethers';
import { mayBeMissing } from '../../infra/guardReads.ts';
import type { BroadcastHandle as SharedBroadcastHandle, StrategyChainConfig } from './types.ts';
import { logger } from '../../infra/logger.ts';
import { ENV_NUMBER_SPECS, readEnvNumber, readEnvText, settingsEnv } from '../../config/envNumber.ts';
import { delay } from '../../infra/timers.ts';

export const log = logger.child({ module: 'mev-reconciliation' });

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
 * @param env       env-like map (defaults to the live process environment, settingsEnv()).
 * @param sellGasLimit the per-chain sell gas limit (ctx.chain.gas.maxGasLimit).
 * @param maxRetries  retry budget (defaults to 3, matching the strategy default).
 * @param leg         the send's leg (default 'buy').
 * @param chain       the chain the send is on (AUD-TX-016, OD-55, D-17): its tip schedule
 *                    (chain.gas.priorityFeeFloorWei / priorityFeeStepWei, from the registry). Required:
 *                    a missing schedule throws (fail closed, never another chain's numbers).
 */
export function buildReconcileConfig(
    env: Record<string, string | undefined> = settingsEnv(),
    sellGasLimit: bigint,
    maxRetries = 3,
    leg: 'buy' | 'sell' | 'antirug-sell' = 'buy',
    chain: Pick<StrategyChainConfig, 'name' | 'gas'>,
): ReconcileConfig {
    // AUD-TX-016 (OD-55, D-17): the tip schedule is the chain's own; with none there is no safe default.
    const reconcileChain = mayBeMissing(chain);
    const gas = mayBeMissing(reconcileChain?.gas);
    const stepWei = gas?.priorityFeeStepWei;
    const floorWei = gas?.priorityFeeFloorWei;
    if (typeof stepWei !== 'bigint' || typeof floorWei !== 'bigint' || stepWei <= 0n || floorWei <= 0n) {
        throw new Error(
            `buildReconcileConfig: no tip schedule for chain ${reconcileChain?.name ?? '(none)'}: <PREFIX>_PRIORITY_FEE_STEP_GWEI and <PREFIX>_PRIORITY_FEE_FLOOR_GWEI must reach chain.gas (src/chainRegistry.ts)`,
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
    const reserveSellGas = isSellLeg ? false : parseBoolDefaultTrue(readEnvText('MEV_RESERVE_SELL_GAS', env));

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
// Internal helpers
// -----------------------------------------------------------------------------

export function sleep(ms: number): Promise<void> {
    return delay('mev.inclusion-wait', ms);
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
