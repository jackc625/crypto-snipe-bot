// test/realpath/modules/anti-rug/multiSignalEnd2End.test.ts
// Phase 28 plan 28-22 (TEST-06, D-07, D-08; AUD-TESTI-005): the anti-rug pipeline end to end on the real path, from a
// real liquidity pull on a held position's pair to the escape's sale: the bot's own subscription, evaluator, confirm
// gate, escape (src/anti-rug/escape.ts), dispatch (src/anti-rug/exitTrigger.ts) and exit engine. Rewritten from
// test/integration/anti-rug/multiSignalEnd2End.test.ts, which mocked the exit to always succeed and fed one log per
// position, and whose partial-sell and full-close cases ran no exit code.
//
// Each case holds a real ETH V2 position (fixtures/AUD-API-001-dashboard-sell.ts heldPosition: a real snipe through
// the bot's listener, armed, with the sell side of the chain installed), with live anti-rug execution. The rug is the
// deployer removing 95 percent of the LP supply through the real router (fixtures/AUD-EXIT-014-rug.ts). Observed:
// the bot's log ops, the anti-rug registry, the node's subscriptions and submissions, the trades row, the dashboard
// broadcasts and the circuit breaker's record.
//
// The escape whose exit returns false, whose exit stays pending, and one dispatch per rug of several logs are already
// on the real path (28-PRUNE-LIST.md): triage/AUD-ANTIRUG-004.test.ts › failed-escape-not-retried (a refused exit
// is retried on the next block, sells, and the breaker counts the rug once), triage/AUD-ANTIRUG-003.test.ts ›
// breaker-counts-dispatches-not-rugs (an exit held in flight: no second attempt, one breaker count) and ›
// split-removal-logs-dispatch-twice (the Burn and Transfer logs of one removal: one verdict, one exit, one count).
// This file adds the exit that throws (the dispatch's watchdog abort) and the real partial-sell and full-close paths.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { afterExitPoll, breaker, driveFor, exitFiredSince, liveGates, liveOverrides, noExitInFlight } from '../../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { holdWalletLock } from '../../triage/fixtures/AUD-API-004-emergency.ts';
import { driveChain, heldPosition, sellsSince } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged, subscribedTo } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from '../../triage/fixtures/AUD-EXIT-014-rug.ts';

const TRIGGERS = 100;

function registered(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions('eth').some((p) => p.tradeId === tradeId);
}

/** The pull, the confirm gate and the confirm block: the escape is dispatched once this returns. */
async function rugAndDispatch(sc: Scenario, fromLog: number): Promise<void> {
    await pullLiquidity(sc, { removeBps: 9_500n });
    await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
    sc.node.mine({ include: [] });
    await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
}

describe('the anti-rug pipeline end to end: an exit that throws (AUD-TESTI-005)', () => {
    it(
        'an escape whose sale the watchdog aborts (the wallet lock held past the dispatch budget) leaves the position held and registered, is retried on a later block once the wallet is free, sells once, and the breaker counts the rug once',
        { timeout: 240_000 },
        async () => {
            // The lock waits are set above the dispatch's budget, so the watchdog, not the lock wait, ends the attempt.
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...liveOverrides(TRIGGERS), NONCE_LOCK_PRIORITY_WAIT_MS: '1800000', NONCE_LOCK_WAIT_MS: '1800000' },
            });
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromBroadcast = harnessState().broadcasts.length;
            const holder = await holdWalletLock(sc, 'multisignal.holder');
            await stepUntilTrue(() => holder.holding(), { what: 'the test op holding the wallet lock' });

            await rugAndDispatch(sc, fromLog);
            await stepUntilTrue(() => opLogged('antirug.escape.retry-pending', fromLog), {
                what: 'the aborted escape left pending',
                stepMs: 100,
                maxSteps: 20_000,
            });

            // The attempt threw inside the dispatch (the watchdog's Error) and counted as a failed exit.
            const aborts = opEntries('antirug.exit.bounded-abort', fromLog);
            expect(aborts).toHaveLength(1);
            expect(String(aborts[0]?.err)).toContain('anti-rug executeFullSell');
            expect(exitFiredSince(fromBroadcast, pos.tradeId).map((f) => f.success)).toEqual([false]);
            // Nothing was signed; the position is still held and still registered with anti-rug.
            expect(sellsSince(sc, fromSubmit)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(registered(sc, pos.tradeId)).toBe(true);
            expect(subscribedTo(sc, sc.pair)).toBe(true);

            // The wallet frees up: a retry on a later block sells the position.
            holder.release();
            // A block every 12 s (the escape retries on new blocks) and the wallet's transactions landed.
            expect(await driveFor(sc, () => buyRow(sc)?.status === 'sold' && noExitInFlight(sc), 300_000)).toBe(true);
            expect(opEntries('antirug.escape.retry', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(exitFiredSince(fromBroadcast, pos.tradeId).map((f) => f.success)).toEqual([false, true]);
            const cb = await breaker();
            expect(cb.getRecentTriggers('eth')).toHaveLength(1);
            expect(opEntries('antirug.retry.exhausted', fromLog)).toEqual([]);
        },
    );
});

describe('the anti-rug pipeline end to end: the exit engine closes and partly sells', () => {
    it(
        'a partial take-profit sale that lands keeps the position registered and its pair subscribed; a later rug dispatches once and the escape sells the rest',
        { timeout: 240_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...liveOverrides(TRIGGERS), PARTIAL_SELL_TARGETS: '2x:25' } });
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);
            const fromLog = recordedLogs().length;

            // Another holder buys half the pool's WETH worth: the price passes 2x and the 25 percent tier sells.
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await driveChain(sc, {
                mode: 'land',
                until: () => opLogged('exit.partial.executed', fromLog) && noExitInFlight(sc),
                what: 'the partial sale landing',
            });
            await stepFor(1_000);
            expect(opEntries('exit.partial.executed', fromLog)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(registered(sc, pos.tradeId)).toBe(true);
            expect(subscribedTo(sc, sc.pair)).toBe(true);

            await afterExitPoll(sc);
            const fromRug = recordedLogs().length;
            await rugAndDispatch(sc, fromRug);
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold' && noExitInFlight(sc), what: 'the escape selling the rest' });
            expect(opEntries('antirug.exit.dispatch', fromRug).map((o) => o.tradeId)).toEqual([pos.tradeId]);
            expect(opEntries('exit.full.submitted', fromRug).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(registered(sc, pos.tradeId)).toBe(false);
        },
    );

    it(
        'a full close by the routine stop-loss unregisters the position; a later rug on the pair is not evaluated and dispatches nothing',
        { timeout: 240_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(TRIGGERS) });
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;

            // Another holder dumps 30 percent of the pool's tokens: the next poll fires the stop-loss, which sells all.
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, {
                mode: 'land',
                until: () => buyRow(sc)?.status === 'sold' && noExitInFlight(sc),
                what: 'the stop-loss sale closing the position',
            });
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['stop-loss']);
            // The chain's rug-log subscription is left running with no position (src/anti-rug/registry.ts
            // unregisterAntiRugPosition), so the registry is what the close changes.
            await stepUntilTrue(() => !registered(sc, pos.tradeId), { what: 'the closed position leaving anti-rug', maxSteps: 2_000 });
            expect(opEntries('antirug.unregister', fromLog).map((o) => o.tradeId)).toEqual([pos.tradeId]);

            const fromRug = recordedLogs().length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            for (let i = 0; i < 3; i++) {
                sc.node.mine({ include: [] });
                await stepFor(12_000);
            }
            expect(opEntries('antirug.confirm-gate.scheduled', fromRug)).toEqual([]);
            expect(opEntries('antirug.exit.dispatch', fromRug)).toEqual([]);
            expect(opEntries('exit.full.submitted', fromRug)).toEqual([]);
        },
    );
});
