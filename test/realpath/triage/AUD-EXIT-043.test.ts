// test/realpath/triage/AUD-EXIT-043.test.ts
// Phase 24 plan 24-27 Task 3 (AUD-EXIT-043, 24-REVIEW.md IN-10): the close-pending path of a full sell
// keeps the closed position's in-memory state, and a restart before the confirmation depth orphans its
// exit_state row.
//
// The sites: src/exitEngine.ts fullSellLocked, once a sell of ours lands and the re-read balance is at
// or below dust on a trade position, marks the buy row sold, clears the poll and unregisters anti-rug,
// and keeps exit_state until the sell is final at the confirmation depth (AUD-EXIT-020). That branch
// never drops the monitor state (liveExitStates), the decimals cache or the alert streak. A restart
// inside that window loses the in-memory finality re-check; the boot resume selects pending buys only,
// so nothing ever deletes the sold trade's exit_state row.
//
// Both claims run one real ETH V2 position, bought and armed by the running bot; another wallet dumps
// 30 percent of the pool's tokens and the real stop-loss sells the whole position privately, its bundle
// landing at the head (depth 1).
//   - close-pending-keeps-monitor-state: 10 s later, with no new block, the closed position's monitor
//     state and cached decimals are still held in memory (read through the read-only test accessor
//     src/exitEngine.ts _positionMemoryForTesting; the closed state is never served as live).
//   - restart-before-depth-orphans-exit-state: on a database file, the graph restarts at depth 1 and the
//     boot's exit-attempt pass and resume run (reconcileExitAttempts, resumeMultiChainMonitoring) as the
//     boot runs them; five blocks later the sold trade still has its exit_state row.
//
// Converted to fixedBug with the fix: the close-pending branch runs the in-memory part of the teardown
// (beginPendingClose), and the boot's exit-attempt pass first deletes the exit_state rows of buys no longer
// pending with a landed exit attempt and none unresolved (src/utils/db.ts deleteClosedTradeExitStates).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** A held position sold whole by the real stop-loss, its sell landed at the head (depth 1). */
async function soldAtDepth1(sc: Scenario): Promise<{ tradeId: number }> {
    const pos = await heldPosition(sc);
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await driveChain(sc, { mode: 'land', until: () => sellsSubmitted(sc).some((s) => sc.node.isMined(s.hash)), what: 'the stop-loss sell landing' });
    await stepFor(10_000);
    const sell = must(sellsSubmitted(sc).filter((s) => sc.node.isMined(s.hash))[0], 'the mined sell');
    expect(
        must(
            sc.node.submitted.find((s) => s.hash === sell.hash),
            'sc.node.submitted.find((s) => s.hash === sell.hash)',
        ).block,
    ).toBe(sc.node.head);
    expect(buyRow(sc)?.status).toBe('sold');
    expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
    return { tradeId: pos.tradeId };
}

describe('AUD-EXIT-043: the close-pending path keeps in-memory state and a restart before the depth orphans exit_state', () => {
    it(
        'close-pending-keeps-monitor-state: a position closed pending the confirmation depth keeps its monitor state in memory',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { tradeId } = await soldAtDepth1(sc);
            // closes-finding: AUD-EXIT-043
            fixedBug(ctx, 'AUD-EXIT-043', {
                claim: 'close-pending-keeps-monitor-state',
                correct: { monitorState: false, decimals: false, alertStreak: false },
                actual: sc.graph.exitEngine._positionMemoryForTesting('eth', { kind: 'trade', tradeId }),
            });
        },
    );

    it(
        'restart-before-depth-orphans-exit-state: a restart before the sell is final leaves the sold trade with its exit_state row for good',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const { tradeId } = await soldAtDepth1(sc);
            await restartGraph(sc);
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            for (let i = 0; i < 5; i++) {
                sc.node.mine({ include: [] });
                await stepFor(12_000, 100);
            }
            expect(buyRow(sc)?.status).toBe('sold');
            // closes-finding: AUD-EXIT-043
            fixedBug(ctx, 'AUD-EXIT-043', {
                claim: 'restart-before-depth-orphans-exit-state',
                correct: { exitStateRowKept: false },
                actual: { exitStateRowKept: exitStateRow(sc, tradeId) !== undefined },
            });
        },
    );
});
