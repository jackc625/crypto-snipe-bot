// test/realpath/triage/AUD-ANTIRUG-031.test.ts
// Phase 24 plan 24-24 Task 3 (D-120): AUD-ANTIRUG-031 (24-REVIEW.md WR-18, S1).
//
// The finding: src/anti-rug/detector.ts advanceCheckpointFromLive moves the processed checkpoint to
// the last live block - 1 on every healthy heartbeat once no gap is open. It never checks that
// anti-rug's own rug-log subscription is live. refreshRugLogSubscription subscribes through ethers'
// provider.on(filter), which (ethers 6.16) resolves before the node has answered: a node that refuses
// the eth_subscribe rejects inside ethers' SocketSubscriber.start, where nothing handles it. So after
// a reconnect whose rug-log subscription the node refused, anti-rug believes it is subscribed: no
// alert, health reads 'connected', and each heartbeat moves the checkpoint over blocks whose rug logs
// nothing reads. After a restart the backfill starts after them, so the blind window is permanent.
//
// How (the reviewer's case, on the real mechanism): a real ETH V2 snipe, bought and armed. Right
// after an exit-monitor poll the fake node closes the socket from its side (dropSocket, 1006); the
// owner reconnects and anti-rug re-subscribes the position on the new socket, and the node refuses
// that rug-log eth_subscribe (and every later one for the pair) with an error. Then the deployer pulls
// 95 percent of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts) and the chain
// runs for 90 s of fake time (blocks every 12 s, three heartbeats).
//   Correct:  one [ANTI-RUG UNPROTECTED] alert, health 'unprotected', and the pull is still read
//             (an HTTP catch-up of the uncovered blocks evaluates it unsafe).
//   Observed before the 24-24 fix: no alert, health 'connected', and the pull is never evaluated.
// Before the fix the refused subscribe rejected inside ethers with no handler (an unhandledRejection);
// this test records unhandled rejections with its own process listener (removed by the harness
// teardown) and, since the fix, asserts there are none. Since the fix the rug-log subscription is an
// eth_subscribe the node must acknowledge, and a heartbeat that finds the positions uncovered alerts
// once, reads the blocks over HTTP and retries; the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { afterExitPoll, driveFor } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';

describe('AUD-ANTIRUG-031: a refused rug-log subscription leaves the checkpoint advancing with nothing subscribed', () => {
    it(
        'refused-resubscribe-silent: after a reconnect whose rug-log eth_subscribe the node refuses, nothing alerts, health reads connected and a liquidity pull is never evaluated',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);

            const rejections: unknown[] = [];
            process.on('unhandledRejection', (reason: unknown) => rejections.push(reason));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            // The node refuses every rug-log eth_subscribe for the pair from here on (the DEX listener's
            // factory subscription and the owner's newHeads are answered).
            const rugSubscribe = (): boolean => {
                const last = node.callLog[node.callLog.length - 1];
                return last?.method === 'eth_subscribe' && JSON.stringify(last.params).toLowerCase().includes(sc.pair.toLowerCase());
            };
            let refusing = true;
            const refusal = node.failNext('eth_subscribe', {
                times: 1_000,
                after: () => refusing && rugSubscribe(),
                error: { code: -32000, message: 'subscription limit reached' },
            });

            await afterExitPoll(sc);
            node.dropSocket();
            await stepUntilTrue(() => opLogged('antirug.ws.reconnected', fromLog) && refusal.fired >= 1, {
                what: 'the reconnect and its refused rug-log subscription',
                maxSteps: 5_000,
            });
            // The reconnect's own backfill ends before the pull is mined.
            await stepFor(5_000);
            await pullLiquidity(sc, { removeBps: 9_500n });
            const pullEvaluated = (): boolean =>
                opEntries('antirug.backfill.unsafe', fromLog).some((o) => o.tradeId === pos.tradeId) ||
                opEntries('antirug.confirm-gate.scheduled', fromLog).length > 0;
            await driveFor(sc, () => false, 90_000);
            const unprotectedAlerts = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => String(a.message).includes('[ANTI-RUG UNPROTECTED]')).length;
            const health = await sc.graph.detector.antiRugHealth(sc.ctx);

            // closes-finding: AUD-ANTIRUG-031
            fixedBug(ctx, 'AUD-ANTIRUG-031', {
                claim: 'refused-resubscribe-silent',
                correct: { unprotectedAlerts: 1, health: 'unprotected', pullEvaluated: true },
                actual: { unprotectedAlerts, health, pullEvaluated: pullEvaluated() },
            });
            // Details: the subscription was retried (refused again), and the pull was read over HTTP.
            expect(refusal.fired).toBeGreaterThanOrEqual(2);
            expect(opEntries('antirug.backfill.unsafe', fromLog).some((o) => o.tradeId === pos.tradeId)).toBe(true);
            // The node answers again and the socket drops once more, so the refused subscriber's provider is
            // destroyed while this test's listener is still installed (before the fix, ethers' stop() of the
            // refused subscriber rejected again there).
            refusing = false;
            node.dropSocket();
            await stepUntilTrue(() => opEntries('antirug.ws.reconnected', fromLog).length >= 2 && subscribedTo(sc, sc.pair), {
                what: 'the second reconnect subscribing the pair',
                maxSteps: 5_000,
            });
            await stepFor(3_000);
            // A refused subscription is handled by the detector: nothing rejects unhandled.
            expect(rejections).toEqual([]);
        },
    );
});
