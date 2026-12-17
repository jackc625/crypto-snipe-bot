// test/realpath/characterization/controlRoutes.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for controlRoutes
// (src/api/routes/controls.ts 89-319), the dashboard's Force Sell, Emergency Sell All, job status, pause and resume
// routes, written before the break-up. Each test runs the real dashboard server (src/api/server.ts startApiServer,
// the real login and auth middleware) on loopback over node:http and asserts today's HTTP answers, database rows,
// logs, alerts and node submissions at branch points the rest of the real-path suite never reached
// (27-MONEY-PATH.md, the controlRoutes table). The ids are `<line>:<column>` of src/api/routes/controls.ts at the
// 27-23 measurement.
//
// Branch lines pinned here (27-23 gap ids): 101:8, 111:12, 118:12, 167:71, 204:84, 245:84, 246:80, 247:78, 260:66
// (also reached by a POST /pause with no JSON body, finding F27-API-001, a knownBug: it answers 500 and does not pause).
// So the pin set stays one file, also the arms the rest of the suite reached: 101/111/118/125 false and 125 true
// (an unresolved DEX), 153 both arms (a force sell that lands, one refused by a held sell lock), 157:45's left
// operand, 191 both arms (a press that starts a job, one the running job answers), 199 both arms (the emergency
// pause written, and refused), 220 both arms (a job id known and unknown), 245-247 true arms, 280:67 (a refused
// resume), and GET /pause answered and failed (307). Not reachable here (left for the operator, see 27-24 slice 6
// notes): 157:45's right operand ('not sold (see the log)'): executeFullSell names a reason on every false return
// (src/exit/fullSell.ts 189, 200, 212, 226, 231), so report.reason is never null when the route reads it. The
// approved not-reachable ids 167:85, 204:98, 260:80 and 280:81 (a thrown non-Error) stay as approved.
//
// Faults are the database's own: a trigger on the graph's own database raises a real SQLite write error
// (AUD-DASH-021's method), and a read fails because its table is renamed away for the one request (AUD-DASH-014's
// method: SQLite triggers cannot fault a read); one node read fails (FakeNode.failNext). Two rows are copies of the
// real buy row with one column changed (AUD-API-019's secondPendingRow), standing for a position whose chain is no
// longer running and one whose stored DEX is gone. Only the harness mocks are in use (harness/setup.ts); nothing
// here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, openDashboard, postDriven } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { jobIdOf, openEmergencyDash, readJob } from '../triage/fixtures/AUD-API-004-emergency.ts';
import { pressed, secondPendingRow } from '../triage/fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from '../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, opEntries } from '../triage/fixtures/AUD-EXIT-002-position.ts';

interface PauseRow {
    paused: number;
    paused_by: string | null;
    reason: string | null;
}

function pauseRow(sc: Scenario): PauseRow {
    return sc.graph.db.prepare('SELECT paused, paused_by, reason FROM pause_state WHERE id = 1').get() as PauseRow;
}

/** The log messages of the api:controls module at or after recordedLogs index `from`. */
function controlMessages(from: number): string[] {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.bindings.module === 'api:controls')
        .map((l) => String(l.msg));
}

const PAUSE_FAULT = 'characterization: pause write refused';
const EXIT_STATE_FAULT = 'characterization: exit_state write refused';

describe('controlRoutes characterization (27-24, AC-16)', () => {
    it(
        'pins 101:8, 111:12, 245:84, 246:80, 247:78, 260:66, 204:84 — the routes with no open position: a bad and an unknown trade id, pause bodies, refused writes, a failed read and a failed emergency start',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            const post = (path: string, json?: unknown) => dash.request('POST', `/api/controls${path}`, { cookie, json });
            const get = (path: string) => dash.request('GET', `/api/controls${path}`, { cookie });

            // 101:8 true: a trade id that is not a number.
            expect(await post('/force-sell/not-a-number')).toMatchObject({ status: 400, body: { error: 'Invalid trade ID' } });
            // 111:12 true: no pending buy with this id.
            expect(await post('/force-sell/424242')).toMatchObject({ status: 404, body: { error: 'Trade not found or already closed' } });

            // 245:84 and 247:78 (the `:` arms): pausedBy and reason that are not strings fall back to the defaults.
            expect(await post('/pause', { pausedBy: 7, reason: 5 })).toMatchObject({
                status: 200,
                body: { ok: true, paused: true, pausedBy: 'manual', reason: 'manual operator pause' },
            });
            expect(pauseRow(sc)).toEqual({ paused: 1, paused_by: 'manual', reason: 'manual operator pause' });
            // 246:80 (the `:` arm): a pausedBy string off the allowlist is clamped to 'manual'; the reason is kept.
            expect(await post('/pause', { pausedBy: 'someone-else', reason: 'checking the clamp' })).toMatchObject({
                status: 200,
                body: { pausedBy: 'manual', reason: 'checking the clamp' },
            });
            // The `?` arms: an allowed pausedBy and a string reason are kept.
            expect(await post('/pause', { pausedBy: 'cli', reason: 'from the cli' })).toMatchObject({
                status: 200,
                body: { pausedBy: 'cli', reason: 'from the cli' },
            });
            expect(pauseRow(sc)).toEqual({ paused: 1, paused_by: 'cli', reason: 'from the cli' });
            expect(await get('/pause')).toMatchObject({ status: 200, body: { paused: true, pausedBy: 'cli', reason: 'from the cli' } });
            expect(await post('/resume')).toMatchObject({ status: 200, body: { ok: true, paused: false } });
            expect(pauseRow(sc)).toEqual({ paused: 0, paused_by: null, reason: null });

            // 260:66 (the `?` arm, a thrown Error): a POST /pause with no JSON body. Express 5 leaves req.body
            // undefined when no parser matched, so reading body.pausedBy throws a TypeError and nothing is paused
            // (finding F27-API-001, not capital: the dashboard and npm run pause always send a JSON body, and the
            // failure is answered as a 500, so only a hand-made request meets it).
            const noBody = await post('/pause');
            expect((noBody.body as { error: string }).error).toBe("Pause failed: Cannot read properties of undefined (reading 'pausedBy')");
            knownBug(ctx, 'F27-API-001', {
                claim: 'bodyless-pause-request-fails',
                correct: { status: 200, paused: 1, pausedBy: 'manual' },
                observed: { status: 500, paused: 0, pausedBy: null },
                actual: { status: noBody.status, paused: pauseRow(sc).paused, pausedBy: pauseRow(sc).paused_by },
                expectedPlain:
                    "A POST /api/controls/pause with no JSON body pauses buying with the route's defaults (pausedBy 'manual', reason 'manual operator pause'), as it does for missing or non-string fields",
                actualPlain:
                    "The route reads body.pausedBy from an undefined body, answers 500 'Pause failed: Cannot read properties of undefined' and buying stays unpaused",
            });

            // 260:66 again with a database that refuses the pause write, and 280:67 a refused resume.
            sc.graph.db.exec(`CREATE TRIGGER csb_char_pause_fault BEFORE UPDATE ON pause_state BEGIN SELECT RAISE(ABORT, '${PAUSE_FAULT}'); END;`);
            const fromLog = recordedLogs().length;
            expect(await post('/pause', { pausedBy: 'dashboard', reason: 'refused' })).toMatchObject({
                status: 500,
                body: { error: `Pause failed: ${PAUSE_FAULT}` },
            });
            expect(await post('/resume')).toMatchObject({ status: 500, body: { error: `Resume failed: ${PAUSE_FAULT}` } });
            // 199 (the `:` arm): Emergency Sell All whose pause write is refused still starts its job, and says so.
            const refusedPause = await post('/emergency-sell');
            expect(refusedPause).toMatchObject({
                status: 200,
                body: { reused: false, addedCount: 0, positionCount: 0, paused: false, pauseError: PAUSE_FAULT },
            });
            expect(opEntries('operator.emergency.pause-failed', fromLog)).toHaveLength(1);
            expect(controlMessages(fromLog)).toEqual(
                expect.arrayContaining([
                    'Pause failed',
                    'Resume failed',
                    'Emergency Sell All could not set the pause; selling anyway',
                    'Emergency sell job started',
                ]),
            );
            sc.graph.db.exec('DROP TRIGGER csb_char_pause_fault');
            expect(pauseRow(sc).paused).toBe(0);

            // 220: the job just started is readable (it had no position, so it is finished); an unknown id is 404.
            const firstJob = jobIdOf(refusedPause);
            expect(firstJob).not.toBeNull();
            expect(await get(`/jobs/${firstJob}`)).toMatchObject({ status: 200, body: { jobId: firstJob, status: 'finished', positions: [] } });
            expect(await get('/jobs/no-such-job')).toMatchObject({ status: 404, body: { error: 'No such job' } });
            expect(await get('/jobs/current')).toMatchObject({ status: 200, body: { job: null } });

            // GET /pause when its read fails: 503 and paused true (the table renamed away for the one request).
            sc.graph.db.exec('ALTER TABLE pause_state RENAME TO pause_state_away');
            try {
                expect(await get('/pause')).toMatchObject({
                    status: 503,
                    body: { paused: true, pausedAt: null, pausedBy: 'unknown', reason: 'pause-state DB read failed; see server logs' },
                });
            } finally {
                sc.graph.db.exec('ALTER TABLE pause_state_away RENAME TO pause_state');
            }

            // 204:84 (the `?` arm): the positions read of Emergency Sell All fails (the trades table renamed away for
            // the one press). The pause is set first (199 `?` arm on the answer), then the start fails with 500.
            const fromStart = recordedLogs().length;
            sc.graph.db.exec('ALTER TABLE trades RENAME TO trades_away');
            let failedStart;
            try {
                failedStart = await post('/emergency-sell');
            } finally {
                sc.graph.db.exec('ALTER TABLE trades_away RENAME TO trades');
            }
            expect(failedStart).toMatchObject({ status: 500, body: { error: 'Emergency sell failed to start: no such table: trades', paused: true } });
            expect(pauseRow(sc)).toEqual({ paused: 1, paused_by: 'emergency-sell', reason: 'Emergency Sell All pressed on the dashboard' });
            expect(opEntries('operator.emergency.job-started', fromStart)).toEqual([]);
            expect(controlMessages(fromStart)).toContain('Emergency sell failed to start');
            expect(sc.node.submitted).toEqual([]);
        },
    );

    it(
        'pins 118:12 and 167:71 — force sell of a held position: a chain not running, an unresolved DEX, a held sell lock, a sell that throws, then a sell that lands',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const { dash, cookie } = await openDashboard(sc);

            // 118:12 true: a pending buy of a chain this bot does not run (a copy of the real row on 'bsc').
            const otherChain = secondPendingRow(sc, pos.tradeId);
            sc.graph.db.prepare("UPDATE trades SET chain = 'bsc' WHERE id = ?").run(otherChain);
            expect(await postDriven(sc, dash, `/api/controls/force-sell/${otherChain}`, cookie, 'land')).toEqual({
                status: 500,
                body: { error: 'Chain not available' },
            });
            sc.graph.db.prepare('DELETE FROM trades WHERE id = ?').run(otherChain);

            // 125 true: a pending buy whose stored DEX is gone: refused with 409 and one alert, never sold.
            const noDex = secondPendingRow(sc, pos.tradeId);
            sc.graph.db.prepare('UPDATE trades SET dex_name = NULL WHERE id = ?').run(noDex);
            const fromAlert = recordedAlerts().length;
            const unresolved = await postDriven(sc, dash, `/api/controls/force-sell/${noDex}`, cookie, 'land');
            expect(unresolved.status).toBe(409);
            expect(String((unresolved.body as { error: string }).error)).toContain('stored DEX is missing or not configured');
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => String(a.message).includes('[EXIT DEX UNRESOLVED]')),
            ).toHaveLength(1);
            sc.graph.db.prepare('DELETE FROM trades WHERE id = ?').run(noDex);
            expect(node.submitted.filter((s) => s.tx.from?.toLowerCase() === sc.wallet.address.toLowerCase()).length).toBeGreaterThan(0);
            const fromSubmit = node.submitted.length;

            // 153 false, 157:45 left operand: another exit holds the token's sell lock; the reason is named.
            expect(sc.graph.exitManager.tryAcquireSellLock('eth', sc.token, { holder: 'stop-loss' }) !== null).toBe(true);
            try {
                const why = 'sell lock held by the stop-loss exit';
                expect(await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land')).toEqual({
                    status: 409,
                    body: { error: `Force sell did not sell the position: ${why}`, reason: why, closed: false },
                });
            } finally {
                sc.graph.exitManager.releaseSellLock('eth', sc.token);
            }
            expect(node.submitted.slice(fromSubmit)).toEqual([]);

            // 167:71 (the `?` arm): executeFullSell throws. Its first balance read fails (one node error), so the sell
            // takes its catch path, re-reads the balance (held) and records a failed exit, and that exit_state write is
            // refused by the database: the error leaves executeFullSell and the route answers 500 with its message.
            const balanceFault = node.failNext('eth_call', { to: sc.token, selector: 'balanceOf(address)' });
            sc.graph.db.exec(`CREATE TRIGGER csb_char_exit_state_fault BEFORE UPDATE ON exit_state BEGIN SELECT RAISE(ABORT, '${EXIT_STATE_FAULT}'); END;`);
            const fromThrow = recordedLogs().length;
            let thrown;
            try {
                thrown = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land');
            } finally {
                sc.graph.db.exec('DROP TRIGGER csb_char_exit_state_fault');
            }
            expect(balanceFault.fired).toBe(1);
            expect(thrown).toEqual({ status: 500, body: { error: `Force sell failed: ${EXIT_STATE_FAULT}` } });
            expect(opEntries('exit.full.failed', fromThrow)).toHaveLength(1);
            expect(controlMessages(fromThrow)).toContain('Force sell failed');
            expect(node.submitted.slice(fromSubmit)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');

            // 153 true: the operator's force sell lands and closes the position.
            const fromSell = recordedLogs().length;
            expect(await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land')).toEqual({
                status: 200,
                body: { ok: true, tradeId: pos.tradeId, token: sc.token.toLowerCase(), chain: 'eth' },
            });
            expect(opEntries('exit.full.submitted', fromSell).map((o) => o.reason)).toContain('operator-sell');
            expect(controlMessages(fromSell)).toContain('Force sell completed');
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 191 (both arms) — Emergency Sell All with a held position: a second press while its job runs is answered by the same job',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const pos = await heldPosition(sc);
            const d = await openEmergencyDash(sc);
            const fromLog = recordedLogs().length;

            const first = await pressed(sc, d);
            expect(first).toMatchObject({ status: 200, body: { reused: false, addedCount: 0, positionCount: 1, paused: true } });
            const jobId = jobIdOf(first);
            // The job is still selling the position when the second press arrives.
            const second = await pressed(sc, d);
            expect(second).toMatchObject({ status: 200, body: { jobId, reused: true, addedCount: 0, positionCount: 1, paused: true } });
            expect(controlMessages(fromLog)).toEqual([
                'Emergency Sell All: buying paused before any position is selected',
                'Emergency sell job started',
                'Emergency Sell All: buying is already paused by Emergency Sell All; the pause is kept as it is',
                'Emergency sell: the running job answers this press',
            ]);

            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the emergency sell closing the position' });
            const job = await readJob(d, jobId);
            expect(job.status).toBe(200);
            expect(job.job?.positions.map((p) => [p.tradeId, p.state])).toEqual([[pos.tradeId, 'sold']]);
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toContain('operator-emergency');
        },
    );
});
