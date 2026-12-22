// test/realpath/modules/anti-rug/httpPollGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the anti-rug HTTP poller of a chain without a WebSocket URL (src/anti-rug/httpPoll.ts)
// at its edges: a poll slower than the interval, a shutdown at each point where a poll waits, a resume that asks for a
// block the poller has not passed, and a chain with no stored checkpoint. Its range limits, failures and the resume that
// rewinds it are triage/AUD-ANTIRUG-018, -028 and -035.
//
// Each held position is a real ETH V2 snipe, found and armed over HTTP only.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, createTempDbFile, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { installSellPath } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, msgLogged, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { RUGGER, blocks, logReads, mineRugLogs, registered, restartAntiRug, setPair, storedCheckpoint, v2Burn, type Armed } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;
const NO_WS = { ETH_WS_URL: '' };

/** A real ETH V2 snipe on a chain without a WebSocket URL, bought and armed; its routine exit poll is stopped. */
async function armedOverHttp(): Promise<Armed<'v2'>> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: NO_WS });
    expect(sc.ctx.wsProvider).toBeNull();
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(() => msgLogged('Listening for PairCreated events via HTTP polling'), { what: 'the HTTP DEX poller' });
    await sc.graph.detector.startChainAntiRugListener(sc.ctx);
    await stepUntilTrue(() => storedCheckpoint(sc) === sc.node.head, { what: 'the anti-rug poller reaching the head' });
    await sc.fireNewPair();
    await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the buy', maxSteps: 20_000 });
    const buy = must(sc.node.submitted[0], 'the buy');
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    await stepUntilTrue(() => opLogged('exit.monitor.started') && opLogged('antirug.register'), { what: 'the position being armed', maxSteps: 20_000 });
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    installSellPath(sc, { bought });
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    await blocks(sc, 1);
    await stepUntilTrue(() => storedCheckpoint(sc) === sc.node.head, { what: 'the poller following the head', maxSteps: 4_000 });
    return { sc, tradeId: must(buyRow(sc), 'the buy row').id, bought, position: registered(sc) };
}

async function health(sc: Scenario): Promise<string> {
    return sc.graph.detector.antiRugHealth(sc.ctx);
}

describe('the anti-rug HTTP poller', () => {
    it('a poll that takes longer than the interval: the ticks meanwhile start no other, and its rug is judged once', { timeout: TIMEOUT_MS }, async () => {
        const a = await armedOverHttp();
        const { sc } = a;
        setPair(a, 10n);
        const from = recordedLogs().length;
        const fromCall = sc.node.callLog.length;
        const slow = sc.node.hold('eth_getLogs', { after: () => logReads(sc, fromCall).length > 0 });
        const { block } = await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
        await stepUntilTrue(() => slow.parkedNow > 0, { what: 'the poll waiting for its logs', maxSteps: 1_000 });
        await stepFor(7_000);
        expect(logReads(sc, fromCall)).toEqual([[block, block]]);
        slow.release();
        await blocks(sc, 2);
        expect(opEntries('antirug.dry-run.would-have-sold', from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
    });

    it.each([
        ['the head', 'eth_blockNumber'],
        ['the logs', 'eth_getLogs'],
        ['the verdict of a rug log', 'eth_call'],
    ])('a shutdown while a poll waits for %s: the poll writes nothing more and no poll follows it', { timeout: TIMEOUT_MS }, async (what, method) => {
        const a = await armedOverHttp();
        const { sc } = a;
        setPair(a, 10n);
        const before = storedCheckpoint(sc);
        const fromCall = sc.node.callLog.length;
        const slow =
            method === 'eth_call'
                ? sc.node.hold('eth_call', { to: sc.pair, selector: 'getReserves()' })
                : sc.node.hold(method, method === 'eth_getLogs' ? { after: () => logReads(sc, fromCall).length > 0 } : {});
        const from = recordedLogs().length;
        await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
        await stepUntilTrue(() => slow.parkedNow > 0, { what: `the poll waiting for ${what}`, maxSteps: 1_000 });
        sc.graph.detector.stopAntiRugHttpPollers();
        expect(await health(sc)).toBe('starting');
        slow.release();
        await stepFor(1_000);
        const afterPoll = logReads(sc, fromCall).length;
        await stepFor(6_000);
        expect(storedCheckpoint(sc)).toBe(before);
        expect(logReads(sc, fromCall)).toHaveLength(afterPoll);
        expect(opLogged('antirug.http-polling.error', from)).toBe(false);
        expect(opLogged('antirug.event.closed-safe', from)).toBe(false);
    });

    it(
        'a restart whose resume asks for the checkpoint the new poller starts at: the downtime is read once and its rug is acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armedOverHttp();
            const { sc } = a;
            const boot = must(storedCheckpoint(sc), 'the checkpoint at the stop');
            let fromCall = 0;
            const from = recordedLogs().length;
            await restartAntiRug(a, async () => {
                setPair(a, 10n);
                await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
                fromCall = sc.node.callLog.length;
                // A recovered buy arms the chain; the resume follows before the poller's first poll.
                await sc.graph.detector.startChainAntiRugListener(sc.ctx);
            });
            expect(opEntries('antirug.http-polling.rewind', from)).toMatchObject([{ rewindTo: boot }]);
            await stepFor(5_000);
            expect(logReads(sc, fromCall)).toEqual([[boot + 1, sc.node.head]]);
            await blocks(sc, 2);
            expect(opEntries('antirug.dry-run.would-have-sold', from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});

describe('a poll-only chain with no stored checkpoint', () => {
    /** The poller called directly: a chain's own first arm stores a row of block 0 before it starts the poller (AUD-ANTIRUG-045). */
    async function firstPoller() {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: NO_WS });
        const { ensureChainState } = await import('../../../../src/anti-rug/chainState.ts');
        const { startHttpPollingAntiRug } = await import('../../../../src/anti-rug/httpPoll.ts');
        ensureChainState('eth');
        expect(storedCheckpoint(sc)).toBeNull();
        return { sc, start: () => startHttpPollingAntiRug(sc.ctx) };
    }

    it('starts at the head, and stores it', { timeout: TIMEOUT_MS }, async () => {
        const { sc, start } = await firstPoller();
        await stepUntil(start());
        expect(storedCheckpoint(sc)).toBe(sc.node.head);
        expect(opEntries('antirug.http-polling.started')).toMatchObject([{ startBlock: sc.node.head }]);
        await stepFor(3_000);
        expect(await health(sc)).toBe('armed-no-positions');
    });

    it('a shutdown while it reads that first head: it starts no poller', { timeout: TIMEOUT_MS }, async () => {
        const { sc, start } = await firstPoller();
        const slow = sc.node.hold('eth_blockNumber');
        const starting = start();
        await stepUntilTrue(() => slow.parkedNow === 1, { what: 'the first head read' });
        sc.graph.detector.stopAntiRugHttpPollers();
        expect(opEntries('antirug.http-polling.stopped')).toHaveLength(1);
        slow.release();
        await stepUntil(starting);
        const calls = sc.node.callLog.length;
        await stepFor(6_000);
        expect(opLogged('antirug.http-polling.started')).toBe(false);
        expect(sc.node.callLog.length).toBe(calls);
        expect(await health(sc)).toBe('starting');
    });
});
