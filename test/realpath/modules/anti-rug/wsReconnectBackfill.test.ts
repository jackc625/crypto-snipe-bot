// test/realpath/modules/anti-rug/wsReconnectBackfill.test.ts
// Phase 28 plan 28-22 (TEST-06, D-07, D-08; AUD-TESTI-004): the anti-rug WebSocket lifecycle on the real path: the
// chain owner's heartbeat and reconnect (src/infra/providers/wsOwner.ts, wsHealth.ts), the anti-rug subscriber's
// re-attach and its backfill (src/anti-rug/backfill.ts), and the tiered alerts (src/anti-rug/lifecycle.ts). Rewritten
// from test/integration/anti-rug/wsReconnectBackfill.test.ts, which replaced ethers with a WebSocketProvider double,
// the database with spies, the LP baseline and the exit trigger with mocks, and injected its own evaluator.
//
// Each case holds a real position: a real ETH V2 snipe through the bot's own listener, armed with anti-rug
// (fixtures/AUD-EXIT-002-position.ts). The sockets are the harness transport's (harness/chain.ts FakeWebSocket): a
// dropped connection is the node closing its side, a refused one ws's ECONNREFUSED path, a hung peer one that stops
// answering pings (FakeNode.withholdPongs). Observed: the sockets and their listeners, the node's subscriptions and
// eth_getLogs requests, the stored chain_state cursor, the bot's log ops, its alerts and its dashboard broadcasts.
//
// Covered elsewhere on the real path (28-PRUNE-LIST.md): a backfilled rug evaluated by the real evaluator and acted
// on once (triage/AUD-ANTIRUG-005.test.ts), the >60 s disconnected tier (triage/AUD-ANTIRUG-008.test.ts), and the
// HTTP polling fallback's cursor (triage/AUD-ANTIRUG-018.test.ts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { WebSocketProvider } from 'ethers';
import { FakeWebSocket, harnessState } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { buyAndMine, listen, opEntries, opLogged, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

const TEST_TIMEOUT_MS = 120_000;

/** A held, anti-rug-armed ETH V2 position, its subscriptions settled. */
async function armedPosition(overrides: Record<string, string> = {}): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    await settleSubscriptions(sc);
    return sc;
}

/** Wait until no eth_subscribe or eth_unsubscribe reached the node for one virtual second. */
async function settleSubscriptions(sc: Scenario): Promise<void> {
    const traffic = (): number => sc.node.callLog.filter((c) => c.method === 'eth_subscribe' || c.method === 'eth_unsubscribe').length;
    let last = traffic();
    let since = Date.now();
    await stepUntilTrue(
        () => {
            const n = traffic();
            if (n !== last) {
                last = n;
                since = Date.now();
            }
            return Date.now() - since >= 1_000;
        },
        { what: 'the subscription traffic settling', maxSteps: 40_000 },
    );
}

function socketOf(provider: WebSocketProvider | null): FakeWebSocket {
    const ws: unknown = provider?.websocket;
    if (!(ws instanceof FakeWebSocket)) throw new Error('the provider socket is not a harness socket');
    return ws;
}

function chainSockets(sc: Scenario): FakeWebSocket[] {
    return FakeWebSocket.instances.filter((w) => w.url === sc.ctx.chain.wsRpcUrl);
}

/** The node's rug-log subscriptions on the pair: their filter and the socket each lives on. */
function rugSubscriptions(sc: Scenario): Array<{ filter: unknown; socket: FakeWebSocket | undefined }> {
    return sc.node.subscriptions
        .filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase()))
        .map((s) => ({ filter: s.filter, socket: s.connection.socket }));
}

function cursor(sc: Scenario): number | undefined {
    return (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get('eth') as { b: number } | undefined)?.b;
}

/** The eth_getLogs block ranges the bot asked for the pair since call index `from`. */
function pairLogReads(sc: Scenario, from: number): Array<[number, number]> {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.method === 'eth_getLogs' && JSON.stringify(c.params).toLowerCase().includes(sc.pair.toLowerCase()))
        .map((c) => {
            const p = must((c.params as Array<{ fromBlock: string; toBlock: string }>)[0], 'the eth_getLogs filter');
            return [Number(p.fromBlock), Number(p.toBlock)];
        });
}

function healthStates(from: number): string[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'chain_ws_health_change' && (b.data as { chain?: string }).chain === 'eth')
        .map((b) => String((b.data as { state?: unknown }).state));
}

function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

describe('the anti-rug WebSocket lifecycle: heartbeat', () => {
    it(
        'the owner keeps its pong and close listeners on the live socket; a peer that stops answering pings is terminated at the next heartbeat and replaced by one reconnect, which carries the listeners and the rug-log subscription',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await armedPosition();
            const socket = socketOf(sc.ctx.wsProvider);
            // AC-6: the owner's heartbeat 'pong' listener and its 'close' listener are on the socket.
            expect(socket.listenerCount('pong')).toBeGreaterThan(0);
            expect(socket.listenerCount('close')).toBeGreaterThan(0);
            const socketsBefore = chainSockets(sc).length;
            const fromLog = recordedLogs().length;

            sc.node.withholdPongs(true);
            await stepUntilTrue(() => opLogged('ws.heartbeat.dead', fromLog), { what: 'the heartbeat missing a pong', stepMs: 100, maxSteps: 2_000 });
            expect(socket.readyState).not.toBe(FakeWebSocket.OPEN);
            sc.node.withholdPongs(false);
            await stepUntilTrue(() => opEntries('ws.reconnected', fromLog).length === 1, { what: 'the reconnect', stepMs: 100, maxSteps: 2_000 });
            await settleSubscriptions(sc);

            expect(opEntries('ws.heartbeat.dead', fromLog)).toHaveLength(1);
            expect(opEntries('ws.reconnected', fromLog)).toHaveLength(1);
            expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
            const fresh = socketOf(sc.ctx.wsProvider);
            expect(chainSockets(sc).slice(socketsBefore)).toEqual([fresh]);
            expect(fresh.readyState).toBe(FakeWebSocket.OPEN);
            expect(fresh.listenerCount('pong')).toBeGreaterThan(0);
            expect(fresh.listenerCount('close')).toBeGreaterThan(0);
            expect(rugSubscriptions(sc).map((s) => s.socket)).toEqual([fresh]);
        },
    );
});

describe('the anti-rug WebSocket lifecycle: reconnect and backfill', () => {
    it(
        'a dropped socket: one reconnect re-subscribes the same rug-log filter on the new socket, the chain is reported connected, and the blocks mined while it was down are read in eth_getLogs chunks of the backfill cap up to the head',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await armedPosition();
            const { node } = sc;
            const before = rugSubscriptions(sc);
            expect(before).toHaveLength(1);
            const oldSocket = socketOf(sc.ctx.wsProvider);
            const cursorBefore = must(cursor(sc), 'the chain_state cursor');
            const socketsBefore = chainSockets(sc).length;
            const fromLog = recordedLogs().length;
            const fromCall = node.callLog.length;
            const fromBroadcast = harnessState().broadcasts.length;

            node.dropSocket();
            for (let i = 0; i < 30; i++) node.mine();
            await stepUntilTrue(() => opLogged('antirug.backfill.window', fromLog), { what: 'the reconnect backfill', maxSteps: 10_000 });
            await settleSubscriptions(sc);

            expect(opEntries('ws.reconnected', fromLog)).toHaveLength(1);
            const fresh = socketOf(sc.ctx.wsProvider);
            expect(chainSockets(sc).slice(socketsBefore)).toEqual([fresh]);
            expect(oldSocket.readyState).toBe(FakeWebSocket.CLOSED);
            // The same address union and topic union, now on the new socket.
            expect(rugSubscriptions(sc)).toEqual([{ filter: must(before[0], 'the rug-log subscription').filter, socket: fresh }]);
            expect(healthStates(fromBroadcast).at(-1)).toBe('connected');

            // The backfill read the outage from the stored cursor (less the coverage overlap of a new subscription)
            // to the head, in chunks of ETH_ANTIRUG_BACKFILL_CAP_BLOCKS (10), and moved the cursor to the head.
            const windows = opEntries('antirug.backfill.window', fromLog);
            expect(windows).toHaveLength(1);
            const w = must(windows[0], 'the backfill window');
            const fromBlock = Number(w.fromBlock);
            expect(fromBlock).toBeLessThanOrEqual(cursorBefore + 1);
            expect(Number(w.toBlock)).toBe(node.head);
            const expected: Array<[number, number]> = [];
            for (let f = fromBlock; f <= node.head; f += 10) expected.push([f, Math.min(f + 9, node.head)]);
            expect(expected.length).toBeGreaterThanOrEqual(3);
            expect(pairLogReads(sc, fromCall)).toEqual(expected);
            expect(cursor(sc)).toBe(node.head);
        },
    );

    it(
        'three refused reconnect attempts send one [WS RECONNECT FAILED] alert; once the endpoint accepts, one reconnect leaves exactly one live provider and every replaced socket closed',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await armedPosition();
            const { node } = sc;
            const oldProvider = must(sc.ctx.wsProvider, 'the eth WebSocket provider');
            const socketsBefore = chainSockets(sc).length;
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;

            node.refuseSocketOpens(true);
            node.dropSocket();
            await stepUntilTrue(() => alertsSince(fromAlert).some((t) => t.includes('[WS RECONNECT FAILED]')), {
                what: 'the reconnect-failed alert',
                stepMs: 100,
                maxSteps: 2_000,
            });
            const refused = chainSockets(sc).slice(socketsBefore);
            expect(refused.length).toBeGreaterThanOrEqual(3);
            node.refuseSocketOpens(false);
            await stepUntilTrue(() => opEntries('ws.reconnected', fromLog).length === 1, { what: 'the reconnect', stepMs: 100, maxSteps: 2_000 });
            await settleSubscriptions(sc);

            expect(alertsSince(fromAlert).filter((t) => t.includes('[WS RECONNECT FAILED]'))).toEqual([
                '*[WS RECONNECT FAILED]* eth — 3 consecutive reconnect attempts failed; manual intervention may be required',
            ]);
            expect(opEntries('ws.reconnected', fromLog)).toHaveLength(1);
            const live = must(sc.ctx.wsProvider, 'the eth WebSocket provider after the reconnect');
            expect(oldProvider.destroyed).toBe(true);
            const after = chainSockets(sc).slice(socketsBefore);
            expect(after.filter((s) => s.readyState === FakeWebSocket.OPEN)).toEqual([socketOf(live)]);
            expect(after.filter((s) => s !== socketOf(live)).every((s) => s.readyState === FakeWebSocket.CLOSED)).toBe(true);
            expect(rugSubscriptions(sc).map((s) => s.socket)).toEqual([socketOf(live)]);
        },
    );

    it(
        'an outage longer than ETH_ANTIRUG_MAX_BACKFILL_BLOCKS fails closed: no eth_getLogs for the pair, the [GAP DETECTED] alert in its D-VIS-WS-HEALTH wording, the gap-detected broadcast, and the cursor moved to the head',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await armedPosition({ ETH_ANTIRUG_MAX_BACKFILL_BLOCKS: '20' });
            const { node } = sc;
            expect(sc.ctx.chain.antiRug.maxBackfillBlocks).toBe(20);
            const cursorBefore = must(cursor(sc), 'the chain_state cursor');
            const fromLog = recordedLogs().length;
            const fromCall = node.callLog.length;
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = harnessState().broadcasts.length;

            node.dropSocket();
            for (let i = 0; i < 30; i++) node.mine();
            await stepUntilTrue(() => opLogged('antirug.backfill.gap-detected', fromLog), { what: 'the gap detection', maxSteps: 10_000 });
            await settleSubscriptions(sc);

            const gap = must(opEntries('antirug.backfill.gap-detected', fromLog)[0], 'the gap-detected log');
            const lastSeen = Number(gap.lastSeen);
            const gapBlocks = Number(gap.gapBlocks);
            expect(lastSeen).toBeLessThanOrEqual(cursorBefore);
            expect(Number(gap.currentBlock)).toBe(node.head);
            expect(gapBlocks).toBe(node.head - lastSeen);
            expect(gapBlocks).toBeGreaterThan(20);
            expect(pairLogReads(sc, fromCall)).toEqual([]);
            expect(alertsSince(fromAlert).filter((t) => t.includes('[GAP DETECTED]'))).toEqual([
                `*[GAP DETECTED]* eth missed ${gapBlocks} blocks (${lastSeen}-${node.head}); backfill skipped per D-BACKFILL fail-closed; review anti-rug events manually`,
            ]);
            const broadcasts = harnessState()
                .broadcasts.slice(fromBroadcast)
                .filter((b) => b.type === 'antirug_event' && (b.data as { kind?: string }).kind === 'gap-detected')
                .map((b) => b.data);
            expect(broadcasts).toEqual([expect.objectContaining({ chain: 'eth', kind: 'gap-detected', gapBlocks, fromBlock: lastSeen, toBlock: node.head })]);
            expect(cursor(sc)).toBe(node.head);
            await stepFor(1_000);
        },
    );
});
