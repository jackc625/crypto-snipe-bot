// test/realpath/triage/AUD-TX-033.test.ts
// Phase 24 plan 24-24 Task 4 (D-120): AUD-TX-033 (24-REVIEW.md CR-13, S1).
//
// The finding: src/utils/provider.ts ChainWsOwner gives a socket an opening deadline (RPC_TIMEOUT_MS:
// terminate, count as failed, retry) only in #awaitOpen, which only reconnect attempts use. create()
// (boot: createChainContext -> getWsProvider) builds the first socket and watches it with no timer.
// If that first connect stalls after the TCP accept (the TLS or HTTP-upgrade answer never comes;
// ws has no default handshake timeout), no 'close' ever arrives: no reconnect starts, no lifecycle
// event is emitted, so neither the ">60s disconnected" nor the "RECONNECT FAILED" alert can fire,
// and anti-rug "subscribes" on a provider that never opens. Every position on the chain has no
// rug-log subscription and nothing alerts.
//
// How (the reviewer's case, on the real mechanism): a real ETH V2 snipe, bought and armed, on a
// database file. The fake node stalls every new WebSocket handshake (hangSocketOpens: the socket
// stays CONNECTING), the bot restarts (restartGraph: the real createChainContext builds the chain's
// first socket), the boot's own steps run in order (reconcileBuyIntents, resumeMultiChainMonitoring,
// resumeAntiRugMonitoring) and 20 s of fake time pass (RPC_TIMEOUT_MS is 15 s in test/.env.test).
//   Correct:  the first socket's opening deadline fires (op ws.connect.timeout, initial), the owner
//             is reconnecting, and anti-rug ran its disconnect handling (op antirug.ws.disconnected).
//   Observed: no timeout, no reconnect and no lifecycle event.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world';
import { buyAndMine, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3]) if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
}

describe('AUD-TX-033: the first WebSocket connection has no opening deadline', () => {
    it('stalled-first-handshake-silent: a boot whose first WebSocket handshake stalls gives no timeout, no reconnect and no lifecycle event', { timeout: 90_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        deployLockers(sc);
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);

        sc.node.hangSocketOpens(true);
        const fromLog = recordedLogs().length;
        await restartGraph(sc);
        deployLockers(sc);
        await bootSteps(sc);
        await stepFor(20_000, 50);
        // Setup facts: the restarted bot resumed the position with anti-rug, and its first socket never opened.
        expect(opEntries('antirug.register', fromLog)).toHaveLength(1);
        expect(sc.node.openSocketCount).toBe(0);

        const owner = sc.ctx.wsOwner!;
        knownBug(ctx, 'AUD-TX-033', {
            claim: 'stalled-first-handshake-silent',
            correct: { initialConnectTimeouts: 1, ownerReconnecting: true, antiRugDisconnected: true },
            observed: { initialConnectTimeouts: 0, ownerReconnecting: false, antiRugDisconnected: false },
            actual: {
                initialConnectTimeouts: opEntries('ws.connect.timeout', fromLog).filter((o) => o.initial === true).length,
                ownerReconnecting: owner.reconnecting,
                antiRugDisconnected: opLogged('antirug.ws.disconnected', fromLog),
            },
            expectedPlain: 'A first WebSocket handshake that stalls times out after RPC_TIMEOUT_MS, the owner reconnects, and anti-rug runs its disconnect handling (gap and 60 s alert).',
            actualPlain: 'The stalled first handshake is never timed out: no reconnect, no lifecycle event, no alert, and anti-rug believes it is subscribed.',
        });
    });
});
