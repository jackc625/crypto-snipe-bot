// test/realpath/triage/AUD-API-016.test.ts
// Phase 24 plan 24-09 Task 11 (AUD-API-016, OD-58, D-21): the dashboard position value can be made
// up. src/api/helpers/positions.ts buildPositionsWithLivePrices quotes exit_state.original_token_amount
// (the whole bought amount, also after partial sells) through src/exitEngine.ts queryPrice, and when the
// quote fails it shows the exit engine's high-water mark (a probe quote of the full bought amount at its
// best moment) as the current value, tagged only "stale".
//
// Proof on the real path. A real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts
// heldPosition) and the real dashboard API (openDashboard: src/api/server.ts on a loopback port, the
// real login); GET /api/positions is the route the position table reads. The router's getAmountsOut
// answers with the constant-product quote on the scenario's reserves (harness/world.ts), so the value
// of any token amount is known here exactly.
//   - quote-fail-shows-hwm: every getAmountsOut call to the router fails while the request runs (the
//     exit monitor's own polls in that window fail too and skip their cycle). Correct: the position's
//     value is shown as unavailable (no number); observed: the high-water mark is shown as its value.
//   - partial-sold-quotes-full-amount: the 2x tier sells a quarter (another wallet buys with half the
//     pool's ETH) and the partial lands. Correct: the value is the quote of the three quarters still
//     held; observed: the quote of the whole bought amount.
// Fixed by plan 24-09 Task 11 (OD-58, D-21): the helper quotes the token amount still held (the buy
// row's position_token_units minus the sold units of its linked sell-side rows) and returns
// { valueWei: null, valueReason } with no fallback when it cannot; the position table shows
// "value unavailable (quote failed)". Each claim is a fixedBug call with its knownBug `correct` byte for
// byte; each pin after it has its counterpart.
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, landNextSell } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { exitStateRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { sellSideRows } from './fixtures/AUD-DB-013-shares.ts';
import { must } from '../../helpers/must.ts';

const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';

/** GET /api/positions on the real dashboard, logged in. */
async function positions(sc: Scenario): Promise<Array<Record<string, unknown>>> {
    const { dash, cookie } = await openDashboard(sc);
    const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
    expect(r.status).toBe(200);
    return (r.body as { positions: Array<Record<string, unknown>> }).positions;
}

describe('AUD-API-016: the dashboard position value falls back to made-up numbers', () => {
    // Plan 24-28 slice 4 (AUD-TESTI-042): the file's first case (it carries the first scenario's module load). Measured
    // on Node 22 (2026-11-23): 2.9 to 5.5 s alone; it reached the realpath project's 15 s default under load (15.05 to
    // 15.17 s, timed out). 60 s keeps four times that.
    it('quote-fail-shows-hwm: when the live quote fails, the position value shown is the high-water mark', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
        const pos = await heldPosition(sc);
        const state = exitStateRow(sc, pos.tradeId);
        expect(state).toBeDefined();
        let failing = false;
        const fault = sc.node.failNext('eth_call', { selector: GET_AMOUNTS_OUT, to: sc.dex.routerAddress, times: 1_000, after: () => failing });
        failing = true;
        const p = must((await positions(sc))[0], 'the first position');
        failing = false;
        // Setup facts: the route's quote really failed, and the position has its exit_state high-water mark.
        expect(fault.fired).toBeGreaterThanOrEqual(1);
        expect(p.token).toBe(sc.token.toLowerCase());
        expect(Number(must(state, 'state').high_water_mark)).toBeGreaterThan(0);

        // closes-finding: AUD-API-016
        fixedBug(ctx, 'AUD-API-016', {
            claim: 'quote-fail-shows-hwm',
            correct: { valueShownWhenQuoteFailed: false },
            actual: { valueShownWhenQuoteFailed: p.currentPrice !== null && p.currentPrice !== undefined },
        });
        // Counterpart of the old pin (the high-water mark shown as the value): no value, with its reason.
        expect(p).toMatchObject({ currentPrice: null, valueWei: null, valueReason: 'quote-failed', priceStale: true, unrealizedPnl: null });
    });

    it('partial-sold-quotes-full-amount: after a partial sell of a quarter, the position value quotes the whole bought amount', async (ctx) => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { ...(await dashboardOverrides()), PARTIAL_SELL_TARGETS: '2x:25', SNIPE_COOLDOWN_MS: '1000' },
        });
        const pos = await heldPosition(sc);
        const fromSubmit = sc.node.submitted.length;
        await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
        await landNextSell(sc, { fromSubmit });
        await stepUntilTrue(() => opLogged('exit.partial.executed') && sellSideRows(sc).some((r) => r.action === 'partial_sell'), {
            what: 'the partial sell row',
            maxSteps: 20_000,
        });
        const partial = must(sellSideRows(sc)[0], 'the partial sell row');
        const held = pos.bought - BigInt(must(partial.amount_in, 'partial.amount_in'));
        // Setup facts: a quarter sold, three quarters still held, the position open.
        expect(BigInt(must(partial.amount_in, 'partial.amount_in'))).toBe((pos.bought * 25n) / 100n);
        expect(must(exitStateRow(sc, pos.tradeId), 'exitStateRow(sc, pos.tradeId)').original_token_amount).toBe(pos.bought.toString());
        const heldValue = Number(v2AmountOut(held, sc.reserves.token, sc.reserves.weth)) / 1e18;
        const fullValue = Number(v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth)) / 1e18;
        const p = must((await positions(sc))[0], 'the first position');

        // closes-finding: AUD-API-016
        fixedBug(ctx, 'AUD-API-016', {
            claim: 'partial-sold-quotes-full-amount',
            correct: { valueIsQuoteOfHeldAmount: true },
            actual: { valueIsQuoteOfHeldAmount: p.currentPrice === heldValue },
        });
        // Counterpart of the old pin (the whole bought amount quoted): the held amount's quote, in ETH and wei.
        expect(p.currentPrice).not.toBe(fullValue);
        expect(p).toMatchObject({ valueWei: v2AmountOut(held, sc.reserves.token, sc.reserves.weth).toString(), valueReason: null, priceStale: false });
    });
});
