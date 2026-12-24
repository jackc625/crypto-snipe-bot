// test/realpath/triage/AUD-API-019.test.ts
// Phase 24 plan 24-28 Task 1 (tracer; OD-65, D-48): AUD-API-019 (24-REVIEW.md WR-36), one throwing position aborts
// the rest of Emergency Sell All and leaves a zombie "running" job that answers every later press.
//
// The site (src/api/emergencyJob.ts runJob): the job awaits runPosition in a plain loop with no per-position catch.
// runPosition can throw before it starts a sell (dashboardSellBudgetMs -> readEnvNumber / buildReconcileConfig,
// which fail closed on a malformed key or a missing tip schedule). The throw rejects the whole job: the job's catch
// rewrites only `queued` rows, so the positions after the thrower are never attempted, and a row still `blocked`
// from an earlier pass stays blocked with its retry loop gone. The job then reads "running" forever and every later
// press answers it (reused) without selling anything.
//
// Proof on the real path: a real snipe bought and armed on the simulated chain (A) and a second open position (B, a
// copy of A's buy row), the real dashboard server with the real login and the real route. The wallet carries a
// takeoverBlocked stuck mark on eth (the graph's own nonce authority), so the first press leaves both rows blocked.
// Then MEV_CONFIRM_WINDOW_MS is malformed (the sell budget's confirm-window read throws) and the mark is cleared, so
// the job's retry of A throws; the key is restored right after. Measured: A's and B's rows, the job's status, and
// whether a later press starts a new job.
//   Correct: each position is contained: A and B both read failed-held with a "position error" reason (B was
//            attempted), the job finishes, and a later press starts a new job.
//   Observed before the 24-28 fix: A and B stay blocked (B never attempted), the job reads running, and the later
//            press is answered by the same dead job.
// Since the fix, the job runs each position through runPositionSafe (a throw leaves that position failed-held with
// a "position error" reason and the job goes on), and the job's own catch finalizes every queued, blocked and
// waiting-for-wallet row: the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { openEmergencyDash, positionOf } from './fixtures/AUD-API-004-emergency.ts';
import { clearBlocked, driveFor, jobOf, markBlocked, pressed, secondPendingRow } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { must } from '../../helpers/must.ts';

const BROKEN_KEY = 'MEV_CONFIRM_WINDOW_MS';

/** The part of a job reason before its first colon ("position error", "job error", a whole blocked reason). */
function reasonKind(reason: string | null | undefined): string | null {
    return reason === null || reason === undefined ? null : must(reason.split(':')[0], "reason.split(':')[0]");
}

describe('AUD-API-019: one throwing position aborts Emergency Sell All and leaves a zombie running job', () => {
    it(
        'throwing-position-aborts-job: a position whose sell setup throws stops every later position and leaves the job running for every later press',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const a = await heldPosition(sc);
            const b = secondPendingRow(sc, a.tradeId);
            await markBlocked(sc);
            const d = await openEmergencyDash(sc);

            const first = await pressed(sc, d);
            await driveFor(sc, 3_000, 'three seconds after the first press');
            const blocked = await jobOf(d, first);
            expect([positionOf(blocked, a.tradeId)?.state, positionOf(blocked, b)?.state]).toEqual(['blocked', 'blocked']);

            const saved = process.env[BROKEN_KEY];
            process.env[BROKEN_KEY] = 'not-a-number';
            try {
                await clearBlocked(sc);
                await driveFor(sc, 2_500, 'the job retrying its blocked rows with the key malformed');
            } finally {
                if (saved === undefined) Reflect.deleteProperty(process.env, BROKEN_KEY);
                else process.env[BROKEN_KEY] = saved;
            }
            await driveFor(sc, 3_000, 'three seconds after the key is restored');
            const after = await jobOf(d, first);
            const second = await pressed(sc, d);
            const secondBody = second.body as { jobId?: string; reused?: boolean };

            // closes-finding: AUD-API-019
            fixedBug(ctx, 'AUD-API-019', {
                claim: 'throwing-position-aborts-job',
                correct: {
                    a: 'failed-held',
                    aReason: 'position error',
                    b: 'failed-held',
                    bReason: 'position error',
                    status: 'finished',
                    laterPressReused: false,
                },
                actual: {
                    a: positionOf(after, a.tradeId)?.state ?? null,
                    aReason: reasonKind(positionOf(after, a.tradeId)?.reason),
                    b: positionOf(after, b)?.state ?? null,
                    bReason: reasonKind(positionOf(after, b)?.reason),
                    status: after.status,
                    laterPressReused: secondBody.reused ?? null,
                },
            });
        },
    );
});
