import { readEnvNumber, readOptionalEnvNumber } from '../config/envNumber.ts';

// --- Config (Research Pattern 4: flat env vars with sensible defaults) ---

interface RiskConfig {
    maxOpenPositions: number;
    maxTotalExposure: number;
    dailyLossPct: number;
    snipeCooldownMs: number;
    maxPositionSize: number | null;
}

// Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every limit is read through the one
// strict parser (src/utils/envNumber.ts), once, when this module loads. Unset or empty means the
// documented default (unchanged); a malformed or out-of-range value (`abc`, `10abc`, `NaN`) throws
// EnvNumberError naming the key, so loading the risk gate, and with it the bot's start, refuses
// instead of running with a limit that every comparison silently passes. MAX_POSITION_SIZE stays
// optional: unset means no extra cap (null), never an invented default (review L221@0b6e6a0).
export function loadRiskConfig(): RiskConfig {
    return {
        maxOpenPositions: readEnvNumber('MAX_OPEN_POSITIONS'),
        maxTotalExposure: readEnvNumber('MAX_TOTAL_EXPOSURE'),
        dailyLossPct: readEnvNumber('DAILY_LOSS_PCT'),
        snipeCooldownMs: readEnvNumber('SNIPE_COOLDOWN_MS'),
        maxPositionSize: readOptionalEnvNumber('MAX_POSITION_SIZE'),
    };
}
