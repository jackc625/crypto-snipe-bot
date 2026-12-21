// test/integration/api/risk.test.ts
// Tests for GET /api/risk/exposure, /pnl, /limits endpoints.
// Verifies portfolio exposure, cumulative P&L, and risk limit utilization.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { riskRoutes } from '../../../src/api/routes/risk.ts';

// Mock riskManager. Plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): the cost-basis formulas (the P&L
// series events, the daily loss) are the risk manager's; the route sums and shows them in ETH.
vi.mock('../../../src/risk/riskManager.ts', () => ({
    getPortfolioExposure: vi.fn(),
    // Plan 24-09 Task 2 (AUD-API-003, OD-25, D-20): the route asks the risk manager for the limits.
    // Plan 24-09 Task 12 (AUD-API-017, D-21): it also answers each requested chain's daily loss.
    getRiskLimits: vi.fn(() => ({
        maxOpenPositions: 10,
        maxTotalExposure: 10,
        dailyLossPct: 10,
        snipeCooldownMs: 30000,
        maxPositionSize: null,
        dailyLoss: {},
    })),
    pnlEvents: vi.fn(),
}));

// Mock db module (the open-position count).
vi.mock('../../../src/infra/db/index.ts', () => ({
    getPnL: vi.fn(),
    getOpenPositionCount: { get: vi.fn() },
}));

import { getPortfolioExposure, getRiskLimits, pnlEvents } from '../../../src/risk/riskManager.ts';
import { parseEther } from 'ethers';
import { getOpenPositionCount } from '../../../src/infra/db/index.ts';

// Helper to create test app with risk routes
function createTestApp() {
    const app = express();
    const mockContexts = [
        {
            chain: { name: 'eth', displayName: '[ETH]', chainId: 1, enabled: true, maxCapital: '5.0' },
            httpProvider: {},
            wsProvider: null,
            wallet: {},
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() },
        },
        {
            chain: { name: 'bsc', displayName: '[BSC]', chainId: 56, enabled: true, maxCapital: '5.0' },
            httpProvider: {},
            wsProvider: null,
            wallet: {},
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() },
        },
    ] as any[];
    app.use('/', riskRoutes(mockContexts));
    return app;
}

// Simple HTTP request helper
async function request(app: express.Express, path: string) {
    return new Promise<{ status: number; body: any; headers: Record<string, string> }>((resolve) => {
        const http = require('http');
        const server = app.listen(0, '127.0.0.1', () => {
            const addr = server.address() as { port: number };
            http.get(`http://127.0.0.1:${addr.port}${path}`, (res: any) => {
                let data = '';
                res.on('data', (chunk: string) => (data += chunk));
                res.on('end', () => {
                    server.close();
                    resolve({
                        status: res.statusCode,
                        body: JSON.parse(data),
                        headers: res.headers,
                    });
                });
            });
        });
    });
}

describe('GET /api/risk/exposure', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // Plan 24-28 Task 3 (AUD-API-027, 24-REVIEW.md IN-38, D-21): the old case "returns total and byChain exposure"
    // pinned the mixed-currency `total`; its counterpart: by chain and by currency, no total.
    it('returns byChain and byCurrency exposure, and no total adding ETH and BNB', async () => {
        (getPortfolioExposure as ReturnType<typeof vi.fn>).mockReturnValue({
            total: 2.5,
            byChain: { eth: 1.5, bsc: 1.0 },
            byCurrency: { ETH: 1.5, BNB: 1.0 },
        });

        const app = createTestApp();
        const res = await request(app, '/exposure');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ byChain: { eth: 1.5, bsc: 1.0 }, byCurrency: { ETH: 1.5, BNB: 1.0 } });
    });

    it('returns zero exposure when no positions', async () => {
        (getPortfolioExposure as ReturnType<typeof vi.fn>).mockReturnValue({
            total: 0,
            byChain: {},
            byCurrency: {},
        });

        const app = createTestApp();
        const res = await request(app, '/exposure');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ byChain: {}, byCurrency: {} });
    });
});

describe('GET /api/risk/pnl', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns cumulative data points from per-event sell data (D-07)', async () => {
        // Each event's cost-basis P&L in wei, as the risk manager's positionCostShares charges it (plan
        // 24-09 Task 9): a half-position partial of 0xa (0.03 - 0.025 cost share - 0.0005 buy-gas share -
        // 0.001 gas = 0.0035), the closing sell of 0xa (0.04 - 0.025 - 0.0005 - 0.001 = 0.0135), and a
        // whole-position sell of 0xb (0.15 - 0.05 - 0.001 - 0.001 = 0.098).
        (pnlEvents as ReturnType<typeof vi.fn>).mockReturnValue([
            { sellTime: 1700002000, sellId: 2, token: '0xa', chain: 'eth', action: 'partial_sell', pnlWei: parseEther('0.0035') },
            { sellTime: 1700003000, sellId: 3, token: '0xa', chain: 'eth', action: 'sell', pnlWei: parseEther('0.0135') },
            { sellTime: 1700005000, sellId: 5, token: '0xb', chain: 'bsc', action: 'sell', pnlWei: parseEther('0.098') },
        ]);

        const app = createTestApp();
        const res = await request(app, '/pnl?range=7d');

        expect(res.status).toBe(200);
        // Plan 24-28 (AUD-API-033, D-21): one running series per native currency. The old pin added the bsc event to
        // the eth events' line (0.0035, 0.017, 0.115: ETH plus BNB); each currency now runs on its own: ETH 0.0035
        // then + 0.0135, BNB 0.098.
        expect(res.body.dataPoints).toBeUndefined();
        expect(res.body.seriesByCurrency).toEqual({
            ETH: [
                { time: 1700002000, value: 0.0035 },
                { time: 1700003000, value: 0.017 },
            ],
            BNB: [{ time: 1700005000, value: 0.098 }],
        });
    });

    it('defaults to 7d range', async () => {
        (pnlEvents as ReturnType<typeof vi.fn>).mockReturnValue([]);

        const app = createTestApp();
        const res = await request(app, '/pnl');

        expect(res.status).toBe(200);
        expect(res.body.range).toBe('7d');
        // Check that pnlEvents was called with fromTimestamp approximately 7 days ago
        expect(pnlEvents).toHaveBeenCalledTimes(1);
        const callArg = (pnlEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
        const now = Math.floor(Date.now() / 1000);
        const sevenDaysAgo = now - 604800;
        expect(callArg).toBeGreaterThan(sevenDaysAgo - 10);
        expect(callArg).toBeLessThan(sevenDaysAgo + 10);
    });

    it('returns empty data points when no sell events exist', async () => {
        (pnlEvents as ReturnType<typeof vi.fn>).mockReturnValue([]);

        const app = createTestApp();
        const res = await request(app, '/pnl?range=all');

        expect(res.status).toBe(200);
        // Each enabled chain's currency is listed, empty (AUD-API-033).
        expect(res.body.seriesByCurrency).toEqual({ ETH: [], BNB: [] });
    });

    it('handles all range values', async () => {
        (pnlEvents as ReturnType<typeof vi.fn>).mockReturnValue([]);

        const app = createTestApp();

        const res24h = await request(app, '/pnl?range=24h');
        expect(res24h.body.range).toBe('24h');

        const res30d = await request(app, '/pnl?range=30d');
        expect(res30d.body.range).toBe('30d');

        const resAll = await request(app, '/pnl?range=all');
        expect(resAll.body.range).toBe('all');
    });
});

describe('GET /api/risk/limits', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        vi.clearAllMocks();
        process.env = { ...originalEnv };
        process.env.MAX_OPEN_POSITIONS = '10';
        process.env.MAX_TOTAL_EXPOSURE = '10.0';
        process.env.DAILY_LOSS_PCT = '10';
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    it('returns position limit, exposure limit, and daily loss utilization', async () => {
        (getOpenPositionCount.get as ReturnType<typeof vi.fn>).mockReturnValue({ count: 3 });
        (getPortfolioExposure as ReturnType<typeof vi.fn>).mockReturnValue({ total: 1.5, byChain: { eth: 1.5 }, byCurrency: { ETH: 1.5 } });
        const eth = { lossWei: parseEther('0.25').toString(), thresholdWei: parseEther('0.5').toString(), pct: 50 };
        const bsc = { lossWei: '0', thresholdWei: parseEther('0.5').toString(), pct: 0 };
        (getRiskLimits as ReturnType<typeof vi.fn>).mockReturnValueOnce({
            maxOpenPositions: 10,
            maxTotalExposure: 10,
            dailyLossPct: 10,
            snipeCooldownMs: 30000,
            maxPositionSize: null,
            dailyLoss: { eth, bsc },
        });

        const app = createTestApp();
        const res = await request(app, '/limits');

        expect(res.status).toBe(200);
        expect(res.body.positionLimit).toEqual({ used: 3, max: 10 });
        // Plan 24-28 Task 3 (AUD-API-027, D-21): the exposure used per currency (was `used`, every currency added).
        expect(res.body.exposureLimit).toEqual({ usedByCurrency: { ETH: 1.5 }, max: 10.0 });
        expect(res.body.dailyLoss).toBeDefined();
        expect(res.body.dailyLoss.limitPct).toBe(10);
        // Plan 24-09 Task 12 (AUD-API-017, OD-58, D-21): the old pin "daily loss is the sum across chains
        // (-0.25 x 2 = -0.5)" pinned the bug; its counterpart: each enabled chain's loss against its own
        // breaker, asked from the risk manager with the max capital canSnipe uses, and no summed amount.
        expect(getRiskLimits).toHaveBeenCalledWith([
            { name: 'eth', maxCapital: '5.0' },
            { name: 'bsc', maxCapital: '5.0' },
        ]);
        expect(res.body.dailyLoss).toEqual({ limitPct: 10, byChain: { eth, bsc } });
    });

    // Plan 24-09 Task 2 (AUD-API-003): the old case "reads risk config from environment variables"
    // pinned the bug; its counterpart: the route reports the risk manager's enforced limits, whatever
    // the environment holds at request time.
    it('reports the limits the risk manager enforces (getRiskLimits), not the environment at request time', async () => {
        process.env.MAX_OPEN_POSITIONS = '20';
        process.env.MAX_TOTAL_EXPOSURE = '50.0';
        process.env.DAILY_LOSS_PCT = '5';
        (getRiskLimits as ReturnType<typeof vi.fn>).mockReturnValueOnce({
            maxOpenPositions: 3,
            maxTotalExposure: 7.5,
            dailyLossPct: 2,
            snipeCooldownMs: 30000,
            maxPositionSize: null,
            dailyLoss: {},
        });

        (getOpenPositionCount.get as ReturnType<typeof vi.fn>).mockReturnValue({ count: 0 });
        (getPortfolioExposure as ReturnType<typeof vi.fn>).mockReturnValue({ total: 0, byChain: {}, byCurrency: {} });

        const app = createTestApp();
        const res = await request(app, '/limits');

        expect(res.body.positionLimit.max).toBe(3);
        expect(res.body.exposureLimit.max).toBe(7.5);
        expect(res.body.dailyLoss.limitPct).toBe(2);
    });
});
