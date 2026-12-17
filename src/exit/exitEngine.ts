// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { ethers, Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import { CONFIG } from '../config/legacy.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import { logger } from '../infra/logger.ts';
import type { ChainContext, DexConfig, DexConfigV2, DexConfigV3 } from '../chain/index.ts';
import { ROUTER_ABI, ERC20_ABI, V3_SWAP_ROUTER_ABI, V3_QUOTER_V2_ABI } from '../infra/abis.ts';
import { ExitAbort, exitLadderBudgetMs, isExitAbort, type ExitBudget } from './exitBudget.ts';
import {
    tryAcquireSellLock,
    releaseSellLock,
    registerExitMonitor,
    rebindExitMonitor,
    clearAllTimersForToken,
    hasExitMonitorTimer,
    tryEnqueuePosition,
    releasePositionQueue,
    requestAntiRugUpgrade,
    markAntiRugAttempt,
    sellLockHolder,
    antiRugUpgradeRequested,
    whenAntiRugUpgradeRequested,
    type SellLockHandoff,
    type SellLockRelease,
} from '../infra/concurrency/exitManager.ts';
import {
    withNonceLock,
    createNonceLockTicket,
    type NonceLockErrorCode,
    type NonceLockOptions,
    type NonceLockTicket,
} from '../infra/concurrency/nonceAuthority.ts';
import { MAX_SCAN_BLOCKS, currentTakeover, settleTakeover, settleUnderLock, type SentTransaction, type TakeoverPayload } from '../submission/txSettle.ts';
import type { NonceTakeoverGrant } from '../infra/concurrency/nonceAuthority.ts';
import {
    insertTrade,
    runInTransaction,
    updateTradeStatus,
    upsertExitState,
    rebaselineExitState,
    getExitState,
    deleteExitState,
    markExitFailedHeld,
    resetExitFailures,
    updateTradeStatusById,
    updateTradeBlockById,
    getTradeById,
    getLpBaseline,
    deleteTradeById,
    insertExitAttempt,
    appendExitAttemptHash,
    resolveExitAttempt,
    markExitAttemptReorgedOut,
    getExitAttempt,
    selectUnresolvedExitAttempts,
    hasUnresolvedExitAttempt,
    selectOtherExitAttemptsOnChain,
    recordLandedExitSell,
    parseExitAttemptHashes,
    deleteClosedTradeExitStates,
} from '../infra/db/index.ts';
import type { ExitAttemptHash, ExitAttemptKind, ExitAttemptRow, ExitAttemptState, UnresolvedExitAttempt } from '../infra/db/index.ts';
import type { BroadcastHandle, FinalityHandler, FinalityOutcome, InclusionInfo, TakeoverInput } from '../submission/mev/types.ts';
import { TakeoverLostRaceError } from '../submission/mev/types.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { escapeTelegramMarkdown } from '../infra/telegramMarkdown.ts';
import { sendTxWithRetry, escalatePrivateSell, type PrivateSellResult } from '../submission/txManager.ts';
import {
    reconcileInclusion,
    buildReconcileConfig,
    startInclusionRecheck,
    publicFeeOverrides,
    type ReconcileOutcome,
} from '../submission/mev/reconciliation.ts';
import { bundleTargetBlocks, waitPastTargetBlock } from '../submission/mev/flashbots.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { scanForWalletNonce } from '../submission/walletNonceScan.ts';
import { approvePrivatelyLocked, directApprovalEstimate } from '../submission/privateApproval.ts';
// Phase 19 / Plan 19-05 — terminate the anti-rug position subscription on
// every full-close path per CONTEXT.md D-TERMINATION. Imported under the
// shorter `unsubscribeAntiRug` alias to read cleanly at the call site
// (caller does not care about internal registry mechanics).
// Plan 25-17 (CLEAN-03, R4): both come from the anti-rug registry state leaf, never the detector (the
// detector imports this module through exitTrigger and dryRunOutcomes: import cycle 1). The reorg
// restore's re-registration goes through armAntiRugPosition, the detector's registerAntiRugPosition as
// the detector bound it at load; unbound, it rejects (ANTIRUG_ARM_UNBOUND) into the restore's catch.
import { unregisterAntiRugPosition as unsubscribeAntiRug, armAntiRugPosition } from '../anti-rug/registry.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { asTradeId, positionKey, positionLabel, positionLogFields, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import { positionDexUnresolved, storedPositionDex } from '../chain/positionDex.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';

// Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the position reference every exit link
// carries (its trades row, or its buy intent while that row cannot be written).
export { asTradeId, positionKey, type PositionRef } from '../chain/positionRef.ts';

const log = logger.child({ module: 'exitEngine' });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PartialTier {
    multiple: number; // e.g., 2.0 for "2x"
    percent: number; // e.g., 50 for "50%"
}

export interface ExitConfig {
    trailingStopPct: number;
    trailingMinPct: number;
    trailingMaxPct: number;
    stopLossPct: number;
    partialSellTiers: PartialTier[];
    pollIntervalMs: number;
    urgencyWindowMs: number;
    volatilityBaselineCV: number;
    volatilityMaxSamples: number;
    volatilityMinSamples: number;
}

export interface ExitStateData {
    /** The trades row id (a trade reference); 0 while the position is monitored under its buy intent. */
    tradeId: number;
    /**
     * Phase 24 plan 24-10 Task 4 (AUD-BUY-002, D-12): the position's identity. Absent means the trade
     * reference `tradeId` (every state built before this field, and every row read back). An intent
     * reference keeps its state in memory only: exit_state references trades(id).
     */
    ref?: PositionRef;
    /**
     * Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): the baseline price, null while the monitor is armed
     * UNBASELINED (its first price quote failed); the first good quote sets it and highWaterMark. While
     * either is null, stop-loss and trailing are not evaluated.
     */
    entryPrice: number | null;
    highWaterMark: number | null;
    trailingActivated: boolean;
    completedTierIndices: Set<number>;
    originalTokenAmount: bigint;
    urgencyStartTs: number;
    volatilityTracker: VolatilityTracker;
    /**
     * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28; review L379@0b6e6a0): the sell tax the buy's
     * honeypot round trip measured, in basis points, carried from arming. Absent when the position has
     * none (a position resumed from exit_state before 24-17 persists it as sell_tax_bps, or a buy with
     * no verdict): its V2 sell floor then assumes the chain's <PREFIX>_MAX_SELL_TAX_BPS.
     */
    sellTaxBps?: number;
    /**
     * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price probe, one-thousandth of the held raw
     * balance at arming (at least 1 raw unit), and the token's decimals, read once; both persisted
     * with the entry (exit_state.probe_amount_raw, token_decimals). Absent on a state resumed from a
     * row that does not carry them.
     */
    probeAmountRaw?: bigint;
    tokenDecimals?: number;
    /**
     * Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): completed partial-sell tiers are stored by target value
     * (exit_state.partial_tiers_completed_targets); completedTierIndices above stays the in-memory view
     * relative to the CURRENT targets (deserializeExitState maps stored targets onto them). Stored targets
     * that are not in the current targets are kept here and written back (a tier sold before a target was
     * removed stays sold if it is added again).
     */
    extraCompletedTargets?: string[];
    /** The legacy index list as stored (written back byte for byte; '[]' on every row written since). */
    legacyTierList?: string;
    /**
     * A row written before schema 14 with a non-empty index list (tiers_legacy 1): it cannot be matched to
     * targets, so its partial-tier sells are suspended until the position closes (one alert at resume);
     * stop-loss, trailing, urgency and anti-rug still run.
     */
    tiersLegacy?: boolean;
}

/** Plan 24-17 Task 9 (AUD-EXIT-025, D-36): a partial-sell target's stored key, its multiple as a decimal string. */
export function tierTargetKey(multiple: number): string {
    return String(multiple);
}

// DB row shape for exit_state table
export interface ExitStateRow {
    trade_id: number;
    entry_price: number | null; // NULL while unbaselined (schema 13, D-29)
    high_water_mark: number | null; // NULL while unbaselined (schema 13, D-29)
    trailing_activated: number; // 0 or 1
    partial_tiers_completed: string; // JSON array of completed tier indices
    original_token_amount: string; // BigInt as string
    urgency_start_ts: number;
    volatility_samples: string; // JSON array of price samples
    probe_amount_raw?: string | null; // schema 13 (D-30): the stored probe, raw token units
    token_decimals?: number | null; // schema 13 (D-30): the token's decimals
    sell_tax_bps?: number | null; // schema 13 (D-28, 24-16): the buy's measured sell tax
    partial_tiers_completed_targets?: string | null; // schema 14 (D-36): completed tiers by target value (JSON of decimal strings)
    tiers_legacy?: number; // schema 14 (D-36): 1 for a pre-upgrade non-empty index list (partial tiers suspended)
}

// ---------------------------------------------------------------------------
// Config Parsing
// ---------------------------------------------------------------------------

/**
 * Parse PARTIAL_SELL_TARGETS env var string like "2x:50,5x:25" into PartialTier[].
 * Returns empty array if empty/undefined. Throws on invalid format or total >= 100%.
 * Per D-06: Parsed at startup.
 */
export function parsePartialSellTargets(envVal: string | undefined): PartialTier[] {
    if (!envVal || envVal.trim() === '') return [];

    // Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): each entry must be exactly
    // <multiple>x:<percent> (the whole entry, so `2abc:50` or `2x:50pct` is refused instead of read as
    // 2 and 50), the multiple above 1 (a tier at 1x or below sells at the first tick) and the percent
    // a whole number from 1 to 99.
    const tiers = envVal.split(',').map((entry) => {
        const m = /^(\d+(?:\.\d+)?)x?:(\d+)$/.exec(entry.trim());
        const multiple = m ? Number(m[1]) : NaN;
        const percent = m ? Number(m[2]) : NaN;
        if (!m || !Number.isFinite(multiple) || multiple <= 1 || !Number.isInteger(percent) || percent < 1 || percent > 99) {
            throw new Error(`Invalid PARTIAL_SELL_TARGETS entry: "${entry}" (expected <multiple above 1>x:<whole percent from 1 to 99>, for example 2x:50)`);
        }
        return { multiple, percent };
    });

    // Validate: total percentage < 100 (Pitfall 7 from research)
    const totalPct = tiers.reduce((sum, t) => sum + t.percent, 0);
    if (totalPct >= 100) {
        throw new Error(`PARTIAL_SELL_TARGETS total percentage (${totalPct}%) must be < 100%`);
    }

    // Sort by multiple ascending for deterministic evaluation (D-08: gap sell)
    return tiers.sort((a, b) => a.multiple - b.multiple);
}

/**
 * Build ExitConfig from CONFIG values. Called once at module load.
 */
export function buildExitConfig(): ExitConfig {
    const tiers = parsePartialSellTargets(CONFIG.partialSellTargets);
    if (tiers.length > 0) {
        log.info({ tiers }, 'Partial sell targets configured');
    }

    return {
        trailingStopPct: CONFIG.trailingStopPct,
        trailingMinPct: CONFIG.trailingMinPct,
        trailingMaxPct: CONFIG.trailingMaxPct,
        stopLossPct: CONFIG.stopLossPercent,
        partialSellTiers: tiers,
        pollIntervalMs: CONFIG.exitPollIntervalMs,
        urgencyWindowMs: CONFIG.urgencyWindowMs,
        volatilityBaselineCV: CONFIG.volatilityBaselineCV,
        volatilityMaxSamples: CONFIG.volatilityMaxSamples,
        volatilityMinSamples: CONFIG.volatilityMinSamples,
    };
}

export const exitConfig = buildExitConfig();

// ---------------------------------------------------------------------------
// VolatilityTracker (D-12, D-13, D-14, D-15)
// ---------------------------------------------------------------------------

/**
 * Tracks price samples in a circular buffer and computes a volatility multiplier
 * based on coefficient of variation (CV = stddev / mean).
 * CV is dimensionless and normalizes across price ranges.
 * Per D-13: multiplier widens trailing stop percentage.
 * Per D-14: caller clamps result to min/max range.
 * Per D-15: recalculated every poll cycle.
 */
export class VolatilityTracker {
    private samples: number[] = [];
    private readonly maxSamples: number;
    private readonly minSamples: number;
    private readonly baselineCV: number;

    constructor(
        maxSamples: number = exitConfig.volatilityMaxSamples,
        minSamples: number = exitConfig.volatilityMinSamples,
        baselineCV: number = exitConfig.volatilityBaselineCV,
    ) {
        this.maxSamples = maxSamples;
        this.minSamples = minSamples;
        this.baselineCV = baselineCV;
    }

    addSample(price: number): void {
        this.samples.push(price);
        if (this.samples.length > this.maxSamples) {
            this.samples.shift();
        }
    }

    /** Returns multiplier >= 1.0. Higher volatility = wider stops. */
    getMultiplier(): number {
        if (this.samples.length < this.minSamples) return 1.0;

        const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
        if (mean === 0) return 1.0;

        const variance = this.samples.reduce((sum, s) => sum + (s - mean) ** 2, 0) / this.samples.length;
        const stddev = Math.sqrt(variance);
        const cv = stddev / mean;

        return Math.max(1.0, cv / this.baselineCV);
    }

    /** Serialize samples array for DB persistence. */
    toJSON(): string {
        return JSON.stringify(this.samples);
    }

    /** Restore from DB JSON string. */
    static fromJSON(
        json: string,
        maxSamples: number = exitConfig.volatilityMaxSamples,
        minSamples: number = exitConfig.volatilityMinSamples,
        baselineCV: number = exitConfig.volatilityBaselineCV,
    ): VolatilityTracker {
        const tracker = new VolatilityTracker(maxSamples, minSamples, baselineCV);
        try {
            const parsed = JSON.parse(json);
            if (Array.isArray(parsed)) {
                tracker.samples = parsed.slice(-maxSamples);
            }
        } catch {
            /* start fresh on corrupt data */
        }
        return tracker;
    }
}

// ---------------------------------------------------------------------------
// Pure Computation Helpers
// ---------------------------------------------------------------------------

/**
 * Compute urgency multiplier. D-17: 30-min window. D-19: Linear curve.
 * Returns 1.0 at t=0, decreasing linearly to 0.0 at urgencyWindowMs.
 * At 0.0 the caller triggers a hard market sell.
 */
export function computeUrgencyMultiplier(urgencyStartTs: number, nowMs: number, windowMs: number = exitConfig.urgencyWindowMs): number {
    const ageMs = nowMs - urgencyStartTs;
    if (ageMs <= 0) return 1.0;
    if (ageMs >= windowMs) return 0.0;
    return 1.0 - ageMs / windowMs;
}

/**
 * Compute effective trailing stop percentage combining volatility + urgency.
 * D-13: volatility widens. D-18: urgency tightens. D-14: clamped to min/max.
 */
export function computeEffectiveTrailingPct(
    basePct: number,
    volMultiplier: number,
    urgencyMultiplier: number,
    minPct: number = exitConfig.trailingMinPct,
    maxPct: number = exitConfig.trailingMaxPct,
): number {
    const volAdjusted = basePct * volMultiplier;
    const urgencyAdjusted = volAdjusted * urgencyMultiplier;
    return Math.max(minPct, Math.min(maxPct, urgencyAdjusted));
}

/**
 * Get unfilled tiers that the current price multiple has reached.
 * D-08: If price gaps past multiple tiers, all are returned for combined sell.
 */
export function getUnfilledTiers(tiers: PartialTier[], completedIndices: Set<number>, priceMultiple: number): { tier: PartialTier; index: number }[] {
    return tiers.map((tier, index) => ({ tier, index })).filter(({ tier, index }) => !completedIndices.has(index) && priceMultiple >= tier.multiple);
}

/**
 * Calculate partial sell token amount from original buy amount.
 * D-07: percentage of ORIGINAL buy amount, not current balance.
 * Uses BigInt math exclusively to avoid precision loss (Pitfall 1).
 */
export function calculatePartialSellAmount(originalAmount: bigint, tiers: { tier: PartialTier; index: number }[]): bigint {
    const totalPct = tiers.reduce((sum, { tier }) => sum + tier.percent, 0);
    return (originalAmount * BigInt(totalPct)) / 100n;
}

/** The position reference of an exit state (its `ref`, else its trade id). */
export function stateRef(state: ExitStateData): PositionRef {
    return state.ref ?? tradeRef(state.tradeId);
}

/**
 * Serialize ExitStateData to DB row format. An intent-identity state has no row to write (plan
 * 24-10: exit_state references trades(id)); serializing one is a bug, so it throws.
 */
export function serializeExitState(state: ExitStateData): {
    tradeId: number;
    entryPrice: number | null;
    highWaterMark: number | null;
    trailingActivated: number;
    partialTiersCompleted: string;
    originalTokenAmount: string;
    urgencyStartTs: number;
    volatilitySamples: string;
    probeAmountRaw: string | null;
    tokenDecimals: number | null;
    sellTaxBps: number | null;
    partialTiersCompletedTargets: string;
    tiersLegacy: number;
} {
    if (state.ref?.kind === 'intent') throw new Error(`serializeExitState: ${positionKey(state.ref)} has no trades row, so it has no exit_state row`);
    // Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): the completed tiers are written by target value; the
    // legacy index list is written back as it was stored ('[]' for every row written since schema 14).
    const targets = new Set<string>(state.extraCompletedTargets ?? []);
    for (const i of state.completedTierIndices) {
        const tier = exitConfig.partialSellTiers[i];
        if (tier) targets.add(tierTargetKey(tier.multiple));
    }
    return {
        tradeId: state.tradeId,
        entryPrice: state.entryPrice,
        highWaterMark: state.highWaterMark,
        trailingActivated: state.trailingActivated ? 1 : 0,
        partialTiersCompleted: state.legacyTierList ?? '[]',
        originalTokenAmount: state.originalTokenAmount.toString(),
        urgencyStartTs: state.urgencyStartTs,
        volatilitySamples: state.volatilityTracker.toJSON(),
        probeAmountRaw: state.probeAmountRaw === undefined ? null : state.probeAmountRaw.toString(),
        tokenDecimals: state.tokenDecimals === undefined ? null : state.tokenDecimals,
        sellTaxBps: state.sellTaxBps === undefined ? null : state.sellTaxBps,
        partialTiersCompletedTargets: JSON.stringify(Array.from(targets)),
        tiersLegacy: state.tiersLegacy === true ? 1 : 0,
    };
}

/**
 * Deserialize DB row to ExitStateData.
 */
export function deserializeExitState(row: ExitStateRow): ExitStateData {
    // Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): completed tiers are read by target value and mapped onto
    // the CURRENT targets (completedTierIndices); stored targets not in the current list are kept
    // (extraCompletedTargets). A legacy index list is never read as indices: a row flagged tiers_legacy (or
    // one with a non-empty list and no target list, as only a pre-schema-14 row can be) has its partial
    // tiers suspended (tiersLegacy) and its list kept byte for byte.
    const legacyTierList = row.partial_tiers_completed ?? '[]';
    const storedTargets: string[] = [];
    try {
        const parsed = row.partial_tiers_completed_targets ? JSON.parse(row.partial_tiers_completed_targets) : [];
        if (Array.isArray(parsed)) for (const t of parsed) storedTargets.push(String(t));
    } catch {
        /* no targets on corrupt data */
    }
    const tiersLegacy =
        row.tiers_legacy === 1 ||
        ((row.partial_tiers_completed_targets === null || row.partial_tiers_completed_targets === undefined) && legacyTierList.trim() !== '[]');
    const completedSet = new Set<number>();
    const matched = new Set<string>();
    if (!tiersLegacy) {
        exitConfig.partialSellTiers.forEach((tier, index) => {
            const key = tierTargetKey(tier.multiple);
            if (storedTargets.includes(key)) {
                completedSet.add(index);
                matched.add(key);
            }
        });
    }
    const extraCompletedTargets = storedTargets.filter((t) => !matched.has(t));

    return {
        tradeId: row.trade_id,
        entryPrice: row.entry_price,
        highWaterMark: row.high_water_mark,
        trailingActivated: row.trailing_activated === 1,
        completedTierIndices: completedSet,
        extraCompletedTargets,
        legacyTierList,
        tiersLegacy,
        originalTokenAmount: BigInt(row.original_token_amount),
        urgencyStartTs: row.urgency_start_ts,
        volatilityTracker: VolatilityTracker.fromJSON(row.volatility_samples),
        // Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): the probe and decimals the entry was measured with,
        // and the buy's measured sell tax (24-16's net-of-tax V2 floor), as stored at arming. Absent on a
        // row from before schema 13 (resumeExitMonitor re-baselines it).
        ...(row.probe_amount_raw ? { probeAmountRaw: BigInt(row.probe_amount_raw) } : {}),
        ...(row.token_decimals !== null && row.token_decimals !== undefined ? { tokenDecimals: row.token_decimals } : {}),
        ...(row.sell_tax_bps !== null && row.sell_tax_bps !== undefined ? { sellTaxBps: row.sell_tax_bps } : {}),
    };
}

// ---------------------------------------------------------------------------
// I/O Helpers: Price Query, Sell Execution, Notifications
// ---------------------------------------------------------------------------

/**
 * Query current price for a position. Dispatches to V2 (getAmountsOut) or V3 (QuoterV2).
 * Returns the total WETH wei out for the given raw token amount, as the exact integer the router or quoter
 * answered (plan 24-28 Task 3, AUD-API-029, D-21: was Number(amountOut), a float labeled as wei by its reader).
 * Returns null on error.
 */
export async function queryPrice(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
): Promise<bigint | null> {
    try {
        if (dex.dexType === 'v3' && feeTier != null) {
            const quoter = new Contract(dex.quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
            const quoteParams = {
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                amountIn: buyAmountWei,
                fee: feeTier,
                sqrtPriceLimitX96: 0n,
            };
            const [amountOut] = await quoter.quoteExactInputSingle.staticCall(quoteParams);
            return BigInt(amountOut);
        } else if (dex.dexType === 'v2') {
            const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.httpProvider);
            const path = [tokenAddress, ctx.chain.wethAddress];
            const amounts = await router.getAmountsOut(buyAmountWei, path);
            return BigInt(amounts[1]);
        }
        return null;
    } catch (e) {
        log.debug({ err: e, token: tokenAddress }, 'Price query failed');
        return null;
    }
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price probe's size, one-thousandth of the held raw
 * balance, at least 1 raw unit.
 */
export function probeAmountFor(heldRaw: bigint): bigint {
    const p = heldRaw / 1000n;
    return p > 0n ? p : 1n;
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30; review L403@0b6e6a0): the exit monitor's price, in WETH
 * wei per WHOLE token, from one token -> WETH quote of `probeAmountRaw` raw units and the token's
 * `decimals`. Null when the quote fails. A separate function from queryPrice, whose contract ("total
 * WETH wei out for the given raw token amount") the dashboard depends on and which is unchanged; only
 * the exit monitor's entry, current and resume prices use this one.
 */
export async function probePricePerToken(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    probeAmountRaw: bigint,
    decimals: number,
): Promise<number | null> {
    if (probeAmountRaw <= 0n) return null;
    try {
        let amountOut: bigint;
        if (dex.dexType === 'v3' && feeTier != null) {
            const quoter = new Contract(dex.quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
            const [out] = await quoter.quoteExactInputSingle.staticCall({
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                amountIn: probeAmountRaw,
                fee: feeTier,
                sqrtPriceLimitX96: 0n,
            });
            amountOut = BigInt(out);
        } else if (dex.dexType === 'v2') {
            const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.httpProvider);
            const amounts = await router.getAmountsOut(probeAmountRaw, [tokenAddress, ctx.chain.wethAddress]);
            amountOut = BigInt(amounts[1]);
        } else {
            return null;
        }
        return (Number(amountOut) / Number(probeAmountRaw)) * 10 ** decimals;
    } catch (e) {
        log.debug({ err: e, token: tokenAddress }, 'Price query failed');
        return null;
    }
}

/**
 * Build a TransactionRequest for a V2 swapExactTokensForETHSupportingFeeOnTransferTokens call.
 * Used as txBuilder argument to sendTxWithRetry.
 *
 * Plan 24-16 Task 3 (AUD-EXIT-006, OD-39, D-34; the D-34 fork premise agrees): the private full and
 * partial V2 sells use the fee-on-transfer-safe router call, as the public fallback already did, so a
 * token that takes a transfer tax can still be sold privately (the plain call reverts with
 * 'UniswapV2: K' on a taxed token, 24-FORK-RESULTS.json D-34 row).
 *
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): `minOut` gives the sell's amountOutMin at build time:
 * a routine sell's floor from a fresh sell quote, or 0 for an anti-rug exit (privateSellMinOut).
 *
 * Plan 24-16 Task 7: exported, unchanged, for the post-fix production sell replay on the fork
 * (test/fork/phase24/production-sell-replay.fork.test.ts).
 */
export function buildV2SellTx(
    dex: DexConfigV2,
    tokenAddress: string,
    wethAddress: string,
    walletAddress: string,
    amount: bigint,
    gasLimit: bigint,
    minOut: () => bigint,
): () => Promise<TransactionRequest> {
    return async () => {
        const router = new Contract(dex.routerAddress, ROUTER_ABI);
        const path = [tokenAddress, wethAddress];
        const deadline = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        const data = router.interface.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
            amount,
            minOut(),
            path,
            walletAddress,
            deadline,
        ]);
        return {
            to: dex.routerAddress,
            data,
            gasLimit,
        };
    };
}

/**
 * Build a TransactionRequest for a V3 exactInputSingle via multicall.
 * Used as txBuilder argument to sendTxWithRetry.
 *
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): `minOut` gives amountOutMinimum at build time (see
 * buildV2SellTx). Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export function buildV3SellTx(
    dex: DexConfigV3,
    tokenAddress: string,
    wethAddress: string,
    walletAddress: string,
    amount: bigint,
    feeTier: number,
    gasLimit: bigint,
    minOut: () => bigint,
): () => Promise<TransactionRequest> {
    return async () => {
        const v3Router = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI);
        const swapParams = {
            tokenIn: tokenAddress,
            tokenOut: wethAddress,
            fee: feeTier,
            recipient: walletAddress,
            amountIn: amount,
            amountOutMinimum: minOut(),
            sqrtPriceLimitX96: 0n,
        };
        const swapData = v3Router.interface.encodeFunctionData('exactInputSingle', [swapParams]);
        const deadline = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        const data = v3Router.interface.encodeFunctionData('multicall', [deadline, [swapData]]);
        return {
            to: dex.swapRouterAddress,
            data,
            gasLimit,
        };
    };
}

/** A takeover grant handed to the calling exit acquisition, with its payload (src/utils/txSettle.ts). */
type ExitTakeover = { grant: NonceTakeoverGrant; payload: TakeoverPayload };

/** The strategy input of a takeover (BroadcastHandle.takeover) from a grant. */
function takeoverInput(t: ExitTakeover, token?: string): TakeoverInput {
    return {
        nonce: t.grant.nonce,
        previousBid: t.payload.previousBid,
        ceilings: t.payload.ceilings,
        priorHashes: t.payload.hashes,
        token,
        recordSigned: (hash, nonce, info) => t.payload.recordSigned(hash, nonce, info),
        withdrawSigned: (hash) => t.payload.withdrawSigned(hash),
        settle: (r) => t.grant.settle(r),
    };
}

/**
 * Plan 24-12 Task 10 (D-57, D-58; OD-17, OD-54): send `build()`'s public transaction (an approval or the
 * public fallback sell) as the takeover of the lent nonce, through the public route with the takeover input
 * (it signs on the nonce at the replacement bump over the settling transaction, records its hash before any
 * send, and settles the grant). Returns its hash, or null when this exit signs normally instead: no grant,
 * or the nonce already consumed (the settling transaction mined: the grant is settled lost-race). Task 12:
 * the public route on every chain (BroadcastHandle.publicRoute: the passthrough strategy, since ensureApproval and
 * executePublicFallbackSell send these transactions straight to the node on a Flashbots or bloXroute chain too); a
 * private sell's takeover goes through the chain's own strategy (submitPrivateSell; the Flashbots and bloXroute takers).
 */
async function sendAsTakeover(
    ctx: ChainContext,
    t: ExitTakeover | null,
    build: () => Promise<TransactionRequest>,
    token: string,
    what: 'approval' | 'sell',
    onSigned?: BroadcastHandle['onSigned'],
): Promise<string | null> {
    if (t === null) return null;
    // Read past ethers' 250 ms identical-request cache (the lender's own reads of the same nonce may be cached).
    const latest = Number(BigInt(String(await ctx.httpProvider.send('eth_getTransactionCount', [ctx.wallet.address, 'latest']))));
    if (latest > t.grant.nonce) {
        settleTakeover(t, { status: 'lost-race' });
        ctx.log.warn(
            { op: 'tx.takeover.lost-race', token, nonce: t.grant.nonce, latest, what },
            'The lent nonce was consumed before this exit signed (the settling transaction mined): signing on the next nonce at the normal bid',
        );
        return null;
    }
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): a sell's takeover hash reaches its exit attempt before any send.
    const handle: BroadcastHandle = { leg: 'antirug-sell', takeover: takeoverInput(t, token), publicRoute: true, ...(onSigned ? { onSigned } : {}) };
    return sendTxWithRetry(build, ctx, 0, undefined, undefined, undefined, handle);
}

/**
 * Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): a routine exit attempt
 * whose settling public transaction (its approval or its public fallback sell) an anti-rug op took over
 * (settle outcome preempted-by-antirug). Nothing of it executed. It is NOT a failed exit: no
 * exit_failed_held write, no exit_failure_count increment, no circuit-breaker slot; the position stays
 * pending with its monitor and anti-rug registration armed and the next poll re-evaluates. The settle sent
 * the one alert naming both transactions (tx.preempted.antirug).
 */
export class ExitPreemptedByAntiRug extends Error {
    readonly what: 'approval' | 'sell';
    readonly outcome: { nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string };
    readonly code = 'EXIT_PREEMPTED_BY_ANTIRUG';
    constructor(what: 'approval' | 'sell', outcome: { nonce: number; cancelledHashes: string[]; takeoverHash: string; takenBy: string }) {
        super(`the exit ${what} at nonce ${outcome.nonce} was taken over by ${outcome.takenBy} (${outcome.takeoverHash}); nothing of it executed`);
        this.what = what;
        this.outcome = outcome;
        this.name = 'ExitPreemptedByAntiRug';
    }
}

/** What an exit public send's settle needs from its caller (Plan 24-12 Task 12). */
export interface ExitSettleOpts {
    /** The exit's reason at the send (an anti-rug exit, or a routine one); 'partial-sell' for a take-profit. */
    reason: FullSellReason | 'partial-sell';
    /** The exit run's nonce-lock ticket: promoted once an anti-rug exit of the same token upgraded it. */
    ticket?: NonceLockTicket;
}

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-17, D-31; D-48): the ONE reason-to-leg function of the exit
 * engine. Every anti-rug reason prices on the 'antirug-sell' leg (its higher total ceiling), every other
 * reason (the routine exits, a partial sell) on 'sell'. An exit's approval and its swap both take their
 * leg from here, so an approval can never run under a lower ceiling than its sell. 24-18 maps
 * operator-emergency to 'antirug-sell' here as well.
 */
export function exitLegForReason(reason: FullSellReason | 'partial-sell'): 'sell' | 'antirug-sell' {
    // Plan 24-18 Task 6 (AUD-API-004, D-17, D-48): Emergency Sell All prices on the anti-rug leg too (its
    // approval and its sell), so an exit-time approval in a base-fee spike between the ceilings is sent.
    return reason === 'anti-rug' || reason === 'operator-emergency' ? 'antirug-sell' : 'sell';
}

/**
 * The leg an exit's public transaction settles on (D-17, D-58): the anti-rug leg (its own higher ceiling;
 * never taken over, AC-24) for an anti-rug exit or a routine one already promoted to it; else 'sell'.
 */
function exitSettleLeg(o: ExitSettleOpts): 'sell' | 'antirug-sell' {
    return o.ticket?.promoted === true ? 'antirug-sell' : exitLegForReason(o.reason);
}

/**
 * Plan 24-12 Task 12 (AUD-EXIT-009, AUD-EXIT-010; OD-54, OD-42; D-04, D-05, D-36, D-57, D-58): settle an
 * exit's public transaction (`sent`, already broadcast) inside the caller's wallet lock through the one
 * settle helper, never through an unbounded wait(): bounded by PUBLIC_TX_WAIT_MS per send, decided from
 * chain truth (our own repriced copy is ours under its hash; a status-0 receipt is a revert, never the
 * generic catch's guess), replaced on the same nonce at a valid bump while pending, quarantined with the
 * lock kept when the ceiling blocks a replacement. A routine exit passes its anti-rug upgrade signal, so the
 * settle reacts to an upgrade at any wait (D-58 (b)), and any routine send can be taken over by a queued
 * anti-rug op (D-57). Returns the hash that mined, or throws:
 * - reverted: logs exit.fallback.public.reverted (sell) or exit.approval.reverted, naming the hash;
 * - nonce consumed by a transaction that is not ours: the generic catch decides from the balance;
 * - preempted-by-antirug: {@link ExitPreemptedByAntiRug} (not a failed exit).
 * antirug-takeover-due (this routine exit was upgraded, AC-40): it takes the stuck nonce over in this same
 * acquisition with `rebuild()`'s transaction (the same approval; the sell rebuilt with anti-rug settings)
 * at the takeover bid, on the anti-rug leg ({@link sendDueTakeover}).
 */
async function settleExitSend(
    ctx: ChainContext,
    sent: SentTransaction,
    o: ExitSettleOpts & {
        what: 'approval' | 'sell';
        tokenAddress: string;
        spender?: string;
        rebuild: () => Promise<TransactionRequest>;
        onSigned?: ExitAttemptRecorder['onSettleSigned'];
    },
): Promise<string> {
    const leg = exitSettleLeg(o);
    const outcome = await settleUnderLock(sent, ctx.wallet, ctx, leg, {
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36; D-57): a sell's exit attempt records each replacement, and an
        // anti-rug takeover of its nonce (tagged takeover), before it is broadcast.
        onSigned: o.onSigned,
        kind: o.what,
        token: o.tokenAddress,
        spender: o.spender,
        what: o.what === 'approval' ? 'exit approval' : 'exit sell',
        antiRugUpgraded:
            leg === 'antirug-sell'
                ? undefined
                : {
                      requested: () => antiRugUpgradeRequested(ctx.chain.name, o.tokenAddress),
                      whenRequested: () => whenAntiRugUpgradeRequested(ctx.chain.name, o.tokenAddress),
                  },
    });
    switch (outcome.kind) {
        case 'mined':
            return outcome.hash;
        case 'reverted': {
            const op = o.what === 'sell' ? 'exit.fallback.public.reverted' : 'exit.approval.reverted';
            ctx.log.error(
                { token: o.tokenAddress, reason: o.reason, txHash: outcome.hash, blockNumber: outcome.receipt.blockNumber, op },
                `Exit ${o.what} ${outcome.hash} mined but REVERTED (status 0): gas paid, nothing executed`,
            );
            throw new Error(`the exit ${o.what} ${outcome.hash} mined but reverted (status 0)`);
        }
        case 'nonce-consumed':
            ctx.log.warn(
                {
                    token: o.tokenAddress,
                    reason: o.reason,
                    nonce: outcome.nonce,
                    consumedBy: outcome.hash,
                    signedTxHash: sent.hash,
                    op: 'exit.public.nonce-consumed',
                },
                `Exit ${o.what}: its nonce was consumed by another transaction (not ours); deciding from the balance`,
            );
            throw new Error(
                `the exit ${o.what} at nonce ${outcome.nonce} did not mine: the nonce was consumed by ${outcome.hash ?? 'a transaction the bot could not find'}`,
            );
        case 'preempted-by-antirug':
            throw new ExitPreemptedByAntiRug(o.what, outcome);
        case 'antirug-takeover-due':
            return sendDueTakeover(ctx, outcome, o.rebuild, o.tokenAddress, o.what);
        case 'lost-race':
            throw new Error(`settleExitSend: unexpected lost-race outcome at nonce ${outcome.nonce} (no lender hashes were passed)`);
    }
}

/**
 * Plan 24-12 Task 12 (D-57 same-token approval, AC-40, D-58 (b)): the routine exit of this token was
 * upgraded to anti-rug while its own public transaction settles: the exit, now carrying anti-rug settings,
 * takes the stuck nonce over inside its current acquisition through the public taker path (pinned nonce,
 * the grant's bid floor under the anti-rug ceiling, the hash recorded before the send, the stuck hashes
 * watched as prior hashes). When the stuck transaction mines first it did what this one would (the
 * approval is in place, or the routine sell happened): its hash is returned and the exit goes on from chain
 * truth (TakeoverInput.stopOnLostRace).
 */
async function sendDueTakeover(
    ctx: ChainContext,
    due: { nonce: number; grant: TakeoverPayload },
    rebuild: () => Promise<TransactionRequest>,
    token: string,
    what: 'approval' | 'sell',
): Promise<string> {
    const input: TakeoverInput = {
        nonce: due.nonce,
        previousBid: due.grant.previousBid,
        ceilings: due.grant.ceilings,
        priorHashes: due.grant.hashes,
        token,
        recordSigned: (hash, nonce, info) => due.grant.recordSigned(hash, nonce, info),
        withdrawSigned: (hash) => due.grant.withdrawSigned(hash),
        // Not a lent grant: there is no lender to hand a result to.
        settle: () => undefined,
        stopOnLostRace: true,
    };
    ctx.log.warn(
        { op: 'tx.takeover.upgraded-exit', token, nonce: due.nonce, what, cancelled: due.grant.hashes.map((hash) => ({ hash })) },
        `Upgraded exit takes its own settling ${what} over at the anti-rug bid`,
    );
    try {
        return await sendTxWithRetry(rebuild, ctx, 0, undefined, undefined, undefined, { leg: 'antirug-sell', takeover: input, publicRoute: true });
    } catch (e) {
        if (!(e instanceof TakeoverLostRaceError)) throw e;
        let mined = e.minedHash;
        for (const h of due.grant.hashes) {
            if (mined !== null) break;
            if (await ctx.httpProvider.getTransactionReceipt(h)) mined = h;
        }
        if (mined === null)
            throw new Error(`the upgraded exit's ${what} at nonce ${due.nonce} found its nonce consumed by a transaction that is not one of its hashes`);
        ctx.log.warn(
            { op: 'tx.takeover.lost-race', token, nonce: due.nonce, what, minedPriorHash: mined },
            `The upgraded exit's own settling ${what} mined before its takeover: going on from chain truth`,
        );
        return mined;
    }
}

/**
 * Approve token spend if current allowance is insufficient.
 *
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17): a missing or short allowance is approved
 * privately and capped, by approvePrivatelyLocked (src/utils/privateApproval.ts), on the leg of the exit
 * it serves (exitSettleLeg: 'antirug-sell' for an anti-rug exit or one an anti-rug exit upgraded, else
 * 'sell'), inside the caller's own acquisition: each exit approval wrap acquires on its own, in the lane
 * nonceLockOptsForExit(reason, 'approve') gives it, and approvePrivatelyLocked asserts that lock and
 * never acquires again. On a public-only chain it settles through settleExitSend, as before.
 *
 * Plan 24-12 Task 10 (D-57): the calling acquisition read its takeover grant as the body's first
 * statement (`_takeover`); approvePrivatelyLocked signs a short allowance's approval on that lent nonce
 * through the strategy's takeover input (the same-token case: a settling approval of this token is
 * re-sent at the anti-rug fee); a sufficient allowance signs nothing and leaves the grant unsettled (it
 * returns to its lender and is lent again when the exit's sell acquisition queues).
 *
 * Plan 24-16 Task 7: exported, unchanged, for the post-fix production sell replay on the fork.
 */
export async function ensureApproval(
    token: Contract,
    spender: string,
    amount: bigint,
    ownerAddress: string,
    ctx: ChainContext,
    _takeover: ExitTakeover | null,
    tokenAddress: string,
    settle: ExitSettleOpts,
    beforeSign?: () => void,
): Promise<boolean> {
    const currentAllowance: bigint = await token.allowance(ownerAddress, spender);
    if (currentAllowance >= amount) return false;
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget starts here (the approval is the exit's
    // first step to sign) and is checked right before the approval is signed.
    beforeSign?.();
    {
        const r = await approvePrivatelyLocked(ctx, tokenAddress, spender, amount, exitSettleLeg(settle), {
            caller: 'exitEngine.ensureApproval',
            publicSettle: 'caller',
            currentAllowance,
        });
        // Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): on a public-only
        // chain the approval settles inside the caller's wallet lock through the settle helper.
        if (r.kind === 'sent-public') await settleExitSend(ctx, r.sent, { ...settle, what: 'approval', tokenAddress, spender, rebuild: r.rebuild });
        // Plan 24-27 Task 6 (AUD-EXIT-039, WR-14): the reset-first leg (approve(spender, 0)), settled inside
        // approvePrivatelyLocked on a public-only chain, can be taken over by a queued anti-rug op (D-57). Nothing was
        // approved: the exit is cancelled as preempted (not a failed exit), never continued over the short allowance.
        if (r.kind === 'preempted-by-antirug') throw new ExitPreemptedByAntiRug('approval', r);
    }
    return true;
}

// ---------------------------------------------------------------------------
// Finding A inclusion ladder helpers (Phase 21.2 / Plan 21.2-06)
// D-EXIT-INCLUSION + D-FALLBACK-TRIGGER + D-FALLBACK-NO-DOUBLE-SELL
// ---------------------------------------------------------------------------

/**
 * The reasons of a full exit. Plan 24-18 Task 4 (AUD-EXIT-008, OD-41, D-47): `operator-sell` (one dashboard
 * force-sell) and `operator-emergency` (Emergency Sell All) are operator sells: they bypass the routine retry
 * pause (the pause alert tells the operator to act manually), and still take the per-token sell lock and the
 * wallet nonce lock. Every other setting follows the reason's own branch (routine unless named).
 */
export type FullSellReason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug' | 'operator-sell' | 'operator-emergency';

/** Plan 24-18 Task 4 (AUD-EXIT-008, D-47): an operator sell from the dashboard (never skipped by the routine pause). */
export function isOperatorSellReason(reason: FullSellReason | 'partial-sell'): reason is 'operator-sell' | 'operator-emergency' {
    return reason === 'operator-sell' || reason === 'operator-emergency';
}

/**
 * Plan 24-18 Task 4 (AUD-EXIT-008, D-47): what one executeFullSell call did, filled by it for a caller that asks
 * (the dashboard routes), so an operator always learns why a sell did not run. `sold` true: the position is
 * closed (sold, or nothing was left to sell); false: still held, `reason` names why (the sell lock held by
 * another exit, the routine pause, no sell quote, a ceiling or error message, ...).
 */
export interface FullSellReport {
    sold: boolean | null;
    reason: string | null;
    /** Plan 24-18 Task 6: the outcome's name (handleNonClosingExit's `why`), when the position stayed held. */
    why?: string;
    /** The op holding the wallet when a lock wait ended (wallet-busy). */
    heldBy?: string | null;
    /** The hash of the sell that closed the position, when one did. */
    txHash?: string | null;
}

// Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the fail-open parse helpers that lived here
// (parsePositiveIntEnv, parsePositiveNumberEnv, parsePositiveIntDefault: a malformed value fell back
// to the default, `10abc` read as 10) are retired; every exit setting is read through the one strict
// parser, src/utils/envNumber.ts readEnvNumber, and the boot refuses a bad value (assertEnvNumbers).

/**
 * AUD-TX-003 (OD-17, D-02; AC-24, AC-70): the wallet nonce-lock options of every exit acquisition,
 * chosen in this one place. An anti-rug exit takes the priority lane for each of its acquisitions
 * (its approval and its sell), so it is served ahead of every waiting routine op, and a buy
 * escalation holding the lock yields to it once its attempt can no longer land. Every other reason,
 * and the partial sell (a routine take-profit), waits in the routine lane. An exit's approval and its
 * swap keep their separate acquisitions (each taken and released in turn, never nested). 24-18 adds
 * operator-emergency to the priority branch.
 *
 * AUD-EXIT-014 (OD-45, D-03): `ticket` is the exit run's nonce-lock ticket, passed to every
 * acquisition of that run. Read here, at acquire time: once an anti-rug exit of the same token
 * upgraded the run (ticket.promote()), every later acquisition takes the priority lane with the
 * anti-rug op, and a waiter of the run still queued was already moved there by the promotion.
 */
export function nonceLockOptsForExit(reason: FullSellReason | 'partial-sell', step: 'approve' | 'sell', ticket?: NonceLockTicket): NonceLockOptions {
    // Plan 24-18 Task 6 (AUD-API-004, D-48, D-58 (a)): Emergency Sell All takes the priority lane with its own
    // ops (both in TAKEOVER_ELIGIBLE_OPS), at the same two acquisitions; no outer lock is ever taken around them.
    const base: NonceLockOptions =
        reason === 'anti-rug' || ticket?.promoted === true
            ? { lane: 'priority', op: step === 'approve' ? 'antirug.approve' : 'antirug.sell' }
            : reason === 'operator-emergency'
              ? { lane: 'priority', op: step === 'approve' ? 'operator.emergency-approve' : 'operator.emergency-sell' }
              : { lane: 'routine', op: step === 'approve' ? 'exit.approve' : 'exit.sell' };
    return ticket === undefined ? base : { ...base, ticket };
}

/**
 * Reason-aware PRIVATE-attempt budget (D-FALLBACK-TRIGGER). A rug is happening
 * NOW, so anti-rug burns at most ONE quick private attempt before going public;
 * routine exits (trailing/stop-loss/urgency) escalate privately for
 * MEV_SELL_FALLBACK_ATTEMPTS (default 2) attempts before the public fallback.
 */
export function privateAttemptBudget(reason: FullSellReason): number {
    // Plan 24-18 Task 6 (D-48): Emergency Sell All runs at anti-rug speed (one private attempt).
    if (reason === 'anti-rug' || reason === 'operator-emergency') return 1;
    return readEnvNumber('MEV_SELL_FALLBACK_ATTEMPTS');
}

/**
 * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): when an exit's watchdog gives the exit up (aborts its
 * give-up signal), for the worker watchdog (src/bot.ts installExitWatchdog) and the anti-rug dispatch
 * (src/anti-rug/exitTrigger.ts). It is the exit's own ladder bound (exitLadderBudgetMs over its reason's private
 * attempts), so a missed private attempt still reaches the public fallback. WATCHDOG_BUDGET_MS is a floor under it,
 * never the budget itself.
 */
export function exitGiveUpMs(ctx: ChainContext, reason: FullSellReason): number {
    const floor = readEnvNumber('WATCHDOG_BUDGET_MS');
    let ladder: number;
    try {
        ladder = exitLadderBudgetMs(ctx, privateAttemptBudget(reason));
    } catch (err) {
        // The exit is still attempted: a bound that cannot be computed falls back to the floor, logged.
        ctx.log.error(
            { err, reason, floorMs: floor, op: 'exit.watchdog.ladder-unknown' },
            'The exit ladder bound could not be computed: the watchdog gives up at WATCHDOG_BUDGET_MS',
        );
        return floor;
    }
    return Math.max(floor, ladder);
}

/**
 * Plan 24-27 Task 1 (AUD-EXIT-045, 24-REVIEW.md IN-13, D-48): the one slippage percent of both Emergency Sell
 * All legs, the private floor (emergencySellFloor) and the public fallback (fallbackSlippagePct): the
 * MEV_SELL_ANTIRUG_SLIPPAGE_PCT setting as set (15 by default; boot refuses a value under 0.01, which would
 * round to 0 bps). Before, the fallback raised it to max(setting, 10, routine), so a setting of 3 gave a 3%
 * private floor and a 10% public one.
 */
export function emergencySlippagePct(): number {
    return readEnvNumber('MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
}

/**
 * Reason-aware public-fallback slippage percent (D-FALLBACK-NO-DOUBLE-SELL §Q3).
 * Routine fallbacks reuse the engine's configured exit slippage (~5%); anti-rug
 * fallbacks WIDEN (default 15%, never below a 10% floor) to maximize landing
 * while liquidity drains. A sandwiched sell beats a stranded position (T-21.2-SANDWICH).
 * Emergency Sell All's fallback uses the same percent as its private floor (emergencySlippagePct, D-48).
 */
export function fallbackSlippagePct(reason: FullSellReason): number {
    // IN-02 (21.2-13): simplified from the opaque
    // `parsePositiveNumberEnv(undefined, CONFIG.slippagePercent || 5)` — with a
    // `undefined` raw that parse ALWAYS returned the fallback, so it read as if it
    // parsed an env var when it did not. This is just the configured exit slippage
    // (defaulting to 5%) written plainly.
    const routine = CONFIG.slippagePercent || 5;
    // Plan 24-18 Task 6 (D-48): Emergency Sell All's public fallback uses the anti-rug setting too. Plan 24-27
    // (AUD-EXIT-045): as set, the same percent as its private floor, without the anti-rug 10% minimum.
    if (reason === 'operator-emergency') return emergencySlippagePct();
    if (reason !== 'anti-rug') return routine;
    const antiRug = readEnvNumber('MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
    // Never narrower than the 10% mainnet-proven floor (recover-sell-ladys.ts) and
    // never narrower than the routine slippage (anti-rug must bid AT LEAST as wide).
    return Math.max(antiRug, 10, routine);
}

// ---------------------------------------------------------------------------
// Routine sell floors (Phase 24 plan 24-16 Task 1: AUD-EXIT-001, OD-14, D-28; D-59 keeps D-28 as
// written; review L379@0b6e6a0)
//
// Two different quotes are in play. The price PROBE (queryPrice, a fixed small amount) decides
// whether an exit fires. The SELL quote (sellQuoteForFloor, the exact amount being sold) sets the
// floor: every routine private sell (trailing, stop-loss, urgency, partial; V2 and V3) carries
// amountOutMin = floorFromQuote(sell quote, the routine exit slippage in integer basis points),
// rounded down and never above its quote. An anti-rug exit's private sell keeps amountOutMin 0, the
// only path the ruling allows (ANTIRUG_PRIVATE_MIN_OUT). A routine exit with no usable sell quote
// (the quote fails or is 0, or floorFromQuote refuses) builds and sends nothing: it is NOT a failed
// exit (nothing was signed), so it goes through handleNonClosingExit uncounted (24-17 Task 5), never calls markExitFailedHeld, never
// raises exit_failure_count and never engages the routine pause; the position stays held with its
// monitor armed and the next poll evaluates the exit again, however many polls that takes. A streak
// of such polls alerts twice: once at its first poll and once at EXIT_NULL_QUOTE_ALERT_COUNT; a
// usable quote ends the streak (and re-arms both alerts for a later one).
// ---------------------------------------------------------------------------

/**
 * The one private-sell minimum output that is 0: an anti-rug exit's (D-28; the OD-14 fork replay
 * showed the anti-rug sell is what lands while liquidity drains, D-59). No routine sell uses it.
 * Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export const ANTIRUG_PRIVATE_MIN_OUT = 0n;

/** What a sell quote needs to know about the position it sells. */
export interface SellQuotePosition {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    ref: PositionRef;
    /** The measured sell tax in bps; when absent, the position's live exit state is read. */
    sellTaxBps?: number;
}

/** Positions whose assumed (maximum) sell tax was logged: once per position. */
const sellTaxAssumedLogged = new Set<string>();

function floorStateKey(chainName: string, ref: PositionRef): string {
    return `${chainName}:${positionKey(ref)}`;
}

/**
 * The sell tax a V2 floor is computed net of: the position's measured tax (the buy's honeypot
 * verdict, carried on its exit state), or, for a position with none, the chain's
 * <PREFIX>_MAX_SELL_TAX_BPS (the most the buy gate allowed), logged once per position.
 */
function floorSellTaxBps(ctx: ChainContext, position: SellQuotePosition): number {
    const measured = position.sellTaxBps ?? liveExitStates.get(positionKey(position.ref))?.sellTaxBps;
    if (measured !== undefined && Number.isInteger(measured) && measured >= 0 && measured < 10_000) return measured;
    const assumed = ctx.chain.honeypotChecker.maxSellTaxBps;
    const key = floorStateKey(ctx.chain.name, position.ref);
    if (!sellTaxAssumedLogged.has(key)) {
        sellTaxAssumedLogged.add(key);
        ctx.log.warn(
            {
                token: position.tokenAddress,
                ...positionLogFields(position.ref),
                assumedSellTaxBps: assumed,
                measured: measured ?? null,
                op: 'exit.sell-tax.assumed-max',
            },
            'No measured sell tax for this position: its V2 sell floor is computed net of the chain maximum sell tax the buy gate allowed',
        );
    }
    return assumed;
}

/**
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28; review L379@0b6e6a0): the ONE quote every sell floor
 * is derived from (24-18's Emergency Sell All floor included), for `amount` of the position's token.
 * V2: getAmountsOut of the amount the pair actually receives, amount x (10000 - sell tax bps) / 10000
 * rounded down, because a reserve quote of the gross amount overstates what a fee-on-transfer sell
 * pays; the tax is the position's measured one or the chain maximum (floorSellTaxBps); for an untaxed
 * token the net amount is the gross one. V3 (taxed tokens are refused at buy, D-34): QuoterV2
 * quoteExactInputSingle of the gross amount. Never above the gross quote (getAmountsOut grows with its
 * input). Returns null when the quote fails, is 0, or the amount is not positive.
 */
export async function sellQuoteForFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<bigint | null> {
    if (amount <= 0n) return null;
    const { dex, tokenAddress, feeTier } = position;
    try {
        let out: bigint;
        if (dex.dexType === 'v3' && feeTier != null) {
            const quoter = new Contract(dex.quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
            const [amountOut] = await quoter.quoteExactInputSingle.staticCall({
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                amountIn: amount,
                fee: feeTier,
                sqrtPriceLimitX96: 0n,
            });
            out = BigInt(amountOut);
        } else if (dex.dexType === 'v2') {
            const taxBps = floorSellTaxBps(ctx, position);
            const net = (amount * BigInt(10_000 - taxBps)) / 10_000n;
            if (net <= 0n) return null;
            const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.httpProvider);
            const amounts: bigint[] = await router.getAmountsOut(net, [tokenAddress, ctx.chain.wethAddress]);
            out = BigInt(amounts[1]);
        } else {
            return null;
        }
        return out > 0n ? out : null;
    } catch (err) {
        ctx.log.warn({ err, token: tokenAddress, amount: amount.toString(), op: 'exit.sell-quote.failed' }, 'The sell quote for the amount being sold failed');
        return null;
    }
}

/** The routine exit slippage percent (today's value, src/config.ts slippagePercent, 5 when unset). */
function routineExitSlippagePct(): number {
    return CONFIG.slippagePercent || 5;
}

export type RoutineFloor = { ok: true; quote: bigint; floor: bigint; slippageBps: number } | { ok: false; cause: string };

/**
 * A routine sell's floor for `amount`: floorFromQuote(sellQuoteForFloor(amount), the routine exit
 * slippage in bps), rounded down, never above the quote (AC-36, AC-37). `ok: false` (with its cause)
 * when there is no usable quote or floorFromQuote refuses: then nothing may be sent.
 * Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export async function routineSellFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<RoutineFloor> {
    const quote = await sellQuoteForFloor(ctx, position, amount);
    if (quote === null) return { ok: false, cause: 'the sell quote for the amount being sold failed or was 0' };
    try {
        const slippageBps = pctToBps(routineExitSlippagePct());
        return { ok: true, quote, floor: floorFromQuote(quote, slippageBps), slippageBps };
    } catch (e) {
        if (e instanceof FloorRefused) return { ok: false, cause: e.message };
        throw e;
    }
}

/**
 * Plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): Emergency Sell All's floor for `amount`: floorFromQuote of the
 * same net-of-tax sell quote the routine floor uses (sellQuoteForFloor), at MEV_SELL_ANTIRUG_SLIPPAGE_PCT in
 * bps (15% by default). `ok: false` when there is no usable quote: nothing is signed (never a 0 floor).
 */
export async function emergencySellFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<RoutineFloor> {
    const quote = await sellQuoteForFloor(ctx, position, amount);
    if (quote === null) return { ok: false, cause: 'the sell quote for the amount being sold failed or was 0' };
    try {
        // Plan 24-27 (AUD-EXIT-045, D-48): the same percent as the Emergency public fallback.
        const slippageBps = pctToBps(emergencySlippagePct());
        return { ok: true, quote, floor: floorFromQuote(quote, slippageBps), slippageBps };
    } catch (e) {
        if (e instanceof FloorRefused) return { ok: false, cause: e.message };
        throw e;
    }
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-021, OD-38, D-33): every exit-path alert is sent without being awaited, so
 * no money action (a quote, a signature, a broadcast, a settle) and no poll ever waits on Telegram; a
 * failure is contained (logged, never thrown into the exit). The notifier's request is bounded by
 * RPC_TIMEOUT_MS too.
 */
function alertNoWait(ctx: ChainContext, message: string): void {
    const failed = (err: unknown): void => {
        log.warn({ err, chain: ctx.chain.name, op: 'exit.alert.failed' }, 'Exit alert failed (not awaited; the exit was not delayed)');
    };
    try {
        void Promise.resolve(sendCtxAlert(ctx, message)).catch(failed);
    } catch (err) {
        failed(err);
    }
}

/** Consecutive exit polls of a position whose routine sell had no usable floor (keyed chain:position). */
const noFloorStreaks = new Map<string, number>();

function nullQuoteAlertCount(): number {
    return readEnvNumber('EXIT_NULL_QUOTE_ALERT_COUNT');
}

/**
 * A routine sell of `ref` was not sent for want of a floor (D-28). Logs every such poll
 * (op exit.sell.no-floor); alerts once on the first poll of a streak, never per poll, and once more
 * when the streak reaches EXIT_NULL_QUOTE_ALERT_COUNT (op exit.sell-quote.null-streak). Signs nothing,
 * counts no failure and never pauses routine exits: the caller returns and the next poll retries.
 */
async function routineSellNotSent(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    reason: FullSellReason | 'partial-sell',
    amount: bigint,
    cause: string,
): Promise<void> {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = (noFloorStreaks.get(key) ?? 0) + 1;
    noFloorStreaks.set(key, streak);
    const threshold = nullQuoteAlertCount();
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: amount.toString(), cause, streak, op: 'exit.sell.no-floor' },
        'Routine sell NOT sent: no usable floor (a routine sell never uses a 0 floor, D-28); the exit is evaluated again on the next poll',
    );
    if (streak === 1) {
        alertNoWait(
            ctx,
            `*[EXIT NOT SENT]* \`${tokenAddress}\` (${reason}): sell not sent: ${cause}; a routine sell never uses a 0 floor (D-28); ` +
                `retrying every poll; only anti-rug may sell at 0 (anti-rug is ${ctx.chain.antiRug.liveExecute ? 'live' : 'dry-run'} on ${ctx.chain.name})`,
        );
    }
    if (streak === threshold) {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, streak, threshold, op: 'exit.sell-quote.null-streak' },
            'No usable sell quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit polls: the routine sell is still not sent',
        );
        alertNoWait(
            ctx,
            `*[EXIT SELL QUOTE]* \`${tokenAddress}\` (${reason}): ${streak} consecutive exit polls without a usable sell quote (EXIT_NULL_QUOTE_ALERT_COUNT ${threshold}). ` +
                `The sell is still not sent and is retried every poll; a routine sell never uses a 0 floor (D-28). Check the chain RPC and the token's pool.`,
        );
    }
}

/**
 * Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): consecutive null PRICE PROBE quotes of a position (its
 * entry quote at arming included), keyed chain:position. Separate from the sell-quote streak above
 * (D-28); both alert at EXIT_NULL_QUOTE_ALERT_COUNT.
 */
const probeNullStreaks = new Map<string, number>();

/**
 * The position's price probe returned no quote. Counts the streak; when it reaches
 * EXIT_NULL_QUOTE_ALERT_COUNT, logs op exit.quote.null-streak and sends ONE alert (not one per poll).
 * The monitor stays armed either way (D-29).
 */
async function probeQuoteNull(ctx: ChainContext, tokenAddress: string, ref: PositionRef, baselined: boolean): Promise<void> {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = (probeNullStreaks.get(key) ?? 0) + 1;
    probeNullStreaks.set(key, streak);
    const threshold = nullQuoteAlertCount();
    ctx.log.debug({ token: tokenAddress, ...positionLogFields(ref), streak, baselined, op: 'exit.quote.null' }, 'Price query returned null, skipping cycle');
    if (streak !== threshold) return;
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), streak, threshold, baselined, op: 'exit.quote.null-streak' },
        'No price quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit polls',
    );
    alertNoWait(
        ctx,
        `*[EXIT PRICE]* \`${tokenAddress}\` on ${ctx.chain.name}: ${streak} consecutive exit polls without a price quote (EXIT_NULL_QUOTE_ALERT_COUNT ${threshold}). ` +
            (baselined
                ? "Stop-loss, trailing and partial take-profit cannot trigger until a quote succeeds; the monitor stays armed. Check the chain RPC and the token's pool."
                : "The position has NO price baseline yet, so stop-loss, trailing and partial take-profit are not active until a quote succeeds; the monitor stays armed and the 30-minute exit counts from the buy. Check the chain RPC and the token's pool."),
    );
}

/** A price probe quote succeeded: the null-probe streak ends (logged when one was running). */
function probeQuoteOk(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = probeNullStreaks.get(key);
    if (streak === undefined) return;
    probeNullStreaks.delete(key);
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), afterPolls: streak, op: 'exit.quote.recovered' },
        'A price quote again: the null-quote streak is reset',
    );
}

/** A usable sell quote ends the position's no-floor streak (logged when one was running). */
function sellQuoteUsable(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = noFloorStreaks.get(key);
    if (streak === undefined) return;
    noFloorStreaks.delete(key);
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), afterPolls: streak, op: 'exit.sell-quote.recovered' },
        'A usable sell quote again: the no-floor streak is reset',
    );
}

/** Forget a position's floor state when its monitoring is torn down. */
function forgetFloorState(chainName: string, ref: PositionRef): void {
    const key = floorStateKey(chainName, ref);
    noFloorStreaks.delete(key);
    probeNullStreaks.delete(key);
    sellTaxAssumedLogged.delete(key);
}

/**
 * Plan 24-27 Task 5 (AUD-EXIT-037, WR-12): a routine public fallback whose exit an anti-rug exit of the same token
 * promoted after the fallback began (the ticket's promotion; `reason` is the call-time one) becomes an anti-rug sell
 * in its swap body: the floor is taken again from a fresh quote at the anti-rug slippage when that is wider. Returns
 * the new floor and slippage, or null when nothing changes (not promoted, already anti-rug, no wider slippage). A
 * failed requote keeps the routine floor (a usable floor; the sell still goes, on the anti-rug leg), logged.
 */
async function adoptFallbackUpgrade(
    ctx: ChainContext,
    o: { reason: FullSellReason; ticket?: NonceLockTicket; tokenAddress: string; ref: PositionRef; slippagePct: number },
    floorAt: (pct: number) => Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }>,
): Promise<{ floor: bigint; slippagePct: number } | null> {
    if (o.reason === 'anti-rug' || o.ticket?.promoted !== true) return null;
    const antiRugPct = fallbackSlippagePct('anti-rug');
    if (antiRugPct <= o.slippagePct) return null;
    const g = await floorAt(antiRugPct);
    if (!g.ok) {
        ctx.log.warn(
            { token: o.tokenAddress, ...positionLogFields(o.ref), from: o.reason, cause: g.cause, op: 'exit.fallback.public.upgrade-requote-failed' },
            'Public fallback upgraded to anti-rug, but its requote at the anti-rug slippage failed: the routine floor is kept',
        );
        return null;
    }
    ctx.log.warn(
        {
            token: o.tokenAddress,
            ...positionLogFields(o.ref),
            from: o.reason,
            quote: g.quote.toString(),
            minOut: g.floor.toString(),
            slippagePct: antiRugPct,
            op: 'exit.fallback.public.upgraded',
        },
        'Public fallback upgraded to anti-rug by an anti-rug exit of the same token: anti-rug floor and leg',
    );
    return { floor: g.floor, slippagePct: antiRugPct };
}

/**
 * The GUARANTEED public-mempool fallback sell (Finding A). Promotes the
 * mainnet-proven recover-sell-ladys.ts logic into the engine: quote → approve (if
 * needed) → swapExactTokensForETHSupportingFeeOnTransferTokens (fee-on-transfer-
 * safe). Both the approval AND the swap each run inside withNonceLock so the
 * per-wallet nonce authority serializes them (D-NONCE-AUTHORITY-ALL). The
 * `amountIn` is the RE-FETCHED held balance (sell only what is still held).
 *
 * Plan 24-27 Task 2 (AUD-EXIT-030, AUD-EXIT-031; 24-REVIEW.md CR-05, CR-06; D-250, D-48): the floor is
 * floorFromQuote(<sellQuoteForFloor of the held amount>, <the reason's slippage in bps>): the quote of the
 * amount the pair receives net of the position's measured sell tax (or the chain maximum), so a taxed
 * token's fallback is not refused by the router (CR-06). It is never 0, for every exit reason: when that
 * quote fails or is 0, or the floor would round to 0, nothing is built or signed (op exit.sell.no-floor)
 * and `sent: false` comes back with the cause; the caller keeps the position held and armed, as for the
 * V3 fallback. This replaces, for the public fallback, the 24-16 reading of D-59 that sold into a drained
 * pool at 0 (CR-05). Returns the real on-chain tx hash when sent.
 */
async function executePublicFallbackSell(
    ctx: ChainContext,
    dex: DexConfigV2,
    token: Contract,
    tokenAddress: string,
    heldBalance: bigint,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions = {},
    onSent: () => void = () => undefined,
    rec?: ExitAttemptRecorder,
    beforeSend?: () => void,
): Promise<{ sent: true; hash: string } | { sent: false; cause: string }> {
    const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.wallet);
    // Plan 24-28 slice 2 (AUD-API-032, the WR-39 window on the fallback): `beforeSend` runs synchronously after the
    // sell is signed and before anything of it is sent (on the takeover path too, through its onSigned); a throw there
    // (a dashboard sell whose budget ended during the body's own reads) broadcasts nothing.
    // Plan 24-30 (D-600): a bloXroute nonce cancel is not this sell: recorded, never refused by beforeSend. Plan 24-31
    // (T-24-11213, D-635): nor is a D-57 taker's transaction tagged takeover (fallbackSellSignedHook).
    const sellSigned = fallbackSellSignedHook(beforeSend, rec?.onSigned);
    const path = [tokenAddress, ctx.chain.wethAddress];
    const position: SellQuotePosition = { dex, tokenAddress, feeTier: null, ref };

    // Fresh net-of-tax quote → reason-aware floor (anti-rug widens to maximize landing), never 0.
    let slippagePct = fallbackSlippagePct(reason);
    const floorFor = async (amount: bigint, slippage: number): Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }> => {
        const quote = await sellQuoteForFloor(ctx, position, amount);
        if (quote === null) return { ok: false, cause: 'the V2 quote of the held amount failed or was 0' };
        try {
            return { ok: true, quote, floor: floorFromQuote(quote, pctToBps(slippage)) };
        } catch (e) {
            if (e instanceof FloorRefused) return { ok: false, cause: e.message };
            throw e;
        }
    };
    const refuse = (cause: string, stage: string): { sent: false; cause: string } => {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: heldBalance.toString(), cause, stage, op: 'exit.sell.no-floor' },
            'V2 public fallback NOT sent: no usable floor (a public sell never uses a 0 floor); the position stays held and armed',
        );
        return { sent: false, cause };
    };

    let f = await floorFor(heldBalance, slippagePct);
    if (!f.ok) return refuse(f.cause, 'v2-public-fallback');
    const expectedOut = f.quote;
    let minOut = f.floor;

    ctx.log.info(
        {
            token: tokenAddress,
            reason,
            amountIn: heldBalance.toString(),
            expectedOut: expectedOut.toString(),
            minOut: minOut.toString(),
            slippagePct,
            op: 'exit.fallback.public.submit',
        },
        'Public-mempool fallback sell (private escalation did not land)',
    );
    // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): each signed send of the fallback reports to the exit's
    // signedAny flag (onSent), and the fallback's alert goes out with its first one, so a fallback that
    // signs nothing (its gas estimate reverted) sends no alert of its own.
    let fallbackAnnounced = false;
    const sent = (): void => {
        onSent();
        if (fallbackAnnounced) return;
        fallbackAnnounced = true;
        alertNoWait(
            ctx,
            `*[EXIT FALLBACK → PUBLIC]* ${reason}: private escalation did not land — selling on the public mempool ` +
                `(slippage ${slippagePct}%). Remediation: if this recurs at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI ` +
                `or inspect relay inclusion.`,
        );
    };

    // Approval (nonce-locked). Only fires when the current allowance is short.
    const currentAllowance: bigint = await token.allowance(ctx.wallet.address, dex.routerAddress);
    if (currentAllowance < heldBalance) {
        await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                // Plan 24-12 Task 10 (D-57; plan check round 3): every exit acquisition body reads its
                // takeover grant first, whatever its call-time reason (a promoted waiter can hold one).
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                const buildApprove = async (): Promise<TransactionRequest> => ({
                    ...(await token.approve.populateTransaction(dex.routerAddress, heldBalance)),
                    from: undefined,
                });
                if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== null) {
                    sent();
                    return;
                }
                // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17): the fallback's approval precedes a public
                // sell, so it stays public (it announces nothing the sell itself does not, and needs no relay
                // that may be the reason the private leg missed), capped by the exit leg's total ceiling.
                const approveLeg = exitSettleLeg({ reason, ticket: lockOpts.ticket });
                // AUD-EXIT-024 (OD-37, D-31): as in approvePrivatelyLocked, reset first only when the token
                // needs it: over a non-zero allowance the direct approval is estimated, and on an execution
                // revert or a failed estimate approve(router, 0) is sent (public, capped, D-92) and settled
                // before approve(router, held).
                if (currentAllowance > 0n) {
                    const estimate = await directApprovalEstimate(ctx, tokenAddress, dex.routerAddress, heldBalance);
                    if (estimate === 'ok') {
                        ctx.log.info(
                            {
                                op: 'approval.direct',
                                token: tokenAddress,
                                spender: dex.routerAddress,
                                current: currentAllowance.toString(),
                                amount: heldBalance.toString(),
                                caller: 'exitEngine.publicFallback',
                            },
                            'Fallback approval over a short non-zero allowance: the direct approval estimates, sent alone',
                        );
                    } else {
                        ctx.log.info(
                            {
                                op: 'approval.reset-first',
                                token: tokenAddress,
                                spender: dex.routerAddress,
                                current: currentAllowance.toString(),
                                amount: heldBalance.toString(),
                                estimate,
                                caller: 'exitEngine.publicFallback',
                            },
                            'Fallback approval over a short non-zero allowance: the direct approval would not execute here, so the allowance is reset to 0 first',
                        );
                        const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
                        const zeroTx = await token.approve(dex.routerAddress, 0n, zeroFees);
                        sent();
                        const buildZero = async (): Promise<TransactionRequest> => ({
                            ...(await token.approve.populateTransaction(dex.routerAddress, 0n)),
                            from: undefined,
                        });
                        await settleExitSend(ctx, zeroTx, {
                            reason,
                            ticket: lockOpts.ticket,
                            what: 'approval',
                            tokenAddress,
                            spender: dex.routerAddress,
                            rebuild: buildZero,
                        });
                    }
                }
                const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
                const approveTx = await token.approve(dex.routerAddress, heldBalance, approveFees);
                sent();
                // Plan 24-12 Task 12 (AUD-EXIT-009; D-04, D-05, D-57, D-58): settled through the settle helper.
                await settleExitSend(ctx, approveTx, {
                    reason,
                    ticket: lockOpts.ticket,
                    what: 'approval',
                    tokenAddress,
                    spender: dex.routerAddress,
                    rebuild: buildApprove,
                });
            },
            { ...nonceLockOptsForExit(reason, 'approve', lockOpts.ticket), ...lockOpts },
        );
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): the approval waited (a bounded settle) while the
        // pool may have moved, so the floor's quote is taken again now, right before the swap.
        // Plan 24-27 (AUD-EXIT-030, D-250): the requote refuses a 0 floor too.
        f = await floorFor(heldBalance, slippagePct);
        if (!f.ok) return refuse(f.cause, 'v2-public-fallback-requote');
        minOut = f.floor;
        ctx.log.info(
            {
                token: tokenAddress,
                reason,
                amountIn: heldBalance.toString(),
                preApproveQuote: expectedOut.toString(),
                quote: f.quote.toString(),
                minOut: minOut.toString(),
                slippagePct,
                op: 'exit.fallback.public.requoted',
            },
            'Public fallback floor taken again after its approval settled (D-32)',
        );
    }

    // The swap (nonce-locked). Fee-on-transfer-safe variant + a generous deadline
    // (promoted from recover-sell-ladys.ts:76-80).
    const deadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    const txHash = await withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // Plan 24-12 Task 10 (D-57): the takeover grant first (see the approval body above).
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            // Plan 24-27 Task 5 (AUD-EXIT-037, WR-12): an anti-rug exit of the token may have promoted this routine
            // exit since the fallback began (its quote, its approval, its wait for this lock). The swap is then an
            // anti-rug sell: its floor is taken again at the anti-rug slippage, and it is priced on the anti-rug leg.
            const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct }, (pct) =>
                floorFor(heldBalance, pct),
            );
            if (upgraded !== null) {
                slippagePct = upgraded.slippagePct;
                minOut = upgraded.floor;
            }
            if (takeover !== null) {
                // Plan 24-17 Task 10 (D-57): the taker's attempt records the stuck hashes it races (contested).
                rec?.contest(takeover.payload.hashes);
                const taken = await sendAsTakeover(
                    ctx,
                    takeover,
                    async () => ({
                        ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                            heldBalance,
                            minOut,
                            path,
                            ctx.wallet.address,
                            deadline,
                        )),
                        from: undefined,
                    }),
                    tokenAddress,
                    'sell',
                    sellSigned,
                );
                rec?.clearContest();
                if (taken !== null) {
                    sent();
                    ctx.log.info(
                        { token: tokenAddress, reason, txHash: taken, op: 'exit.fallback.public.mined' },
                        'Public-mempool fallback sell mined (on the lent nonce)',
                    );
                    return taken;
                }
            }
            // AUD-TX-019 (OD-55, D-17): the fee ethers would fill, clamped to the leg's total gas-price
            // ceiling (the anti-rug one for an anti-rug exit, or a routine one promoted to it, AUD-EXIT-037); above it
            // the sell is not sent (alerted).
            const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
                alert: (m) => sendCtxAlert(ctx, m),
                logSink: ctx.log,
            });
            // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast.
            // The steps the wallet's own sendTransaction runs (populate, drop `from`, sign, broadcast through the
            // wallet's provider), so the signed bytes and the RPC calls are the same, with the signed hash reported to
            // the exit attempt in between (a throw there broadcasts nothing).
            const swapReq = await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                heldBalance,
                minOut,
                path,
                ctx.wallet.address,
                deadline,
                feeOverrides,
            );
            const swapPop = await ctx.wallet.populateTransaction(swapReq);
            delete swapPop.from;
            const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
            sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
            if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the fallback sell through');
            const stx = await ctx.wallet.provider.broadcastTransaction(swapRaw);
            sent();
            // Plan 24-12 Task 12 (AUD-EXIT-009, AUD-EXIT-010; OD-54, OD-42; D-04, D-05, D-36, D-57, D-58): the
            // fallback sell settles through the settle helper (was an unbounded wait() whose errors fell into
            // the generic catch): our own repriced copy that mined is our sell under its hash, a status-0
            // receipt is recorded as a revert naming its hash. An upgraded routine exit (antirug-takeover-due)
            // takes its own stuck sell over with a sell rebuilt with anti-rug settings: a fresh quote and the
            // anti-rug slippage floor (MEV_SELL_ANTIRUG_SLIPPAGE_PCT), for the balance still held. Plan 24-27
            // (AUD-EXIT-030, AUD-EXIT-031, D-250): floored at the net-of-tax quote and never 0, as the V3
            // fallback's rebuild (no usable floor means no rebuild).
            const rebuildAntiRug = async (): Promise<TransactionRequest> => {
                const held: bigint = await token.balanceOf(ctx.wallet.address);
                const g = await floorFor(held, fallbackSlippagePct('anti-rug'));
                if (!g.ok) throw new Error(`the V2 fallback rebuild has no usable floor: ${g.cause}`);
                const antiRugMinOut = g.floor;
                const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                return {
                    ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                        held,
                        antiRugMinOut,
                        path,
                        ctx.wallet.address,
                        antiRugDeadline,
                    )),
                    from: undefined,
                };
            };
            const minedHash = await settleExitSend(ctx, stx, {
                reason,
                ticket: lockOpts.ticket,
                what: 'sell',
                tokenAddress,
                rebuild: rebuildAntiRug,
                onSigned: rec?.onSettleSigned,
            });
            ctx.log.info(
                { token: tokenAddress, reason, txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
                'Public-mempool fallback sell mined',
            );
            return minedHash;
        },
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash: txHash };
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-17, D-28, D-57, D-58, D-92): the V3 public fallback, the
 * V3 counterpart of {@link executePublicFallbackSell}, run when a V3 position's private sell did not land
 * (before it, a V3 position had no fallback and the exit ended with nothing sent). One SwapRouter02
 * exactInputSingle of the re-fetched held balance (in a multicall with a deadline, as the private V3 sell),
 * sent publicly, its fees capped by the exit leg's ceiling (publicFeeOverrides), settled through the settle
 * helper (settleExitSend: bounded wait, chain truth, the D-57/D-58 takeover with kind sell, the token and
 * the anti-rug upgrade signal, exactly as the V2 fallback). Its amountOutMinimum is
 * floorFromQuote(<a fresh QuoterV2 quote of the held amount>, <the reason's slippage in bps>)
 * (fallbackSlippagePct: the routine exit slippage, or for anti-rug MEV_SELL_ANTIRUG_SLIPPAGE_PCT with its
 * 10 % floor; D-28's 0 is only the PRIVATE anti-rug attempt's). It is never 0: when the quote fails or is
 * 0, or the floor would round to 0, nothing is built or signed (op exit.sell.no-floor) and `sent: false`
 * comes back with the cause. A short allowance is approved first, publicly and capped (D-92, as the V2
 * fallback's own approval), and the floor is then taken again from a fresh quote (D-32).
 */
async function executePublicFallbackSellV3(
    ctx: ChainContext,
    dex: DexConfigV3,
    token: Contract,
    tokenAddress: string,
    heldBalance: bigint,
    feeTier: number,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions,
    onSent: () => void,
    rec?: ExitAttemptRecorder,
    beforeSend?: () => void,
): Promise<{ sent: true; hash: string } | { sent: false; cause: string }> {
    let slippagePct = fallbackSlippagePct(reason);
    // AUD-API-032: as the V2 fallback, `beforeSend` runs after the sell is signed and before anything of it is sent.
    // Plan 24-30 (D-600): a bloXroute nonce cancel is not this sell: recorded, never refused by beforeSend. Plan 24-31
    // (T-24-11213, D-635): nor is a D-57 taker's transaction tagged takeover (fallbackSellSignedHook).
    const sellSigned = fallbackSellSignedHook(beforeSend, rec?.onSigned);
    const position: SellQuotePosition = { dex, tokenAddress, feeTier, ref };
    const floorFor = async (amount: bigint, pct: number = slippagePct): Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }> => {
        const quote = await sellQuoteForFloor(ctx, position, amount);
        if (quote === null) return { ok: false, cause: 'the V3 quote of the held amount failed or was 0' };
        try {
            return { ok: true, quote, floor: floorFromQuote(quote, pctToBps(Math.min(Math.max(0, pct), 99))) };
        } catch (e) {
            if (e instanceof FloorRefused) return { ok: false, cause: e.message };
            throw e;
        }
    };
    const refuse = (cause: string, stage: string): { sent: false; cause: string } => {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: heldBalance.toString(), cause, stage, op: 'exit.sell.no-floor' },
            'V3 public fallback NOT sent: no usable floor (a public sell never uses a 0 floor); the position stays held and armed',
        );
        return { sent: false, cause };
    };

    let f = await floorFor(heldBalance);
    if (!f.ok) return refuse(f.cause, 'v3-public-fallback');
    ctx.log.info(
        {
            token: tokenAddress,
            reason,
            dexType: 'v3',
            amountIn: heldBalance.toString(),
            expectedOut: f.quote.toString(),
            minOut: f.floor.toString(),
            slippagePct,
            op: 'exit.fallback.public.submit',
        },
        'Public-mempool fallback sell (V3; private escalation did not land)',
    );
    let fallbackAnnounced = false;
    const sent = (): void => {
        onSent();
        if (fallbackAnnounced) return;
        fallbackAnnounced = true;
        alertNoWait(
            ctx,
            `*[EXIT FALLBACK → PUBLIC]* ${reason}: V3 private escalation did not land — selling on the public mempool ` +
                `(exactInputSingle, slippage ${slippagePct}%). Remediation: if this recurs at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI ` +
                `or inspect relay inclusion.`,
        );
    };

    // Approval (nonce-locked, public and capped, D-92). The private leg of this exit approved the same
    // spender, so it is usually in place; it fires only when the allowance is short.
    const currentAllowance: bigint = await token.allowance(ctx.wallet.address, dex.swapRouterAddress);
    if (currentAllowance < heldBalance) {
        await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                const buildApprove = async (): Promise<TransactionRequest> => ({
                    ...(await token.approve.populateTransaction(dex.swapRouterAddress, heldBalance)),
                    from: undefined,
                });
                if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== null) {
                    sent();
                    return;
                }
                const approveLeg = exitSettleLeg({ reason, ticket: lockOpts.ticket });
                if (currentAllowance > 0n) {
                    const estimate = await directApprovalEstimate(ctx, tokenAddress, dex.swapRouterAddress, heldBalance);
                    if (estimate !== 'ok') {
                        ctx.log.info(
                            {
                                op: 'approval.reset-first',
                                token: tokenAddress,
                                spender: dex.swapRouterAddress,
                                current: currentAllowance.toString(),
                                amount: heldBalance.toString(),
                                estimate,
                                caller: 'exitEngine.publicFallbackV3',
                            },
                            'V3 fallback approval over a short non-zero allowance: reset to 0 first',
                        );
                        const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
                        const zeroTx = await token.approve(dex.swapRouterAddress, 0n, zeroFees);
                        sent();
                        const buildZero = async (): Promise<TransactionRequest> => ({
                            ...(await token.approve.populateTransaction(dex.swapRouterAddress, 0n)),
                            from: undefined,
                        });
                        await settleExitSend(ctx, zeroTx, {
                            reason,
                            ticket: lockOpts.ticket,
                            what: 'approval',
                            tokenAddress,
                            spender: dex.swapRouterAddress,
                            rebuild: buildZero,
                        });
                    }
                }
                const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
                const approveTx = await token.approve(dex.swapRouterAddress, heldBalance, approveFees);
                sent();
                await settleExitSend(ctx, approveTx, {
                    reason,
                    ticket: lockOpts.ticket,
                    what: 'approval',
                    tokenAddress,
                    spender: dex.swapRouterAddress,
                    rebuild: buildApprove,
                });
            },
            { ...nonceLockOptsForExit(reason, 'approve', lockOpts.ticket), ...lockOpts },
        );
        // D-32: the approval waited while the pool may have moved, so the floor's quote is taken again.
        f = await floorFor(heldBalance);
        if (!f.ok) return refuse(f.cause, 'v3-public-fallback-requote');
        ctx.log.info(
            {
                token: tokenAddress,
                reason,
                dexType: 'v3',
                amountIn: heldBalance.toString(),
                quote: f.quote.toString(),
                minOut: f.floor.toString(),
                slippagePct,
                op: 'exit.fallback.public.requoted',
            },
            'V3 public fallback floor taken again after its approval settled (D-32)',
        );
    }
    let minOut = f.floor;
    const swapRouter = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI, ctx.wallet);
    const swapData = (amountIn: bigint, amountOutMinimum: bigint): string =>
        swapRouter.interface.encodeFunctionData('exactInputSingle', [
            {
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                fee: feeTier,
                recipient: ctx.wallet.address,
                amountIn,
                amountOutMinimum,
                sqrtPriceLimitX96: 0n,
            },
        ]);
    const deadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    const hash = await withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // D-57: the takeover grant first, whatever the call-time reason.
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            // AUD-EXIT-037 (WR-12): a promotion since the fallback began makes this swap an anti-rug sell (see the V2 fallback).
            const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct }, (pct) =>
                floorFor(heldBalance, pct),
            );
            if (upgraded !== null) {
                slippagePct = upgraded.slippagePct;
                minOut = upgraded.floor;
            }
            if (takeover !== null) {
                rec?.contest(takeover.payload.hashes);
                const taken = await sendAsTakeover(
                    ctx,
                    takeover,
                    async () => ({ ...(await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)])), from: undefined }),
                    tokenAddress,
                    'sell',
                    sellSigned,
                );
                rec?.clearContest();
                if (taken !== null) {
                    sent();
                    ctx.log.info(
                        { token: tokenAddress, reason, dexType: 'v3', txHash: taken, op: 'exit.fallback.public.mined' },
                        'V3 public-mempool fallback sell mined (on the lent nonce)',
                    );
                    return taken;
                }
            }
            const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
                alert: (m) => sendCtxAlert(ctx, m),
                logSink: ctx.log,
            });
            // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast (the wallet's
            // own sendTransaction steps, as the V2 fallback).
            const swapReq = await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)], feeOverrides);
            const swapPop = await ctx.wallet.populateTransaction(swapReq);
            delete swapPop.from;
            const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
            sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
            if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the V3 fallback sell through');
            const stx = await ctx.wallet.provider.broadcastTransaction(swapRaw);
            sent();
            // An upgraded routine exit takes its own stuck sell over with a sell rebuilt with anti-rug
            // settings: the balance still held, a fresh quote, the anti-rug slippage floor (never 0: no
            // usable quote means no rebuild).
            const rebuildAntiRug = async (): Promise<TransactionRequest> => {
                const held: bigint = await token.balanceOf(ctx.wallet.address);
                const quote = await sellQuoteForFloor(ctx, position, held);
                if (quote === null) throw new Error('the V3 fallback rebuild has no usable quote for its floor');
                const antiRugFloor = floorFromQuote(quote, pctToBps(Math.min(fallbackSlippagePct('anti-rug'), 99)));
                const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                return { ...(await swapRouter.multicall.populateTransaction(antiRugDeadline, [swapData(held, antiRugFloor)])), from: undefined };
            };
            const minedHash = await settleExitSend(ctx, stx, {
                reason,
                ticket: lockOpts.ticket,
                what: 'sell',
                tokenAddress,
                rebuild: rebuildAntiRug,
                onSigned: rec?.onSettleSigned,
            });
            ctx.log.info(
                { token: tokenAddress, reason, dexType: 'v3', txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
                'V3 public-mempool fallback sell mined',
            );
            return minedHash;
        },
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash };
}

// ---------------------------------------------------------------------------
// Finding D balance-truth teardown (Phase 21.2 / Plan 21.2-07)
// D-FAILED-EXIT-KEEP-MONITORING + D-BALANCE-IS-TRUTH + D-PERSIST-FAILED-HELD
// ---------------------------------------------------------------------------
//
// THE CAPITAL-SAFETY CROWN JEWEL. The cardinal invariant: a failed exit must
// NEVER strip anti-rug protection from a STILL-HELD position. The old catch
// (pre-21.2-07) treated a FAILED exit like a successful close —
// updateTradeStatus('failed') + clearAllTimersForToken + deleteExitState +
// unsubscribeAntiRug — which stripped rug protection from a still-held position
// (the LADYS evidence: 252,930,777 LADYS confirmed held AFTER the reported
// failure). This corrects a MISapplication of Phase 19 D-TERMINATION (which
// always meant "tear down when the position CLOSES"); it is NOT a reversal.
//
// The fix: on BOTH the success path AND the catch the teardown decision is made
// by a re-fetched on-chain balanceOf (the only signal that did not lie):
//   * balanceOf <= dust (relative to original_token_amount) → GENUINE close →
//     run the normal teardown (updateTradeStatus + clearAllTimersForToken +
//     deleteExitState + unsubscribeAntiRug).
//   * balanceOf > dust → STILL HELD → markExitFailedHeld (status
//     'exit_failed_held' + exit_failure_count++, DB v7 from 21.2-03), do NOT
//     deleteExitState, do NOT unsubscribeAntiRug, and RE-ARM the routine poll
//     timer if it was cleared (the anti-rug path clears it at exitTrigger.ts:222
//     BEFORE the sell). After N=5 consecutive ROUTINE failures, routine retries
//     pause + hard-alert; anti-rug emergency exits ALWAYS bypass the pause.

/** EXIT_ROUTINE_MAX_FAILURES (default 5, at least 1): the bounded-routine-retry ceiling. */
function routineMaxFailures(): number {
    return readEnvNumber('EXIT_ROUTINE_MAX_FAILURES');
}

/**
 * Dust threshold for a position, relative to its original token amount
 * (EXIT_DUST_THRESHOLD_BPS, default 1 bps = 0.01% per RESEARCH A6) PLUS a small
 * floor scaled to the token's decimals, so a fee-on-transfer remainder of a few
 * raw units never reads as "still held". balanceOf <= this → genuine close;
 * above → still held.
 *
 * `originalTokenAmount` comes from the exit_state row (the authoritative buy
 * amount). When it is unavailable (0 / no row), the relative term is 0 and only
 * the floor applies — fail-safe toward "still held" for any non-trivial balance
 * (we never tear down a held position on missing metadata).
 *
 * Phase 24 plan 24-09 Task 5 (AUD-EXIT-022, OD-46, D-22): the floor is one
 * ten-thousandth of a whole token, at least 1 raw unit (10^decimals / 10000),
 * where it was a fixed 1000 raw units whatever the decimals (0.001 tokens at 6
 * decimals, a whole token and more below 3). `decimals` null means the token's
 * decimals could not be read: then no balance above 0 is treated as dust (the
 * threshold is 0), so a held position is never torn down on an unknown floor.
 */
function computeDustThreshold(originalTokenAmount: bigint, decimals: number | null): bigint {
    if (decimals === null) return 0n;
    const bps = BigInt(readEnvNumber('EXIT_DUST_THRESHOLD_BPS'));
    const relative = (originalTokenAmount * bps) / 10_000n;
    const scaled = 10n ** BigInt(decimals) / 10_000n;
    const floor = scaled > 1n ? scaled : 1n;
    return relative > floor ? relative : floor;
}

/**
 * AUD-EXIT-022 (OD-46, D-22): each position's token decimals, read once and cached with the
 * position (keyed by chain and trade id; cleared when the position's monitoring is torn down). A
 * failed or invalid read is not cached, so the next dust check reads again.
 */
const positionDecimals = new Map<string, number>();
/** Positions whose decimals read failure has been alerted (once per streak of failures). */
const positionDecimalsAlerted = new Set<string>();

function positionDecimalsKey(chainName: string, ref: PositionRef): string {
    // A trade reference keeps today's key; an intent reference its own (plan 24-10).
    return ref.kind === 'trade' ? `${chainName}:${ref.tradeId}` : `${chainName}:${positionKey(ref)}`;
}

function forgetPositionDecimals(chainName: string, ref: PositionRef): void {
    const key = positionDecimalsKey(chainName, ref);
    positionDecimals.delete(key);
    positionDecimalsAlerted.delete(key);
    probeDecimals.delete(key);
    // Plan 24-16 Task 1 (AUD-EXIT-001): the position's floor state goes with it.
    forgetFloorState(chainName, ref);
}

/**
 * The position's token decimals (cached), or null when decimals() cannot be read or answers a value
 * that is not a whole number from 0 to 255. A failure is logged and alerted (the alert is not
 * awaited: it never delays the exit's decision), and the caller treats no balance as dust.
 */
async function readPositionDecimals(ctx: ChainContext, tokenAddress: string, ref: PositionRef): Promise<number | null> {
    const key = positionDecimalsKey(ctx.chain.name, ref);
    const cached = positionDecimals.get(key);
    if (cached !== undefined) return cached;
    try {
        const raw: unknown = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).decimals();
        const decimals = Number(raw);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error(`decimals() answered ${String(raw)}`);
        positionDecimals.set(key, decimals);
        positionDecimalsAlerted.delete(key);
        return decimals;
    } catch (err) {
        ctx.log.error(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.dust.decimals-unknown' },
            'Could not read the token decimals for the dust check: no balance is treated as dust (fail safe toward still held)',
        );
        if (!positionDecimalsAlerted.has(key)) {
            positionDecimalsAlerted.add(key);
            alertNoWait(
                ctx,
                `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the token's decimals could not be read, so no remaining balance is treated as dust; the position stays monitored until its balance reads 0.`,
            );
        }
        return null;
    }
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, D-30): the token decimals for the price probe, read once per position
 * and then kept with the entry (exit_state.token_decimals). Its own cache, separate from the dust check's
 * (readPositionDecimals, 24-09), so the dust check's read and its fail-safe stay exactly as they were.
 * Null when decimals() cannot be read or is not 0..255; the caller then has no usable price this poll
 * (counted toward the null-quote streak, which alerts) and reads again next poll. Logged, not alerted.
 */
const probeDecimals = new Map<string, number>();

async function readProbeDecimals(ctx: ChainContext, tokenAddress: string, ref: PositionRef): Promise<number | null> {
    const key = positionDecimalsKey(ctx.chain.name, ref);
    const cached = probeDecimals.get(key);
    if (cached !== undefined) return cached;
    try {
        const raw: unknown = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).decimals();
        const decimals = Number(raw);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error(`decimals() answered ${String(raw)}`);
        probeDecimals.set(key, decimals);
        return decimals;
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.price.decimals-unknown' },
            'Could not read the token decimals for the exit price: no usable price this poll',
        );
        return null;
    }
}

/**
 * Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): a position whose state carries no stored probe (an
 * exit_state row written before schema 13) is re-armed UNBASELINED (D-29): its old entry price and
 * high-water mark were measured with an unknown probe in another unit, so they are dropped, with the
 * trailing activation and the volatility samples; a new probe (one-thousandth of the original token
 * amount) is set and the next good quote is the new baseline. The row is rewritten in place and ONE
 * alert names the token. Completed partial tiers are kept.
 */
/**
 * Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): a resumed position whose completed-tier record predates
 * schema 14 (tiers_legacy): its partial take-profit sells are suspended until it closes; one alert at
 * resume says so in plain words, with the manual route. Stop-loss, trailing, urgency and anti-rug run.
 */
function legacyTiersSuspended(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(stateRef(state)), legacyTierList: state.legacyTierList, op: 'exit.tiers.legacy-suspended' },
        'Partial take-profit sells suspended: the completed-tier record predates the upgrade and cannot be matched to target values',
    );
    alertNoWait(
        ctx,
        `\`${tokenAddress}\` on ${ctx.chain.name}: partial take-profit sells are suspended because its completed-tier record from before this upgrade cannot be matched to target values; ` +
            `stop-loss, trailing, urgency and anti-rug still protect it; to take partial profit, sell from the dashboard (single sell); the suspension ends when the position closes`,
    );
}

function rebaselineLegacyState(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    const ref = stateRef(state);
    state.entryPrice = null;
    state.highWaterMark = null;
    state.trailingActivated = false;
    state.volatilityTracker = new VolatilityTracker();
    state.probeAmountRaw = probeAmountFor(state.originalTokenAmount);
    delete state.tokenDecimals;
    if (ref.kind === 'trade') rebaselineExitState.run({ tradeId: ref.tradeId, probeAmountRaw: state.probeAmountRaw.toString() });
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(ref), probeAmountRaw: state.probeAmountRaw.toString(), op: 'exit.monitor.legacy-rebaselined' },
        'Exit state from before the Phase 24 price fix: re-armed unbaselined with a stored probe; stop-loss and trailing start at the next good quote',
    );
    alertNoWait(ctx, `${tokenAddress}: stop-loss history reset after the Phase 24 price fix; new baseline at the next good quote`);
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): probePricePerToken bounded by RPC_TIMEOUT_MS (label
 * exit.quote); a timeout answers null, logged at warn.
 */
async function boundedProbePrice(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    probe: bigint,
    decimals: number,
    ref: PositionRef,
): Promise<number | null> {
    try {
        return await withTimeout(() => probePricePerToken(ctx, dex, tokenAddress, feeTier, probe, decimals), readEnvNumber('RPC_TIMEOUT_MS'), 'exit.quote');
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.quote.timeout' },
            'Exit price quote timed out (RPC_TIMEOUT_MS): no price this poll',
        );
        return null;
    }
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): one poll cycle at a time per position. A tick that
 * comes while the previous cycle of the same position is still running is skipped (logged at debug,
 * op exit.poll.skipped-in-flight), so a slow quote or sell decision can never stack overlapping cycles
 * on the one shared state.
 */
function pollTick(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
    clear: () => void,
): () => Promise<void> {
    let inFlight = false;
    return async () => {
        if (inFlight) {
            ctx.log.debug(
                { token: tokenAddress, ...positionLogFields(stateRef(state)), op: 'exit.poll.skipped-in-flight' },
                'Exit poll tick skipped: the previous cycle is still running',
            );
            return;
        }
        inFlight = true;
        try {
            // EXIT-LIVE-01: budget-vs-actual poll telemetry. The engine runs ONE setInterval PER open
            // position, so each cycle evaluates exactly one position → positions:1. `overruns` (plural —
            // locked CONTEXT schema) is durationMs > the configured pollIntervalMs budget.
            const t0 = performance.now();
            const result = await pollExitStrategy(ctx, dex, tokenAddress, feeTier, buyAmountWei, state);
            const durationMs = performance.now() - t0;
            ctx.log.info(
                {
                    op: 'exit.poll.cycle',
                    token: tokenAddress,
                    positions: 1,
                    durationMs,
                    budgetMs: exitConfig.pollIntervalMs,
                    overruns: durationMs > exitConfig.pollIntervalMs,
                },
                'Exit poll cycle',
            );
            // Finding C: a trigger ENQUEUES on the serial worker and returns 'continue', so the interval
            // stays armed; it is cleared only on a genuine close (the 'exited' seam).
            if (result === 'exited') clear();
        } catch (e) {
            ctx.log.error({ err: e, token: tokenAddress }, 'Exit engine poll error');
        } finally {
            inFlight = false;
        }
    };
}

/** A baseline must be a positive finite price (D-30): a 0, NaN or Infinity probe price is rejected and re-probed. */
function usableBaseline(price: number | null): price is number {
    return price !== null && Number.isFinite(price) && price > 0;
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): with no usable price this poll, the urgency exit still
 * fires on schedule (its sell's floor comes from the separate held-amount sell quote, D-28; with that
 * unusable too, 24-16's no-floor outcome applies). Returns whether it was enqueued.
 */
function urgencyWithoutPrice(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, state: ExitStateData): boolean {
    if (computeUrgencyMultiplier(state.urgencyStartTs, Date.now()) > 0) return false;
    const detail = 'Urgency market sell at 30min deadline | no usable price quote';
    ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
    enqueueExit({ ctx, dex, tokenAddress, feeTier, ref: stateRef(state), reason: 'urgency-market-sell', reasonDetail: detail, monitor: state });
    return true;
}

/** The dust threshold of a position (AUD-EXIT-022): its original amount from exit_state, its decimals. */
async function dustThresholdFor(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    originalTokenAmount: bigint = readOriginalTokenAmount(ref),
): Promise<bigint> {
    return computeDustThreshold(originalTokenAmount, await readPositionDecimals(ctx, tokenAddress, ref));
}

/**
 * Read the position's original token amount from the persisted exit_state row.
 * Returns 0n if the row is absent (the dust threshold then falls back to its
 * decimals-scaled floor — see computeDustThreshold).
 */
function readOriginalTokenAmount(ref: PositionRef): bigint {
    // Plan 24-10 (AUD-BUY-002): an intent-identity position has no exit_state row; its monitor's
    // in-memory state holds the original amount.
    if (ref.kind === 'intent') return liveExitStates.get(positionKey(ref))?.originalTokenAmount ?? 0n;
    try {
        const row = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
        if (row && row.original_token_amount) return BigInt(row.original_token_amount);
    } catch {
        /* fall through to 0n */
    }
    return 0n;
}

// Routine-retry pause registry (D-FAILED-EXIT-KEEP-MONITORING). Keyed
// "chain:token" (lowercased) to line up with the sell-lock / timer-registry /
// nonce-authority conventions. A position lands here once its persisted
// exit_failure_count reaches EXIT_ROUTINE_MAX_FAILURES; while present, ROUTINE
// (trailing-stop / stop-loss / urgency-market-sell) exits are skipped. ANTI-RUG
// exits ALWAYS bypass this set — an emergency exit must be able to fire no matter
// how many routine attempts have failed. A genuine close clears the entry.
const routinePausedPositions = new Set<string>();

function pauseKey(chainName: string, tokenAddress: string): string {
    return `${chainName}:${tokenAddress.toLowerCase()}`;
}

/** True if ROUTINE retries are paused for this position (anti-rug ignores it). */
export function isRoutinePaused(chainName: string, tokenAddress: string): boolean {
    return routinePausedPositions.has(pauseKey(chainName, tokenAddress));
}

/**
 * Test-only (plan 24-27, AUD-EXIT-043): which of a position's in-memory records this process still holds
 * (its monitor state, closed or not; its cached decimals; its non-closing alert streak). Reads only.
 */
export function _positionMemoryForTesting(chainName: string, ref: PositionRef): { monitorState: boolean; decimals: boolean; alertStreak: boolean } {
    return {
        monitorState: liveExitStates.has(positionKey(ref)),
        decimals: positionDecimals.has(positionDecimalsKey(chainName, ref)),
        alertStreak: nonClosingAlerted.has(floorStateKey(chainName, ref)),
    };
}

/** Test-only: clear the routine-pause registry between tests. */
export function _resetRoutinePauseForTesting(): void {
    routinePausedPositions.clear();
    nonClosingAlerted.clear();
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; plan check round 4 diff check): the alert streak of each
 * position (keyed chain:position): the non-closing reasons already alerted since its last usable outcome.
 * handleNonClosingExit alerts a reason only when it is not in the set yet (each distinct reason alerts
 * once, on the first poll of its streak); the streak clears when a sell of the position lands, when the
 * position closes, or when the process restarts (it is in memory, like the routine pause).
 */
const nonClosingAlerted = new Map<string, Set<string>>();

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, D-35, D-06): a wallet nonce-lock error (src/utils/nonceAuthority.ts
 * NonceLockError, recognized by its name) whose code is NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED, and
 * nothing else: the lock wait ended before the acquisition's body ran.
 */
function lockWaitEnded(e: unknown): boolean {
    if (!(e instanceof Error) || e.name !== 'NonceLockError') return false;
    const code = (e as { code?: NonceLockErrorCode }).code;
    return code === 'NONCE_LOCK_WAIT_TIMEOUT' || code === 'NONCE_LOCK_ABORTED';
}

/**
 * Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a sale of the position landed, so its run of failed exits ends: the
 * failure count goes back to 0 (exit_state's counter, or an intent-identity position's in-memory one), and a
 * routine pause the run engaged is lifted (the pause is for consecutive failures; a landed sale shows sells
 * work). Logged when a pause is lifted.
 */
function landedSaleEndsFailures(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    if (ref.kind === 'intent') {
        const pos = intentPositions.get(ref.intentId);
        if (pos) pos.failureCount = 0;
    } else {
        resetExitFailures.run(ref.tradeId);
    }
    if (routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress))) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.routine.unpaused' },
            'A sale of the position landed: its failure count is reset and routine exit retries are resumed',
        );
    }
}

/**
 * Plan 24-27 slice 6 (AUD-EXIT-047): a full exit's private sell escalation ended at one of the shared helper's missed
 * ends (src/utils/txManager.ts PrivateSellResult.missed: the tip ceiling or the affordability bound reached, or the
 * attempt budget run out). Logged every time (op exit.private.missed); alerted once per failure streak (the position's
 * nonClosingAlerted set, key '<routine|anti-rug>:private-miss'), so a private sell that misses on poll after poll
 * does not repeat it; the streak ends when a sale of the position lands or the position closes. The text says what
 * the exit does next (its no-double-sell check and its public fallback sell), never to resubmit by hand.
 */
function privateMissAlert(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    exitReason: FullSellReason,
    missed: NonNullable<PrivateSellResult['missed']>,
): void {
    const streakKey = floorStateKey(ctx.chain.name, ref);
    const alertKey = `${exitReason === 'anti-rug' ? 'anti-rug' : 'routine'}:private-miss`;
    let streak = nonClosingAlerted.get(streakKey);
    if (!streak) {
        streak = new Set<string>();
        nonClosingAlerted.set(streakKey, streak);
    }
    const alertNow = !streak.has(alertKey);
    streak.add(alertKey);
    ctx.log.warn(
        {
            token: tokenAddress,
            reason: exitReason,
            ...positionLogFields(ref),
            cause: missed.cause,
            attempts: missed.attempts,
            alerted: alertNow,
            op: 'exit.private.missed',
        },
        'The private sell was not included: going on to the no-double-sell check and the public fallback',
    );
    if (!alertNow) return;
    const header = exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${exitReason}`;
    const n = missed.attempts;
    const why =
        missed.cause === 'budget'
            ? `its attempt budget ran out after ${n} attempt(s), below the priority-fee ceiling`
            : missed.cause === 'ceiling'
              ? `its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after ${n} attempt(s)`
              : `its bid stopped at what the wallet can afford after ${n} attempt(s)`;
    alertNoWait(
        ctx,
        `${header} private sell not included:* \`${tokenAddress}\` (${positionLabel(ref)}): ${why}. The exit goes on to its no-double-sell check and its public fallback sell; nothing needs to be sent by hand. ` +
            `This alert is not repeated while this position's private sells keep missing. If they miss at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI or MEV_SELL_FALLBACK_ATTEMPTS, or inspect relay inclusion.`,
    );
}

/** A sell of the position landed, or the position closed: its non-closing alert streak ends. */
function forgetNonClosingStreak(chainName: string, ref: PositionRef): void {
    nonClosingAlerted.delete(floorStateKey(chainName, ref));
}

/**
 * GENUINE-close teardown (balanceOf <= dust). Identical to the historical
 * success-path teardown (the CORRECT-close reference): mark sold, clear timers,
 * delete exit_state, unsubscribe anti-rug, and lift any routine pause. Used by
 * BOTH the success path and the catch once balanceOf confirms the position is
 * closed (D-BALANCE-IS-TRUTH).
 */
function teardownGenuineClose(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the position's monitor is marked closed first, so a poll
    // in flight, a queued exit or a detached partial sell of it does nothing from here on.
    markMonitorClosed(ref);
    if (ref.kind === 'intent') {
        teardownIntentClose(ctx, tokenAddress, ref);
        return;
    }
    const tradeId = ref.tradeId;
    // AUD-EXIT-023: the close's two writes (the buy row sold, exit_state deleted) in ONE transaction.
    runInTransaction(() => {
        updateTradeStatus.run('sold', tokenAddress.toLowerCase(), ctx.chain.name);
        deleteExitState.run(tradeId);
    });
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    // Phase 19 / Plan 19-05 — terminate anti-rug subscription ONLY on a genuine
    // full-close (D-TERMINATION applied correctly: the position has CLOSED).
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
}

/**
 * Plan 24-27 Task 3 (AUD-EXIT-040 WR-15, AUD-EXIT-043 IN-10): the close of a trade position whose landed sell
 * of ours left the wallet at or below dust, while that sell is not yet final at the confirmation depth
 * (AUD-EXIT-020, OD-42, D-36): everything teardownGenuineClose does except deleting exit_state, which the
 * sell's finality re-check does at the depth (a reorg restores the position from it).
 */
function beginPendingClose(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    markMonitorClosed(ref);
    updateTradeStatus.run('sold', tokenAddress.toLowerCase(), ctx.chain.name);
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
}

// ---------------------------------------------------------------------------
// Positions monitored under their buy intent (Phase 24 plan 24-10 Task 4, AUD-BUY-002, OD-27, OD-6,
// D-12; review L243@0b6e6a0, plan check rounds 1-2)
//
// A landed buy whose trades row cannot be written (a persistent SQLite fault) is armed under its
// intent identity by src/bot.ts: the exit monitor keeps its state here in memory (no exit_state row),
// anti-rug holds its LP baseline in memory. Every tradeId-keyed step of an exit has an in-memory
// counterpart for such a position: its original amount and exit-failed state live in its monitor
// state and in this registry; the sell rows it produces are attempted as always and kept here as
// well, because a trades-only fault refuses them; its genuine close resolves the buy intent
// closed-before-row through the hook bot.ts registered, which also writes the closed records once
// the trades table accepts them. src/bot.ts rebinds the position to its trade id when the delayed
// trades insert succeeds (rebindExitPosition).
// ---------------------------------------------------------------------------

/** The live state of every monitored position, keyed by positionKey (both identities). */
const liveExitStates = new Map<string, ExitStateData>();

/**
 * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the monitor states whose position was closed (a genuine
 * close, a close pending at the confirmation depth, a reorged-out buy). The mark is on the state object, so
 * it is per monitor: a position restored as held after a reorg is re-armed with a fresh state, which is
 * not marked. A poll in flight across the close, an exit queued by that monitor and a detached partial
 * sell of it check the mark and do nothing for the closed position (no sale, no exit_state write).
 */
const closedMonitors = new WeakSet<ExitStateData>();

/** Mark the position's current monitor closed (AUD-EXIT-023). */
function markMonitorClosed(ref: PositionRef): void {
    const state = liveExitStates.get(positionKey(ref));
    if (state) closedMonitors.add(state);
}

/** True when this monitor's position was closed (AUD-EXIT-023). */
function monitorClosed(state: ExitStateData): boolean {
    return closedMonitors.has(state);
}

/**
 * Persist a monitor's state to exit_state (D-23): a trade position's monitor that is not closed. An
 * intent-identity position keeps its state in memory (plan 24-10); a closed monitor never writes its
 * closed position's row back (AUD-EXIT-023).
 */
function persistMonitorState(state: ExitStateData): void {
    if (stateRef(state).kind === 'trade' && !monitorClosed(state)) upsertExitState.run(serializeExitState(state));
}

/** A sell an intent-identity position produced, kept for its closed records (the row it tried to write). */
export interface IntentSellRecord {
    row: InsertTradeParams;
    /** The trades row id when the insert itself succeeded (the closed-record writer links it), else null. */
    rowId: number | null;
}

interface IntentPosition {
    /** Called once, in the close's synchronous step, with every sell the position produced. */
    onClosed: (sells: IntentSellRecord[]) => void;
    sells: IntentSellRecord[];
    /** The in-memory exit_failure_count (exit_state's counter) of a failed-held exit. */
    failureCount: number;
}

const intentPositions = new Map<number, IntentPosition>();

/**
 * src/bot.ts: a position is now monitored under its intent identity; `onClosed` is its genuine-close
 * hook (cancel the trades-insert retry, resolve the intent closed-before-row, start the closed-record
 * writer), called synchronously from the close.
 */
export function registerIntentPosition(intentId: number, onClosed: (sells: IntentSellRecord[]) => void): void {
    intentPositions.set(intentId, { onClosed, sells: [], failureCount: 0 });
}

/** The live in-memory exit state of a position, if its monitor has one. */
export function liveExitState(ref: PositionRef): ExitStateData | undefined {
    const state = liveExitStates.get(positionKey(ref));
    // AUD-EXIT-023: a closed monitor's state is not live.
    return state !== undefined && !monitorClosed(state) ? state : undefined;
}

/**
 * Move an intent-identity position's exit monitor to its trade id (src/bot.ts, in the same
 * synchronous step that wrote its trades row and seeded its exit_state from this state): the running
 * poll keeps its state object, which from now on persists under the trade id. Returns false when no
 * monitor state is held for `from`.
 */
export function rebindExitPosition(chainName: string, from: PositionRef, tradeId: number): boolean {
    const key = positionKey(from);
    const state = liveExitStates.get(key);
    const to = tradeRef(tradeId);
    if (from.kind === 'intent') intentPositions.delete(from.intentId);
    if (!state) return false;
    state.ref = to;
    state.tradeId = tradeId;
    liveExitStates.delete(key);
    liveExitStates.set(positionKey(to), state);
    // Plan 24-10 Task 8 (AUD-EXIT-018): the poll interval is kept under the position's new key.
    rebindExitMonitor(chainName, key, positionKey(to));
    const decimals = positionDecimals.get(positionDecimalsKey(chainName, from));
    forgetPositionDecimals(chainName, from);
    if (decimals !== undefined) positionDecimals.set(positionDecimalsKey(chainName, to), decimals);
    log.info({ ...positionLogFields(to), from: key, op: 'exit.monitor.rebound' }, 'Exit monitor rebound to its trade row');
    return true;
}

/** Keep a sell of an intent-identity position for its closed records (before its row write is tried). */
function recordIntentSell(ref: PositionRef, row: InsertTradeParams): IntentSellRecord | null {
    if (ref.kind !== 'intent') return null;
    const pos = intentPositions.get(ref.intentId);
    const record: IntentSellRecord = { row, rowId: null };
    pos?.sells.push(record);
    return record;
}

/**
 * The genuine close of an intent-identity position (D-12, plan check round 2): stop its monitoring
 * as any genuine close does, then hand its sells to the hook, which in the same synchronous step
 * cancels the trades-insert retry and resolves the intent landed with reason closed-before-row, so it
 * stops counting as an open buy and no later retry or boot reconciliation can write a pending row.
 */
function teardownIntentClose(ctx: ChainContext, tokenAddress: string, ref: Extract<PositionRef, { kind: 'intent' }>): void {
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
    const pos = intentPositions.get(ref.intentId);
    intentPositions.delete(ref.intentId);
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(ref), sells: pos?.sells.length ?? 0, op: 'exit.close.intent-identity' },
        'Position closed while monitored under its buy intent (no trades row yet): its closed records are written once the trades table accepts them',
    );
    if (!pos) {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.close.intent-unregistered' },
            'Intent-identity position closed with no close hook registered',
        );
        alertNoWait(ctx, `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}) closed, but its buy intent has no close handler; check its records by hand.`);
        return;
    }
    pos.onClosed(pos.sells);
}

/**
 * AUD-TX-012 (OD-54, D-04): stop monitoring a buy that was reorged out of the chain and can no
 * longer land (src/bot.ts buy finality repair): the token's timers are cleared, its exit_state is
 * deleted and its anti-rug registration removed. The trades row is set 'failed' by the caller (D-23:
 * the buy never landed on the canonical chain).
 */
export function stopMonitoringReorgedBuy(ctx: ChainContext, tokenAddress: string, tradeId: number): void {
    markMonitorClosed(tradeRef(tradeId));
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    deleteExitState.run(tradeId);
    unsubscribeAntiRug(ctx.chain.name, tradeRef(tradeId));
    forgetPositionDecimals(ctx.chain.name, tradeRef(tradeId));
    liveExitStates.delete(positionKey(tradeRef(tradeId)));
}

// ---------------------------------------------------------------------------
// The late-bound monitor re-arm (Phase 27 plan 27-10 REFACTOR R1; 27-CONTEXT D-32, 27-PLACEMENT F1)
//
// The monitor enqueues sells, the worker runs them, and four sell-side functions re-arm the monitor
// (restoreHeldAfterReorg, handleNonClosingExit, routinePausedSkip, rearmPollIfHeld): one call group
// that no split into modules can hold without an import cycle. Those paths call the monitor through
// this binding instead, the second such binding after the anti-rug arm (bindAntiRugArm, D-21). The
// monitor code binds its startExitMonitor and resumeExitMonitor with bindExitMonitorArm when it loads
// (its last statement; the exit surface always loads it, so every composition that reaches a sell
// path is bound before any position exists). A bound arm returns the monitor function's own promise,
// so each caller awaits exactly what it awaited before. Unbound, the arm rejects with an Error whose
// code is EXIT_MONITOR_ARM_UNBOUND, which reaches the caller's existing error path; it is never a
// silent no-op.
// ---------------------------------------------------------------------------

/** resumeExitMonitor, as the sell paths' re-arm calls it. */
type ResumeExitMonitorFn = (
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
) => Promise<void>;

/** startExitMonitor, as the reorg restore calls it. */
type StartExitMonitorFn = (
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
    originalTokenAmount: bigint,
    sellTaxBps?: number,
) => Promise<void>;

/** The two monitor entry points the monitor code binds once, when it loads. */
interface ExitMonitorArm {
    resumeExitMonitor: ResumeExitMonitorFn;
    startExitMonitor: StartExitMonitorFn;
}

let boundExitMonitorArm: ExitMonitorArm | undefined;

/** The monitor code binds its startExitMonitor and resumeExitMonitor here once, when it loads. */
function bindExitMonitorArm(arm: ExitMonitorArm): void {
    boundExitMonitorArm = arm;
}

/** The rejection an unbound arm returns (never a silent no-op). */
function exitMonitorArmUnbound(): Promise<never> {
    return Promise.reject(
        Object.assign(
            new Error('EXIT_MONITOR_ARM_UNBOUND: the exit monitor has not bound its startExitMonitor/resumeExitMonitor; the position is NOT re-armed'),
            {
                code: 'EXIT_MONITOR_ARM_UNBOUND',
            },
        ),
    );
}

/** resumeExitMonitor through the bound arm: the bound function's own promise, or the unbound rejection. */
function armResumeExitMonitor(...args: Parameters<ResumeExitMonitorFn>): Promise<void> {
    const arm = boundExitMonitorArm;
    if (!arm) return exitMonitorArmUnbound();
    return arm.resumeExitMonitor(...args);
}

/** startExitMonitor through the bound arm: the bound function's own promise, or the unbound rejection. */
function armStartExitMonitor(...args: Parameters<StartExitMonitorFn>): Promise<void> {
    const arm = boundExitMonitorArm;
    if (!arm) return exitMonitorArmUnbound();
    return arm.startExitMonitor(...args);
}

// ---------------------------------------------------------------------------
// Reorged-out sells (Phase 24 plan 24-05, AUD-TX-031, OD-54, D-04; operator rulings
// REORG-REVIEW-01)
//
// A sell of ours that the depth re-check found reorged out did not happen on the canonical chain,
// so its trade row (sell or partial_sell) must not stay in trades, where every money reader
// (src/utils/db.ts getPnL, getTotalExposure, getDailyRealizedLoss, getPnLChartData;
// src/riskManager.ts exposureByChain) counts it as a sale whatever its status. The operator ruled
// (REORG-REVIEW-01, "Remove the row") that the row is removed, its full contents kept in a log line
// and the alert, instead of being marked 'failed' (D-23 keeps 'failed' for buys that never landed);
// this overrides 24-05-PLAN.md's "the sell row it wrote stays and is annotated, never deleted" for
// reorged-out sells. A reorged-out transaction returns to the pool, so the row is removed only once
// the sell can no longer land: a Flashbots bundle once the head is at or past its last target block
// (every block it targets exists), any route once the wallet's nonce was taken by another
// transaction, a public transaction once its swap deadline passed. Until 24-17 adds exit_attempts,
// the log line and the alert are the only record of the attempted sale.
// ---------------------------------------------------------------------------

/** The swap deadline the private and partial sell builders sign, in seconds after the build. */
const SELL_TX_DEADLINE_SEC = 60;
/** The swap deadline the public-mempool fallback sell signs, in seconds after the build. */
const PUBLIC_SELL_DEADLINE_SEC = 600;
/** The longest a reorged-out sell is watched (a backstop far above every swap deadline). */
const SELL_REORG_WATCH_MAX_MS = 60 * 60_000;

type ReorgedSellState = 'landed' | 'can-land' | 'cannot-land';

/**
 * Whether a sell the depth re-check reported reorged out can still land, read from chain truth: a
 * status-1 receipt of its hash means it landed again; a nonce used by another transaction, a head
 * at or past a bundle's last target block or a passed swap deadline means it can no longer land.
 * `deadlineSec` is an upper bound of the sell's signed swap deadline.
 */
async function reorgedSellState(ctx: ChainContext, outcome: FinalityOutcome, info: InclusionInfo, deadlineSec: number): Promise<ReorgedSellState> {
    const receipt = await ctx.httpProvider.getTransactionReceipt(info.hash);
    if (receipt && receipt.status === 1) return 'landed';
    if (outcome.kind === 'reorged-out' && outcome.nonceConsumedByOther) return 'cannot-land';
    const nonce = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
    if (nonce > info.submittedNonce) return 'cannot-land';
    if (info.lastTargetBlock !== null) {
        const head = await ctx.httpProvider.getBlockNumber();
        return head >= info.lastTargetBlock ? 'cannot-land' : 'can-land';
    }
    return Math.floor(Date.now() / 1000) > deadlineSec ? 'cannot-land' : 'can-land';
}

/** Re-read {@link reorgedSellState} once per block until the sell landed again or can no longer land. */
async function settleReorgedSell(ctx: ChainContext, outcome: FinalityOutcome, info: InclusionInfo, deadlineSec: number): Promise<'landed' | 'cannot-land'> {
    const end = Date.now() + SELL_REORG_WATCH_MAX_MS;
    for (;;) {
        const state = await reorgedSellState(ctx, outcome, info, deadlineSec);
        if (state !== 'can-land') return state;
        if (Date.now() >= end) return 'cannot-land';
        await new Promise<void>((resolve) => setTimeout(resolve, ctx.chain.blockTimeMs ?? 12_000));
    }
}

/**
 * Read the sell-side row a reorged-out sell wrote, by its exact id, for removal: every column, or
 * null (logged and alerted) when the row is gone, is not a sell or partial_sell, or is referenced as
 * a position by exit_state or lp_baseline (both keyed by the buy row; a sell row is never one), so
 * nothing can be left pointing at a removed id.
 */
async function sellRowForRemoval(ctx: ChainContext, rowId: number): Promise<Record<string, unknown> | null> {
    const row = getTradeById.get(rowId) as Record<string, unknown> | undefined;
    let refusal: string | null = null;
    if (!row) refusal = 'no such trade row';
    else if (row.action !== 'sell' && row.action !== 'partial_sell') refusal = `the row is a ${String(row.action)} row, not a sell`;
    else if (getExitState.get(rowId) || getLpBaseline.get(rowId)) refusal = 'the row id is referenced by exit_state or lp_baseline';
    if (refusal === null) return row!;
    ctx.log.error({ rowId, refusal, row: row ?? null, op: 'exit.sell.reorged-row-kept' }, 'Reorged-out sell: its trade row is not removed');
    alertNoWait(ctx, `*[REORG]* a reorged-out sell's trade row ${rowId} was NOT removed (${refusal}); inspect the trades table by hand.`);
    return null;
}

/** The removal note an alert carries: the row's every column, inline (Markdown code keeps it literal). */
function removedRowText(row: Record<string, unknown>): string {
    return `its trade row ${String(row.id)} is removed: \`${JSON.stringify(row)}\``;
}

/** Log every column of the row, then (after the caller's alert named it) delete it by its exact id. */
function logRemovedSellRow(ctx: ChainContext, row: Record<string, unknown>, why: string, hash: string): void {
    ctx.log.error(
        { rowId: row.id, row, hash, why, op: 'exit.sell.reorged-row-removed' },
        'Reorged-out sell can no longer land: its trade row is removed (every column in row)',
    );
}

function deleteRemovedSellRow(ctx: ChainContext, row: Record<string, unknown>): void {
    const res = deleteTradeById.run(row.id);
    if (res.changes !== 1)
        ctx.log.error(
            { rowId: row.id, changes: res.changes, op: 'exit.sell.reorged-row-delete-mismatch' },
            'Reorged-out sell row delete did not remove exactly one row',
        );
}

/**
 * AUD-TX-012 (OD-54, D-04; review L129@0b6e6a0): a sell (or the close it caused) was reorged out of
 * the chain and the wallet still holds the position, so restore it as held: the buy row back to
 * 'pending' (D-23), exit_state re-seeded from its last stored values (`saved`, the row read before
 * the teardown) or re-baselined at the current price if none was kept, the exit monitor and anti-rug
 * re-armed, and one alert (op exit.sell.reorged-restored). It never takes the nonce lock. The
 * in-memory watch that calls it does not survive a restart; the durable records that replace it at
 * boot are 24-10's buy intents and 24-17's exit attempts.
 */
export async function restoreHeldAfterReorg(ctx: ChainContext, tradeId: number, reason: string, saved?: ExitStateRow, alertNote = ''): Promise<void> {
    // AUD-TX-031: `alertNote` is appended to the one alert this sends (the reorged-out sell's row
    // removal, which the caller performs only after this alert), so a restore still sends one alert.
    const note = alertNote ? ` ${alertNote}` : '';
    const row = getTradeById.get(tradeId) as { token: string; dex_name: string | null; pool_type: string | null; fee_tier: number | null } | undefined;
    if (!row) {
        ctx.log.error({ tradeId, reason, op: 'exit.sell.reorged-restore-failed' }, 'Reorg restore: no trade row for this position');
        alertNoWait(ctx, `*[REORG]* a sell of trade ${tradeId} was reorged out, but its trade row is missing; inspect the position by hand.${note}`);
        return;
    }
    const tokenAddress = row.token;
    const feeTier = row.pool_type === 'v3' ? row.fee_tier : null;
    const poolType = row.pool_type ?? 'v2';
    // Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the stored DEX only, never the first of its type.
    const dex = storedPositionDex(ctx, { dex_name: row.dex_name, pool_type: poolType });
    updateTradeStatusById.run('pending', tradeId);
    if (!dex) {
        ctx.log.error(
            { tradeId, reason, dexName: row.dex_name, op: 'exit.sell.reorged-restore-failed' },
            'Reorg restore: the position DEX is missing or not configured on this chain',
        );
        positionDexUnresolved(ctx, { tradeId, token: tokenAddress, dexName: row.dex_name, poolType, where: 'reorg restore' });
        alertNoWait(
            ctx,
            `*[REORG]* ${tokenAddress} sell was reorged out and the wallet still holds the position; it is recorded pending again, but its DEX is not configured, so it is NOT monitored. Inspect it by hand.${note}`,
        );
        return;
    }
    // exit_state: re-seed from its last stored values, or re-baseline when none was kept.
    if (!getExitState.get(tradeId) && saved) upsertExitState.run(serializeExitState(deserializeExitState(saved)));
    if (getExitState.get(tradeId)) {
        if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(tradeRef(tradeId))))
            await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, tradeRef(tradeId));
    } else {
        const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        await armStartExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, tradeRef(tradeId), held);
    }
    // Anti-rug: re-register from the position's LP baseline (kept across the teardown).
    const lp = getLpBaseline.get(tradeId) as { pair_or_pool_address?: string } | undefined;
    let antiRug = false;
    // 25-REVIEW IN-07/IN-90 (OD-78, D-14): why anti-rug is not re-armed, for the alert. With a baseline,
    // a failed re-registration (ANTIRUG_ARM_UNBOUND included) names the caught error's code, or its
    // message when it has none, escaped for the alert's legacy Markdown.
    let antiRugWhy = 'no LP baseline';
    if (lp?.pair_or_pool_address) {
        try {
            await armAntiRugPosition(ctx, dex, tokenAddress, lp.pair_or_pool_address, tradeRef(tradeId), feeTier);
            antiRug = true;
        } catch (err) {
            const code = (err as { code?: unknown } | null)?.code;
            const cause = typeof code === 'string' && code !== '' ? code : err instanceof Error ? err.message : String(err);
            antiRugWhy = `re-registration failed: ${escapeTelegramMarkdown(cause)}`;
            ctx.log.error({ err, tradeId, op: 'exit.sell.reorged-restore-antirug-failed' }, 'Reorg restore: anti-rug re-registration failed');
        }
    }
    ctx.log.warn(
        { token: tokenAddress, tradeId, reason, antiRug, op: 'exit.sell.reorged-restored' },
        'Sell reorged out: the still-held position is restored (pending, exit monitor and anti-rug re-armed)',
    );
    alertNoWait(
        ctx,
        `*[REORG]* ${tokenAddress} sell was reorged out of the chain and the wallet still holds the position: restored as held (pending), exit monitor re-armed, anti-rug ${antiRug ? 're-armed' : `NOT re-armed (${antiRugWhy}; inspect by hand)`}.${note}`,
    );
}

/**
 * Plan 24-10 Task 4 (AUD-BUY-002, D-12): the reorg repair of a sell. A trade position is restored as
 * held (restoreHeldAfterReorg). A position monitored under its buy intent has no trades row to
 * restore, so the operator is told to inspect it by hand (its monitor and anti-rug registration were
 * not torn down by an intent close, which waits for nothing).
 */
async function restoreHeldOrAlert(
    ctx: ChainContext,
    ref: PositionRef,
    tokenAddress: string,
    reason: string,
    saved?: ExitStateRow,
    alertNote = '',
): Promise<void> {
    if (ref.kind === 'trade') {
        await restoreHeldAfterReorg(ctx, ref.tradeId, reason, saved, alertNote);
        return;
    }
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), reason, op: 'exit.sell.reorged-intent-position' },
        'A sell of a position monitored under its buy intent was reorged out: no trades row to restore; inspect by hand',
    );
    alertNoWait(
        ctx,
        `*[REORG]* ${tokenAddress} (${positionLabel(ref)}): a sell was reorged out (${reason}) while the position had no trades row; inspect the position by hand.${alertNote ? ' ' + alertNote : ''}`,
    );
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-57 for the takeover cancel): why a full sell ended
 * without closing the position. Each value is one distinct alert reason of a streak.
 */
export type NonClosingReason =
    | 'unknown-dex'
    | 'no-floor'
    // Plan 24-27 Task 2 (AUD-EXIT-030, D-250): the V2 public fallback refused for want of a floor.
    | 'v2-fallback-no-floor'
    | 'v3-fallback-no-floor'
    | 'private-inconclusive'
    | 'still-held-after-sell'
    | 'lock-wait-ended'
    | 'preempted-by-antirug'
    | 'exit-error'
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's enumerated no-signature outcomes.
    | 'budget-expired'
    | 'no-sell-quote';

/** The position an exit outcome is about (what the re-arm and the records need). */
interface NonClosingPosition {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    ref: PositionRef;
}

interface NonClosingOpts {
    /**
     * Whether this outcome is a failed exit. Default true (D-35: saved exit_failed_held, counted, alerted,
     * routine-paused at EXIT_ROUTINE_MAX_FAILURES). False exactly for the enumerated no-signature outcomes
     * reached with the attempt's signedAny flag false (the pre-send no-floor, a lock wait that ended
     * NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED before anything was signed) and for the takeover
     * cancel (preempted-by-antirug, D-57), and for a landed sale that left the position held
     * (still-held-after-sell, plan 24-27 AUD-EXIT-036: a sale landed, so not a failed exit; its caller sends
     * its alert): no exit_failed_held, no count, never the routine pause, no alert of its own.
     * executeFullSell picks it by name; no call site picks it by hand.
     */
    countsAsFailure?: boolean;
    /** The balance already re-read by the caller (-1n: the read failed, assumed held); read here when absent. */
    heldBalance?: bigint;
    /**
     * The caller already judged `heldBalance` above dust (its own dust check, with its fail-safe on a
     * failed decimals read, AUD-EXIT-022): it is not judged again here.
     */
    heldAboveDust?: boolean;
    /** What the alert adds after the reason (an error message, the DEX, the cause of a refused floor). */
    detail?: string;
}

/** The truthful alert of a counted non-closing outcome (sent once per reason per streak). */
function nonClosingAlertText(
    tokenAddress: string,
    exitReason: FullSellReason,
    why: NonClosingReason,
    held: bigint,
    failureCount: number,
    detail: string | undefined,
): string {
    const header = exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${exitReason}`;
    const kept = `The position is STILL HELD (balance ${held < 0n ? 'unknown, assumed held' : held.toString()}); anti-rug protection is kept and the poll timer is armed (failure ${failureCount}/${routineMaxFailures()}); this alert is not repeated while the same reason recurs.`;
    const d = detail ? ` (${detail})` : '';
    switch (why) {
        case 'unknown-dex':
            return `${header} exit not built:* \`${tokenAddress}\`: unknown DEX or fee tier${d}; no sell can be built for it. ${kept} Inspect the position.`;
        case 'v2-fallback-no-floor':
            return `${header} public fallback not sent:* \`${tokenAddress}\`: the private sell did not land and the V2 public fallback has no usable floor (a public sell is never sent at amountOutMin 0)${d}. ${kept}`;
        case 'v3-fallback-no-floor':
            return `${header} public fallback not sent:* \`${tokenAddress}\`: the private sell did not land and the V3 public fallback has no usable quote for its floor${d}. ${kept}`;
        case 'no-floor':
            return `${header} sell not sent:* \`${tokenAddress}\`: no usable floor after an exit-time approval${d}. ${kept}`;
        case 'private-inconclusive':
            return `${header} exit inconclusive:* \`${tokenAddress}\`: the private sell's inclusion could not be proven either way, so no public sell was sent (a double sell is avoided). ${kept}`;
        case 'still-held-after-sell':
            return `${header} sell left tokens:* \`${tokenAddress}\`: a sell landed but the wallet still holds more than dust. ${kept}`;
        case 'lock-wait-ended':
            return `${header} exit not sent:* \`${tokenAddress}\`: its wallet lock wait ended after part of the exit was signed${d}. ${kept}`;
        case 'preempted-by-antirug':
            return `${header} exit cancelled:* \`${tokenAddress}\`: an anti-rug op took its nonce over. ${kept}`;
        case 'exit-error':
            return `${exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT] sell failed:*' : `*${exitReason} sell failed:*`} \`${tokenAddress}\`${d}. ${kept}`;
        case 'budget-expired':
            return `${header} sell stopped:* \`${tokenAddress}\`: the dashboard sell's budget expired after part of the exit was signed${d}. ${kept}`;
        case 'no-sell-quote':
            return `${header} sell not sent:* \`${tokenAddress}\`: no usable sell quote for its floor after part of the exit was signed${d}. ${kept}`;
    }
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35, D-23; D-57 and D-58 for the takeover cancel): the ONE
 * handling of every full-sell outcome that does not close the position (an unknown DEX or fee tier, a
 * V3 private miss whose public fallback had no floor, the pre-send no-floor, an inconclusive private
 * inclusion, a sell that left tokens, a lock wait that ended, the takeover cancel, an exception). It
 * re-reads the balance (balance-is-truth): at or below dust the position is closed and torn down as a
 * genuine close. Above it the position stays `pending` (D-23) and its monitor is re-armed when a caller
 * (the anti-rug dispatch, the dashboard) cleared it; anti-rug stays registered.
 *
 * A counted outcome (countsAsFailure, default true) is a failed exit: exit_status 'exit_failed_held' and
 * exit_failure_count + 1 (markExitFailedHeld; an intent-identity position counts in memory), the routine
 * pause engaged once the count reaches EXIT_ROUTINE_MAX_FAILURES for a reason other than anti-rug (with
 * its one alert, when it engages), and one truthful alert naming the reason, sent only when the reason
 * is new to the position's streak (no outcome alerts on every poll; repeats log exit.failed.held only).
 * An uncounted outcome writes nothing, counts nothing, never pauses and sends no alert of its own (the
 * no-floor and lock-timeout outcomes have their own, and the settle sent the takeover's).
 * Returns 'closed' when the re-read balance closed the position, else 'held'.
 */
async function handleNonClosingExit(
    ctx: ChainContext,
    p: NonClosingPosition,
    exitReason: FullSellReason,
    why: NonClosingReason,
    opts: NonClosingOpts = {},
): Promise<'closed' | 'held'> {
    const { dex, tokenAddress, feeTier, ref } = p;
    const countsAsFailure = opts.countsAsFailure ?? true;
    let held: bigint;
    if (opts.heldBalance !== undefined) {
        held = opts.heldBalance;
    } else {
        try {
            held = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        } catch (balErr) {
            ctx.log.error(
                { err: balErr, token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.balance-refetch-failed' },
                'Could not re-read balanceOf after a non-closing exit: failing safe to KEEP monitoring (never strip protection on an unknown balance)',
            );
            held = -1n;
        }
    }
    if (opts.heldAboveDust !== true && held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.nonclosing.closed' },
            'Non-closing exit outcome, but the re-read balance is at or below dust: a genuine close',
        );
        teardownGenuineClose(ctx, tokenAddress, ref);
        return 'closed';
    }

    if (!countsAsFailure) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.nonclosing.uncounted' },
            'Exit ended without closing the position and without a failed exit (nothing of the attempt was signed, a takeover cancelled it, or a landed sale left tokens): no failure recorded; the position stays pending and armed',
        );
        if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
            ctx.log.info(
                { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
                'Re-arming the routine poll timer for a still-held position',
            );
            await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
        }
        return 'held';
    }

    // Persist the distinct lifecycle status + increment the consecutive-failure counter (DB v7). The
    // exit_state row survives, so a restart resumes the position. Plan 24-10 (AUD-BUY-002, D-12): an
    // intent-identity position has no exit_state row; its counter is kept in memory (intentPositions).
    let failureCount = 0;
    if (ref.kind === 'intent') {
        const pos = intentPositions.get(ref.intentId);
        if (pos) failureCount = ++pos.failureCount;
    } else {
        markExitFailedHeld.run(ref.tradeId);
        try {
            const row = getExitState.get(ref.tradeId) as (ExitStateRow & { exit_failure_count?: number }) | undefined;
            failureCount = row?.exit_failure_count ?? 0;
        } catch {
            /* leave 0: still monitored, just not paused yet */
        }
    }

    const streakKey = floorStateKey(ctx.chain.name, ref);
    const alertKey = `${exitReason === 'anti-rug' ? 'anti-rug' : 'routine'}:${why}`;
    let streak = nonClosingAlerted.get(streakKey);
    if (!streak) {
        streak = new Set<string>();
        nonClosingAlerted.set(streakKey, streak);
    }
    const alertNow = !streak.has(alertKey);
    streak.add(alertKey);
    ctx.log.error(
        {
            token: tokenAddress,
            reason: exitReason,
            why,
            ...positionLogFields(ref),
            heldBalance: held.toString(),
            failureCount,
            alerted: alertNow,
            detail: opts.detail,
            op: 'exit.failed.held',
        },
        'Exit FAILED on a STILL-HELD position — keeping anti-rug + the poll timer (balance-is-truth)',
    );

    // RE-ARM the routine poll timer if it was cleared (the anti-rug dispatch and the dashboard clear it
    // before the sell). A routine poll's own interval was never cleared, so it is not armed twice.
    if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
        ctx.log.info(
            { token: tokenAddress, reason: exitReason, why, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
            'Re-arming the routine poll timer for a still-held position (was cleared before the exit)',
        );
        await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
    }

    if (alertNow) alertNoWait(ctx, nonClosingAlertText(tokenAddress, exitReason, why, held, failureCount, opts.detail));

    // Bounded ROUTINE retries (D-FAILED-EXIT-KEEP-MONITORING). Anti-rug NEVER pauses. The pause engages
    // once, with its one alert, when the counted failure that reaches the ceiling arrives.
    const key = pauseKey(ctx.chain.name, tokenAddress);
    if (exitReason !== 'anti-rug' && failureCount >= routineMaxFailures() && !routinePausedPositions.has(key)) {
        routinePausedPositions.add(key);
        ctx.log.fatal(
            {
                token: tokenAddress,
                reason: exitReason,
                why,
                ...positionLogFields(ref),
                failureCount,
                max: routineMaxFailures(),
                op: 'exit.failed.held.routine-paused',
            },
            'ROUTINE exit retries PAUSED after consecutive failures — anti-rug emergency exits still fire',
        );
        alertNoWait(
            ctx,
            `*[EXIT ROUTINE PAUSED]* ${exitReason}: ${failureCount} consecutive failed exits on a still-held position. ` +
                `Routine retries are PAUSED to stop burning gas; anti-rug emergency exits STILL fire. ` +
                `Remediation: inspect the position (sell-reverting? honeypot?) and resume manually.`,
        );
    }
    return 'held';
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; plan check round 4 diff check): a routine exit of a
 * position whose routine exits are already paused. Not a new failure (the counted failure that engaged
 * the pause wrote exit_failed_held and sent the pause alert): the balance is re-read (at or below dust
 * it is a genuine close, torn down as today), the monitor and anti-rug stay armed, and it logs
 * exit.routine.paused-skip at info; no write, no exit_failure_count increment, no alert.
 */
async function routinePausedSkip(ctx: ChainContext, p: NonClosingPosition, reason: FullSellReason): Promise<void> {
    const { dex, tokenAddress, feeTier, ref } = p;
    let held = -1n;
    try {
        held = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.routine.paused-balance-failed' },
            'Could not read the balance of a paused position; keeping it armed (fail safe)',
        );
    }
    if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
        ctx.log.info(
            { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.routine.paused-closed' },
            'Paused position: the re-read balance is at or below dust, a genuine close',
        );
        teardownGenuineClose(ctx, tokenAddress, ref);
        return;
    }
    if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) {
        await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
    }
    ctx.log.info(
        { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: held.toString(), op: 'exit.routine.paused-skip' },
        'Routine exit retries are paused for this position — skipping submit (anti-rug would still fire)',
    );
}

/**
 * Submit the PRIVATE-escalation sell leg under the per-wallet nonce authority.
 *
 * D-NONCE-AUTHORITY-ALL (Phase 21.2 Finding C): EVERY signing site must serialize
 * on `withNonceLock`. The CR-01 deadlock fix (21.2-12) removed the ExitWorker's
 * OUTER lock on the explicit premise that each signing site inside executeFullSell
 * is INDIVIDUALLY wrapped (see the worker comment near line 1158) — but the
 * private-sell submission at the inclusion-ladder step (1) was the one site never
 * wrapped, so a concurrent same-wallet buy (locked via bot.ts `submitBuyTx` /
 * `escalatePrivateBuy`) and this sell (unlocked) could both fetch
 * getTransactionCount('latest') and sign against ONE nonce — the cross-submit
 * collision the lock exists to close (v6.17 milestone audit INT-NONCE-SELL).
 *
 * This seam is that wrap — the exact mirror of the buy seam `submitBuyTx`
 * (bot.ts:558 wraps `escalatePrivateBuy` identically). It is single-level and
 * non-nested: the approvals earlier in executeFullSell acquire+RELEASE their own
 * `withNonceLock` before this runs, and the ExitWorker deliberately adds no outer
 * lock, so this acquisition is NON-reentrant and deadlock-safe (it does NOT
 * reintroduce the CR-01 re-entrant deadlock). Exported so the REAL withNonceLock
 * boundary is regression-testable (sellNonceLock.test.ts), mirroring
 * buyNonceLock.test.ts.
 */
export function submitPrivateSell(
    ctx: ChainContext,
    txBuilder: () => Promise<TransactionRequest>,
    attempts: number,
    gasMultiplier?: number,
    onFinality?: FinalityHandler,
    lockOpts: NonceLockOptions = {},
    upgrade?: PrivateSellUpgrade,
    leg: 'sell' | 'antirug-sell' = 'sell',
    onSigned?: BroadcastHandle['onSigned'],
    onTakeover?: (priorHashes: readonly string[]) => void,
    afterMiss?: (missed: PrivateSellResult) => Promise<void>,
): Promise<PrivateSellResult> {
    return withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // Plan 24-12 Task 10 (D-57, D-58; plan check round 3): the takeover grant first, whatever the
            // call-time reason (24-05's ticket.promote() can rename this queued routine waiter antirug.sell):
            // the first attempt then signs on the lent nonce at the takeover bid.
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            let takeoverFirst: TakeoverInput | undefined = takeover !== null ? takeoverInput(takeover) : undefined;
            // Plan 24-17 Task 10 (D-57): the taker's exit attempt records the stuck hashes it races (contested).
            if (takeoverFirst !== undefined) onTakeover?.(takeoverFirst.priorHashes);
            // AUD-EXIT-014 (OD-45, D-03): a routine exit upgraded by an anti-rug exit of the same token
            // switches to the anti-rug attempt budget and gas multiplier: at once when the upgrade came
            // before this body's first attempt, else at the attempt boundary where the escalation ends
            // (EscalationUpgradedError, once that attempt can no longer land), under this same lock hold.
            let antiRug = upgrade?.ticket.promoted === true;
            for (;;) {
                if (antiRug) upgrade?.onAntiRugAttempt();
                const result = await escalatePrivateSell(
                    txBuilder,
                    ctx,
                    antiRug && upgrade ? upgrade.antiRug().attempts : attempts,
                    antiRug && upgrade ? upgrade.antiRug().gasMultiplier : gasMultiplier,
                    onFinality,
                    upgrade && !antiRug ? () => upgrade.ticket.promoted : undefined,
                    // AUD-TX-010 (OD-55, D-17): an upgraded routine exit sells on the anti-rug leg.
                    // D-57: a takeover sells on the anti-rug leg (its bid is held under the anti-rug ceilings).
                    antiRug && upgrade ? 'antirug-sell' : takeoverFirst !== undefined ? 'antirug-sell' : leg,
                    takeoverFirst,
                    onSigned,
                );
                takeoverFirst = undefined;
                if (!result.upgraded || antiRug) {
                    // Plan 24-27 Task 4 (AUD-EXIT-034, CR-09): the caller's no-double-sell guard (its reconcile of the
                    // last attempt and its balance re-read) runs under this same lock hold, so no other op of the
                    // wallet can sign at the nonce the missed attempt left free while the guard decides.
                    if (!result.landed) await afterMiss?.(result);
                    return result;
                }
                antiRug = true;
            }
        },
        lockOpts,
    );
}

/** A routine full exit's upgrade hook for {@link submitPrivateSell} (AUD-EXIT-014). */
export interface PrivateSellUpgrade {
    ticket: NonceLockTicket;
    /** The anti-rug settings the exit switches to once upgraded (read only then). */
    antiRug: () => { attempts: number; gasMultiplier?: number };
    /** Called when an escalation with anti-rug settings starts. */
    onAntiRugAttempt(): void;
}

/**
 * Execute a full sell of remaining token balance.
 * Per D-05: sell entire remaining balance after partial sells.
 *
 * Phase 21.2 / Finding A inclusion ladder (D-EXIT-INCLUSION + D-FALLBACK-TRIGGER +
 * D-FALLBACK-NO-DOUBLE-SELL): the exit (1) escalates PRIVATELY with the independent
 * sell-leg ceiling (reason-aware attempts), (2) runs the no-double-sell guard
 * (reconcileInclusion on the last private attempt + a re-fetched balanceOf) if not
 * landed, then (3) falls back to a guaranteed nonce-locked public-mempool sell.
 * The public fallback is an ENGINE PATH, not a bypass flag (D-ROLLBACK).
 *
 * Phase 21.2 / Finding D balance-truth teardown (D-FAILED-EXIT-KEEP-MONITORING +
 * D-BALANCE-IS-TRUTH + D-PERSIST-FAILED-HELD): on BOTH the success path AND the
 * catch the teardown decision is gated on a RE-FETCHED balanceOf. balanceOf <=
 * dust → genuine close (teardownGenuineClose). balanceOf > dust → still held
 * (handleNonClosingExit, plan 24-17 Task 5: KEEP anti-rug + re-arm the poll timer + persist
 * exit_failed_held; bounded routine retries, anti-rug always fires).
 */
export async function executeFullSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    reason: FullSellReason,
    ref: PositionRef,
    reasonDetail: string,
    opts: { signal?: AbortSignal; monitor?: ExitStateData; report?: FullSellReport; budget?: ExitBudget } = {},
): Promise<boolean> {
    const report = opts.report;
    const budget = opts.budget;
    // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the caller's give-up signal (the anti-rug
    // dispatch's watchdog, src/anti-rug/exitTrigger.ts; the exit worker's watchdog,
    // src/utils/exitWatchdog.ts) goes to every wallet nonce-lock acquire of this exit: the approval
    // wraps, the private sell and the public fallback. A caller that gave up has its queued acquire
    // removed at once, so this exit never signs after it. AUD-EXIT-014 (OD-45, D-03): every
    // acquisition of this exit run also carries the run's ticket, which an anti-rug exit of the same
    // token promotes (requestAntiRugUpgrade).
    const ticket = createNonceLockTicket();
    // Plan 24-28 Task 1 (AUD-API-030, IN-41): the dashboard job reads from the run's ticket whether this exit waits for
    // the wallet at any of its acquisitions.
    budget?.attachTicket(ticket);
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget is checked at the start of every locked
    // body of this exit (withNonceLock's atBody, after the grant and before the body's own first statement): a
    // swap or fallback-sell body starts the clock if no approval did, then checks it; an approval body checks it
    // once started (its clock starts only right before an approval is signed, ensureApproval's beforeSign).
    const atBody =
        budget === undefined
            ? undefined
            : (op: string): void => {
                  budget.enter();
                  if (op.endsWith('approve')) {
                      if (budget.startedAt !== null) budget.check();
                      return;
                  }
                  budget.begin('sell-acquisition');
                  budget.check();
              };
    const lockOpts: NonceLockOptions = { signal: opts.signal, ticket, ...(atBody === undefined ? {} : { atBody }) };
    // An anti-rug exit's own run cannot be upgraded (no ticket on its sell-lock entry), so a second
    // anti-rug dispatch of the token while it runs is refused as before (AUD-ANTIRUG-003's claim).
    if (!tryAcquireSellLock(ctx.chain.name, tokenAddress, { ticket: reason === 'anti-rug' ? undefined : ticket, holder: reason })) {
        // AUD-EXIT-014 (OD-45, D-03; AC-40): an anti-rug exit is no longer refused while a routine
        // exit of the same token holds the sell lock. It upgrades that exit (anti-rug settings,
        // priority lane, a partial sell yields) and reports the POSITION's result: the in-flight exit
        // hands it the sell lock when it ends, and the handoff re-reads the balance and sells any
        // remainder with a full anti-rug sell unless the in-flight exit already made an anti-rug
        // attempt. It waits inside this dispatch's watchdog (opts.signal); a watchdog abort cancels
        // the handoff, and the in-flight exit keeps the position monitored.
        if (reason === 'anti-rug') {
            const upgraded = requestAntiRugUpgrade(
                ctx.chain.name,
                tokenAddress,
                (h) => antiRugHandoff(ctx, dex, tokenAddress, feeTier, ref, reasonDetail, h, lockOpts),
                opts.signal,
            );
            if (upgraded !== null) {
                ctx.log.info(
                    { token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.antirug.upgraded-inflight' },
                    "Anti-rug exit upgraded the in-flight exit of the same token; waiting for the position's result",
                );
                const done = await upgraded;
                if (report) Object.assign(report, { sold: done, reason: done ? null : 'the in-flight exit it upgraded left the position held' });
                return done;
            }
        }
        const holder = sellLockHolder(ctx.chain.name, tokenAddress) ?? 'another';
        ctx.log.info({ token: tokenAddress, reason, holder, op: 'exit.sell-lock.held' }, 'Another exit already handling token, skipping');
        // Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): a caller that cleared the token's poll first (the dashboard
        // force-sell, Emergency Sell All) gets it re-armed when the position is still held. Not while a partial
        // sell holds the lock: a monitor armed now would load the stored tiers without the one in flight and
        // could sell that tier again; the partial sell re-arms the poll itself when it ends.
        if (reason !== 'anti-rug' && holder !== 'partial-sell') await rearmPollOrAlert(ctx, dex, tokenAddress, feeTier, ref);
        if (report) Object.assign(report, { sold: false, reason: `sell lock held by the ${holder} exit` });
        return false;
    }
    try {
        // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): an exit queued by a monitor whose position was closed
        // before it ran does nothing (checked with the sell lock held, so no close of the token runs meanwhile):
        // no balance read, no sale, no write. A re-entry into the token is never sold under the closed trade.
        if (opts.monitor !== undefined && monitorClosed(opts.monitor)) {
            ctx.log.info(
                { token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.queued.closed-skip' },
                'Queued exit dropped: its position was closed after it was queued',
            );
            if (report) Object.assign(report, { sold: false, reason: 'position already closed' });
            return false;
        }
        // Finding D bounded-routine-retry gate (D-FAILED-EXIT-KEEP-MONITORING): a position whose routine
        // retries are PAUSED (EXIT_ROUTINE_MAX_FAILURES consecutive failures) submits no ROUTINE exit (no
        // more gas burn); ANTI-RUG exits ALWAYS bypass the pause. Plan 24-17 Task 5 (AUD-EXIT-007, OD-40,
        // D-35): the refusal re-reads the balance (a balance at or below dust is a genuine close, torn
        // down) and keeps the monitor armed, with no failure write, no count and no alert
        // (routinePausedSkip). It runs with the token's sell lock held, so its teardown can never race an
        // in-flight exit of the token (whose close waits for the confirmation depth, AUD-EXIT-020).
        // Plan 24-18 Task 4 (AUD-EXIT-008, OD-41, D-47): an operator sell (dashboard force-sell, Emergency Sell
        // All) bypasses the pause too: the pause alert tells the operator to act manually, and this is the act.
        if (reason !== 'anti-rug' && !isOperatorSellReason(reason) && isRoutinePaused(ctx.chain.name, tokenAddress)) {
            await routinePausedSkip(ctx, { dex, tokenAddress, feeTier, ref }, reason);
            if (report) Object.assign(report, { sold: false, reason: 'routine retries paused' });
            return false;
        }
        const done = await fullSellLocked(ctx, dex, tokenAddress, feeTier, reason, ref, reasonDetail, lockOpts, report, budget);
        if (report && done) Object.assign(report, { sold: true, reason: null });
        else if (report && report.sold === null) Object.assign(report, { sold: false, reason: report.reason ?? 'not sold (see the log)' });
        return done;
    } finally {
        const released: SellLockRelease = releaseSellLock(ctx.chain.name, tokenAddress);
        // AUD-TX-032 (OD-45, D-03, D-93): the run has made its last acquisition, so its wallet hold
        // ends. When the sell lock went straight to a waiting anti-rug dispatch, the hold passes with
        // it: antiRugHandoff ends it after its own sell, so no routine waiter runs in between.
        if (released !== 'handed-off') ticket.finish();
        if (released === 'upgrade-cancelled') await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
    }
}

/**
 * AUD-EXIT-014: the waiting anti-rug dispatch's side of the handoff, run with the sell lock just
 * passed to it. The position's result: at or below dust it is closed (true, no further sell); above
 * it, when the in-flight exit made no anti-rug-settings attempt (a partial sell, signed or yielded,
 * or a routine exit that ended before an attempt boundary), the remainder is sold by the normal
 * anti-rug body of executeFullSell, whose failure path keeps the position failed-held, monitored and
 * registered; when the in-flight exit already sold with anti-rug settings and the position is still
 * held, false (that exit's own failed-held handling ran, under the anti-rug reason; the poll is
 * re-armed here if it is not armed).
 */
async function antiRugHandoff(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    ref: PositionRef,
    reasonDetail: string,
    h: SellLockHandoff,
    lockOpts: NonceLockOptions,
): Promise<boolean> {
    // AUD-TX-032 (OD-45, D-03, D-93): the in-flight exit's run handed its wallet hold over with the
    // sell lock; it ends once this handoff has made its last acquisition (the remainder sell's own
    // run holds the wallet between that sell's acquisitions).
    try {
        return await antiRugHandoffBody(ctx, dex, tokenAddress, feeTier, ref, reasonDetail, h, lockOpts);
    } finally {
        h.run?.finish();
    }
}

/** The handoff itself (see {@link antiRugHandoff}). */
async function antiRugHandoffBody(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    ref: PositionRef,
    reasonDetail: string,
    h: SellLockHandoff,
    lockOpts: NonceLockOptions,
): Promise<boolean> {
    if (lockOpts.signal?.aborted) return false;
    const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    if (held <= dust) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-closed' },
            'Upgraded anti-rug exit: the position is closed',
        );
        return true;
    }
    if (h.antiRugAttempted) {
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-still-held' },
            'Upgraded anti-rug exit: the in-flight exit sold with anti-rug settings and the position is still held',
        );
        await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
        return false;
    }
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), held: held.toString(), op: 'exit.antirug.upgraded-remainder' },
        'Upgraded anti-rug exit: selling the remainder with a full anti-rug sell',
    );
    const run = createNonceLockTicket();
    try {
        return await fullSellLocked(ctx, dex, tokenAddress, feeTier, 'anti-rug', ref, reasonDetail, { signal: lockOpts.signal, ticket: run });
    } finally {
        run.finish();
    }
}

/** Re-arm the token's poll when the position is still held and no poll is armed (AUD-EXIT-014). */
async function rearmPollIfHeld(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, ref: PositionRef): Promise<void> {
    if (hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) return;
    try {
        const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        if (held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;
    } catch (err) {
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), err, op: 'exit.antirug.rearm-balance-failed' },
            'Could not read the balance before re-arming; re-arming (fail safe)',
        );
    }
    if (hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) return;
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), op: 'exit.failed.held.rearm-timer' },
        'Re-arming the routine poll timer for a still-held position (the anti-rug dispatch cleared it and gave up)',
    );
    await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, ref);
}

/**
 * Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): {@link rearmPollIfHeld} for a caller whose own outcome is already
 * decided (a refused sell, a partial sell that ended): a re-arm that throws never changes that outcome; it is
 * logged and alerted, because the still-held position is then left with no poll.
 */
async function rearmPollOrAlert(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, ref: PositionRef): Promise<void> {
    try {
        await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
    } catch (err) {
        ctx.log.error(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.rearm.failed' },
            'Could not re-arm the poll of a position that may still be held: it has no exit poll',
        );
        alertNoWait(
            ctx,
            `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): its exit poll could not be re-armed (${err instanceof Error ? err.message : String(err)}); it may have no stop-loss, trailing or urgency exit until the bot restarts. Inspect it.`,
        );
    }
}

/** The body of {@link executeFullSell}, run with the token's sell lock held. */
async function fullSellLocked(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    reason: FullSellReason,
    ref: PositionRef,
    reasonDetail: string,
    lockOpts: NonceLockOptions,
    report?: FullSellReport,
    budget?: ExitBudget,
): Promise<boolean> {
    const ticket = lockOpts.ticket;
    // Plan 24-18 Task 4 (AUD-EXIT-008, D-47): every outcome that leaves the position held names its reason in
    // the caller's report (the same name handleNonClosingExit logs, with its detail).
    const nonClosing = async (p: NonClosingPosition, r: FullSellReason, why: NonClosingReason, o: NonClosingOpts = {}): Promise<'closed' | 'held'> => {
        if (report) Object.assign(report, { sold: false, why, reason: o.detail !== undefined ? `${why}: ${o.detail}` : why });
        const v = await handleNonClosingExit(ctx, p, r, why, o);
        if (report && v === 'closed') report.sold = true;
        return v;
    };
    // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): the attempt's signedAny flag, set synchronously when
    // any transaction of this attempt (an exit-time approval, a private sell, the public fallback's
    // approval or sell, a takeover send) is signed, before its broadcast. An enumerated no-signature
    // outcome reached with it set is a failed exit after all (counted once, the default). The exit's
    // announcement alert goes out with its first signature, so an attempt that signs nothing sends no
    // alert of its own (its outcome's alert, once per streak, is handleNonClosingExit's).
    const attempt = { signedAny: false, announced: false };
    let announcement: string | null = null;
    const markSigned = (): void => {
        attempt.signedAny = true;
        if (!attempt.announced && announcement !== null) {
            attempt.announced = true;
            alertNoWait(ctx, announcement);
        }
    };
    const position: NonClosingPosition = { dex, tokenAddress, feeTier, ref };
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a public-fallback signature is a sell signature (a budget expiry
    // after it means the position is settling, not given up).
    const markSellSigned = (): void => {
        markSigned();
        budget?.markSellSigned();
    };
    // Plan 24-28 slice 2 (AUD-API-032, the WR-39 window on the public fallback, D-06): a dashboard sell's budget is
    // checked again right after the fallback sell is signed and before anything of it is sent (inside the fallback's
    // wallet lock; the plain and the takeover path). The body's own reads after its start check (fee overrides, the
    // populate: nonce and gas) can outlast the budget; a budget that ended there sends nothing (ExitAbort
    // 'budget-expired'), and a check that passes marks the sell signed in the same step, so the job never gives up a
    // row whose fallback sell then goes out.
    const fallbackBeforeSend =
        budget === undefined
            ? undefined
            : (): void => {
                  budget.check();
                  budget.markSellSigned();
              };
    // AUD-EXIT-014 (OD-45, D-03): an exit an anti-rug exit of the same token upgraded is an anti-rug
    // exit from then on (attempt budget, gas multiplier, fallback slippage, failed-held handling).
    const adoptUpgrade = (): void => {
        if (reason === 'anti-rug' || ticket?.promoted !== true) return;
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), from: reason, op: 'exit.full.upgraded-to-antirug' },
            'Routine exit upgraded by an anti-rug exit of the same token: continuing with anti-rug settings',
        );
        reason = 'anti-rug';
    };

    // AUD-TX-012 (OD-54, D-04): the private sell's inclusion is provisional. Its re-check at the
    // chain's confirmation depth calls this repair: a relanded sell updates its row's block; a sell
    // reorged out while the wallet still holds the position restores it as held. AUD-TX-031
    // (REORG-REVIEW-01): the reorged-out sell's own row is removed (every column logged and named in
    // the alert first) once the sell can no longer land, never kept as 'failed'. The exit_state row
    // and the original token amount (the dust threshold's base) are read now, before any teardown can
    // delete them; the threshold itself (AUD-EXIT-022) is computed when the finality outcome needs it.
    const savedExitState = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;
    const originalAtSell = readOriginalTokenAmount(ref);
    const dustAtSell = (): Promise<bigint> => dustThresholdFor(ctx, tokenAddress, ref, originalAtSell);
    let sellRowId: number | null = null;
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the exit attempts of this run (the private sell, the public
    // fallback), each recorded before its first send; one still unresolved at the end is re-checked each block.
    let privRec: ExitAttemptRecorder | null = null;
    let fallbackRec: ExitAttemptRecorder | null = null;
    const recOf = (hash: string | null): ExitAttemptRecorder | null => [fallbackRec, privRec].find((r) => r !== null && r.owns(hash)) ?? null;
    // An upper bound of the landed sell's signed swap deadline (set once the ladder knows its leg).
    let sellDeadlineSec: number | null = null;
    let sellRowSettled!: () => void;
    const sellRowReady = new Promise<void>((r) => (sellRowSettled = r));
    // AUD-EXIT-020 (OD-42, D-36): a landed sell that closed the position tears down only the parts
    // that can be undone at once (the row says sold, the poll timers stop, anti-rug unregisters); the
    // exit_state row (the restart state) is deleted only once the sell's inclusion reaches
    // <PREFIX>_CONFIRM_DEPTH and a re-read balance is still at or below dust (closePending).
    let closePending = false;
    const finishClose = (): void => {
        if (ref.kind === 'trade') deleteExitState.run(ref.tradeId);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.full.final-teardown' },
            'Sell final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
        );
    };
    const onSellFinality: FinalityHandler = async (outcome, info) => {
        await Promise.race([
            sellRowReady,
            new Promise<void>((r) => {
                const t = setTimeout(r, 120_000);
                if (t.unref) t.unref();
            }),
        ]);
        if (outcome.kind === 'final') {
            if (!closePending) return;
            closePending = false;
            const heldAtDepth: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
            if (heldAtDepth <= (await dustAtSell())) {
                finishClose();
                return;
            }
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: heldAtDepth.toString(), op: 'exit.full.held-at-depth' },
                'Sell final, but the re-read balance is above dust: the position is restored as held',
            );
            await restoreHeldOrAlert(ctx, ref, tokenAddress, 'held-at-depth', savedExitState);
            return;
        }
        if (outcome.kind === 'relanded') {
            if (sellRowId !== null) updateTradeBlockById.run(outcome.blockNumber, sellRowId);
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), sellRowId, hash: info.hash, block: outcome.blockNumber, op: 'exit.sell.relanded' },
                'Sell relanded in another block after a reorg',
            );
            return;
        }
        const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        if (held <= (await dustAtSell())) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: held.toString(), op: 'exit.sell.reorged-closed' },
                'Sell reorged out, but the wallet no longer holds the position; nothing to restore',
            );
            if (closePending) {
                closePending = false;
                finishClose();
            }
            return;
        }
        closePending = false;
        // AUD-TX-031: decide the sell row's fate from chain truth before the restore's one alert.
        const deadlineSec = sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
        const state = sellRowId !== null ? await reorgedSellState(ctx, outcome, info, deadlineSec) : 'landed';
        const removable = state === 'cannot-land' && sellRowId !== null ? await sellRowForRemoval(ctx, sellRowId) : null;
        if (removable) logRemovedSellRow(ctx, removable, 'reorged-out', info.hash);
        const note = removable
            ? `The sell can no longer land: ${removedRowText(removable)}`
            : state === 'can-land'
              ? `The sell could still land, so its trade row ${String(sellRowId)} is kept until it lands again or can no longer land.`
              : '';
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', savedExitState, note);
        if (removable) {
            deleteRemovedSellRow(ctx, removable);
            const r = recOf(info.hash);
            if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
            return;
        }
        if (state !== 'can-land' || sellRowId === null) return;
        const settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, sellRowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    sellRowId,
                    hash: info.hash,
                    block: r?.blockNumber ?? null,
                    op: 'exit.sell.relanded-after-reorg',
                },
                'The reorged-out sell landed again; its trade row stays',
            );
            alertNoWait(
                ctx,
                `*[REORG]* ${tokenAddress} sell ${info.hash} landed again after the reorg; its trade row stays and the restored monitor sees the balance.`,
            );
            return;
        }
        const later = await sellRowForRemoval(ctx, sellRowId);
        if (!later) return;
        logRemovedSellRow(ctx, later, 'reorged-out', info.hash);
        alertNoWait(ctx, `*[REORG]* ${tokenAddress} sell ${info.hash} was reorged out and can no longer land: ${removedRowText(later)}`);
        deleteRemovedSellRow(ctx, later);
        const r = recOf(info.hash);
        if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });
    };

    try {
        adoptUpgrade();
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);

        if (balance === 0n) {
            ctx.log.info({ token: tokenAddress, reason, op: 'exit.cleanup.zero-balance' }, 'Zero balance, cleaning up');
            // GENUINE close (no balance) → teardown (D-BALANCE-IS-TRUTH).
            teardownGenuineClose(ctx, tokenAddress, ref);
            return true;
        }

        // Phase 19 / Plan 19-05 — elevated-gas branch for anti-rug exits per
        // ANTIRUG-08. The gas multiplier (default 2.0×) reflects the higher
        // urgency of front-running a rug pull. All other reasons use the
        // chain's standard gas multiplier (unchanged behavior).
        //
        // Phase 19 Gap-1 closure (2026-05-24): the gas multiplier is
        // threaded into the MEV strategy via the sendTxWithRetry sixth
        // argument. When reason='anti-rug', the chain's anti-rug
        // multiplier (default 2.0 — see CHAIN_TEMPLATES) elevates the
        // EIP-1559 maxFee/priorityFee (or legacy gasPrice) of the
        // populated tx to improve race odds against the rug-puller.
        // For all other reasons, no multiplier is passed (raw feeData,
        // preserving prior behavior for trailing-stop / stop-loss /
        // urgency-market-sell).
        // Plan 24-18 Task 6 (D-48): Emergency Sell All runs at anti-rug speed (the anti-rug gas multiplier).
        const gasMultiplier = reason === 'anti-rug' || reason === 'operator-emergency' ? ctx.chain.antiRug.gasMultiplier : undefined;

        const gasLimit = ctx.chain.gas.maxGasLimit;

        if (!(dex.dexType === 'v3' && feeTier != null) && dex.dexType !== 'v2') {
            ctx.log.error({ token: tokenAddress, dexType: dex.dexType }, 'Unknown DEX type for sell');
            // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): a refusal, so a failed exit (counted, alerted once per
            // streak, routine-paused at EXIT_ROUTINE_MAX_FAILURES), with the position kept armed.
            await nonClosing(position, reason, 'unknown-dex', { detail: `${dex.name}, ${dex.dexType}${dex.dexType === 'v3' ? ', no fee tier' : ''}` });
            return false;
        }

        // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): a routine sell's floor from a fresh sell
        // quote of the amount sold, taken before anything is signed. With no usable floor nothing is
        // approved or sent: not a failed exit (handleNonClosingExit uncounted: no exit_failure_count, no
        // routine pause); the position stays held with its poll armed and the next poll tries again.
        let routineFloor: bigint | null = null;
        if (reason !== 'anti-rug') {
            // Plan 24-18 Task 6 (AUD-API-004, D-48): Emergency Sell All's floor is 15% under the same net quote.
            const f =
                reason === 'operator-emergency'
                    ? await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance)
                    : await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
            if (!f.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, reason, balance, f.cause);
                // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the enumerated no-floor outcome; nothing of this
                // attempt is signed yet, so it is not a failed exit (24-16's rule; plan check round 3). Plan
                // 24-18 Task 6: Emergency Sell All names it no-sell-quote (the same uncounted outcome).
                await nonClosing(position, reason, reason === 'operator-emergency' ? 'no-sell-quote' : 'no-floor', {
                    countsAsFailure: attempt.signedAny,
                    detail: f.cause,
                });
                return false;
            }
            sellQuoteUsable(ctx, tokenAddress, ref);
            routineFloor = f.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason,
                    ...positionLogFields(ref),
                    amountIn: balance.toString(),
                    quote: f.quote.toString(),
                    floor: f.floor.toString(),
                    slippageBps: f.slippageBps,
                    op: 'exit.sell.floor',
                },
                'Routine sell floor from a fresh sell quote of the amount sold',
            );
        }
        // The private sell's amountOutMin at build time: 0 only for an anti-rug exit (an exit an
        // anti-rug exit of the same token upgraded is one, AUD-EXIT-014), the routine floor otherwise.
        const privateSellMinOut = (): bigint => {
            if (reason === 'anti-rug' || ticket?.promoted === true) return ANTIRUG_PRIVATE_MIN_OUT;
            if (routineFloor === null) throw new Error('a routine private sell was built with no floor');
            return routineFloor;
        };

        // Build txBuilder for MEV-protected submission. The private-leg approval
        // signs a tx, so it routes through withNonceLock too (D-NONCE-AUTHORITY-ALL
        // — EVERY signing site, including approvals).
        let txBuilder: () => Promise<TransactionRequest>;
        let approvedAtExit = false;
        // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget starts right before an exit-time approval
        // is signed (the exit's first acquisition that signs), and is checked there.
        const approvalBeforeSign =
            budget === undefined
                ? undefined
                : (): void => {
                      budget.begin('approval-acquisition');
                      budget.check();
                  };
        if (dex.dexType === 'v3' && feeTier != null) {
            // Plan 24-12 Task 10 (D-57): the takeover grant is read first, whatever the call-time reason.
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    approvedAtExit = await ensureApproval(
                        token,
                        dex.swapRouterAddress,
                        balance,
                        ctx.wallet.address,
                        ctx,
                        takeover,
                        tokenAddress,
                        { reason, ticket },
                        approvalBeforeSign,
                    );
                    if (approvedAtExit) markSigned();
                },
                { ...nonceLockOptsForExit(reason, 'approve', ticket), ...lockOpts },
            );
            txBuilder = buildV3SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, feeTier, gasLimit, privateSellMinOut);
        } else {
            const v2 = dex as DexConfigV2;
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    approvedAtExit = await ensureApproval(
                        token,
                        v2.routerAddress,
                        balance,
                        ctx.wallet.address,
                        ctx,
                        takeover,
                        tokenAddress,
                        { reason, ticket },
                        approvalBeforeSign,
                    );
                    if (approvedAtExit) markSigned();
                },
                { ...nonceLockOptsForExit(reason, 'approve', ticket), ...lockOpts },
            );
            txBuilder = buildV2SellTx(v2, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, gasLimit, privateSellMinOut);
        }
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): an exit-time approval can take blocks to settle,
        // so a routine floor taken before it is stale; it is taken again from a fresh sell quote after
        // the approval settled, right before the sell. With no usable floor then, nothing is sent (the
        // same no-floor rule as above, D-28: not a failed exit, the next poll tries again).
        if (approvedAtExit && routineFloor !== null && reason !== 'operator-emergency' && !(reason === 'anti-rug' || ticket?.promoted === true)) {
            const g = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
            if (!g.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, reason, balance, g.cause);
                // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the no-floor outcome after this attempt signed its
                // exit-time approval: an attempt that signed counts once (the default through signedAny).
                await nonClosing(position, reason, 'no-floor', { countsAsFailure: attempt.signedAny, detail: g.cause });
                return false;
            }
            routineFloor = g.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason,
                    ...positionLogFields(ref),
                    amountIn: balance.toString(),
                    quote: g.quote.toString(),
                    floor: g.floor.toString(),
                    slippageBps: g.slippageBps,
                    op: 'exit.sell.floor-requoted',
                },
                'Routine sell floor taken again after the exit-time approval settled (D-32)',
            );
        }

        // ---------------------------------------------------------------------
        // Finding A inclusion ladder (Phase 21.2 / Plan 21.2-06): private escalate
        // → no-double-sell guard → public-mempool fallback. The ladder resolves to
        // a real on-chain tx hash (or null for a no-new-tx close, e.g. the private
        // bundle landed late or the balance is already 0), plus the amount actually
        // sold (`soldAmountIn`).
        // ---------------------------------------------------------------------
        ctx.log.info({ token: tokenAddress, reason, op: 'exit.full.submitted' }, 'Submitting exit sell via MEV-protected path');
        // Phase 19 / Plan 19-05 — D-VIS-LIVE-EXIT prefixes the live anti-rug
        // alert with `*[ANTI-RUG EXIT]*`. Existing reasons keep the prior
        // `*{reason}:*` heading shape (unchanged behavior).
        const alertHeader = reason === 'anti-rug' ? '*[ANTI-RUG EXIT]*' : `*${reason}:*`;
        // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): sent with the attempt's first signature (now, when an
        // exit-time approval was already signed), never by an attempt that signs nothing.
        announcement = `${alertHeader} ${reasonDetail}`;
        if (attempt.signedAny) markSigned();

        let txHash: string | null = null;
        let soldAmountIn: bigint = balance;

        // (1) PRIVATE escalation with the INDEPENDENT sell-leg ceiling, reason-aware
        // attempt budget (anti-rug → 1 quick attempt; routine → MEV_SELL_FALLBACK_
        // ATTEMPTS). escalatePrivateSell normalizes not-landed into a structured
        // result (it does NOT throw) so the ladder can fall through to the public
        // fallback — the GUARANTEED inclusion lever (D-EXIT-INCLUSION).
        const attempts = privateAttemptBudget(reason);
        // INT-NONCE-SELL fix (v6.17 milestone audit): submit the private sell
        // through the per-wallet nonce lock (submitPrivateSell), mirroring the buy
        // seam. Previously this called escalatePrivateSell directly — the ONE
        // signing site executeFullSell left outside withNonceLock after the CR-01
        // worker fix removed the outer lock (D-NONCE-AUTHORITY-ALL).
        if (reason === 'anti-rug') markAntiRugAttempt(ctx.chain.name, tokenAddress);
        const upgrade: PrivateSellUpgrade | undefined =
            ticket && reason !== 'anti-rug'
                ? {
                      ticket,
                      antiRug: () => ({ attempts: privateAttemptBudget('anti-rug'), gasMultiplier: ctx.chain.antiRug.gasMultiplier }),
                      onAntiRugAttempt: () => markAntiRugAttempt(ctx.chain.name, tokenAddress),
                  }
                : undefined;
        // AUD-TX-010 (OD-55, D-17): the sell is priced on its leg (the anti-rug leg for an anti-rug exit).
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the private sell's exit attempt, recorded synchronously with its
        // first signed hash before any send (the strategy's onSigned).
        const createdBlock = await attemptCreatedBlock(ctx);
        const pRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, reason === 'anti-rug' ? 'antirug' : 'full', balance, createdBlock, SELL_TX_DEADLINE_SEC);
        privRec = pRec;
        // Plan 24-18 Task 6 (AUD-API-004, D-48): right before the private sell is signed (its build, inside the
        // swap's locked body) a dashboard sell checks its budget, and Emergency Sell All takes its 15% floor
        // again from a fresh quote (the quote before the lock may be blocks old); with no usable quote nothing is
        // signed (no-sell-quote). The budget is checked again after that quote returns.
        const baseBuilder = txBuilder;
        const sellBuilder =
            budget === undefined && reason !== 'operator-emergency'
                ? baseBuilder
                : async (): Promise<TransactionRequest> => {
                      budget?.check();
                      if (reason === 'operator-emergency' && ticket?.promoted !== true) {
                          const g = await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
                          if (!g.ok) throw new ExitAbort('no-sell-quote', g.cause);
                          routineFloor = g.floor;
                          ctx.log.info(
                              {
                                  token: tokenAddress,
                                  reason,
                                  ...positionLogFields(ref),
                                  amountIn: balance.toString(),
                                  quote: g.quote.toString(),
                                  floor: g.floor.toString(),
                                  slippageBps: g.slippageBps,
                                  op: 'exit.sell.floor-requoted',
                              },
                              'Emergency sell floor taken again from a fresh quote right before the sell is signed',
                          );
                      }
                      budget?.check();
                      return baseBuilder();
                  };
        // Plan 24-27 Task 4 (AUD-EXIT-034, CR-09): the no-double-sell guard's reconcile (2a) and balance re-read
        // (2b) run inside the private sell's lock hold (submitPrivateSell's afterMiss): a buy or any other op of
        // the wallet that would sign at the nonce the missed attempt left free waits until the guard decided.
        let guard: { recon: ReconcileOutcome | null; held: bigint } | null = null;
        // Plan 24-28 Task 2 (AUD-API-022, 24-REVIEW.md WR-39, D-06): a dashboard sell's budget is checked again right
        // after the strategy signed the attempt and before anything of it is sent (the strategy's onSigned hook, inside
        // this sell's wallet lock): the strategy's own reads after the build (nonce, fees) can outlast the budget, and a
        // budget that ended there signs nothing that reaches the network (the throw stops the attempt before its send;
        // the exit ends budget-expired). Plan 24-30 (AUD-TX-052, D-600): a bloXroute nonce cancel's transfer is recorded
        // on the attempt, tagged; it is not this sell, so no budget check and the sell is not marked signed by it. Plan
        // 24-31 (T-24-11213, D-635): the same for a D-57 taker's transaction tagged takeover (privateSellSignedHook).
        const priv = await submitPrivateSell(
            ctx,
            sellBuilder,
            attempts,
            gasMultiplier,
            onSellFinality,
            { ...nonceLockOptsForExit(reason, 'sell', ticket), ...lockOpts },
            upgrade,
            exitLegForReason(reason),
            privateSellSignedHook({ onSigned: pRec.onSigned, markSigned, budget }),
            (prior) => pRec.contest(prior),
            async (missed) => {
                let recon: ReconcileOutcome | null = null;
                if (missed.lastSignedHash && missed.lastNonce != null) {
                    const rcfg = buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain);
                    // Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625; replaces D-466): no second confirm window
                    // under the lock. The escalation already ran the window on this attempt. When the last attempt is
                    // a Flashbots bundle, wait only until the head is past its last target block (after it the bundle
                    // cannot land), then reconcile once with window 0 and release. The wait's bound is elapsed time from
                    // existing settings: the head is past lastTargetBlock (that head + MEV_BUY_TARGET_BLOCKS) about
                    // MEV_BUY_TARGET_BLOCKS + 1 block times after the read that planned it, and RPC_TIMEOUT_MS covers
                    // that read and propagation. waitForHead fixes its end when it starts, logs a failed read and polls
                    // on within the bound, and never sleeps past the end, so a failed or non-advancing head read cannot
                    // extend it (the wait ends at the bound plus at most the one head read in flight). A release at the
                    // bound while the last bundle could still land in a late block is safe: under the lock the public
                    // fallback signs at the same nonce, so a late private landing and the fallback cannot both mine.
                    if (missed.lastTargetBlock !== undefined) {
                        const plannedAt = missed.lastTargetPlannedAt ?? Date.now();
                        const boundMs = Math.max(
                            0,
                            plannedAt + (bundleTargetBlocks() + 1) * ctx.chain.blockTimeMs + readEnvNumber('RPC_TIMEOUT_MS') - Date.now(),
                        );
                        const end = await waitPastTargetBlock(ctx.httpProvider, missed.lastTargetBlock, boundMs, rcfg.pollMs);
                        ctx.log.info(
                            {
                                token: tokenAddress,
                                reason,
                                end,
                                lastTargetBlock: missed.lastTargetBlock,
                                boundMs,
                                signedTxHash: missed.lastSignedHash,
                                submittedNonce: missed.lastNonce,
                                op: 'exit.guard.target-wait',
                            },
                            end === 'passed'
                                ? "No-double-sell guard: the last private attempt's last target block has passed; reconciling it once"
                                : "No-double-sell guard: the bound for the last private attempt's last target block passed; reconciling it once (the public fallback signs at the same nonce)",
                        );
                    }
                    // AUD-TX-051 (CR-14, D-57): a last attempt that is a takeover left unsettled is reconciled
                    // against its lender's receipts too (one nonce, one transaction).
                    recon = await reconcileInclusion(
                        missed.lastSignedHash,
                        missed.lastNonce,
                        ctx.wallet,
                        ctx.httpProvider,
                        0,
                        rcfg.pollMs,
                        missed.lastLenderHashes !== undefined && missed.lastLenderHashes.length > 0 ? { lenderHashes: missed.lastLenderHashes } : {},
                    );
                }
                const held: bigint = recon?.outcome === 'included' ? -1n : await token.balanceOf(ctx.wallet.address);
                guard = { recon, held };
            },
        );
        adoptUpgrade();
        // Plan 24-27 slice 6 (AUD-EXIT-047): a private escalation that ended missed is alerted here, once per failure
        // streak, naming what the exit does next (the helper no longer alerts it on every poll).
        if (!priv.landed && priv.missed) privateMissAlert(ctx, tokenAddress, ref, reason, priv.missed);

        if (priv.landed && priv.txHash) {
            // The private bundle landed (possibly late-reconciled by 21.1). Done.
            txHash = priv.txHash;
            sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
            ctx.log.info({ token: tokenAddress, reason, txHash, op: 'exit.full.private-landed' }, 'Private exit bundle landed');
        } else {
            // (2) NO-DOUBLE-SELL GUARD before going public (D-FALLBACK-NO-DOUBLE-SELL).
            // (2a) Reconcile the last private attempt against chain state. CR-02 fix
            // (21.2-12): priv.lastSignedHash/lastNonce are now the ACTUALLY-BROADCAST
            // tx the strategy sent (surfaced via the BroadcastHandle side-channel) —
            // NOT a throwaway local pre-sign — so reconcileInclusion probes a hash
            // that REALLY hit the chain and can actually detect a late land.
            //   * 'included'        → the private bundle landed late (the LADYS /
            //                         STOP-THE-LINE-02 false-negative class). ABORT the
            //                         public fallback and treat it as a landed sell.
            //   * 'landed-not-ours' → the nonce was consumed but our hash has no
            //                         receipt yet — we CANNOT prove our private sell
            //                         did NOT land. FAIL SAFE toward not-selling-twice
            //                         (CR-02 interim mitigation): do NOT run the public
            //                         fallback on the optimistic balanceOf snapshot;
            //                         keep monitoring (balanceOf truth re-decides
            //                         teardown). A double-sell is the unrecoverable
            //                         harm; a delayed retry is recoverable.
            //   * 'reverted'/'not-landed' → fall through to the balanceOf-truth guard
            //                         (2b): the sell genuinely did not consume the
            //                         tokens, so the re-fetched held balance is the
            //                         authoritative amount to sell.
            // A bounded window/poll from the sell-leg reconcile config.
            let privateInclusionInconclusive = false;
            // The guard's own reads, taken under the private sell's lock hold (above).
            const g: { recon: ReconcileOutcome | null; held: bigint } = guard ?? { recon: null, held: await token.balanceOf(ctx.wallet.address) };
            const recon = g.recon;
            if (recon !== null) {
                if (recon.outcome === 'lost-race') {
                    // The lender (the settling transaction the takeover raced) mined at that nonce: our sell
                    // there can no longer land, so it did not sell. Not inconclusive: the balanceOf-truth
                    // guard (2b) and the public fallback below go on, on the next nonce (the fallback's
                    // takeover check settles a grant still open as lost-race).
                    ctx.log.warn(
                        {
                            token: tokenAddress,
                            reason,
                            signedTxHash: priv.lastSignedHash,
                            submittedNonce: priv.lastNonce,
                            minedPriorHash: recon.hash,
                            op: 'exit.fallback.lost-race',
                        },
                        'No-double-sell guard: the takeover lost the race (the settling transaction mined at its nonce) — our private sell did not land; going on to the public fallback',
                    );
                } else if (recon.outcome === 'included') {
                    txHash = recon.hash ?? priv.lastSignedHash ?? null;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
                    ctx.log.info(
                        { token: tokenAddress, reason, txHash, op: 'exit.fallback.aborted.late-land' },
                        'No-double-sell guard: the private bundle landed late — aborting the public fallback',
                    );
                    alertNoWait(
                        ctx,
                        `*[EXIT GUARD]* ${reason}: private bundle landed late (reconciled) — public fallback ABORTED ` + `to prevent a double-sell.`,
                    );
                } else if (recon.outcome === 'landed-not-ours') {
                    // The submitted nonce was consumed but our broadcast hash has no
                    // receipt. We cannot prove the private sell did NOT land →
                    // FAIL SAFE: do NOT run the public fallback (a double-sell is the
                    // unrecoverable harm). Keep the position held + monitored; the
                    // next poll (or anti-rug) re-evaluates against balanceOf truth.
                    privateInclusionInconclusive = true;
                    ctx.log.warn(
                        {
                            token: tokenAddress,
                            reason,
                            signedTxHash: priv.lastSignedHash,
                            submittedNonce: priv.lastNonce,
                            op: 'exit.fallback.failsafe.inconclusive',
                        },
                        'No-double-sell guard: private inclusion INCONCLUSIVE (landed-not-ours) — failing SAFE, NOT running the public fallback (avoid double-sell)',
                    );
                    alertNoWait(
                        ctx,
                        `*[EXIT GUARD]* ${reason}: private inclusion is INCONCLUSIVE (nonce consumed, our receipt not visible) — ` +
                            `public fallback DEFERRED to avoid a double-sell. Position stays held + monitored; it will retry on the next ` +
                            `poll cycle (anti-rug always still fires). Remediation: inspect whether the private sell landed.`,
                    );
                }
            }

            // CR-02 fail-safe (NF-01): an inconclusive private inclusion must NOT
            // proceed to the public fallback (a double-sell is the unrecoverable harm).
            // But do NOT bare-return — for an anti-rug exit the poll timer was cleared
            // BEFORE the sell (exitTrigger) and is never re-armed by a bare return, and
            // exit_failed_held is never persisted, so the still-held position would be
            // stranded at runtime AND dropped on restart (regressing S-1 / T-21.2-DROPRUG).
            // Apply the SAME balanceOf-truth teardown as the still-held/catch paths:
            // genuine close → tear down; still held → keep anti-rug + RE-ARM the poll
            // timer + persist exit_failed_held. The public fallback stays skipped either way.
            if (privateInclusionInconclusive) {
                const heldNow: bigint = g.held;
                const dustNow = await dustThresholdFor(ctx, tokenAddress, ref);
                if (heldNow <= dustNow) {
                    // The nonce-consuming tx actually closed the position (our private
                    // sell landed after all) — tear down as a genuine close.
                    teardownGenuineClose(ctx, tokenAddress, ref);
                    return true;
                }
                // Still held → KEEP anti-rug + re-arm the poll timer + persist
                // exit_failed_held (restart-resumable), exactly like the still-held path.
                await nonClosing(position, reason, 'private-inconclusive', { heldBalance: heldNow, heldAboveDust: true });
                return false;
            }

            // (2b) If still not resolved, balanceOf is the authoritative truth.
            // Re-fetch the on-chain held balance and sell ONLY what is still held.
            if (txHash === null) {
                const held: bigint = g.held;
                if (held === 0n) {
                    // Already sold (private landed, or a manual/competing sell). Abort
                    // the public fallback — nothing to sell (T-21.2-SELLNOTHING).
                    ctx.log.info(
                        { token: tokenAddress, reason, op: 'exit.fallback.aborted.zero-held' },
                        'No-double-sell guard: re-fetched balance is 0 — aborting the public fallback (already sold)',
                    );
                    alertNoWait(ctx, `*[EXIT GUARD]* ${reason}: re-fetched balance is 0 — public fallback ABORTED (position already closed).`);
                    // txHash stays null; the success teardown below treats it as a close.
                    soldAmountIn = 0n;
                } else if (dex.dexType === 'v2') {
                    // (3) PUBLIC-MEMPOOL FALLBACK (the GUARANTEED exit). Sell ONLY the
                    // re-fetched held balance via the fee-on-transfer-safe router call,
                    // reason-aware slippage, every submit nonce-locked. Plan 24-27 Task 2 (AUD-EXIT-030,
                    // AUD-EXIT-031, D-250): floored at the net-of-tax quote and refused (exit.sell.no-floor)
                    // when that quote fails or the floor would be 0, for every reason, exactly as the V3
                    // fallback below: nothing is sent and the position stays held and armed; the private
                    // sends already signed make it count once.
                    fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
                    budget?.check();
                    // AUD-EXIT-037 (WR-12): a promotion since the private leg is adopted right before the fallback.
                    adoptUpgrade();
                    const v2 = await executePublicFallbackSell(
                        ctx,
                        dex,
                        token,
                        tokenAddress,
                        held,
                        reason,
                        ref,
                        lockOpts,
                        markSellSigned,
                        fallbackRec,
                        fallbackBeforeSend,
                    );
                    if (!v2.sent) {
                        await nonClosing(position, reason, 'v2-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v2.cause });
                        return false;
                    }
                    soldAmountIn = held;
                    txHash = v2.hash;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                } else {
                    // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): the V3 public fallback, one
                    // SwapRouter02 exactInputSingle whose amountOutMinimum is floorFromQuote of a fresh V3
                    // quote of the held amount at the reason's slippage, settled under the leg's ceilings
                    // (D-17, D-57/D-58 as the V2 fallback). Refused (exit.sell.no-floor) when that quote
                    // fails or the floor would be 0: nothing is sent and the position stays held and
                    // armed; the private sends already signed make it count once (case (b)).
                    fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
                    budget?.check();
                    adoptUpgrade();
                    const v3 = await executePublicFallbackSellV3(
                        ctx,
                        dex as DexConfigV3,
                        token,
                        tokenAddress,
                        held,
                        feeTier as number,
                        reason,
                        ref,
                        lockOpts,
                        markSellSigned,
                        fallbackRec,
                        fallbackBeforeSend,
                    );
                    if (!v3.sent) {
                        await nonClosing(position, reason, 'v3-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v3.cause });
                        return false;
                    }
                    soldAmountIn = held;
                    txHash = v3.hash;
                    sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                }
            }
        }

        // op:exit.full.executed names the success-criterion-4 op. D-OP-DB-TRUTH:
        // this log is for FILTERING confirmed-exit events, NOT proof an exit happened
        // — the ground truth is the trades.amount_out row + the on-chain receipt below.
        ctx.log.info({ token: tokenAddress, reason, txHash, op: 'exit.full.executed' }, 'Exit sell TX confirmed');
        if (report) report.txHash = txHash;

        // Decode receipt for amountOut, gasCost, blockNumber (D-01, D-03, D-06).
        // sendTxWithRetry has a single multi-chain dispatch path that delegates
        // to the per-chain MevStrategy and always returns a real on-chain tx hash
        // (Promise<string>); the legacy single-chain Flashbots branch that could
        // return void was deleted in Phase 21.1 (D-DELETE-LEGACY). The `if (txHash)`
        // guard below is now belt-and-suspenders against a strategy returning an
        // empty string, not the removed void path.
        let receiptData: { amountOut: string | null; gasCost: string | null; blockNumber: number | null } = {
            amountOut: null,
            gasCost: null,
            blockNumber: null,
        };
        if (txHash) {
            receiptData = await decodeReceipt(txHash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
            // op:exit.receipt.decoded makes receipt decoding filterable (EXIT-LIVE-10).
            // D-OP-DB-TRUTH: this log MUST NOT be read as exit-success proof — the DB
            // trades.amount_out row + on-chain receipt remain the only ground truth.
            ctx.log.info(
                {
                    token: tokenAddress,
                    txHash,
                    amountOut: receiptData.amountOut,
                    blockNumber: receiptData.blockNumber,
                    op: 'exit.receipt.decoded',
                },
                'Exit sell receipt decoded',
            );
        }

        // Finding D balance-truth teardown (D-BALANCE-IS-TRUTH). Even on the "success" path the submit-report
        // can lie (a fee-on-transfer remainder, a partial fill, a late-landed bundle that only sold part).
        // Re-fetch balanceOf and let it, not the report, decide teardown. Plan 24-17 Task 10 (AUD-EXIT-017,
        // OD-42, D-36): read BEFORE the sell row is written, so the row says what happened: a sell that left
        // the position held above dust is recorded as the partial sale it was (action 'partial_sell'), never
        // as a 'sell' of a closed position; the buy row is set 'sold' only by the close below.
        const postSellBalance: bigint = await token.balanceOf(ctx.wallet.address);
        const dust = await dustThresholdFor(ctx, tokenAddress, ref);
        const stillHeldAfterSell = postSellBalance > dust;
        // The exit attempt whose hash landed: the one that recorded it, else the step that returned it (the public
        // fallback when it ran, else the private sell): a settle can report our own repriced copy of the sell,
        // signed outside this run, as the sell that mined.
        const landedRec = recOf(txHash) ?? fallbackRec ?? privRec;

        // Record sell trade
        const sellRow: InsertTradeParams = {
            token: tokenAddress.toLowerCase(),
            chain: ctx.chain.name,
            action: txHash && stillHeldAfterSell ? 'partial_sell' : 'sell',
            txHash: txHash || null,
            block: receiptData.blockNumber,
            timestamp: Math.floor(Date.now() / 1000),
            // Finding A: the recorded amountIn is what was ACTUALLY sold — the
            // original balance for a private-landed sell, or the re-fetched held
            // balance for a public-mempool fallback (sell-only-held). 0n when the
            // guard aborted a fallback on an already-closed position.
            amountIn: soldAmountIn.toString(),
            amountOut: receiptData.amountOut,
            gasCost: receiptData.gasCost,
            priceAtAction: null,
            status: 'sold',
            poolType: dex.dexType,
            feeTier: feeTier,
            dexName: dex.name,
            // Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's buy row, for its cost share.
            buyTradeId: asTradeId(ref),
        };
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a position monitored under its buy intent (no trades
        // row yet) keeps the sell for its closed records before the row write is tried; a refused
        // write (the trades fault) is alerted and the exit carries on (the sell landed).
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): a landed sell's row is written in ONE transaction with its exit
        // attempt's resolution, keyed by the transaction hash (a second write of the hash is a no-op).
        const intentSell = recordIntentSell(ref, sellRow);
        if (intentSell) {
            try {
                if (txHash) intentSell.rowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;
                else {
                    const ins = insertTrade.run(sellRow) as { lastInsertRowid?: number | bigint } | undefined;
                    if (ins?.lastInsertRowid !== undefined) intentSell.rowId = Number(ins.lastInsertRowid);
                }
            } catch (writeErr) {
                ctx.log.error(
                    { err: writeErr, token: tokenAddress, ...positionLogFields(ref), txHash, op: 'exit.sell.row-write-failed' },
                    "The sell landed, but its trades row could not be written: kept in memory for the position's closed records",
                );
                alertNoWait(
                    ctx,
                    `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the sell ${String(txHash)} landed, but its trades row could not be written (${writeErr instanceof Error ? writeErr.message : String(writeErr)}); it is kept in memory and written with the position's closed records.`,
                );
            }
            sellRowId = intentSell.rowId;
        } else if (txHash) {
            sellRowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;
        } else {
            const sellInsert = insertTrade.run(sellRow);
            const sellRowid = (sellInsert as { lastInsertRowid?: number | bigint } | undefined)?.lastInsertRowid;
            sellRowId = sellRowid === undefined ? null : Number(sellRowid);
        }
        // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): a sell of the position landed, so its non-closing alert
        // streak ends (a later non-closing reason alerts again).
        if (txHash) forgetNonClosingStreak(ctx.chain.name, ref);
        // Finding D balance-truth teardown (D-BALANCE-IS-TRUTH), SUCCESS PATH, decided by the balance read above:
        // <= dust: genuine close; > dust: still held (keep anti-rug, re-arm the timer, persist exit_failed_held).
        if (!stillHeldAfterSell) {
            if (ref.kind === 'intent') {
                // No exit_state row to keep until the confirmation depth: the close of an intent-identity
                // position resolves its buy intent closed-before-row at once (teardownIntentClose).
                teardownGenuineClose(ctx, tokenAddress, ref);
            } else if (txHash) {
                // AUD-EXIT-020 (OD-42, D-36): the close of a sell of ours waits for the confirmation
                // depth before its exit_state is deleted (onSellFinality). The private leg's
                // inclusion is already re-checked by the shared reconciliation; a late-landed private
                // sell (the guard's reconcile) and a public fallback sell are watched here.
                // AUD-EXIT-023 (OD-42, D-36): the monitor is closed from here; a restore at depth re-arms a fresh one.
                // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): with the in-memory part of the teardown (the monitor
                // state, the decimals cache, the alert streak), as a genuine close.
                beginPendingClose(ctx, tokenAddress, ref);
                closePending = true;
                let watched = priv.landed && priv.txHash === txHash;
                if (!watched) {
                    let nonce: number | undefined;
                    if (priv.lastSignedHash === txHash && priv.lastNonce != null) nonce = priv.lastNonce;
                    else {
                        try {
                            nonce = (await ctx.httpProvider.getTransaction(txHash))?.nonce;
                        } catch (err) {
                            ctx.log.warn(
                                { token: tokenAddress, ...positionLogFields(ref), txHash, err, op: 'exit.full.close-nonce-read-failed' },
                                "Could not read the landed sell's nonce for its finality re-check; closing now",
                            );
                        }
                    }
                    if (nonce != null) {
                        startInclusionRecheck({
                            hash: txHash,
                            submittedNonce: nonce,
                            receipt: null,
                            lastTargetBlock: null,
                            wallet: ctx.wallet,
                            provider: ctx.httpProvider,
                            finality: {
                                depth: ctx.chain.confirmDepth ?? 3,
                                blockTimeMs: ctx.chain.blockTimeMs ?? 12_000,
                                alert: (m: string) => sendCtxAlert(ctx, m),
                            },
                            onFinality: onSellFinality,
                        });
                        watched = true;
                    }
                }
                if (!watched) {
                    // The sell's nonce could not be read, so no re-check can run: close now, as before.
                    closePending = false;
                    finishClose();
                }
                ctx.log.info(
                    { token: tokenAddress, ...positionLogFields(ref), txHash, watched, op: 'exit.full.close-pending' },
                    'Position closed; exit_state is kept until the sell is final at the confirmation depth',
                );
            } else {
                teardownGenuineClose(ctx, tokenAddress, ref);
            }
            const confirmHeader = reason === 'anti-rug' ? '*[ANTI-RUG EXIT] confirmed*' : `*${reason} confirmed*`;
            alertNoWait(ctx, confirmHeader);
            return true;
        }
        // The sell "succeeded" but the position is STILL HELD (dust check). Keep
        // monitoring rather than tear down — the trade row already recorded the
        // partial sell above; the position keeps anti-rug + a poll timer.
        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a sale landed, so this is not a failed exit (not counted, no
        // pause), and it ends the run of failed exits (the count is reset); the operator is told once per such
        // sale that the wallet still holds the position. (A sale that closed the position resets nothing: its
        // exit_state goes at the confirmation depth, and a reorg that restores it means the sale did not land.)
        if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);
        await nonClosing(position, reason, 'still-held-after-sell', { heldBalance: postSellBalance, heldAboveDust: true, countsAsFailure: false });
        alertNoWait(
            ctx,
            `${reason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${reason}`} sell left tokens:* \`${tokenAddress}\`: a sell landed but the wallet still holds more than dust (balance ${postSellBalance.toString()}). Not a failed exit: the position stays monitored, anti-rug is kept and the poll timer is armed.`,
        );
        return false;
    } catch (e) {
        if (e instanceof ExitPreemptedByAntiRug) {
            // Plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-57, D-58): this routine exit's settling
            // public transaction was taken over by an anti-rug op (of another position, or of this token's own
            // exit before it upgraded this one). Nothing of it executed, and it is NOT a failed exit: no
            // exit_failed_held write, no exit_failure_count increment, no circuit-breaker slot (the anti-rug
            // dispatch that took the nonce records only its own outcome), and no alert (the settle sent the
            // one tx.preempted.antirug alert naming both transactions). The position stays pending with its
            // monitor and anti-rug registration armed; the per-token sell lock is released below and the next
            // poll re-evaluates.
            ctx.log.warn(
                {
                    token: tokenAddress,
                    reason,
                    ...positionLogFields(ref),
                    what: e.what,
                    nonce: e.outcome.nonce,
                    takeoverHash: e.outcome.takeoverHash,
                    takenBy: e.outcome.takenBy,
                    op: 'exit.preempted-by-antirug',
                },
                'Exit attempt cancelled: an anti-rug op took its settling nonce over; the position stays pending and armed (not a failed exit)',
            );
            // Plan 24-17 Task 10 (D-57, OD-17, OD-54): the attempt whose transaction was taken over resolves
            // preempted-by-antirug, the takeover hash in its outcome (never failed or not-landed, no failure count).
            const taken = [fallbackRec, privRec].find((r) => r !== null && e.outcome.cancelledHashes.some((h) => r.owns(h)));
            taken?.resolve('preempted-by-antirug', {
                takeoverHash: e.outcome.takeoverHash,
                takenBy: e.outcome.takenBy,
                nonce: e.outcome.nonce,
                cancelledHashes: e.outcome.cancelledHashes,
            });
            // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-57, D-58, OD-17, OD-54): the takeover cancel
            // gets the balance-truth handling but is never a failed exit, signed or not.
            await nonClosing(position, reason, 'preempted-by-antirug', { countsAsFailure: false });
            return false;
        }
        // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35, D-06): a wallet lock wait that ended
        // NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED (24-05) before anything of this attempt was signed
        // is an enumerated no-signature outcome, recognized by its code and nothing else: not a failed
        // exit (the wait-timeout alert, or the caller that gave up, is its report); the next poll
        // re-evaluates. Any other exception, one before the first signature included, is counted below.
        // Plan 24-18 Task 6 (AUD-API-004, D-48; 24-17 Task 5's rule): a dashboard sell's locked body ended without
        // signing (its budget expired, a takeover body's grant left unsettled included; or no fresh floor quote):
        // an enumerated no-signature outcome, recognized by name, not a failed exit unless part of this attempt
        // (an exit-time approval) was signed, which counts once.
        if (isExitAbort(e)) {
            ctx.log.warn(
                { token: tokenAddress, reason, ...positionLogFields(ref), why: e.why, signedAny: attempt.signedAny, op: 'exit.dashboard-sell.stopped' },
                `Dashboard sell stopped without signing further: ${e.message}`,
            );
            await nonClosing(position, reason, e.why, { countsAsFailure: attempt.signedAny, detail: e.message });
            if (report) report.reason = e.why;
            return false;
        }
        if (lockWaitEnded(e) && report) report.heldBy = (e as { heldBy?: string | null }).heldBy ?? null;
        if (lockWaitEnded(e) && !attempt.signedAny) {
            ctx.log.warn(
                { token: tokenAddress, reason, ...positionLogFields(ref), code: (e as { code: NonceLockErrorCode }).code, op: 'exit.lock-wait.not-counted' },
                'Exit ended at a wallet lock wait before anything was signed: not a failed exit',
            );
            await nonClosing(position, reason, 'lock-wait-ended', { countsAsFailure: false });
            return false;
        }
        // Plan 24-27 Task 4 (AUD-EXIT-042, IN-09): a lock wait that ended after part of this attempt was signed (the
        // public fallback's acquisition, its caller having given up) is a failed exit named for what happened,
        // counted once: 'lock-wait-ended', with its own alert, never the generic 'exit-error'.
        if (lockWaitEnded(e)) {
            const code = (e as { code: NonceLockErrorCode }).code;
            ctx.log.warn(
                { token: tokenAddress, reason, ...positionLogFields(ref), code, op: 'exit.lock-wait.after-signature' },
                'Exit ended at a wallet lock wait after part of it was signed: a counted failed exit',
            );
            await nonClosing(position, reason, 'lock-wait-ended', { detail: `${code}: ${e instanceof Error ? e.message : String(e)}` });
            return false;
        }
        ctx.log.error({ err: e, token: tokenAddress, reason, op: 'exit.full.failed' }, 'Exit sell failed');
        // Finding D balance-truth teardown (D-FAILED-EXIT-KEEP-MONITORING +
        // D-BALANCE-IS-TRUTH) — CATCH PATH. The OLD code unconditionally tore
        // down here (updateTradeStatus('failed') + clearAllTimersForToken +
        // deleteExitState + unsubscribeAntiRug), STRIPPING rug protection from a
        // still-held position (the LADYS harm). Now the on-chain balanceOf gates
        // the decision: re-fetch it (the only signal that did not lie) and only
        // tear down when the position is genuinely closed.
        //
        // PRESERVE the `e instanceof Error ? e.message : String(e)` guard:
        // Flashbots bundle.wait() rejects with a BARE STRING, not an Error
        // (RESEARCH Finding B root cause). The error message is computed up front
        // so it is available on either branch.
        const errMsg = e instanceof Error ? e.message : String(e);
        let heldBalance: bigint;
        try {
            const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
            heldBalance = await token.balanceOf(ctx.wallet.address);
        } catch (balErr) {
            // The re-fetch ITSELF failed (RPC down mid-failure). FAIL SAFE toward
            // "still held" — NEVER tear down rug protection on a balance we could
            // not confirm as zero. Treat as held with a sentinel non-zero balance.
            ctx.log.error(
                { err: balErr, token: tokenAddress, reason, ...positionLogFields(ref), op: 'exit.failed.balance-refetch-failed' },
                'Could not re-fetch balanceOf after a failed exit — failing safe to KEEP monitoring (never strip protection on an unknown balance)',
            );
            heldBalance = -1n; // sentinel: unknown but assumed held (definitely > dust)
        }

        const dust = await dustThresholdFor(ctx, tokenAddress, ref);
        if (heldBalance >= 0n && heldBalance <= dust) {
            // GENUINE close confirmed by balanceOf (the submit threw, but the
            // position is actually closed — e.g. a late-landed sell + a throwing
            // post-step). Tear down exactly as a real close.
            ctx.log.info(
                { token: tokenAddress, reason, ...positionLogFields(ref), heldBalance: heldBalance.toString(), op: 'exit.failed.but-closed' },
                'Exit threw but balanceOf confirms the position is CLOSED — tearing down',
            );
            // teardownGenuineClose marks the trade 'sold' (the position is closed,
            // not failed) + clears timers + deletes exit_state + unsubscribes.
            teardownGenuineClose(ctx, tokenAddress, ref);
            const failHeader =
                reason === 'anti-rug' ? '*[ANTI-RUG EXIT]* sell reported failure but position closed' : `*${reason}* sell reported failure but position closed`;
            alertNoWait(ctx, `${failHeader}: ${errMsg}`);
            if (report) Object.assign(report, { sold: true, reason: `the sell reported failure but the balance shows the position closed: ${errMsg}` });
            return false;
        }

        // STILL HELD (balanceOf > dust, or unknown/sentinel). KEEP anti-rug + the
        // poll timer + persist exit_failed_held (the crown-jewel invariant): do NOT
        // delete exit_state and do NOT unsubscribe anti-rug. Phase 24 plan 24-09 Task 6
        // (AUD-DB-003, OD-64, D-23): the trades row stays 'pending' (a position the wallet
        // still holds is open, so every risk limit, the dashboard and resume see it); the
        // exit failure is shown from exit_state (exit_status 'exit_failed_held').
        // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): counted, the error named in the one alert of its streak.
        await nonClosing(position, reason, 'exit-error', { heldBalance, heldAboveDust: true, detail: errMsg });
        return false;
    } finally {
        sellRowSettled();
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): an attempt this run did not settle is decided from chain truth,
        // re-checked each block.
        for (const r of [privRec as ExitAttemptRecorder | null, fallbackRec as ExitAttemptRecorder | null])
            if (r !== null && r.id !== null && r.unresolved()) watchExitAttempt(ctx, r.id);
    }
}

// ---------------------------------------------------------------------------
// Exit attempts: a durable identity for every exit transaction before it is broadcast (Phase 24 plan 24-17
// Task 10, AUD-EXIT-017; OD-42, D-36, the buy side's D-12 pattern applied to exits; D-57, OD-17, OD-54)
//
// Every exit sell attempt (a private sell, a public fallback sell, a partial take-profit sell, an anti-rug
// sell) owns an ExitAttemptRecorder. Its exit_attempts row is inserted synchronously when the attempt's first
// transaction is signed, BEFORE any send (the strategies' BroadcastHandle.onSigned, the settle helper's
// onSigned for each replacement, the public fallback's own sign-then-broadcast), so an attempt that signs
// nothing writes no row, and a crash after the broadcast always leaves the hash. Every later signed hash is
// appended before its own send; an anti-rug transaction that takes the attempt's settling nonce over reaches
// the row through the settle's lender hook, tagged takeover, before it is broadcast; a taker's row records the
// stuck hashes it races, tagged contested. The landed record (the sell-side trades row, a partial sell's tier
// completion) is written in ONE transaction with the attempt's resolution, keyed by the transaction hash
// (recordLandedExitSell), so the live path, the per-block re-check and a restart can never write it twice.
// An attempt whose outcome the live path did not settle is decided from chain truth only, live and at boot
// (decideExitAttempt), with the buy intents' rules: a status-1 receipt of its own hash is recorded once from
// chain truth; status 0 is resolved reverted; a receipt of a takeover hash (none of its own) is resolved
// preempted-by-antirug, unless that receipt sold this position's token (an upgraded exit's own takeover of its
// stuck sell, recorded as its landed sale); a receipt of the bloXroute nonce cancel's own transfer (tagged cancel,
// plan 24-30, D-600) resolves it not-landed (cancelled); a receipt of a contested hash resolves a taker's attempt not-landed
// (lost race); the nonce consumed by another of our attempts' transactions resolves it not-landed, and so does
// the nonce consumed by a wallet transaction found on chain at that nonce that is none of the attempt's hashes
// (plan 24-30, D-599); the nonce consumed with no receipt of any hash and no such transaction found leaves it
// unresolved, re-checked each block (never resolved from the missing receipt alone); the nonce unconsumed with every recorded window passed resolves it not-landed.
// ---------------------------------------------------------------------------

/** A signed transaction reported to an attempt (the strategies' SignedAttempt shape). */
export interface AttemptSigned {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    takeover?: { by: string };
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer (never this attempt's sale). */
    cancel?: true;
}

/**
 * Plan 24-31 Task 1 (T-24-11213, the D-635 backstop; D-48, D-57, D-600): the full private sell's onSigned hook
 * (the strategy calls it after signing and before any send, inside the sell's wallet lock). A transaction of this
 * sell is budget-checked first (a dashboard sell whose budget ended signs nothing that reaches the network), then
 * recorded on the attempt, and the sell marked signed. Two transactions reported here are not this sell and are
 * only recorded: the bloXroute nonce cancel's transfer (tagged cancel, D-600) and a D-57 taker's transaction on
 * this sell's lent nonce (tagged takeover; only the lender's settle tags one, src/utils/txSettle.ts payloadFor):
 * an expired budget of this sell never refuses another op's anti-rug transaction, and it does not mark this sell
 * signed. No route reaches this hook with a takeover-tagged record while a budget is set (a budgeted exit's
 * settles are on the never-lent anti-rug leg); this is the backstop, proven by test/realpath/exitTakeoverBackstop.test.ts.
 */
export function privateSellSignedHook(o: { onSigned: (a: AttemptSigned) => void; markSigned: () => void; budget?: ExitBudget }): (a: AttemptSigned) => void {
    return (a) => {
        if (a.cancel === true || a.takeover !== undefined) {
            o.onSigned(a);
            return;
        }
        o.budget?.check();
        o.onSigned(a);
        o.markSigned();
        o.budget?.markSellSigned();
    };
}

/**
 * Plan 24-31 Task 1 (T-24-11213, the D-635 backstop; AUD-API-032, D-600): the public fallback sell's signed hook
 * (its own signature, and its strategy's onSigned when it is itself a taker). `beforeSend` (a dashboard sell's
 * budget check) runs for this sell's own transaction before anything of it is sent; a throw there sends nothing.
 * A transaction that is not this sell is recorded with no beforeSend: the bloXroute nonce cancel (tagged cancel)
 * and a D-57 taker's transaction tagged takeover (reached only through the fallback as a lender, whose settle
 * reports through the attempt's onSettleSigned at HEAD; the backstop, proven by test/realpath/exitTakeoverBackstop.test.ts).
 */
export function fallbackSellSignedHook(beforeSend: (() => void) | undefined, onSigned: ((a: AttemptSigned) => void) | undefined): (a: AttemptSigned) => void {
    return (a) => {
        if (a.cancel !== true && a.takeover === undefined) beforeSend?.();
        onSigned?.(a);
    };
}

/** Seconds added to an attempt's own deadline bound for the window check (clock skew between the bot and the chain). */
const EXIT_ATTEMPT_DEADLINE_MARGIN_SEC = 60;

/** The chain head as a lower bound for an attempt's nonce checks; 0 when it cannot be read (never blocks a sell). */
async function attemptCreatedBlock(ctx: ChainContext): Promise<number> {
    try {
        return await ctx.httpProvider.getBlockNumber();
    } catch {
        return 0;
    }
}

export class ExitAttemptRecorder {
    private readonly ctx: ChainContext;
    private readonly tokenAddress: string;
    private readonly ref: PositionRef;
    readonly kind: ExitAttemptKind;
    private readonly amountRaw: bigint;
    private readonly createdBlock: number;
    private readonly deadlineSec: number;
    private readonly opts: { tierTarget?: string | null; failClosed?: boolean };
    id: number | null = null;
    private rowNonce: number | null = null;
    private rowContested = false;
    private contested: string[] = [];
    private readonly own = new Set<string>();
    private alerted = false;

    constructor(
        ctx: ChainContext,
        tokenAddress: string,
        ref: PositionRef,
        kind: ExitAttemptKind,
        amountRaw: bigint,
        createdBlock: number,
        deadlineSec: number,
        opts: { tierTarget?: string | null; failClosed?: boolean } = {},
    ) {
        this.ctx = ctx;
        this.tokenAddress = tokenAddress;
        this.ref = ref;
        this.kind = kind;
        this.amountRaw = amountRaw;
        this.createdBlock = createdBlock;
        this.deadlineSec = deadlineSec;
        this.opts = opts;
    }

    /** D-57: the stuck hashes this taker attempt races at the lent nonce (recorded with its first hash, tagged contested). */
    contest(hashes: readonly string[]): void {
        this.contested = [...hashes];
    }

    clearContest(): void {
        this.contested = [];
    }

    /** BroadcastHandle.onSigned: called synchronously after signing and before any send. */
    readonly onSigned = (a: AttemptSigned): void => {
        this.record(a);
    };

    /** The settle helper's onSigned (each replacement, and a takeover of the nonce tagged takeover). */
    readonly onSettleSigned = (hash: string, nonce: number, validity: { deadlineTs?: number; takeover?: { by: string } }): void => {
        this.record(validity.takeover ? { hash, nonce, takeover: validity.takeover } : { hash, nonce }, validity.deadlineTs);
    };

    /** True when `hash` is one of this attempt's own signed hashes (not a takeover or contested one). */
    owns(hash: string | null): boolean {
        return hash !== null && this.own.has(hash.toLowerCase());
    }

    /** True when the row exists and is not resolved yet. */
    unresolved(): boolean {
        if (this.id === null) return false;
        return getExitAttempt(this.id)?.resolved_at === null;
    }

    resolve(state: Exclude<ExitAttemptState, 'signed'>, outcome: Record<string, unknown>): boolean {
        if (this.id === null) return false;
        try {
            const done = resolveExitAttempt(this.id, state, outcome);
            if (done)
                this.ctx.log.info(
                    {
                        token: this.tokenAddress,
                        ...positionLogFields(this.ref),
                        attemptId: this.id,
                        kind: this.kind,
                        state,
                        outcome,
                        op: 'exit.attempt.resolved',
                    },
                    `Exit attempt resolved ${state}`,
                );
            return done;
        } catch (err) {
            this.ctx.log.error(
                { err, token: this.tokenAddress, ...positionLogFields(this.ref), attemptId: this.id, state, op: 'exit.attempt.write-failed' },
                'Exit attempt resolution could not be written; chain truth decides it at the next re-check',
            );
            return false;
        }
    }

    private record(a: AttemptSigned, deadlineTs?: number): void {
        try {
            if (this.id !== null && this.rowContested && !a.takeover && this.rowNonce !== null && a.nonce !== this.rowNonce) {
                // D-57: the stuck transaction this taker raced mined first (lost race); its re-sign on the next
                // nonce is a fresh attempt.
                this.resolve('not-landed', { reason: 'lost-race', nonce: this.rowNonce });
                this.id = null;
            }
            const el: ExitAttemptHash = a.takeover
                ? { hash: a.hash, nonce: a.nonce, takeover: a.takeover }
                : a.cancel === true
                  ? { hash: a.hash, nonce: a.nonce, cancel: true }
                  : a.lastTargetBlock !== undefined
                    ? { hash: a.hash, nonce: a.nonce, lastTargetBlock: a.lastTargetBlock }
                    : {
                          hash: a.hash,
                          nonce: a.nonce,
                          deadlineTs: deadlineTs ?? Math.floor(Date.now() / 1000) + this.deadlineSec + EXIT_ATTEMPT_DEADLINE_MARGIN_SEC,
                      };
            if (!a.takeover && a.cancel !== true) this.own.add(a.hash.toLowerCase());
            if (this.id === null) {
                const contested: ExitAttemptHash[] = this.contested.map((hash) => ({ hash, nonce: a.nonce, contested: true }));
                this.id = insertExitAttempt({
                    tradeId: this.ref.kind === 'trade' ? this.ref.tradeId : null,
                    intentId: this.ref.kind === 'intent' ? this.ref.intentId : null,
                    kind: this.kind,
                    tierTarget: this.opts.tierTarget ?? null,
                    amountRaw: this.amountRaw.toString(),
                    nonce: a.nonce,
                    hashes: [...contested, el],
                    createdBlock: this.createdBlock,
                });
                this.rowNonce = a.nonce;
                this.rowContested = contested.length > 0;
                this.contested = [];
                this.ctx.log.info(
                    {
                        token: this.tokenAddress,
                        ...positionLogFields(this.ref),
                        attemptId: this.id,
                        kind: this.kind,
                        hash: a.hash,
                        nonce: a.nonce,
                        contested: contested.length,
                        op: 'exit.attempt.recorded',
                    },
                    'Exit attempt recorded before its first send',
                );
            } else {
                appendExitAttemptHash(this.id, el);
            }
        } catch (err) {
            // A partial take-profit sell sends nothing it could not record (a throw here stops the send). A
            // protective sell (stop-loss, trailing, urgency, anti-rug, its fallback) still goes: a sale the bot
            // cannot record is safer than a stop-loss or rug exit that does not run (D-122). A bloXroute nonce
            // cancel (plan 24-30) is not a sale: it always goes, so the wallet's nonce is freed. Plan 24-31 Task 1
            // (AUD-EXIT-049, 24-REVIEW.md WR-66, D-57): neither is a D-57 taker's transaction tagged takeover (another
            // op's sell or approval on this attempt's lent nonce, whose own attempt row holds its hash): a throw here
            // would reach the taker's recordSigned and stop an anti-rug sell, so it is never refused by this record.
            if (this.opts.failClosed && a.cancel !== true && a.takeover === undefined) throw err;
            const whose = a.takeover !== undefined ? `the takeover transaction of ${a.takeover.by}` : a.cancel === true ? 'the nonce cancel' : 'the sell';
            this.ctx.log.error(
                {
                    err,
                    token: this.tokenAddress,
                    ...positionLogFields(this.ref),
                    attemptId: this.id,
                    hash: a.hash,
                    takeover: a.takeover ?? null,
                    op: 'exit.attempt.write-failed',
                },
                `Exit attempt record could not be written; ${whose} is sent anyway`,
            );
            if (!this.alerted) {
                this.alerted = true;
                alertNoWait(
                    this.ctx,
                    `*[EXIT RECORD]* \`${this.tokenAddress}\` (${positionLabel(this.ref)}): the exit attempt record could not be written (${err instanceof Error ? err.message : String(err)}); ${whose} is sent anyway. If the bot restarts before it records the sale, check the wallet by hand.`,
                );
            }
        }
    }
}

/** Mark partial-sell tier targets completed on a state (current targets as indices, others kept as extra targets). */
function markTargetsCompleted(state: ExitStateData, targets: readonly string[]): void {
    for (const t of targets) {
        const index = exitConfig.partialSellTiers.findIndex((tier) => tierTargetKey(tier.multiple) === t);
        if (index >= 0) state.completedTierIndices.add(index);
        else if (!(state.extraCompletedTargets ?? []).includes(t)) state.extraCompletedTargets = [...(state.extraCompletedTargets ?? []), t];
    }
}

/** The tier targets a partial attempt sells (its tier_target JSON). */
function attemptTargets(row: Pick<ExitAttemptRow, 'tier_target'>): string[] {
    try {
        const v: unknown = row.tier_target ? JSON.parse(row.tier_target) : [];
        return Array.isArray(v) ? v.map((x) => String(x)) : [];
    } catch {
        return [];
    }
}

/** An attempt's position. */
function attemptRef(row: Pick<ExitAttemptRow, 'trade_id' | 'intent_id'>): PositionRef {
    return row.trade_id !== null ? tradeRef(row.trade_id) : { kind: 'intent', intentId: row.intent_id as number };
}

type ExitAttemptDecision = { kind: 'resolved'; state: Exclude<ExitAttemptState, 'signed'> } | { kind: 'open'; why: string };

/** Attempts whose re-check loop is running, and the head when each was first seen with its nonce used and no receipt. */
const watchedExitAttempts = new Set<number>();
const exitAttemptUnresolvedSince = new Map<number, number>();
/**
 * Per attempt and nonce (key `id:nonce`, plan 24-31 AUD-EXIT-051): the next block its nonce-identity scan reads
 * (scanForWalletNonce resumes there).
 */
const exitAttemptScanCursor = new Map<string, number>();

/**
 * Plan 24-31 (AUD-EXIT-052, 24-REVIEW.md WR-68, D-599): where an attempt's nonce-identity scan for `nonce` starts.
 * Its created_block when it has one. A created_block of 0 (the head read failed at recording) is never scanned from
 * genesis: the block where the wallet's nonce passed `nonce` is located by binary search on the wallet's nonce at a
 * block (O(log head) reads), kept for the process as the scan's cursor. When the node refuses a historical read (no
 * archive state), the scan starts MAX_SCAN_BLOCKS back from the head and the search is not tried again for that
 * attempt; a consumer further back leaves the attempt open with the [EXIT UNRESOLVED] by-hand alert (nothing is
 * decided from a missing receipt).
 */
async function exitAttemptScanStart(ctx: ChainContext, row: UnresolvedExitAttempt, key: string, nonce: number, head: number): Promise<number> {
    if (row.created_block > 0) return row.created_block;
    const kept = exitAttemptScanCursor.get(key);
    if (kept !== undefined) return kept;
    let start: number;
    try {
        let lo = 0;
        let hi = head;
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if ((await ctx.httpProvider.getTransactionCount(ctx.wallet.address, mid)) > nonce) hi = mid;
            else lo = mid + 1;
        }
        start = lo;
        ctx.log.info(
            { token: row.token, attemptId: row.id, nonce, block: start, op: 'exit.attempt.scan-located' },
            'Exit attempt with no recorded start block: the block where its nonce was used, located by the wallet nonce at a block',
        );
    } catch (err) {
        start = Math.max(0, head - MAX_SCAN_BLOCKS);
        ctx.log.warn(
            { err, token: row.token, attemptId: row.id, nonce, from: start, op: 'exit.attempt.scan-bounded' },
            `Exit attempt with no recorded start block, and the node refused a historical nonce read: its scan reads the last ${MAX_SCAN_BLOCKS} blocks only`,
        );
    }
    exitAttemptScanCursor.set(key, start);
    return start;
}
const exitAttemptAlerted = new Map<number, Set<string>>();

/**
 * Plan 24-31 Task 4 (24-REVIEW.md IN-67, card OD-54): an attempt's per-attempt entries (its unresolved-since head,
 * its alert keys, its per-nonce scan cursors) end with the attempt, so they neither grow for the life of the process
 * nor carry a stale value into a later re-decision of the same id.
 */
function forgetExitAttemptState(id: number): void {
    exitAttemptUnresolvedSince.delete(id);
    exitAttemptAlerted.delete(id);
    const prefix = `${id}:`;
    for (const key of [...exitAttemptScanCursor.keys()]) if (key.startsWith(prefix)) exitAttemptScanCursor.delete(key);
}

function exitAttemptAlertOnce(ctx: ChainContext, id: number, key: string, message: string): void {
    let keys = exitAttemptAlerted.get(id);
    if (!keys) exitAttemptAlerted.set(id, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    alertNoWait(ctx, message);
}

/** The token units this receipt moved out of the wallet (a Transfer of the token from the wallet). */
function receiptSoldToken(receipt: ethers.TransactionReceipt, token: string, wallet: string): boolean {
    const topic = ethers.id('Transfer(address,address,uint256)');
    return receipt.logs.some(
        (l) =>
            l.address.toLowerCase() === token.toLowerCase() &&
            l.topics[0] === topic &&
            l.topics.length >= 3 &&
            `0x${l.topics[1].slice(26)}`.toLowerCase() === wallet.toLowerCase(),
    );
}

/**
 * Record a landed attempt from chain truth (its receipt), once: a partial sell's partial_sell row and its
 * tier completion; a full, fallback or anti-rug sell's sell row (action 'sell' when the re-read balance is at
 * or below dust, then the position is closed: its buy row 'sold' and, once the sale is final at the
 * confirmation depth, the teardown; 'partial_sell' when the wallet still holds the position, which stays
 * monitored), each in one transaction with the attempt's resolution.
 */
async function recordAttemptFromChain(
    ctx: ChainContext,
    row: UnresolvedExitAttempt,
    hash: string,
    receipt: ethers.TransactionReceipt,
): Promise<ExitAttemptDecision> {
    const ref = attemptRef(row);
    const tokenAddress = row.token;
    const trade =
        row.trade_id !== null
            ? (getTradeById.get(row.trade_id) as { pool_type: string | null; fee_tier: number | null; dex_name: string | null } | undefined)
            : undefined;
    const decoded = await decodeReceipt(hash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
    const base: Omit<InsertTradeParams, 'action'> = {
        token: tokenAddress.toLowerCase(),
        chain: ctx.chain.name,
        txHash: hash,
        block: receipt.blockNumber,
        timestamp: Math.floor(Date.now() / 1000),
        amountIn: row.amount_raw,
        amountOut: decoded.amountOut,
        gasCost: decoded.gasCost,
        priceAtAction: null,
        status: 'sold',
        poolType: trade?.pool_type ?? 'v2',
        feeTier: trade?.fee_tier ?? null,
        dexName: trade?.dex_name ?? null,
        buyTradeId: row.trade_id,
    };
    if (row.kind === 'partial') {
        const targets = attemptTargets(row);
        const live = liveExitState(ref);
        const rec = recordLandedExitSell(row.id, { ...base, action: 'partial_sell' }, () => {
            if (row.trade_id === null) return;
            if (live) {
                const copy: ExitStateData = {
                    ...live,
                    completedTierIndices: new Set(live.completedTierIndices),
                    extraCompletedTargets: [...(live.extraCompletedTargets ?? [])],
                };
                markTargetsCompleted(copy, targets);
                upsertExitState.run(serializeExitState(copy));
                return;
            }
            const stored = getExitState.get(row.trade_id) as ExitStateRow | undefined;
            if (!stored) return;
            const fresh = deserializeExitState(stored);
            markTargetsCompleted(fresh, targets);
            upsertExitState.run(serializeExitState(fresh));
        });
        if (live) markTargetsCompleted(live, targets);
        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a landed sale, recorded from chain truth, ends the run of failures.
        landedSaleEndsFailures(ctx, tokenAddress, ref);
        ctx.log.warn(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                attemptId: row.id,
                hash,
                block: receipt.blockNumber,
                targets,
                sellRowId: rec.rowId,
                inserted: rec.inserted,
                op: 'exit.attempt.recovered-partial',
            },
            'A landed partial sell recorded from chain truth: its row and its tiers completed, once',
        );
        if (rec.inserted)
            alertNoWait(
                ctx,
                `*[EXIT RECOVERED]* \`${tokenAddress}\` (${positionLabel(ref)}): the partial sell ${hash} landed while the bot was not tracking it; recorded from the chain (tiers ${targets.join(', ')} completed), it is not sold again.`,
            );
        // Plan 24-31 Task 4 (AUD-EXIT-053, 24-REVIEW.md WR-71; OD-42, D-36): balance-is-truth after a partial sale
        // recorded from chain truth, as the live path (AUD-EXIT-040): a sale that left the wallet at or below dust
        // closed the position. A trade position's close waits for the sale to be final at the confirmation depth
        // (exit_state kept until then); an intent-identity position closes at once. A failed read keeps it open
        // (fail safe: it stays monitored and its next poll decides from the balance).
        let heldAfter = -1n;
        try {
            heldAfter = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), attemptId: row.id, op: 'exit.attempt.recovered-partial.balance-failed' },
                'Could not re-read the balance after the partial sale recorded from chain truth: the position stays open (fail safe)',
            );
        }
        if (heldAfter < 0n || heldAfter > (await dustThresholdFor(ctx, tokenAddress, ref))) return { kind: 'resolved', state: 'landed' };
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                attemptId: row.id,
                hash,
                held: heldAfter.toString(),
                op: 'exit.attempt.recovered-partial.closed-position',
            },
            'The partial sale recorded from chain truth left the wallet at or below dust: the position is closed',
        );
        if (ref.kind !== 'trade') {
            teardownGenuineClose(ctx, tokenAddress, ref);
            return { kind: 'resolved', state: 'landed' };
        }
        return await closeRecordedSale(ctx, row, ref, tokenAddress, hash, receipt, rec.rowId);
    }
    const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    const closed = held <= dust;
    const rec = recordLandedExitSell(row.id, { ...base, action: closed ? 'sell' : 'partial_sell' }, () => {
        if (closed && row.trade_id !== null) {
            const buy = getTradeById.get(row.trade_id) as { status: string } | undefined;
            if (buy && buy.status === 'pending') updateTradeStatusById.run('sold', row.trade_id);
        }
    });
    ctx.log.warn(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            attemptId: row.id,
            hash,
            block: receipt.blockNumber,
            held: held.toString(),
            closed,
            sellRowId: rec.rowId,
            inserted: rec.inserted,
            op: 'exit.attempt.recovered-sell',
        },
        closed
            ? 'A landed sell recorded from chain truth: the position is closed (sold), once'
            : 'A landed sell recorded from chain truth: the wallet still holds the position, which stays monitored',
    );
    if (rec.inserted)
        alertNoWait(
            ctx,
            `*[EXIT RECOVERED]* \`${tokenAddress}\` (${positionLabel(ref)}): the sell ${hash} landed while the bot was not tracking it; recorded from the chain${closed ? ' and the position closed (sold)' : '; the wallet still holds part of the position, which stays monitored'}.`,
        );
    if (!closed) landedSaleEndsFailures(ctx, tokenAddress, ref);
    if (!closed || ref.kind !== 'trade') return { kind: 'resolved', state: 'landed' };
    return await closeRecordedSale(ctx, row, ref, tokenAddress, hash, receipt, rec.rowId);
}

/**
 * The close of a trade position whose landed sale, recorded from chain truth (recordAttemptFromChain), left the
 * wallet at or below dust. Final at the confirmation depth: the genuine-close teardown. Not yet final (AUD-EXIT-020,
 * D-36): plan 24-31 Task 4 (AUD-EXIT-053, WR-71) closes it in memory first (beginPendingClose: the buy row sold, its
 * poll, anti-rug and monitor state ended, so no poll in that window runs an exit of the empty wallet), and the
 * sale's finality re-check deletes exit_state at the depth (a reorg restores the position from it), as the live
 * path does.
 */
async function closeRecordedSale(
    ctx: ChainContext,
    row: UnresolvedExitAttempt,
    ref: Extract<PositionRef, { kind: 'trade' }>,
    tokenAddress: string,
    hash: string,
    receipt: ethers.TransactionReceipt,
    sellRowId: number,
): Promise<ExitAttemptDecision> {
    const depth = ctx.chain.confirmDepth ?? 3;
    const head = await ctx.httpProvider.getBlockNumber();
    if (head - receipt.blockNumber + 1 >= depth) {
        teardownGenuineClose(ctx, tokenAddress, ref);
        return { kind: 'resolved', state: 'landed' };
    }
    // AUD-EXIT-020 (D-36): the exit_state row stays until the sale is final at the confirmation depth.
    const saved = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
    beginPendingClose(ctx, tokenAddress, ref);
    startInclusionRecheck({
        hash,
        submittedNonce: (await ctx.httpProvider.getTransaction(hash))?.nonce ?? row.nonce ?? 0,
        receipt: null,
        lastTargetBlock: null,
        wallet: ctx.wallet,
        provider: ctx.httpProvider,
        finality: { depth, blockTimeMs: ctx.chain.blockTimeMs ?? 12_000, alert: (m: string) => sendCtxAlert(ctx, m) },
        onFinality: async (outcome, info) => {
            if (outcome.kind === 'relanded') {
                updateTradeBlockById.run(outcome.blockNumber, sellRowId);
                return;
            }
            const nowHeld: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
            if (nowHeld <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
                if (outcome.kind === 'final') teardownGenuineClose(ctx, tokenAddress, ref);
                return;
            }
            const removable = await sellRowForRemoval(ctx, sellRowId);
            markExitAttemptReorgedOut(row.id, { hash: info.hash, reason: outcome.kind });
            await restoreHeldAfterReorg(
                ctx,
                ref.tradeId,
                outcome.kind === 'final' ? 'held-at-depth' : 'reorged-out',
                saved,
                removable ? `The sell can no longer land: ${removedRowText(removable)}` : '',
            );
            if (removable && outcome.kind !== 'final') {
                logRemovedSellRow(ctx, removable, 'reorged-out', info.hash);
                deleteRemovedSellRow(ctx, removable);
            }
        },
    });
    return { kind: 'resolved', state: 'landed' };
}

/**
 * One chain-truth decision for one unresolved exit attempt (no throw: a failed read is 'open'). Used by the
 * boot pass (reconcileExitAttempts) and by every per-block re-check (watchExitAttempt).
 */
export async function decideExitAttempt(ctx: ChainContext, row: UnresolvedExitAttempt): Promise<ExitAttemptDecision> {
    const ref = attemptRef(row);
    let hashes: ExitAttemptHash[];
    try {
        hashes = parseExitAttemptHashes(row);
    } catch (err) {
        ctx.log.error(
            { err, attemptId: row.id, token: row.token, op: 'exit.attempt.unreadable' },
            'Exit attempt unreadable: its signed hashes cannot be parsed',
        );
        exitAttemptAlertOnce(
            ctx,
            row.id,
            'unreadable',
            `*[EXIT ATTEMPT UNREADABLE]* \`${row.token}\` attempt ${row.id}: its signed hashes cannot be parsed; check the wallet by hand.`,
        );
        return { kind: 'open', why: 'unreadable' };
    }
    const own = hashes.filter((h) => !h.takeover && !h.contested && !h.cancel);
    const takeovers = hashes.filter((h) => h.takeover);
    const contested = hashes.filter((h) => h.contested);
    const cancels = hashes.filter((h) => h.cancel && !h.takeover);
    const done = (state: Exclude<ExitAttemptState, 'signed'>, outcome: Record<string, unknown>): ExitAttemptDecision => {
        if (resolveExitAttempt(row.id, state, outcome))
            ctx.log.info(
                { token: row.token, ...positionLogFields(ref), attemptId: row.id, kind: row.kind, state, outcome, op: 'exit.attempt.resolved' },
                `Exit attempt resolved ${state} from chain truth`,
            );
        forgetExitAttemptState(row.id);
        return { kind: 'resolved', state };
    };
    try {
        for (const h of own) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
            if (!receipt) continue;
            if (receipt.status === 1) return await recordAttemptFromChain(ctx, row, h.hash, receipt);
            return done('reverted', { hash: h.hash, block: receipt.blockNumber });
        }
        for (const t of takeovers) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(t.hash);
            if (!receipt) continue;
            // An upgraded exit's own takeover of its stuck sell (it sold this position's token) is this attempt's sale.
            if (receipt.status === 1 && receiptSoldToken(receipt, row.token, ctx.wallet.address))
                return await recordAttemptFromChain(ctx, row, t.hash, receipt);
            // D-57 (OD-17, OD-54): an anti-rug transaction took this attempt's nonce over and mined; nothing of the
            // attempt executed and it is not a failed exit.
            return done('preempted-by-antirug', { takeoverHash: t.hash, takenBy: t.takeover?.by ?? null, nonce: row.nonce, block: receipt.blockNumber });
        }
        // Plan 24-30 Task 2 (AUD-TX-052, D-600): the bloXroute nonce cancel's own 0-value transfer mined at this
        // attempt's nonce: nothing of the attempt executed (never recorded as its sale).
        for (const c of cancels) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            return done('not-landed', { reason: 'cancelled', cancelHash: c.hash, nonce: row.nonce, block: receipt.blockNumber });
        }
        for (const c of contested) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            return done('not-landed', { reason: 'lost-race', minedHash: c.hash, nonce: row.nonce });
        }
        if (row.nonce === null) return { kind: 'open', why: 'no nonce recorded' };
        const latest = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
        const head = await ctx.httpProvider.getBlockNumber();
        // Plan 24-31 Task 4 (AUD-EXIT-051, 24-REVIEW.md WR-67; operator ruling D-599): decided per own nonce. A later
        // attempt (after a step-aside, the re-read nonce N+1) is appended to the row whose nonce stays the first one,
        // so every nonce that carries an own hash is checked. The attempt resolves not-landed only when every such
        // nonce can no longer carry a sale of it: used by an identified transaction that is none of the row's hashes
        // (another exit attempt's, or any other found on chain), or unused with every own hash's window passed. An
        // unused own nonce whose window is open, or one used by our own transaction with no receipt visible yet, or one
        // whose user is not identified yet, keeps the row open. One scan per such nonce (cursor key `id:nonce`).
        const ownNonces = [...new Set(own.map((h) => h.nonce))].sort((x, y) => x - y);
        if (ownNonces.length === 0) ownNonces.push(row.nonce);
        const known = new Set(hashes.map((h) => h.hash.toLowerCase()));
        const ownHashes = new Set(own.map((h) => h.hash.toLowerCase()));
        let others: ReturnType<typeof selectOtherExitAttemptsOnChain> | null = null;
        let latestBlock: Awaited<ReturnType<typeof ctx.httpProvider.getBlock>> | undefined;
        const decided: Array<Record<string, unknown>> = [];
        for (const nonce of ownNonces) {
            if (latest > nonce) {
                // Another of our own exit transactions at this nonce mined: this attempt cannot land there.
                let byAttempt: Record<string, unknown> | null = null;
                others ??= selectOtherExitAttemptsOnChain(row.id, row.chain, Math.max(0, row.created_block - 10_000));
                for (const other of others) {
                    // Another attempt at this nonce already recorded as landed (its sale consumed the nonce).
                    if (other.state === 'landed' && other.nonce === nonce) {
                        byAttempt = { reason: 'nonce-used-by-attempt', attemptId: other.id, nonce };
                        break;
                    }
                    let theirs: ExitAttemptHash[];
                    try {
                        theirs = parseExitAttemptHashes(other);
                    } catch {
                        continue;
                    }
                    for (const h of theirs) {
                        if (h.nonce !== nonce || ownHashes.has(h.hash.toLowerCase())) continue;
                        const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
                        if (receipt) {
                            byAttempt = { reason: 'nonce-used-by-attempt', attemptId: other.id, hash: h.hash, nonce };
                            break;
                        }
                    }
                    if (byAttempt !== null) break;
                }
                if (byAttempt !== null) {
                    decided.push(byAttempt);
                    continue;
                }
                // Plan 24-30 Task 1 (AUD-EXIT-048, T-24-11711; operator ruling D-599, refining AUD-EXIT-034's CR-09
                // fix): the transaction that used the nonce is identified on chain, as the buy side does (decideIntent):
                // the blocks from the attempt's start block are scanned (bounded per re-check) for the wallet's
                // transaction at this nonce. One of this attempt's own, takeover or contested hashes means it is ours,
                // and its receipt is not visible yet (all were read above): the attempt stays open until the receipt
                // decides it. Any other transaction means this attempt can no longer land at this nonce. A search that
                // has not finished stays open; a failed block read is inconclusive (open). Nothing is decided from a
                // missing receipt alone.
                const key = `${row.id}:${nonce}`;
                const from = await exitAttemptScanStart(ctx, row, key, nonce, head);
                const scan = await scanForWalletNonce(ctx.httpProvider, exitAttemptScanCursor, key, ctx.wallet.address, nonce, from, head);
                if (scan.found && !known.has(scan.hash.toLowerCase())) {
                    decided.push({ reason: 'nonce-used-by-other', hash: scan.hash, nonce, head });
                    continue;
                }
                const depth = ctx.chain.confirmDepth ?? 3;
                const since = exitAttemptUnresolvedSince.get(row.id) ?? head;
                exitAttemptUnresolvedSince.set(row.id, since);
                if (head - since >= 2 * depth) {
                    exitAttemptAlertOnce(
                        ctx,
                        row.id,
                        'by-hand',
                        `*[EXIT UNRESOLVED]* \`${row.token}\` (${positionLabel(ref)}): the exit attempt ${row.id}'s nonce ${nonce} is used but no receipt of its hashes is visible; the bot keeps checking each block and does not sell this attempt's tokens again meanwhile. Check the wallet by hand.`,
                    );
                }
                return { kind: 'open', why: scan.found ? 'nonce used by our hash, no receipt visible yet' : 'nonce used, transaction not identified yet' };
            }
            // This own nonce is unused: the attempt's hashes there can no longer land once every one's window passed.
            if (latestBlock === undefined) latestBlock = await ctx.httpProvider.getBlock('latest');
            const tip = latestBlock;
            const windowed = own.filter((h) => h.nonce === nonce && (h.lastTargetBlock !== undefined || h.deadlineTs !== undefined));
            const passed =
                windowed.length > 0 &&
                windowed.every(
                    (h) =>
                        (h.lastTargetBlock === undefined || head > h.lastTargetBlock) &&
                        (h.deadlineTs === undefined || (tip !== null && tip.timestamp > h.deadlineTs)),
                );
            if (!passed) return { kind: 'open', why: 'window open' };
            decided.push({ reason: 'window-passed', head });
        }
        // Every own nonce is decided: the last one's outcome, with each nonce's when the attempt spans several.
        const last = decided[decided.length - 1];
        return done('not-landed', decided.length === 1 ? last : { ...last, perNonce: decided });
    } catch (err) {
        ctx.log.warn(
            { err, attemptId: row.id, token: row.token, op: 'exit.attempt.inconclusive' },
            'Exit attempt re-check inconclusive (a chain read or a write failed): left open, re-checked at the next block',
        );
        return { kind: 'open', why: 'inconclusive' };
    }
}

/** Re-check an unresolved attempt once per chain block time until it is resolved. */
export function watchExitAttempt(ctx: ChainContext, id: number): void {
    if (watchedExitAttempts.has(id)) return;
    watchedExitAttempts.add(id);
    const tick = (): void => {
        const t = setTimeout(() => {
            void (async () => {
                const row = selectUnresolvedExitAttempts().find((r) => r.id === id);
                if (!row) {
                    watchedExitAttempts.delete(id);
                    return void forgetExitAttemptState(id);
                }
                const d = await decideExitAttempt(ctx, row);
                if (d.kind === 'resolved') {
                    watchedExitAttempts.delete(id);
                    return void forgetExitAttemptState(id);
                }
                tick();
            })().catch((err: unknown) => {
                ctx.log.error({ err, attemptId: id, op: 'exit.attempt.watch-failed' }, 'Exit attempt re-check failed: retried at the next block');
                tick();
            });
        }, ctx.chain.blockTimeMs ?? 12_000);
        if (t.unref) t.unref();
    };
    tick();
}

/**
 * The boot pass (D-36): every unresolved exit attempt decided once from chain truth, after the buy-intent
 * reconciliation and before the exit-monitor resume, so the resume sees the true state (a tier whose sale
 * landed is completed; a position whose sale landed is sold, with the landed sale's row, never failed). The
 * attempts left open are re-checked each block. A failure of one attempt never stops the others.
 */
export async function reconcileExitAttempts(contexts: ChainContext[]): Promise<void> {
    // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): first, the exit_state rows a restart left behind for trades already
    // closed by a landed sell of ours (their finality re-check was in memory); the resume never selects them.
    const cleared = deleteClosedTradeExitStates();
    if (cleared.length > 0)
        logger.info(
            { op: 'exit.state.closed-cleared', trades: cleared },
            'Deleted the exit_state rows of trades already closed by a landed sell (a restart before the confirmation depth left them)',
        );
    const rows = selectUnresolvedExitAttempts();
    if (rows.length === 0) return;
    logger.info({ op: 'exit.attempt.reconcile', count: rows.length }, 'Reconciling unresolved exit attempts against the chain before the resume');
    for (const row of rows) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            logger.warn(
                { op: 'exit.attempt.no-chain', attemptId: row.id, chain: row.chain, token: row.token },
                'An unresolved exit attempt names a chain that is not enabled: left open',
            );
            continue;
        }
        const d = await decideExitAttempt(ctx, row);
        if (d.kind === 'open') {
            ctx.log.warn(
                { op: 'exit.attempt.open', attemptId: row.id, token: row.token, why: d.why },
                'An exit attempt is still unresolved after the boot check: re-checked each block',
            );
            watchExitAttempt(ctx, row.id);
        }
    }
}

// ---------------------------------------------------------------------------
// ExitWorker — serial priority-queue drainer (Phase 21.2 / Finding C)
// D-DECOUPLE-SERIAL-WORKER + D-EXIT-PRIORITY
// ---------------------------------------------------------------------------
//
// THE PROBLEM (Finding C): the 4-attempt sell reconciliation used to run
// synchronously INSIDE pollExitStrategy, blocking the WHOLE poll cycle for
// ~222s (exit.poll.cycle overruns:true). With multiple open positions, NONE
// were polled or exited during that window — one exit's retries starved every
// other position's monitoring.
//
// THE FIX: a poll tick that detects a trigger ENQUEUES {tradeId, reason,
// priority} and returns 'continue' IMMEDIATELY (cadence preserved). A SINGLE
// serial ExitWorker drains a priority queue, submitting ONE sell at a time:
//   * serial-by-construction → nonce-safe for the single wallet (no two submits
//     ever contend for the nonce). SINGLE-LEVEL LOCKING (21.2-12 / CR-01 fix):
//     the drain does NOT wrap the submit in an OUTER withNonceLock — that caused
//     a re-entrant deadlock against executeFullSell's own per-signing-site locks
//     (a non-reentrant promise-chain mutex; the inner acquire chained behind the
//     still-pending outer run, which could not settle until the inner resolved).
//     The authority layer is enforced WHERE the signing happens — every signing
//     site inside executeFullSell (approval, public fallback, partial submit) is
//     individually wrapped in withNonceLock(ctx.chain.name, ctx.wallet.address, ...).
//   * a per-position lock (tryEnqueuePosition/releasePositionQueue in
//     exitManager.ts) prevents the SAME position being enqueued/sold twice
//     (no re-entrant self-sell).
//
// Priority (reason → rank): urgency-market-sell(1) = stop-loss(1) >
// trailing-stop(2). The queue orders the THREE ROUTINE triggers against each
// other (urgency/stop-loss before trailing).
//
// WR-03 (21.2-13) — ANTI-RUG IS NOT QUEUED. The anti-rug exit runs on a DIRECT,
// wall-clock-BOUNDED path (anti-rug/exitTrigger.ts → bounded executeFullSell),
// NOT through this worker — deliberately, for immediacy (a rug is happening NOW;
// routing it behind possibly-queued routine exits would delay the most
// time-critical exit). Rank 0 is therefore RESERVED but NOT EXERCISED in
// production: nothing enqueues an 'anti-rug' item, so the "late anti-rug jumps the
// queue" pre-emption never occurs. (Earlier comments claimed it did — corrected
// here to match the code.) WR-02 bounds the direct anti-rug path with the same
// WATCHDOG_BUDGET_MS the worker watchdog uses, so it is liveness-bounded WITHOUT
// being queued. partial-sell is decoupled to a dedicated non-blocking submit
// (WR-06) — also not via this worker — so rank 3 is likewise reserved/unused here.
//
// This plan ships the worker + queue + per-position lock + poll-tick
// conversion. It does NOT change WHAT executeFullSell does on submit — the
// inclusion ladder (21.2-06) and the balance-truth catch (21.2-07) build on
// this same drain path, sequenced after.

/** Exit reasons the worker can submit (mirrors executeFullSell's reason union). */
export type ExitReason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug';

/** A queued exit: everything the drain loop needs to call executeFullSell. */
export interface ExitWorkItem {
    ctx: ChainContext;
    dex: DexConfig;
    chain?: string; // optional convenience; ctx.chain.name is canonical
    tokenAddress: string;
    feeTier: number | null;
    /** Plan 24-10 Task 4 (AUD-BUY-002, D-12): the position (its trades row, or its buy intent). */
    ref: PositionRef;
    reason: ExitReason;
    reasonDetail: string;
    priority?: number; // explicit override; otherwise derived from reason
    /**
     * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the monitor state that queued this exit. The exit is
     * dropped when that monitor's position was closed before the exit runs.
     */
    monitor?: ExitStateData;
}

/**
 * reason → priority rank (lower = drained first). urgency and stop-loss share
 * rank 1; trailing-stop is rank 2 (drained after them).
 *
 * WR-03 (21.2-13): rank 0 ('anti-rug') is RESERVED but NOT EXERCISED — the
 * anti-rug exit runs on the direct, wall-clock-bounded path (exitTrigger.ts), NOT
 * through this worker, so nothing ever enqueues an 'anti-rug' item. The mapping
 * is kept here (single source of truth for ExitReason → rank) for completeness
 * and so that IF a future plan chose to enqueue anti-rug it would pre-empt
 * correctly; today the queue only ever ranks the three routine triggers.
 */
function reasonRank(reason: ExitReason): number {
    switch (reason) {
        case 'anti-rug':
            return 0; // reserved — anti-rug is NOT queued (WR-03)
        case 'urgency-market-sell':
            return 1;
        case 'stop-loss':
            return 1;
        case 'trailing-stop':
            return 2;
        default:
            return 3;
    }
}

/**
 * The signature of the sell executor the worker drives. Production binds this to
 * the real `executeFullSell`; tests substitute a controllable executor via
 * `_setSellExecutorForTesting` to observe serialization/priority/lock effects
 * without driving the full MEV submit path.
 */
type SellExecutor = (item: ExitWorkItem, signal?: AbortSignal) => Promise<boolean>;

/**
 * The watchdog wrapper the drain loop applies around each per-item submit
 * (Phase 21.2-09 / Finding B, D-WATCHDOG-ABORT). It receives the work item (so
 * it can use the item's own ctx/log for a per-chain alert) and a thunk that
 * runs the (nonce-locked) submit. A budget-overrunning submit is freed via
 * `Promise.race` and the wrapper resolves (e.g. to `false`) so the drain loop
 * KEEPS the bot alive moving to the next queued exit; the stuck position stays
 * held + monitored (21.2-07). The default below is identity (no bounding) so the
 * worker is fully functional even before bot.ts installs the real watchdog and
 * so the worker's own unit tests are unaffected.
 */
// Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the thunk takes the watchdog's give-up signal,
// which the submit passes to every wallet nonce-lock acquire, so an exit the watchdog abandons is
// removed from the lock queue and never signs later.
export type ExitWatchdog = (item: ExitWorkItem, op: (signal: AbortSignal) => Promise<boolean>) => Promise<boolean>;

const identityWatchdog: ExitWatchdog = (_item, op) => op(new AbortController().signal);

const realSellExecutor: SellExecutor = (i, signal) =>
    executeFullSell(i.ctx, i.dex, i.tokenAddress, i.feeTier, i.reason, i.ref, i.reasonDetail, { signal, monitor: i.monitor });

class ExitWorker {
    /** Priority queue kept sorted ascending by rank; stable within a rank (FIFO). */
    private readonly queue: { item: ExitWorkItem; rank: number; seq: number }[] = [];
    private running = false;
    private seq = 0;
    private executor: SellExecutor = realSellExecutor;
    /** Liveness net around each submit (D-WATCHDOG-ABORT); identity until wired. */
    private watchdog: ExitWatchdog = identityWatchdog;

    /** Test seam — substitute the sell executor. */
    setExecutor(fn: SellExecutor): void {
        this.executor = fn;
    }

    /**
     * Install the wall-clock watchdog wrapper applied around each submit
     * (bot.ts owns the policy: budget, Promise.race abort, alert). Process-level
     * liveness is a bot-orchestrator concern (RESEARCH responsibility map), so
     * the worker only exposes the seam; it does not own the budget/alerting.
     */
    setWatchdog(fn: ExitWatchdog): void {
        this.watchdog = fn;
    }

    /** Test seam — reset to a clean state between tests. */
    reset(): void {
        this.queue.length = 0;
        this.running = false;
        this.seq = 0;
        this.executor = realSellExecutor;
        this.watchdog = identityWatchdog;
    }

    /**
     * Enqueue an exit. Skips (returns false) if this position is already
     * queued/in-flight (per-position lock). Otherwise inserts by priority and
     * kicks the drain loop if idle. Returns true if the item was enqueued.
     */
    enqueue(item: ExitWorkItem): boolean {
        const chain = item.ctx.chain.name;
        // Per-position lock: held across the ENTIRE enqueue→drain→settle lifetime
        // (released in the drain loop's finally) so a later poll tick cannot
        // re-enqueue the same position → no re-entrant self-sell.
        if (!tryEnqueuePosition(chain, item.tokenAddress)) {
            item.ctx.log.info(
                { token: item.tokenAddress, reason: item.reason, op: 'exit.worker.skip-duplicate' },
                'Position already queued/in-flight, skipping duplicate enqueue',
            );
            return false;
        }

        const rank = item.priority ?? reasonRank(item.reason);
        const entry = { item, rank, seq: this.seq++ };
        // Insert maintaining ascending rank, FIFO within a rank (stable).
        let i = this.queue.length;
        while (i > 0 && this.queue[i - 1].rank > rank) i--;
        this.queue.splice(i, 0, entry);

        item.ctx.log.info({ token: item.tokenAddress, reason: item.reason, rank, queueDepth: this.queue.length, op: 'exit.worker.enqueued' }, 'Exit enqueued');

        if (!this.running) {
            // Kick the drain loop. We deliberately do NOT await it here — the
            // caller (a poll tick) must return immediately (Finding C).
            void this.drain();
        }
        return true;
    }

    /**
     * Drain loop: dequeue the highest-priority item, submit ONE sell (bounded by
     * the watchdog), release the per-position lock, then continue — strictly one
     * sell at a time. A failed/thrown submit never breaks the loop; the
     * per-position lock is always released in finally.
     */
    private async drain(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            while (this.queue.length > 0) {
                const { item } = this.queue.shift()!;
                const chain = item.ctx.chain.name;
                try {
                    // SINGLE-LEVEL LOCKING (Phase 21.2-12 / CR-01 fix). The worker
                    // does NOT wrap the executor in withNonceLock. executeFullSell
                    // (the default executor) already routes EVERY one of its signing
                    // sites — the private-leg approval (exitEngine.ts:826/829), the
                    // public-fallback approval + swap (executePublicFallbackSell:
                    // 529/538), and executePartialSell's approval + submit — through
                    // withNonceLock(ctx.chain.name, ctx.wallet.address, ...) INTERNALLY. The serial
                    // drain is additionally nonce-safe by construction (one submit at
                    // a time), so the per-wallet authority invariant holds without an
                    // OUTER lock here.
                    //
                    // WHY DOUBLE-LOCKING DEADLOCKS (the CR-01 regression this fixes):
                    // withNonceLock is a NON-REENTRANT promise-chain mutex
                    // (nonceAuthority.ts). If the drain took the wallet's lock for the
                    // WHOLE submit, executeFullSell's inner acquire of the SAME wallet
                    // lock (for its approval / fallback) would chain `.then(op)` behind
                    // the still-pending OUTER run promise — but that outer promise
                    // cannot settle until executeFullSell returns, which is itself
                    // awaiting the inner op → PERMANENT DEADLOCK on every worker-driven
                    // routine exit. The watchdog would free the drain loop, but the
                    // orphaned executeFullSell would never reach its
                    // finally{releaseSellLock}, stranding the per-token sell-lock and
                    // blocking even the DIRECT anti-rug emergency exit for that token.
                    //
                    // The watchdog stays at the worker level (so the whole submit is
                    // wall-clock-bounded — D-WATCHDOG-ABORT) but OUTSIDE any nonce
                    // lock. A budget overrun frees the drain loop; the next queued
                    // exit's own internal locks serialize it correctly. Identity
                    // watchdog until bot.ts installs the real one, so the worker is
                    // correct standalone.
                    await this.watchdog(item, (signal) => this.executor(item, signal));
                } catch (e) {
                    item.ctx.log.error(
                        { err: e, token: item.tokenAddress, reason: item.reason, op: 'exit.worker.submit-failed' },
                        'Exit worker submit failed (loop continues)',
                    );
                } finally {
                    // Release the per-position lock AFTER the sell fully settles
                    // so a future genuine re-trigger can enqueue again.
                    releasePositionQueue(chain, item.tokenAddress);
                }
            }
        } finally {
            this.running = false;
            // A late enqueue that arrived after the while-condition saw an empty
            // queue but before running flipped false would otherwise stall; re-
            // check and restart the loop if anything slipped in.
            if (this.queue.length > 0) void this.drain();
        }
    }
}

registerSingleton('exitEngine', import.meta.filename, EPOCH);
const exitWorker = new ExitWorker();

/**
 * Enqueue an exit for the serial worker (Finding C). A poll tick that detects a
 * trigger calls this and returns 'continue' immediately — it NEVER awaits the
 * sell inline. The worker drains by priority (anti-rug first), one nonce-locked
 * sell at a time, with a per-position lock preventing re-entrant self-sell.
 *
 * @returns true if the exit was enqueued; false if skipped as a duplicate
 *          (position already queued/in-flight).
 */
export function enqueueExit(item: ExitWorkItem): boolean {
    return exitWorker.enqueue(item);
}

/** Test-only: substitute the worker's sell executor (observability seam). */
export function _setSellExecutorForTesting(fn: (item: ExitWorkItem) => Promise<boolean>): void {
    exitWorker.setExecutor(fn);
}

/**
 * Install the wall-clock watchdog wrapper applied around each worker submit
 * (Phase 21.2-09 / Finding B, D-WATCHDOG-ABORT). bot.ts owns the policy (budget,
 * Promise.race abort, Telegram alert) and installs it once at startup; the
 * worker only holds the seam. Default behavior (before install) is identity —
 * the worker is fully functional unbounded, the watchdog only ADDS the liveness
 * net.
 */
export function setExitWorkerWatchdog(fn: ExitWatchdog): void {
    exitWorker.setWatchdog(fn);
}

/** Test-only: install a watchdog wrapper for observability tests. */
export function _setExitWatchdogForTesting(fn: ExitWatchdog): void {
    exitWorker.setWatchdog(fn);
}

/** Test-only: reset the worker to a clean state between tests. */
export function _resetExitWorkerForTesting(): void {
    exitWorker.reset();
}

/**
 * Execute a partial sell for one or more tiers combined.
 * Per D-07: percentage of ORIGINAL buy amount.
 * Per D-08: combined into single TX for gap sells.
 * Per D-09: same V2/V3 sell path with reduced amount.
 * Per D-10: recorded as 'partial_sell' trade row.
 * Per D-11: high-water mark NOT reset after partial sell.
 * Routes through sendTxWithRetry for MEV protection.
 * On failure: logs warning, does NOT kill the exit monitor (Pitfall 6).
 */
export async function executePartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): Promise<boolean> {
    // AUD-EXIT-014 (OD-45, D-03): the partial sell's nonce-lock ticket. An anti-rug exit of the same
    // token promotes it (requestAntiRugUpgrade): each locked body reads the flag as its first
    // statement and, when set, returns without signing; the partial then resolves false (nothing
    // sold, no tier completed, no failure recorded) and the anti-rug dispatch, handed the sell lock,
    // sells the position.
    const ticket = createNonceLockTicket();
    if (!tryAcquireSellLock(ctx.chain.name, tokenAddress, { ticket, holder: 'partial-sell' })) {
        ctx.log.info({ token: tokenAddress }, 'Sell lock held, skipping partial sell this cycle');
        return false;
    }
    let yielded = false;
    const yieldToAntiRug = (stage: string): false => {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), stage, op: 'exit.partial.yielded-to-antirug' },
            'Partial sell yields to an anti-rug exit of the same token: nothing signed',
        );
        return false;
    };

    // AUD-TX-031 (OD-54, D-04; REORG-REVIEW-01): the partial sell's inclusion is provisional. Its
    // re-check at the chain's confirmation depth calls this repair: a relanded sell updates its row's
    // block; a reorged-out sell changes nothing while it could still land (its row stays and its
    // tiers stay completed, so the tier is never sold twice), and once it can no longer land its
    // partial_sell row is removed (every column logged and named in the one alert first) and its
    // tiers are reopened in memory and in exit_state, so the poll can sell them again. It never takes
    // the nonce lock (it signs nothing).
    const ref = stateRef(state);
    const tierIndices = tiers.map((t) => t.index);
    let partialRowId: number | null = null;
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the partial sell's exit attempt (recorded before its first send).
    let partialRec: ExitAttemptRecorder | null = null;
    let partialDeadlineSec: number | null = null;
    let partialRowSettled!: () => void;
    const partialRowReady = new Promise<void>((r) => (partialRowSettled = r));
    // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): a partial sell that left the wallet at or below dust closed the
    // position; its exit_state row (the restart state, read here as `closeSaved`) is kept until the sell is
    // final at the confirmation depth, as a full sell's close (AUD-EXIT-020, D-36).
    let partialClosePending = false;
    let closeSaved: ExitStateRow | undefined;
    const onPartialFinality: FinalityHandler = async (outcome, info) => {
        await Promise.race([
            partialRowReady,
            new Promise<void>((r) => {
                const t = setTimeout(r, 120_000);
                if (t.unref) t.unref();
            }),
        ]);
        if (outcome.kind === 'final') {
            if (!partialClosePending || ref.kind !== 'trade') return;
            partialClosePending = false;
            const heldAtDepth: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
            if (heldAtDepth <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
                deleteExitState.run(ref.tradeId);
                ctx.log.info(
                    { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, op: 'exit.partial.final-teardown' },
                    'The partial sell that closed the position is final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
                );
                return;
            }
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: heldAtDepth.toString(), op: 'exit.partial.held-at-depth' },
                'The partial sell that closed the position is final, but the re-read balance is above dust: the position is restored as held',
            );
            await restoreHeldOrAlert(ctx, ref, tokenAddress, 'held-at-depth', closeSaved);
            return;
        }
        await repairPartialAfterReorg(outcome, info);
        if (!partialClosePending || outcome.kind === 'relanded') return;
        // A reorg of the sell that closed the position: the balance decides. Still at or below dust, the close
        // stays pending (the sell may land again); above it (or unreadable), the position is restored as held.
        let held = -1n;
        try {
            held = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.reorg-balance-failed' },
                'Could not re-read the balance after a reorg of the partial sell that closed the position: restoring it as held (fail safe)',
            );
        }
        if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;
        partialClosePending = false;
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', closeSaved);
    };
    const repairPartialAfterReorg = async (outcome: Exclude<FinalityOutcome, { kind: 'final' }>, info: InclusionInfo): Promise<void> => {
        if (partialRowId === null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, outcome: outcome.kind, op: 'exit.partial.reorged-unbound' },
                'Partial sell inclusion changed after a reorg, but the partial sell wrote no row; nothing to repair',
            );
            return;
        }
        const rowId = partialRowId;
        if (outcome.kind === 'relanded') {
            updateTradeBlockById.run(outcome.blockNumber, rowId);
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), rowId, hash: info.hash, block: outcome.blockNumber, op: 'exit.partial.relanded' },
                'Partial sell relanded in another block after a reorg',
            );
            return;
        }
        const deadlineSec = partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        let settled = await reorgedSellState(ctx, outcome, info, deadlineSec);
        if (settled === 'can-land') {
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    lastTargetBlock: info.lastTargetBlock,
                    op: 'exit.partial.reorged-pending',
                },
                'Partial sell reorged out, but it could still land: its row and completed tiers stay until it lands again or can no longer land',
            );
            settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        }
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, rowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    block: r?.blockNumber ?? null,
                    op: 'exit.partial.relanded-after-reorg',
                },
                'The reorged-out partial sell landed again; its row and tiers stay',
            );
            return;
        }
        const row = await sellRowForRemoval(ctx, rowId);
        if (!row) return;
        logRemovedSellRow(ctx, row, 'reorged-out', info.hash);
        if (partialRec?.id != null) markExitAttemptReorgedOut(partialRec.id, { hash: info.hash });
        const labels = tiers.map((t) => `${t.tier.multiple}x:${t.tier.percent}%`).join('+');
        alertNoWait(
            ctx,
            `*[REORG]* \`${tokenAddress}\` partial sell (${labels}) was reorged out of the chain and can no longer land: ${removedRowText(row)}; the take-profit target(s) can be sold again.`,
        );
        deleteRemovedSellRow(ctx, row);
        for (const i of tierIndices) state.completedTierIndices.delete(i);
        const stored = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;
        if (stored) {
            const fresh = deserializeExitState(stored);
            for (const i of tierIndices) fresh.completedTierIndices.delete(i);
            upsertExitState.run(serializeExitState(fresh));
        }
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), tiers: tierIndices, stored: stored !== undefined, op: 'exit.partial.reorged-tiers-reopened' },
            'Reorged-out partial sell: its tiers are reopened',
        );
    };

    try {
        // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a partial sell dispatched by a monitor whose position was
        // closed before it got the sell lock does nothing (no balance read, no sale, no write).
        if (monitorClosed(state)) {
            ctx.log.info(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.closed-skip' },
                'Partial sell dropped: its position was closed after it was dispatched',
            );
            return false;
        }
        // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): while an exit attempt of this position is unresolved (its
        // sale may have landed and is not recorded yet), no partial sell is sent: a tier is never sold twice.
        if (hasUnresolvedExitAttempt(ref)) {
            ctx.log.info(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.attempt-unresolved' },
                'An exit attempt of this position is still unresolved: no partial sell this cycle',
            );
            return false;
        }
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);

        // Clamp sell amount to actual balance (Pitfall 7: gap sell exceed)
        const actualSellAmount = sellAmount > balance ? balance : sellAmount;
        if (actualSellAmount === 0n) {
            ctx.log.warn({ token: tokenAddress }, 'Partial sell amount is 0, skipping');
            return false;
        }

        const gasLimit = ctx.chain.gas.maxGasLimit;

        // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): the partial sell's floor from a fresh sell
        // quote of the amount it sells, before anything is signed; with no usable floor nothing is sent
        // and the next poll tries again (a partial failure is never counted, Pitfall 6).
        if (!(dex.dexType === 'v3' && feeTier != null) && dex.dexType !== 'v2') {
            ctx.log.error({ token: tokenAddress }, 'Unknown DEX type for partial sell');
            return false;
        }
        if (ticket.promoted) return yieldToAntiRug('floor');
        const f = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref, sellTaxBps: state.sellTaxBps }, actualSellAmount);
        if (!f.ok) {
            await routineSellNotSent(ctx, tokenAddress, ref, 'partial-sell', actualSellAmount, f.cause);
            return false;
        }
        sellQuoteUsable(ctx, tokenAddress, ref);
        let partialFloor = f.floor;
        let partialApproved = false;
        ctx.log.info(
            {
                token: tokenAddress,
                reason: 'partial-sell',
                ...positionLogFields(ref),
                amountIn: actualSellAmount.toString(),
                quote: f.quote.toString(),
                floor: partialFloor.toString(),
                slippageBps: f.slippageBps,
                op: 'exit.sell.floor',
            },
            'Routine sell floor from a fresh sell quote of the amount sold',
        );
        // Build txBuilder for MEV-protected submission. Phase 21.2-07
        // (D-NONCE-AUTHORITY-ALL): the partial-sell approval is a signing tx, so
        // it routes through withNonceLock — EVERY signing site is serialized by
        // the per-wallet nonce authority (RESEARCH Q4 lists executePartialSell +
        // its ensureApproval explicitly). Without this, a partial-sell approval
        // could contend for the nonce with a concurrent full-exit/buy.
        let txBuilder: () => Promise<TransactionRequest>;
        if (dex.dexType === 'v3' && feeTier != null) {
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    // Plan 24-12 Task 10 (D-57): the grant first; a promoted body returns without signing and
                    // leaves it unsettled (finishTakerTurn hands it on).
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    if (ticket.promoted) {
                        yielded = true;
                        return;
                    }
                    partialApproved = await ensureApproval(token, dex.swapRouterAddress, actualSellAmount, ctx.wallet.address, ctx, takeover, tokenAddress, {
                        reason: 'partial-sell',
                        ticket,
                    });
                },
                nonceLockOptsForExit('partial-sell', 'approve', ticket),
            );
            txBuilder = buildV3SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, actualSellAmount, feeTier, gasLimit, () => partialFloor);
        } else if (dex.dexType === 'v2') {
            await withNonceLock(
                ctx.chain.name,
                ctx.wallet.address,
                async () => {
                    const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                    if (ticket.promoted) {
                        yielded = true;
                        return;
                    }
                    partialApproved = await ensureApproval(token, dex.routerAddress, actualSellAmount, ctx.wallet.address, ctx, takeover, tokenAddress, {
                        reason: 'partial-sell',
                        ticket,
                    });
                },
                nonceLockOptsForExit('partial-sell', 'approve', ticket),
            );
            txBuilder = buildV2SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, actualSellAmount, gasLimit, () => partialFloor);
        } else {
            ctx.log.error({ token: tokenAddress }, 'Unknown DEX type for partial sell');
            return false;
        }

        if (yielded || ticket.promoted) return yieldToAntiRug('approve');
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): after an exit-time approval the floor is taken
        // again from a fresh sell quote, right before the sell; with none usable nothing is sent.
        if (partialApproved) {
            const g = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref, sellTaxBps: state.sellTaxBps }, actualSellAmount);
            if (!g.ok) {
                await routineSellNotSent(ctx, tokenAddress, ref, 'partial-sell', actualSellAmount, g.cause);
                return false;
            }
            partialFloor = g.floor;
            ctx.log.info(
                {
                    token: tokenAddress,
                    reason: 'partial-sell',
                    ...positionLogFields(ref),
                    amountIn: actualSellAmount.toString(),
                    quote: g.quote.toString(),
                    floor: g.floor.toString(),
                    slippageBps: g.slippageBps,
                    op: 'exit.sell.floor-requoted',
                },
                'Routine sell floor taken again after the exit-time approval settled (D-32)',
            );
        }
        const tierLabels = tiers.map((t) => `${t.tier.multiple}x:${t.tier.percent}%`).join('+');
        ctx.log.info({ token: tokenAddress, tiers: tierLabels, op: 'exit.partial.submitted' }, 'Submitting partial sell via MEV-protected path');
        alertNoWait(ctx, `*Partial sell:* ${tierLabels} at ${currentMultiple.toFixed(2)}x`);

        // Submit via sendTxWithRetry for MEV protection, nonce-locked so the
        // submit serializes with every other signing site (D-NONCE-AUTHORITY-ALL).
        // The partial-sell catch (below, Pitfall 6) already leaves the position
        // OPEN on failure — it does NOT tear down anti-rug or delete exit_state —
        // so it inherits the no-double-sell + balance-truth posture: a failed
        // partial sell simply retries on the next poll cycle (the clamp to the
        // re-fetched balance prevents selling more than is held). Verified by
        // antiRugReason.test.ts Test 7 (source) + Test 8 (runtime).
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the attempt row is written with the first signed hash, before any
        // send; a write that fails sends nothing (a take-profit is not a protective sell).
        const pRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'partial', actualSellAmount, await attemptCreatedBlock(ctx), SELL_TX_DEADLINE_SEC, {
            tierTarget: JSON.stringify(tiers.map((t) => tierTargetKey(t.tier.multiple))),
            failClosed: true,
        });
        partialRec = pRec;
        const txHash = await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                // Plan 24-12 Task 10 (D-57): the grant first (a partial sell holds one only once promoted, and
                // a promoted body returns here without signing, leaving it unsettled).
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                if (ticket.promoted) {
                    yielded = true;
                    return null;
                }
                // AUD-TX-010 (OD-55, D-17): a partial sell is a sell: the sell tip ceiling, no further sell reserved.
                if (takeover !== null) pRec.contest(takeover.payload.hashes);
                return sendTxWithRetry(txBuilder, ctx, undefined, undefined, undefined, undefined, {
                    onFinality: onPartialFinality,
                    onSigned: pRec.onSigned,
                    leg: takeover !== null ? 'antirug-sell' : 'sell',
                    ...(takeover !== null ? { takeover: takeoverInput(takeover, tokenAddress) } : {}),
                });
            },
            nonceLockOptsForExit('partial-sell', 'sell', ticket),
        );
        if (yielded || txHash === null) return yieldToAntiRug('sell');
        partialDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;

        ctx.log.info({ token: tokenAddress, tiers: tierLabels, txHash, op: 'exit.partial.executed' }, 'Partial sell TX confirmed');

        // Decode receipt for amountOut, gasCost, blockNumber (D-01, D-03, D-06).
        // sendTxWithRetry always returns a real on-chain tx hash (Promise<string>)
        // via the multi-chain strategy dispatch; the legacy void path was deleted
        // in Phase 21.1 (D-DELETE-LEGACY). The `if (txHash)` guard is belt-and-
        // suspenders against an empty-string hash, not the removed void path.
        let receiptData: { amountOut: string | null; gasCost: string | null; blockNumber: number | null } = {
            amountOut: null,
            gasCost: null,
            blockNumber: null,
        };
        if (txHash) {
            receiptData = await decodeReceipt(txHash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
        }

        // D-10: Record each partial sell as separate trade row
        const partialRow: InsertTradeParams = {
            token: tokenAddress.toLowerCase(),
            chain: ctx.chain.name,
            action: 'partial_sell',
            txHash: txHash || null,
            block: receiptData.blockNumber,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: actualSellAmount.toString(),
            amountOut: receiptData.amountOut,
            gasCost: receiptData.gasCost,
            priceAtAction: currentMultiple.toString(),
            status: 'sold',
            poolType: dex.dexType,
            feeTier: feeTier,
            dexName: dex.name,
            // Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's buy row, for its cost share.
            buyTradeId: asTradeId(ref),
        };
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a position monitored under its buy intent (no trades
        // row yet) marks its tiers completed and keeps the partial sell for its closed records BEFORE
        // the row write is tried, so a refused write (the trades fault) can never make the poll sell
        // the same tier again; the refusal is alerted. It has no exit_state row to persist.
        const intentPartial = recordIntentSell(ref, partialRow);
        if (intentPartial) {
            for (const { index } of tiers) state.completedTierIndices.add(index);
            try {
                if (txHash) intentPartial.rowId = recordLandedExitSell(pRec.id, partialRow).rowId;
                else {
                    const ins = insertTrade.run(partialRow) as { lastInsertRowid?: number | bigint } | undefined;
                    if (ins?.lastInsertRowid !== undefined) intentPartial.rowId = Number(ins.lastInsertRowid);
                }
            } catch (writeErr) {
                ctx.log.error(
                    { err: writeErr, token: tokenAddress, ...positionLogFields(ref), txHash, op: 'exit.partial.row-write-failed' },
                    "The partial sell landed, but its trades row could not be written: kept in memory for the position's closed records",
                );
                alertNoWait(
                    ctx,
                    `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the partial sell ${String(txHash)} landed, but its trades row could not be written (${writeErr instanceof Error ? writeErr.message : String(writeErr)}); its tiers are marked sold and it is written with the position's closed records.`,
                );
            }
            partialRowId = intentPartial.rowId;
        } else {
            // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the partial_sell row, the completed tiers (D-11: the
            // high-water mark is NOT reset) and the attempt's resolution in ONE transaction, keyed by the hash; the
            // in-memory tiers are marked once it committed. A crash before it leaves the attempt for boot
            // reconciliation, which records the tier from chain truth (it is never sold again).
            const marked = new Set(state.completedTierIndices);
            for (const { index } of tiers) marked.add(index);
            const recorded = txHash
                ? recordLandedExitSell(pRec.id, partialRow, () => {
                      if (!monitorClosed(state)) persistMonitorState({ ...state, completedTierIndices: marked });
                  })
                : { rowId: Number(insertTrade.run(partialRow).lastInsertRowid) };
            partialRowId = recorded.rowId;
            for (const { index } of tiers) state.completedTierIndices.add(index);
            if (!txHash) persistMonitorState(state);
        }

        const totalPctSold = tiers.reduce((sum, t) => sum + t.tier.percent, 0);

        // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): balance-is-truth after the partial sale. A sale that left the
        // wallet at or below dust (a tier clamped to the whole balance) closed the position: a trade position's
        // close waits for the sale to be final at the confirmation depth (exit_state kept until then), an
        // intent-identity position or a sale with no hash closes at once. A failed read keeps it open (fail safe).
        let heldAfter = -1n;
        try {
            heldAfter = await token.balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.balance-reread-failed' },
                'Could not re-read the balance after the partial sell: the position stays open (fail safe)',
            );
        }
        if (heldAfter >= 0n && heldAfter <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
            if (ref.kind === 'trade' && txHash) {
                closeSaved = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
                beginPendingClose(ctx, tokenAddress, ref);
                partialClosePending = true;
            } else {
                teardownGenuineClose(ctx, tokenAddress, ref);
            }
            ctx.log.info(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    txHash,
                    heldBalance: heldAfter.toString(),
                    closePending: partialClosePending,
                    op: 'exit.partial.closed-position',
                },
                'The partial sell left the wallet at or below dust: the position is closed',
            );
            alertNoWait(
                ctx,
                `*Partial sell confirmed:* sold ${totalPctSold}% (the whole remaining balance) | the wallet holds no more than dust: the position is closed`,
            );
            return true;
        }

        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a landed partial sale that leaves the position held ends its run
        // of failed exits.
        if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);
        const remainingPct =
            100 -
            Array.from(state.completedTierIndices).reduce((sum, i) => {
                const tier = exitConfig.partialSellTiers[i];
                return tier ? sum + tier.percent : sum;
            }, 0);

        alertNoWait(ctx, `*Partial sell confirmed:* sold ${totalPctSold}% | Remaining: ${remainingPct}% trailing`);
        return true;
    } catch (e) {
        if (e instanceof ExitPreemptedByAntiRug) {
            // Plan 24-12 Task 12 (D-57): the partial sell's settling approval was taken over by an anti-rug op;
            // nothing executed, nothing is counted, the next poll re-evaluates (the settle sent the one alert).
            ctx.log.warn(
                {
                    token: tokenAddress,
                    what: e.what,
                    nonce: e.outcome.nonce,
                    takeoverHash: e.outcome.takeoverHash,
                    takenBy: e.outcome.takenBy,
                    op: 'exit.preempted-by-antirug',
                },
                'Partial sell cancelled: an anti-rug op took its settling nonce over',
            );
            if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))
                partialRec.resolve('preempted-by-antirug', { takeoverHash: e.outcome.takeoverHash, takenBy: e.outcome.takenBy, nonce: e.outcome.nonce });
            return false;
        }
        // Pitfall 6: partial sell failure does NOT kill exit monitor
        ctx.log.warn({ err: e, token: tokenAddress, op: 'exit.partial.failed' }, 'Partial sell failed, will retry next cycle');
        return false;
    } finally {
        partialRowSettled();
        // Plan 24-17 Task 10 (D-36): an attempt this sell did not settle is decided from chain truth each block.
        const pr = partialRec as ExitAttemptRecorder | null;
        if (pr !== null && pr.id !== null && pr.unresolved()) watchExitAttempt(ctx, pr.id);
        const released: SellLockRelease = releaseSellLock(ctx.chain.name, tokenAddress);
        // AUD-TX-032 (D-93): as in executeFullSell, the run's wallet hold ends here unless it passed
        // to the waiting anti-rug dispatch with the sell lock.
        if (released !== 'handed-off') ticket.finish();
        // Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): a caller that cleared the token's poll while this partial
        // held the sell lock (a refused force-sell or Emergency Sell All) left the position with no poll; it
        // is re-armed here, once the partial's tiers are stored, when the position is still held. Not when the
        // lock went to a waiting anti-rug dispatch (its own outcome re-arms), nor for a closed monitor.
        if (released === 'upgrade-cancelled' || (released !== 'handed-off' && !monitorClosed(state)))
            await rearmPollOrAlert(ctx, dex, tokenAddress, feeTier, ref);
    }
}

// ---------------------------------------------------------------------------
// dispatchPartialSell — NON-BLOCKING partial-sell dispatch (Phase 21.2-13 / WR-06)
// ---------------------------------------------------------------------------
//
// WR-06: executePartialSell was `await`ed INLINE on the poll tick. It calls
// sendTxWithRetry → submitWithReconciliation, which polls a bounded confirm window
// (default 45s) PER attempt, so a partial-sell trigger BLOCKED that position's
// poll cycle (and serialized on withNonceLock) for tens of seconds — reintroducing
// the overruns:true poll-loop starvation Finding C removed, for partial sells.
//
// THE FIX (mirrors the full-sell triggers' enqueue-and-return): the poll tick
// calls this and RETURNS 'continue' immediately — it never awaits the confirm
// window inline. executePartialSell runs OFF the poll critical path. Its OWN
// guarantees are unchanged and make this safe:
//   * the per-token sell lock (tryAcquireSellLock, acquired at entry / released in
//     finally) is held for the whole submit, so a later poll tick that re-detects
//     the same unfilled tier is SKIPPED while this is in flight (no duplicate
//     partial; no re-entrant self-sell).
//   * it clamps to the RE-FETCHED on-chain balance (sell only what is held) and
//     nonce-locks the submit (D-NONCE-AUTHORITY-ALL).
//   * on success it mutates the SHARED state.completedTierIndices + records the
//     trade row; the next poll tick persists the updated tiers (and stops
//     re-detecting them). On failure it leaves the position OPEN (Pitfall 6).
//
// The detached promise is given a `.catch` so a rejection can never become an
// unhandled-rejection that crashes the process (the awaited path inside already
// try/catches; this is belt-and-suspenders for the detach boundary).
export function dispatchPartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): void {
    void executePartialSell(ctx, dex, tokenAddress, feeTier, sellAmount, tiers, state, currentMultiple)
        .then((success) => {
            if (success) {
                ctx.log.info(
                    {
                        token: tokenAddress,
                        tiers: tiers.map((t) => `${t.tier.multiple}x`).join(','),
                        priceMultiple: currentMultiple.toFixed(2),
                        op: 'exit.partial.dispatched.completed',
                    },
                    'Partial sell completed (off the poll tick)',
                );
                // Persist the tier completions the partial mutated onto `state` so a
                // restart resumes with them recorded (the poll tick that fired this
                // already returned; persist here on completion). An intent-identity
                // position has no exit_state row (plan 24-10).
                persistMonitorState(state);
            }
        })
        .catch((e: unknown) => {
            ctx.log.error(
                { err: e, token: tokenAddress, op: 'exit.partial.dispatched.error' },
                'Detached partial sell rejected (position left open, will retry next cycle)',
            );
        });
}

/**
 * Format detailed exit reason for Telegram notification.
 * Per D-26: includes strategy context.
 */
export function formatExitReason(
    reason: string,
    ctx: { entryPrice: number; highWaterMark: number; currentPrice: number; priceMultiple: number; effectivePct?: number },
): string {
    const pnlPct = (((ctx.currentPrice - ctx.entryPrice) / ctx.entryPrice) * 100).toFixed(1);
    const sign = ctx.currentPrice >= ctx.entryPrice ? '+' : '';

    switch (reason) {
        case 'trailing-stop': {
            const pullback = (((ctx.highWaterMark - ctx.currentPrice) / ctx.highWaterMark) * 100).toFixed(1);
            return `Trailing stop: peak ${ctx.highWaterMark.toFixed(0)}, pullback ${pullback}% (threshold ${ctx.effectivePct?.toFixed(1)}%) | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        }
        case 'stop-loss':
            return `Fixed stop-loss at ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        case 'urgency-market-sell':
            return `Urgency market sell at 30min deadline | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        default:
            return `Exit: ${reason} at ${ctx.priceMultiple.toFixed(2)}x`;
    }
}

// ---------------------------------------------------------------------------
// Unified Poll Loop & Entry Points
// ---------------------------------------------------------------------------

/**
 * Single poll cycle for a position. Evaluates all 4 exit behaviors in deterministic order:
 * 1. Query price
 * 2. Update high-water mark + volatility tracker
 * 3. Check partial sell tiers (D-06 through D-11)
 * 4. Compute effective trailing stop % (volatility + urgency)
 * 5. Check trailing stop trigger (D-01 through D-05)
 * 6. Below 2x: fixed stop-loss check
 * 7. Urgency hard exit at 30 minutes (D-16 through D-20)
 * 8. Persist state to DB
 *
 * This is called every 5 seconds per position (D-04).
 */
function intentLogFields(state: ExitStateData): { position?: string; intentId?: number } {
    // Plan 24-10: an intent-identity position names itself on its trigger lines; a trade position's
    // lines are unchanged.
    const ref = stateRef(state);
    return ref.kind === 'intent' ? { position: positionKey(ref), intentId: ref.intentId } : {};
}

async function pollExitStrategy(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
): Promise<'continue' | 'exited'> {
    // Step 1: Query price. Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): WETH wei per whole token from
    // the position's stored probe (one-thousandth of the held raw balance at arming) and decimals. Task 3
    // (AUD-EXIT-015, D-30): never the buy amount; a state with no stored probe is re-baselined first.
    void buyAmountWei;
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a closed position's monitor does nothing ('exited' clears its timer).
    if (monitorClosed(state)) return 'exited';
    const ref = stateRef(state);
    if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
    const baselined = state.entryPrice !== null && state.highWaterMark !== null;
    const probe = state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount);
    const decimals = state.tokenDecimals ?? (await readProbeDecimals(ctx, tokenAddress, ref));
    if (state.probeAmountRaw !== undefined && state.tokenDecimals === undefined && decimals !== null) {
        state.tokenDecimals = decimals;
        persistMonitorState(state);
    }
    // Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): the quote is bounded by RPC_TIMEOUT_MS; a timeout is a
    // null quote (it counts toward the D-29 streak), so a slow RPC never holds the poll for ethers' 300 s.
    const quoted = decimals === null ? null : await boundedProbePrice(ctx, dex, tokenAddress, feeTier, probe, decimals, ref);
    // AUD-EXIT-023: the position was closed while this poll awaited its reads: nothing more (no trigger, no
    // partial sell, no exit_state write for the closed trade).
    if (monitorClosed(state)) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.poll.closed-skip' },
            'Exit poll ended: the position was closed while the poll was in flight',
        );
        return 'exited';
    }
    // A NaN or Infinity price is no price (D-30); before the baseline, a 0 is not one either.
    const currentPrice = quoted !== null && Number.isFinite(quoted) && (baselined || quoted > 0) ? quoted : null;
    if (currentPrice === null) {
        if (quoted !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(quoted), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        // Plan 24-17 Task 1 (AUD-EXIT-002, D-29): counted toward the null-quote streak alert. Task 2
        // (D-30): the urgency exit still fires on schedule without a price.
        await probeQuoteNull(ctx, tokenAddress, ref, baselined);
        urgencyWithoutPrice(ctx, dex, tokenAddress, feeTier, state);
        return 'continue';
    }
    probeQuoteOk(ctx, tokenAddress, ref);

    // Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): an unbaselined monitor takes its baseline from the
    // first good quote (entry price and high-water mark both that price), persisted at once; the
    // urgency window keeps counting from the buy (urgencyStartTs is never moved).
    if (state.entryPrice === null || state.highWaterMark === null) {
        state.entryPrice = currentPrice;
        state.highWaterMark = currentPrice;
        persistMonitorState(state);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), entryPrice: currentPrice.toFixed(0), op: 'exit.monitor.baselined' },
            'Exit monitor baselined at the first good price quote',
        );
    }
    const entryPrice = state.entryPrice;
    const priceMultiple = currentPrice / entryPrice;

    // Step 2: Update high-water mark (D-02) and volatility tracker (D-15)
    if (currentPrice > state.highWaterMark) {
        state.highWaterMark = currentPrice;
    }
    const highWaterMark = state.highWaterMark;
    state.volatilityTracker.addSample(currentPrice);

    // Step 3: Detect partial sell tiers (D-06 through D-11). WR-06: the partial
    // submit runs OFF the poll critical path (dispatchPartialSell, never awaited
    // inline). NF-02: only DETECT here and DEFER the dispatch to the END of the
    // tick (after the full-exit checks). Each full-exit trigger (trailing/stop/
    // urgency) ENQUEUES + returns 'continue' BEFORE the deferred dispatch, so a
    // same-tick full exit PREEMPTS the partial (a full exit makes the partial moot
    // — it must not be silently no-op'd by the partial holding the per-token
    // sell-lock, which was the prior same-tick behavior).
    let pendingPartial: { sellAmount: bigint; unfilledTiers: { tier: PartialTier; index: number }[] } | null = null;
    if (exitConfig.partialSellTiers.length > 0) {
        // Plan 24-17 Task 9 (AUD-EXIT-025, D-36): a legacy tier row's partial-tier sells are suspended.
        const unfilledTiers = state.tiersLegacy === true ? [] : getUnfilledTiers(exitConfig.partialSellTiers, state.completedTierIndices, priceMultiple);
        if (unfilledTiers.length > 0) {
            // D-08: combine all missed tiers into a single transaction.
            pendingPartial = {
                sellAmount: calculatePartialSellAmount(state.originalTokenAmount, unfilledTiers),
                unfilledTiers,
            };
        }
    }

    // Step 4: Compute effective trailing stop %
    const volMultiplier = state.volatilityTracker.getMultiplier();
    const urgencyMult = computeUrgencyMultiplier(state.urgencyStartTs, Date.now());
    const effectivePct = computeEffectiveTrailingPct(exitConfig.trailingStopPct, volMultiplier, urgencyMult);

    // Step 5: Check trailing stop (only active at >= 2x per D-01)
    if (state.trailingActivated) {
        const triggerPrice = highWaterMark * (1 - effectivePct / 100);
        if (currentPrice <= triggerPrice) {
            const detail = formatExitReason('trailing-stop', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
                effectivePct,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.trailing-stop' }, 'Trailing stop triggered');
            // Finding C: ENQUEUE + return immediately — never await the sell on
            // the poll critical path. The serial ExitWorker drains it (priority
            // anti-rug>urgency=stop-loss>trailing) one nonce-locked sell at a
            // time; the per-position lock skips a duplicate enqueue if this
            // position is already queued/in-flight. We return 'continue' (NOT
            // 'exited') so the interval stays armed — the position keeps polling
            // until a GENUINE close tears it down (worker/teardown, 21.2-07).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'trailing-stop',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    } else if (priceMultiple >= 2.0) {
        // D-01: Activate trailing stop at 2x
        state.trailingActivated = true;
        ctx.log.info({ token: tokenAddress, priceMultiple: priceMultiple.toFixed(2), op: 'exit.trailing.activated' }, 'Trailing stop activated at 2x');
    }

    // Step 6: Below 2x: fixed stop-loss (D-01)
    if (!state.trailingActivated) {
        const fixedStopPrice = entryPrice * (1 - exitConfig.stopLossPct / 100);
        if (currentPrice <= fixedStopPrice) {
            const detail = formatExitReason('stop-loss', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.stop-loss' }, 'Fixed stop-loss triggered');
            // Finding C: enqueue + return 'continue' (see trailing-stop note).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'stop-loss',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    }

    // Step 7: Urgency hard exit at 30 minutes (D-17, D-20)
    if (urgencyMult <= 0.0) {
        const detail = formatExitReason('urgency-market-sell', {
            entryPrice: entryPrice,
            highWaterMark: highWaterMark,
            currentPrice,
            priceMultiple,
        });
        ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
        // Finding C: enqueue + return 'continue' (see trailing-stop note).
        enqueueExit({
            ctx,
            dex,
            tokenAddress,
            feeTier,
            ref: stateRef(state),
            reason: 'urgency-market-sell',
            reasonDetail: detail,
            monitor: state,
        });
        return 'continue';
    }

    // NF-02: dispatch the partial NOW — reaching here means NO full exit fired this
    // tick (each full-exit trigger returns 'continue' on fire), so the partial is
    // not preempted. Runs OFF the poll critical path (WR-06); the per-token
    // sell-lock still prevents a duplicate partial while one is in flight.
    if (pendingPartial) {
        dispatchPartialSell(ctx, dex, tokenAddress, feeTier, pendingPartial.sellAmount, pendingPartial.unfilledTiers, state, priceMultiple);
    }

    // Step 8: Persist state to DB for restart resilience (D-23). An intent-identity position keeps its
    // state in memory only (plan 24-10: exit_state references trades(id)); it is seeded into exit_state
    // when the position is rebound to its trade row.
    persistMonitorState(state);

    ctx.log.debug(
        {
            token: tokenAddress,
            priceMultiple: priceMultiple.toFixed(3),
            hwm: highWaterMark.toFixed(0),
            trailing: state.trailingActivated,
            effectivePct: effectivePct.toFixed(1),
            volMult: volMultiplier.toFixed(2),
            urgencyMult: urgencyMult.toFixed(3),
        },
        'Exit engine tick',
    );

    return 'continue';
}

/**
 * Start unified exit monitoring for a position. Creates a single 5s setInterval
 * that handles all 4 exit behaviors (D-21). Replaces the 3 separate monitor calls
 * (monitorStopLoss + monitorTakeProfit + scheduleTimedSell) and their V3 variants.
 *
 * @param ctx - Chain context (provider, wallet, chain config)
 * @param dex - DEX config (V2 or V3 discriminated union)
 * @param tokenAddress - Token contract address
 * @param feeTier - V3 fee tier (null for V2)
 * @param buyAmountNative - Amount spent to buy (native currency string, e.g. '0.01')
 * @param tradeId - Trade row ID from DB for exit_state linkage
 * @param originalTokenAmount - Token amount received from buy (BigInt)
 * @param sellTaxBps - Plan 24-16 Task 1 (AUD-EXIT-001, D-28): the sell tax the buy's honeypot verdict
 *   measured (bps), carried on the position for its net-of-tax V2 sell floor; omitted when none
 */
export async function startExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
    originalTokenAmount: bigint,
    sellTaxBps?: number,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a trade reference behaves exactly as before; an intent
    // reference (a landed buy whose trades row cannot be written yet) keeps its state in memory and
    // writes no exit_state row (it references trades(id)).
    const tradeId = asTradeId(ref) ?? 0;

    // Query initial price for entry_price baseline. Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): a
    // failed first quote no longer leaves the position unmonitored. The monitor is armed UNBASELINED
    // (entry price and high-water mark null, saved as NULL), its interval starts, stop-loss and trailing
    // wait for the first good quote, which sets the baseline, the urgency exit counts from now (the
    // buy), and EXIT_NULL_QUOTE_ALERT_COUNT consecutive null quotes (this one included) send one alert.
    // Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price is WETH wei per whole token from a probe of
    // one-thousandth of the held raw balance, with the token's decimals read once; both are kept with
    // the entry. A 0, NaN or Infinity probe price is rejected (unbaselined, re-probed next poll).
    const probeAmountRaw = probeAmountFor(originalTokenAmount);
    const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
    const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
    const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
    if (entryPrice === null) {
        if (entryQuote !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(entryQuote), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
            'Exit monitor armed UNBASELINED: the first price quote failed; stop-loss and trailing start at the first good quote',
        );
        await probeQuoteNull(ctx, tokenAddress, ref, false);
    } else {
        probeQuoteOk(ctx, tokenAddress, ref);
    }

    // Build initial state
    const state: ExitStateData = {
        tradeId,
        ...(ref.kind === 'intent' ? { ref } : {}),
        entryPrice,
        highWaterMark: entryPrice,
        trailingActivated: false,
        completedTierIndices: new Set(),
        originalTokenAmount,
        urgencyStartTs: Date.now(),
        volatilityTracker: new VolatilityTracker(),
        ...(sellTaxBps !== undefined ? { sellTaxBps } : {}),
        probeAmountRaw,
        ...(tokenDecimals !== null ? { tokenDecimals } : {}),
    };

    // Seed volatility tracker with first sample (an unbaselined monitor's first sample is its first good quote)
    if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);

    // Persist initial state (D-23); an intent-identity state stays in memory.
    if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));
    liveExitStates.set(positionKey(ref), state);

    ctx.log.info(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            entryPrice: entryPrice === null ? null : entryPrice.toFixed(0),
            dex: dex.name,
            feeTier,
            pollMs: exitConfig.pollIntervalMs,
            trailingStopPct: exitConfig.trailingStopPct,
            tiers: exitConfig.partialSellTiers.map((t) => `${t.multiple}x:${t.percent}%`).join(',') || 'none',
            op: 'exit.monitor.started',
        },
        'Exit monitor started',
    );

    // Create the unified poll interval (D-04: 5s, D-21: single loop); plan 24-17 Task 4 (AUD-EXIT-005):
    // one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    // Register in timer registry for cleanup on shutdown/external sell
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

/**
 * Resume exit monitoring for a pending trade after bot restart.
 * Loads exit_state from DB (D-23, D-24) and resumes the poll loop.
 * If no exit_state row exists (trade was bought before Phase 7),
 * creates initial state as if the monitor just started.
 */
export async function resumeExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    const tradeId = asTradeId(ref) ?? 0;

    // Try loading persisted state. Plan 24-10 (AUD-BUY-002, D-12): an intent-identity position has
    // no exit_state row; its monitor's in-memory state (kept while its timer was cleared) resumes.
    const memory = ref.kind === 'intent' ? liveExitStates.get(positionKey(ref)) : undefined;
    const row = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;

    let state: ExitStateData;
    if (memory) {
        state = memory;
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from its in-memory state',
        );
    } else if (row) {
        state = deserializeExitState(row);
        // Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): resume (and the re-arm after a failed exit, which
        // comes through here) uses the stored probe, decimals and sell tax, never the current snipe
        // amount; a row with no stored probe (written before schema 13) is re-baselined unbaselined.
        if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
        if (state.tiersLegacy === true) legacyTiersSuspended(ctx, tokenAddress, state);
        ctx.log.info(
            {
                token: tokenAddress,
                tradeId,
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                trailing: state.trailingActivated,
                completedTiers: Array.from(state.completedTierIndices),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from DB state',
        );
    } else {
        // No exit_state row -- trade predates Phase 7. Start fresh. Plan 24-17 Task 1 (AUD-EXIT-002, D-29):
        // a failed quote arms the monitor unbaselined here too, never "skipping" the position. Task 2 (D-30):
        // the probe is one-thousandth of the held balance, with the decimals read once.
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);
        const probeAmountRaw = probeAmountFor(balance);
        const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
        const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
        const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
        if (entryPrice === null) {
            ctx.log.error(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
                'Exit monitor resumed UNBASELINED: the price quote failed; stop-loss and trailing start at the first good quote',
            );
            await probeQuoteNull(ctx, tokenAddress, ref, false);
        } else {
            probeQuoteOk(ctx, tokenAddress, ref);
        }

        // The original token amount is the balance (best available approximation), read above.
        state = {
            tradeId,
            ...(ref.kind === 'intent' ? { ref } : {}),
            entryPrice,
            highWaterMark: entryPrice,
            trailingActivated: false,
            completedTierIndices: new Set(),
            originalTokenAmount: balance,
            urgencyStartTs: Date.now(),
            volatilityTracker: new VolatilityTracker(),
            probeAmountRaw,
            ...(tokenDecimals !== null ? { tokenDecimals } : {}),
        };
        if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);
        if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));

        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), entryPrice: entryPrice === null ? null : entryPrice.toFixed(0) },
            'Created fresh exit state for pre-Phase7 trade',
        );
    }

    // Start poll loop (same as startExitMonitor but using loaded/created state); plan 24-17 Task 4
    // (AUD-EXIT-005): one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    liveExitStates.set(positionKey(ref), state);
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

// Plan 27-10 REFACTOR R1 (D-32; named import-time exception E5): bind the monitor re-arm the sell paths
// call (armResumeExitMonitor, armStartExitMonitor). It stores two function references and does no I/O;
// it comes after registerSingleton, so a refused second copy cannot rebind.
bindExitMonitorArm({ resumeExitMonitor, startExitMonitor });
