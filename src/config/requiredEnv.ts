import { logger } from '../infra/logger.ts';
import { missingRequiredSettings } from './envNumber.ts';

// --- Startup Environment Validation ---
// Phase 27 plan 27-15 (D-05, STRUCT-02): the required keys and their descriptions come from the zod
// config schema (the schema's text settings marked required, in the order the required-key list gave
// them). The check is today's: a key whose value is unset or empty is missing.
// Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): ETH_RPC_URL is required when eth is enabled, with
// ALCHEMY_URL as its alias (missingRequiredSettings); the line names the key, never a value.

function validateEnvVars(): void {
    const missing = missingRequiredSettings();
    if (missing.length > 0) {
        logger.fatal({ missing }, 'Missing required environment variables');
        process.exit(1);
    }
}

validateEnvVars();
// --- End Validation ---
