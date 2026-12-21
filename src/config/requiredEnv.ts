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
// Phase 27 plan 27-19 (STRUCT-04, AC-21; D-08; 27-PLACEMENT.md M1 and section 7): the validation no longer
// runs when this module loads; each entry calls it where the module loaded before (app/main.ts after the
// bot's modules load, before the database opens; the preflight and audit scripts after the module that
// loaded it). The caller passes the logger, so config imports nothing outside src/config/ (M1), and the
// fatal line is the one the root logger wrote before.

/** The logger method the validation writes its refusal with (the root logger's fatal). */
export interface FatalLog {
    fatal(obj: object, msg: string): void;
}

/**
 * The boot's settings validation: the presence check, then the whole config schema. A refusal writes one
 * fatal line through `log` and exits 1. Exported for the entries, its tests and the env snapshot, which
 * finds the module by this name.
 */
export function validateEnvVars(log: FatalLog): void {
    const missing = missingRequiredSettings();
    if (missing.length > 0) {
        log.fatal({ missing }, 'Missing required environment variables');
        process.exit(1);
    }
    const invalid = invalidSettings(settingsEnv());
    if (invalid.length > 0) {
        log.fatal({ invalid }, 'Invalid environment variables');
        process.exit(1);
    }
}
// --- End Validation ---
