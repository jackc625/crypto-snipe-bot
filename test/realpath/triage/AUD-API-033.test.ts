// test/realpath/triage/AUD-API-033.test.ts
// Phase 24 plan 24-28 (registered by slice 2, fixed in slice 3; D-21): AUD-API-033, the Overview "Total P&L" card adds
// the open positions' P&L of every chain into one number, ETH and BNB together, and GET /api/risk/pnl does the same
// with the sell events. It is the IN-38 mixed-currency sum (AUD-API-027) on the card beside the ones Task 3 made per
// currency.
//
// The sites: dashboard/src/pages/Overview.tsx totalPnL = positions.reduce((sum, p) => sum + (p.pnl ?? 0), 0), each
// position's realized P&L in its chain's native currency; src/api/routes/risk.ts GET /pnl adds every sell event's
// P&L into one running series (dataPoints), whatever its chain.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition)
// and an open BSC position (a copy of its buy row on chain bsc, fixtures/AUD-API-019-job.ts secondPendingRow), each
// with one partial sell recorded through the graph's own insertTrade (linked to its buy by buy_trade_id, as a landed
// partial exit records it). Measured on the real dashboard (the real login):
//   - total-pnl-card-sums-currencies: GET /api/positions and the Overview card. The dashboard has no renderer
//     (test/unit/dashboard/pauseBanner.test.ts:5-13), so the card is read from its source (the one allowed source
//     check). Correct: each position names its currency, and the card does not add every position's pnl into one
//     figure. Observed: no currency on a position, and the card sums them.
//   - pnl-series-sums-currencies: GET /api/risk/pnl?range=all. Correct: no mixed series; one running series per
//     currency, as the risk manager's own sell events give it. Observed: one series over both currencies.
// Since the 24-28 fix, GET /api/positions names each position's currency (nativeCurrencyOf its chain), the Overview
// card is dashboard/src/lib/currencyFigures.ts totalPnLCardText (each currency added on its own; driven below with the
// route's real positions), and GET /api/risk/pnl publishes seriesByCurrency (no `dataPoints`): both claims are
// fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { totalPnLCardText } from '../../../dashboard/src/lib/currencyFigures.ts';
import { createScenario, stepUntil, type Scenario } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { secondPendingRow } from './fixtures/AUD-API-019-job.ts';
import { callsOf, dashboardSource, importsOf, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { must } from '../../helpers/must.ts';

type Point = { time: number; value: number };

/** One partial sell of buy row `buyId`, recorded through the graph's own insertTrade (as a landed partial exit). */
function partialSell(sc: Scenario, buyId: number, n: number): void {
    const buy = sc.graph.db
        .prepare('SELECT token, chain, position_token_units, timestamp, pool_type, fee_tier, dex_name FROM trades WHERE id = ?')
        .get(buyId) as {
        token: string;
        chain: string;
        position_token_units: string;
        timestamp: number;
        pool_type: string;
        fee_tier: number | null;
        dex_name: string | null;
    };
    sc.graph.dbModule.insertTrade.run({
        token: buy.token,
        chain: buy.chain,
        action: 'partial_sell',
        txHash: '0x' + String(n).repeat(64).slice(0, 64),
        block: null,
        timestamp: buy.timestamp + n,
        amountIn: String(BigInt(buy.position_token_units) / 4n),
        amountOut: String(3_000_000_000_000_000n * BigInt(n)),
        gasCost: '100000000000000',
        priceAtAction: null,
        status: 'sold',
        poolType: buy.pool_type,
        feeTier: buy.fee_tier,
        dexName: buy.dex_name,
        buyTradeId: buyId,
    });
}

/** Open positions in ETH (the real snipe) and in BNB (an open bsc row), each with a partial sell, and the logged-in dashboard. */
async function twoCurrencies(): Promise<{ get: (p: string) => Promise<Record<string, unknown>>; expectedSeries: Record<string, Point[]> }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
    const pos = await heldPosition(sc);
    const bsc = secondPendingRow(sc, pos.tradeId);
    sc.graph.db.prepare("UPDATE trades SET chain = 'bsc' WHERE id = ?").run(bsc);
    partialSell(sc, pos.tradeId, 1);
    partialSell(sc, bsc, 2);
    // The risk manager's own sell events, one running series per currency (the expected answer).
    const risk = await import('../../../src/risk/riskManager.ts');
    const amounts = await import('../../../src/infra/amounts.ts');
    const expectedSeries: Record<string, Point[]> = {};
    const running: Record<string, number> = {};
    for (const e of risk.pnlEvents()) {
        const cur = risk.nativeCurrencyOf(e.chain);
        running[cur] = (running[cur] ?? 0) + amounts.weiToEth(e.pnlWei);
        (expectedSeries[cur] ??= []).push({ time: e.sellTime, value: Math.round(running[cur] * 1e8) / 1e8 });
    }
    // Setup facts: one sell event in each currency.
    expect(Object.keys(expectedSeries).sort()).toEqual(['BNB', 'ETH']);
    expect([must(expectedSeries.BNB, 'expectedSeries.BNB').length, must(expectedSeries.ETH, 'expectedSeries.ETH').length]).toEqual([1, 1]);
    const { dash, cookie } = await openDashboard(sc);
    const get = async (p: string): Promise<Record<string, unknown>> => {
        const r = await stepUntil(dash.request('GET', p, { cookie }));
        expect(r.status).toBe(200);
        return r.body as Record<string, unknown>;
    };
    return { get, expectedSeries };
}

describe('AUD-API-033: the Total P&L card and the P&L series add ETH and BNB', () => {
    it(
        "total-pnl-card-sums-currencies: the positions carry no currency, and the Overview Total P&L card adds every position's P&L into one figure",
        { timeout: 120_000 },
        async (ctx) => {
            const { get } = await twoCurrencies();
            const positions = (await get('/api/positions')).positions as Array<{ chain?: string; currency?: unknown }>;
            const overview = dashboardSource('pages/Overview.tsx');
            // The card's figure: a reduce over the positions adding each one's pnl.
            const sumsPnl = callsOf(overview.file, 'reduce').some((c) => nodesUnder(c).some((n) => ts.isPropertyAccessExpression(n) && n.name.text === 'pnl'));
            // The card is the pure module's text, and that text for the route's real positions names each currency once.
            const cardUsesModule =
                importsOf(overview, 'totalPnLCardText').includes('../lib/currencyFigures') && callsOf(overview.file, 'totalPnLCardText').length === 1;
            const text = totalPnLCardText(positions as Array<{ chain: string; currency?: string; pnl: number | null }>);
            const cardPerCurrency = cardUsesModule && /^[+-]\d+\.\d{4} BNB · [+-]\d+\.\d{4} ETH$/.test(text);

            // closes-finding: AUD-API-033
            fixedBug(ctx, 'AUD-API-033', {
                claim: 'total-pnl-card-sums-currencies',
                correct: { currencies: { bsc: 'BNB', eth: 'ETH' }, cardSumsAcrossCurrencies: false },
                actual: {
                    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    currencies: Object.fromEntries(positions.map((p) => [String(p.chain), typeof p.currency === 'string' ? p.currency : null]).sort()),
                    cardSumsAcrossCurrencies: sumsPnl || !cardPerCurrency,
                },
            });
        },
    );

    it('pnl-series-sums-currencies: GET /api/risk/pnl publishes one running series over the ETH and the BNB sell events', { timeout: 120_000 }, async (ctx) => {
        const { get, expectedSeries } = await twoCurrencies();
        const body = await get('/api/risk/pnl?range=all');

        // closes-finding: AUD-API-033
        fixedBug(ctx, 'AUD-API-033', {
            claim: 'pnl-series-sums-currencies',
            correct: { mixedSeries: false, seriesByCurrency: expectedSeries },
            actual: { mixedSeries: 'dataPoints' in body, seriesByCurrency: body.seriesByCurrency ?? null },
        });
    });
});
