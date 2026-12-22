// test/realpath/triage/AUD-DASH-012.test.ts
// Phase 24 plan 24-28 Task 5 (OD-65, D-48): AUD-DASH-012 (24-REVIEW.md WR-40), a failed Emergency pause is never shown
// to the operator.
//
// The site: when the pause write fails, POST /api/controls/emergency-sell deliberately sells anyway and answers
// 200 { jobId, paused: false, pauseError } (src/api/routes/controls.ts). The dialog's decision
// (dashboard/src/lib/emergencyJob.ts startOrReuse) reads only the job id, and ChainControls' handleEmergencySell never
// looks at `paused`; no pause_state_change is broadcast on the failure, so no banner shows either. The operator believes
// buying stopped while every buy path is still live.
//
// Proof on the real path: the real dashboard server and login on the simulated ETH chain; the real database refuses
// the pause write (a trigger on pause_state, as buyIntentKillPoints.test.ts faults the trades table), so the route's own
// pause fails. The real answer is handed to the dialog's own decision function; the page is read from its source (the
// one allowed source check: the dashboard has no renderer, test/unit/dashboard/pauseBanner.test.ts:5-13).
//   Correct: the answer says the pause failed and why, the decision carries that reason (pauseFailed), and the page
//            shows "Buying was NOT paused (<why>)".
//   Observed before the fix: the decision carries no pause failure and the page shows nothing.
// Since the 24-28 fix, startOrReuse returns pauseFailed (the answer's pauseError) whenever the answer says paused
// false, and handleEmergencySell shows "Buying was NOT paused (<why>). Selling continues. Run npm run pause on the host
// now." through setEmergencyError: the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { startOrReuse } from '../../../dashboard/src/lib/emergencyJob.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { callsOf, dashboardSource, functionNamed, nodesUnder, stringTextsUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { must } from '../../helpers/must.ts';

/** The message the database gives for the refused pause write. */
const PAUSE_FAULT = 'test: the pause write is refused';

describe('AUD-DASH-012: a failed Emergency pause is never shown to the operator', () => {
    it(
        'emergency-pause-failure-not-shown: a 200 answer with paused false and a pauseError gives a decision with no pause failure, and the page shows none',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            sc.graph.db.exec(`CREATE TRIGGER csb_fault_pause BEFORE UPDATE ON pause_state BEGIN SELECT RAISE(ABORT, '${PAUSE_FAULT}'); END;`);
            const fromBroadcast = harnessState().broadcasts.length;

            const reply = await dash.request('POST', '/api/controls/emergency-sell', { cookie });
            const body = reply.body as { jobId?: unknown; paused?: unknown; pauseError?: unknown };
            // Setup facts: the route sold anyway (a job id) and said the pause failed; no pause was broadcast.
            expect(typeof body.jobId).toBe('string');
            expect(
                harnessState()
                    .broadcasts.slice(fromBroadcast)
                    .filter((b) => b.type === 'pause_state_change'),
            ).toEqual([]);

            const decision = startOrReuse(null, { status: reply.status, body: reply.body });
            const page = dashboardSource('pages/ChainControls.tsx');
            const handler = variableInit(page, 'handleEmergencySell') ?? functionNamed(page, 'handleEmergencySell');
            expect(handler, 'ChainControls handleEmergencySell').not.toBeNull();
            // The handler reads the decision's pause failure and its message names it.
            const readsPauseFailed = nodesUnder(must(handler, 'handler')).some((n) => ts.isPropertyAccessExpression(n) && n.name.text === 'pauseFailed');
            const namesIt = stringTextsUnder(must(handler, 'handler')).some((t) => t.includes('Buying was NOT paused'));
            const shows = readsPauseFailed && namesIt && callsOf(must(handler, 'handler'), 'setEmergencyError').length > 0;

            // closes-finding: AUD-DASH-012
            fixedBug(ctx, 'AUD-DASH-012', {
                claim: 'emergency-pause-failure-not-shown',
                correct: { status: 200, paused: false, pauseError: PAUSE_FAULT, decisionPauseFailed: PAUSE_FAULT, pageShowsPauseFailure: true },
                actual: {
                    status: reply.status,
                    paused: body.paused ?? null,
                    pauseError: body.pauseError ?? null,
                    decisionPauseFailed: decision.pauseFailed,
                    pageShowsPauseFailure: shows,
                },
            });
        },
    );
});
