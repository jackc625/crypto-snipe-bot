// test/realpath/triage/AUD-DASH-026.test.ts
// Phase 24 plan 24-28 Task 5 (OD-50): AUD-DASH-026 (24-REVIEW.md IN-50), the REST hydration at connect can overwrite a
// newer push.
//
// The site (dashboard/src/hooks/useWebSocket.ts refreshFromRest): at every connect the hook issues its GETs and applies
// each answer whenever it returns. A pause_state_change (or cb_tripped) push that arrives between the request and the
// answer is replaced by the older snapshot, which hides a fresh emergency pause or breaker trip until the next
// reconnect.
//
// Proof on the real path: the real dashboard server and login on the simulated ETH chain, in the order the race has:
// the hydration's GET /api/controls/pause is answered (not paused), then a real POST /api/controls/pause broadcasts
// pause_state_change paused true (read from the harness broadcaster), and the snapshot is applied after that push.
// What the hook does with the late snapshot is read from its source with the TypeScript parser (the one allowed source
// check: the dashboard has no renderer, test/unit/dashboard/pauseBanner.test.ts:5-13): when the only guard on its
// pause-state set is `pauseRes.ok`, the snapshot is applied over the push.
//   Correct: the state after both is the push's (paused). Observed before the fix: the snapshot's (not paused).
// Since the 24-28 fix, the hook stamps every push and every snapshot request in the order received
// (dashboard/src/lib/restHydration.ts) and applies a snapshot only where no push for its state arrived since (the
// breaker trips chain by chain). The claim drives that module in the race's order with the real snapshot and push,
// and checks that the hook stamps the pause push and guards its pause set with it: a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { newHydrationClock, pushReceived, snapshotIsCurrent, snapshotRequested } from '../../../dashboard/src/lib/restHydration.ts';
import { createScenario } from '../harness/world.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { ancestorsOf, callsOf, dashboardSource, importsOf, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-DASH-026: the REST hydration at connect can overwrite a newer push', () => {
    it(
        'rest-snapshot-overwrites-push: a pause snapshot requested before a pause_state_change push and applied after it replaces the push',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);

            // The hydration's snapshot, then the newer push.
            const snapshot = await dash.request('GET', '/api/controls/pause', { cookie });
            expect(snapshot).toMatchObject({ status: 200, body: { paused: false } });
            const fromBroadcast = harnessState().broadcasts.length;
            expect((await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: 'AUD-DASH-026', pausedBy: 'dashboard' } })).status).toBe(200);
            const pushes = harnessState()
                .broadcasts.slice(fromBroadcast)
                .filter((b) => b.type === 'pause_state_change');
            expect(pushes).toHaveLength(1);
            const push = must(pushes[0], 'pushes[0]').data as { paused: boolean };
            expect(push.paused).toBe(true);

            const hook = dashboardSource('hooks/useWebSocket.ts');
            const refresh = variableInit(hook, 'refreshFromRest');
            expect(refresh, 'useWebSocket refreshFromRest').not.toBeNull();
            const sets = callsOf(must(refresh, 'refresh'), 'setPauseState');
            expect(sets.length, 'refreshFromRest sets the pause state').toBeGreaterThan(0);
            // The hook's pause set in refreshFromRest is guarded by snapshotIsCurrent(.., 'pause', ..), and its
            // pause_state_change case stamps the push.
            const guards = sets.map((c) =>
                ancestorsOf(c, must(refresh, 'refresh'))
                    .filter((a): a is ts.IfStatement => ts.isIfStatement(a))
                    .map((a) => a.expression),
            );
            const guarded = guards.every((g) =>
                g.some((e) =>
                    callsOf(e, 'snapshotIsCurrent').some((c) => {
                        if (c.arguments.length !== 3) return false;
                        const key = must(c.arguments[1], "snapshotIsCurrent's second argument");
                        return ts.isStringLiteral(key) && key.text === 'pause';
                    }),
                ),
            );
            const pauseCase = nodesUnder(hook.file).find(
                (n): n is ts.CaseClause => ts.isCaseClause(n) && ts.isStringLiteral(n.expression) && n.expression.text === 'pause_state_change',
            );
            const stamped =
                pauseCase !== undefined &&
                callsOf(pauseCase, 'pushReceived').some((c) => {
                    if (c.arguments.length !== 2) return false;
                    const key = must(c.arguments[1], "pushReceived's second argument");
                    return ts.isStringLiteral(key) && key.text === 'pause';
                });
            const hookUsesModule = importsOf(hook, 'snapshotIsCurrent').includes('../lib/restHydration') && guarded && stamped;
            // The race's order through the module: the snapshot is requested, the push arrives, the snapshot is applied.
            const clock = newHydrationClock();
            const requestedAt = snapshotRequested(clock);
            pushReceived(clock, 'pause');
            // A hook that does not guard its pause set this way applies the late snapshot whatever the module says.
            const snapshotApplied = !hookUsesModule || snapshotIsCurrent(clock, 'pause', requestedAt);
            const finalPaused = snapshotApplied ? (snapshot.body as { paused: boolean }).paused : push.paused;

            // closes-finding: AUD-DASH-026
            fixedBug(ctx, 'AUD-DASH-026', {
                claim: 'rest-snapshot-overwrites-push',
                correct: { finalPaused: true },
                actual: { finalPaused },
            });
        },
    );
});
