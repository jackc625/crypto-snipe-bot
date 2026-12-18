// test/realpath/triage/AUD-API-041.test.ts
// Phase 27 plan 27-33 (operator ruling D-43): AUD-API-041, registered from the 27-24 D-13 finding F27-API-001 (its
// Phase 27 alias). A POST /api/controls/pause with no JSON body answers 500 and does not pause buying.
//
// The site: src/api/routes/controls.steps.ts handlePause reads body.pausedBy from req.body, which Express 5 leaves
// undefined when no body parser matched (express.json() parses only a JSON content-type), so the read throws a
// TypeError and the route's catch answers 500 'Pause failed: ...' before the pause is written.
//
// Proof on the real path, moved here from test/realpath/characterization/controlRoutes.test.ts (27-24, commit
// 690572a2; D-43), with the same harness, the same assertion and the same recorded values: the real dashboard server
// (src/api/server.ts startApiServer, the real login and auth middleware) on loopback over node:http. The pin's case
// paused with a body and resumed first, so the bodyless pause meets an unpaused row; this test does the same. The pin
// case (260:66) keeps a plain assertion of today's value, so the branch stays pinned there.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';

interface PauseRow {
    paused: number;
    paused_by: string | null;
    reason: string | null;
}

function pauseRow(sc: Scenario): PauseRow {
    return sc.graph.db.prepare('SELECT paused, paused_by, reason FROM pause_state WHERE id = 1').get() as PauseRow;
}

describe('AUD-API-041: a POST /api/controls/pause with no JSON body', () => {
    it('answers 500 and does not pause buying (alias F27-API-001)', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { dash, cookie } = await openDashboard(sc);
        const post = (path: string, json?: unknown) => dash.request('POST', `/api/controls${path}`, { cookie, json });

        // A pause with a JSON body works, and a resume clears it (the state the pin's bodyless pause met).
        expect(await post('/pause', { pausedBy: 'cli', reason: 'from the cli' })).toMatchObject({
            status: 200,
            body: { pausedBy: 'cli', reason: 'from the cli' },
        });
        expect(pauseRow(sc)).toEqual({ paused: 1, paused_by: 'cli', reason: 'from the cli' });
        expect(await post('/resume')).toMatchObject({ status: 200, body: { ok: true, paused: false } });
        expect(pauseRow(sc)).toEqual({ paused: 0, paused_by: null, reason: null });

        const noBody = await post('/pause');
        expect((noBody.body as { error: string }).error).toBe("Pause failed: Cannot read properties of undefined (reading 'pausedBy')");
        knownBug(ctx, 'AUD-API-041', {
            claim: 'bodyless-pause-request-fails',
            correct: { status: 200, paused: 1, pausedBy: 'manual' },
            observed: { status: 500, paused: 0, pausedBy: null },
            actual: { status: noBody.status, paused: pauseRow(sc).paused, pausedBy: pauseRow(sc).paused_by },
            expectedPlain:
                "A POST /api/controls/pause with no JSON body pauses buying with the route's defaults (pausedBy 'manual', reason 'manual operator pause'), as it does for missing or non-string fields",
            actualPlain:
                "The route reads body.pausedBy from an undefined body, answers 500 'Pause failed: Cannot read properties of undefined' and buying stays unpaused",
        });
    });
});
