// src/config/schema/runtime.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the bot's runtime bounds. Spec values are
// carried unchanged from the env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

export const RUNTIME_NUMBERS = numberFields({
    // Plan 24-05 (AUD-TX-008, OD-54, D-04): read by src/utils/provider.ts for every HTTP provider
    // request and every relay request on the signing path. The default is the documented 15000;
    // 1 s to 2 min keeps a value that is neither instant nor longer than any confirm window.
    RPC_TIMEOUT_MS: {
        default: 15000,
        min: 1000,
        max: 120000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'wall-clock bound on every RPC and relay call; a timed-out call is reconciled from chain truth, it never releases the nonce lock early',
    },
});
