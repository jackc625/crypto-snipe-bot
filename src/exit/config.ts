import { CONFIG } from '../config/legacy.ts';
import { log } from './log.ts';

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

/** Plan 24-17 Task 9 (AUD-EXIT-025, D-36): a partial-sell target's stored key, its multiple as a decimal string. */
export function tierTargetKey(multiple: number): string {
    return String(multiple);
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
