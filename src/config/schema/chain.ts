// src/config/schema/chain.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the per-chain numeric settings
// `<PREFIX>_<SUFFIX>` (every chain prefix), with their per-chain defaults. Spec values and their
// comments are carried unchanged from the per-chain spec table (NAC-7).

import { chainNumberFields } from './fields.ts';

export const CHAIN_NUMBERS = chainNumberFields({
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
