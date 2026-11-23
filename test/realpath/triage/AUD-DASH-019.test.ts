// test/realpath/triage/AUD-DASH-019.test.ts
// Phase 24 plan 24-28 Task 6 (OD-65, D-48): AUD-DASH-019 (24-REVIEW.md WR-41), the Emergency Sell All job panel can
// loop on "retrying" forever, cannot be closed, keeps polling after the page is left, and is lost on reload.
//
// The sites: dashboard/src/lib/emergencyJob.ts nextPoll keeps polling on any 404. A job lives in the bot's memory
// only, so after a bot restart (or the pruning past the newest finished jobs) its id answers 404 for good and the
// panel reads "(HTTP 404); retrying" forever. dashboard/src/components/EmergencyJobPanel.tsx renders Close only when
// polling stopped, so that panel cannot be closed. dashboard/src/pages/ChainControls.tsx's unmount cleanup clears only
// the timer present at unmount: a poll in flight still finds its id in pollingJobId and schedules the next one, so
// polling outlives the page. The panel is page state: a reload mid-job loses it, and the only way back is pressing
// Emergency Sell All again (a new pause, and a new sell-all if the job has finished meanwhile).
//
// Proof on the real path: the real dashboard server and login on the simulated ETH chain.
//   - job-404-polls-forever: a real press (a real job id), then a real restart of the bot on its database file
//     (restartGraph) and the restarted bot's dashboard: the job's id answers 404. That answer is handed to the dialog's
//     own nextPoll five times in a row; the panel and the page are read from their source (the one allowed source
//     check: the dashboard has no renderer, test/unit/dashboard/pauseBanner.test.ts:5-13).
//     Correct: polling stops after the fifth 404 with "The job is no longer known to the bot (restarted?). Check
//     positions.", Close is rendered while the job runs, and the unmount cleanup clears the polled id.
//     Observed before the fix: still polling, "retrying", Close only once finished, the id kept.
//   - job-lost-on-reload: a real job kept running (a real snipe held, its wallet marked stuck with no takeover:
//     fixtures/AUD-API-019-job.ts, as AUD-API-019 runs it), then GET /api/controls/jobs/current.
//     Correct: it answers the running job, and Chain Controls reads it when the page mounts.
//     Observed before the fix: no such route (the path is read as job id "current": 404), and the page reads nothing.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, type Scenario } from '../harness/world';
import { nextPoll, type JobView } from '../../../dashboard/src/lib/emergencyJob';
import { heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { openEmergencyDash } from './fixtures/AUD-API-004-emergency';
import { markBlocked, pressed } from './fixtures/AUD-API-019-job';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard';
import { callsOf, dashboardSource, nodesUnder, stringTextsUnder } from './fixtures/AUD-DASH-012-dashboard-source';

const GONE_MESSAGE = 'The job is no longer known to the bot (restarted?). Check positions.';

/** The cleanup functions the useEffect calls of a source return (the arrow or function an effect callback returns). */
function effectCleanups(root: ts.Node): ts.Node[] {
    const out: ts.Node[] = [];
    for (const call of callsOf(root, 'useEffect')) {
        const cb = call.arguments[0];
        if (cb === undefined || !(ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) continue;
        if (ts.isArrowFunction(cb) && !ts.isBlock(cb.body)) {
            if (ts.isArrowFunction(cb.body) || ts.isFunctionExpression(cb.body)) out.push(cb.body);
            continue;
        }
        for (const n of nodesUnder(cb.body)) {
            if (ts.isReturnStatement(n) && n.expression && (ts.isArrowFunction(n.expression) || ts.isFunctionExpression(n.expression))) out.push(n.expression);
        }
    }
    return out;
}

describe('AUD-DASH-019: the job panel loops on a gone job, cannot be closed, outlives the page and is lost on reload', () => {
    it('job-404-polls-forever: a job id the restarted bot no longer knows keeps the panel polling and retrying, with no Close and no stop at unmount', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV }, db: { file: createTempDbFile() } })) as Scenario<'v2'>;
        const first = await openDashboard(sc);
        const press = await first.dash.request('POST', '/api/controls/emergency-sell', { cookie: first.cookie });
        const jobId = (press.body as { jobId?: unknown }).jobId;
        expect(typeof jobId).toBe('string');
        expect((await first.dash.request('GET', `/api/controls/jobs/${String(jobId)}`, { cookie: first.cookie })).status).toBe(200);

        await restartGraph(sc);
        const second = await openDashboard(sc);
        const gone = await second.dash.request('GET', `/api/controls/jobs/${String(jobId)}`, { cookie: second.cookie });
        expect(gone.status, 'the restarted bot no longer knows the job').toBe(404);

        let view: JobView = { jobId: String(jobId), keepPolling: true, rows: [], summary: null, error: null } as JobView;
        for (let i = 0; i < 5; i++) view = nextPoll(view, { status: gone.status, body: gone.body });

        const panel = dashboardSource('components/EmergencyJobPanel.tsx');
        // The Close button: is it under a `... && (...)` whose left side reads keepPolling?
        const closeTexts = nodesUnder(panel.file).filter((n): n is ts.JsxText => ts.isJsxText(n) && n.text.trim() === 'Close');
        expect(closeTexts.length, 'the panel has a Close button').toBeGreaterThan(0);
        const closeGatedOnPolling = closeTexts.every((t) =>
            nodesUnder(panel.file).some((n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && /keepPolling/.test(n.left.getText()) && n.right.pos <= t.pos && t.end <= n.right.end),
        );
        const page = dashboardSource('pages/ChainControls.tsx');
        const cleanupClearsId = effectCleanups(page.file).some((c) =>
            nodesUnder(c).some((n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && n.left.getText() === 'pollingJobId.current' && n.right.kind === ts.SyntaxKind.NullKeyword),
        );

        knownBug(ctx, 'AUD-DASH-019', {
            claim: 'job-404-polls-forever',
            correct: { keepPollingAfterFive404s: false, message: GONE_MESSAGE, closeWhileRunning: true, unmountStopsPolling: true },
            observed: { keepPollingAfterFive404s: true, message: 'Could not read the job (HTTP 404); retrying', closeWhileRunning: false, unmountStopsPolling: false },
            actual: { keepPollingAfterFive404s: view.keepPolling, message: view.error, closeWhileRunning: !closeGatedOnPolling, unmountStopsPolling: cleanupClearsId },
            expectedPlain: 'A job the bot no longer knows stops the panel after five tries with "no longer known to the bot", the panel can always be closed, and leaving the page stops its polling',
            actualPlain: 'The panel retries a gone job forever, offers no Close while it does, and keeps polling after the page is left',
        });
    });

    it('job-lost-on-reload: a running job cannot be read back without its id, so a reloaded page loses the panel', { timeout: 240_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        await heldPosition(sc);
        await markBlocked(sc);
        const d = await openEmergencyDash(sc);
        const press = await pressed(sc, d);
        const jobId = (press.body as { jobId?: unknown }).jobId;
        expect(typeof jobId).toBe('string');
        const running = await d.get(`/api/controls/jobs/${String(jobId)}`);
        expect(running).toMatchObject({ status: 200, body: { status: 'running' } });

        const current = await d.get('/api/controls/jobs/current');
        const currentJob = (current.body as { job?: { jobId?: unknown; status?: unknown } | null } | null)?.job ?? null;
        const page = dashboardSource('pages/ChainControls.tsx');
        const readOnMount = callsOf(page.file, 'useEffect').some((c) => stringTextsUnder(c).some((t) => t.includes('/api/controls/jobs/current')));

        knownBug(ctx, 'AUD-DASH-019', {
            claim: 'job-lost-on-reload',
            correct: { status: 200, currentJobId: jobId, currentStatus: 'running', readOnMount: true },
            observed: { status: 404, currentJobId: null, currentStatus: null, readOnMount: false },
            actual: { status: current.status, currentJobId: currentJob?.jobId ?? null, currentStatus: currentJob?.status ?? null, readOnMount },
            expectedPlain: 'GET /api/controls/jobs/current answers the running job and Chain Controls reads it on load, so a reload re-attaches the panel',
            actualPlain: 'There is no way to read the running job without its id, so a reload loses the panel until Emergency Sell All is pressed again',
        });
    });
});
