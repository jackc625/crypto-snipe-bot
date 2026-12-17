// src/config/schema/dashboard.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the dashboard. Spec values and their
// comments are carried unchanged from the env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

export const DASHBOARD_NUMBERS = numberFields({
    // src/api/server.ts (dashboard). 0 keeps today's meaning (review L220@0b6e6a0): the OS picks a
    // free port, which the real-boot fixtures use; the start log reports the port actually bound.
    DASHBOARD_PORT: {
        default: 8080,
        min: 0,
        max: 65535,
        integer: true,
        allowZero: true,
        unit: 'port',
        description: 'dashboard API port; 0 lets the OS pick a free port (the start log shows the port bound)',
    },
});
