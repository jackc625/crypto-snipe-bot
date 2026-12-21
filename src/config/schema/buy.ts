// src/config/schema/buy.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the buy-time affordability gate and the
// deliberate buy. Spec values and their comments are carried unchanged from the env-number spec table
// (NAC-7).

import { numberFields } from './fields.ts';

export const BUY_NUMBERS = numberFields({
    // src/preflight.ts buy-time affordability gate: base-fee multipliers. The accepted range is kept
    // (any positive value; multipliers below 1 are AUD-DB-020, owned by the Phase 27 env schema);
    // 100x is far above any base-fee spike the gate prices.
    EXIT_GATE_SELL_GAS_BUFFER: {
        default: 2,
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'x base fee',
        description: 'multiplier on base fee when reserving worst-case public-exit gas for the buy-time affordability gate',
    },
    DELIBERATE_BUY_GAS_BUFFER: {
        default: 2,
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'x base fee',
        description: 'multiplier on base fee when reserving worst-case deliberate-buy gas for the entry-affordability gate',
    },
    // src/bot.ts deliberate buy. Slippage is a percentage (any positive value up to 100 had a
    // meaning); the default is the routine buy slippage, ROUTINE_SLIPPAGE_PERCENT (5; the legacy CONFIG.slippagePercent).
    DELIBERATE_BUY_SLIPPAGE_PCT: {
        default: 5,
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'slippage (%) for the deliberate PUBLIC buy; the default is the routine buy slippage (5%)',
    },
    // At least one private attempt; 10 is far more than one deliberate buy's window can use.
    DELIBERATE_BUY_PRIVATE_ATTEMPTS: {
        default: 2,
        min: 1,
        max: 10,
        integer: true,
        allowZero: false,
        unit: 'attempts',
        description: 'private submission budget for the explicit deliberate buy before the public fallback',
    },
});
