// test/realpath/modules/anti-rug/subscriptionGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the rug-log subscription (src/anti-rug/subscription.ts, detector.ts, registry.ts) when
// the node answers late, sends a message that cannot be read or one of a subscription already dropped, when the socket
// goes away meanwhile, and when positions share a pool. Whatever happens, the held position is covered again.
//
// Each case is a real ETH position bought and armed by the bot. Messages are the node's own, over the bot's socket.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import type { Subscription } from '../../harness/chain.ts';
import { harnessState } from '../../harness/chain.ts';
import { stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { RUGGER, armed, blocks, mineRugLogs, reconnect, registerSecond, rugSubscribe, setPair, v2Burn } from './antiRugWorld.ts';

const TIMEOUT_MS = 180_000;
/** RPC_TIMEOUT_MS in test/.env.test: how long a subscription waits for its answer. */
const RPC_TIMEOUT_MS = 15_000;

const until = (op: string, from: number): Promise<void> => stepUntilTrue(() => opLogged(op, from), { what: op, maxSteps: 8_000 });

/** The node's live subscriptions whose filter names the scenario's pair. */
const rugSubs = (sc: Scenario): Subscription[] =>
    sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase()));

const requests = (sc: Scenario, method: string, from: number): unknown[] =>
    sc.node.callLog
        .slice(from)
        .filter((c) => c.method === method && c.endpoint === 'ws')
        .map((c) => c.params);

/** The position is protected: its one live subscription delivers a rug that is judged and acted on. */
async function stillProtected(a: Awaited<ReturnType<typeof armed<'v2'>>>): Promise<void> {
    expect(rugSubs(a.sc)).toHaveLength(1);
    setPair(a, 10n);
    const from = recordedLogs().length;
    await mineRugLogs(a.sc, [v2Burn(RUGGER.address)]);
    await blocks(a.sc, 2);
    expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
    expect(opEntries('antirug.dry-run.would-have-sold', from)).toHaveLength(1);
}

describe('the answer to a rug-log subscription', () => {
    it('comes after the time limit: the late subscription is dropped again, and the next heartbeat installs one', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        const from = recordedLogs().length;
        const fromCall = sc.node.callLog.length;
        const isRug = rugSubscribe(sc);
        const late = sc.node.hold('eth_subscribe', { after: () => isRug() && late.heldCount === 0 });
        sc.node.dropSocket();
        await until('antirug.listener.subscribe-failed', from);
        expect(opEntries('antirug.listener.subscribe-failed', from)).toMatchObject([{ err: expect.stringContaining('not answered within') as unknown }]);
        late.release();
        await stepFor(1_000);
        expect(requests(sc, 'eth_unsubscribe', fromCall)).toHaveLength(1);
        expect(rugSubs(sc)).toEqual([]);
        await stepUntilTrue(() => rugSubs(sc).length === 1, { what: 'the next heartbeat subscribing', stepMs: 100, maxSteps: 1_000 });
        await stillProtected(a);
    });

    it('never comes and the bot shuts its socket down while it waits: the wait ends quietly at its time limit', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        const owner = must(sc.ctx.wsOwner, 'the WebSocket owner');
        const isRug = rugSubscribe(sc);
        const never = sc.node.hold('eth_subscribe', { after: () => isRug() });
        const from = recordedLogs().length;
        let registered = false;
        void registerSecond(a, 'shutdown').then(() => (registered = true));
        await stepUntilTrue(() => never.parkedNow === 1, { what: 'the subscription waiting' });
        void owner.destroy();
        await stepFor(RPC_TIMEOUT_MS + 1_000, 100);
        expect(registered).toBe(true);
        expect(opLogged('antirug.listener.subscribe-failed', from)).toBe(false);
        expect(opLogged('antirug.listener.subscribed', from)).toBe(false);
    });
});

describe('a rug-log message', () => {
    it('that cannot be read is logged and left out, and the next one is judged', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const from = recordedLogs().length;
        const sub = must(rugSubs(a.sc)[0], 'the rug-log subscription');
        sub.connection.send(JSON.stringify({ jsonrpc: '2.0', method: 'eth_subscription', params: { subscription: sub.id, result: { address: 'garbage' } } }));
        await until('antirug.listener.bad-log', from);
        expect(opEntries('antirug.listener.bad-log', from)).toMatchObject([{ chain: 'eth' }]);
        await stillProtected(a);
    });

    it('on a subscription that was just replaced is ignored: the rug that both subscriptions deliver is judged once', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const { sc } = a;
        // The node is slow to end the old subscription, so it delivers on both.
        const slow = sc.node.hold('eth_unsubscribe');
        await stepUntil(registerSecond(a, 'replaced'));
        expect(slow.parkedNow).toBe(1);
        expect(rugSubs(sc)).toHaveLength(2);
        setPair(a, 10n);
        const from = recordedLogs().length;
        await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
        expect(opEntries('antirug.confirm-gate.scheduled', from)).toHaveLength(1);
        expect(opLogged('antirug.event.already-handled', from)).toBe(false);
        expect(opLogged('antirug.event.log-ignored', from)).toBe(false);
        slow.release();
        await stepFor(1_000);
        expect(rugSubs(sc)).toHaveLength(1);
    });
});

describe('a re-subscription after a heartbeat found the position uncovered', () => {
    /** The position after a reconnect whose rug-log subscription the node refused, with every later one waiting for its answer. */
    async function uncovered(label: string) {
        const a = await armed('v2');
        const { sc } = a;
        const isRug = rugSubscribe(sc);
        sc.node.failNext('eth_subscribe', { after: isRug, error: { code: -32000, message: 'subscription limit reached' } });
        await reconnect(sc);
        expect(rugSubs(sc)).toEqual([]);
        // Two registrations, 1 s before the next heartbeat: each waits its 15 s for the node in the owner's queue.
        await stepFor(28_000, 100);
        const waiting = sc.node.hold('eth_subscribe', { after: isRug });
        void registerSecond(a, `${label}-1`, { intentId: 9_001 });
        void registerSecond(a, `${label}-2`, { intentId: 9_002 });
        return { a, waiting };
    }

    it(
        'and still waits its turn at the next heartbeat: that heartbeat asks for no second one, and once the node answers the position is covered',
        { timeout: TIMEOUT_MS },
        async () => {
            const { a, waiting } = await uncovered('turn');
            const from = recordedLogs().length;
            await stepFor(33_000, 100);
            // Two registrations and the first heartbeat's retry; the second heartbeat added none.
            expect(waiting.heldCount).toBe(3);
            expect(opEntries('antirug.listener.subscribe-failed', from)).toHaveLength(2);
            waiting.release();
            await stepFor(2_000, 100);
            expect(waiting.heldCount).toBe(3);
            expect(opEntries('antirug.listener.subscribed', from)).toHaveLength(1);
            await stillProtected(a);
        },
    );

    it(
        'and the socket drops before its turn: it asks nothing on the dead socket, and the reconnect subscribes the position once',
        { timeout: TIMEOUT_MS },
        async () => {
            const { a, waiting } = await uncovered('drop');
            const { sc } = a;
            await stepFor(5_000, 100);
            const from = recordedLogs().length;
            sc.node.dropSocket();
            await stepUntilTrue(() => opEntries('antirug.listener.subscribe-failed', from).length === 1, {
                what: 'the first registration giving up',
                stepMs: 100,
                maxSteps: 400,
            });
            const held = waiting.heldCount;
            waiting.release();
            await until('antirug.ws.reconnected', from);
            expect(waiting.heldCount).toBe(held);
            expect(opEntries('antirug.listener.subscribed', from)).toHaveLength(1);
            await stillProtected(a);
        },
    );
});

describe('registrations', () => {
    it(
        'a position registered while the WebSocket reconnects joins the disconnect already announced and is covered by the new connection',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            const from = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            sc.node.refuseSocketOpens(true);
            sc.node.dropSocket();
            await until('antirug.ws.disconnected', from);
            await stepUntil(registerSecond(a, 'reconnecting'));
            expect(opEntries('antirug.listener.deferred', from)).toHaveLength(1);
            expect(opEntries('antirug.ws.disconnected', from)).toHaveLength(1);
            const reconnecting = harnessState()
                .broadcasts.slice(fromBroadcast)
                .filter((b) => b.type === 'chain_ws_health_change' && (b.data as { state?: string }).state === 'reconnecting');
            expect(reconnecting).toHaveLength(1);
            sc.node.refuseSocketOpens(false);
            await until('antirug.ws.reconnected', from);
            expect(opEntries('antirug.listener.subscribed', from)).toMatchObject([{ addresses: 2 }]);
            await stillProtected(a);
        },
    );

    it(
        'two positions on one pool: after one closed, the other keeps the pool watched, moves to its trades row and is still acted on',
        { timeout: TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const { sc } = a;
            const { registry } = sc.graph;
            await stepUntil(registerSecond(a, 'other-pool', { intentId: 9_001 }));
            await stepUntil(registerSecond(a, 'same-pool', { intentId: 9_002, pair: sc.pair }));
            registry.unregisterAntiRugPosition('eth', { kind: 'trade', tradeId: a.tradeId });
            // The remaining position on the pool, then the one on the other pool, get their trades rows.
            expect(registry.rebindAntiRugPosition('eth', { kind: 'intent', intentId: 9_002 }, { kind: 'trade', tradeId: a.tradeId })).toBe(true);
            expect(registry.rebindAntiRugPosition('eth', { kind: 'intent', intentId: 9_001 }, { kind: 'trade', tradeId: 9_001 })).toBe(true);
            expect(registry.getRegisteredPositions('eth').map((p) => [p.pairOrPoolAddress === sc.pair.toLowerCase(), p.tradeId, p.baselineSource])).toEqual(
                expect.arrayContaining([
                    [true, a.tradeId, 'stored'],
                    [false, 9_001, 'stored'],
                ]),
            );
            await stillProtected(a);
        },
    );
});
