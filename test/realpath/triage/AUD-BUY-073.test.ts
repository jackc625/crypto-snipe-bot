// test/realpath/triage/AUD-BUY-073.test.ts
// Phase 28 plan 28-52 (AUD-BUY-073, found by the coverage-gap tests, NAC-7; TEST-10): a position held in memory whose buy a
// reorg took out for good stays monitored, and its close is then reported and retried for ever.
//
// A landed buy whose trades row the database refuses is held in memory under its buy intent (D-12). When a reorg takes that
// buy out, the finality repair has no trades row to act on and ends (src/execution/buyFinality.ts, mev.inclusion.reorged-unbound),
// and the intent's per-block re-check resolves the intent not-landed once its window passed (src/execution/intents.steps.ts
// windowDecision). Nothing stops the in-memory position: its exit monitor and its anti-rug registration go on. When an
// exit of it then finds the wallet empty, its close hook (src/execution/intentArm.ts onIntentPositionClosed) starts the
// closed-record writer, which the resolved intent refuses at every block (writeClosedBeforeRowRecords).
//
// Proof on the real path (modules/exit/exitWorld.ts memoryPosition), claim monitored-after-the-buy-is-gone: the snipe's
// buy is reorged out and no block holds it again; the intent resolves not-landed; then one exit of the position runs.
// Correct: a buy that never landed leaves nothing monitored, and the operator is told of no closed position.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepFor, stepUntilTrue } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';
import { blockOf, emptyBlocksUntil, memoryPosition, startSell, walletBalance } from '../modules/exit/exitWorld.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-BUY-073: a position held in memory stays monitored after its buy was reorged out for good', () => {
    it(
        'monitored-after-the-buy-is-gone: the intent is resolved not-landed, the monitor and anti-rug go on, and the close of the empty position is alerted and retried each block',
        { timeout: 180_000 },
        async (ctx) => {
            const { sc, ref, clearFault } = await memoryPosition({ keepPoll: true });
            const hash = must(sc.node.submitted[0], 'the buy').hash;
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: blockOf(sc, hash), drop: [hash] });
            walletBalance(sc, () => 0n);
            await emptyBlocksUntil(sc, () => opLogged('buy.intent.not-landed', fromLog), 'the intent being resolved not-landed');
            const monitored = {
                exitMonitor: sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token),
                antiRug: sc.graph.registry.getRegisteredPositions(sc.chain).length > 0,
            };
            // The trades table takes rows again, so only the resolved intent can refuse the closed records.
            clearFault();
            const fromAlert = recordedAlerts().length;
            const sell = startSell(sc, 'stop-loss', ref);
            await stepUntilTrue(sell.done, { what: 'the exit of the empty position ending' });
            await stepFor(36_000, 100);
            expect(sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents').all()).toEqual([
                { state: 'not-landed', resolution_reason: 'window-passed' },
            ]);
            knownBug(ctx, 'AUD-BUY-073', {
                claim: 'monitored-after-the-buy-is-gone',
                correct: { exitMonitor: false, antiRug: false, closedPositionAlerts: 0, recordRetriedEachBlock: false },
                observed: { exitMonitor: true, antiRug: true, closedPositionAlerts: 1, recordRetriedEachBlock: true },
                actual: {
                    ...monitored,
                    closedPositionAlerts: recordedAlerts()
                        .slice(fromAlert)
                        .filter((a) => a.message.startsWith('*[CLOSED POSITION NOT RECORDED YET]*')).length,
                    recordRetriedEachBlock: opEntries('buy.intent.closed-records-retry', fromLog).length >= 3,
                },
                expectedPlain: 'Once a buy is known not to have landed, nothing of it is monitored and no closed position is reported.',
                actualPlain: 'The exit monitor and anti-rug go on for a buy that never landed; its close is then reported, and its record retried every block.',
            });
        },
    );
});
