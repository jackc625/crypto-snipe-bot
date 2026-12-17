import { logger } from '../infra/logger.ts';
import { invalidSettings, missingRequiredSettings, settingsEnv } from './envNumber.ts';

// --- Startup Environment Validation ---
// Phase 27 plan 27-15 (D-05, STRUCT-02): the required keys and their descriptions come from the zod
// config schema (the schema's text settings marked required, in the order the required-key list gave
// them). The check is today's: a key whose value is unset or empty is missing.
// Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): ETH_RPC_URL is required when eth is enabled, with
// ALCHEMY_URL as its alias (missingRequiredSettings); the line names the key, never a value.
// Phase 27 plan 27-17 (AC-29, NAC-8; OD-63, AUD-DB-016): then every setting against the whole config
// schema (invalidSettings: type, format, range, required-when and the cross-key rules), not presence
// only; a refusal is one fatal line listing every problem in the builders' words (D-06), then exit 1,
// as the presence check does. The process environment goes to the schema as it is (settingsEnv).

/**
 * The boot's settings validation: the presence check, then the whole config schema. Runs once when this
 * module loads (the orchestrator and the provider module import it); exported for its tests and for the
 * env snapshot, which finds the module by this name.
 */
export function validateEnvVars(): void {
    const missing = missingRequiredSettings();
    if (missing.length > 0) {
        logger.fatal({ missing }, 'Missing required environment variables');
        process.exit(1);
    }
    const invalid = invalidSettings(settingsEnv());
    if (invalid.length > 0) {
        logger.fatal({ invalid }, 'Invalid environment variables');
        process.exit(1);
    }
}

validateEnvVars();
// --- End Validation ---
