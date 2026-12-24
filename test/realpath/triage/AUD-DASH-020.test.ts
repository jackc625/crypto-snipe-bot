// test/realpath/triage/AUD-DASH-020.test.ts
// Phase 24 plan 24-28 Task 6 (OD-65): AUD-DASH-020 (24-REVIEW.md WR-43), Chain Controls opens its own WebSocket, and
// useWebSocket reconnects after unmount, leaking a socket per visit.
//
// The sites: dashboard/src/pages/ChainControls.tsx calls useWebSocket() itself instead of the shared useWs() context:
// a second socket, and a second source of truth for positions, chain statuses and anti-rug health on one page.
// dashboard/src/hooks/useWebSocket.ts's effect cleanup calls close() on the socket, whose onclose then schedules
// connect() three seconds later; with the ref already cleared, connect() opens a new socket. Every visit to Chain
// Controls leaves a socket that reconnects for good (and runs the four REST hydration calls on each reconnect).
//
// The dashboard has no renderer (test/unit/dashboard/pauseBanner.test.ts:5-13), so both are read from the source
// with the TypeScript parser (the one allowed source check):
//   - chaincontrols-own-socket: does ChainControls call useWebSocket(), and does it read useWs()?
//     Correct: no own socket, the shared context. Observed: its own socket, no context.
//   - reconnects-after-unmount: a socket dropped by the network reconnects (the hook's onclose schedules connect());
//     after the unmount nothing reconnects: either onclose checks an unmounted flag before it schedules, or the
//     cleanup detaches onclose before close(). Correct: reconnects after a drop, never after the unmount.
//     Observed: it reconnects after both.
// Since the 24-28 fix, Chain Controls reads useWs(), and the hook's socket is dashboard/src/lib/socketLoop.ts
// startSocketLoop, stopped by the effect cleanup (the pending reconnect cancelled, the socket's handlers detached
// before it is closed). The second claim now drives that loop on the real dashboard server: its real /ws endpoint,
// logged in through the real login, with the ws client as the socket. The socket is cut once without the loop (as a
// network drop: terminate()), then the loop is stopped (the unmount); the clock then runs past three reconnect
// delays. It also checks that the hook opens its socket only through the loop and stops it in its cleanup. Both
// claims are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { startSocketLoop, type LoopSocket } from '../../../dashboard/src/lib/socketLoop.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { callsOf, dashboardSource, importsOf, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { must } from '../../helpers/must.ts';

// The real setImmediate, captured when this module loads (before a scenario installs the fake clock).
const REAL_SET_IMMEDIATE: (cb: () => void) => unknown = globalThis.setImmediate;
const realTurn = (): Promise<void> => new Promise<void>((resolve) => REAL_SET_IMMEDIATE(resolve));

/** Move the fake clock 10 ms per real event-loop turn (a socket is real I/O) until `done` holds or `ms` passed. */
async function turnFor(ms: number, done: () => boolean = () => false): Promise<void> {
    const end = Date.now() + ms;
    while (!done() && Date.now() < end) {
        await vi.advanceTimersByTimeAsync(10);
        await realTurn();
    }
}

describe('AUD-DASH-020: Chain Controls opens its own socket, and the socket reconnects after unmount', () => {
    it('chaincontrols-own-socket: Chain Controls calls useWebSocket() itself instead of the shared useWs() context', (ctx) => {
        const page = dashboardSource('pages/ChainControls.tsx');

        // closes-finding: AUD-DASH-020
        fixedBug(ctx, 'AUD-DASH-020', {
            claim: 'chaincontrols-own-socket',
            correct: { opensOwnSocket: false, readsSharedContext: true },
            actual: { opensOwnSocket: callsOf(page.file, 'useWebSocket').length > 0, readsSharedContext: callsOf(page.file, 'useWs').length > 0 },
        });
    });

    it("reconnects-after-unmount: the hook's onclose schedules a reconnect even after the cleanup closed the socket", { timeout: 120_000 }, async (ctx) => {
        // The hook opens its socket only through the loop, and its effect cleanup stops the loop.
        const hook = dashboardSource('hooks/useWebSocket.ts');
        const loops = callsOf(hook.file, 'startSocketLoop');
        const sockets = nodesUnder(hook.file).filter((n): n is ts.NewExpression => ts.isNewExpression(n) && n.expression.getText() === 'WebSocket');
        const effects = callsOf(hook.file, 'useEffect').filter((e) => callsOf(e, 'startSocketLoop').length > 0);
        const hookUsesLoop =
            importsOf(hook, 'startSocketLoop').includes('../lib/socketLoop') &&
            loops.length === 1 &&
            sockets.length === 1 &&
            must(sockets[0], 'sockets[0]').pos >= must(loops[0], 'loops[0]').pos &&
            must(sockets[0], 'sockets[0]').end <= must(loops[0], 'loops[0]').end &&
            effects.length === 1 &&
            callsOf(must(effects[0], 'effects[0]'), 'stop').length === 1;

        // The loop on the real dashboard server's /ws, logged in.
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { dash, cookie } = await openDashboard(sc);
        const url = `${dash.baseUrl.replace(/^http:/, 'ws:')}/ws`;
        const opened: WsClient[] = [];
        let opens = 0;
        let closes = 0;
        const loop = startSocketLoop({
            open: () => {
                const ws = new WsClient(url, { headers: { cookie } });
                opened.push(ws);
                return ws as unknown as LoopSocket;
            },
            onOpen: () => void (opens += 1),
            onMessage: () => {},
            onClose: () => void (closes += 1),
            reconnectMs: 3000,
            setTimer: (fn, ms) => setTimeout(fn, ms),
            clearTimer: (h) => {
                clearTimeout(h as ReturnType<typeof setTimeout>);
            },
        });
        try {
            await turnFor(10_000, () => opens === 1);
            expect(opens, 'the first socket opened on the real /ws').toBe(1);
            // A drop: the socket is cut under the loop, as the network would.
            must(opened[0], 'opened[0]').terminate();
            await turnFor(10_000, () => opens === 2);
            const reconnectsAfterDrop = closes === 1 && opens === 2 && opened.length === 2;
            // The unmount, then three reconnect delays.
            loop.stop();
            await turnFor(10_000);
            expect(must(opened[1], 'opened[1]').readyState, 'the socket open at the unmount is closed').toBe(WsClient.CLOSED);

            // closes-finding: AUD-DASH-020
            fixedBug(ctx, 'AUD-DASH-020', {
                claim: 'reconnects-after-unmount',
                correct: { reconnectsAfterDrop: true, reconnectsAfterUnmount: false },
                actual: { reconnectsAfterDrop: hookUsesLoop && reconnectsAfterDrop, reconnectsAfterUnmount: !hookUsesLoop || opened.length > 2 },
            });
        } finally {
            loop.stop();
            for (const ws of opened) if (ws.readyState !== WsClient.CLOSED) ws.terminate();
        }
    });
});
