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
//
// Nothing here starts a server or touches the chain. Only the harness mocks are in use (harness/setup.ts).

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { callsOf, dashboardSource, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source';

describe('AUD-DASH-020: Chain Controls opens its own socket, and the socket reconnects after unmount', () => {
    it('chaincontrols-own-socket: Chain Controls calls useWebSocket() itself instead of the shared useWs() context', (ctx) => {
        const page = dashboardSource('pages/ChainControls.tsx');

        knownBug(ctx, 'AUD-DASH-020', {
            claim: 'chaincontrols-own-socket',
            correct: { opensOwnSocket: false, readsSharedContext: true },
            observed: { opensOwnSocket: true, readsSharedContext: false },
            actual: { opensOwnSocket: callsOf(page.file, 'useWebSocket').length > 0, readsSharedContext: callsOf(page.file, 'useWs').length > 0 },
            expectedPlain: 'Chain Controls reads the one shared dashboard socket (useWs)',
            actualPlain: 'Chain Controls opens a second socket of its own on every visit',
        });
    });

    it('reconnects-after-unmount: the hook\'s onclose schedules a reconnect even after the cleanup closed the socket', (ctx) => {
        const hook = dashboardSource('hooks/useWebSocket.ts');
        const connect = variableInit(hook, 'connect');
        expect(connect, 'useWebSocket connect').not.toBeNull();
        // ws.onclose = () => { ... setTimeout(() => connect(), ...) ... }
        const onclose = nodesUnder(connect!).find(
            (n): n is ts.BinaryExpression => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'onclose',
        );
        expect(onclose, 'the socket onclose handler').toBeDefined();
        const timers = callsOf(onclose!.right, 'setTimeout');
        const reconnectsAfterDrop = timers.some((t) => callsOf(t, 'connect').length > 0);
        // A guard on an unmounted flag inside onclose, before its reconnect.
        const guarded = nodesUnder(onclose!.right).some((n) => ts.isIfStatement(n) && /unmounted/i.test(n.expression.getText()));
        // The effect cleanup: does it set onclose to null (detach) before it closes the socket?
        const cleanupDetaches = callsOf(hook.file, 'useEffect').some((e) =>
            nodesUnder(e).some((n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\.onclose$/.test(n.left.getText()) && n.right.kind === ts.SyntaxKind.NullKeyword),
        );

        knownBug(ctx, 'AUD-DASH-020', {
            claim: 'reconnects-after-unmount',
            correct: { reconnectsAfterDrop: true, reconnectsAfterUnmount: false },
            observed: { reconnectsAfterDrop: true, reconnectsAfterUnmount: true },
            actual: { reconnectsAfterDrop, reconnectsAfterUnmount: reconnectsAfterDrop && !guarded && !cleanupDetaches },
            expectedPlain: 'A dropped socket reconnects, but leaving the page closes it for good',
            actualPlain: 'Leaving the page closes the socket and its onclose opens a new one three seconds later, which then reconnects for good',
        });
    });
});
