// test/integration/api/health.test.ts
// Health endpoint tests: 200 ok when connected, 503 degraded when disconnected.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import { createMockChainContext, createDisconnectedChainContext } from '../../fixtures/api.fixtures.ts';
import { initForTest } from '../../rails/initSetup.ts';

// Mock db module to avoid SQLite initialization in tests
vi.mock('../../../src/infra/db/index.ts', () => ({
    getOpenPositionCount: { get: () => ({ count: 3 }) },
    getTotalExposure: { get: () => ({ total: 0.15 }) },
    getPnL: () => [{ realized_pnl: 0.05 }, { realized_pnl: -0.02 }],
}));

// Mock riskManager
// Plan 24-28 Task 3 (AUD-API-025, AUD-API-027): the 24 h P&L is the sell-side events of the window (pnlEvents),
// per native currency (nativeCurrencyOf).
vi.mock('../../../src/risk/riskManager.ts', () => ({
    getPortfolioExposure: () => ({ total: 0.15, byChain: { eth: 0.15 }, byCurrency: { ETH: 0.15 } }),
    pnlEvents: () => [
        { sellTime: 1, sellId: 1, chain: 'eth', token: '0xa', action: 'sell', pnlWei: 50_000_000_000_000_000n },
        { sellTime: 2, sellId: 2, chain: 'eth', token: '0xb', action: 'sell', pnlWei: -20_000_000_000_000_000n },
    ],
    nativeCurrencyOf: (chain: string) => (chain === 'bsc' ? 'BNB' : 'ETH'),
}));

// Dynamic import after mocks
const { healthRoutes, healthDetailRoutes } = await import('../../../src/api/routes/health.ts');
const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
await initForTest();

/**
 * Helper: create an Express app with healthRoutes mounted,
 * then use Node's built-in http to make a request.
 */
async function requestHealth(app: express.Express, path = '/health'): Promise<{ status: number; body: Record<string, unknown> }> {
    const http = await import('http');
    return new Promise((resolve, reject) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address() as { port: number };
            const req = http.request({ hostname: '127.0.0.1', port: addr.port, path, method: 'GET' }, (res) => {
                let data = '';
                res.on('data', (chunk: Buffer) => {
                    data += chunk;
                });
                res.on('end', () => {
                    server.close();
                    resolve({ status: res.statusCode!, body: JSON.parse(data) });
                });
            });
            req.on('error', (err) => {
                server.close();
                reject(err);
            });
            req.end();
        });
    });
}

describe('GET /health', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 200 with status ok when chain connected', async () => {
        const ctx = createMockChainContext();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.status).toBe('ok');
        expect(body).toHaveProperty('version');
        expect(typeof body.version).toBe('string');
        expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
        expect((body.chains as Array<Record<string, unknown>>)[0].connected).toBe(true);
        expect((body.positions as Record<string, unknown>).open).toBeTypeOf('number');
        expect(body.positions).toEqual({ open: 3, totalExposureByCurrency: { ETH: 0.15 }, dailyPnLByCurrency: { ETH: 0.03 } });
        expect(body.uptime).toBeTypeOf('number');
    });

    it('returns 503 when chain disconnected', async () => {
        const ctx = createDisconnectedChainContext();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(503);
        expect(body.status).toBe('degraded');
    });

    it('returns chain details', async () => {
        const ctx = createMockChainContext();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        const chains = body.chains as Array<Record<string, unknown>>;
        expect(chains[0].name).toBe('eth');
        expect(chains[0].latestBlock).toBe(12345678);
    });

    // D-19: Telegram status tests
    it('includes telegramConnected: true when getter reports connected', async () => {
        const ctx = createMockChainContext();
        const getTelegramStatus = () => ({ connected: true, error: null });
        const app = express();
        app.use('/health', healthRoutes([ctx], getTelegramStatus));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(true);
        expect(body.telegramError).toBeNull();
    });

    it('includes telegramConnected: false when getter reports not configured', async () => {
        const ctx = createMockChainContext();
        const getTelegramStatus = () => ({ connected: false, error: 'Not configured' });
        const app = express();
        app.use('/health', healthRoutes([ctx], getTelegramStatus));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(false);
        expect(body.telegramError).toBe('Not configured');
    });

    it('defaults telegramConnected to false when no getter provided', async () => {
        const ctx = createMockChainContext();
        const app = express();
        // No getTelegramStatus parameter
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Phase 17 / DEBT-05 retroactive harm-prevention block.
// Phase 8 DASH/MON: /health body.version emits the package.json version field
// (INT-HEALTH-VERSION closure from v6.16-MILESTONE-AUDIT.md line 167).
// ---------------------------------------------------------------------------

describe('Phase 8 harm-prevention: DASH/MON /health emits version from package.json (INT-HEALTH-VERSION closure)', () => {
    it('GET /health response body.version equals package.json version field exactly', async () => {
        const fs = await import('fs');
        const path = await import('path');
        const pkgPath = path.resolve(process.cwd(), 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version: string };

        const ctx = createMockChainContext();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        // D-04 observable effect 1: 200 OK
        expect(status).toBe(200);
        // D-04 observable effect 2: version field present and string-typed
        expect(typeof body.version).toBe('string');
        // D-04 observable effect 3: dynamic equality with package.json (MATERIALLY STRONGER than the existing semver-only check at lines 57-72;
        // semver regex passes against any '1.0.0'-shaped string, but `.toBe(pkg.version)` falsifies if pkg.version → body.version flow breaks).
        expect(body.version).toBe(pkg.version);
        // D-04 observable effect 4: still semver-shaped (regression guard against non-semver string sneaking in)
        expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    });

    // Plan 24-12 (AUD-TX-002, D-05; review L289@0b6e6a0): the quarantine of a ceiling-blocked wallet is visible.
    // Plan 24-28 Task 2 (AUD-API-026, IN-36): at the authenticated GET /api/health/detail (healthDetailRoutes), never on
    // the unauthenticated /health.
    it('reports stuckWallets: [] when no wallet is stuck, and a marked wallet until its mark is cleared', async () => {
        const app = express();
        app.use('/health', healthRoutes([createMockChainContext()]));
        app.use('/api/health', healthDetailRoutes([createMockChainContext()]));
        const requestDetail = () => requestHealth(app, '/api/health/detail');
        expect((await requestDetail()).body.stuckWallets).toEqual([]);
        nonceAuthority.markWalletStuck('eth', '0xAbC0000000000000000000000000000000000001', {
            nonce: 7,
            hash: '0x' + '11'.repeat(32),
            since: 1_700_000_000_000,
            reason: 'test',
            ownerOp: 'test',
            takeoverBlocked: false,
        });
        try {
            expect((await requestDetail()).body.stuckWallets).toEqual([
                {
                    chain: 'eth',
                    wallet: '0xabc0000000000000000000000000000000000001',
                    nonce: 7,
                    hash: '0x' + '11'.repeat(32),
                    since: 1_700_000_000_000,
                    reason: 'test',
                    ownerOp: 'test',
                    takeoverBlocked: false,
                },
            ]);
            expect('stuckWallets' in (await requestHealth(app)).body).toBe(false);
        } finally {
            nonceAuthority.clearWalletStuck('eth', '0xabc0000000000000000000000000000000000001');
        }
        expect((await requestDetail()).body.stuckWallets).toEqual([]);
    });
});
