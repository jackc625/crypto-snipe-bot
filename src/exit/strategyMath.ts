import { positionKey, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import { mayBeMissing } from '../infra/guardReads.ts';
import { type PartialTier, tierTargetKey, exitConfig } from './config.ts';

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
    /**
     * Phase 27 plan 27-21 (AUD-API-012, D-22): the last per-token probe price this monitor's poll computed (WETH wei
     * per whole token, the poll's own price), the token's decimals it was computed with, and when (ms since the
     * epoch). Written by the poll with no read of its own; in memory only (serializeExitState does not write it).
     * The dashboard broadcast values the position with it while it is fresh (src/api/helpers/positions.ts).
     */
    lastQuote?: ExitLastQuote;
}

/** Plan 27-21 (AUD-API-012, D-22): one probe price the exit poll computed (see ExitStateData.lastQuote). */
export interface ExitLastQuote {
    pricePerToken: number;
    decimals: number;
    at: number;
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
            const parsed: unknown = JSON.parse(json);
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
    const legacyTierList = mayBeMissing(row.partial_tiers_completed) ?? '[]';
    const storedTargets: string[] = [];
    try {
        const parsed: unknown = row.partial_tiers_completed_targets ? JSON.parse(row.partial_tiers_completed_targets) : [];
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

/** Mark partial-sell tier targets completed on a state (current targets as indices, others kept as extra targets). */
export function markTargetsCompleted(state: ExitStateData, targets: readonly string[]): void {
    for (const t of targets) {
        const index = exitConfig.partialSellTiers.findIndex((tier) => tierTargetKey(tier.multiple) === t);
        if (index >= 0) state.completedTierIndices.add(index);
        else if (!(state.extraCompletedTargets ?? []).includes(t)) state.extraCompletedTargets = [...(state.extraCompletedTargets ?? []), t];
    }
}
