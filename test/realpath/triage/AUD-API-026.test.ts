// test/realpath/triage/AUD-API-026.test.ts
// Phase 24 plan 24-28 Task 2 (D-05, OD-54): AUD-API-026 (24-REVIEW.md IN-36), the unauthenticated /health exposes
// the stuck-wallet quarantine and each chain's anti-rug protection state.
//
// The site (src/api/routes/health.ts): GET /health stays unauthenticated for liveness (D-20), but it also returns
// `stuckWallets` (the wallet, the stuck nonce, its transaction hash, the owner op and the reason) and each chain's
// `antiRug` state, which tell anyone who can reach the port when the bot cannot sell (stuck) or is unprotected. The
// default bind is 127.0.0.1, but going-live.md allows 0.0.0.0 behind a proxy.
//
// Proof on the real path: the real dashboard server with the real login and the real auth middleware over node:http,
// on the simulated ETH chain; the wallet carries a stuck mark (the graph's own nonce authority). Measured: what GET
// /health answers with no session, and what GET /api/health/detail answers with no session and with the session.
//   Correct: /health carries neither field (liveness and counts only); /api/health/detail refuses a request with no
//            session (401) and, with the session, carries the stuck mark and each chain's anti-rug state.
//   Observed before the 24-28 fix: /health carries both fields to anyone; there is no detail route (with the
//            session the path answers the dashboard's page, not the fields).
// Since the fix, /health answers liveness and counts only and healthDetailRoutes serves both fields at
// /api/health/detail behind the API's auth middleware: the claim below is a fixedBug. No dashboard page read either
// field from /health (dashboard/src HealthResponse never had them), so no dashboard reader moved.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil } from '../harness/world.ts';
import { openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { STUCK_NONCE, markBlocked } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';

type Body = { stuckWallets?: Array<{ nonce?: number }>; chains?: Array<Record<string, unknown>> } | null;

function asBody(v: unknown): Body {
    return v !== null && typeof v === 'object' ? v : null;
}

describe('AUD-API-026: the unauthenticated /health exposes the stuck-wallet quarantine and the anti-rug state', () => {
    it(
        "health-exposes-quarantine: GET /health with no session answers stuckWallets and each chain's antiRug, and no authenticated detail route has them",
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { dash, cookie } = await openDashboard(sc);
            await markBlocked(sc);

            const health = asBody((await stepUntil(dash.request('GET', '/health', {}))).body);
            const detailNoSession = await stepUntil(dash.request('GET', '/api/health/detail', {}));
            const detail = await stepUntil(dash.request('GET', '/api/health/detail', { cookie }));
            const detailBody = asBody(detail.body);
            const ethRow = (b: Body) => b?.chains?.find((c) => c.name === 'eth') ?? null;

            // closes-finding: AUD-API-026
            fixedBug(ctx, 'AUD-API-026', {
                claim: 'health-exposes-quarantine',
                correct: { healthStuckWallets: false, healthAntiRug: false, detailNoSessionStatus: 401, detailStuckNonces: [STUCK_NONCE], detailAntiRug: true },
                actual: {
                    healthStuckWallets: health !== null && 'stuckWallets' in health,
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    healthAntiRug: ethRow(health) !== null && 'antiRug' in ethRow(health)!,
                    detailNoSessionStatus: detailNoSession.status,
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    detailStuckNonces: Array.isArray(detailBody?.stuckWallets) ? detailBody!.stuckWallets!.map((w) => w.nonce) : null,
                    detailAntiRug: typeof ethRow(detailBody)?.antiRug === 'string',
                },
            });
        },
    );
});
