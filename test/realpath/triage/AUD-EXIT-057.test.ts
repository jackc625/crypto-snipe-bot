// test/realpath/triage/AUD-EXIT-057.test.ts
// Phase 28 plan 28-52 (AUD-EXIT-057, suspected by 28-50 from the code, NAC-7; TEST-10): an exit that runs while its position gets its
// trades row keeps the position's old identity to its end.
//
// A landed buy whose trades row the database refuses is held in memory under its buy intent (D-12); the row is retried
// every block, and once written the monitor and anti-rug move to the trade id (src/execution/intentArm.ts
// rebindIntentPosition). An exit of that position already running still carries the intent reference (executeFullSell's
// `ref`, fixed at its call), and every step it takes afterwards looks up an identity that no longer exists:
//   - it fails: src/exit/nonClosing.ts handleNonClosingExit finds no in-memory position to count on (the count stays 0,
//     nothing is written to the trade's exit_state) and, seeing no poll under the intent, arms a second one there
//     (src/exit/monitor.ts resumeExitMonitor, a new state beside the trade's);
//   - it sells: src/exit/positionMemory.ts teardownIntentClose finds no close handler, so the trade's buy row stays
//     pending with its exit_state and its anti-rug registration, and the sale row names no buy row.
//
// Proof on the real path (modules/exit/exitWorld.ts memoryPosition): a real ETH V2 snipe whose buy row a trigger
// refuses; an exit of it is parked at its allowance read; the refusal ends and the row is written at the next block; the exit
// goes on. The two claims are the two ends above.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { encodeResult } from '../harness/chain.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';
import { memoryPosition, minedSell, routerQuote, startSell, type RunningSell } from '../modules/exit/exitWorld.ts';
import { driveChain, exitStatusOf } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

const TIMEOUT_MS = 180_000;

interface Rebound {
    sc: Scenario<'v2'>;
    intentId: number;
    tradeId: number;
    sell: RunningSell;
}

/** An anti-rug exit of a position held in memory, running while the position's trades row is written. */
async function exitAcrossTheRebind(beforeRelease: (sc: Scenario<'v2'>) => void): Promise<Rebound> {
    const { sc, ref, intentId, clearFault } = await memoryPosition({ keepPoll: true });
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    const fromLog = recordedLogs().length;
    const hold = sc.node.hold('eth_call', { selector: 'allowance(address,address)', to: sc.token });
    const sell = startSell(sc, 'anti-rug', ref);
    await stepUntilTrue(() => hold.parkedNow === 1, { what: "the exit's allowance read" });
    clearFault();
    // The row is retried once per block; the exit's read answers within RPC_TIMEOUT_MS.
    await stepUntilTrue(() => opLogged('buy.intent.rebound', fromLog), { what: 'the buy row being written', maxSteps: 20_000 });
    const tradeId = Number(must(opEntries('buy.intent.rebound', fromLog)[0], 'the rebind').tradeId);
    expect(sell.done()).toBe(false);
    beforeRelease(sc);
    hold.release();
    return { sc, intentId, tradeId, sell };
}

function polls(sc: Scenario, intentId: number, tradeId: number): { trade: boolean; intent: boolean } {
    const armed = (key: string): boolean => sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, key);
    return { trade: armed(`trade:${String(tradeId)}`), intent: armed(`intent:${String(intentId)}`) };
}

describe('AUD-EXIT-057: an exit running while its position moves from its buy intent to its trades row keeps the old identity', () => {
    it(
        'second-poll-and-lost-count: the exit fails after the move; it starts a second price poll under the buy intent and the failure is counted nowhere',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const { sc, intentId, tradeId, sell } = await exitAcrossTheRebind((s) => {
                routerQuote(s, () => true);
            });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the exit ending' });
            expect(sell.result()).toBe(false);
            expect(opEntries('exit.failed.held').map((e) => e.why)).toEqual(['v2-fallback-no-floor']);
            knownBug(ctx, 'AUD-EXIT-057', {
                claim: 'second-poll-and-lost-count',
                correct: { polls: { trade: true, intent: false }, failuresCounted: 1 },
                observed: { polls: { trade: true, intent: true }, failuresCounted: 0 },
                actual: { polls: polls(sc, intentId, tradeId), failuresCounted: must(exitStatusOf(sc, tradeId), 'the exit_state row').exit_failure_count },
                expectedPlain: 'After the failed exit the position has one price poll and one counted failure.',
                actualPlain: 'The position has two price polls, one under its old identity, and the failure is counted nowhere.',
            });
        },
    );

    it(
        'sold-position-left-pending: the exit sells after the move; the trade stays pending with its exit state, its anti-rug registration and an unlinked sale row',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const { sc, tradeId, sell } = await exitAcrossTheRebind(() => undefined);
            const fromAlert = recordedAlerts().length;
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the exit ending' });
            expect(sell.result()).toBe(true);
            const sale = minedSell(sc, 0);
            // The operator is told, at least, that nothing recorded the close.
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .filter((a) => a.message.includes('its buy intent has no close handler')),
            ).toHaveLength(1);
            const row = (sql: string, ...p: unknown[]): unknown => sc.graph.db.prepare(sql).get(...p);
            knownBug(ctx, 'AUD-EXIT-057', {
                claim: 'sold-position-left-pending',
                correct: { buyRow: { status: 'sold' }, saleOf: { buy_trade_id: tradeId }, antiRug: false },
                observed: { buyRow: { status: 'pending' }, saleOf: { buy_trade_id: null as number | null }, antiRug: true },
                actual: {
                    buyRow: row('SELECT status FROM trades WHERE id = ?', tradeId) as { status: string },
                    saleOf: row('SELECT buy_trade_id FROM trades WHERE tx_hash = ?', sale.hash) as { buy_trade_id: number | null },
                    antiRug: sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId),
                },
                expectedPlain: 'The sold position is recorded sold, its sale names its buy, and anti-rug lets it go.',
                actualPlain: 'The sold position stays recorded as open and watched by anti-rug, and its sale names no buy.',
            });
        },
    );
});
