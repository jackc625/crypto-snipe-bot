// test/integration/api/chains.test.ts
// Unit tests for chain status and control routes.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import { chainRoutes, maskUrl } from '../../../src/api/routes/chains';
import { createMockChainContext, createDisconnectedChainContext } from '../../fixtures/api.fixtures';
import { broadcast } from '../../../src/api/ws/broadcaster';
import { _resetChainStopForTesting, isChainStopped, markChainStopped } from '../../../src/chainStop';

// Mock exitEngine to avoid importing config/db dependencies
vi.mock('../../../src/exitEngine', () => ({
    reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
    exitConfig: {
        trailingStopPct: 15,
        stopLossPct: 25,
        partialSellTiers: [{ multiple: 2.0, percent: 50 }],
        urgencyWindowMs: 1800000,
    },
}));

// Phase 24 plan 24-09 (AUD-API-003, OD-25, D-20): the chains route now asks the risk manager for the
// limits canSnipe enforces (getRiskLimits); mocked like exitEngine above, to avoid importing the
// database at load (the risk manager prepares its statements at import).
vi.mock('../../../src/riskManager', () => ({
    getRiskLimits: () => ({ maxOpenPositions: 10, maxTotalExposure: 10, dailyLossPct: 10, snipeCooldownMs: 30000, maxPositionSize: null }),
}));

// Mock logger to avoid pino side effects
vi.mock('../../../src/utils/logger', () => ({
    // Plan 24-28 Task 4 (AUD-API-028, D-259): src/chainStop.ts reads the saved stops from the real test database, whose
    // migration logs through logger itself (info), so the mock carries the level methods too.
    logger: {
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
    },
}));

// Mock broadcaster for chain status broadcast tests (D-06)
vi.mock('../../../src/api/ws/broadcaster', () => ({
    broadcast: vi.fn(),
    addClient: vi.fn(),
    getClientCount: vi.fn(() => 1),
    removeClient: vi.fn(),
}));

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

describe('Chain Routes', () => {
    let app: express.Express;

    beforeEach(() => {
        vi.clearAllMocks();
        _resetChainStopForTesting();
        app = express();
        app.use(express.json());
    });

    describe('maskUrl', () => {
        it('extracts hostname from URL', () => {
            expect(maskUrl('https://eth-mainnet.g.alchemy.com/v2/abc123')).toBe(
                'eth-mainnet.g.alchemy.com',
            );
        });

        it('returns (invalid url) for malformed input', () => {
            expect(maskUrl('not-a-url')).toBe('(invalid url)');
        });
    });

    describe('GET /api/chains', () => {
        it('lists all chains with status', async () => {
            const ethCtx = createMockChainContext({ name: 'eth', displayName: '[ETH]' });
            const bscCtx = createMockChainContext({
                name: 'bsc',
                displayName: '[BSC]',
                chainId: 56,
                httpRpcUrl: 'https://bsc-rpc.example.com/key',
            });

            app.use('/api/chains', chainRoutes([ethCtx, bscCtx]));

            const res = await request(app, 'GET', '/api/chains');
            expect(res.status).toBe(200);
            expect(res.body.chains).toHaveLength(2);

            const ethChain = res.body.chains.find((c: any) => c.name === 'eth');
            expect(ethChain).toBeDefined();
            expect(ethChain.status).toBe('running');
            expect(ethChain.displayName).toBe('[ETH]');
            expect(ethChain.snipeParams.snipeAmount).toBe('0.01');
            expect(ethChain.snipeParams.maxCapital).toBe('1.0');
            expect(ethChain.connection.rpcUrl).toBe('eth-mainnet.g.alchemy.com');
            expect(ethChain.connection.lastBlock).toBe(12345678);
            expect(ethChain.exitStrategy.trailingStopPct).toBe(15);
            expect(ethChain.exitStrategy.stopLossPct).toBe(25);
            expect(ethChain.dexes).toEqual(['uniswap-v2']);

            const bscChain = res.body.chains.find((c: any) => c.name === 'bsc');
            expect(bscChain).toBeDefined();
            expect(bscChain.status).toBe('running');
            expect(bscChain.connection.rpcUrl).toBe('bsc-rpc.example.com');
        });

        it('shows disconnected status when provider fails', async () => {
            const ctx = createDisconnectedChainContext({ name: 'eth' });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'GET', '/api/chains');
            expect(res.status).toBe(200);
            expect(res.body.chains[0].status).toBe('disconnected');
        });

        it('shows stopped status when chain is stopped', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'GET', '/api/chains');
            expect(res.status).toBe(200);
            expect(res.body.chains[0].status).toBe('stopped');
        });
    });

    describe('POST /api/chains/:name/stop', () => {
        it('returns 200 and marks chain stopped', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            const removeAllListeners = vi.fn();
            (ctx.wsProvider as any).removeAllListeners = removeAllListeners;
            const pause = vi.fn(async () => undefined);
            Object.defineProperty(ctx, 'wsOwner', { value: { pause, isUp: () => true } });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/stop');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(res.body.status).toBe('stopped');
            expect(isChainStopped('eth')).toBe(true);
            // Phase 24 plan 24-18 (AUD-API-002, D-39): Stop pauses only the DEX subscribers on the
            // chain's WebSocket owner (was: removeAllListeners() on the shared provider, anti-rug too).
            expect(pause.mock.calls).toEqual([['dex']]);
            expect(removeAllListeners).not.toHaveBeenCalled();
        });

        it('returns 404 for unknown chain', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/polygon/stop');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Chain not found');
        });

        it('returns 400 when chain already stopped', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/stop');
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('Chain already stopped');
        });
    });

    describe('POST /api/chains/:name/start', () => {
        it('removes chain from stopped set', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(res.body.status).toBe('running');
            expect(isChainStopped('eth')).toBe(false);
        });

        it('returns 404 for unknown chain', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/polygon/start');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Chain not found');
        });

        it('returns 400 when chain is already running', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('Chain is already running');
        });

        it('returns warnings array from onRestart callback (D-12)', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');

            const onRestart = vi.fn().mockResolvedValue({
                warnings: ['MEV unreachable', 'DEX uniswap-v3 failed to restart'],
            });

            app.use('/api/chains', chainRoutes([ctx], onRestart));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(res.body.status).toBe('running');
            expect(res.body.warnings).toEqual(['MEV unreachable', 'DEX uniswap-v3 failed to restart']);
            expect(onRestart).toHaveBeenCalledOnce();
        });

        it('returns empty warnings array on successful restart', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');

            const onRestart = vi.fn().mockResolvedValue({ warnings: [] });
            app.use('/api/chains', chainRoutes([ctx], onRestart));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.warnings).toEqual([]);
        });

        it('returns warning about needing bot restart when no onRestart callback', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            markChainStopped('eth');

            // No onRestart passed
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(res.body.warnings).toBeInstanceOf(Array);
            expect(res.body.warnings.length).toBeGreaterThan(0);
            expect(res.body.warnings[0]).toContain('restart');
        });
    });

    describe('chain status broadcast (D-06)', () => {
        it('broadcasts chain_status_change after stop', async () => {
            const ctx = createMockChainContext({ name: 'eth', displayName: '[ETH]' });
            Object.defineProperty(ctx, 'wsOwner', { value: { pause: vi.fn(async () => undefined), isUp: () => true } });
            app.use('/api/chains', chainRoutes([ctx]));

            const res = await request(app, 'POST', '/api/chains/eth/stop');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);

            // Wait for async fire-and-forget broadcast (.then() pattern)
            await new Promise(resolve => setTimeout(resolve, 50));

            expect(broadcast).toHaveBeenCalledWith(
                'chain_status_change',
                expect.objectContaining({
                    chains: expect.arrayContaining([
                        expect.objectContaining({ name: 'eth', status: 'stopped' })
                    ])
                })
            );
        });

        it('broadcasts chain_status_change after successful start', async () => {
            const ctx = createMockChainContext({ name: 'eth', displayName: '[ETH]' });
            markChainStopped('eth');
            const onRestart = vi.fn().mockResolvedValue({ warnings: [] });
            app.use('/api/chains', chainRoutes([ctx], onRestart));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);

            await new Promise(resolve => setTimeout(resolve, 50));

            expect(broadcast).toHaveBeenCalledWith(
                'chain_status_change',
                expect.objectContaining({
                    chains: expect.arrayContaining([
                        expect.objectContaining({ name: 'eth', status: 'running' })
                    ])
                })
            );
        });

        it('broadcasts chain_status_change even when onRestart fails (Codex review concern)', async () => {
            const ctx = createMockChainContext({ name: 'eth', displayName: '[ETH]' });
            markChainStopped('eth');
            const onRestart = vi.fn().mockRejectedValue(new Error('Restart failed'));
            app.use('/api/chains', chainRoutes([ctx], onRestart));

            const res = await request(app, 'POST', '/api/chains/eth/start');
            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            // Chain should still show as running (removed from stopped set before onRestart)
            expect(res.body.warnings[0]).toContain('Restart failed');

            await new Promise(resolve => setTimeout(resolve, 50));

            // Broadcast should still happen even on restart failure
            expect(broadcast).toHaveBeenCalledWith(
                'chain_status_change',
                expect.objectContaining({
                    chains: expect.arrayContaining([
                        expect.objectContaining({ name: 'eth', status: 'running' })
                    ])
                })
            );
        });

        it('uses event type string chain_status_change consistently (not chain_status)', async () => {
            const ctx = createMockChainContext({ name: 'eth' });
            app.use('/api/chains', chainRoutes([ctx]));

            await request(app, 'POST', '/api/chains/eth/stop');
            await new Promise(resolve => setTimeout(resolve, 50));

            // Verify the EXACT event type string
            const calls = (broadcast as ReturnType<typeof vi.fn>).mock.calls;
            expect(calls.length).toBeGreaterThan(0);
            for (const call of calls) {
                expect(call[0]).toBe('chain_status_change');
            }
        });
    });
});
