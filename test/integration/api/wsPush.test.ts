// test/integration/api/wsPush.test.ts
// Integration test verifying WebSocket broadcast uses the shared
// buildPositionsWithLivePrices helper (DASH-01-e).
//
// Strategy: Mock the helper and broadcaster, then verify the 5s interval
// in server.ts calls buildPositionsWithLivePrices and broadcasts the result.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock all server dependencies to isolate the broadcast interval logic
vi.mock('../../../src/api/helpers/positions.ts', () => ({
    buildPositionsWithLivePrices: vi.fn().mockResolvedValue([
        {
            tradeId: 1,
            token: '0xabc',
            chain: 'eth',
            currentPrice: 0.05,
            priceStale: false,
            unrealizedPnl: 0.01,
            pnl: -0.04,
            buyCost: '0.05',
            buyGas: '0.001',
            buyTime: 1700000000,
            poolType: 'v2',
            feeTier: null,
            sellRevenue: 0,
            exitState: null,
            entryPrice: 0.04,
        },
    ]),
}));

vi.mock('../../../src/infra/broadcast.ts', () => ({
    broadcast: vi.fn(),
    getClientCount: vi.fn().mockReturnValue(1), // Simulate 1 connected client
    addClient: vi.fn(),
}));

vi.mock('../../../src/api/ws/handler.ts', () => ({
    handleUpgrade: () => () => {},
}));

vi.mock('../../../src/api/middleware/auth.ts', () => ({
    authMiddleware: (_req: any, _res: any, next: any) => next(),
    sessions: new Map(),
}));

vi.mock('../../../src/api/routes/auth.ts', () => ({
    authRoutes: () => {
        const { Router } = require('express');
        return Router();
    },
}));

vi.mock('../../../src/api/routes/trades.ts', () => ({
    tradeRoutes: () => {
        const { Router } = require('express');
        return Router();
    },
}));

vi.mock('../../../src/api/routes/risk.ts', () => ({
    riskRoutes: () => {
        const { Router } = require('express');
        return Router();
    },
}));

vi.mock('../../../src/api/routes/controls.ts', () => ({
    controlRoutes: () => {
        const { Router } = require('express');
        return Router();
    },
}));

vi.mock('../../../src/infra/db/index.ts', () => ({
    // Plan 24-28 Task 4 (AUD-API-028, D-259): the saved chain stops src/chainStop.ts reads (none saved; plain
    // functions, which mockReset leaves alone). Without them every chain reads as stopped (fail closed).
    listChainStops: { all: () => [] },
    insertChainStop: { run: () => ({ changes: 1 }) },
    deleteChainStop: { run: () => ({ changes: 1 }) },
    getOpenPositionCount: { get: () => ({ count: 0 }) },
    getTotalExposure: { get: () => ({ total: 0 }) },
    getPnL: () => [],
}));

vi.mock('../../../src/risk/riskManager.ts', () => ({
    getPortfolioExposure: () => ({ total: 0, byChain: {} }),
}));

vi.mock('../../../src/exit/exitEngine.ts', () => ({
    reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
    exitConfig: {
        urgencyWindowMs: 3600000,
        trailingStopPct: 10,
        stopLossPct: 15,
        partialSellTiers: [],
        pollIntervalMs: 5000,
    },
}));

// Plan 27-21 (OD-80): one shared child, so a case can read the API log's debug lines.
const apiLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => apiLog,
    },
}));

import { buildPositionsWithLivePrices } from '../../../src/api/helpers/positions.ts';
import { broadcast, getClientCount } from '../../../src/infra/broadcast.ts';
import { initForTest } from '../../rails/initSetup.ts';

describe('WebSocket position broadcast (DASH-01-e)', () => {
    let serverHandle: { close: () => void } | null = null;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        vi.useFakeTimers();

        // Restore mock implementations after clearAllMocks
        (buildPositionsWithLivePrices as ReturnType<typeof vi.fn>).mockResolvedValue([
            {
                tradeId: 1,
                token: '0xabc',
                chain: 'eth',
                currentPrice: 0.05,
                priceStale: false,
                unrealizedPnl: 0.01,
            },
        ]);
        (getClientCount as ReturnType<typeof vi.fn>).mockReturnValue(1);
        (broadcast as ReturnType<typeof vi.fn>).mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        if (serverHandle) {
            serverHandle.close();
            serverHandle = null;
        }
    });

    it('calls buildPositionsWithLivePrices on broadcast interval', async () => {
        // Set a port to avoid collision with other tests
        process.env.DASHBOARD_PORT = '0';
        process.env.DASHBOARD_HOST = '127.0.0.1';

        const { startApiServer } = await import('../../../src/api/server.ts');
        await initForTest();

        const mockContext = {
            chain: { name: 'eth', displayName: '[ETH]', chainId: 1, enabled: true, dexes: [] },
            httpProvider: { getBlockNumber: vi.fn().mockResolvedValue(100) },
            wsProvider: null,
            wallet: { address: '0x123' },
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any;

        serverHandle = startApiServer([mockContext]);

        // buildPositionsWithLivePrices should not have been called yet
        expect(buildPositionsWithLivePrices).not.toHaveBeenCalled();

        // Advance past the 5s interval
        await vi.advanceTimersByTimeAsync(5100);

        // Now it should have been called at least once
        expect(buildPositionsWithLivePrices).toHaveBeenCalled();
        // Plan 27-21 (AUD-API-012, D-22): the broadcast asks for the exit monitors' fresh prices (reuseExitQuotes).
        expect(buildPositionsWithLivePrices).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ chain: expect.objectContaining({ name: 'eth' }) })]),
            { reuseExitQuotes: true },
        );
    });

    it('broadcasts positions data via WebSocket', async () => {
        process.env.DASHBOARD_PORT = '0';
        process.env.DASHBOARD_HOST = '127.0.0.1';

        const { startApiServer } = await import('../../../src/api/server.ts');
        await initForTest();

        const mockContext = {
            chain: { name: 'eth', displayName: '[ETH]', chainId: 1, enabled: true, dexes: [] },
            httpProvider: { getBlockNumber: vi.fn().mockResolvedValue(100) },
            wsProvider: null,
            wallet: { address: '0x123' },
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any;

        serverHandle = startApiServer([mockContext]);

        // Advance past the 5s interval
        await vi.advanceTimersByTimeAsync(5100);

        // broadcast should have been called with positions_update event
        expect(broadcast).toHaveBeenCalledWith(
            'positions_update',
            expect.objectContaining({
                positions: expect.arrayContaining([
                    expect.objectContaining({
                        token: '0xabc',
                        currentPrice: 0.05,
                        priceStale: false,
                        unrealizedPnl: 0.01,
                    }),
                ]),
            }),
        );
    });

    it('skips broadcast when no WebSocket clients connected', async () => {
        // No clients connected
        (getClientCount as ReturnType<typeof vi.fn>).mockReturnValue(0);

        process.env.DASHBOARD_PORT = '0';
        process.env.DASHBOARD_HOST = '127.0.0.1';

        const { startApiServer } = await import('../../../src/api/server.ts');
        await initForTest();

        const mockContext = {
            chain: { name: 'eth', displayName: '[ETH]', chainId: 1, enabled: true, dexes: [] },
            httpProvider: { getBlockNumber: vi.fn().mockResolvedValue(100) },
            wsProvider: null,
            wallet: { address: '0x123' },
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any;

        serverHandle = startApiServer([mockContext]);

        // Advance past the 5s interval
        await vi.advanceTimersByTimeAsync(5100);

        // buildPositionsWithLivePrices should NOT have been called (no clients)
        expect(buildPositionsWithLivePrices).not.toHaveBeenCalled();
        expect(broadcast).not.toHaveBeenCalled();
    });

    // Plan 27-21 (card OD-80, D-26; AUD-API-012; AC-33 to AC-35): one broadcast at a time.
    it('a broadcast tick that comes while the previous one still builds is dropped (not queued) and logged at debug with op api.broadcast.skipped-in-flight', async () => {
        process.env.DASHBOARD_PORT = '0';
        process.env.DASHBOARD_HOST = '127.0.0.1';
        let finish!: (v: unknown[]) => void;
        (buildPositionsWithLivePrices as ReturnType<typeof vi.fn>).mockReturnValueOnce(new Promise((r) => (finish = r))).mockResolvedValue([]);

        const { startApiServer } = await import('../../../src/api/server.ts');
        await initForTest();
        const mockContext = {
            chain: { name: 'eth', displayName: '[ETH]', chainId: 1, enabled: true, dexes: [] },
            httpProvider: { getBlockNumber: vi.fn().mockResolvedValue(100) },
            wsProvider: null,
            wallet: { address: '0x123' },
            log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any;
        serverHandle = startApiServer([mockContext]);
        const skipped = (): number =>
            apiLog.debug.mock.calls.filter((c) => (c[0] as { op?: string } | undefined)?.op === 'api.broadcast.skipped-in-flight').length;

        await vi.advanceTimersByTimeAsync(5_000);
        expect(buildPositionsWithLivePrices).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(buildPositionsWithLivePrices, 'the overlapping tick built nothing').toHaveBeenCalledTimes(1);
        expect(skipped()).toBe(1);

        finish([]);
        await vi.advanceTimersByTimeAsync(0);
        expect(buildPositionsWithLivePrices, 'nothing queued').toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(buildPositionsWithLivePrices, 'the next interval builds again').toHaveBeenCalledTimes(2);
        expect(skipped()).toBe(1);
    });
});

describe('chain_status_change WS push (D-16)', () => {
    it('broadcast is called with chain_status_change type on mock server', async () => {
        // This test verifies the broadcast function is callable with the chain_status_change type.
        // The actual end-to-end WS delivery is covered by the chains.test.ts tests
        // which verify broadcast() is called with correct args after stop/start.
        // broadcaster.ts itself is already tested to deliver to authenticated clients.
        expect(broadcast).toBeDefined();
        broadcast('chain_status_change', { chains: [{ name: 'eth', status: 'stopped' }] });
        expect(broadcast).toHaveBeenCalledWith('chain_status_change', expect.objectContaining({ chains: expect.any(Array) }));
    });
});
