// test/realpath/triage/AUD-DASH-021.test.ts
// Phase 24 plan 24-28 Task 5 (OD-65): AUD-DASH-021 (24-REVIEW.md WR-44), the Resume button stays disabled
// ("Resuming...") after its first successful use, and a failed Resume shows only in the console.
//
// The site (dashboard/src/components/PauseBanner.tsx): the banner is rendered by Layout on every page and returns
// null while not paused, so it stays mounted. `resuming` is set on a press and reset only in the catch of a failed
// request. After a successful Resume it stays true: the next pause (a second Emergency Sell All, a preflight or CLI
// pause) shows a disabled "Resuming..." button until a reload. A failed Resume only logs to the console and
// re-enables the button with no message.
//
// Proof on the real path: the real dashboard server and login on the simulated ETH chain. Through the real routes:
// a pause, a Resume that succeeds (200), a second pause (GET /api/controls/pause reads paused again), then a Resume
// the real database refuses (a trigger on pause_state: the route answers 500 with its error). The banner has no
// renderer (test/unit/dashboard/pauseBanner.test.ts:5-13), so what it does with those answers is read from its source
// with the TypeScript parser (the one allowed source check):
//   - buttonEnabledAfterRepause: is `resuming` reset anywhere but in the failed request's catch?
//   - failureShown: does the catch of a failed Resume set anything the banner renders (beyond the console and
//     re-enabling the button)?
//   Correct: both true. Observed before the fix: both false.
// Since the 24-28 fix, the button's state comes from dashboard/src/lib/pauseState.ts (resumePressed, resumeAnswered,
// resumeButton): a press is tied to the pause it was made on, a 200 re-enables the button, and a failed answer gives
// a message the banner renders. The claim drives that module with the real answers above (the success, then the
// second pause as GET /pause reads it, then the real 500) and checks that the banner uses it.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { pauseStateFromRest, resumeAnswered, resumeButton, resumePressed } from '../../../dashboard/src/lib/pauseState.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { callsOf, dashboardSource, importsOf, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';

/** The message the database gives for the refused resume write. */
const RESUME_FAULT = 'test: the resume write is refused';

describe('AUD-DASH-021: the Resume button stays disabled after a successful Resume, and a failed Resume is not shown', () => {
    it(
        'resume-stays-disabled: after a successful Resume and a new pause the button is still "Resuming...", and a failed Resume shows no message',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
            const { dash, cookie } = await openDashboard(sc);
            const pause = async (): Promise<void> => {
                expect((await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: 'AUD-DASH-021', pausedBy: 'dashboard' } })).status).toBe(
                    200,
                );
            };

            // Setup facts through the real routes: pause, a Resume that succeeds, a second pause, a Resume that fails.
            await pause();
            const paused = await dash.request('GET', '/api/controls/pause', { cookie });
            expect(paused).toMatchObject({ status: 200, body: { paused: true, pausedBy: 'dashboard' } });
            const resumeOk = await dash.request('POST', '/api/controls/resume', { cookie });
            expect(resumeOk.status).toBe(200);
            await pause();
            const repaused = await dash.request('GET', '/api/controls/pause', { cookie });
            expect(repaused).toMatchObject({ status: 200, body: { paused: true, pausedBy: 'dashboard' } });
            sc.graph.db.exec(`CREATE TRIGGER csb_fault_resume BEFORE UPDATE ON pause_state BEGIN SELECT RAISE(ABORT, '${RESUME_FAULT}'); END;`);
            const resumeFailed = await dash.request('POST', '/api/controls/resume', { cookie });
            expect(resumeFailed).toMatchObject({ status: 500, body: { error: `Resume failed: ${RESUME_FAULT}` } });

            const banner = dashboardSource('components/PauseBanner.tsx');
            const uses = (name: string): boolean => importsOf(banner, name).includes('../lib/pauseState');
            const bannerUsesModule = uses('resumePressed') && uses('resumeAnswered') && uses('resumeButton') && callsOf(banner.file, 'resumeButton').length > 0;
            // The rendered error is the button view's error (button.error), not a console line.
            const rendersError = nodesUnder(banner.file).some(
                (n) => ts.isJsxExpression(n) && n.expression !== undefined && /\bbutton\.error\b/.test(n.expression.getText()),
            );
            // The first and the second pause as the banner holds them (GET /pause's answers through the hook's module).
            const firstPause = pauseStateFromRest({ status: paused.status, body: paused.body });
            const secondPause = pauseStateFromRest({ status: repaused.status, body: repaused.body });
            const afterSuccess = resumeAnswered(resumePressed(firstPause), { status: resumeOk.status, body: resumeOk.body });
            const onRepause = resumeButton(afterSuccess, secondPause);
            const afterFailure = resumeButton(
                resumeAnswered(resumePressed(secondPause), { status: resumeFailed.status, body: resumeFailed.body }),
                secondPause,
            );

            // closes-finding: AUD-DASH-021
            fixedBug(ctx, 'AUD-DASH-021', {
                claim: 'resume-stays-disabled',
                correct: { buttonEnabledAfterRepause: true, failureShown: true },
                actual: {
                    buttonEnabledAfterRepause: bannerUsesModule && !onRepause.disabled && onRepause.label === 'Resume',
                    failureShown:
                        bannerUsesModule &&
                        rendersError &&
                        afterFailure.error === `Resume failed (HTTP 500: ${RESUME_FAULT}). Try again or run npm run resume on the host.`,
                },
            });
        },
    );
});
