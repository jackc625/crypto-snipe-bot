// test/realpath/modules/infra/wsReconnect.test.ts
// Phase 28 plan 28-22 (TEST-06, D-07, D-08; AUD-TESTI-013, AUD-TESTI-002): the chain WebSocket provider and the DEX
// listeners' reconnect on the real path. Rewritten from test/integration/wsReconnect.test.ts, whose provider cases
// replaced ethers with a WebSocketProvider stub that had no socket, and whose disconnect cases only called the shared
// happy-path mock provider (deleted in this plan) and caught its rejections in the test body (they are deleted, 28-PRUNE-LIST.md).
//
// The providers are the real ethers WebSocketProvider the chain's owner builds (src/infra/providers/wsOwner.ts) on the
// harness transport (harness/chain.ts FakeWebSocket), and the listeners are the bot's own startDexListener. A dropped
// connection is the node closing its side (dropSocket, 1006); a refused one is ws's ECONNREFUSED path
// (refuseSocketOpens). Observed: the providers and sockets, the node's subscriptions and calls, the bot's log ops,
// its alerts and the buy it signs. The reconnect delay cases call the owner's own delay function.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { WebSocketProvider } from 'ethers';
import { FakeWebSocket } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { opEntries, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

type ProvidersModule = typeof import('../../../../src/infra/providers/index.ts');

/** The factory module the scenario's graph loaded (the same instance its chain context used). */
async function providers(): Promise<ProvidersModule> {
    return import('../../../../src/infra/providers/index.ts');
}

/** The socket under a provider the owner built (ethers' WebSocketProvider.websocket, the harness socket). */
function socketOf(provider: WebSocketProvider): FakeWebSocket {
    const ws: unknown = provider.websocket;
    if (!(ws instanceof FakeWebSocket)) throw new Error('the provider socket is not a harness socket');
    return ws;
}

function chainSockets(sc: Scenario): FakeWebSocket[] {
    return FakeWebSocket.instances.filter((w) => w.url === sc.ctx.chain.wsRpcUrl);
}

/** Log subscriptions the node holds whose filter names `address`. */
function covering(sc: Scenario, address: string): Array<{ socket: FakeWebSocket | undefined }> {
    return sc.node.subscriptions
        .filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase()))
        .map((s) => ({ socket: s.connection.socket }));
}

describe('getWsProvider: the current provider of the chain owner', () => {
    it('returns null when the chain has no WebSocket URL', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getWsProvider } = await providers();

        expect(getWsProvider('eth', null)).toBeNull();
        expect(getWsProvider('eth', '')).toBeNull();
    });

    it('returns the provider of the chain context, open on the chain WebSocket URL', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getWsProvider } = await providers();
        const url = must(sc.ctx.chain.wsRpcUrl, 'the eth WebSocket URL');

        const provider = must(getWsProvider('eth', url, 1), 'the eth WebSocket provider');

        expect(provider).toBe(sc.ctx.wsProvider);
        await stepUntilTrue(() => socketOf(provider).readyState === FakeWebSocket.OPEN, { what: 'the socket opening' });
        expect(socketOf(provider).url).toBe(url);
        expect(chainSockets(sc)).toEqual([socketOf(provider)]);
    });

    it('a second call returns the same provider and opens no second socket', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getWsProvider } = await providers();
        const url = must(sc.ctx.chain.wsRpcUrl, 'the eth WebSocket URL');

        const first = getWsProvider('eth', url, 1);
        const second = getWsProvider('eth', url, 1);

        expect(first).toBe(second);
        await stepFor(1_000);
        expect(chainSockets(sc)).toHaveLength(1);
    });
});

describe('the reconnect delay (wsReconnectDelayMs of the owner)', () => {
    async function delayFn(): Promise<ProvidersModule['wsReconnectDelayMs']> {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        return (await providers()).wsReconnectDelayMs;
    }

    it('delay doubles per attempt: 1s -> 2s -> 4s -> ... up to the 60s cap (no jitter)', async () => {
        const delay = await delayFn();
        const full = (): number => 1; // the jitter factor's top: 100% of the step
        expect([1, 2, 3, 4, 5, 6, 7, 8].map((a) => delay(a, full))).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    });

    it('jitter only shortens a delay, to no less than 80% of its step', async () => {
        const delay = await delayFn();
        expect([1, 2, 7].map((a) => delay(a, () => 0))).toEqual([800, 1600, 48000]);
        for (let i = 0; i < 50; i++) {
            const d = delay(3);
            expect(d).toBeGreaterThanOrEqual(3200);
            expect(d).toBeLessThanOrEqual(4000);
        }
    });

    it('the first attempt (the one after a reset) waits at most 1s, and the delay never exceeds 60s even after many failures', async () => {
        const delay = await delayFn();
        expect(delay(1, () => 1)).toBe(1000);
        expect(delay(100, () => 1)).toBe(60000);
        expect(delay(10_000, () => 1)).toBe(60000);
    });
});

describe('the DEX listeners across a dropped and refused connection (AUD-TESTI-013)', () => {
    it(
        'a dropped socket whose first reconnects are refused: one reconnect, the old provider destroyed, every factory re-subscribed once on the new socket, and a launch mined during the outage backfilled and bought',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const dexes = sc.ctx.chain.dexes;
            for (const dex of dexes) await stepUntil(sc.graph.bot.startDexListener(sc.ctx, dex));
            for (const dex of dexes) await stepUntilTrue(() => covering(sc, dex.factoryAddress).length === 1, { what: `the ${dex.name} factory subscription` });
            // One block delivered live, so the owner knows where the outage starts.
            const owner = must(sc.ctx.wsOwner, 'the eth WebSocket owner');
            node.mine();
            await stepUntilTrue(() => owner.lastLiveBlock === node.head, { what: 'one block delivered live' });
            const lastLiveBlock = node.head;
            const oldProvider = must(sc.ctx.wsProvider, 'the eth WebSocket provider');
            const oldSocket = socketOf(oldProvider);
            const socketsBefore = chainSockets(sc).length;
            const fromAlert = recordedAlerts().length;

            // The node closes the connection and refuses the next attempts (ECONNREFUSED, as ws reports it).
            const fromLog = recordedLogs().length;
            node.refuseSocketOpens(true);
            node.dropSocket();
            await stepUntilTrue(
                () =>
                    chainSockets(sc)
                        .slice(socketsBefore)
                        .filter((w) => w.readyState === FakeWebSocket.CLOSED).length >= 2,
                {
                    what: 'two refused reconnect attempts',
                },
            );
            // A launch is mined while no socket is open: its PairCreated reaches no subscription.
            const launch = await sc.fireNewPair();
            expect(node.submitted).toEqual([]);
            node.refuseSocketOpens(false);
            await stepUntilTrue(() => opEntries('ws.reconnected', fromLog).length === 1, { what: 'the reconnect' });
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot buying the launch the backfill replayed' });
            await stepFor(1_000);

            // One reconnect: the refused attempts are closed, exactly one new socket is open, and it is the context's.
            expect(opEntries('ws.reconnected', fromLog)).toHaveLength(1);
            const after = chainSockets(sc).slice(socketsBefore);
            const open = after.filter((w) => w.readyState === FakeWebSocket.OPEN);
            expect(open).toHaveLength(1);
            expect(after.filter((w) => w.readyState === FakeWebSocket.CLOSED).length).toBeGreaterThanOrEqual(2);
            const newProvider = must(sc.ctx.wsProvider, 'the eth WebSocket provider after the reconnect');
            expect(newProvider).not.toBe(oldProvider);
            expect(socketOf(newProvider)).toBe(open[0]);
            // The replaced provider is destroyed and its socket closed.
            expect(oldProvider.destroyed).toBe(true);
            expect(oldSocket.readyState).toBe(FakeWebSocket.CLOSED);
            // Every factory is subscribed once, on the new socket, and the reconnect alert went out once per DEX.
            for (const dex of dexes) {
                expect(covering(sc, dex.factoryAddress), dex.name).toEqual([{ socket: open[0] }]);
                expect(
                    recordedAlerts()
                        .slice(fromAlert)
                        .filter((a) => a.message === `WebSocket reconnected for ${dex.name}`),
                    dex.name,
                ).toHaveLength(1);
            }
            // The outage was backfilled over HTTP for each DEX, from the block after the last live one to the head,
            // and the launch in it was found on the scenario's DEX and bought through its router.
            const windows = opEntries('dex.backfill.window', fromLog);
            expect(windows.map((w) => w.dex).sort()).toEqual(dexes.map((d) => d.name).sort());
            for (const w of windows) {
                expect(Number(w.fromBlock)).toBe(lastLiveBlock + 1);
                expect(Number(w.toBlock)).toBeGreaterThanOrEqual(launch.block);
                expect(w.events).toBe(w.dex === sc.dex.name ? 1 : 0);
            }
            const buy = must(node.submitted[0], 'the buy');
            expect(buy.tx.to?.toLowerCase()).toBe(sc.dex.routerAddress.toLowerCase());

            // Land the buy and let its arming finish, so the test ends on a settled position.
            await stepFor(12_000);
            node.mine({ include: [buy.hash] });
            await waitAntiRugArmed(sc);
        },
    );
});
