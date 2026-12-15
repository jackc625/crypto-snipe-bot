// test/realpath/triage/AUD-API-021.test.ts
// Phase 24 plan 24-28 Task 1 (OD-65, D-48): AUD-API-021 (24-REVIEW.md WR-38), the Emergency Sell All job's
// blockingMark ignored the mark's chain, so a stuck transaction on one chain blocked emergency sells on every chain.
//
// The site (src/api/emergencyJob.ts blockingMark): every chain's wallet comes from the one PRIVATE_KEY, so the
// address is the same on ETH and BSC. At the audited sha the job matched a stuck mark on the wallet address alone,
// so a takeoverBlocked mark from a stuck BSC (or ETH) nonce marked every position of the other chain `blocked
// (wallet stuck)` and none was attempted until that nonce settled, although the two chains' nonces are independent.
// Plan 24-26 (AUD-TX-037, D-257, 248eab01) keyed the nonce lock and its stuck marks `<chain>:<wallet>` and changed
// blockingMark to match on chain and wallet (its call sites pass the position's chain); this test pins that on the
// real path for the review's case and closes the finding.
//
// Proof on the real path: a real snipe bought and armed on the simulated ETH chain, the real dashboard server with
// the real login and the real route. The same wallet carries a takeoverBlocked stuck mark on bsc (the graph's own
// nonce authority). Measured: the ETH position's row after the press, and whether it sells.
//   Correct: the ETH position is not blocked by the BSC mark: it is attempted and sold, and the job finishes.
//   Before 248eab01: the ETH row read blocked "wallet-stuck on nonce 7 (held by antirug.sell)" and nothing was sold.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow } from './fixtures/AUD-EXIT-002-position.ts';
import { openEmergencyDash, positionOf } from './fixtures/AUD-API-004-emergency.ts';
import { jobOf, markBlocked, pressed, stuckMarks } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';

describe('AUD-API-021: a stuck mark on one chain blocks the Emergency Sell All positions of every chain', () => {
    it("other-chain-mark-blocks-position: a takeoverBlocked mark on bsc leaves the same wallet's ETH position blocked", { timeout: 240_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } })) as Scenario<'v2'>;
        const a = await heldPosition(sc);
        await markBlocked(sc, 'bsc');
        expect((await stuckMarks()).map((m) => ({ chain: m.chain, takeoverBlocked: m.takeoverBlocked }))).toEqual([{ chain: 'bsc', takeoverBlocked: true }]);
        const d = await openEmergencyDash(sc);

        const reply = await pressed(sc, d);
        await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the ETH position selling with the bsc mark in place' });
        await stepFor(3_000);
        const job = await jobOf(d, reply);
        const row = positionOf(job, a.tradeId);

        // closes-finding: AUD-API-021
        fixedBug(ctx, 'AUD-API-021', {
            claim: 'other-chain-mark-blocks-position',
            correct: { state: 'sold', status: 'finished', tradeStatus: 'sold' },
            actual: { state: row?.state ?? null, status: job.status, tradeStatus: buyRow(sc)?.status ?? null },
        });
    });
});
