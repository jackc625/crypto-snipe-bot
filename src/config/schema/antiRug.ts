// src/config/schema/antiRug.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the per-chain anti-rug text settings (the
// live-execute flag and the locker allowlist overlays); the per-chain anti-rug numbers are in
// src/config/schema/chain.ts. Required flags and descriptions are carried unchanged from the
// required-key list.
//
// Per D-ENV-EXAMPLE [USER-BINDING]: every var here also lives in .env.example with default + 1-line
// inline-comment description. WR-08 (iter-1) added ALLOWLIST_EXTRA_V2 and ALLOWLIST_EXTRA_V3 in
// chainRegistry.ts to avoid placing V2-only lockers in the V3 allowlist (or vice versa);
// WR-08-FOLLOWUP (iter-2) registers those vars so operators can discover them via the canonical
// env-vars source-of-truth and so .env.example covers them.

import { stringFields } from './fields.ts';

export const ANTI_RUG_STRINGS = stringFields({
    ETH_ANTIRUG_LIVE_EXECUTE: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'exact',
        type: 'flag',
        description:
            'Anti-rug live-execute flag for ETH (default: false → dry-run; flip to true ONLY after 7-day dry-run with 0 confirmed false positives per D-LIVE-GATE)',
    },
    ETH_ANTIRUG_ALLOWLIST_EXTRA: {
        required: false,
        format: 'addressList',
        type: 'list',
        description:
            'DEPRECATED unified V2+V3 locker overlay for ETH (default: empty; prefer per-pool-type ALLOWLIST_EXTRA_V2 / ALLOWLIST_EXTRA_V3 to avoid placing V2-only lockers in the V3 allowlist or vice versa; deprecation warn fires at startup when set)',
    },
    ETH_ANTIRUG_ALLOWLIST_EXTRA_V2: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V2-only locker checksummed addresses for ETH (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    ETH_ANTIRUG_ALLOWLIST_EXTRA_V3: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V3-only locker checksummed addresses for ETH (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    BSC_ANTIRUG_LIVE_EXECUTE: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'exact',
        type: 'flag',
        description:
            'Anti-rug live-execute flag for BSC (default: false → dry-run; flip to true ONLY after 7-day dry-run with 0 confirmed false positives per D-LIVE-GATE)',
    },
    BSC_ANTIRUG_ALLOWLIST_EXTRA: {
        required: false,
        format: 'addressList',
        type: 'list',
        description:
            'DEPRECATED unified V2+V3 locker overlay for BSC (default: empty; prefer per-pool-type ALLOWLIST_EXTRA_V2 / ALLOWLIST_EXTRA_V3 to avoid placing V2-only lockers in the V3 allowlist or vice versa; deprecation warn fires at startup when set)',
    },
    BSC_ANTIRUG_ALLOWLIST_EXTRA_V2: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V2-only locker checksummed addresses for BSC (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    BSC_ANTIRUG_ALLOWLIST_EXTRA_V3: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V3-only locker checksummed addresses for BSC (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    BASE_ANTIRUG_LIVE_EXECUTE: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'exact',
        type: 'flag',
        description:
            'Anti-rug live-execute flag for Base (default: false → dry-run; flip to true ONLY after 7-day dry-run with 0 confirmed false positives per D-LIVE-GATE)',
    },
    BASE_ANTIRUG_ALLOWLIST_EXTRA: {
        required: false,
        format: 'addressList',
        type: 'list',
        description:
            'DEPRECATED unified V2+V3 locker overlay for Base (default: empty; prefer per-pool-type ALLOWLIST_EXTRA_V2 / ALLOWLIST_EXTRA_V3 to avoid placing V2-only lockers in the V3 allowlist or vice versa; deprecation warn fires at startup when set)',
    },
    BASE_ANTIRUG_ALLOWLIST_EXTRA_V2: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V2-only locker checksummed addresses for Base (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    BASE_ANTIRUG_ALLOWLIST_EXTRA_V3: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V3-only locker checksummed addresses for Base (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    ARB_ANTIRUG_LIVE_EXECUTE: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'exact',
        type: 'flag',
        description:
            'Anti-rug live-execute flag for Arbitrum (default: false → dry-run; flip to true ONLY after 7-day dry-run with 0 confirmed false positives per D-LIVE-GATE)',
    },
    ARB_ANTIRUG_ALLOWLIST_EXTRA: {
        required: false,
        format: 'addressList',
        type: 'list',
        description:
            'DEPRECATED unified V2+V3 locker overlay for Arbitrum (default: empty; prefer per-pool-type ALLOWLIST_EXTRA_V2 / ALLOWLIST_EXTRA_V3 to avoid placing V2-only lockers in the V3 allowlist or vice versa; deprecation warn fires at startup when set)',
    },
    ARB_ANTIRUG_ALLOWLIST_EXTRA_V2: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V2-only locker checksummed addresses for Arbitrum (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
    ARB_ANTIRUG_ALLOWLIST_EXTRA_V3: {
        required: false,
        format: 'addressList',
        type: 'list',
        description: 'V3-only locker checksummed addresses for Arbitrum (operator overlay; preferred over the deprecated unified ALLOWLIST_EXTRA)',
    },
});
