// test/realpath/triage/AUD-ANTIRUG-010.test.ts
// Phase 24 plan 24-19 Task 9 (card OD-50 / D-43): AUD-ANTIRUG-010, the anti-rug circuit breaker's
// state lives only in module memory (src/anti-rug/circuitBreaker.ts: triggerHistory, trippedChains,
// recentTriggerEvents), so a restart silently clears a trip and its trigger evidence, and the
// protection against a misfiring detector is lost on every restart.
//
// Claim, breaker-trip-cleared-by-restart: eth's breaker is tripped by the real counter
// (incrementCircuitBreaker, the function triggerAntiRugExit calls on every dispatch), as many
// distinct rug events as the configured threshold. The bot then restarts on the same database file
// and the same simulated chain (harness restartGraph) and runs the boot's own steps in order
// (reconcileBuyIntents, resumeMultiChainMonitoring, resumeAntiRugMonitoring). Correct: eth starts
// tripped and one boot alert names it. Today: not tripped, no alert.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world';

const DEAD = '0x000000000000000000000000000000000000dead';
/** Contract code for the anti-rug allowlist entries, so the resume's allowlist check passes as on mainnet. */
const LOCKER_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';

type CircuitBreakerModule = typeof import('../../../src/anti-rug/circuitBreaker');

/** The graph's own circuit breaker module (loadGraph reset the module registry, so this is the instance the graph uses). */
async function breaker(): Promise<CircuitBreakerModule> {
    return import('../../../src/anti-rug/circuitBreaker');
}

function deployLockers(sc: Scenario): void {
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3]) if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, LOCKER_CODE);
}

/** The boot's own steps, in its order (src/bot.ts startMultiChainBot). */
async function bootSteps(sc: Scenario): Promise<void> {
    await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
    await stepFor(3_000);
}

/** Trip `sc`'s chain breaker through the real counter: `threshold` distinct rug events. */
async function tripBreaker(sc: Scenario): Promise<void> {
    const cb = await breaker();
    const threshold = sc.ctx.chain.antiRug.circuitBreakerTriggers;
    for (let i = 0; i < threshold; i++) {
        cb.incrementCircuitBreaker(sc.ctx, {
            token: sc.token,
            pair: sc.pair,
            signals: { lpRemovedPct: 90, destination: sc.wallet.address.toLowerCase(), allowlistHit: 'unsafe', sellSimSlippagePct: null, v2ReservePctBelow: 10 },
            outcome: 'exit-fired-success',
            timestamp: Date.now(),
            chain: sc.ctx.chain.name,
            rugEventId: `trade:${i + 1}@0x${String(i + 1).padStart(16, '0')}`,
        });
    }
    expect(cb.isCircuitBreakerTripped(sc.ctx.chain.name), 'the real counter tripped the breaker').toBe(true);
}

/** Alerts since `from` that name the chain's circuit breaker as still tripped. */
function stillTrippedAlerts(sc: Scenario, from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => String(a.message))
        .filter((m) => /circuit breaker/i.test(m) && m.includes(sc.ctx.chain.name) && /still tripped/i.test(m));
}

describe('AUD-ANTIRUG-010: a restart clears the anti-rug circuit breaker', () => {
    it('breaker-trip-cleared-by-restart: a tripped breaker is not tripped after a restart and no boot alert says it was', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        deployLockers(sc);
        await tripBreaker(sc);

        await restartGraph(sc);
        deployLockers(sc);
        const fromAlert = recordedAlerts().length;
        await bootSteps(sc);
        const cb = await breaker();

        knownBug(ctx, 'AUD-ANTIRUG-010', {
            claim: 'breaker-trip-cleared-by-restart',
            correct: { trippedAfterRestart: true, bootAlerts: 1 },
            observed: { trippedAfterRestart: false, bootAlerts: 0 },
            actual: { trippedAfterRestart: cb.isCircuitBreakerTripped('eth'), bootAlerts: stillTrippedAlerts(sc, fromAlert).length },
            expectedPlain: 'A tripped anti-rug circuit breaker stays tripped across a restart until the operator resets it on the dashboard, and the boot alerts once that the chain is still tripped.',
            actualPlain: 'The breaker state lived only in memory: after the restart eth was not tripped, its trigger evidence was gone, and nothing alerted.',
        });
    });
});
