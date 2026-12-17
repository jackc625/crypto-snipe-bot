import { logger } from '../infra/logger.ts';
import { REQUIRED_SETTINGS } from './envNumber.ts';

// --- Startup Environment Validation ---
// Phase 27 plan 27-15 (D-05, STRUCT-02): the required keys and their descriptions come from the zod
// config schema (REQUIRED_SETTINGS, the schema's text settings marked required, in the order the
// required-key list gave them). The check is today's: a key whose value is unset or empty is missing.

function validateEnvVars(): void {
    const missing: string[] = [];
    for (const spec of REQUIRED_SETTINGS) {
        if (!process.env[spec.name]) {
            missing.push(`  - ${spec.name}: ${spec.description}`);
        }
    }
    if (missing.length > 0) {
        logger.fatal({ missing: missing.map((m) => m.trim().replace(/^- /, '')) }, 'Missing required environment variables');
        process.exit(1);
    }
}

validateEnvVars();
// --- End Validation ---
