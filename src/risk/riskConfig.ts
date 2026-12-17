import { readEnvNumber, readOptionalEnvNumber } from '../config/envNumber.ts';
import { AlreadyInitializedError } from '../config/initErrors.ts';
import { readOnlyStandIn } from '../config/initStandIn.ts';

const MODULE_NAME = 'risk config';

// --- Config (Research Pattern 4: flat env vars with sensible defaults) ---

interface RiskConfig {
    maxOpenPositions: number;
    maxTotalExposure: number;
    dailyLossPct: number;
    snipeCooldownMs: number;
    maxPositionSize: number | null;
}

// Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every limit is read through the one
// strict parser (src/utils/envNumber.ts), once, in the risk init (plan 27-19; it was when the risk gate
// loaded). Unset or empty means the
// documented default (unchanged); a malformed or out-of-range value (`abc`, `10abc`, `NaN`) throws
// EnvNumberError naming the key, so loading the risk gate, and with it the bot's start, refuses
// instead of running with a limit that every comparison silently passes. MAX_POSITION_SIZE stays
// optional: unset means no extra cap (null), never an invented default (review L221@0b6e6a0).
function loadRiskConfig(): RiskConfig {
    return {
        maxOpenPositions: readEnvNumber('MAX_OPEN_POSITIONS'),
        maxTotalExposure: readEnvNumber('MAX_TOTAL_EXPOSURE'),
        dailyLossPct: readEnvNumber('DAILY_LOSS_PCT'),
        snipeCooldownMs: readEnvNumber('SNIPE_COOLDOWN_MS'),
        maxPositionSize: readOptionalEnvNumber('MAX_POSITION_SIZE'),
    };
}

let loaded: RiskConfig | null = null;

/**
 * Phase 27 plan 27-19 (STRUCT-04, AC-22, AC-24, AC-30; D-08): the risk init. Reads the five limits once
 * (loadRiskConfig: the same five reads, the same refusal of a malformed value), at the point of the boot
 * where the risk gate's module used to load. A second call throws AlreadyInitializedError and reads nothing.
 */
export function initRiskConfig(): void {
    if (loaded !== null) throw new AlreadyInitializedError(MODULE_NAME);
    loaded = loadRiskConfig();
}

/** Whether initRiskConfig has run in this module instance. */
export function isRiskConfigInitialized(): boolean {
    return loaded !== null;
}

/**
 * The limits as the risk gate reads them (`riskConfig.maxOpenPositions`): a read-only stand-in whose fields
 * throw NotInitializedError before initRiskConfig (AC-23). Field order as loadRiskConfig builds them.
 */
export const riskConfig = readOnlyStandIn<RiskConfig>(
    MODULE_NAME,
    { maxOpenPositions: true, maxTotalExposure: true, dailyLossPct: true, snipeCooldownMs: true, maxPositionSize: true },
    () => loaded,
);
