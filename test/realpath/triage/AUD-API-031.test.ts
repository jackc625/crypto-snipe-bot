// test/realpath/triage/AUD-API-031.test.ts
// Phase 24 plan 24-28 Task 2 (OD-65, D-48): AUD-API-031 (24-REVIEW.md IN-42), a second Emergency press re-writes the
// pause time.
//
// The site (src/api/routes/controls.ts POST /emergency-sell, pauseForEmergency): every press sets the global pause
// with the press's time, a press while the bot is already paused by Emergency Sell All included, so paused_at and the
// banner's "Paused by Emergency Sell All at <time>" move to the latest press and the time the buying actually stopped
// is lost.
//
// Proof on the real path: the real dashboard server with the real login and the real route over node:http, on the
// simulated ETH chain with no open position. The operator presses Emergency Sell All, two minutes of fake time pass,
// and the operator presses again. Measured: the pause row's paused_at and paused_by after each press.
//   Correct: the second press keeps the first press's paused_at (still paused by emergency-sell).
//   Observed: the second press writes its own time into paused_at.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { openEmergencyDash } from './fixtures/AUD-API-004-emergency';
import { driveFor, pressed } from './fixtures/AUD-API-019-job';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard';

interface PauseRow {
    paused: number;
    paused_at: number | null;
    paused_by: string | null;
}

function pauseRow(sc: Scenario): PauseRow {
    return sc.graph.db.prepare('SELECT paused, paused_at, paused_by FROM pause_state WHERE id = 1').get() as PauseRow;
}

describe('AUD-API-031: a second Emergency press re-writes the pause time', () => {
    it('second-press-rewrites-pause-time: a press while already paused by Emergency Sell All moves paused_at to the latest press', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        const d = await openEmergencyDash(sc);

        expect((await pressed(sc, d)).status).toBe(200);
        const first = pauseRow(sc);
        expect(first).toMatchObject({ paused: 1, paused_by: 'emergency-sell' });
        await driveFor(sc, 120_000, 'two minutes after the first press');
        expect((await pressed(sc, d)).status).toBe(200);
        const second = pauseRow(sc);

        knownBug(ctx, 'AUD-API-031', {
            claim: 'second-press-rewrites-pause-time',
            correct: { paused: 1, pausedBy: 'emergency-sell', pausedAtMovedBySeconds: 0 },
            observed: { paused: 1, pausedBy: 'emergency-sell', pausedAtMovedBySeconds: 120 },
            actual: { paused: second.paused, pausedBy: second.paused_by, pausedAtMovedBySeconds: (second.paused_at ?? 0) - (first.paused_at ?? 0) },
            expectedPlain: 'the second press keeps the time the first press paused buying',
            actualPlain: 'the second press writes its own time into the pause row, so the banner shows the latest press',
        });
    });
});
