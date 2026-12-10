// test/realpath/migrations/fixtures/v11-backfill.ts
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): the version 11 backfill fixture, the rows a
// version 10 build left and the links and position totals the version 11 step must give them. Three
// histories the two-row live copy does not have:
//   - repeat token U: landed buy A at t, its sell at t+10 closing it, landed buy B at t+100 and a partial
//     sell of B at t+110 (B still open, its exit_state row present);
//   - failed between, token V: landed buy C at t+200, buy D marked 'failed' (it never landed) at t+200
//     with a higher id, then a sell at t+205;
//   - same-second re-buy, token W: landed buy E at t+300, its full sell at t+310 closing it, then landed
//     re-buy F at t+310 inserted after that sell (a higher id) with no exit_state row.
// Expected: U's sell -> A, U's partial -> B, V's sell -> C (never D), W's sell -> E (never F); A's total
// is its sell's amount_in, B's its exit_state.original_token_amount, C's and E's their sells' amount_in,
// D's and F's NULL. Every row's other columns are those of a version 10 build (wei buy amounts, token
// base-unit sell amounts, close_kind NULL); the version 11 columns start NULL.

export type FixtureRow = Record<string, unknown>;

const T = 1_700_100_000;
const U = '0x00000000000000000000000000000000000000a1';
const V = '0x00000000000000000000000000000000000000b2';
const W = '0x00000000000000000000000000000000000000c3';

function row(
    id: number,
    token: string,
    action: string,
    timestamp: number,
    status: string,
    amounts: { amount_in: string; amount_out?: string; gas_cost?: string },
): FixtureRow {
    return {
        id,
        token,
        chain: 'eth',
        action,
        tx_hash: `0x${String(id).padStart(64, '9')}`,
        block: 19_000_000 + id,
        timestamp,
        amount_in: amounts.amount_in,
        amount_out: amounts.amount_out ?? null,
        gas_cost: amounts.gas_cost ?? null,
        price_at_action: null,
        status,
        pool_type: 'v2',
        fee_tier: null,
        dex_name: 'uniswap-v2',
        close_kind: null,
        buy_gas_wei: null,
        position_token_units: null,
        buy_trade_id: null,
    };
}

const COST = '10000000000000000'; // 0.01 ETH in wei

export const V11_TRADES: FixtureRow[] = [
    row(11, U, 'buy', T, 'sold', { amount_in: COST }), // A
    row(12, U, 'sell', T + 10, 'sold', { amount_in: '1000', amount_out: '9000000000000000', gas_cost: '1000000000000000' }),
    row(13, U, 'buy', T + 100, 'pending', { amount_in: COST }), // B
    row(14, U, 'partial_sell', T + 110, 'sold', { amount_in: '400', amount_out: '3000000000000000', gas_cost: '1000000000000000' }),
    row(15, V, 'buy', T + 200, 'sold', { amount_in: COST }), // C
    row(16, V, 'buy', T + 200, 'failed', { amount_in: COST }), // D, never landed
    row(17, V, 'sell', T + 205, 'sold', { amount_in: '500', amount_out: '8000000000000000', gas_cost: '1000000000000000' }),
    row(18, W, 'buy', T + 300, 'sold', { amount_in: COST }), // E
    row(19, W, 'sell', T + 310, 'sold', { amount_in: '600', amount_out: '7000000000000000', gas_cost: '1000000000000000' }),
    row(20, W, 'buy', T + 310, 'pending', { amount_in: COST }), // F, the same-second re-buy
];

/** B's exit_state row (its position total is 2000, not its partial's 400). */
export const V11_EXIT_STATE: FixtureRow = {
    trade_id: 13,
    entry_price: 0.000000005,
    high_water_mark: 0.000000005,
    trailing_activated: 0,
    partial_tiers_completed: '[0]',
    original_token_amount: '2000',
    urgency_start_ts: (T + 100) * 1000,
    volatility_samples: '[]',
};

/** The sell-side rows' expected buy_trade_id. */
export const V11_EXPECTED_LINKS: Record<number, number> = { 12: 11, 14: 13, 17: 15, 19: 18 };

/** Every buy row's expected position_token_units (null: left NULL). */
export const V11_EXPECTED_TOTALS: Record<number, string | null> = { 11: '1000', 13: '2000', 15: '500', 16: null, 18: '600', 20: null };
