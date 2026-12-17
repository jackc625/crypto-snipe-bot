// src/config/schema/mev.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for MEV submission. Spec values and their
// comments are carried unchanged from the env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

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
