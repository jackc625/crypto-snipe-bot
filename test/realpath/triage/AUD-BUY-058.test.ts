// test/realpath/triage/AUD-BUY-058.test.ts
// Phase 24 plan 24-25 (D-120): AUD-BUY-058 (registered by the 24-25 slice 2 executor, card OD-6, D-01).
//
// The finding: src/bot.ts dexWsSubscriber (the WebSocket DEX listener, a subscriber of the chain's
// WebSocket owner) attaches with `await factory.on(eventName, listener)` and detaches with
// `await factory.off(...)`. ethers' Contract.on() resolves before the node answers its eth_subscribe,
// and its SocketSubscriber.start() keeps that request with no rejection handler (the cause measured for
// AUD-BUY-054); its stop() chains on the same request again. So a refused factory subscription, or a
// socket destroyed before the node answered it, rejects unhandled; outside a shutdown the bot's process
// backstop turns that into a controlled shutdown, and every position is unmonitored until a restart.
//
// How (on the real mechanism): an ETH V2 scenario; the real startDexListener registers the DEX on the
// chain's real WebSocket owner, which attaches it on the current socket.
//   - refused-factory-subscribe-unhandled: the node refuses the factory eth_subscribe (failNext, a
//     subscription limit); the DEX is then unregistered from the owner (its detach runs). Correct:
//     nothing rejects unhandled, the refusal is logged (dex.ws.subscribe-failed) and alerted
//     ([DEX NOT LISTENING]), and the listener never logs that it is listening.
//   - destroyed-before-answer-unhandled: the bot's shutdown destroys the chain's WebSocket owner (its
//     provider at once) while the factory eth_subscribe is still in ethers' send queue, before the
//     node got it (ethers cancels it: "provider destroyed; cancelled request"). Correct: nothing
//     rejects unhandled, and the listener never logs that it is listening. The node never received
//     the subscription (checked, so the case is the one named).
// The attach is not held until the node answers: startDexListener and the owner's queue go on at once
// (a node that does not answer would hold every re-attach for RPC_TIMEOUT_MS), so the answer is
// judged by the listener itself, not by the owner's ws.attach.failed.
// Observed before the fix: claim 1 two unhandled rejections (ethers' refused eth_subscribe request, again
// at its removal), no dex.ws.subscribe-failed, no alert, and 'Listening for PairCreated events via
// WebSocket' logged; claim 2 one unhandled rejection ('provider destroyed; cancelled request') and the
// listening line logged. Since the fix the listener sends the factory eth_subscribe itself and handles
// every outcome of it (watchFactoryEvents, bounded by RPC_TIMEOUT_MS), logging that it listens only once
// the node acknowledged it; the claims below are fixedBug.
// Unhandled rejections are recorded with this test's own process listener (removed by the harness
// teardown).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';

/** The last call the node received is an eth_subscribe for the scenario DEX's factory logs. */
function factorySubscribeArriving(sc: Scenario): boolean {
    const last = sc.node.callLog[sc.node.callLog.length - 1];
    return last?.method === 'eth_subscribe' && JSON.stringify(last.params).toLowerCase().includes(sc.dex.factoryAddress.toLowerCase());
}

/** eth_subscribe calls for the scenario DEX's factory logs the node received since `from`. */
function factorySubscribeCalls(sc: Scenario, from: number): number {
    const factory = sc.dex.factoryAddress.toLowerCase();
    return sc.node.callLog.slice(from).filter((c) => c.method === 'eth_subscribe' && JSON.stringify(c.params).toLowerCase().includes(factory)).length;
}

describe('AUD-BUY-058: the WebSocket DEX listener subscribes through ethers Contract.on(), whose eth_subscribe rejects unhandled', () => {
    it(
        'refused-factory-subscribe-unhandled: a factory eth_subscribe the node refuses rejects unhandled, is not reported, and the listener reports itself listening',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const owner = sc.ctx.wsOwner;
            if (!owner) throw new Error('the eth scenario has no WebSocket owner');
            const rejections: unknown[] = [];
            process.on('unhandledRejection', (reason: unknown) => rejections.push(reason));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const refusal = sc.node.failNext('eth_subscribe', {
                after: () => factorySubscribeArriving(sc),
                error: { code: -32000, message: 'subscription limit reached' },
            });

            await stepUntil(sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry), { maxSteps: 10_000 });
            await stepUntilTrue(() => refusal.fired >= 1, { what: 'the node refusing the factory eth_subscribe', maxSteps: 5_000 });
            await stepFor(2_000);
            const subscriber = `dex:${sc.dex.name}`;
            // The DEX is removed again (its detach, if the attach returned one, runs).
            await stepUntil(owner.unregister(subscriber), { maxSteps: 5_000 });
            await stepFor(2_000);
            const subscribeFailed = opEntries('dex.ws.subscribe-failed', fromLog).some((o) => o.dex === sc.dex.name);
            const alerted = recordedAlerts()
                .slice(fromAlert)
                .some((a) => String(a.message).includes('[DEX NOT LISTENING]'));
            const listening = recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Listening for PairCreated events via WebSocket');

            // closes-finding: AUD-BUY-058
            fixedBug(ctx, 'AUD-BUY-058', {
                claim: 'refused-factory-subscribe-unhandled',
                correct: { unhandledRejections: 0, subscribeFailed: true, alerted: true, listening: false },
                actual: { unhandledRejections: rejections.length, subscribeFailed, alerted, listening },
            });
        },
    );

    it(
        'destroyed-before-answer-unhandled: a shutdown that destroys the socket before the node got the factory eth_subscribe rejects unhandled, and the listener reports itself listening',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const owner = sc.ctx.wsOwner;
            if (!owner) throw new Error('the eth scenario has no WebSocket owner');
            const rejections: unknown[] = [];
            process.on('unhandledRejection', (reason: unknown) => rejections.push(reason));
            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;

            // The listener's attach queues its eth_subscribe in ethers' send queue, which ethers drains on a
            // 0 ms timer; only microtasks run here, so no timer fires and nothing reaches the node.
            const started = sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
            for (let i = 0; i < 200; i++) await Promise.resolve();
            expect(factorySubscribeCalls(sc, fromCall), 'the node has not received the factory eth_subscribe yet').toBe(0);
            // The bot's shutdown destroys the chain's WebSocket owner, its provider at once.
            const destroyed = owner.destroy();
            await stepUntil(started, { maxSteps: 5_000 });
            await stepUntil(destroyed, { maxSteps: 5_000 });
            await stepFor(2_000);
            expect(factorySubscribeCalls(sc, fromCall), 'the node never received the factory eth_subscribe').toBe(0);
            const listening = recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Listening for PairCreated events via WebSocket');

            // closes-finding: AUD-BUY-058
            fixedBug(ctx, 'AUD-BUY-058', {
                claim: 'destroyed-before-answer-unhandled',
                correct: { unhandledRejections: 0, listening: false },
                actual: { unhandledRejections: rejections.length, listening },
            });
        },
    );
});
