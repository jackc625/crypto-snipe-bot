import { parsePartialSellTargets, readEnvNumber, readEnvText, trailingRangeProblem, type PartialTier } from '../config/envNumber.ts';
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
 * Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): TRAILING_MAX_PCT through the parser, and the
 * one cross-key rule of the trailing trio: the minimum may not exceed the maximum (the effective
 * percentage is clamped into [min, max], which has no meaning when min is above max). Throws an Error
 * naming both keys, so the load refuses (moved here from the legacy CONFIG in plan 27-17; the boot's
 * schema validation refuses the same pair first).
 */
function trailingMaxChecked(): number {
    const min = readEnvNumber('TRAILING_MIN_PCT');
    const max = readEnvNumber('TRAILING_MAX_PCT');
    const problem = trailingRangeProblem(min, max);
    if (problem !== null) throw new Error(problem);
    return max;
}

/**
 * Build ExitConfig. Called once at module load. Phase 27 plan 27-17 (AC-28, OD-63): the settings come
 * from the config readers (the keys the legacy CONFIG read, with the same parser and the same values,
 * read when this module loads as the legacy CONFIG read them when it loaded); the poll interval, the
 * urgency window and the volatility figures are the constants the legacy CONFIG held (D-04, D-17).
 */
export function buildExitConfig(): ExitConfig {
    const trailingStopPct = readEnvNumber('TRAILING_STOP_PCT');
    const trailingMinPct = readEnvNumber('TRAILING_MIN_PCT');
    const trailingMaxPct = trailingMaxChecked();
    const stopLossPct = readEnvNumber('STOP_LOSS_PCT');
    const tiers = parsePartialSellTargets(readEnvText('PARTIAL_SELL_TARGETS') || '');
    if (tiers.length > 0) {
        log.info({ tiers }, 'Partial sell targets configured');
    }

    return {
        trailingStopPct,
        trailingMinPct,
        trailingMaxPct,
        stopLossPct,
        partialSellTiers: tiers,
        pollIntervalMs: 5000, // D-04: hardcoded 5s
        urgencyWindowMs: 30 * 60 * 1000, // D-17: hardcoded 30 min
        volatilityBaselineCV: 0.03,
        volatilityMaxSamples: 60, // 5 minutes at 5s polls
        volatilityMinSamples: 12, // 1 minute minimum
    };
}

export const exitConfig = buildExitConfig();
