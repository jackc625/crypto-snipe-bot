import { CONFIG } from '../config/legacy.ts';
import { parsePartialSellTargets, type PartialTier } from '../config/envNumber.ts';
import { log } from './log.ts';

// Plan 27-17 (AC-29, OD-63): the partial-sell parser moved into the config schema, which checks the
// value at boot with it; re-exported here for the exit engine's readers.
export { parsePartialSellTargets };
export type { PartialTier };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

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
