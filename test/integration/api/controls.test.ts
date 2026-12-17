// test/integration/api/controls.test.ts
// Unit tests for force sell and emergency sell control routes.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import { createMockChainContext, createMockTradeRow } from '../../fixtures/api.fixtures.ts';

// Track mock calls
const mockGetPendingTrade = vi.fn();
const mockGetAllPendingTrades = vi.fn();
const mockClearAllTimersForToken = vi.fn();
const mockExecuteFullSell = vi.fn();
const mockSetPauseRun = vi.fn();

// Mock db module -- must be before import
vi.mock('../../../src/infra/db/index.ts', () => ({
    // Plan 27-18 (D-16): the routes reach the connection through requireDb() (the former db export).
    requireDb: () => ({
        prepare: (sql: string) => {
            if (sql.includes('WHERE id = ?')) {
                return { get: mockGetPendingTrade };
            }
            if (sql.includes('WHERE status = ?')) {
                return { all: mockGetAllPendingTrades };
            }
            return { get: vi.fn(), all: vi.fn() };
        },
    }),
    // Plan 24-18 Task 5 (AUD-API-015): Emergency Sell All sets the global pause first.
    setPauseState: { run: (...args: any[]) => mockSetPauseRun(...args) },
    getPauseState: { get: vi.fn() },
    clearPauseState: { run: vi.fn() },
    forceWalCheckpoint: vi.fn(),
}));

// Mock exitManager
vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    clearAllTimersForToken: (...args: any[]) => mockClearAllTimersForToken(...args),
}));

// Mock exitEngine
vi.mock('../../../src/exit/exitEngine.ts', () => ({
    reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
    executeFullSell: (...args: any[]) => mockExecuteFullSell(...args),
    privateAttemptBudget: () => 2, // plan 24-18 Task 6: force-sell's budget covers its routine attempts
    exitConfig: {
        trailingStopPct: 15,
        stopLossPct: 25,
        partialSellTiers: [],
        urgencyWindowMs: 1800000,
    },
}));

// Mock logger
vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: () => {},
            warn: () => {},
            error: () => {},
            debug: () => {},
            child: () => ({
                info: () => {},
                warn: () => {},
                error: () => {},
                debug: () => {},
            }),
        }),
    },
}));

// Must import after mocks
import { controlRoutes } from '../../../src/api/routes/controls.ts';
import { _resetEmergencyJobsForTesting } from '../../../src/api/emergencyJob.ts';

// Helper: create supertest-like request function using raw http
async function request(app: express.Express, method: 'GET' | 'POST', path: string) {
    return new Promise<{ status: number; body: any }>((resolve, reject) => {
        const http = require('http');
        const server = app.listen(0, '127.0.0.1', () => {
            const addr = server.address() as { port: number };
            const options = {
                hostname: '127.0.0.1',
                port: addr.port,
                path,
                method,
                headers: { 'Content-Type': 'application/json' },
            };
            const req = http.request(options, (res: any) => {
                let data = '';
                res.on('data', (chunk: string) => (data += chunk));
                res.on('end', () => {
                    server.close();
                    try {
                        resolve({ status: res.statusCode, body: JSON.parse(data) });
                    } catch {
                        resolve({ status: res.statusCode, body: data });
                    }
                });
            });
            req.on('error', (err: Error) => {
                server.close();
                reject(err);
            });
            req.end();
        });
    });
}

describe('Control Routes', () => {
    let app: express.Express;
    let ethCtx: ReturnType<typeof createMockChainContext>;

    beforeEach(() => {
        vi.clearAllMocks();
        // The emergency job's budget reads the sell leg's confirm window through buildReconcileConfig, which needs the
        // chain's tip schedule (src/utils/exitBudget.ts).
        ethCtx = createMockChainContext({ name: 'eth' });
        Object.assign(ethCtx.chain.gas, { priorityFeeFloorWei: 1_000_000_000n, priorityFeeStepWei: 1_000_000_000n });
        app = express();
        app.use(express.json());
        app.use('/api/controls', controlRoutes([ethCtx]));
    });

    describe('POST /api/controls/force-sell/:tradeId', () => {
        it('triggers sell for a pending trade', async () => {
            const trade = createMockTradeRow({ dex_name: 'uniswap-v2', id: 42, chain: 'eth' });
            mockGetPendingTrade.mockReturnValue(trade);
            mockExecuteFullSell.mockResolvedValue(true);

            const res = await request(app, 'POST', '/api/controls/force-sell/42');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(res.body.tradeId).toBe(42);
            expect(res.body.token).toBe(trade.token);
            expect(res.body.chain).toBe('eth');

            // Verify Pitfall 3 prevention: timers cleared before sell
            expect(mockClearAllTimersForToken).toHaveBeenCalledWith('eth', trade.token);
            expect(mockExecuteFullSell).toHaveBeenCalledWith(
                ethCtx,
                expect.any(Object), // DexConfig
                trade.token,
                trade.fee_tier,
                'operator-sell',
                { kind: 'trade', tradeId: 42 },
                'Force sell triggered via dashboard',
                { report: expect.any(Object) },
            );
        });

        it('returns 404 for missing trade', async () => {
            mockGetPendingTrade.mockReturnValue(undefined);

            const res = await request(app, 'POST', '/api/controls/force-sell/999');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Trade not found or already closed');
        });

        it('returns 409 when sell lock held', async () => {
            const trade = createMockTradeRow({ dex_name: 'uniswap-v2', id: 42, chain: 'eth' });
            mockGetPendingTrade.mockReturnValue(trade);
            mockExecuteFullSell.mockResolvedValue(false);

            const res = await request(app, 'POST', '/api/controls/force-sell/42');
            expect(res.status).toBe(409);
            expect(res.body.error).toBe('Force sell did not sell the position: not sold (see the log)');
        });

        it('returns 400 for invalid trade ID', async () => {
            const res = await request(app, 'POST', '/api/controls/force-sell/abc');
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('Invalid trade ID');
        });

        it('returns 500 when sell throws', async () => {
            const trade = createMockTradeRow({ dex_name: 'uniswap-v2', id: 42, chain: 'eth' });
            mockGetPendingTrade.mockReturnValue(trade);
            mockExecuteFullSell.mockRejectedValue(new Error('Transaction reverted'));

            const res = await request(app, 'POST', '/api/controls/force-sell/42');
            expect(res.status).toBe(500);
            expect(res.body.error).toContain('Force sell failed: Transaction reverted');
        });
    });

    // Plan 24-18 Task 6 (AUD-API-004, D-48): Emergency Sell All is one background job: the POST answers its id at
    // once, a press while it runs answers the same id, GET /jobs/:jobId reports each position.
    describe('POST /api/controls/emergency-sell (background job)', () => {
        beforeEach(() => _resetEmergencyJobsForTesting());

        async function finishedJob(app: express.Express, jobId: string): Promise<any> {
            for (let i = 0; i < 200; i++) {
                const r = await request(app, 'GET', `/api/controls/jobs/${jobId}`);
                if (r.status === 200 && r.body.status === 'finished') return r.body;
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            throw new Error(`job ${jobId} did not finish`);
        }

        it('answers a job id at once and sells every open position in the background, the pause set first', async () => {
            const trades = [
                createMockTradeRow({ dex_name: 'uniswap-v2', id: 1, chain: 'eth', token: '0xaaa' }),
                createMockTradeRow({ dex_name: 'uniswap-v2', id: 2, chain: 'eth', token: '0xbbb' }),
            ];
            mockGetAllPendingTrades.mockReturnValue(trades);
            mockExecuteFullSell.mockResolvedValue(true);

            const res = await request(app, 'POST', '/api/controls/emergency-sell');
            expect(res.status).toBe(200);
            expect(res.body).toEqual(expect.objectContaining({ jobId: expect.any(String), reused: false, positionCount: 2, paused: true }));
            const job = await finishedJob(app, res.body.jobId);
            expect(job.positions.map((p: any) => [p.tradeId, p.state])).toEqual([
                [1, 'sold'],
                [2, 'sold'],
            ]);

            expect(mockClearAllTimersForToken).toHaveBeenCalledTimes(2);
            expect(mockExecuteFullSell).toHaveBeenCalledTimes(2);
            expect(mockExecuteFullSell.mock.calls[0][4]).toBe('operator-emergency');
            expect(mockExecuteFullSell.mock.calls[0][7]).toEqual(expect.objectContaining({ report: expect.any(Object), budget: expect.any(Object) }));
            // Plan 24-18 Task 5 (AUD-API-015): the pause was set once, before the first sell.
            expect(mockSetPauseRun).toHaveBeenCalledTimes(1);
            expect(mockSetPauseRun.mock.calls[0][1]).toBe('emergency-sell');
            expect(mockSetPauseRun.mock.invocationCallOrder[0]).toBeLessThan(mockExecuteFullSell.mock.invocationCallOrder[0]);
        });

        it('a job with no open positions is finished at once', async () => {
            mockGetAllPendingTrades.mockReturnValue([]);
            const res = await request(app, 'POST', '/api/controls/emergency-sell');
            expect(res.status).toBe(200);
            expect(res.body.positionCount).toBe(0);
            const job = await finishedJob(app, res.body.jobId);
            expect(job.positions).toEqual([]);
        });

        it('a second press while the job runs answers the same job id and sells nothing twice', async () => {
            mockGetAllPendingTrades.mockReturnValue([createMockTradeRow({ dex_name: 'uniswap-v2', id: 1, chain: 'eth', token: '0xaaa' })]);
            let release!: (v: boolean) => void;
            mockExecuteFullSell.mockImplementation(() => new Promise<boolean>((r) => (release = r)));
            const first = await request(app, 'POST', '/api/controls/emergency-sell');
            const second = await request(app, 'POST', '/api/controls/emergency-sell');
            expect(second.body.jobId).toBe(first.body.jobId);
            expect(second.body.reused).toBe(true);
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(mockExecuteFullSell).toHaveBeenCalledTimes(1);
            release(true);
            const job = await finishedJob(app, first.body.jobId);
            expect(job.positions.map((p: any) => p.state)).toEqual(['sold']);
        });

        it('a position not sold reads failed-held with the reason from the exit report', async () => {
            mockGetAllPendingTrades.mockReturnValue([createMockTradeRow({ dex_name: 'uniswap-v2', id: 1, chain: 'eth', token: '0xaaa' })]);
            mockExecuteFullSell.mockImplementation(async (...args: any[]) => {
                Object.assign(args[7].report, { sold: false, reason: 'sell lock held by the anti-rug exit' });
                return false;
            });
            const res = await request(app, 'POST', '/api/controls/emergency-sell');
            const job = await finishedJob(app, res.body.jobId);
            expect(job.positions.map((p: any) => [p.state, p.reason])).toEqual([['failed-held', 'sell lock held by the anti-rug exit']]);
        });

        it('a position whose chain is not running is skipped', async () => {
            mockGetAllPendingTrades.mockReturnValue([createMockTradeRow({ dex_name: 'uniswap-v2', id: 1, chain: 'polygon', token: '0xaaa' })]);
            const res = await request(app, 'POST', '/api/controls/emergency-sell');
            const job = await finishedJob(app, res.body.jobId);
            expect(job.positions.map((p: any) => [p.state, p.reason])).toEqual([['skipped', 'chain not available']]);
            expect(mockExecuteFullSell).not.toHaveBeenCalled();
        });

        it('GET /jobs/:jobId answers 404 for an unknown job', async () => {
            const res = await request(app, 'GET', '/api/controls/jobs/nope');
            expect(res.status).toBe(404);
        });
    });
});
