// test/realpath/triage/AUD-API-020.test.ts
// Phase 24 plan 24-28 Task 1 (OD-65, D-48): AUD-API-020 (24-REVIEW.md WR-37), while a stuck mark keeps the Emergency
// Sell All job running, a later press reuses it and never selects the positions opened since.
//
// The site (src/api/emergencyJob.ts startEmergencyJob): a press while a job is running returns that job without
// calling select(). A takeoverBlocked stuck mark keeps a blocked row (and so the job) running for as long as the
// stuck nonce stays unsettled, so every position opened after the first press (a buy past its in-lock pause
// re-check, or anything bought after Resume) is left out of every press while that job lives, and nothing says so.
//
// Proof on the real path: a real snipe bought and armed on the simulated chain (A), the real dashboard server with
// the real login and the real route. The wallet carries a takeoverBlocked stuck mark on eth (the graph's own nonce
// authority), so the first press leaves A blocked and the job running. A second open position (B, a copy of A's buy
// row) appears, and the operator presses again. Measured: the second press's answer and the job's rows.
//   Correct: the press answers the running job (reused), adds B to it (addedCount 1), and B is attempted: it reads
//            blocked on the same mark, like A.
//   Observed before the 24-28 fix: the press answers the running job with no addedCount, and the job holds A only.
// Since the fix, a press while a job runs also selects and adds every position the job does not hold as queued (the
// job's loop reads its queue again after every position) and answers addedCount: the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { openEmergencyDash, positionOf } from './fixtures/AUD-API-004-emergency.ts';
import { driveFor, jobOf, markBlocked, pressed, secondPendingRow } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';

describe('AUD-API-020: a press while a blocked job runs never selects positions opened since', () => {
    it(
        'reused-press-skips-new-positions: a second press during a blocked job leaves a position opened since out of every job',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
            const a = await heldPosition(sc);
            await markBlocked(sc);
            const d = await openEmergencyDash(sc);

            const first = await pressed(sc, d);
            await driveFor(sc, 3_000, 'three seconds after the first press');
            const running = await jobOf(d, first);
            expect(running.status).toBe('running');
            expect(positionOf(running, a.tradeId)?.state).toBe('blocked');

            const b = secondPendingRow(sc, a.tradeId);
            const second = await pressed(sc, d);
            await driveFor(sc, 3_000, 'three seconds after the second press');
            const job = await jobOf(d, second);
            const body = second.body as { jobId?: string; reused?: boolean; addedCount?: number };

            // closes-finding: AUD-API-020
            fixedBug(ctx, 'AUD-API-020', {
                claim: 'reused-press-skips-new-positions',
                correct: { sameJob: true, reused: true, addedCount: 1, tradeIds: [a.tradeId, b], bState: 'blocked' },
                actual: {
                    sameJob: body.jobId === running.jobId,
                    reused: body.reused ?? null,
                    addedCount: body.addedCount ?? null,
                    tradeIds: job.positions.map((p) => p.tradeId),
                    bState: positionOf(job, b)?.state ?? null,
                },
            });
        },
    );
});
