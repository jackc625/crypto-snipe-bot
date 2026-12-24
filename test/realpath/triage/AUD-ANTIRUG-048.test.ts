// test/realpath/triage/AUD-ANTIRUG-048.test.ts
// Phase 28 plan 28-53 (NAC-7): AUD-ANTIRUG-048 (S3). While a chain's WebSocket is down for more than 60 seconds the
// operator gets "[WS DISCONNECTED >60s] ... positions on this chain are UNMONITORED" (src/anti-rug/lifecycle.ts). The
// alert is lost when the socket drops while a rug-log subscription waits for the node's answer:
//   - a registration in progress (src/anti-rug/detector.ts startChainAntiRugListener) gives up its wait after 15 s and
//     then sets the health to 'connected', although the disconnect came meanwhile; the 60-second timer finds
//     'connected' and returns;
//   - a reconnect's re-attach in progress ends the same way, and the owner then reports 'reconnected' for the socket
//     that is already gone (src/infra/providers/wsOwner.ts #finishAttempt), which clears the timer of the new disconnect.
// The [WS RECONNECT FAILED] alert after three refused attempts is not affected, and the dashboard still shows
// 'reconnecting' (antiRugHealth reads the owner).
//
// How, on the real path: a held ETH V2 position; the node holds the answer to the rug-log eth_subscribe, closes the
// socket and refuses new ones; 90 seconds pass.
//   Correct:  one [WS DISCONNECTED >60s] alert.   Observed: none.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { armed, registerSecond, rugSubscribe } from '../modules/anti-rug/antiRugWorld.ts';
import { alertsSince } from '../modules/exit/exitWorld.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';

const TIMEOUT_MS = 120_000;
const EXPECTED = 'The operator is told once that the chain has been without its WebSocket for more than 60 seconds.';
const ACTUAL = 'The operator is not told.';

/** The socket goes and stays away for 90 seconds; how many >60 s alerts were sent. */
async function downFor90s(sc: Scenario): Promise<number> {
    const fromAlert = recordedAlerts().length;
    sc.node.refuseSocketOpens(true);
    sc.node.dropSocket();
    await stepFor(90_000, 100);
    expect(sc.ctx.wsOwner?.reconnecting).toBe(true);
    expect(await sc.graph.detector.antiRugHealth(sc.ctx)).not.toBe('connected');
    return alertsSince(fromAlert).filter((m) => m.includes('[WS DISCONNECTED >60s]')).length;
}

describe('AUD-ANTIRUG-048: the 60-second disconnect alert is lost when the socket drops while a rug-log subscription waits', () => {
    it(
        'lost-during-a-registration: a position registers, the socket drops before the node answers, and 90 seconds without a socket send no alert',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const a = await armed('v2');
            const answer = a.sc.node.hold('eth_subscribe', { after: rugSubscribe(a.sc) });
            void registerSecond(a, 'registration');
            await stepUntilTrue(() => answer.parkedNow === 1, { what: 'the subscription waiting' });
            const alerts = await downFor90s(a.sc);
            knownBug(ctx, 'AUD-ANTIRUG-048', {
                claim: 'lost-during-a-registration',
                correct: { alerts: 1 },
                observed: { alerts: 0 },
                actual: { alerts },
                expectedPlain: EXPECTED,
                actualPlain: ACTUAL,
            });
        },
    );

    it(
        'lost-during-a-reattach: the socket drops again while a reconnect re-subscribes, and 90 seconds without a socket send no alert',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const a = await armed('v2');
            const from = recordedLogs().length;
            const answer = a.sc.node.hold('eth_subscribe', { after: rugSubscribe(a.sc) });
            a.sc.node.dropSocket();
            await stepUntilTrue(() => answer.parkedNow === 1, { what: 'the re-subscription waiting', maxSteps: 4_000 });
            const alerts = await downFor90s(a.sc);
            // Setup fact: the second disconnect came within the 60 s of the first.
            expect(opEntries('antirug.ws.disconnected', from)).toHaveLength(2);
            knownBug(ctx, 'AUD-ANTIRUG-048', {
                claim: 'lost-during-a-reattach',
                correct: { alerts: 1 },
                observed: { alerts: 0 },
                actual: { alerts },
                expectedPlain: EXPECTED,
                actualPlain: ACTUAL,
            });
        },
    );
});
