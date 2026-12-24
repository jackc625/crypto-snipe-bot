// test/realpath/modules/anti-rug/circuitBreakerGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the anti-rug circuit breaker (src/anti-rug/circuitBreaker.ts) when the database refuses
// its reads and writes, and the end of its time window. The trip itself and its restore are triage/AUD-ANTIRUG-003 and
// -010.
//
// The triggers are recorded on the loaded graph's own breaker module, as src/anti-rug/exitTrigger.ts records them. A
// failed read or write is SQLite's own error.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import { breaker, liveOverrides } from '../../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { alertsSince } from '../exit/exitWorld.ts';

const TIMEOUT_MS = 60_000;

async function trigger(sc: Scenario, rugEventId: string): Promise<void> {
    const destination = '0x000000000000000000000000000000000000dEaD';
    (await breaker()).incrementCircuitBreaker(sc.ctx, {
        chain: 'eth',
        token: sc.token,
        pair: sc.pair,
        destination,
        signals: { lpRemovedPct: 90, destination, allowlistHit: 'unsafe', sellSimSlippagePct: null, v2ReservePctBelow: 90 },
        outcome: 'exit-fired-failure',
        timestamp: Date.now(),
        rugEventId,
    });
}

const halted = (from: number): string[] => alertsSince(from).filter((m) => m.includes('[ANTI-RUG HALTED]'));

describe('the anti-rug circuit breaker', () => {
    it(
        'the database refuses to save a trip: the breaker still stops the exits, and the alert says a restart would clear it',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(2) });
            sc.graph.db.exec(
                "CREATE TRIGGER csb_test_breaker_fault BEFORE INSERT ON antirug_breaker BEGIN SELECT RAISE(ABORT, 'test: breaker write fault'); END;",
            );
            const from = recordedAlerts().length;
            await trigger(sc, 'rug-1');
            await trigger(sc, 'rug-2');
            await stepFor(100);
            expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(true);
            expect(opEntries('antirug.cb.persist-failed')).toHaveLength(1);
            expect(halted(from)).toHaveLength(1);
            expect(halted(from)[0]).toContain('the trip could not be saved: a restart would clear it');
        },
    );

    it(
        'the saved trips cannot be read at the start: one alert says the halt may not apply; a trigger counted meanwhile stays, and the trip applies as soon as the read works',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(2), db: { file: createTempDbFile() } });
            await trigger(sc, 'rug-1');
            await trigger(sc, 'rug-2');
            await restartGraph(sc);
            const cb = await breaker();
            const from = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            sc.graph.db.exec('ALTER TABLE antirug_breaker RENAME TO csb_test_breaker_away');
            await stepUntil(cb.restoreCircuitBreakers([sc.ctx]));
            expect(alertsSince(from)).toEqual([expect.stringContaining('[ANTI-RUG HALTED?]')]);
            expect(opEntries('antirug.cb.restore-failed', fromLog)).toHaveLength(1);
            await trigger(sc, 'rug-3');
            expect(cb.isCircuitBreakerTripped('eth')).toBe(false);
            sc.graph.db.exec('ALTER TABLE csb_test_breaker_away RENAME TO antirug_breaker');
            expect(cb.isCircuitBreakerTripped('eth')).toBe(true);
            expect(cb.getCircuitBreakerTrip('eth')?.triggers.map((t) => t.rugEventId)).toEqual(['rug-3']);
        },
    );

    it('a counted rug event leaves the time window: the same event counts again, alone, and does not trip the breaker', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(2) });
        await trigger(sc, 'rug-1');
        await stepFor(30 * 60_000, 60_000);
        await trigger(sc, 'rug-1');
        expect(opEntries('antirug.cb.event-already-counted')).toHaveLength(1);
        await stepFor(31 * 60_000, 60_000);
        await trigger(sc, 'rug-1');
        expect(opEntries('antirug.cb.event-already-counted')).toHaveLength(1);
        expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(false);
        await trigger(sc, 'rug-2');
        expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(true);
    });
});
