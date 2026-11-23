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
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard';
import { ancestorsOf, callsOf, dashboardSource, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source';

/** The message the database gives for the refused resume write. */
const RESUME_FAULT = 'test: the resume write is refused';

describe('AUD-DASH-021: the Resume button stays disabled after a successful Resume, and a failed Resume is not shown', () => {
    it('resume-stays-disabled: after a successful Resume and a new pause the button is still "Resuming...", and a failed Resume shows no message', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        const { dash, cookie } = await openDashboard(sc);
        const pause = async (): Promise<void> => {
            expect((await dash.request('POST', '/api/controls/pause', { cookie, json: { reason: 'AUD-DASH-021', pausedBy: 'dashboard' } })).status).toBe(200);
        };

        // Setup facts through the real routes: pause, a Resume that succeeds, a second pause, a Resume that fails.
        await pause();
        const resumeOk = await dash.request('POST', '/api/controls/resume', { cookie });
        expect(resumeOk.status).toBe(200);
        await pause();
        const repaused = await dash.request('GET', '/api/controls/pause', { cookie });
        expect(repaused).toMatchObject({ status: 200, body: { paused: true, pausedBy: 'dashboard' } });
        sc.graph.db.exec(`CREATE TRIGGER csb_fault_resume BEFORE UPDATE ON pause_state BEGIN SELECT RAISE(ABORT, '${RESUME_FAULT}'); END;`);
        const resumeFailed = await dash.request('POST', '/api/controls/resume', { cookie });
        expect(resumeFailed).toMatchObject({ status: 500, body: { error: `Resume failed: ${RESUME_FAULT}` } });

        const banner = dashboardSource('components/PauseBanner.tsx');
        const resets = callsOf(banner.file, 'setResuming').filter((c) => c.arguments.length === 1 && c.arguments[0].kind === ts.SyntaxKind.FalseKeyword);
        const resetOutsideCatch = resets.some((c) => !ancestorsOf(c).some((a) => ts.isCatchClause(a)));
        // A failed Resume's catch: every call in it other than console.* and setResuming(...).
        const catches = nodesUnder(banner.file).filter((n): n is ts.CatchClause => ts.isCatchClause(n));
        const shownInCatch = catches.some((c) =>
            nodesUnder(c.block).some((n) => {
                if (!ts.isCallExpression(n)) return false;
                const e = n.expression;
                if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'console') return false;
                if (ts.isIdentifier(e) && e.text === 'setResuming') return false;
                return true;
            }),
        );

        knownBug(ctx, 'AUD-DASH-021', {
            claim: 'resume-stays-disabled',
            correct: { buttonEnabledAfterRepause: true, failureShown: true },
            observed: { buttonEnabledAfterRepause: false, failureShown: false },
            actual: { buttonEnabledAfterRepause: resetOutsideCatch, failureShown: shownInCatch },
            expectedPlain: 'After a successful Resume the next pause shows an enabled Resume button, and a failed Resume shows a message on the banner',
            actualPlain: 'The button stays disabled ("Resuming...") after its first success until a reload, and a failed Resume shows only in the console',
        });
    });
});
