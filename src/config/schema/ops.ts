// src/config/schema/ops.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the operations checks (mid-run wallet
// re-check, stale-position thresholds). Spec values and their comments are carried unchanged from the
// env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

export const OPS_NUMBERS = numberFields({
    // src/bot.ts mid-run wallet re-check. The minimum is the one the bot enforced (10 s); 2147483 s is
    // the longest interval Node's timers honour (2147483647 ms), so only malformed text is newly refused.
    MID_RUN_CHECK_INTERVAL_SEC: {
        default: 300,
        min: 10,
        max: 2147483,
        integer: false,
        allowZero: false,
        unit: 's',
        description: 'periodic mid-run wallet re-check interval in seconds',
    },
    // src/preflight.ts stale-position scan. 0 always fell back to the default, so it is refused; one
    // year is older than any position the scan could still be warning about.
    STALE_WARN_SEC: {
        default: 120,
        min: 0,
        max: 31536000,
        integer: false,
        allowZero: false,
        unit: 's',
        description: 'stale-position warn threshold in seconds',
    },
    STALE_ERROR_SEC: {
        default: 600,
        min: 0,
        max: 31536000,
        integer: false,
        allowZero: false,
        unit: 's',
        description: 'stale-position error threshold in seconds',
    },
});
