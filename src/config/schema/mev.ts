// src/config/schema/mev.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for MEV submission. Spec values and their
// comments are carried unchanged from the env-number spec table (NAC-7); the text settings keep the
// required flags and descriptions of the required-key list.

import { numberFields, stringFields } from './fields.ts';

export const MEV_NUMBERS = numberFields({
    // ---- Plan 24-23 Task 4 (AUD-DB-033, 24-REVIEW.md WR-34, D-19, D-22): the five numeric MEV
    // submission keys, read by src/utils/mevStrategies/reconciliation.ts buildReconcileConfig and
    // src/utils/mevStrategies/flashbots.ts bundleTargetBlocks. Defaults unchanged. The two time keys keep
    // the range they had (any positive whole number of ms, up to Node's longest timer): unit tests run
    // real 20 ms windows. The tip ceilings are decimal gwei with at most 9 decimals (the wei value is
    // exact), above 0, up to the gas-price ceilings' 100000. MEV_BUY_TARGET_BLOCKS keeps 1..8, now
    // refused outside it instead of clamped.
    MEV_CONFIRM_WINDOW_MS: {
        default: 45000,
        min: 1,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'bounded confirm-window (ms) to poll receipt+nonce before declaring a bundle genuinely not-landed (~3-4 ETH blocks)',
    },
    MEV_CONFIRM_POLL_MS: {
        default: 4000,
        min: 1,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'poll interval (ms) within the confirm-window',
    },
    MEV_SELL_MAX_PRIORITY_FEE_GWEI: {
        default: 25,
        min: 0,
        max: 100000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description: 'independent SELL-leg priority-fee ceiling (gwei), decoupled from the buy ceiling, still affordability-clamped',
    },
    MEV_BUY_MAX_PRIORITY_FEE_GWEI: {
        default: 25,
        min: 0,
        max: 100000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description: "BUY-leg priority-fee ceiling (gwei), independent of the sell legs' MEV_SELL_MAX_PRIORITY_FEE_GWEI; still affordability-clamped",
    },
    MEV_BUY_TARGET_BLOCKS: {
        default: 3,
        min: 1,
        max: 8,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'number of consecutive blocks (block+1 .. block+N) the SAME signed-once bundle is targeted at, to widen builder coverage',
    },
});

export const MEV_STRINGS = stringFields({
    FLASHBOTS_AUTH_KEY: {
        required: false,
        format: 'privateKey',
        type: 'text',
        description: 'Flashbots authentication signing key (required when eth chain enabled)',
    },
    BLOXROUTE_AUTH_HEADER: { required: false, type: 'text', description: 'bloXroute auth header for BSC MEV protection' },
    MEV_RESERVE_SELL_GAS: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'trimmedLowercase',
        type: 'flag',
        description:
            "When true, a buy's affordability bound reserves the eventual sell (maxGasLimit x (buffered base fee + the sell tip ceiling), + the L1 data fee on Base) so the exit can submit; sells reserve nothing (default: true)",
    },
    MEV_SELL_COINBASE_BRIBE_ENABLED: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'trimmedLowercase',
        type: 'flag',
        description:
            'RESERVED / NOT-YET-WIRED (IN-01, 21.2-13): a coinbase-bribe exit bundle is not implemented — this knob is read NOWHERE in src/ and has NO effect today. The public-mempool fallback is the guaranteed inclusion lever (Finding A). Left registered for a future plan; do not rely on it. (default: false)',
    },
    MEV_BUILDERS: {
        required: false,
        type: 'list',
        description:
            'Per D-PRIVATE-INCLUSION-HARDEN multi-builder fanout: comma-separated registered builder name-tags for the raw eth_sendBundle `builders` field (private builder-to-builder routing, NOT public-mempool exposure). beaverbuild.org + Titan must always be present. (default: flashbots,f1b.io,rsync,beaverbuild.org,builder0x69,Titan,EigenPhi,Gambit Labs,payload,Loki,JetBuilder,tbuilder,bobthebuilder,BTCS,bloXroute,Blockbeelder,Quasar,Eureka,Bombora)',
    },
    MEV_BUY_COINBASE_BRIBE_ENABLED: {
        required: false,
        format: 'choice',
        allowed: ['true', 'false'],
        match: 'trimmedLowercase',
        type: 'flag',
        description:
            'RESERVED / NOT-YET-WIRED (D-QUALITY-FIRST §Q5): a coinbase-bribe buy bundle is not implemented — this knob is read NOWHERE in src/ and has NO effect today. Multi-builder fanout is the guaranteed-private inclusion lever. Left registered for a future plan; do not rely on it. (default: false)',
    },
});
