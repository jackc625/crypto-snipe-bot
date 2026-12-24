// test/realpath/triage/AUD-DASH-014.test.ts
// Phase 24 plan 24-28 Task 5 (OD-65): AUD-DASH-014 (24-REVIEW.md WR-45), the dashboard discards GET /pause's fail-closed
// 503, so a database read failure shows "not paused".
//
// The site: GET /api/controls/pause answers 503 { paused: true, pausedBy: 'unknown', reason } when the pause row cannot
// be read (src/api/routes/controls.ts, Phase 20 WR-02: "the banner is sticky"). The dashboard's hydration
// (dashboard/src/hooks/useWebSocket.ts refreshFromRest) applies the body only `if (pauseRes.ok)`, so a 503 leaves the
// pause state null and no banner shows: the exact failure the server's answer exists to prevent.
//
// Proof on the real path: the real dashboard server and login on the simulated ETH chain; the real pause read fails
// (the pause_state table is renamed away for the one request, so the route's prepared read finds no table, then it is
// renamed back). The real answer is measured; what the hook and the banner do with it is read from their source with
// the TypeScript parser (the one allowed source check: the dashboard has no renderer,
// test/unit/dashboard/pauseBanner.test.ts:5-13):
//   - applied: the pause state the hook sets from that answer (null when the hook's only guard on applying the pause
//     body is `pauseRes.ok`);
//   - bannerHeading: the banner's heading for a pause state read as unknown.
//   Correct: the 503's paused true and pausedBy 'unknown' are applied, and the banner reads "Pause state unknown (DB
//            read failed): treat as paused; see the logs." Observed before the fix: nothing applied, no such heading.
// Since the 24-28 fix, refreshFromRest hands the answer to dashboard/src/lib/pauseState.ts pauseStateFromRest (a 503 is
// applied as paused by 'unknown') and PauseBanner shows UNKNOWN_PAUSE_HEADING for pauseBannerVariant 'unknown': the
// claim reads both through the pure module with the real answer, and checks that the hook and the banner use it.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { UNKNOWN_PAUSE_HEADING, pauseBannerVariant, pauseStateFromRest } from '../../../dashboard/src/lib/pauseState.ts';
import { callsOf, dashboardSource, importsOf, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { must } from '../../helpers/must.ts';

describe("AUD-DASH-014: the dashboard discards GET /pause's fail-closed 503", () => {
    it('pause-503-discarded: a 503 paused true / pausedBy unknown answer is not applied, so no banner shows', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { dash, cookie } = await openDashboard(sc);

        sc.graph.db.exec('ALTER TABLE pause_state RENAME TO pause_state_away');
        let reply;
        try {
            reply = await dash.request('GET', '/api/controls/pause', { cookie });
        } finally {
            sc.graph.db.exec('ALTER TABLE pause_state_away RENAME TO pause_state');
        }
        const body = reply.body as { paused?: unknown; pausedBy?: unknown; reason?: unknown };
        // Setup fact: the route failed closed.
        expect(reply.status).toBe(503);
        expect(body).toMatchObject({ paused: true, pausedBy: 'unknown' });

        const hook = dashboardSource('hooks/useWebSocket.ts');
        const refresh = variableInit(hook, 'refreshFromRest');
        expect(refresh, 'useWebSocket refreshFromRest').not.toBeNull();
        // The hook hands the pause answer to the pure module and sets what it returns.
        const hookUsesModule =
            importsOf(hook, 'pauseStateFromRest').includes('../lib/pauseState') && callsOf(must(refresh, 'refresh'), 'pauseStateFromRest').length === 1;
        const state = pauseStateFromRest({ status: reply.status, body: reply.body });
        const applied = hookUsesModule && state !== null ? { paused: state.paused, pausedBy: state.pausedBy } : null;
        const banner = dashboardSource('components/PauseBanner.tsx');
        const bannerUsesModule =
            importsOf(banner, 'pauseBannerVariant').includes('../lib/pauseState') && importsOf(banner, 'UNKNOWN_PAUSE_HEADING').includes('../lib/pauseState');
        const bannerHeading = bannerUsesModule && state !== null && pauseBannerVariant(state) === 'unknown' ? UNKNOWN_PAUSE_HEADING : null;

        // closes-finding: AUD-DASH-014
        fixedBug(ctx, 'AUD-DASH-014', {
            claim: 'pause-503-discarded',
            correct: {
                status: 503,
                applied: { paused: true, pausedBy: 'unknown' },
                bannerHeading: 'Pause state unknown (DB read failed): treat as paused; see the logs.',
            },
            actual: { status: reply.status, applied, bannerHeading },
        });
    });
});
