// test/realpath/amountReaders.test.ts
// Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): a plain correct-behavior test (not a
// fixedBug file) of the amount readers. Every stored native amount is a wei integer string (a buy's
// amount_in from schema version 10; a sell-side row's amount_out and gas_cost were wei before) and
// every token quantity is in token base units (a sell-side row's amount_in,
// exit_state.original_token_amount); src/utils/amounts.ts is the one reader.
//
// On the real path: a real ETH V2 snipe (the AC-01 path), the real 2x take-profit tier selling a
// quarter through executePartialSell and the real receipt decoder, and the real dashboard API on a
// loopback port. Then:
//   - the P&L query (getPnL) and the positions, trades (JSON and CSV), risk (P&L series, exposure)
//     and health endpoints report the buy cost, sell revenue, gas and realized P&L in ETH equal to
//     the stored wei / 1e18 (each value is the formatEther of the BigInt sum of the stored rows);
//   - the share sold, soldTokenUnits(partial) / exit_state.original_token_amount, is the quarter the
//     tier sold, for an 18-decimal and for a 6-decimal token (an open position, its exit_state row
//     present).
// And, as reader cases, sellProceedsWei, soldTokenUnits and gasWei read a 'sell' row, a
// 'partial_sell' row and a zero-balance close row and throw on a 'buy' row, and buyCostWei throws on
// a 'partial_sell' row. src/utils/amounts.ts is imported inside that case, so the endpoint cases also
// run on a tree without it (their RED run is recorded in the plan SUMMARY).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { formatEther } from 'ethers';
import { encodeResult } from './harness/chain.ts';
import { createScenario, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, landNextSell } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { exitStateRow, opLogged } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { buyGasFromChain } from './triage/fixtures/AUD-DB-013-shares.ts';
import { must } from '../helpers/must.ts';

/** ETH as the API reports it: the stored wei through formatEther, as a number. */
const eth = (wei: bigint): number => Number(formatEther(wei));

interface StoredRow {
    id: number;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
}

/** A position bought by the real snipe, a quarter sold by the real 2x tier and landed. */
async function partiallySold(decimals: number): Promise<{ sc: Scenario; buy: StoredRow; partial: StoredRow; original: string }> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { ...(await dashboardOverrides()), PARTIAL_SELL_TARGETS: '2x:25', SNIPE_COOLDOWN_MS: '1000' },
    });
    sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [decimals]));
    const pos = await heldPosition(sc);
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    const { sell } = await landNextSell(sc, { fromSubmit });
    expect(sell.amountIn).toBe((pos.bought * 25n) / 100n);
    await stepUntilTrue(() => opLogged('exit.partial.executed') && rows(sc).some((r) => r.action === 'partial_sell'), {
        what: 'the partial sell row',
        maxSteps: 20_000,
    });
    const all = rows(sc);
    const buy = must(
        all.find((r) => r.action === 'buy'),
        "all.find((r) => r.action === 'buy')",
    );
    const partial = must(
        all.find((r) => r.action === 'partial_sell'),
        "all.find((r) => r.action === 'partial_sell')",
    );
    const state = exitStateRow(sc, buy.id);
    expect(state).toBeDefined();
    return { sc, buy, partial, original: must(state, 'state').original_token_amount };
}

function rows(sc: Scenario): StoredRow[] {
    return sc.graph.db.prepare('SELECT id, action, amount_in, amount_out, gas_cost FROM trades ORDER BY id').all() as StoredRow[];
}

describe('amount readers: every stored amount is read in its unit and reported in ETH (plan 24-09, D-21, AUD-DB-002)', () => {
    it(
        'the P&L query and the positions, trades (JSON and CSV), risk and health endpoints report the stored wei / 1e18 after a real buy and partial sell',
        { timeout: 120_000 },
        async () => {
            const { sc, buy, partial, original } = await partiallySold(18);
            // The stored units: the buy's cost in wei (the configured 0.01 ETH), the partial's proceeds and gas in wei.
            expect(buy.amount_in).toBe('10000000000000000');
            const cost = BigInt(must(buy.amount_in, 'buy.amount_in'));
            const proceeds = BigInt(must(partial.amount_out, 'partial.amount_out'));
            const gas = BigInt(must(partial.gas_cost, 'partial.gas_cost'));
            expect(proceeds).toBeGreaterThan(0n);
            expect(gas).toBeGreaterThan(0n);
            // Plan 24-09 Task 9 (AUD-DB-013, D-21): the buy's own receipt gas is recorded (buy_gas_wei) and
            // counted in the position's P&L; the partial is charged its 25% share of the cost and buy gas.
            const buyGas = await buyGasFromChain(
                sc,
                (sc.graph.db.prepare('SELECT tx_hash FROM trades WHERE id = ?').get(buy.id) as { tx_hash: string }).tx_hash,
            );
            expect(buyGas).toBeGreaterThan(0n);
            const pnl = proceeds - cost - buyGas - gas;
            const total = BigInt(original);
            const sold = BigInt(must(partial.amount_in, 'partial.amount_in'));
            const eventPnl = proceeds - (cost * sold) / total - (buyGas * sold) / total - gas;
            const unsoldCost = cost - (cost * sold) / total;

            // The P&L query.
            const [q] = sc.graph.dbModule.getPnL({ chain: 'eth' });
            expect({
                buyCost: must(q, 'q').buy_cost,
                sellRevenue: must(q, 'q').sell_revenue,
                sellGas: must(q, 'q').sell_gas,
                realizedPnl: must(q, 'q').realized_pnl,
                sellCount: must(q, 'q').sell_count,
            }).toEqual({
                buyCost: formatEther(cost),
                sellRevenue: eth(proceeds),
                sellGas: eth(gas),
                realizedPnl: eth(pnl),
                sellCount: 1,
            });

            const { dash, cookie } = await openDashboard(sc);
            const get = async (p: string) => {
                const r = await stepUntil(dash.request('GET', p, { cookie }));
                expect(r.status, p).toBe(200);
                return r.body as Record<string, unknown>;
            };

            // Trades, JSON.
            const trades = (await get('/api/trades')).trades as Array<Record<string, unknown>>;
            expect(trades.map((t) => ({ buyCost: t.buyCost, sellRevenue: t.sellRevenue, sellGas: t.sellGas, pnl: t.pnl, action: t.action }))).toEqual([
                { buyCost: formatEther(cost), sellRevenue: eth(proceeds), sellGas: eth(gas), pnl: eth(pnl), action: 'open' },
            ]);

            // Trades, CSV.
            const csv = await stepUntil(dash.request('GET', '/api/trades/export', { cookie }));
            expect(csv.status).toBe(200);
            const [header, line] = String(csv.body).trim().split(/\r?\n/);
            const col = (name: string) => must(line, 'line').split(',')[must(header, 'header').split(',').indexOf(name)];
            // A value starting with '-' is written quoted with a leading apostrophe (the export's spreadsheet
            // formula guard), so the loss reads "'-0.006...".
            expect({ pnl: col('P&L'), buyCost: col('Buy Cost'), sellRevenue: col('Sell Revenue'), sellGas: col('Sell Gas') }).toEqual({
                pnl: pnl < 0n ? `"'${eth(pnl)}"` : String(eth(pnl)),
                buyCost: formatEther(cost),
                sellRevenue: String(eth(proceeds)),
                sellGas: String(eth(gas)),
            });

            // Positions.
            const positions = (await get('/api/positions')).positions as Array<Record<string, unknown>>;
            expect(positions.map((p) => ({ entryPrice: p.entryPrice, sellRevenue: p.sellRevenue, buyCost: p.buyCost }))).toEqual([
                { entryPrice: eth(cost), sellRevenue: eth(proceeds), buyCost: formatEther(cost) },
            ]);

            // Risk: the P&L series (one sell event, charged its 25% share of the cost and buy gas, plan 24-09
            // Task 9) and the exposure (the cost of the unsold 75%, per chain and per currency).
            // Plan 24-28 (AUD-API-033, D-21): the series is per native currency.
            const series = must(
                ((await get('/api/risk/pnl?range=all')).seriesByCurrency as Record<string, Array<{ value: number }>>).ETH,
                "((await get('/api/risk/pnl?range=all')).seriesByCurrency as Record<...",
            );
            expect(series.map((d) => d.value)).toEqual([Math.round(eth(eventPnl) * 1e8) / 1e8]);
            // Plan 24-28 Task 3 (AUD-API-027, D-21): per chain and per currency, no mixed-currency total.
            const exposure = await get('/api/risk/exposure');
            expect(exposure).toEqual({ byChain: { eth: eth(unsoldCost) }, byCurrency: { ETH: eth(unsoldCost) } });

            // Health: the 24 h realized P&L. Plan 24-28 Task 3 (AUD-API-025, 24-REVIEW.md WR-51): the old pin (the
            // position's whole realized P&L, its buy made in the window) pinned the bug; its counterpart: what the sell
            // event of the window realized (its cost-basis share), per currency; and the exposure per currency.
            const health = await stepUntil(dash.request('GET', '/health', {}));
            expect((health.body as { positions: Record<string, unknown> }).positions).toEqual({
                open: 1,
                totalExposureByCurrency: { ETH: eth(unsoldCost) },
                dailyPnLByCurrency: { ETH: eth(eventPnl) },
            });
        },
    );

    it.each([18, 6])(
        'the share sold is soldTokenUnits / original_token_amount for an open position of a %i-decimal token',
        { timeout: 120_000 },
        async (decimals) => {
            const { partial, original } = await partiallySold(decimals);
            const amounts = await import('../../src/infra/amounts.ts');
            const sold = must(amounts.soldTokenUnits({ ...partial }), 'amounts.soldTokenUnits({ ...partial })');
            expect(sold).toBe(BigInt(must(partial.amount_in, 'partial.amount_in')));
            // The tier sold a quarter of the position, in token base units of the same position: exactly the
            // quarter of original_token_amount the exit engine computes (25 / 100, rounded down).
            expect(sold).toBe((BigInt(original) * 25n) / 100n);
            expect(Number((sold * 1_000_000n) / BigInt(original)) / 1e6).toBeCloseTo(0.25, 5);
        },
    );

    it('the readers are action-specific: the sell readers read every sell-side kind and refuse a buy row; buyCostWei refuses a sell-side row', async () => {
        const a = await import('../../src/infra/amounts.ts');
        expect([...a.SELL_SIDE_ACTIONS]).toEqual(['sell', 'partial_sell']);
        const sell = { id: 1, action: 'sell', amount_in: '5000000', amount_out: '4000000000000000', gas_cost: '2000000000000000', close_kind: null };
        const partialSell = {
            id: 2,
            action: 'partial_sell',
            amount_in: '250000000000000000000',
            amount_out: '300000000000000000',
            gas_cost: '1000000000000000',
            close_kind: null,
        };
        const zeroClose = { id: 3, action: 'sell', amount_in: null, amount_out: '0', gas_cost: '0', close_kind: 'zero-balance' };
        const buy = { id: 4, action: 'buy', amount_in: '10000000000000000', amount_out: null, gas_cost: null, close_kind: null };
        expect([sell, partialSell, zeroClose].map((r) => [a.sellProceedsWei(r), a.soldTokenUnits(r), a.gasWei(r)])).toEqual([
            [4000000000000000n, 5000000n, 2000000000000000n],
            [300000000000000000n, 250000000000000000000n, 1000000000000000n],
            [0n, null, 0n],
        ]);
        expect(() => a.sellProceedsWei(buy)).toThrow(/not a sell-side row/);
        expect(() => a.soldTokenUnits(buy)).toThrow(/not a sell-side row/);
        expect(() => a.gasWei(buy)).toThrow(/not a sell-side row/);
        expect(a.buyCostWei(buy)).toBe(10000000000000000n);
        expect(() => a.buyCostWei(partialSell)).toThrow(/not a buy row/);
        // A wrong-unit text is never read as a number: a decimal ETH buy amount is refused, naming the row.
        expect(() => a.buyCostWei({ ...buy, amount_in: '0.01' })).toThrow(/trades row 4 \(buy\): amount_in "0.01" is not an integer amount/);
        expect(a.weiToEth(10000000000000000n)).toBe(0.01);
        expect(a.ethNumberToWei(0.1)).toBe(100000000000000000n);
        expect(a.ethNumberToWei(1e-7)).toBe(100000000000n);
    });
});
