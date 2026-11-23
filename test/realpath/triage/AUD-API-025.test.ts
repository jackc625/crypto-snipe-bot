// test/realpath/triage/AUD-API-025.test.ts
// Phase 24 plan 24-28 Task 3 (D-05, OD-58, D-21): AUD-API-025 (24-REVIEW.md WR-51), the "24h P&L" stat card sums the
// realized P&L of buys made in the last 24 h, counting every open position as a full loss.
//
// The site (src/api/routes/health.ts): positions.dailyPnL is getPnL({ fromTimestamp }) summed, which filters by the
// BUY's timestamp, and a buy with no sells has realized_pnl = -(cost + buy gas). So the card shows a loss equal to
// the capital put into positions opened today, and leaves out the P&L of positions bought earlier and sold today.
// The dashboard's P&L series (/api/risk/pnl) and the daily-loss breaker read the sell-side events instead.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition)
// and still held: nothing was sold, so nothing was realized in the last 24 h. Measured: the ETH 24 h P&L that
// GET /health publishes (positions.dailyPnLByCurrency.ETH; at the time of the finding the one number
// positions.dailyPnL, all of it ETH here).
//   Correct:  0 (no sell-side event in the window).
//   Observed: minus the position's cost and buy gas (its getPnL realized_pnl).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntil, type Scenario } from '../harness/world';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell';

type HealthPositions = { dailyPnL?: number; dailyPnLByCurrency?: Record<string, number> };

describe('AUD-API-025: the 24h P&L card counts the open positions bought today as full losses', () => {
    it('daily-pnl-counts-open-buys: with one position bought today and nothing sold, GET /health publishes its cost and gas as the 24 h P&L', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } })) as Scenario<'v2'>;
        const pos = await heldPosition(sc);
        const db = await import('../../../src/utils/db');
        const own = db.getPnL().find((t) => t.buy_id === pos.tradeId);
        // Setup facts: the position is open, unsold, bought now; its realized P&L is minus its cost and buy gas.
        expect(own?.buy_status).toBe('pending');
        expect(own!.realized_pnl).toBeLessThan(0);

        const { dash } = await openDashboard(sc);
        const r = await stepUntil(dash.request('GET', '/health', {}));
        const p = (r.body as { positions: HealthPositions }).positions;
        const ethDaily = p.dailyPnLByCurrency !== undefined ? p.dailyPnLByCurrency.ETH : p.dailyPnL;

        knownBug(ctx, 'AUD-API-025', {
            claim: 'daily-pnl-counts-open-buys',
            correct: { ethDailyPnL: 0 },
            observed: { ethDailyPnL: own!.realized_pnl },
            actual: { ethDailyPnL: ethDaily },
            expectedPlain: 'the 24 h P&L is what the sells of the last 24 h realized: nothing sold, 0',
            actualPlain: 'the 24 h P&L shows the cost and gas of the position bought today as a loss',
        });
    });
});
