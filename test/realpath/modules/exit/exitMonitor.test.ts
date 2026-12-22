// test/realpath/modules/exit/exitMonitor.test.ts
// Phase 28 plan 28-26 Task 3 (TEST-06, D-07, D-08; AUD-TESTI-010): the exit monitor's poll loop
// (src/exit/monitor.ts, src/exit/pollStrategy.ts pollExitStrategy) on the real path. Rewritten from
// test/integration/exitMonitor.test.ts, which faked the database, the exit config, the tx manager, the notifier
// and the exit manager, and whose exit-trigger and connection-failure cases recomputed the thresholds inside the
// test or asserted literals, so no decision of the real poll ran (AUD-TESTI-010).
//
// Each case holds a real position (the bot's own snipe of an ETH V2 launch, its exit monitor started by the
// handler) and steps the monitor's real 5 s poll with the fake clock. The market moves by another wallet's real
// router trades (foreignTrade); the router quote fails through the node (a gateway answering HTTP 502, the
// harness's transport outage: it has no TCP reset for HTTP). Each case asserts the quotes the poll requested,
// the decisions it logged (exit.poll.cycle, the exit.trigger.* ops) and the sells the wallet signed.
//
// Covered (D-09, 28-PRUNE-LIST.md): the old trailing-stop and stop-loss threshold cases (in-test arithmetic) by
// test/realpath/characterization/pollExitStrategy.test.ts; the old pure-function cases by
// test/unit/exitEngine.test.ts, which calls the same real functions with nothing faked; the old sell-lock
// acquire/refuse/release cases by test/realpath/characterization/controlRoutes.test.ts. The finding's added
// first-quote-failure case is test/realpath/triage/AUD-EXIT-002.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { labelAddress } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { exitQuotes, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe, its arming and several 5 s polls.
const HELD_TIMEOUT_MS = 120_000;
const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';
const TRIGGERS = ['exit.trigger.stop-loss', 'exit.trigger.trailing-stop', 'exit.trigger.urgency', 'exit.trailing.activated', 'exit.worker.enqueued'];

async function held(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    return { sc, pos };
}

function exitStateOf(sc: Scenario, tradeId: number): unknown {
    return sc.graph.db.prepare('SELECT * FROM exit_state WHERE trade_id = ?').get(tradeId);
}

function triggersSince(fromLog: number): string[] {
    return TRIGGERS.filter((op) => opEntries(op, fromLog).length > 0);
}

/** Drop the price past the stop-loss (25 %): another wallet sells 30 % of the pair's token reserve. */
async function dropPastStopLoss(sc: Scenario<'v2'>): Promise<void> {
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
}

/** Wait for the stop-loss exit and check the full sell the wallet signed for it. */
async function stopLossSell(sc: Scenario<'v2'>, pos: HeldPosition, fromLog: number, fromSubmit: number): Promise<void> {
    await stepUntilTrue(() => opEntries('exit.trigger.stop-loss', fromLog).length > 0, { what: 'the stop-loss exit' });
    await stepUntilTrue(() => sellsSince(sc, fromSubmit).length > 0, { what: 'the stop-loss sell signed', maxSteps: 20_000 });
    const sell = must(sellsSubmitted(sc).at(-1), 'the signed sell');
    expect(sell.tokenIn.toLowerCase()).toBe(sc.token.toLowerCase());
    expect(sell.amountIn).toBe(pos.bought);
    expect(sell.recipient.toLowerCase()).toBe(sc.wallet.address.toLowerCase());
}

describe('the exit poll loop on the real path (AUD-TESTI-010)', () => {
    it(
        'a price that moves inside the band (up to about 1.2x, then down to about 0.85x): every 5 s poll quotes the held amount and logs its cycle, the peak is persisted, no exit is triggered and nothing is signed',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const { sc, pos } = await held();
            const [w0, t0] = [sc.reserves.weth, sc.reserves.token];
            const entry = must(exitStateOf(sc, pos.tradeId) as { entry_price: number | null } | undefined, 'the exit_state row').entry_price;
            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;
            const fromSubmit = sc.node.submitted.length;

            await foreignTrade(sc, { buyEth: (w0 * 95n) / 1000n });
            await stepFor(15_000, 100);
            const peak = exitStateOf(sc, pos.tradeId) as { high_water_mark: number };
            await foreignTrade(sc, { sellTokens: (t0 * 17n) / 100n });
            await stepFor(15_000, 100);

            expect(opEntries('exit.poll.cycle', fromLog).length).toBeGreaterThanOrEqual(6);
            const quotes = exitQuotes(sc, fromCall);
            expect(quotes.length).toBeGreaterThanOrEqual(6);
            expect(quotes.every((q) => q.to.toLowerCase() === sc.dex.routerAddress.toLowerCase() && q.tokenOut.toLowerCase() === sc.weth.toLowerCase())).toBe(
                true,
            );
            expect(peak.high_water_mark).toBeGreaterThan(must(entry, 'the entry price') * 1.15);
            expect(peak.high_water_mark).toBeLessThan(must(entry, 'the entry price') * 1.25);
            expect(triggersSince(fromLog)).toEqual([]);
            expect(sellsSince(sc, fromSubmit)).toEqual([]);
        },
    );

    it(
        'polls whose router quote fails (the gateway answers 502) trigger nothing, sign nothing and leave exit_state as it was while the monitor keeps polling; the first good quote after them, past the stop-loss, triggers the stop-loss exit and the full sell is signed',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const { sc, pos } = await held();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const outage = sc.node.failNext('eth_call', {
                to: sc.dex.routerAddress,
                selector: GET_AMOUNTS_OUT,
                times: 3,
                http: { status: 502, statusMessage: 'Bad Gateway', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' },
            });
            const before = exitStateOf(sc, pos.tradeId);
            await dropPastStopLoss(sc);

            await stepUntilTrue(() => outage.fired === 3, { what: 'three polls whose quote fails' });
            await stepFor(1_000, 100);
            expect(opEntries('exit.poll.cycle', fromLog).length).toBeGreaterThanOrEqual(3);
            expect(triggersSince(fromLog)).toEqual([]);
            expect(sellsSince(sc, fromSubmit)).toEqual([]);
            expect(exitStateOf(sc, pos.tradeId)).toEqual(before);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);

            await stopLossSell(sc, pos, fromLog, fromSubmit);
        },
    );

    it(
        "a sell lock held for the same token on another chain and for another token on this chain does not block this position's stop-loss sell",
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const { sc, pos } = await held();
            const other = labelAddress('exit-monitor.other-token');
            const exits = sc.graph.exitManager;
            expect(exits.tryAcquireSellLock('bsc', sc.token, { holder: 'stop-loss' }) !== null).toBe(true);
            expect(exits.tryAcquireSellLock(sc.chain, other, { holder: 'stop-loss' }) !== null).toBe(true);
            try {
                const fromLog = recordedLogs().length;
                const fromSubmit = sc.node.submitted.length;
                await dropPastStopLoss(sc);
                await stopLossSell(sc, pos, fromLog, fromSubmit);
                expect(opEntries('exit.sell-lock.held', fromLog)).toEqual([]);
            } finally {
                exits.releaseSellLock('bsc', sc.token);
                exits.releaseSellLock(sc.chain, other);
            }
        },
    );

    it(
        "clearing the token's monitor stops its polls (no quote after it); the bot's resume registers it again and the quotes resume; clearing every monitor stops them again",
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const { sc } = await held();
            const exits = sc.graph.exitManager;
            const fromCall = sc.node.callLog.length;
            await stepUntilTrue(() => exitQuotes(sc, fromCall).length >= 2, { what: 'two polls quoting' });

            exits.clearAllTimersForToken(sc.chain, sc.token);
            expect(exits.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
            const cleared = sc.node.callLog.length;
            await stepFor(15_000, 100);
            expect(exitQuotes(sc, cleared)).toEqual([]);

            const resumed = sc.node.callLog.length;
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 5_000 });
            expect(exits.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            await stepUntilTrue(() => exitQuotes(sc, resumed).length >= 2, { what: 'the resumed monitor quoting' });

            exits.clearAllTimers();
            expect(exits.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
            const all = sc.node.callLog.length;
            await stepFor(15_000, 100);
            expect(exitQuotes(sc, all)).toEqual([]);
        },
    );
});
