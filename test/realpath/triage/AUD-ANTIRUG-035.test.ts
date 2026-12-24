// test/realpath/triage/AUD-ANTIRUG-035.test.ts
// Phase 24 plan 24-24 Task 5 (D-120): AUD-ANTIRUG-035 (24-REVIEW.md WR-22, S2).
//
// The finding: src/anti-rug/detector.ts startHttpPollingAntiRug, the anti-rug fallback for a chain
// without a WebSocket URL. Every startChainAntiRugListener call (each registration, the restart resume)
// starts another setInterval poller with its own lastBlock; none is stored or ever stopped, so N arms
// send N eth_getLogs for every new block. And the fallback's health flag httpPollCompleted is set by
// the first good poll and never cleared, so a fallback whose every later poll fails (RPC down) still
// reads 'connected' and nothing alerts.
//
// How (on the real mechanism): on an ETH chain configured WITHOUT a WebSocket URL (ETH_WS_URL empty),
// the bot boots as startMultiChainBot does (the real HTTP DEX poller, resumeMultiChainMonitoring,
// resumeAntiRugMonitoring: the anti-rug poller starts), the HTTP DEX poller finds a real launch, the buy
// lands and the position is armed (registerAntiRugPosition arms the chain again).
//   Case 1: one more startChainAntiRugListener call (as a later registration makes), then one block.
//     Correct:  one anti-rug eth_getLogs for the pair covers the new block.
//     Observed: three (one per arm).
//     The three arms are spread over the 2 s poll interval (the boot arm 1 s after the DEX poller, the
//     extra arm 1.4 s after the registration's): ethers answers an identical request made within 250 ms
//     of another from its own cache, so pollers ticking in the same instant would look like one.
//   Case 2 (the review's): every eth_getLogs fails while a block is mined before each of 5 poll
//     intervals.
//     Correct:  health 'unprotected' and one [ANTI-RUG UNPROTECTED] alert.
//     Observed: health 'connected' and no alert.
// Observed values are from before the 24-24 fix. Since the fix each chain runs one poller (a later arm
// starts none; stopAntiRugHttpPollers stops them), and 3 failed polls in a row make the chain
// 'unprotected' with one alert until a poll succeeds; the claims below are fixedBugs.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { logQueriesFor } from './fixtures/AUD-ANTIRUG-018-range-limit.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** startMultiChainBot for a chain without a WebSocket URL: the DEX poller, then the two resumes. */
async function boot(sc: Scenario<'v2'>): Promise<void> {
    const fromLog = recordedLogs().length;
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Listening for PairCreated events via HTTP polling'),
        { what: 'the HTTP DEX poller starting' },
    );
    const resumeErrors: unknown[] = [];
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
    onTestFinished(() => {
        expect(resumeErrors).toEqual([]);
    });
    // Spreads the anti-rug pollers over the poll interval (see the header).
    await stepFor(1_000);
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]));
    await stepUntilTrue(() => opLogged('antirug.http-polling.started', fromLog), { what: 'the anti-rug HTTP poller starting' });
}

/** Boot, then a real snipe found by the HTTP DEX poller, bought and armed. */
async function armedOnHttpChain(): Promise<Scenario<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_WS_URL: '' } });
    expect(sc.ctx.wsProvider).toBeNull();
    await boot(sc);
    await sc.fireNewPair();
    await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the bot submitting its buy', maxSteps: 20_000 });
    const buy = must(sc.node.submitted[0], 'buy');
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    await stepUntilTrue(() => opLogged('exit.monitor.started') && opLogged('antirug.register'), { what: 'the position being armed', maxSteps: 20_000 });
    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
    await stepFor(4_000);
    return sc;
}

describe('AUD-ANTIRUG-035: every anti-rug arm on a chain without a WebSocket starts another HTTP poller, and the fallback reads connected forever after one good poll', () => {
    it(
        'stacked-http-pollers: three arms of the anti-rug listener on an HTTP-only chain send three eth_getLogs for every new block',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await armedOnHttpChain();
            // Spreads the anti-rug pollers over the poll interval (see the header).
            await stepFor(1_400);
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            await stepFor(4_000);

            const fromCall = sc.node.callLog.length;
            sc.node.mine();
            const block = sc.node.head;
            await stepFor(4_000);
            const queriesForBlock = logQueriesFor(sc.node, sc.pair, fromCall).filter((q) => q.from <= block && q.to >= block).length;

            // closes-finding: AUD-ANTIRUG-035
            fixedBug(ctx, 'AUD-ANTIRUG-035', {
                claim: 'stacked-http-pollers',
                correct: { queriesForBlock: 1 },
                actual: { queriesForBlock },
            });
        },
    );

    it(
        'failed-polls-read-connected: an HTTP fallback whose every poll fails for 5 intervals still reads connected and nothing alerts',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await armedOnHttpChain();
            expect(await stepUntil(sc.graph.detector.antiRugHealth(sc.ctx))).toBe('connected');

            const fromAlert = recordedAlerts().length;
            let failing = true;
            const fault = sc.node.failNext('eth_getLogs', { times: 10_000, after: () => failing });
            for (let i = 0; i < 5; i++) {
                sc.node.mine();
                await stepFor(2_000, 100);
            }
            const health = await stepUntil(sc.graph.detector.antiRugHealth(sc.ctx));
            const unprotectedAlerts = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.includes('[ANTI-RUG UNPROTECTED]')).length;
            failing = false;
            expect(fault.fired).toBeGreaterThanOrEqual(5);

            // closes-finding: AUD-ANTIRUG-035
            fixedBug(ctx, 'AUD-ANTIRUG-035', {
                claim: 'failed-polls-read-connected',
                correct: { health: 'unprotected', unprotectedAlerts: 1 },
                actual: { health, unprotectedAlerts },
            });
            // Detail: once the node answers again, the next good poll ends the streak.
            await stepFor(4_000, 100);
            expect(await stepUntil(sc.graph.detector.antiRugHealth(sc.ctx))).toBe('connected');
        },
    );
});
