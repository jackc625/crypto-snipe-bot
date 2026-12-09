// src/utils/envNumber.ts
//
// Phase 24 plan 24-02 Task 9 (CAP-06 groundwork; rulings D-19, D-20, D-22): the ONE strict parser for
// numeric settings, and the one spec table it reads. No consumer yet: the fixing plans move each key
// to it in the behavior commit of the finding it fixes (24-09 moves the risk, config, exit and
// anti-rug keys, and SIGINT_GRACE_MS in src/bot.ts), so this module changes no bot behavior.
//
// Why a separate module (not src/config.ts): config.ts reads the environment at import and is
// imported by modules the dashboard routes and preflight already load; this module has no
// import-time side effects and no imports at all, so any consumer can import it without changing
// load order.
//
// Rules (24-FIX-PROTOCOL.md section 6):
//   - undefined, '' and whitespace-only mean the documented default (D-19: empty = unset).
//   - anything else must match the WHOLE trimmed string as a decimal number (integer-only for an
//     integer spec): `abc`, `ten`, `10abc`, `NaN`, `Infinity`, `60s`, `1e3`, `0x10` are refused,
//     never read as a prefix and never replaced by the default (the fail-open shape of
//     parseInt(raw || 'default') this replaces).
//   - a value outside [min, max], or 0 where allowZero is false, is refused.
//   - a refusal throws EnvNumberError (code ENV_NUMBER_INVALID) naming the key, the value and the
//     allowed range, so boot can refuse with a message the operator can act on.
//   - an optional key with no numeric default (default: null, for example MAX_POSITION_SIZE: unset
//     means "no extra cap") is read with readOptionalEnvNumber, which returns null when unset; it
//     never invents a default (D-20), and a malformed value still throws.
// There is no lenient mode and no switch that restores the old parsing (AC-69).
//
// Every key in these tables must appear in .env.example with its default and a one-line
// description (AC-62; test/unit/envExampleSpecs.test.ts enforces it), and in test/.env.test
// (test/unit/rails/envExampleSync.test.ts keeps the two key sets equal).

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

/** A non-numeric key a new rule reads (for example 24-11's TELEGRAM_ALLOW_MODE). */
export interface EnvRuleKey {
    key: string;
    /** When the key is required (for example: the Telegram listener is configured). */
    requiredWhen?: (env: NodeJS.ProcessEnv) => boolean;
    /** The bracketed label .env.example shows for a required key, for example "REQUIRED when the Telegram listener is configured". */
    requiredLabel?: string;
    /** The allowed values, each of which .env.example must name. */
    allowed?: string[];
    description: string;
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

/** Every per-chain numeric key, by suffix (empty until a fix registers one). */
export const CHAIN_ENV_NUMBER_SPECS: Readonly<Record<string, ChainEnvNumberSpec>> = Object.freeze({
    // Plan 24-05 (AUD-TX-012, OD-54, D-04): read by src/chainRegistry.ts for every chain. Today's
    // public route already waits tx.wait(3), so 3 is the default on every chain; 64 blocks is ETH
    // finality (two epochs), the most any chain here needs.
    CONFIRM_DEPTH: {
        default: 3,
        min: 1,
        max: 64,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description:
            'confirmation depth: a reported inclusion is re-checked once the head reaches inclusion + depth - 1; a reorged-out buy or sell is repaired and alerted',
    },
    // Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): every factory HTTP poll also re-reads the last
    // <PREFIX>_FACTORY_RESCAN_BLOCKS blocks behind the head, de-duplicated by pair, so a launch the
    // head read missed is evaluated once. Sized to about 36 s at the template block time (ETH 12 s,
    // BSC 3 s, Base 2 s, Arbitrum 0.25 s); 0 turns the rescan off; at most 200 blocks.
    FACTORY_RESCAN_BLOCKS: {
        default: 3,
        defaults: { eth: 3, bsc: 12, base: 18, arb: 144 },
        min: 0,
        max: 200,
        integer: true,
        allowZero: true,
        unit: 'blocks',
        description: 'blocks each factory poll also re-reads behind the head, so a launch the head read missed is evaluated once',
    },

    // ---- Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): the per-chain risk and config keys read by
    // src/chainRegistry.ts. Per-chain defaults are the CHAIN_TEMPLATES values (unchanged); the
    // registry keeps the operator's text for the native amounts it hands to parseEther.
    //
    // Native currency per buy. 0 is not a buy; 1000 native units is above any wallet this bot funds.
    SNIPE_AMOUNT: {
        default: 0.01,
        defaults: { eth: 0.01, bsc: 0.05, base: 0.005, arb: 0.005 },
        min: 0,
        max: 1000,
        integer: false,
        allowZero: false,
        maxDecimals: 18,
        unit: 'native units',
        description: 'native currency per buy on this chain',
    },
    // The chain's capital (deployment cap and daily-loss base). 0 would make the daily-loss breaker
    // read "tripped" with no loss, so it is refused; 1000000 native units is above any balance.
    MAX_CAPITAL: {
        default: 1,
        defaults: { eth: 1, bsc: 5, base: 0.5, arb: 0.5 },
        min: 0,
        max: 1000000,
        integer: false,
        allowZero: false,
        maxDecimals: 18,
        unit: 'native units',
        description: 'max native currency deployed on this chain; also the base of the daily-loss limit',
    },
    // The V3 pool liquidity floor. 0 would let any pool pass the depth check, so it is refused.
    MIN_LIQUIDITY: {
        default: 0.5,
        defaults: { eth: 0.5, bsc: 1, base: 0.1, arb: 0.1 },
        min: 0,
        max: 1000000,
        integer: false,
        allowZero: false,
        maxDecimals: 18,
        unit: 'native units',
        description: 'minimum pool liquidity in native units for a V3 launch to be bought',
    },
    // The preflight wallet-floor gas buffer. 0 keeps its meaning (no extra buffer); a negative buffer
    // had none and is refused; 1000 native units is above any balance this bot funds.
    GAS_BUFFER: {
        default: 0.005,
        defaults: { eth: 0.005, bsc: 0.003, base: 0.0005, arb: 0.0005 },
        min: 0,
        max: 1000,
        integer: false,
        allowZero: true,
        maxDecimals: 18,
        unit: 'native units',
        description: 'preflight wallet-floor gas buffer in native units',
    },
    // RPC head-age tolerance. Any positive finite value was accepted and is kept (a test boots with
    // 1e9 s); Infinity and malformed text, which used to pass or fall back, are refused.
    BLOCK_AGE_TOLERANCE_SEC: {
        default: 300,
        defaults: { eth: 300, bsc: 60, base: 30, arb: 30 },
        min: 0,
        max: 1000000000000,
        integer: false,
        allowZero: false,
        unit: 's',
        description: 'preflight block-age tolerance in seconds; an older RPC head fails preflight',
    },
    // Buy-gate tax thresholds in basis points: 0 refuses any taxed token (a meaning); 10000 is 100%.
    MAX_BUY_TAX_BPS: {
        default: 1000,
        min: 0,
        max: 10000,
        integer: true,
        allowZero: true,
        unit: 'bps',
        description: 'max buy tax in basis points the buy gate accepts',
    },
    MAX_SELL_TAX_BPS: {
        default: 1000,
        min: 0,
        max: 10000,
        integer: true,
        allowZero: true,
        unit: 'bps',
        description: 'max sell tax in basis points the buy gate accepts',
    },

    // ---- Plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22): the per-chain anti-rug numbers read by
    // src/chainRegistry.ts. Defaults are the CHAIN_TEMPLATES values (unchanged).
    //
    // Signal 1's LP-removal threshold, a percentage. 0 is refused: it would trip on any LP decrease
    // at all (an empty value used to become 0 this way). At most 99 (plan 24-23 Task 5, AUD-DB-029):
    // the detector trips on lpRemovedPct > this value and lpRemovedPct is at most 100, so 100 could
    // never be exceeded and would turn signal 1 off, as 100 would for the exit percentages above.
    ANTIRUG_LP_REMOVAL_PCT: {
        default: 50,
        min: 0,
        max: 99,
        integer: false,
        allowZero: false,
        unit: 'percent',
        description: 'signal 1: percent of LP removed vs baseline that trips the threshold',
    },
    // Blocks to confirm before an exit fires: at least 1 (0 dispatched with no confirmation at all);
    // 1000 blocks is longer than any rug response can wait on any chain here.
    ANTIRUG_CONFIRM_BLOCKS: {
        default: 1,
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'confirm-after-N-blocks before an anti-rug exit fires',
    },
    // The breaker trips after N anti-rug exits in its window: at least 1 (the bound it enforced).
    ANTIRUG_CIRCUIT_BREAKER_TRIGGERS: {
        default: 3,
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'exits',
        description: 'circuit breaker trips after N anti-rug exits within its window',
    },
    // Whole hours, at least 1 (the bound it enforced); one week is the longest window that still
    // resets.
    ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS: {
        default: 1,
        min: 1,
        max: 168,
        integer: true,
        allowZero: false,
        unit: 'hours',
        description: 'circuit breaker rolling window in whole hours',
    },
    // A multiplier on the EIP-1559 fee fields of an anti-rug sell: at least 1 (below 1 is backward,
    // the bound it enforced) and at most 5 (D-22's ceiling: five times the fee is the most an
    // emergency sell should bid before the D-17 gas ceilings take over).
    ANTIRUG_GAS_MULTIPLIER: {
        default: 2,
        min: 1,
        max: 5,
        integer: false,
        allowZero: false,
        unit: 'x fee',
        description: 'multiplier on EIP-1559 fee fields when the exit reason is anti-rug',
    },
    // Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): the total gas-price ceilings. Before every buy or
    // sell is signed, its maxFeePerGas (legacy: gasPrice) is held at or below its leg's ceiling, and a
    // send whose base fee (legacy: gas price) is already above it is not sent, logged and alerted.
    // The anti-rug ceiling must be at least 1.125 x the routine one (CROSS_KEY_RULES below). Decimal
    // gwei (at most 9 decimals, so the wei value is exact). ETH 100 / 300 (the plan's numbers); the
    // other chains keep the same 3x ratio at a ceiling far above their usual gas (BSC about 0.1-1
    // gwei, Base and Arbitrum about 0.01 gwei): confirm them before enabling that chain.
    MAX_GAS_PRICE_GWEI: {
        default: 100,
        defaults: { eth: 100, bsc: 20, base: 5, arb: 5 },
        min: 0,
        max: 100000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description:
            'total gas-price ceiling of a buy or routine sell: maxFeePerGas (legacy gasPrice) never above it; a send whose base fee is above it is not sent and is alerted',
    },
    ANTIRUG_MAX_GAS_PRICE_GWEI: {
        default: 300,
        defaults: { eth: 300, bsc: 60, base: 15, arb: 15 },
        min: 0,
        max: 100000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description:
            'total gas-price ceiling of an anti-rug sell, at least 1.125 x MAX_GAS_PRICE_GWEI (an anti-rug takeover bids 12.5% above a transaction at the routine ceiling)',
    },
    // Plan 24-12 Task 6 (AUD-TX-016, OD-55, D-17): the tip each attempt of a send through the chain strategy bids is at
    // least FLOOR + STEP x attempt (attempt 0 bids the floor), or the market tip if higher, then the
    // leg's tip ceiling, total ceiling and the affordability bound clamp it. Per chain, because the
    // going tip differs by orders of magnitude: ETH keeps 1 / 1 gwei (unchanged); BSC (legacy, the tip
    // is added to the gas price) about one typical gas price, 0.1 gwei; Base and Arbitrum about ten
    // times their usual 0.001 gwei tip, 0.01 gwei (Arbitrum's sequencer does not pay the tip, so there
    // it only sizes the affordability reserve): confirm them before enabling that chain. Decimal gwei
    // (at most 9 decimals), above 0.
    PRIORITY_FEE_STEP_GWEI: {
        default: 1,
        defaults: { eth: 1, bsc: 0.1, base: 0.01, arb: 0.01 },
        min: 0,
        max: 1000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description:
            'tip added per retry of a send through the chain strategy (attempt n bids FLOOR + n x STEP, or the market tip if higher), clamped by the ceilings and the affordability bound',
    },
    PRIORITY_FEE_FLOOR_GWEI: {
        default: 1,
        defaults: { eth: 1, bsc: 0.1, base: 0.01, arb: 0.01 },
        min: 0,
        max: 1000,
        integer: false,
        allowZero: false,
        maxDecimals: 9,
        unit: 'gwei',
        description:
            'tip of the first attempt of a send through the chain strategy (or the market tip if higher), clamped by the ceilings and the affordability bound',
    },
    // Blocks per eth_getLogs call: 1..100000, the range the registry enforced.
    ANTIRUG_BACKFILL_CAP_BLOCKS: {
        default: 500,
        defaults: { eth: 10, bsc: 500, base: 500, arb: 500 },
        min: 1,
        max: 100000,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'max blocks per getLogs call of the anti-rug backfill',
    },
    // The backfill ceiling; at least one chunk (checked by the registry against BACKFILL_CAP_BLOCKS),
    // at most 10000000 blocks (far more history than any reconnect gap).
    ANTIRUG_MAX_BACKFILL_BLOCKS: {
        default: 7200,
        min: 1,
        max: 10000000,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'hard ceiling of the anti-rug backfill; a longer gap fires the gap alert for manual review',
    },
    // Plan 24-19 Task 2 (AUD-ANTIRUG-004, OD-45, D-40, D-03): blocks a failed anti-rug escape is retried
    // for, sized to 300 s at each chain's template block time (ETH 12 s, BSC 3 s, Base 2 s); Arbitrum
    // (0.25 s, 1200 blocks for 300 s) is held at the 1000-block maximum, 250 s.
    ANTIRUG_RETRY_BLOCKS: {
        default: 25,
        defaults: { eth: 25, bsc: 100, base: 150, arb: 1000 },
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'blocks a failed anti-rug escape is retried for (one attempt per block while the position is held), then an alert',
    },
});

// ---------------------------------------------------------------------------
// Non-numeric rule keys (plan 24-11 Task 1, AUD-BUY-006, OD-16, D-10)
// ---------------------------------------------------------------------------

/**
 * True exactly when the Telegram alpha listener is configured: TELEGRAM_API_ID, TELEGRAM_API_HASH
 * and TELEGRAM_SESSION all set and not blank. src/telegramListener.ts startTelegramListener uses
 * this same function for its own skip check, so the TELEGRAM_ALLOW_MODE rule and the listener can
 * never disagree. TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID belong to the alert notifier and say
 * nothing about the listener. Pure and dependency-free (preflight stage 1 loads this module with no
 * Telegram client, logger or notifier).
 */
export function telegramListenerConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return [env.TELEGRAM_API_ID, env.TELEGRAM_API_HASH, env.TELEGRAM_SESSION].every((v) => typeof v === 'string' && v.trim() !== '');
}

/** The Telegram allow modes (D-10): nothing is inferred from which allowlists are set. */
export const TELEGRAM_ALLOW_MODES = Object.freeze(['sender', 'channel', 'both', 'either'] as const);
export type TelegramAllowMode = (typeof TELEGRAM_ALLOW_MODES)[number];

/** Every non-numeric key a rule reads. */
export const ENV_RULE_KEYS: ReadonlyArray<EnvRuleKey> = Object.freeze([
    Object.freeze({
        key: 'TELEGRAM_ALLOW_MODE',
        requiredWhen: telegramListenerConfigured,
        requiredLabel: 'REQUIRED when the Telegram listener is configured',
        allowed: [...TELEGRAM_ALLOW_MODES],
        description:
            'how the Telegram listener matches message sources against its allowlists: sender (the sender list must contain the sender), channel (the channel list must contain the chat), both (both lists must match) or either (one list matches); a list the mode uses that is empty allows no one',
    }),
]);

/** A non-numeric rule key the operator gave (or left out) that the bot refuses. */
export class EnvRuleError extends Error {
    readonly code = 'ENV_RULE_INVALID' as const;
    readonly key: string;
    readonly problems: ReadonlyArray<{ key: string; message: string }>;

    constructor(problems: ReadonlyArray<{ key: string; message: string }>) {
        super(problems.map((p) => p.message).join('; '));
        this.name = 'EnvRuleError';
        this.key = problems[0]?.key ?? '';
        this.problems = problems;
    }
}

/** "sender, channel, both or either". */
function listAllowed(values: ReadonlyArray<string>): string {
    return values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;
}

/**
 * The shared rule evaluator (24-02 Task 9's rule shape; 24-14's preflight reads the same rules): every
 * problem with the given env for the given rules. A required key (its requiredWhen is true) that is
 * unset or blank is a problem; a set value that is not one of the allowed values (trimmed, lowercase)
 * is a problem whether or not the key is required. Messages never start as a `KEY=` line (AC-26).
 */
export function envRuleProblems(
    env: NodeJS.ProcessEnv = process.env,
    rules: ReadonlyArray<EnvRuleKey> = ENV_RULE_KEYS,
): Array<{ key: string; message: string; label?: string }> {
    const out: Array<{ key: string; message: string; label?: string }> = [];
    for (const rule of rules) {
        const raw = env[rule.key];
        const allowedText = rule.allowed ? `set it to ${listAllowed(rule.allowed)} (see .env.example)` : 'see .env.example';
        if (raw === undefined || raw.trim() === '') {
            if (rule.requiredWhen?.(env))
                out.push({ key: rule.key, message: `${rule.key} is required: ${allowedText}`, ...(rule.requiredLabel ? { label: rule.requiredLabel } : {}) });
            continue;
        }
        if (rule.allowed && !rule.allowed.includes(raw.trim().toLowerCase())) {
            out.push({ key: rule.key, message: `${rule.key} (set to ${raw}) is not valid: ${allowedText}` });
        }
    }
    return out;
}

/** Refuses (EnvRuleError naming every problem) unless every rule key is valid. Boot calls it once. */
export function assertEnvRules(env: NodeJS.ProcessEnv = process.env, rules: ReadonlyArray<EnvRuleKey> = ENV_RULE_KEYS): void {
    const problems = envRuleProblems(env, rules);
    if (problems.length > 0) throw new EnvRuleError(problems);
}

/**
 * The configured Telegram allow mode (trimmed, lowercase). Throws EnvRuleError when it is missing,
 * blank or not one of sender, channel, both, either: the listener never starts without an explicit
 * mode (D-10).
 */
export function readTelegramAllowMode(env: NodeJS.ProcessEnv = process.env): TelegramAllowMode {
    const rule = ENV_RULE_KEYS.find((r) => r.key === 'TELEGRAM_ALLOW_MODE')!;
    // Called only where the listener is starting, so the key is required here whatever the env says.
    const problems = envRuleProblems(env, [{ ...rule, requiredWhen: () => true }]);
    if (problems.length > 0) throw new EnvRuleError(problems);
    return env.TELEGRAM_ALLOW_MODE!.trim().toLowerCase() as TelegramAllowMode;
}

/** A numeric setting the operator gave that the bot refuses. */
export class EnvNumberError extends Error {
    readonly code = 'ENV_NUMBER_INVALID' as const;
    readonly key: string;
    readonly value: string;

    constructor(key: string, value: string, spec: EnvNumberSpec, defaultShown: number | null) {
        const kind = spec.integer ? 'integer' : 'number';
        const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
        const decimals = spec.maxDecimals !== undefined && !spec.integer ? `, at most ${spec.maxDecimals} decimals` : '';
        const def = defaultShown !== null ? String(defaultShown) : (spec.unsetText ?? 'none');
        // Plan 24-09 Task 1: the message never starts as a `.env`-style `KEY=` line, so a refusal can
        // be recorded in the env snapshot without tripping its secret-line guard (AC-26).
        super(
            `${key} (set to ${value}) is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero}${decimals} (${spec.unit}); leave it empty to use the default ${def}`,
        );
        this.name = 'EnvNumberError';
        this.key = key;
        this.value = value;
    }
}

const INTEGER_RE = /^-?\d+$/;
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Parses one present value against its spec, or throws EnvNumberError. `raw` is never empty here. */
function parseValue(key: string, raw: string, spec: EnvNumberSpec, defaultShown: number | null): number {
    const t = raw.trim();
    const fail = () => new EnvNumberError(key, raw, spec, defaultShown);
    if (!(spec.integer ? INTEGER_RE : DECIMAL_RE).test(t)) throw fail();
    if (spec.maxDecimals !== undefined && (t.split('.')[1] ?? '').length > spec.maxDecimals) throw fail();
    const n = Number(t);
    if (!Number.isFinite(n)) throw fail();
    if (spec.integer && !Number.isSafeInteger(n)) throw fail();
    if (!spec.allowZero && n === 0) throw fail();
    if (n < spec.min || n > spec.max) throw fail();
    return n;
}

const isUnset = (raw: string | undefined): raw is undefined => raw === undefined || raw.trim() === '';

function specFor<T extends EnvNumberSpec>(key: string, specs: Readonly<Record<string, T>>): T {
    const spec = Object.prototype.hasOwnProperty.call(specs, key) ? specs[key] : undefined;
    if (!spec) throw new Error(`envNumber: ${key} is not a registered numeric setting (add it to the spec table with its .env.example line)`);
    return spec;
}

/** Reads a numeric key that has a documented default. Unset, '' or whitespace -> the default (D-19). */
export function readEnvNumber(key: string, env: NodeJS.ProcessEnv = process.env, specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS): number {
    const spec = specFor(key, specs);
    if (spec.default === null) throw new Error(`envNumber: ${key} has no numeric default; read it with readOptionalEnvNumber`);
    const raw = env[key];
    if (isUnset(raw)) return spec.default;
    return parseValue(key, raw, spec, spec.default);
}

/** Reads an optional numeric key with no numeric default (default: null). Unset, '' or whitespace -> null; a malformed value still throws. */
export function readOptionalEnvNumber(
    key: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS,
): number | null {
    const spec = specFor(key, specs);
    if (spec.default !== null) throw new Error(`envNumber: ${key} has a numeric default (${spec.default}); read it with readEnvNumber`);
    const raw = env[key];
    if (isUnset(raw)) return null;
    return parseValue(key, raw, spec, null);
}

/** Reads `<PREFIX>_<SUFFIX>` with the chain's default (spec.defaults[chain], else spec.default). */
export function readChainEnvNumber(
    prefix: ChainPrefix,
    suffix: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, ChainEnvNumberSpec>> = CHAIN_ENV_NUMBER_SPECS,
): number {
    return readChainEnvSetting(prefix, suffix, env, specs).value;
}

/**
 * Plan 24-09 Task 1: reads `<PREFIX>_<SUFFIX>` exactly as readChainEnvNumber does (same default,
 * same strict parse, same refusal) and also returns the operator's text, trimmed, when the key is
 * set (null when unset or empty). The chain registry hands native amounts to ethers parseEther as
 * text, so it keeps the text the operator wrote (`1.0` stays `1.0`) once the parser accepted it.
 */
export function readChainEnvSetting(
    prefix: ChainPrefix,
    suffix: string,
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, ChainEnvNumberSpec>> = CHAIN_ENV_NUMBER_SPECS,
): { value: number; text: string | null } {
    if (!(CHAIN_PREFIXES as readonly string[]).includes(prefix))
        throw new Error(`envNumber: ${String(prefix)} is not a chain prefix (${CHAIN_PREFIXES.join(', ')})`);
    const spec = specFor(suffix, specs);
    const chainKey = prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
    const def = spec.defaults ? spec.defaults[chainKey] : spec.default;
    const key = `${prefix}_${suffix}`;
    if (def === null) throw new Error(`envNumber: ${key} has no numeric default for ${chainKey}`);
    const raw = env[key];
    if (isUnset(raw)) return { value: def, text: null };
    return { value: parseValue(key, raw, spec, def), text: raw.trim() };
}

// ---------------------------------------------------------------------------
// Gas-price ceilings in wei, and the cross-key rules (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17)
// ---------------------------------------------------------------------------

const GWEI_TEXT_RE = /^(\d+)(?:\.(\d{1,9}))?$/;

/** Exact gwei text (at most 9 decimals, no exponent) to wei. Throws on anything else. */
export function gweiTextToWei(text: string): bigint {
    const m = GWEI_TEXT_RE.exec(text.trim());
    if (!m) throw new Error(`envNumber: ${JSON.stringify(text)} is not a gwei amount with at most 9 decimals`);
    return BigInt(m[1]) * 1_000_000_000n + BigInt((m[2] ?? '').padEnd(9, '0'));
}

/** Wei as gwei text, exact, trailing zeros trimmed (100000000000n -> "100", 1500000000n -> "1.5"). */
export function weiToGweiText(wei: bigint): string {
    const whole = wei / 1_000_000_000n;
    const frac = (wei % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * `<PREFIX>_<SUFFIX>` of a gwei setting, in wei: the operator's accepted text, else the chain default,
 * converted exactly. Throws EnvNumberError for a bad value, as readChainEnvNumber does.
 */
export function readChainGweiWei(prefix: ChainPrefix, suffix: string, env: NodeJS.ProcessEnv = process.env): bigint {
    const r = readChainEnvSetting(prefix, suffix, env);
    return gweiTextToWei(r.text ?? String(r.value));
}

/** A rule over several keys of one chain prefix: a message naming the keys and values, or null. */
export interface CrossKeyRule {
    /** The suffixes the rule reads, as `<PREFIX>_<SUFFIX>`. */
    keys: string[];
    check(env: NodeJS.ProcessEnv, prefix: ChainPrefix): string | null;
}

/**
 * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17; the 1.125 factor also D-57, OD-17, OD-54): rules over
 * several keys of one chain, each evaluated per prefix on the effective values (empty means the
 * default). The boot (src/chainRegistry.ts buildChainRegistry, for every chain it builds) refuses on
 * any message; 24-14's preflight lists them with every other bad setting. A key whose own value is
 * malformed is not judged here (its own parse error reports it).
 */
export const CROSS_KEY_RULES: ReadonlyArray<CrossKeyRule> = Object.freeze([
    {
        // D-17 makes the anti-rug ceiling the higher one, and D-57's takeover bids 12.5% above a
        // transaction that may sit at the routine ceiling; with a smaller margin the takeover could never
        // fit and an anti-rug sell would wait behind a ceiling-stuck buy. Compared exactly in wei.
        keys: ['MAX_GAS_PRICE_GWEI', 'ANTIRUG_MAX_GAS_PRICE_GWEI'],
        check(env: NodeJS.ProcessEnv, prefix: ChainPrefix): string | null {
            let routineWei: bigint;
            let antiRugWei: bigint;
            try {
                routineWei = readChainGweiWei(prefix, 'MAX_GAS_PRICE_GWEI', env);
                antiRugWei = readChainGweiWei(prefix, 'ANTIRUG_MAX_GAS_PRICE_GWEI', env);
            } catch (err) {
                if (err instanceof EnvNumberError) return null;
                throw err;
            }
            if (8n * antiRugWei >= 9n * routineWei) return null;
            const leastWei = (9n * routineWei + 7n) / 8n;
            return (
                `${prefix}_ANTIRUG_MAX_GAS_PRICE_GWEI (${weiToGweiText(antiRugWei)} gwei) must be at least 1.125 x ${prefix}_MAX_GAS_PRICE_GWEI ` +
                `(${weiToGweiText(routineWei)} gwei), that is at least ${weiToGweiText(leastWei)} gwei: an anti-rug takeover bids 12.5% above a ` +
                `transaction that may sit at the routine ceiling, so with a smaller margin it could never be sent`
            );
        },
    },
]);

/** Every CROSS_KEY_RULES message for the given prefixes (all four by default), in order. */
export function crossKeyProblems(env: NodeJS.ProcessEnv = process.env, prefixes: ReadonlyArray<ChainPrefix> = CHAIN_PREFIXES): string[] {
    const out: string[] = [];
    for (const prefix of prefixes) {
        for (const rule of CROSS_KEY_RULES) {
            const message = rule.check(env, prefix);
            if (message !== null) out.push(message);
        }
    }
    return out;
}

/** A rule over several ENV_NUMBER_SPECS keys (not per chain): a message naming the keys and values, or null. */
export interface GlobalCrossKeyRule {
    /** The full keys the rule reads. */
    keys: string[];
    check(env: NodeJS.ProcessEnv): string | null;
}

/** Thrown by assertEnvNumbers when a GLOBAL_CROSS_KEY_RULES entry fails; the message names the keys. */
export class EnvCrossKeyError extends Error {
    readonly code = 'ENV_CROSS_KEY_INVALID' as const;
    readonly keys: string[];

    constructor(keys: string[], message: string) {
        super(message);
        this.name = 'EnvCrossKeyError';
        this.keys = keys;
    }
}

/** Each key's effective value, or null when one of them has its own parse error (reported by that error). */
function effectiveValues(env: NodeJS.ProcessEnv, keys: string[]): number[] | null {
    try {
        return keys.map((k) => readEnvNumber(k, env));
    } catch (err) {
        if (err instanceof EnvNumberError) return null;
        throw err;
    }
}

/**
 * Plan 24-23 Task 4 (AUD-DB-028 / 24-REVIEW.md CR-17; D-22): rules over several keys of
 * ENV_NUMBER_SPECS, on the effective values (empty means the default). The boot (assertEnvNumbers,
 * src/bot.ts) refuses on any message and the preflight's settings stage (collectEnvProblems) lists
 * them with every other bad setting. A key whose own value is malformed is not judged here (its own
 * parse error reports it).
 */
export const GLOBAL_CROSS_KEY_RULES: ReadonlyArray<GlobalCrossKeyRule> = Object.freeze([
    {
        // 1. The exit watchdog covers one confirm window plus one RPC bound: an exit abandoned at a
        // shorter budget can never land (CR-17). `>=` because the defaults are exactly
        // 60000 = 45000 + 15000. Plan 24-27 (CR-07) sizes each exit's own budget from its ladder and
        // keeps WATCHDOG_BUDGET_MS as the floor under it; this rule keeps that floor valid.
        keys: ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['WATCHDOG_BUDGET_MS', 'MEV_CONFIRM_WINDOW_MS', 'RPC_TIMEOUT_MS']);
            if (v === null) return null;
            const [watchdog, window, rpc] = v;
            if (watchdog >= window + rpc) return null;
            return (
                `WATCHDOG_BUDGET_MS (${watchdog} ms) must be at least MEV_CONFIRM_WINDOW_MS (${window} ms) + RPC_TIMEOUT_MS (${rpc} ms) = ${window + rpc} ms: ` +
                `an exit is abandoned at its watchdog budget, so a budget shorter than one confirm window plus one RPC bound can never sell`
            );
        },
    },
    {
        // 2. Plan 24-23 Task 4 (AUD-DB-037 / 24-REVIEW.md IN-29): the stale-position warn threshold is
        // at most the error threshold; reversed, checkStaleData reports a stale row only at the error
        // level and only after the warn threshold, so the warn tier is silently lost. Equal is allowed.
        keys: ['STALE_WARN_SEC', 'STALE_ERROR_SEC'],
        check(env: NodeJS.ProcessEnv): string | null {
            const v = effectiveValues(env, ['STALE_WARN_SEC', 'STALE_ERROR_SEC']);
            if (v === null) return null;
            const [warn, error] = v;
            if (warn <= error) return null;
            return `STALE_WARN_SEC (${warn} s) must not exceed STALE_ERROR_SEC (${error} s): with the warn threshold above the error threshold a stale position is never reported at the warn level`;
        },
    },
]);

/** Every GLOBAL_CROSS_KEY_RULES message, in order, as { keys, message }. */
function globalCrossKeyProblems(env: NodeJS.ProcessEnv, rules: ReadonlyArray<GlobalCrossKeyRule>): Array<{ keys: string[]; message: string }> {
    const out: Array<{ keys: string[]; message: string }> = [];
    for (const rule of rules) {
        const message = rule.check(env);
        if (message !== null) out.push({ keys: rule.keys, message });
    }
    return out;
}

/**
 * Plan 24-09 Task 1 (AUD-DB-001, D-19, D-20): reads every key of ENV_NUMBER_SPECS once, so the boot
 * refuses a malformed or out-of-range value of a key that is otherwise read only later (at a buy,
 * an exit or a timer) instead of failing that operation. Throws the first EnvNumberError. The
 * per-chain keys are read by buildChainRegistry for every chain at its own boot step.
 * Plan 24-23 Task 4 (AUD-DB-028): then every GLOBAL_CROSS_KEY_RULES entry; the first failing one
 * throws EnvCrossKeyError naming its keys. The rules read the shipped table's keys, so they run only
 * with it (a caller's own spec table runs none).
 */
export function assertEnvNumbers(
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS,
    rules: ReadonlyArray<GlobalCrossKeyRule> = specs === ENV_NUMBER_SPECS ? GLOBAL_CROSS_KEY_RULES : [],
): void {
    for (const [key, spec] of Object.entries(specs)) {
        if (spec.default === null) readOptionalEnvNumber(key, env, specs);
        else readEnvNumber(key, env, specs);
    }
    const [first] = globalCrossKeyProblems(env, rules);
    if (first !== undefined) throw new EnvCrossKeyError(first.keys, first.message);
}

// ---------------------------------------------------------------------------
// Every settings problem at once, for the preflight settings stage (plan 24-14 Task 3, AC-61;
// D-10, D-17, D-19; OD-16, OD-55, OD-25)
// ---------------------------------------------------------------------------

/**
 * Keys a Phase 24 fix deleted with no alias (AC-69): preflight warns when the operator's .env still
 * sets one, naming what replaced it. A warning, not a failure: the bot reads none of them.
 */
export const DELETED_ENV_KEYS: ReadonlyArray<{ key: string; replacedBy: string; ruling: string }> = Object.freeze([
    Object.freeze({ key: 'MEV_MAX_PRIORITY_FEE_GWEI', replacedBy: '<PREFIX>_MAX_GAS_PRICE_GWEI (and <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI)', ruling: 'D-17' }),
    Object.freeze({ key: 'MEV_PRIORITY_FEE_STEP_GWEI', replacedBy: '<PREFIX>_PRIORITY_FEE_STEP_GWEI', ruling: 'D-17' }),
]);

/** Per-chain suffixes whose value the operator confirms at the R10 preflight (D-17 money settings). */
const CONFIRM_SUFFIXES: ReadonlySet<string> = new Set(['MAX_GAS_PRICE_GWEI', 'ANTIRUG_MAX_GAS_PRICE_GWEI']);

/**
 * Whether a key's value must never be printed (shown only as set or unset). The same rule as
 * src/utils/redact.ts isSecretEnvName, kept here so this module stays import-free; a unit case
 * checks the two agree on every key of .env.example.
 */
export function isSecretSettingName(name: string): boolean {
    return /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|SESSION|HASH|AUTH|MNEMONIC)(?:_|$)/.test(name) || /_URL$/.test(name);
}

export interface EnvProblem {
    /** The key, or for a cross-key rule the keys it reads, joined with ' + '. */
    key: string;
    /** What the operator set ('' when unset; 'set' for a secret-named key). */
    value: string;
    /** The parser's or the rule's message: names the key, the allowed values or range and the default. */
    message: string;
}

export interface EnvEffectiveValue {
    key: string;
    /** The value in effect: the operator's text, the default, 'none (...)' for an optional key, or 'set'/'unset' for a secret-named key. */
    value: string;
    source: 'default' | 'set';
    secret: boolean;
    /** A money setting the operator confirms at R10 (the gas ceilings). */
    confirm: boolean;
}

export interface EnvProblems {
    errors: EnvProblem[];
    warnings: Array<{ key: string; message: string }>;
    effective: EnvEffectiveValue[];
}

function shownValue(key: string, raw: string | undefined): string {
    if (isSecretSettingName(key)) return isUnset(raw) ? 'unset' : 'set';
    return raw === undefined ? '' : raw;
}

/**
 * Plan 24-14 Task 3 (AC-61; review L335@0b6e6a0): every settings problem in one pass, throwing
 * nothing, so the operator's preflight names them all in one run before any runtime module loads.
 *   - every ENV_NUMBER_SPECS key and every CHAIN_ENV_NUMBER_SPECS suffix of every prefix, through
 *     the same parser the bot uses (empty means the default; a malformed or out-of-range value is an
 *     error carrying the parser's message, which names the key, the range and the default);
 *   - every ENV_RULE_KEYS entry (a required key that is missing, for example TELEGRAM_ALLOW_MODE when
 *     the Telegram listener is configured, names the key and its allowed values);
 *   - every CROSS_KEY_RULES entry on each prefix, on the effective values, skipped for a prefix
 *     whose keys already have a per-key error (one bad value is not reported twice);
 *   - every GLOBAL_CROSS_KEY_RULES entry (plan 24-23 Task 4), the same rules the boot runs in
 *     assertEnvNumbers, skipped when one of its keys already has a per-key error;
 *   - the boot's two other cross-key checks (TRAILING_MIN_PCT <= TRAILING_MAX_PCT, and each prefix's
 *     anti-rug backfill ceiling >= its chunk), with the boot's messages;
 *   - every DELETED_ENV_KEYS key still set: a warning.
 * `effective` lists every registered key with the value in effect; a secret-named key shows only
 * set or unset.
 */
export function collectEnvProblems(env: NodeJS.ProcessEnv = process.env): EnvProblems {
    const errors: EnvProblem[] = [];
    const warnings: Array<{ key: string; message: string }> = [];
    const effective: EnvEffectiveValue[] = [];
    const secretOr = (key: string, text: string): string => (isSecretSettingName(key) ? 'set' : text);

    for (const [key, spec] of Object.entries(ENV_NUMBER_SPECS)) {
        const raw = env[key];
        try {
            const v = spec.default === null ? readOptionalEnvNumber(key, env) : readEnvNumber(key, env);
            const set = !isUnset(raw);
            const text = set ? raw.trim() : v === null ? `none (${spec.unsetText ?? 'unset'})` : String(v);
            effective.push({ key, value: set ? secretOr(key, text) : text, source: set ? 'set' : 'default', secret: isSecretSettingName(key), confirm: false });
        } catch (err) {
            if (!(err instanceof EnvNumberError)) throw err;
            errors.push({ key, value: shownValue(key, raw), message: err.message });
        }
    }

    for (const prefix of CHAIN_PREFIXES) {
        for (const suffix of Object.keys(CHAIN_ENV_NUMBER_SPECS)) {
            const key = `${prefix}_${suffix}`;
            const raw = env[key];
            try {
                const r = readChainEnvSetting(prefix, suffix, env);
                const set = r.text !== null;
                effective.push({
                    key,
                    value: set ? secretOr(key, r.text as string) : String(r.value),
                    source: set ? 'set' : 'default',
                    secret: isSecretSettingName(key),
                    confirm: CONFIRM_SUFFIXES.has(suffix),
                });
            } catch (err) {
                if (!(err instanceof EnvNumberError)) throw err;
                errors.push({ key, value: shownValue(key, raw), message: err.message });
            }
        }
    }

    for (const p of envRuleProblems(env)) errors.push({ key: p.key, value: shownValue(p.key, env[p.key]), message: p.message });
    for (const rule of ENV_RULE_KEYS) {
        const raw = env[rule.key];
        const set = !isUnset(raw);
        effective.push({
            key: rule.key,
            value: set ? secretOr(rule.key, raw.trim()) : 'unset',
            source: set ? 'set' : 'default',
            secret: isSecretSettingName(rule.key),
            confirm: false,
        });
    }

    const failedKeys = new Set(errors.map((e) => e.key));
    for (const prefix of CHAIN_PREFIXES) {
        for (const rule of CROSS_KEY_RULES) {
            const keys = rule.keys.map((s) => `${prefix}_${s}`);
            if (keys.some((k) => failedKeys.has(k))) continue;
            const message = rule.check(env, prefix);
            if (message === null) continue;
            errors.push({ key: keys.join(' + '), value: keys.map((k) => `${k} ${shownValue(k, env[k]) || '(default)'}`).join(', '), message });
        }
    }
    for (const p of globalCrossKeyProblems(env, GLOBAL_CROSS_KEY_RULES)) {
        if (p.keys.some((k) => failedKeys.has(k))) continue;
        errors.push({ key: p.keys.join(' + '), value: p.keys.map((k) => `${k} ${shownValue(k, env[k]) || '(default)'}`).join(', '), message: p.message });
    }

    // The two cross-key checks the boot makes outside CROSS_KEY_RULES, with the boot's own words
    // (src/config.ts trailingMaxChecked; src/chainRegistry.ts buildChainRegistry, the backfill ceiling
    // of each prefix), on the effective values and only when neither key has its own error.
    const effectiveNumber = (key: string): number | null => {
        const e = effective.find((x) => x.key === key);
        return e === undefined ? null : Number(e.value);
    };
    const pairCheck = (a: string, b: string, message: (va: number, vb: number) => string | null): void => {
        if (failedKeys.has(a) || failedKeys.has(b)) return;
        const va = effectiveNumber(a);
        const vb = effectiveNumber(b);
        if (va === null || vb === null) return;
        const m = message(va, vb);
        if (m !== null) errors.push({ key: `${a} + ${b}`, value: `${a} ${va}, ${b} ${vb}`, message: m });
    };
    pairCheck('TRAILING_MIN_PCT', 'TRAILING_MAX_PCT', (min, max) =>
        min > max ? `TRAILING_MIN_PCT (${min}) must not exceed TRAILING_MAX_PCT (${max}): the effective trailing stop is clamped into [min, max]` : null,
    );
    for (const prefix of CHAIN_PREFIXES) {
        pairCheck(`${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS`, `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS`, (cap, ceiling) =>
            ceiling < cap
                ? `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS (${ceiling}) must be at least ${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS (${cap}): the backfill ceiling must hold one getLogs chunk`
                : null,
        );
    }

    for (const d of DELETED_ENV_KEYS) {
        if (isUnset(env[d.key])) continue;
        warnings.push({
            key: d.key,
            message: `${d.key} is no longer used (deleted in Phase 24, ${d.ruling}); remove it from .env (replaced by ${d.replacedBy})`,
        });
    }

    return { errors, warnings, effective };
}
