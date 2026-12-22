// test/realpath/triage/AUD-ANTIRUG-001.test.ts
// Phase 23 plan 23-10 Task 2 (AUDIT-02, AC-12): AUD-ANTIRUG-001 (RC-13), three reconnect paths
// rewrite one shared ctx.wsProvider.
//
// The sites: src/anti-rug/detector.ts handleWsClose (a close handler on the socket for each
// startChainAntiRugListener call) waits 1 s, removeWsProvider(chain), builds its own
// WebSocketProvider, sets ctx.wsProvider and re-subscribes the rug-log filter on it. src/bot.ts
// startDexListener adds one close handler per DEX (handleWsClose for V2, handleWsCloseV3 for V3);
// each builds its own WebSocketProvider after 1 s, writes ctx.wsProvider and re-subscribes its own
// factory listener there. src/utils/provider.ts removeWsProvider destroys only the provider cached
// under the chain name, and none of the loop-built providers is ever cached. The anti-rug
// re-subscribe (startChainAntiRugListener) calls off() for its previous dispatcher and on() for the
// new filter on whatever ctx.wsProvider is at that moment.
//
// Proof on the real path, with the order forced by a real socket drop and fake time (AC-12): a
// real ETH V2 snipe through every DEX listener of the chain (boot step 4 starts uniswap-v2,
// sushiswap-v2 and uniswap-v3, fixtures/AUD-API-002-restart.ts bootListeners), bought and armed
// (exit monitor and anti-rug). The fake node then closes every socket from its side
// (node.dropSocket(), code 1006), as a node restart or a dropped connection would, and the fake
// clock is stepped past the 1 s reconnect delays. Provider facts come from the real objects
// (ctx.wsProvider and its socket) and subscription facts from the fake node's own list, each
// subscription carrying the socket that opened it.
//   - reconnect-leaves-subscription-off-ctx-provider: after one drop the rug-log subscription
//     exists once, but on the anti-rug loop's socket, while ctx.wsProvider ends on the provider of
//     whichever DEX loop wrote last.
//   - second-registration-duplicates-dispatch: a later buy on the chain (token B on sushiswap-v2,
//     fixtures/AUD-TX-003-second-launch.ts) registers through registerAntiRugPosition; its off()
//     runs against ctx.wsProvider, where the old dispatcher never was, and its on() adds a second
//     subscription covering pair A, so one LP transfer on pair A is evaluated twice.
//   - replaced-providers-left-alive: after one drop the providers ctx.wsProvider no longer points at
//     are not destroyed: their sockets stay open on the node.
// Each test asserts its own claim only. The DEX side of the same mechanism (one reconnect loop per
// close handler, a dashboard restart stacking another) is AUD-BUY-008's file; dashboard Stop
// removing the subscription is AUD-API-002's.
//
// Fix signal (D-08): one reconnect owner per chain that rebuilds the provider once and re-attaches
// every consumer on it, destroying what it replaces (card OD-11), reads "looks fixed" on all three
// claims; fix-shaped src mutations, restored.
//
// Fixed by Phase 24 plan 24-07 (cards OD-11 and OD-51, ruling D-38): the chain's WebSocket owner
// (src/utils/provider.ts ChainWsOwner) alone reconnects; the DEX listeners and anti-rug are its
// subscribers, re-attached on the one new provider after each reconnect; the replaced provider is
// destroyed before the next is built; ctx.wsProvider is a getter for the owner's current provider.
// Each claim is now a fixedBug whose correct value is byte-for-byte the RED test's; the details after
// each marker pin the fixed shape (old -> new in the fix commit's body). A fourth claim,
// five-reconnects-one-live-provider, forces five drops in a row within bounded windows.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, parseEther } from 'ethers';
import { FakeWebSocket, type Subscription } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { bootListeners } from './fixtures/AUD-API-002-restart.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { byLength, must } from '../../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
const V2_PAIR = new Interface([
    'function transfer(address to, uint256 value) returns (bool)',
    'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

function covering(sc: Scenario, address: string): Subscription[] {
    return sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase()));
}

function ctxSocket(sc: Scenario): FakeWebSocket | undefined {
    return (sc.ctx.wsProvider as unknown as { websocket?: FakeWebSocket } | null)?.websocket;
}

/** Sockets of the chain's WebSocket URL that are still open on the node side. */
function openSockets(sc: Scenario): FakeWebSocket[] {
    return FakeWebSocket.instances.filter((w) => w.url === sc.ctx.chain.wsRpcUrl && w.readyState === FakeWebSocket.OPEN);
}

/** A bought, armed ETH V2 position, with every DEX listener started as boot does. */
async function armedPosition(sc: Scenario<'v2'>): Promise<number> {
    await bootListeners(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
    expect(buyRow(sc)?.status).toBe('pending');
    return must(buyRow(sc), 'buyRow(sc)').id;
}

/**
 * The fake node closes every socket from its side; step past the 1 s reconnect delays until the
 * chain's WebSocket is attached again, then stay settled.
 *
 * The wait is on the outcome every reconnect shape must reach, never on per-loop log text (review
 * CR-01): the dropped socket is gone, a new socket of the chain is open, the node holds a rug-log
 * subscription covering the pair, and every DEX factory is subscribed again. Today four loops reach
 * that state (the anti-rug loop and one per DEX close handler); the recommended fix (one reconnect
 * owner per chain, card OD-11) reaches it with one loop and one reconnect line, and the same wait
 * returns for both, so a correct fix reads "looks fixed" instead of stalling here.
 */
async function dropAndReconnect(sc: Scenario): Promise<void> {
    expect(openSockets(sc)).toHaveLength(1);
    const dropped = must(openSockets(sc)[0], 'dropped');
    sc.node.dropSocket();
    const reattached = (): boolean =>
        dropped.readyState === FakeWebSocket.CLOSED &&
        FakeWebSocket.instances.some((w) => w !== dropped && w.url === sc.ctx.chain.wsRpcUrl && w.readyState === FakeWebSocket.OPEN) &&
        covering(sc, sc.pair).length >= 1 &&
        sc.ctx.chain.dexes.every((d) =>
            sc.node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(d.factoryAddress.toLowerCase())),
        );
    await stepUntilTrue(reattached, { what: 'the chain WebSocket re-attached after the drop (rug-log filter and every DEX factory)', maxSteps: 2_000 });
    // Let the re-subscriptions and the anti-rug backfill reach the node, then stay settled.
    await stepFor(5_000);
}

/** An LP-token transfer of `pair` to `locker`, signed by an LP holder and mined with its Transfer log. */
function lpTransfer(sc: Scenario): (pair: string, locker: string) => Promise<void> {
    const holder = new Wallet(ethers.id('realpath.aud-antirug-001.lp-holder'));
    sc.node.setBalance(holder.address, parseEther('1'));
    return async (pair: string, locker: string): Promise<void> => {
        const raw = await holder.signTransaction({
            chainId: 1,
            nonce: sc.node.minedCount(holder.address),
            to: pair,
            value: 0n,
            gasLimit: 80_000n,
            type: 2,
            maxFeePerGas: 60_000_000_000n,
            maxPriorityFeePerGas: 1_000_000_000n,
            data: V2_PAIR.encodeFunctionData('transfer', [locker, 1_000n]),
        });
        const hash = sc.node.addForeignTransaction(raw);
        const log = V2_PAIR.encodeEventLog('Transfer', [holder.address, locker, 1_000n]);
        sc.node.mine({ include: [hash], logs: [{ address: pair, topics: log.topics, data: log.data, transactionHash: hash }] });
    };
}

/** The evaluations of trade `tradeId` for a transfer to `destination`, logged since `from`. */
function evaluations(tradeId: number, destination: string, from: number): number {
    return opEntries('antirug.allowlist-hit', from).filter((o) => o.tradeId === tradeId && String(o.destination).toLowerCase() === destination.toLowerCase())
        .length;
}

describe('AUD-ANTIRUG-001: the anti-rug reconnect and the DEX reconnect loops each rewrite ctx.wsProvider', () => {
    it('reconnect-leaves-subscription-off-ctx-provider: after one socket drop the rug-log subscription exists once but on the anti-rug loop socket, while ctx.wsProvider ends on a DEX loop provider', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await armedPosition(sc);
        expect(covering(sc, sc.pair).map((s) => s.connection.socket)).toEqual([ctxSocket(sc)]);
        await dropAndReconnect(sc);
        // Typed by length, so the proof's subs[0] after its length check reads no unchecked index (its text is fixed).
        const subs = byLength(covering(sc, sc.pair));

        // closes-finding: AUD-ANTIRUG-001
        fixedBug(ctx, 'AUD-ANTIRUG-001', {
            claim: 'reconnect-leaves-subscription-off-ctx-provider',
            correct: { rugLogSubscriptions: 1, onCtxWsProvider: true },
            actual: { rugLogSubscriptions: subs.length, onCtxWsProvider: subs.length === 1 && subs[0].connection.socket === ctxSocket(sc) },
        });
        // The fixed shape, after the marker (was: the provider ctx.wsProvider held carried one DEX
        // factory subscription only, the rug-log filter sat on the anti-rug loop's socket). Now the one
        // provider ctx.wsProvider holds carries the rug-log subscription, every DEX factory
        // subscription and the owner's newHeads health subscription, and it is the only open socket.
        const onCtx = sc.node.subscriptions.filter((s) => s.connection.socket === ctxSocket(sc));
        expect(onCtx.filter((s) => s.kind === 'logs')).toHaveLength(1 + sc.ctx.chain.dexes.length);
        expect(sc.ctx.chain.dexes.every((d) => onCtx.some((s) => JSON.stringify(s.filter).toLowerCase().includes(d.factoryAddress.toLowerCase())))).toBe(true);
        expect(onCtx.filter((s) => s.kind === 'newHeads')).toHaveLength(1);
        expect(openSockets(sc)).toEqual([ctxSocket(sc)]);
        expect(opEntries('antirug.ws.reconnected')).toHaveLength(1);
        expect(opEntries('antirug.listener.subscribed').length).toBe(2);
    });

    it('second-registration-duplicates-dispatch: after one drop, the next buy on the chain adds a second rug-log subscription for the earlier position, so one LP transfer on its pair is evaluated twice', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const tradeA = await armedPosition(sc);
        const b = secondLaunch(sc);
        await dropAndReconnect(sc);
        expect(covering(sc, sc.pair)).toHaveLength(1);

        // Token B launches on sushiswap-v2 once the per-chain snipe cooldown (30 s) has passed; its
        // listener (on its own reconnect provider) buys it, and the buy registers B with anti-rug.
        await stepFor(31_000);
        await b.fire();
        await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length === 2, what: "token B's buy registering with anti-rug" });
        await settleAntiRugArming(sc, 2);
        await stepFor(5_000);

        // One LP transfer on pair A, to an allowlisted locker: the cheapest verdict the evaluator logs.
        const locker = must(
            sc.ctx.chain.antiRug.allowlistV2.map((e) => e.address).find((a) => a.toLowerCase() !== DEAD),
            'sc.ctx.chain.antiRug.allowlistV2.map((e) => e.address).find((a) => a.toLowerCase() !== DEAD)',
        );
        const from = recordedLogs().length;
        await lpTransfer(sc)(sc.pair, locker);
        await stepFor(3_000);
        const subs = covering(sc, sc.pair);

        // closes-finding: AUD-ANTIRUG-001
        fixedBug(ctx, 'AUD-ANTIRUG-001', {
            claim: 'second-registration-duplicates-dispatch',
            correct: { rugLogSubscriptionsForPairA: 1, evaluationsOfOneLog: 1 },
            actual: { rugLogSubscriptionsForPairA: subs.length, evaluationsOfOneLog: evaluations(tradeA, locker, from) },
        });
        // The fixed shape, after the marker (was: two subscriptions on different sockets, the old one
        // with pair A alone and the new one on ctx.wsProvider with both pairs). Now the one
        // subscription covering pair A is on ctx.wsProvider's socket and covers pair B too.
        expect(new Set(subs.map((s) => s.connection.socket)).size).toBe(1);
        const onCtx = subs.filter((s) => s.connection.socket === ctxSocket(sc));
        expect(onCtx).toHaveLength(1);
        expect(JSON.stringify(must(onCtx[0], 'onCtx[0]').filter).toLowerCase()).toContain(b.pair.toLowerCase());
        expect(subs.filter((s) => s.connection.socket !== ctxSocket(sc))).toEqual([]);
    });

    it('replaced-providers-left-alive: after one socket drop, the providers ctx.wsProvider no longer points at are not destroyed and their sockets stay open', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await armedPosition(sc);
        const original = ctxSocket(sc);
        await dropAndReconnect(sc);
        const replacedOpen = openSockets(sc).filter((w) => w !== ctxSocket(sc));

        // closes-finding: AUD-ANTIRUG-001
        fixedBug(ctx, 'AUD-ANTIRUG-001', {
            claim: 'replaced-providers-left-alive',
            correct: { replacedProvidersStillOpen: 0 },
            actual: { replacedProvidersStillOpen: replacedOpen.length },
        });
        // The fixed shape, after the marker: the dropped socket is closed (kept), and (was: the
        // replaced providers still carried live subscriptions, the anti-rug filter among them) the
        // only open socket is ctx.wsProvider's, which holds the rug-log subscription; the node holds
        // no subscription on any other socket.
        expect(original?.readyState).toBe(FakeWebSocket.CLOSED);
        expect(openSockets(sc)).toEqual([ctxSocket(sc)]);
        expect(covering(sc, sc.pair).map((s) => s.connection.socket)).toEqual([ctxSocket(sc)]);
        expect(sc.node.subscriptions.filter((s) => s.connection.socket !== ctxSocket(sc))).toEqual([]);
    });

    it(
        'five-reconnects-one-live-provider: five socket drops in a row, each observed for a bounded 10 s window, leave one live provider each time with the DEX and rug-log subscriptions re-sent on it and no subscription on a replaced socket',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await armedPosition(sc);
            await settleAntiRugArming(sc, 1);
            const liveProvidersAfterEach: number[] = [];
            const resubscribedAfterEach: boolean[] = [];
            let subscribeOnDestroyedSocket = 0;
            for (let i = 0; i < 5; i++) {
                const replaced = openSockets(sc);
                sc.node.dropSocket();
                // A bounded window (never a wait on the outcome): the owner's first attempt is due within
                // 1 s; ten seconds leave room for the re-attach and the anti-rug backfill. With the old
                // loops each drop builds one provider per close handler, so the claim fails on its label.
                await stepFor(10_000);
                const current = ctxSocket(sc);
                liveProvidersAfterEach.push(openSockets(sc).length);
                const onCurrent = sc.node.subscriptions.filter((s) => s.kind === 'logs' && s.connection.socket === current);
                const dexResent = sc.ctx.chain.dexes.every((d) =>
                    onCurrent.some((s) => JSON.stringify(s.filter).toLowerCase().includes(d.factoryAddress.toLowerCase())),
                );
                const rugResent = onCurrent.some((s) => JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase()));
                resubscribedAfterEach.push(dexResent && rugResent && !replaced.includes(current as FakeWebSocket));
                // Subscriptions the node holds on a socket that is not the chain's current one: a
                // replaced provider still subscribing (none once every replaced provider is destroyed).
                subscribeOnDestroyedSocket += sc.node.subscriptions.filter((s) => s.connection.socket !== current).length;
            }

            // closes-finding: AUD-ANTIRUG-001
            fixedBug(ctx, 'AUD-ANTIRUG-001', {
                claim: 'five-reconnects-one-live-provider',
                correct: { liveProvidersAfterEach: [1, 1, 1, 1, 1], resubscribedAfterEach: [true, true, true, true, true], subscribeOnDestroyedSocket: 0 },
                actual: { liveProvidersAfterEach, resubscribedAfterEach, subscribeOnDestroyedSocket },
            });
            // Each drop was one reconnect of the owner (one antirug.ws.reconnected per drop).
            expect(opEntries('antirug.ws.reconnected')).toHaveLength(5);
            await stepFor(5_000);
        },
    );
});
