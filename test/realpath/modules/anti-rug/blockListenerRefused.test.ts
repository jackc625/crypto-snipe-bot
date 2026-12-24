// test/realpath/modules/anti-rug/blockListenerRefused.test.ts
// Phase 28 plan 28-53 (TEST-10, D-25): the chain's HTTP provider refuses a block listener of the rug watcher
// (src/anti-rug/signals/evaluate.ts the V3 grace watcher, signals/confirmGate.ts the confirm gate, rugEvents.ts the
// rug-event ticker, escape.ts the escape ticker). What protects the position then: one alert, the event judged again on
// the next block the detector sees, and a V3 grace window that the rug-event closer ends.
//
// A real JsonRpcProvider never refuses one, so the provider the chain's context holds is wrapped (antiRugWorld.ts
// blockListenerFate, as triage/AUD-ANTIRUG-037.test.ts does): only the answer to on('block') changes. Everything else is
// real: a bought and armed ETH position, and rug logs of mined transactions over the bot's own subscription.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks a module.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntilTrue } from '../../harness/world.ts';
import { afterExitPoll, driveFor, liveOverrides } from '../../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { alertsSince, allowanceInPlace, minedSold } from '../exit/exitWorld.ts';
import { RUGGER, armed, blockListenerFate, blocks, mineRugLogs, setPair, setPool, v2Burn, v3Burn, v3Collect } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;
const REFUSED = '[ANTI-RUG BLOCK LISTENER FAILED]';

const dispatches = (from: number): Array<Record<string, unknown>> => opEntries('antirug.dry-run.would-have-sold', from);
const until = (op: string, from: number): Promise<void> => stepUntilTrue(() => opLogged(op, from), { what: op, maxSteps: 4_000 });
const refusals = (from: number): string[] => alertsSince(from).filter((m) => m.includes(REFUSED));

describe('the V3 grace watcher', () => {
    it(
        'its block listener is refused: one alert, nothing is sent at once, and the rug-event closer ends the grace window on time and judges the Burn unsafe',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const { sc } = a;
            // The first listener is the rug-event ticker's, the second the grace watcher's.
            blockListenerFate(sc, (n) => (n === 2 ? 'refuse' : 'install'));
            setPool(a, 10n, 5n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await mineRugLogs(sc, [v3Burn(RUGGER.address)]);
            await until('antirug.v3-grace.install-failed', from);
            expect(refusals(fromAlert)).toHaveLength(1);
            expect(refusals(fromAlert)[0]).toContain('V3 grace window');
            await blocks(sc, 4);
            expect(sc.graph.detector._getPendingV3BurnForTesting(sc.pair)?.watcherFailed).toBe(true);
            expect(opLogged('antirug.confirm-gate.scheduled', from)).toBe(false);
            await blocks(sc, 1);
            expect(sc.graph.detector._getPendingV3BurnForTesting(sc.pair)).toBeUndefined();
            expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
            await blocks(sc, 1);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
            expect(refusals(fromAlert)).toHaveLength(1);
        },
    );

    it(
        'the refusal comes after the listener was already added: the watcher and the closer both reach the end of the window, and the Burn is judged once',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const { sc } = a;
            blockListenerFate(sc, (n) => (n === 2 ? { late: Promise.resolve() } : 'install'));
            setPool(a, 10n, 5n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await mineRugLogs(sc, [v3Burn(RUGGER.address)]);
            await until('antirug.v3-grace.install-failed', from);
            await blocks(sc, 7);
            expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
            expect(dispatches(from)).toHaveLength(1);
            expect(refusals(fromAlert)).toHaveLength(1);
        },
    );

    it(
        'the refusal comes after the Collect took the Burn: nothing is alerted, the Collect was judged and the exit is dispatched once',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const { sc } = a;
            let refuse!: () => void;
            const late = new Promise<void>((resolve) => (refuse = resolve));
            blockListenerFate(sc, (n) => (n === 2 ? { late } : 'install'));
            setPool(a, 10n, 5n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await mineRugLogs(sc, [v3Burn(RUGGER.address)]);
            await until('antirug.v3-burn-grace-window', from);
            await mineRugLogs(sc, [v3Collect(RUGGER.address)]);
            await until('antirug.v3-burn-collect-paired', from);
            refuse();
            await blocks(sc, 7);
            expect(opLogged('antirug.v3-grace.install-failed', from)).toBe(false);
            expect(refusals(fromAlert)).toEqual([]);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});

describe('the confirm gate', () => {
    it(
        'its block listener is refused twice for one rug event: one alert, the event is judged again on each next block, and the third gate confirms and dispatches the exit',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            blockListenerFate(sc, (n) => (n === 2 || n === 3 ? 'refuse' : 'install'));
            setPair(a, 10n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await until('antirug.confirm-gate.install-failed', from);
            expect(refusals(fromAlert)).toHaveLength(1);
            await blocks(sc, 1);
            expect(opEntries('antirug.confirm-gate.install-failed', from)).toHaveLength(2);
            expect(opEntries('antirug.event.retry', from)).toHaveLength(1);
            expect(dispatches(from)).toEqual([]);
            await blocks(sc, 2);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
            expect(refusals(fromAlert)).toHaveLength(1);
        },
    );

    it(
        'the refusal comes after the gate already confirmed the rug on its listener: the exit stands, nothing is alerted or judged again',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            let refuse!: () => void;
            const late = new Promise<void>((resolve) => (refuse = resolve));
            blockListenerFate(sc, (n) => (n === 2 ? { late } : 'install'));
            setPair(a, 10n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 1);
            expect(dispatches(from)).toHaveLength(1);
            refuse();
            await blocks(sc, 3);
            expect(opLogged('antirug.confirm-gate.install-failed', from)).toBe(false);
            expect(refusals(fromAlert)).toEqual([]);
            expect(opLogged('antirug.event.retry', from)).toBe(false);
            expect(dispatches(from)).toHaveLength(1);
        },
    );
});

describe('the rug-event ticker', () => {
    it('its block listener is refused: that is logged, and the rug is still judged, confirmed and acted on', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        blockListenerFate(sc, (n) => (n === 1 ? 'refuse' : 'install'));
        setPair(a, 10n);
        const from = recordedLogs().length;
        await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
        await until('antirug.event.ticker-failed', from);
        expect(opEntries('antirug.event.ticker-failed', from)).toMatchObject([{ err: 'block subscription refused' }]);
        await blocks(sc, 2);
        expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
    });

    it(
        "its listener throws at once and the reconnect's log read forgets the chain's last rug event: nothing is left to remove, and the next rug installs a new ticker and is acted on",
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { overrides: { ETH_ANTIRUG_BACKFILL_CAP_BLOCKS: '4', ETH_ANTIRUG_MAX_BACKFILL_BLOCKS: '8' } });
            const { sc } = a;
            let refusing = true;
            blockListenerFate(sc, () => (refusing ? 'throw' : 'install'));
            const from = recordedLogs().length;
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await until('antirug.event.ticker-failed', from);
            // Each reconnect reads the blocks since the checkpoint: the first ends the event, the last finds it older than 8 blocks.
            for (let i = 1; i <= 5; i++) {
                sc.node.mine({ include: [] });
                sc.node.mine({ include: [] });
                await stepFor(1_000, 50);
                sc.node.dropSocket();
                await stepUntilTrue(() => opEntries('antirug.backfill.window', from).length >= i, {
                    what: 'the reconnect reading the missed blocks',
                    maxSteps: 4_000,
                });
            }
            expect(opEntries('antirug.event.closed-safe', from)).toHaveLength(1);
            const { rugEvents } = await import('../../../../src/anti-rug/registry.ts');
            expect(rugEvents.has('eth')).toBe(false);
            expect(await sc.ctx.httpProvider.listenerCount('block')).toBe(0);
            refusing = false;
            setPair(a, 10n);
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 2);
            expect(dispatches(from)).toMatchObject([{ tradeId: a.tradeId, verdict: 'unsafe' }]);
        },
    );
});

describe('the escape ticker', () => {
    it(
        'a live anti-rug exit fails and the listener for its retries is refused: one alert says so, and the position stays held, registered and polled until the exit monitor or the operator sells it',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { overrides: liveOverrides(100) });
            const { sc } = a;
            allowanceInPlace(sc);
            // The rug-event ticker, the confirm gate, then the escape ticker.
            blockListenerFate(sc, (n) => (n === 3 ? 'refuse' : 'install'));
            setPair(a, 10n);
            const from = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const refusal = { code: -32000, message: 'transaction underpriced' };
            let refusing = true;
            sc.node.failNext('eth_callBundle', { times: 1_000, after: () => refusing, error: refusal });
            sc.node.failNext('eth_sendRawTransaction', { times: 1_000, after: () => refusing, error: refusal });
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            await blocks(sc, 1);
            await until('antirug.escape.ticker-failed', from);
            expect(opEntries('antirug.escape.retry-pending', from)).toMatchObject([{ tradeId: a.tradeId, attempts: 1 }]);
            const unavailable = (): string[] => alertsSince(fromAlert).filter((m) => m.includes('[ANTI-RUG RETRY UNAVAILABLE]'));
            expect(unavailable()).toHaveLength(1);
            await blocks(sc, 3);
            expect(opLogged('antirug.escape.retry', from)).toBe(false);
            expect(unavailable()).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.registry.getRegisteredPositions('eth')).toHaveLength(1);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token, `trade:${String(a.tradeId)}`)).toBe(true);
            // The polled position is still sold once the network takes transactions again.
            refusing = false;
            await afterExitPoll(sc);
            await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
            expect(await driveFor(sc, () => buyRow(sc)?.status === 'sold', 120_000)).toBe(true);
            expect(minedSold(sc)).toBe(a.bought);
        },
    );
});
