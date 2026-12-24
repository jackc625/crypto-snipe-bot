// test/realpath/triage/AUD-API-027.test.ts
// Phase 24 plan 24-28 Task 3 (D-05, OD-58, D-21): AUD-API-027 (24-REVIEW.md IN-38), `exposureLimit.used` sums ETH and
// BNB into one number.
//
// The site (src/api/routes/risk.ts GET /limits): exposureLimit.used is getPortfolioExposure().total, every chain's
// native amount added together, while canSnipe compares the exposure cap per currency (ETH chains together, BNB
// apart; src/riskManager.ts exposureWeiCountedFor). The Overview "Total Exposure" card (dashboard/src/pages/
// Overview.tsx) shows GET /api/risk/exposure's `total`, the same mixed-currency sum.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition),
// and an open BSC position (a copy of its buy row on chain bsc, fixtures/AUD-API-019-job.ts secondPendingRow), so the
// risk manager holds deployed capital in ETH and in BNB. Measured on the real dashboard (the real login):
//   - exposure-limit-sums-currencies: GET /api/risk/limits. Correct: no summed figure; the exposure used per currency,
//     as the risk manager counts it. Observed: one number, ETH plus BNB, and no per-currency figure.
//   - overview-exposure-card-sums-currencies: GET /api/risk/exposure and the Overview card. The dashboard has no
//     renderer (test/unit/dashboard/pauseBanner.test.ts:5-13), so the card is read from its source (the one allowed
//     source check). Correct: the route publishes the exposure per currency and the card does not show `total`.
//     Observed: the route publishes only the sum and per chain, and the card shows the sum.
// Since the 24-28 fix, /api/risk/limits publishes exposureLimit.usedByCurrency, /api/risk/exposure publishes byChain and
// byCurrency (no total), and the Overview cards show each currency on its own through the pure module
// dashboard/src/lib/currencyFigures.ts (driven below with the route's real answer): both claims are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { exposureCardText } from '../../../dashboard/src/lib/currencyFigures.ts';
import { createScenario, stepUntil, type Scenario } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { secondPendingRow } from './fixtures/AUD-API-019-job.ts';
import { must } from '../../helpers/must.ts';

const OVERVIEW = path.resolve(import.meta.dirname, '..', '..', '..', 'dashboard', 'src', 'pages', 'Overview.tsx');

/** A scenario with deployed capital in ETH (the real snipe) and in BNB (an open bsc row), and the logged-in dashboard. */
async function twoCurrencies(): Promise<{ sc: Scenario<'v2'>; get: (p: string) => Promise<Record<string, unknown>>; byCurrency: Record<string, number> }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
    const pos = await heldPosition(sc);
    const bsc = secondPendingRow(sc, pos.tradeId);
    sc.graph.db.prepare("UPDATE trades SET chain = 'bsc' WHERE id = ?").run(bsc);
    const risk = await import('../../../src/risk/riskManager.ts');
    const byCurrency = risk.getPortfolioExposure().byCurrency;
    // Setup facts: capital is deployed in both currencies.
    expect(Object.keys(byCurrency).sort()).toEqual(['BNB', 'ETH']);
    expect(byCurrency.ETH).toBeGreaterThan(0);
    expect(byCurrency.BNB).toBeGreaterThan(0);
    const { dash, cookie } = await openDashboard(sc);
    const get = async (p: string): Promise<Record<string, unknown>> => {
        const r = await stepUntil(dash.request('GET', p, { cookie }));
        expect(r.status).toBe(200);
        return r.body as Record<string, unknown>;
    };
    return { sc, get, byCurrency };
}

describe('AUD-API-027: the published exposure adds ETH and BNB', () => {
    it('exposure-limit-sums-currencies: GET /api/risk/limits publishes exposureLimit.used as ETH plus BNB', { timeout: 120_000 }, async (ctx) => {
        const { get, byCurrency } = await twoCurrencies();
        const limit = (await get('/api/risk/limits')).exposureLimit as { used?: unknown; usedByCurrency?: unknown };

        // closes-finding: AUD-API-027
        fixedBug(ctx, 'AUD-API-027', {
            claim: 'exposure-limit-sums-currencies',
            correct: { summedFigure: false, usedByCurrency: byCurrency },
            actual: { summedFigure: 'used' in limit, usedByCurrency: limit.usedByCurrency ?? null },
        });
    });

    it(
        'overview-exposure-card-sums-currencies: GET /api/risk/exposure publishes only the sum, and the Overview Total Exposure card shows it',
        { timeout: 120_000 },
        async (ctx) => {
            const { get, byCurrency } = await twoCurrencies();
            const exposure = await get('/api/risk/exposure');
            const overview = fs.readFileSync(OVERVIEW, 'utf8');

            // closes-finding: AUD-API-027
            fixedBug(ctx, 'AUD-API-027', {
                claim: 'overview-exposure-card-sums-currencies',
                correct: { routeByCurrency: byCurrency, cardShowsTotal: false },
                actual: { routeByCurrency: exposure.byCurrency ?? null, cardShowsTotal: /exposure\?\.total\b/.test(overview) },
            });
            // The card's text for the route's real answer: each currency on its own, never their sum; and the card takes it
            // from the pure module.
            expect(exposure.total).toBeUndefined();
            expect(exposureCardText(exposure.byCurrency as Record<string, number>)).toBe(
                `${must(byCurrency.BNB, 'byCurrency.BNB').toFixed(4)} BNB · ${must(byCurrency.ETH, 'byCurrency.ETH').toFixed(4)} ETH`,
            );
            expect(overview).toMatch(/totalExposure: exposureCardText\(exposure\?\.byCurrency\)/);
        },
    );
});
