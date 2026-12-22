// test/realpath/modules/api/antiRug.test.ts
// Phase 28 plan 28-24 (TEST-06, D-07, D-08): the /api/anti-rug routes (src/api/routes/antiRug.ts: the circuit breaker
// reset and the recent trigger events) on the real dashboard server, behind the real login and auth middleware, with
// the real circuit breaker (src/anti-rug/circuitBreaker.ts), its antirug_breaker table and the scenario's chain
// context. Rewritten from test/unit/api/antiRug.test.ts, which mocked the circuit breaker, the database, the positions
// helper, the controls routes, the risk manager and the exit engine, and wrote process.env directly.
//
// The breaker is tripped through its real counter (incrementCircuitBreaker, the call the anti-rug exit makes on every
// dispatch), as test/realpath/triage/AUD-ANTIRUG-010.test.ts does. A reset that fails is a real database fault: a
// trigger on antirug_breaker refuses the reset's write. Observed: the routes' answers, the breaker's state, its
// antirug_breaker row and the cb_reset broadcast. The old file's dashboard source checks (Tests 7 to 13) moved to
// test/unit/dashboard/antiRugPushTypes.test.ts (since 28-33 type-level checks and pushes through the real WebSocketProvider).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { openDashboard } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from '../../triage/fixtures/AUD-BUY-011-dashboard.ts';

const RESET = '/api/anti-rug/circuit-breaker/eth/reset';

type CircuitBreakerModule = typeof import('../../../../src/anti-rug/circuitBreaker.ts');

/** The graph's own circuit breaker module (loadGraph reset the module registry, so this is the instance the graph uses). */
async function breaker(): Promise<CircuitBreakerModule> {
    return import('../../../../src/anti-rug/circuitBreaker.ts');
}

/** The scenario with the real dashboard up and a logged-in session. */
async function dashboard(): Promise<{ sc: Scenario; dash: Awaited<ReturnType<typeof openDashboard>>['dash']; cookie: string }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
    const { dash, cookie } = await openDashboard(sc);
    return { sc, dash, cookie };
}

/** Trip the chain's breaker through the real counter: as many distinct rug events as its threshold. Returns them. */
async function tripBreaker(sc: Scenario): Promise<Array<Record<string, unknown>>> {
    const cb = await breaker();
    const events: Array<Record<string, unknown>> = [];
    for (let i = 0; i < sc.ctx.chain.antiRug.circuitBreakerTriggers; i++) {
        const evt = {
            token: sc.token,
            pair: sc.pair,
            signals: {
                lpRemovedPct: 75,
                destination: sc.wallet.address.toLowerCase(),
                allowlistHit: 'unsafe' as const,
                sellSimSlippagePct: 80,
                v2ReservePctBelow: null,
            },
            outcome: 'exit-fired-success' as const,
            timestamp: Date.now(),
            chain: sc.ctx.chain.name,
            rugEventId: `trade:${i + 1}@0x${String(i + 1).padStart(16, '0')}`,
        };
        cb.incrementCircuitBreaker(sc.ctx, evt);
        events.push(evt);
    }
    expect(cb.isCircuitBreakerTripped('eth'), 'the real counter tripped the breaker').toBe(true);
    return events;
}

function breakerRow(sc: Scenario): { tripped_at: number; reset_at: number | null } | undefined {
    return sc.graph.db.prepare('SELECT tripped_at, reset_at FROM antirug_breaker WHERE chain = ?').get('eth') as
        { tripped_at: number; reset_at: number | null } | undefined;
}

/** The cb_reset broadcasts recorded since `from`. */
function cbResets(from: number): unknown[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'cb_reset')
        .map((b) => b.data);
}

describe('/api/anti-rug routes on the real path', () => {
    it('a chain the bot does not run: the reset and the events read answer 404 Chain not found', { timeout: 60_000 }, async () => {
        const { dash, cookie } = await dashboard();

        const reset = await stepUntil(dash.request('POST', '/api/anti-rug/circuit-breaker/xyz/reset', { cookie }));
        expect(reset).toMatchObject({ status: 404, body: { error: 'Chain not found' } });
        const events = await stepUntil(dash.request('GET', '/api/anti-rug/events/xyz', { cookie }));
        expect(events).toMatchObject({ status: 404, body: { error: 'Chain not found' } });
    });

    it('a reset when the breaker is not tripped answers 409 and changes nothing', { timeout: 60_000 }, async () => {
        const { sc, dash, cookie } = await dashboard();
        const from = harnessState().broadcasts.length;

        const res = await stepUntil(dash.request('POST', RESET, { cookie }));

        expect(res).toMatchObject({ status: 409, body: { error: 'Circuit breaker not currently tripped on this chain' } });
        expect(breakerRow(sc)).toBeUndefined();
        expect(cbResets(from)).toEqual([]);
    });

    it('a reset whose write fails answers 500 Reset failed with the error, and the breaker stays tripped', { timeout: 60_000 }, async () => {
        const { sc, dash, cookie } = await dashboard();
        await tripBreaker(sc);
        sc.graph.db.exec(
            "CREATE TRIGGER csb_28_24_reset_fault BEFORE UPDATE ON antirug_breaker WHEN NEW.reset_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Database locked'); END;",
        );
        const from = harnessState().broadcasts.length;

        const res = await stepUntil(dash.request('POST', RESET, { cookie }));

        expect(res).toMatchObject({ status: 500, body: { error: 'Reset failed: Database locked' } });
        expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(true);
        expect(breakerRow(sc)?.reset_at).toBeNull();
        expect(cbResets(from)).toEqual([]);
    });

    it('GET /events returns the recent triggers the real counter recorded for the chain', { timeout: 60_000 }, async () => {
        const { sc, dash, cookie } = await dashboard();
        const recorded = await tripBreaker(sc);

        const res = await stepUntil(dash.request('GET', '/api/anti-rug/events/eth', { cookie }));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ chain: 'eth', events: recorded });
    });

    // The describe of the old Test 6 named the server mount; the route is reached only through it here.
    it(
        'startApiServer serves the routes at /api/anti-rug behind the auth middleware: no session 401, a session resets the tripped breaker of its context',
        { timeout: 60_000 },
        async () => {
            const { sc, dash, cookie } = await dashboard();
            await tripBreaker(sc);
            const from = harnessState().broadcasts.length;

            // Without a session the request stops at the auth middleware: the breaker is untouched.
            const anonymous = await stepUntil(dash.request('POST', RESET));
            expect(anonymous).toMatchObject({ status: 401, body: { error: 'Unauthorized' } });
            expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(true);

            // With a session it reaches the anti-rug routes, which reset the breaker of the context the server was given.
            const before = Date.now();
            const signedIn = await stepUntil(dash.request('POST', RESET, { cookie }));
            expect(signedIn).toMatchObject({ status: 200, body: { ok: true, chain: 'eth' } });
            expect((await breaker()).isCircuitBreakerTripped('eth')).toBe(false);
            expect(breakerRow(sc)?.reset_at).toBeGreaterThanOrEqual(before);
            expect(cbResets(from)).toEqual([{ chain: 'eth', resetByOperatorTs: breakerRow(sc)?.reset_at }]);
        },
    );
});
