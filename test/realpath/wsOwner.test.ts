// test/realpath/wsOwner.test.ts
// Phase 24 plan 24-07 Task 4 commit A (D-38, OD-11; review concerns L174 and L175 at 0b6e6a0,
// suggestions L179-L181): the chain WebSocket owner's lifecycle concurrency and its opening deadline,
// on the real path (src/utils/provider.ts ChainWsOwner, reached through the scenario's real chain
// context from createChainContext and the bot's real startDexListener / startChainAntiRugListener).
//
// Lifecycle concurrency (L174): every owner change runs through one serialized per-chain queue; a
// socket's generation tags each attach; unregister and pause mark the subscriber at once, so no
// re-attach of a reconnect restores it; a register during a reconnect is attached once, on the new
// connection; destroy invalidates everything in flight.
//   (1) a DEX subscriber unregistered while a reconnect attempt is open: no eth_subscribe for its
//       factory on the new socket;
//   (2) pause('dex') (24-18's Stop) issued while the new generation's attaches are held at the node:
//       once released, no DEX subscription remains;
//   (3) a new position's anti-rug registration during the reconnect: exactly one eth_subscribe for
//       its pair, on the new socket;
//   (4) destroy (shutdown) while the new generation's attaches are held: after release, no live
//       provider and no subscription.
// Opening deadline (L175):
//   (5) a reconnect attempt whose opening handshake never completes fails at RPC_TIMEOUT_MS (15 s in
//       test/.env.test), is terminated, counts toward the three-failure alert tier, and a late
//       'open' from it attaches nothing. The stalled handshake is FakeNode.hangSocketOpens, the
//       harness model of ws's CONNECTING state (a server that accepts the TCP connection and never
//       answers the upgrade); the late 'open' is emitted on the terminated socket, the race a
//       terminate can lose against an 'open' already queued.
//
// These cases guard mechanisms the owner commit itself creates (the queue, the generations, the
// subscriber states, the deadline), so they are plain cases, not claims: their RED runs are under
// named guard mutations of the fix tree, recorded in 24-07-SUMMARY.md (24-FIX-PROTOCOL.md section 3
// step 4). Against the Task 1 owner they cannot run at all (it has no register, pause, unregister or
// deadline), which is not a RED proof.
//
// AC-42 (Task 5, the reconnect half; the dashboard Stop/Start half is 24-18's): after N = 5 forced
// reconnects of the eth owner,
//   (AC-42 a) with two held positions, each position's rug-log subscription is live on the current
//             socket after every reconnect, exactly one provider is live, and the DEX and anti-rug
//             subscription counts equal the Phase 23 ordering-test baseline (one per DEX, 3 on eth,
//             plus the one anti-rug filter), with the owner's one newHeads subscription;
//   (AC-42 b) with no held position, nothing is subscribed for positions and nothing leaks: the same
//             DEX baseline, no anti-rug filter, one live provider, and every replaced provider
//             destroyed with no listener left.
// Their RED run is the named mutation "the owner's re-attach disabled" (24-07-SUMMARY.md).
//
// AC-42 (plan 24-18 Task 3, the dashboard Stop/Start half; D-39, D-46): on one real in-process boot
// with the real login, POST /api/chains/eth/stop, then start, then start again;
//   (AC-42 c) with two held positions, after each step both pairs' rug-log subscription is live, one
//             socket is live, and the counts equal the boot baseline (after Stop: the DEX
//             subscriptions gone, anti-rug unchanged; the DEX listeners hold no ethers provider
//             listener since plan 24-25, AUD-BUY-058, so the provider's listener count is unchanged too); the second Start
//             is refused and subscribes nothing;
//   (AC-42 d) with no held position, the same with no anti-rug filter, the same provider throughout.
// Under D-120 these are plain cases committed with no named-mutation RED runs (D-137).
//
// AC-43 (plan 24-19 Task 4, AUD-ANTIRUG-005, D-41): a held position, anti-rug live; the socket drops,
// the deployer's 95 percent liquidity pull is mined while it is down, and the socket reconnects: the
// position is exited exactly once (one sell) after the reconnect, and a second reconnect does not
// exit again. A plain case committed with the fix (its RED run is in 24-19-SUMMARY.md); the labelled
// proofs are AUD-ANTIRUG-005's claims.
//
// Every wait is bounded and runs on the harness clock. Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { DexConfig } from '../../src/chainRegistry.ts';
import type { ChainWsOwner } from '../../src/infra/providers/index.ts';
import { FakeWebSocket } from './harness/chain.ts';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
import { buyAndMine, listen, opEntries, opLogged, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { driveChain } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { BOOT_OVERRIDES, bootListeners, chainRoute, deployBootContracts, withRealBoot } from './triage/fixtures/AUD-API-002-restart.ts';
import type { Dashboard } from './triage/fixtures/AUD-BUY-011-dashboard.ts';
import { settleAntiRugArming } from './triage/fixtures/AUD-TX-002-lock.ts';
import { afterExitPoll, driveFor, liveGates, liveOverrides } from './triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition, sellsSince } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './triage/fixtures/AUD-EXIT-014-rug.ts';
import { secondLaunch } from './triage/fixtures/AUD-TX-003-second-launch.ts';

function ownerOf(sc: Scenario): ChainWsOwner {
    const owner = sc.ctx.wsOwner;
    if (!owner) throw new Error('the scenario context has no WebSocket owner');
    return owner;
}

function currentSocket(sc: Scenario): FakeWebSocket | undefined {
    try {
        return (sc.ctx.wsProvider as unknown as { websocket?: FakeWebSocket } | null)?.websocket;
    } catch {
        return undefined;
    }
}

function chainSockets(sc: Scenario): FakeWebSocket[] {
    return FakeWebSocket.instances.filter((w) => w.url === sc.ctx.chain.wsRpcUrl);
}

function openSockets(sc: Scenario): FakeWebSocket[] {
    return chainSockets(sc).filter((w) => w.readyState === FakeWebSocket.OPEN);
}

/** Log subscriptions the node holds whose filter names `address`. */
function covering(sc: Scenario, address: string): number {
    return sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase())).length;
}

/** eth_subscribe requests for `address` since call index `from`. */
function subscribesFor(sc: Scenario, address: string, from: number): number {
    return sc.node.callLog.slice(from).filter((c) => c.method === 'eth_subscribe' && JSON.stringify(c.params).toLowerCase().includes(address.toLowerCase()))
        .length;
}

/** Wait until no eth_subscribe/eth_unsubscribe reached the node for one virtual second (23-24). */
async function settleSubscriptions(sc: Scenario): Promise<void> {
    const traffic = (): number => sc.node.callLog.filter((c) => c.method === 'eth_subscribe' || c.method === 'eth_unsubscribe').length;
    let last = traffic();
    let stableSince = Date.now();
    await stepUntilTrue(
        () => {
            const n = traffic();
            if (n !== last) {
                last = n;
                stableSince = Date.now();
            }
            return Date.now() - stableSince >= 1_000;
        },
        { what: 'the subscription traffic settling', maxSteps: 40_000 },
    );
}

async function startDex(sc: Scenario, dex: DexConfig): Promise<void> {
    await stepUntil(sc.graph.bot.startDexListener(sc.ctx, dex, sc.registry));
    await stepUntilTrue(() => covering(sc, dex.factoryAddress) === 1, { what: `the ${dex.name} factory subscription` });
}

/** A reconnect attempt of the chain is in progress: a socket newer than `before` exists and has not opened. */
function attemptOpen(sc: Scenario, before: number): boolean {
    return chainSockets(sc)
        .slice(before)
        .some((w) => w.readyState === FakeWebSocket.CONNECTING);
}

describe('the chain WebSocket owner: lifecycle concurrency (review L174@0b6e6a0)', () => {
    it('(1) a DEX subscriber unregistered while a reconnect attempt is open is not subscribed on the new socket', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const owner = ownerOf(sc);
        const [dexA, dexB] = sc.ctx.chain.dexes;
        await startDex(sc, dexA);
        await startDex(sc, dexB);
        await settleSubscriptions(sc);

        const sockets = chainSockets(sc).length;
        sc.node.hangSocketOpens(true);
        sc.node.dropSocket();
        await stepUntilTrue(() => owner.reconnecting && attemptOpen(sc, sockets), { what: 'a reconnect attempt holding an unopened socket' });
        const fromCall = sc.node.callLog.length;
        const unregistered = owner.unregister(sc.graph.bot.dexWsSubscriberName(dexA));
        expect(owner.subscribers().find((s) => s.name === sc.graph.bot.dexWsSubscriberName(dexA))?.state).toBe('unregistered');
        sc.node.hangSocketOpens(false);
        await stepUntil(unregistered);
        await stepUntilTrue(() => !owner.reconnecting && owner.isUp(), { what: 'the reconnect completing' });
        await settleSubscriptions(sc);

        expect(subscribesFor(sc, dexA.factoryAddress, fromCall)).toBe(0);
        expect(covering(sc, dexA.factoryAddress)).toBe(0);
        // The other DEX was re-attached on the new socket, exactly once.
        expect(subscribesFor(sc, dexB.factoryAddress, fromCall)).toBe(1);
        expect(sc.node.subscriptions.filter((s) => s.kind === 'logs').map((s) => s.connection.socket)).toEqual([currentSocket(sc)]);
        expect(owner.subscribers().map((s) => s.name)).toEqual([sc.graph.bot.dexWsSubscriberName(dexB)]);
    });

    it(
        "(2) pause('dex') issued while the new connection's attaches are held leaves no DEX subscription once they are released",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const owner = ownerOf(sc);
            for (const dex of sc.ctx.chain.dexes) await startDex(sc, dex);
            await settleSubscriptions(sc);

            const held = sc.node.hold('eth_subscribe');
            sc.node.dropSocket();
            // The new socket opened and the re-attaches sent their subscriptions (newHeads and one per DEX), all parked.
            await stepUntilTrue(() => held.parkedNow >= 1 + sc.ctx.chain.dexes.length, { what: "the new connection's subscriptions parked at the node" });
            expect(owner.isUp()).toBe(true);
            const paused = owner.pause('dex');
            expect(
                owner
                    .subscribers()
                    .filter((s) => s.kind === 'dex')
                    .map((s) => s.state),
            ).toEqual(sc.ctx.chain.dexes.map(() => 'paused'));
            held.release();
            await stepUntil(paused);
            await settleSubscriptions(sc);

            for (const dex of sc.ctx.chain.dexes) expect(covering(sc, dex.factoryAddress), dex.name).toBe(0);
            expect(sc.node.subscriptions.filter((s) => s.kind === 'logs')).toEqual([]);
            expect(owner.subscribers().every((s) => s.kind !== 'dex' || !s.attached)).toBe(true);
            // A later reconnect does not restore a paused subscriber.
            const fromCall = sc.node.callLog.length;
            sc.node.dropSocket();
            await stepFor(10_000);
            await settleSubscriptions(sc);
            for (const dex of sc.ctx.chain.dexes) expect(subscribesFor(sc, dex.factoryAddress, fromCall), dex.name).toBe(0);
        },
    );

    it("(3) a new position's anti-rug registration during the reconnect is subscribed exactly once, on the new socket", { timeout: 120_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const owner = ownerOf(sc);
        await listen(sc);
        let fromCall = 0;
        let sockets = 0;
        // The WebSocket drops while the buy is in flight and the next opening handshake stalls, so
        // the position is armed (registerAntiRugPosition) while the owner is reconnecting.
        await buyAndMine(sc, {
            beforeMine: () => {
                sockets = chainSockets(sc).length;
                fromCall = sc.node.callLog.length;
                sc.node.hangSocketOpens(true);
                sc.node.dropSocket();
            },
        });
        await stepUntilTrue(() => opLogged('antirug.register'), { what: 'the position registering with anti-rug' });
        await stepUntilTrue(() => opLogged('antirug.listener.deferred'), { what: 'the subscription deferred to the reconnect', maxSteps: 2_000 });
        expect(owner.reconnecting).toBe(true);
        expect(subscribesFor(sc, sc.pair, fromCall)).toBe(0);
        expect(chainSockets(sc).length).toBeGreaterThan(sockets);

        sc.node.hangSocketOpens(false);
        await stepUntilTrue(() => !owner.reconnecting && covering(sc, sc.pair) === 1, { what: 'the reconnect subscribing the pair', maxSteps: 20_000 });
        await settleSubscriptions(sc);

        expect(subscribesFor(sc, sc.pair, fromCall)).toBe(1);
        const pairSubs = sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase()));
        expect(pairSubs.map((s) => s.connection.socket)).toEqual([currentSocket(sc)]);
        expect(openSockets(sc)).toEqual([currentSocket(sc)]);
    });

    it(
        "(4) destroy (shutdown) while the new connection's attaches are held leaves no live provider and no subscription after release",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const owner = ownerOf(sc);
            for (const dex of sc.ctx.chain.dexes) await startDex(sc, dex);
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            await settleSubscriptions(sc);

            const held = sc.node.hold('eth_subscribe');
            sc.node.dropSocket();
            await stepUntilTrue(() => held.parkedNow >= 1 + sc.ctx.chain.dexes.length, { what: "the new connection's subscriptions parked at the node" });
            const sockets = chainSockets(sc).length;
            const destroyed = owner.destroy();
            held.release();
            await stepUntil(destroyed);
            await stepFor(70_000, 100);

            expect(owner.destroyed).toBe(true);
            expect(owner.current).toBeNull();
            expect(sc.ctx.wsProvider).toBeNull();
            expect(openSockets(sc)).toEqual([]);
            // No live subscription: none on a socket that is not closed. (The node answers the parked
            // eth_subscribe calls on release even though their connection had closed, and the harness
            // records those subscriptions against the closed connection; nothing can reach the bot over
            // it, so they are counted as dead here, not as the bot's.)
            expect(sc.node.subscriptions.filter((s) => (s.connection.socket as FakeWebSocket).readyState !== FakeWebSocket.CLOSED)).toEqual([]);
            expect(owner.subscribers()).toEqual([]);
            // Nothing reconnects after destroy.
            expect(chainSockets(sc).length).toBe(sockets);
            expect(opEntries('ws.disconnected').length).toBe(1);
        },
    );
});

describe('the chain WebSocket owner: opening deadline (review L175@0b6e6a0)', () => {
    it(
        '(5) an attempt whose handshake never completes fails at RPC_TIMEOUT_MS, counts toward the three-failure alert, and its late open attaches nothing',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const owner = ownerOf(sc);
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            await settleSubscriptions(sc);
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;

            const sockets = chainSockets(sc).length;
            sc.node.hangSocketOpens(true);
            sc.node.dropSocket();
            await stepUntilTrue(() => attemptOpen(sc, sockets), { what: 'the first reconnect attempt holding an unopened socket' });
            const first = chainSockets(sc)[sockets];
            const firstProvider = sc.ctx.wsProvider;
            // The deadline is RPC_TIMEOUT_MS (15 s): not yet 14 s after the attempt, done by 16 s.
            await stepFor(14_000, 100);
            expect(opEntries('ws.connect.timeout', fromLog)).toHaveLength(0);
            await stepFor(2_000, 100);
            expect(opEntries('ws.connect.timeout', fromLog)).toHaveLength(1);
            expect(opEntries('ws.connect.timeout', fromLog)[0]).toMatchObject({ timeoutMs: 15_000 });
            expect(first.readyState).toBe(FakeWebSocket.CLOSED);

            // The late 'open' of the terminated attempt: the owner attaches nothing to it.
            const fromCall = sc.node.callLog.length;
            first.emit('open');
            await stepFor(1_000, 100);
            expect(opLogged('ws.open.stale', fromLog)).toBe(true);
            expect(sc.ctx.wsProvider).not.toBe(firstProvider);
            expect(owner.isUp()).toBe(false);
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_subscribe')).toEqual([]);

            // Three timed-out attempts reach the three-failure tier: one [WS RECONNECT FAILED] alert.
            await stepUntilTrue(() => opEntries('ws.connect.timeout', fromLog).length >= 3, { what: 'three timed-out attempts', maxSteps: 20_000 });
            await stepFor(1_000, 100);
            const failed = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => String(a.message).includes('[WS RECONNECT FAILED]') && String(a.message).includes('eth'));
            expect(failed).toHaveLength(1);
            expect(opEntries('antirug.ws.reconnect-failed', fromLog).length).toBeGreaterThanOrEqual(3);

            // The endpoint answers again: the owner reconnects.
            sc.node.hangSocketOpens(false);
            await stepUntilTrue(() => owner.isUp() && !owner.reconnecting, { what: 'the owner reconnecting once handshakes complete', maxSteps: 20_000 });
            await settleSubscriptions(sc);
            expect(openSockets(sc)).toEqual([currentSocket(sc)]);
        },
    );
});

/** The current socket's log subscriptions, split into DEX factory ones and the rug-log filter. */
function currentCounts(sc: Scenario, pairs: string[]): { dex: number; antiRug: number; newHeads: number; pairsCovered: boolean } {
    const current = currentSocket(sc);
    const onCurrent = sc.node.subscriptions.filter((s) => s.connection.socket === current);
    const logs = onCurrent.filter((s) => s.kind === 'logs');
    const isFactory = (s: (typeof logs)[number]): boolean =>
        sc.ctx.chain.dexes.some((d) => JSON.stringify(s.filter).toLowerCase().includes(d.factoryAddress.toLowerCase()));
    const rug = logs.filter((s) => !isFactory(s));
    return {
        dex: logs.filter(isFactory).length,
        antiRug: rug.length,
        newHeads: onCurrent.filter((s) => s.kind === 'newHeads').length,
        pairsCovered: pairs.every((p) => rug.some((s) => JSON.stringify(s.filter).toLowerCase().includes(p.toLowerCase()))),
    };
}

/** Five forced reconnects, each observed after a bounded 10 s window: the per-reconnect facts. */
async function fiveReconnects(
    sc: Scenario,
    pairs: string[],
): Promise<{ after: Array<ReturnType<typeof currentCounts> & { live: number }>; replaced: Array<unknown> }> {
    const after: Array<ReturnType<typeof currentCounts> & { live: number }> = [];
    const replaced: unknown[] = [];
    for (let i = 0; i < 5; i++) {
        replaced.push(sc.ctx.wsProvider);
        sc.node.dropSocket();
        await stepFor(10_000);
        await settleSubscriptions(sc);
        after.push({ ...currentCounts(sc, pairs), live: openSockets(sc).length });
    }
    return { after, replaced };
}

describe('AC-42 (reconnect half): five forced reconnects keep every held position armed and leak nothing', () => {
    it(
        '(AC-42 a) two held positions: after each of 5 reconnects both pairs are subscribed on the one live socket and the subscription counts equal the boot baseline',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await bootListeners(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            // A second position: token B launches on sushiswap-v2 after the per-chain snipe cooldown.
            const b = secondLaunch(sc as Scenario<'v2'>);
            await stepFor(31_000);
            await b.fire();
            await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length === 2, what: "token B's buy registering with anti-rug" });
            await settleAntiRugArming(sc, 2);
            await settleSubscriptions(sc);
            const pairs = [sc.pair, b.pair];
            // The baseline before any reconnect: one subscription per DEX (the Phase 23 ordering-test
            // baseline, 3 on eth), the one anti-rug filter covering both pairs, the owner's newHeads.
            const baseline = currentCounts(sc, pairs);
            expect(baseline).toEqual({ dex: sc.ctx.chain.dexes.length, antiRug: 1, newHeads: 1, pairsCovered: true });
            expect(sc.ctx.chain.dexes).toHaveLength(3);

            const { after, replaced } = await fiveReconnects(sc, pairs);
            expect(after).toEqual(Array.from({ length: 5 }, () => ({ ...baseline, live: 1 })));
            for (const p of replaced) expect((p as { destroyed: boolean }).destroyed).toBe(true);
            expect(sc.node.subscriptions.filter((s) => s.connection.socket !== currentSocket(sc))).toEqual([]);
            expect(opEntries('antirug.ws.reconnected')).toHaveLength(5);
        },
    );

    it(
        '(AC-42 b) no held position: after each of 5 reconnects nothing is subscribed for positions, one provider is live and every replaced provider was destroyed with no listener left',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await bootListeners(sc);
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            await settleSubscriptions(sc);
            const baseline = currentCounts(sc, []);
            expect(baseline).toEqual({ dex: sc.ctx.chain.dexes.length, antiRug: 0, newHeads: 1, pairsCovered: true });

            const { after, replaced } = await fiveReconnects(sc, []);
            expect(after).toEqual(Array.from({ length: 5 }, () => ({ ...baseline, live: 1 })));
            for (const p of replaced) {
                const provider = p as { destroyed: boolean; listenerCount(): Promise<number> };
                expect(provider.destroyed).toBe(true);
                expect(await provider.listenerCount()).toBe(0);
            }
            expect(sc.node.subscriptions.filter((s) => s.connection.socket !== currentSocket(sc))).toEqual([]);
            expect(
                ownerOf(sc)
                    .subscribers()
                    .map((s) => [s.kind, s.state, s.attached]),
            ).toEqual([...sc.ctx.chain.dexes.map(() => ['dex', 'active', true]), ['antirug', 'active', true]]);
        },
    );
});

// AC-42 (plan 24-18 Task 3, the dashboard Stop/Start half): on one real in-process boot
// (fixtures/AUD-API-002-restart.ts withRealBoot: the real startMultiChainBot, its real dashboard API
// and login, the Start route running the bot's real onRestart), POST /api/chains/eth/stop, then
// start, then start again. After each step the facts are read on the one live socket.

/** The current socket's counts, the live socket count, and the provider's own listener count. */
async function stepFacts(sc: Scenario, pairs: string[]): Promise<ReturnType<typeof currentCounts> & { live: number; listeners: number }> {
    await settleSubscriptions(sc);
    const provider = sc.ctx.wsProvider as unknown as { listenerCount(): Promise<number> };
    return { ...currentCounts(sc, pairs), live: openSockets(sc).length, listeners: await provider.listenerCount() };
}

/** Stop, Start, Start again through the real routes: the facts after each step and the routes' answers. */
async function stopStartStart(
    sc: Scenario,
    dash: Dashboard,
    cookie: string,
    pairs: string[],
): Promise<{
    stop: unknown;
    start: unknown;
    startAgain: { status: number; body: unknown };
    facts: Array<Awaited<ReturnType<typeof stepFacts>>>;
    subscribesAfterSecondStart: number;
}> {
    const stop = await chainRoute(dash, cookie, 'eth', 'stop');
    const afterStop = await stepFacts(sc, pairs);
    const start = await chainRoute(dash, cookie, 'eth', 'start');
    const afterStart = await stepFacts(sc, pairs);
    const fromCall = sc.node.callLog.length;
    const again = await dash.request('POST', '/api/chains/eth/start', { cookie });
    const afterStartAgain = await stepFacts(sc, pairs);
    return {
        stop,
        start,
        startAgain: { status: again.status, body: again.body },
        facts: [afterStop, afterStart, afterStartAgain],
        subscribesAfterSecondStart: sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_subscribe').length,
    };
}

describe('AC-42 (dashboard Stop/Start half, plan 24-18): Stop, Start and a second Start on the real boot keep every held position armed and leak nothing', () => {
    it(
        '(AC-42 c) two held positions: after Stop both pairs stay subscribed and only the DEX subscriptions are gone; after Start and a second Start the counts equal the boot baseline, on one live socket',
        { timeout: 180_000 },
        async () => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES })) as Scenario<'v2'>;
            deployBootContracts(sc);
            await withRealBoot(
                sc,
                async ({ dash, cookie }) => {
                    await buyAndMine(sc);
                    await waitAntiRugArmed(sc);
                    // A second position: token B launches on sushiswap-v2 after the per-chain snipe cooldown.
                    const b = secondLaunch(sc);
                    await stepFor(31_000);
                    await b.fire();
                    await driveChain(sc, {
                        mode: 'land',
                        until: () => opEntries('antirug.register').length === 2,
                        what: "token B's buy registering with anti-rug",
                    });
                    await settleAntiRugArming(sc, 2);
                    const pairs = [sc.pair, b.pair];
                    // The boot baseline (the Phase 23 ordering-test baseline): one subscription per DEX (3 on
                    // eth), the one anti-rug filter covering both pairs, the owner's newHeads.
                    const baseline = await stepFacts(sc, pairs);
                    expect(sc.ctx.chain.dexes).toHaveLength(3);
                    expect({
                        dex: baseline.dex,
                        antiRug: baseline.antiRug,
                        newHeads: baseline.newHeads,
                        pairsCovered: baseline.pairsCovered,
                        live: baseline.live,
                    }).toEqual({ dex: 3, antiRug: 1, newHeads: 1, pairsCovered: true, live: 1 });

                    const out = await stopStartStart(sc, dash, cookie, pairs);
                    expect(out.stop).toEqual({ ok: true, chain: 'eth', status: 'stopped' });
                    expect(out.start).toEqual({ ok: true, chain: 'eth', status: 'running', warnings: [] });
                    expect(out.startAgain).toEqual({ status: 400, body: { error: 'Chain is already running' } });
                    expect(out.facts).toEqual([
                        // Plan 24-25 (AUD-BUY-058): a DEX listener's factory subscription is the bot's own
                        // eth_subscribe, not an ethers provider listener, so Stop leaves the listener count as it was.
                        { ...baseline, dex: 0 },
                        baseline,
                        baseline,
                    ]);
                    expect(out.subscribesAfterSecondStart).toBe(0);
                    // Both positions stayed registered with anti-rug throughout, and nothing is subscribed on a
                    // socket other than the current one.
                    expect(sc.graph.registry.getRegisteredPositions('eth')).toHaveLength(2);
                    expect(sc.node.subscriptions.filter((s) => s.connection.socket !== currentSocket(sc))).toEqual([]);
                    // Plan 24-25 Task 3 (AUD-BUY-050): the boot registers anti-rug with the owner before the DEX listeners.
                    expect(
                        ownerOf(sc)
                            .subscribers()
                            .map((s) => [s.kind, s.state, s.attached]),
                    ).toEqual([['antirug', 'active', true], ...sc.ctx.chain.dexes.map(() => ['dex', 'active', true])]);
                },
                { armedToken: sc.token },
            );
        },
    );

    it('(AC-42 d) no held position: Stop, Start and a second Start subscribe nothing for positions and leak nothing', { timeout: 120_000 }, async () => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES })) as Scenario<'v2'>;
        deployBootContracts(sc);
        await withRealBoot(sc, async ({ dash, cookie }) => {
            const baseline = await stepFacts(sc, []);
            expect({ dex: baseline.dex, antiRug: baseline.antiRug, newHeads: baseline.newHeads, live: baseline.live }).toEqual({
                dex: sc.ctx.chain.dexes.length,
                antiRug: 0,
                newHeads: 1,
                live: 1,
            });
            const providerBefore = sc.ctx.wsProvider;

            const out = await stopStartStart(sc, dash, cookie, []);
            expect(out.startAgain).toEqual({ status: 400, body: { error: 'Chain is already running' } });
            expect(out.facts).toEqual([{ ...baseline, dex: 0 }, baseline, baseline]);
            expect(out.subscribesAfterSecondStart).toBe(0);
            // The same provider throughout (Stop and Start build none), nothing on another socket.
            expect(sc.ctx.wsProvider).toBe(providerBefore);
            expect(sc.node.subscriptions.filter((s) => s.connection.socket !== currentSocket(sc))).toEqual([]);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
        });
    });
});

describe('AC-43: a rug during a disconnect is handled exactly once after the reconnect (plan 24-19, AUD-ANTIRUG-005)', () => {
    it(
        '(AC-43) a held position whose pair is pulled while the socket is down is sold exactly once after the reconnect, and a second reconnect sells nothing more',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(100) });
            const { node } = sc;
            liveGates(sc, 100);
            const pos = await heldPosition(sc);

            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromSubmit = node.submitted.length;
            node.dropSocket();
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            expect(node.subscriptions.filter((s) => s.kind === 'logs')).toEqual([]);
            await stepUntilTrue(() => opLogged('antirug.ws.reconnected', fromLog), { what: 'the first reconnect', maxSteps: 2_000 });
            await driveFor(sc, () => buyRow(sc)!.status === 'sold', 120_000);
            expect(buyRow(sc)!.status).toBe('sold');
            const sellsAfterFirst = sellsSince(sc, fromSubmit).length;

            // A second reconnect: the gap's rug is not replayed into a second exit.
            const fromSecond = recordedLogs().length;
            node.dropSocket();
            await stepUntilTrue(() => opLogged('antirug.ws.reconnected', fromSecond), { what: 'the second reconnect', maxSteps: 2_000 });
            await driveFor(sc, () => false, 30_000);

            expect({ sellsAfterFirst, sellsAfterSecond: sellsSince(sc, fromSubmit).length }).toEqual({ sellsAfterFirst: 1, sellsAfterSecond: 1 });
            const dispatches = opEntries('antirug.exit.dispatch', fromLog).filter((o) => o.tradeId === pos.tradeId);
            expect(dispatches).toHaveLength(1);
            expect(dispatches[0].rugEventId).toBe(`trade:${pos.tradeId}@${pull.hash.slice(0, 18).toLowerCase()}`);
        },
    );
});
