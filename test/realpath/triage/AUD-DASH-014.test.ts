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
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard';
import { ancestorsOf, callsOf, dashboardSource, stringTextsUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source';

const UNKNOWN_HEADING = 'Pause state unknown (DB read failed): treat as paused; see the logs.';

describe("AUD-DASH-014: the dashboard discards GET /pause's fail-closed 503", () => {
    it('pause-503-discarded: a 503 paused true / pausedBy unknown answer is not applied, so no banner shows', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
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
        const sets = callsOf(refresh!, 'setPauseState');
        expect(sets.length, 'refreshFromRest sets the pause state').toBeGreaterThan(0);
        // The guards (if conditions) between refreshFromRest and its pause-state set.
        const guards = sets.map((c) => ancestorsOf(c, refresh!).filter((a): a is ts.IfStatement => ts.isIfStatement(a)).map((a) => a.expression.getText()));
        const onlyOk = guards.every((g) => g.length > 0 && g.every((t) => t === 'pauseRes.ok'));
        const applied = onlyOk ? null : { paused: body.paused, pausedBy: body.pausedBy };
        const banner = dashboardSource('components/PauseBanner.tsx');
        const bannerHeading = stringTextsUnder(banner.file).includes(UNKNOWN_HEADING) ? UNKNOWN_HEADING : null;

        knownBug(ctx, 'AUD-DASH-014', {
            claim: 'pause-503-discarded',
            correct: { status: 503, applied: { paused: true, pausedBy: 'unknown' }, bannerHeading: UNKNOWN_HEADING },
            observed: { status: 503, applied: null, bannerHeading: null },
            actual: { status: reply.status, applied, bannerHeading },
            expectedPlain: 'A pause state the bot cannot read shows the banner "Pause state unknown (DB read failed): treat as paused"',
            actualPlain: "The hook drops GET /pause's 503 paused-true answer, so the dashboard shows no banner, as if not paused",
        });
    });
});
