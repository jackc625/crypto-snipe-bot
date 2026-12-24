// test/realpath/modules/anti-rug/exitTrigger.test.ts
// Phase 28 plan 28-21 (TEST-06, D-07, D-08): triggerAntiRugExit (src/anti-rug/exitTrigger.ts), the bridge from an
// unsafe anti-rug verdict to the sell, on the held position of a real snipe with the real exit engine, exit manager,
// circuit breaker and notifier capture. Rewritten from test/unit/anti-rug/exitTrigger.test.ts, which replaced the
// exit engine, the exit manager and the circuit breaker with fakes and asserted the calls they were given.
//
// Observed: the return value, the transactions the node received, the exit monitor's timer, the alerts, the dashboard
// broadcasts, the anti-rug log lines and the breaker's recorded triggers. Merged: the old breaker-count-on-success case
// and both halves of the broadcast case. Covered by real-path tests (D-09; 28-PRUNE-LIST.md): the tripped breaker
// (test/realpath/characterization/dispatchAntiRugExit.test.ts) and the failed sell still counting toward the breaker
// (test/realpath/modules/exit/antiRugBounded.test.ts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Wallet, ethers } from 'ethers';
import { harnessState } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { liveOverrides } from '../../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { driveChain, heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';

type ExitTriggerModule = typeof import('../../../../src/anti-rug/exitTrigger.ts');
type Evaluation = Parameters<ExitTriggerModule['triggerAntiRugExit']>[5];

// A real snipe, its sale and the cold import of the bot graph.
const EXIT_TIMEOUT_MS = 120_000;

/** The graph's own module instances (the graph loaded them; a dynamic import after it returns the same ones). */
async function exitTrigger(): Promise<ExitTriggerModule> {
    return import('../../../../src/anti-rug/exitTrigger.ts');
}

/** An unsafe V2 verdict with no sell simulation (the reserves fall-back) going to `destination`. */
function unsafe(destination: string): Evaluation {
    return {
        verdict: 'unsafe',
        reason: 'three-signal-trigger',
        signals: { lpRemovedPct: 75, destination, allowlistHit: 'unsafe', sellSimSlippagePct: null, v2ReservePctBelow: 88 },
    };
}

function antiRugUpdates(from: number): Array<Record<string, unknown>> {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'antirug_state_update')
        .map((b) => b.data as Record<string, unknown>);
}

function alertTexts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

function walletSends(sc: Scenario, from: number): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
}

const DESTINATION = new Wallet(ethers.id('realpath.28-21.exitTrigger.destination')).address.toLowerCase();

describe('triggerAntiRugExit on the real path', () => {
    it(
        'dry-run (live execution off): false, nothing signed, the would-have-sold log, the [DRY-RUN] alert with the signals and the would-have-sold broadcast',
        { timeout: EXIT_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(false);
            const pos = await heldPosition(sc);
            const { triggerAntiRugExit } = await exitTrigger();
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = harnessState().broadcasts.length;

            const result = await stepUntil(
                triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: pos.tradeId }, unsafe(DESTINATION)),
            );

            expect(result).toBe(false);
            expect(walletSends(sc, fromSubmit)).toBe(0);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, verdict: 'unsafe' })]);
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([]);
            expect(alertTexts(fromAlert)).toEqual([expect.stringContaining(`*[DRY-RUN] Anti-rug would-have-sold:* \`${sc.token}\``)]);
            expect(alertTexts(fromAlert)[0]).toContain(`Signals: LP removed 75% by ${DESTINATION}; 88% sell-sim/reserves slippage`);
            expect(antiRugUpdates(fromBroadcast)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, state: 'would-have-sold' })]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        "live: the token's exit timers are cleared before anything is signed, the anti-rug sell carries the reason detail and lands, true, the exit-fired broadcast and one breaker success",
        { timeout: EXIT_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(3) });
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
            const pos = await heldPosition(sc);
            const { triggerAntiRugExit } = await exitTrigger();
            const { getRecentTriggers } = await import('../../../../src/anti-rug/circuitBreaker.ts');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = harnessState().broadcasts.length;

            let result: boolean | undefined;
            void triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: pos.tradeId }, unsafe(DESTINATION)).then(
                (v) => (result = v),
            );
            // The dispatch clears the token's timers in its synchronous start, before the sale signs anything.
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
            expect(walletSends(sc, fromSubmit)).toBe(0);
            await driveChain(sc, { mode: 'land', until: () => result !== undefined, what: 'the anti-rug sale' });

            expect(result).toBe(true);
            expect(walletSends(sc, fromSubmit)).toBeGreaterThan(0);
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([
                expect.objectContaining({ tradeId: pos.tradeId, token: sc.token, verdict: 'unsafe' }),
            ]);
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(alertTexts(fromAlert).filter((t) => t.includes(`LP removed 75% by ${DESTINATION}; 88% sell-sim/reserves slippage`)).length).toBeGreaterThan(
                0,
            );
            expect(antiRugUpdates(fromBroadcast)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, state: 'exit-fired', success: true })]);
            expect(getRecentTriggers('eth').map((t) => t.outcome)).toEqual(['exit-fired-success']);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
