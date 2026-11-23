// test/realpath/triage/AUD-API-024.test.ts
// Phase 24 plan 24-28 Task 3 (D-05, OD-64): AUD-API-024 (24-REVIEW.md WR-47), each position row resolves its trade
// id by token and chain, not by its own buy id.
//
// The site (src/api/helpers/positions.ts buildPositionsWithLivePrices): getPnL() returns each open position with its
// own buy_id, but the helper looks the trade id up again with getTradeIdForPendingToken(token, chain), the newest
// pending buy of that token. With two open positions in one token on one chain (legacy rows; D-70 records that the
// state exists) both rows get the newer trade's tradeId, exit state, exit status and failure count, so Force Sell
// posts the wrong trade id and the older row can show the other row's "Exit failed - still held" badge.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition),
// then a second open position in the same token on the same chain, bought a minute later (a copy of its buy row,
// fixtures/AUD-API-019-job.ts secondPendingRow, its timestamp one minute on); the older position's exit is marked
// failed-held with one counted failure through the graph's own statement. Measured: GET /api/positions on the real dashboard (the real login), each row's tradeId and exit status.
//   Correct:  each row carries its own buy id, and only the older row shows the failed-held status.
//   Observed: both rows carry the newer buy's id, and the older row's failed-held status is shown on neither.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntil, type Scenario } from '../harness/world';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { secondPendingRow } from './fixtures/AUD-API-019-job';

describe('AUD-API-024: each position row resolves its trade id by token and chain', () => {
    it('positions-share-newest-trade-id: two open positions in one token on one chain both carry the newer buy id', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } })) as Scenario<'v2'>;
        const first = await heldPosition(sc);
        const second = secondPendingRow(sc, first.tradeId);
        // The second position was bought a minute after the first (a copy carries the same timestamp).
        sc.graph.db.prepare('UPDATE trades SET timestamp = timestamp + 60 WHERE id = ?').run(second);
        // The older position's last exit failed while the wallet still holds it (the graph's own statement).
        const db = await import('../../../src/utils/db');
        db.markExitFailedHeld.run(first.tradeId);
        expect(second).toBeGreaterThan(first.tradeId);

        const { dash, cookie } = await openDashboard(sc);
        const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
        expect(r.status).toBe(200);
        const rows = (r.body as { positions: Array<{ tradeId: number | null; token: string; exitStatus: string | null }> }).positions;
        // Setup fact: two open positions in the scenario token.
        expect(rows.map((p) => p.token)).toEqual([sc.token.toLowerCase(), sc.token.toLowerCase()]);

        knownBug(ctx, 'AUD-API-024', {
            claim: 'positions-share-newest-trade-id',
            correct: { tradeIds: [first.tradeId, second], failedHeldOn: [first.tradeId] },
            observed: { tradeIds: [second, second], failedHeldOn: [] },
            actual: {
                tradeIds: rows.map((p) => p.tradeId),
                failedHeldOn: rows.filter((p) => p.exitStatus === 'exit_failed_held').map((p) => p.tradeId),
            },
            expectedPlain: 'each position row carries its own buy id and its own exit status',
            actualPlain: 'both rows carry the newer buy id, so the older position\'s failed-held status is shown on neither and Force Sell on it posts the other trade',
        });
    });
});
