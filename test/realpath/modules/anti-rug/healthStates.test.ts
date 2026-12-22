// test/realpath/modules/anti-rug/healthStates.test.ts
// Phase 28 plan 28-53 (TEST-10): what the dashboard is told about a chain's rug protection while the WebSocket is not
// up, or not yet carrying every position (src/anti-rug/chainState.ts antiRugHealth, read through the health source the
// health route reads). 'connected' and 'unprotected' after a refused subscription are triage/AUD-ANTIRUG-008 and -031;
// the poll-only chain is httpPollGaps.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts } from '../../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue } from '../../harness/world.ts';
import { alertsSince } from '../exit/exitWorld.ts';
import { armed, registerSecond } from './antiRugWorld.ts';

const TIMEOUT_MS = 120_000;

/** What GET /health shows for the chain. */
async function shown(): Promise<string> {
    const { readAntiRugHealth } = await import('../../../../src/anti-rug/health.ts');
    return readAntiRugHealth('eth');
}

describe('the anti-rug state the dashboard shows', () => {
    it(
        'reads reconnecting while the WebSocket reconnects, disconnected once the 60-second alert was sent, and connected again after the reconnect',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc } = await armed('v2');
            expect(await shown()).toBe('connected');
            const fromAlert = recordedAlerts().length;
            sc.node.refuseSocketOpens(true);
            sc.node.dropSocket();
            await stepFor(5_000, 100);
            expect(await shown()).toBe('reconnecting');
            await stepFor(56_000, 100);
            expect(alertsSince(fromAlert).filter((m) => m.includes('[WS DISCONNECTED >60s]'))).toHaveLength(1);
            expect(await shown()).toBe('disconnected');
            sc.node.refuseSocketOpens(false);
            await stepUntilTrue(() => sc.ctx.wsOwner?.isUp() === true, { what: 'the reconnect', stepMs: 100, maxSteps: 4_000 });
            await stepFor(2_000, 100);
            expect(await shown()).toBe('connected');
        },
    );

    it('reads starting before the first socket opened, and armed-no-positions once it did', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        sc.node.hangSocketOpens(true);
        await restartGraph(sc);
        await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
        expect(sc.ctx.wsOwner?.isUp()).toBe(false);
        expect(await shown()).toBe('starting');
        sc.node.hangSocketOpens(false);
        await stepFor(1_000, 100);
        expect(await shown()).toBe('armed-no-positions');
    });

    it('reads unprotected between the registration of a second position and the subscription that covers it', { timeout: TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const registering = registerSecond(a, 'health');
        // Asked in the same step as the registration, before its subscription replaces the old one.
        const during = a.sc.graph.detector.antiRugHealth(a.sc.ctx);
        expect(await during).toBe('unprotected');
        await stepUntil(registering);
        expect(await shown()).toBe('connected');
    });
});
