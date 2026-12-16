/** One numeric setting: its documented default and the range the bot enforces. */
export interface EnvNumberSpec {
    /** The documented default, or null for an optional key that has no numeric default. */
    default: number | null;
    /** Required when default is null: what unset means, in plain words (for example "uses per-chain snipeAmount"). */
    unsetText?: string;
    min: number;
    max: number;
    integer: boolean;
    allowZero: boolean;
    /** The unit shown in the error, for example "ms" or "ETH". */
    unit: string;
    /**
     * Most digits allowed after the decimal point (plan 24-09 Task 1): native-currency amounts the
     * bot passes to ethers parseEther as text carry 18, the most parseEther accepts, so a value that
     * would throw inside a buy is refused at boot instead.
     */
    maxDecimals?: number;
    /** The one-line description, as .env.example carries it. */
    description: string;
}

/** A per-chain setting `<PREFIX>_<SUFFIX>`: the spec, with per-chain defaults where they differ. */
export interface ChainEnvNumberSpec extends EnvNumberSpec {
    defaults?: { eth: number | null; bsc: number | null; base: number | null; arb: number | null };
}

/** The chain prefixes of `<PREFIX>_<SUFFIX>` keys (src/chainRegistry.ts templates). */
export const CHAIN_PREFIXES = ['ETH', 'BSC', 'BASE', 'ARB'] as const;
export type ChainPrefix = (typeof CHAIN_PREFIXES)[number];

/**
 * Every numeric key read through the parser, by full key. Each fix that moves a consumer adds its
 * keys in its own behavior commit.
 */
export const ENV_NUMBER_SPECS: Readonly<Record<string, EnvNumberSpec>> = Object.freeze({
    // The range is the one src/bot.ts enforces today (it accepts any positive whole number of ms),
    // and nothing narrower: min 1, no zero, and at most 2147483647, the largest delay Node's
    // setTimeout honours (a larger value is reset by Node to 1 ms). D-19's strictness (`10abc`,
    // `abc` refused instead of falling back) is the only change, and it lands with the consumer in
    // plan 24-09 Task 1.
    SIGINT_GRACE_MS: {
        default: 8000,
        min: 1,
        max: 2147483647,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'two-stage SIGINT grace period (ms) before force-exit',
    },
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
    // Plan 24-05 (AUD-TX-003, OD-17, D-06): read by src/utils/nonceAuthority.ts at every queued
    // acquire (and once at boot, so a bad value refuses to start). Sized in 24-FIX-PROTOCOL.md
    // section 11: the longest legitimate routine hold is about 384 s (4 buy attempts), so 450 s fails
    // no waiter behind a legitimate hold. Plan 24-23 Task 4 (AUD-DB-028, 24-REVIEW.md CR-17): the
    // minimum is 400 s, above that 384 s hold, so a routine exit waiting behind a buy is never dropped
    // by a bound shorter than the hold it waits for; at most 1 h.
    NONCE_LOCK_WAIT_MS: {
        default: 450000,
        min: 400000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest a routine signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
    // The anti-rug (priority) lane's bound: one anti-rug sell behind another (about 120 s) plus margin.
    // Plan 24-23 Task 4 (AUD-DB-028, CR-17): the minimum is that 120 s, so a queued anti-rug sell is
    // never dropped (D-06: it never runs later) before the one ahead of it can finish.
    NONCE_LOCK_PRIORITY_WAIT_MS: {
        default: 150000,
        min: 120000,
        max: 3600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description: 'longest an anti-rug signing op waits for the wallet nonce lock; at the bound it is dropped (never runs later) and alerted',
    },
    // ---- Plan 24-12 Task 10 (D-04, D-05; 24-FIX-PROTOCOL.md section 11): the settle bound of a public
    // transaction inside the wallet lock (about 5 ETH blocks). At the bound the settle re-reads the receipt
    // and the nonce and, while the nonce is still pending, resends it on the same nonce at a valid bump.
    PUBLIC_TX_WAIT_MS: {
        default: 60000,
        min: 5000,
        max: 600000,
        integer: true,
        allowZero: false,
        unit: 'ms',
        description:
            'how long a public transaction may stay unmined inside the wallet lock before it is resent on the same nonce at a higher fee (capped by the gas ceilings); the lock is kept until the nonce settles',
    },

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
    // meaning); the default is the configured buy slippage CONFIG.slippagePercent, 5.
    DELIBERATE_BUY_SLIPPAGE_PCT: {
        default: 5,
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'slippage (%) for the deliberate PUBLIC buy; reuses the configured buy slippage CONFIG.slippagePercent',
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
