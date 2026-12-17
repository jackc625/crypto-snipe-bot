// src/config/schema/exit.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the exit settings (the watchdog budget, the
// stops, the sell fallbacks and the liquidity-lock floor). Spec values and their comments are carried
// unchanged from the env-number spec table (NAC-7); PARTIAL_SELL_TARGETS keeps its required flag and
// description from the required-key list.

import { numberFields, stringFields } from './fields.ts';

// The watchdog budget sits ahead of the MEV keys in the schema's (today's) order, so it is its own export.
export const EXIT_WATCHDOG_NUMBERS = numberFields({
    // ---- Plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22). The exit-worker watchdog
    // (src/bot.ts) and the anti-rug exit's own bound (src/anti-rug/exitTrigger.ts) share this budget.
    // A unit suffix such as `60s`, which used to be read as 60, is refused; 2147483647 ms is the
    // longest delay Node's timers honour. Plan 24-23 Task 4 (AUD-DB-028, 24-REVIEW.md CR-17): at the
    // bound the exit is abandoned, so a budget under one private attempt cannot sell at all. The
    // minimum is 50000, and GLOBAL_CROSS_KEY_RULES below also refuses a budget under
    // MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (the defaults are exactly 60000 = 45000 + 15000).
    WATCHDOG_BUDGET_MS: {
        default: 60000,
        min: 50000,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description:
            'floor (ms) under each exit watchdog, which gives the exit up at the longer of this and its own ladder bound; at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (one confirm window plus one RPC bound)',
    },
});

export const EXIT_NUMBERS = numberFields({
    // ---- Plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the exit settings. Defaults unchanged (the
    // values src/config.ts and src/exitEngine.ts enforced). Percentages of a price move are above 0
    // and below 100: 0 sells at the first tick (a trailing or fixed stop at the peak or the entry
    // price), 100 or more puts the stop price at or below 0, where it can never fire.
    TRAILING_STOP_PCT: {
        default: 15,
        min: 0,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'trailing stop pullback percent from the peak; active from 2x',
    },
    TRAILING_MIN_PCT: {
        default: 5,
        min: 0,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'minimum trailing stop percent after volatility and urgency adjustment',
    },
    TRAILING_MAX_PCT: {
        default: 40,
        min: 0,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'maximum trailing stop percent after volatility adjustment',
    },
    STOP_LOSS_PCT: {
        default: 25,
        min: 0,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'fixed stop-loss percent below entry, active before trailing activates',
    },
    // Routine private sell attempts before the public fallback. 0 keeps its meaning (straight to the
    // public fallback); 10 attempts is longer than any exit window.
    MEV_SELL_FALLBACK_ATTEMPTS: {
        default: 2,
        min: 0,
        max: 10,
        integer: true,
        allowZero: true,
        unit: 'attempts',
        description: 'routine private sell attempts before the public-mempool fallback',
    },
    // The anti-rug public fallback's slippage percent: at least 0.01 and at most 99 (the public floor
    // helper clamped anything higher to 99; the anti-rug 10 % floor below it still applies at use).
    // Emergency Sell All uses it as set on both legs (plan 24-27, AUD-EXIT-045, D-48); under 0.01 it
    // rounds to 0 bps, which would refuse every Emergency floor, so it is refused at boot.
    MEV_SELL_ANTIRUG_SLIPPAGE_PCT: {
        default: 15,
        min: 0.01,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'public-fallback slippage percent for anti-rug exits (at least 10 at use), and both legs of Emergency Sell All as set',
    },
    // The dust threshold in basis points of the original token amount. 0 keeps its meaning (only the
    // absolute floor counts); above 100 bps (1 %) a still-held remainder would be torn down as a
    // genuine close, removing its anti-rug protection.
    EXIT_DUST_THRESHOLD_BPS: {
        default: 1,
        min: 0,
        max: 100,
        integer: true,
        allowZero: true,
        unit: 'bps',
        description: 'dust threshold in basis points of the original token amount; at or under it a balance is a genuine close',
    },
    // Consecutive routine failed exits before routine retries pause: at least 1 (0 paused them after
    // the first failure).
    EXIT_ROUTINE_MAX_FAILURES: {
        default: 5,
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'failures',
        description: 'consecutive routine failed exits before routine retries pause and alert',
    },
    // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28; 24-17 reuses it for D-29): consecutive exit polls
    // without a usable quote before the one streak alert; at least 1 poll (6 = 30 s at the 5 s poll).
    EXIT_NULL_QUOTE_ALERT_COUNT: {
        default: 6,
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'polls',
        description: 'consecutive exit polls without a usable quote before one alert; covers the price probe (D-29) and the sell quote (D-28)',
    },
    // Plan 24-11 (AUD-BUY-028, OD-30, D-15): the V2 liquidity-lock gate's minimum locked share. A whole
    // percent from 1 (0 would pass a pair with nothing locked) to 100; the gate compares it in basis
    // points with src/utils/safetyProviders/lockShare.ts computeLockedShare.
    LP_LOCK_MIN_PCT: {
        default: 80,
        min: 1,
        max: 100,
        integer: true,
        allowZero: false,
        unit: 'percent',
        description: 'minimum share of the LP supply held in active locks or burned, summed across lock providers; burn addresses count as locked',
    },
});

export const EXIT_STRINGS = stringFields({
    PARTIAL_SELL_TARGETS: {
        required: false,
        format: 'partialSellTargets',
        type: 'list',
        description: 'Partial sell tiers, e.g. "2x:50,5x:25" (default: empty = no partial sells)',
    },
});
