// src/config/schema/risk.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the risk gate limits. Spec values and their
// comments are carried unchanged from the env-number spec table (NAC-7).

import { numberFields } from './fields.ts';

export const RISK_NUMBERS = numberFields({
    // ---- Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): the risk and config keys. Each default is
    // the value the code enforced before this plan (D-20: defaults unchanged); each range keeps every
    // value that had a meaning and refuses what silently switched a limit off (one-line reason each).
    //
    // src/riskManager.ts canSnipe (risk gate). 0 stops every new buy (the documented halt, as
    // preflight's own parse allowed); 1000 is far above any wallet this bot funds (the preflight
    // floor multiplies the snipe amount by it).
    MAX_OPEN_POSITIONS: {
        default: 10,
        min: 0,
        max: 1000,
        integer: true,
        allowZero: true,
        unit: 'positions',
        description: 'most positions held open at once across all chains; 0 stops every new buy',
    },
    // A cap of 0 refuses every buy (a halt, not a disabled limit); 1000000 native units is above any
    // balance the bot could hold. Negative values had no meaning and are refused.
    MAX_TOTAL_EXPOSURE: {
        default: 10,
        min: 0,
        max: 1000000,
        integer: false,
        allowZero: true,
        unit: 'native units',
        description:
            'most native currency held in open positions at once, compared per native currency (ETH chains eth, base, arb share one total, BNB bsc has its own); a buy that would pass it is refused',
    },
    // Percent of the chain's max capital; 0 is refused because the breaker would read "tripped"
    // with no loss at all (a loss of 0 already reaches a limit of 0).
    DAILY_LOSS_PCT: {
        default: 10,
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'daily-loss breaker: new buys on a chain stop once its 24 h realized loss reaches this percent of the chain max capital',
    },
    // 0 keeps today's meaning, no cooldown (the concurrency tests and the fork rehearsals rely on
    // it); one day is the longest wait that is still a cooldown.
    SNIPE_COOLDOWN_MS: {
        default: 30000,
        min: 0,
        max: 86400000,
        integer: true,
        allowZero: true,
        unit: 'ms',
        description: 'least time between two buys on one chain; 0 means no cooldown',
    },
    // Optional (review L221@0b6e6a0): unset means no extra cap beyond the per-chain snipe amount, read
    // with readOptionalEnvNumber, never an invented default. A cap of 0 would refuse every buy, which
    // MAX_OPEN_POSITIONS=0 already expresses, so 0 is refused here as meaningless.
    MAX_POSITION_SIZE: {
        default: null,
        unsetText: 'uses per-chain snipeAmount',
        min: 0,
        max: 1000,
        integer: false,
        allowZero: false,
        unit: 'native units',
        description: 'hard cap on native currency per buy; a buy above it is refused, never reduced',
    },
});
