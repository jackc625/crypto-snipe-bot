// test/realpath/triage/AUD-BUY-074.test.ts
// Phase 28 plan 28-53 (NAC-7): AUD-BUY-074 (S2, STRAND). A landed buy whose trades row the database refuses is armed
// under its buy intent (src/execution/intentArm.ts armUnderIntent). When its pair cannot be read at that moment, it has
// no anti-rug registration ("[ANTI-RUG NOT ARMED]"). Once the row can be written, rebindIntentPosition moves the exit
// monitor and finds no registration to move (src/anti-rug/registry.ts rebindAntiRugPosition returns false), and nothing
// reads the pair again: the held position has no rug protection until the next start of the bot re-baselines it, while
// the "[BUY RECORDED]" alert says that "exit monitor and anti-rug continue on it".
//
// How, on the real path: a real ETH V2 snipe; a trigger refuses its buy row, and the pair's getReserves read fails from
// the block the buy is in. The row is accepted again, then the pair answers again, and 5 blocks pass.
//   Correct:  the position is registered with anti-rug under its trade.
//   Observed: no position is registered.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';
import { blocks } from '../modules/anti-rug/antiRugWorld.ts';
import { alertsSince, refuseBuyRows } from '../modules/exit/exitWorld.ts';
import { buyAndMine, listen, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-BUY-074: a landed buy recorded late is never armed with anti-rug when its first pair read failed', () => {
    it(
        'no-antirug-after-late-record: the trades row is written and the pair answers again; the held position stays without rug protection',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            const clearRows = refuseBuyRows(sc);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            let failing = true;
            await buyAndMine(sc, {
                beforeMine: (buy) => {
                    sc.node.failNext('eth_call', { to: sc.pair, selector: 'getReserves()', times: 1_000, after: () => failing && sc.node.isMined(buy.hash) });
                },
            });
            await stepUntilTrue(() => opLogged('exit.monitor.started', from), { what: 'the exit monitor of the position held in memory' });
            await stepFor(3_000);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
            expect(alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG NOT ARMED]'))).toHaveLength(1);

            clearRows();
            await stepUntilTrue(() => opLogged('buy.intent.rebound', from), { what: 'the buy row being written', maxSteps: 20_000 });
            const rebound = must(opEntries('buy.intent.rebound', from)[0], 'the move to the trades row');
            expect(rebound).toMatchObject({ monitor: true, antiRug: false });
            const tradeId = Number(rebound.tradeId);
            failing = false;
            await blocks(sc, 5);
            // The position is held and polled.
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token, `trade:${String(tradeId)}`)).toBe(true);

            knownBug(ctx, 'AUD-BUY-074', {
                claim: 'no-antirug-after-late-record',
                correct: { protectedTrades: [tradeId] },
                observed: { protectedTrades: [] },
                actual: { protectedTrades: sc.graph.registry.getRegisteredPositions('eth').flatMap((p) => (p.tradeId === null ? [] : [p.tradeId])) },
                expectedPlain: 'Once the buy is recorded and the pair can be read, the held position is protected against a rug.',
                actualPlain: 'The held position has no rug protection until the bot is restarted, while an alert says that it has.',
            });
        },
    );
});
