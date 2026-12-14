// test/realpath/triage/AUD-ANTIRUG-026.test.ts
// Phase 24 plan 24-07 (found while designing the AUD-ANTIRUG-008 reconnect-alert claim; registered
// under D-STOP-THE-LINE): AUD-ANTIRUG-026. The anti-rug heartbeat pings a WebSocket that is still
// connecting, and the ws library throws from inside the heartbeat's timer.
//
// The site (src/anti-rug/detector.ts): handleWsClose builds the next provider and at once calls
// startChainAntiRugListener on it, whose setupHeartbeat sets the socket's isAlive true and starts a
// 30 s interval. The interval's first tick sees isAlive true, sets it false and calls
// rawWs.ping(). The ws library's ping() throws synchronously while the socket is CONNECTING
// ("WebSocket is not open: readyState 0 (CONNECTING)", ws/lib/websocket.js ping). So when a
// reconnect's opening handshake has not completed 30 s after it started (an endpoint that accepts
// the TCP connection but stalls the WebSocket upgrade, or on Linux a blackholed endpoint whose TCP
// connect times out only after about two minutes), the throw leaves the timer callback. In the bot
// process that is an uncaughtException: no handler exists for it (the D-01 backstop handles only
// unhandledRejection, src/bot.ts onUnhandledRejection's comment says so), so Node ends the process
// and every position on every chain loses its exit monitor and anti-rug protection until a restart.
// The same reaches the boot socket when startChainAntiRugListener runs before it opened.
//
// Proof on the real path: a real eth context with the anti-rug lifecycle armed (the boot shape, no
// position), the fake node then stalls every new opening handshake (FakeNode.hangSocketOpens, the
// harness model of ws's CONNECTING state; its ping() throws exactly as ws's does) and closes the
// socket from its side; the bot's own reconnect builds the next provider 1 s later. The fake clock
// is then stepped through a bounded window of 45 s. In-process, a throw from a fake-timer callback
// surfaces from the clock step that ran it, so the step is where it is caught and measured.
//
// Fixed by Phase 24 plan 24-07 (OD-11, D-38, D-62): the heartbeat pings, and judges liveness, only an
// OPEN socket, and its timer callback catches its own body, so nothing leaves the timer. The claim's
// `correct` is byte-for-byte the RED test's (f231b3f). At the trigger the test also checks that the
// process-level uncaughtException and unhandledRejection listener counts are the ones it started
// with: nothing the code under test installs catches the throw, so the fix is at the source (AC-19,
// D-63), not a process-level net.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue } from '../harness/world.ts';

/** Step the fake clock through `ms` in `stepMs` steps; return the first error a timer callback threw. */
async function stepCatching(ms: number, stepMs: number): Promise<string | null> {
    for (let t = 0; t < ms; t += stepMs) {
        try {
            await stepFor(stepMs, stepMs);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    }
    return null;
}

describe('AUD-ANTIRUG-026: the anti-rug heartbeat pings only an open socket, so nothing throws out of its timer', () => {
    it(
        'heartbeat-pings-connecting-socket: while the opening handshake of a reconnect is still pending 30 s later, the heartbeat does not ping the connecting socket and nothing throws out of the timer callback',
        { timeout: 120_000 },
        async (ctx) => {
            const uncaughtBefore = process.listenerCount('uncaughtException');
            const rejectionBefore = process.listenerCount('unhandledRejection');
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            await stepFor(1_000);
            // Every new opening handshake stalls; the node closes the live socket from its side.
            sc.node.hangSocketOpens(true);
            sc.node.dropSocket();
            // The bot's reconnect (1 s after the close) builds the next provider; its socket stays
            // CONNECTING. Reached when a socket of the chain exists that never opened.
            await stepUntilTrue(() => recordedLogs().some((l) => l.obj?.op === 'antirug.ws.disconnected'), { what: 'the anti-rug reconnect starting' });
            const thrown = await stepCatching(45_000, 500);
            // AC-19: no process-level handler was added on the way (the source fix carries the safety).
            expect({ uncaught: process.listenerCount('uncaughtException'), rejection: process.listenerCount('unhandledRejection') }).toStrictEqual({
                uncaught: uncaughtBefore,
                rejection: rejectionBefore,
            });

            // closes-finding: AUD-ANTIRUG-026
            fixedBug(ctx, 'AUD-ANTIRUG-026', {
                claim: 'heartbeat-pings-connecting-socket',
                correct: { timerThrewWithin45s: null },
                actual: { timerThrewWithin45s: thrown },
            });

            // Let the stalled handshakes complete and the subscription traffic settle before teardown.
            sc.node.hangSocketOpens(false);
            await stepCatching(5_000, 500);
            expect(sc.node.head).toBeGreaterThanOrEqual(0);
        },
    );
});
