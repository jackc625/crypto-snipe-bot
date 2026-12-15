// test/realpath/triage/AUD-ANTIRUG-040.test.ts
// Phase 24 plan 24-31 Task 13 (D-120, D-669): AUD-ANTIRUG-040 (24-REVIEW.md CR-26, S1).
//
// The finding: src/anti-rug/detector.ts runBackfill and the HTTP poller call
// closeCompleteRugEvents(ctx, to + 1) after each chunk, and retryRugEvent counts every larger block
// as a new block toward retryBlocks. The chunk ends of a historical replay are not new blocks, but
// each one adds one to the bound, so a restart backfill whose rug evaluation fails once closes the
// rug event 'closed-unevaluated' with [ANTI-RUG EVALUATION FAILED] within seconds, before one real
// block has passed and before the RPC has recovered: the rug is not acted on.
//
// How (the reviewer's case, on the real mechanism; ETH test values: backfillCapBlocks 10,
// retryBlocks 25, maxBackfillBlocks 7200): a real ETH V2 snipe on a database file, bought and armed,
// anti-rug live (fixtures/AUD-ANTIRUG-003-live.ts liveOverrides: live execute, confirmBlocks 1,
// breaker triggers 100). The bot stops (restartGraph). While it is down the deployer pulls 95 percent
// of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts pullLiquidity, the first
// block after the stored checkpoint) and 300 empty blocks follow, so the restart backfill reads about
// 30 chunks with the rug in the first. Every getReserves read of the pair fails at the node while the
// resume runs (FakeNode.failNext, a geth-shaped "header not found": the reviewer's back-to-back
// eth_getLogs drawing RPC errors) and is answered again once it has returned. The restarted bot runs its
// real resume (reconcileBuyIntents, resumeMultiChainMonitoring, resumeAntiRugMonitoring); no block is
// mined until the resume has returned, so every block the bot sees until then is a replayed chunk end.
//   Correct:  the failed evaluation is still owed when the backfill ends (no block has passed), and it
//             is retried on the next real block and acted on.
//   Observed before the 24-31 fix: the event is closed unevaluated during the backfill
//             (antirug.event.evaluation-failed, with the alert) and the anti-rug escape is never
//             dispatched.
// Since the fix the backfill and HTTP-poll chunk ends are replays: they close complete events and may
// run an owed evaluation again, but only the real heads the ticker sees count toward retryBlocks. The
// claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepUntil } from '../harness/world.ts';
import { driveFor, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';

const TRIGGERS = 100;
const DOWNTIME_BLOCKS = 300;
const WINDOW_MS = 60_000;

describe('AUD-ANTIRUG-040: backfill chunk ends count as blocks toward the rug event retry bound', () => {
    it(
        'backfill-chunks-exhaust-retry: a restart backfill of about 30 chunks whose rug evaluation fails while it runs closes the event unevaluated before one real block passed',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS), db: { file: createTempDbFile() } });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);

            // The bot stops; the rug and 300 empty blocks are mined while it is down.
            await restartGraph(sc);
            liveGates(sc, TRIGGERS);
            expect(sc.ctx.chain.antiRug.backfillCapBlocks).toBe(10);
            expect(sc.ctx.chain.antiRug.retryBlocks).toBe(25);
            let pulled = false;
            let rpcDown = true;
            const fault = node.failNext('eth_call', {
                selector: 'getReserves()',
                to: sc.pair,
                after: () => pulled && rpcDown,
                times: 10_000,
                error: { code: -32000, message: 'header not found' },
            });
            pulled = true;
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            for (let i = 0; i < DOWNTIME_BLOCKS; i++) node.mine();
            const downEnd = node.head;

            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 40_000 });
            rpcDown = false;
            // Setup facts: the backfill replayed the downtime with the rug in its first chunk, the evaluator's
            // reads failed, and no block was mined meanwhile.
            const windows = opEntries('antirug.backfill.window', fromLog);
            expect(windows.some((w) => Number(w.fromBlock) <= pull.block && Number(w.toBlock) >= downEnd)).toBe(true);
            expect(fault.fired).toBeGreaterThanOrEqual(1);
            expect(opEntries('antirug.evaluator.v2-error', fromLog).filter((o) => o.tradeId === pos.tradeId).length).toBeGreaterThanOrEqual(1);
            expect(node.head).toBe(downEnd);
            const closedUnevaluated = (): boolean => opEntries('antirug.event.evaluation-failed', fromLog).some((o) => o.tradeId === pos.tradeId);
            const closedDuringBackfill = closedUnevaluated();

            const dispatched = (): boolean => opEntries('antirug.exit.dispatch', fromLog).some((o) => o.tradeId === pos.tradeId);
            await driveFor(sc, dispatched, WINDOW_MS);
            const failedAlert = recordedAlerts()
                .slice(fromAlert)
                .some((a) => String(a.message).includes('[ANTI-RUG EVALUATION FAILED]') && String(a.message).includes(`trade ${pos.tradeId}`));

            // closes-finding: AUD-ANTIRUG-040
            fixedBug(ctx, 'AUD-ANTIRUG-040', {
                claim: 'backfill-chunks-exhaust-retry',
                correct: { closedDuringBackfill: false, evaluationFailedAlert: false, antiRugDispatched: true },
                actual: { closedDuringBackfill, evaluationFailedAlert: failedAlert, antiRugDispatched: dispatched() },
            });
        },
    );
});
