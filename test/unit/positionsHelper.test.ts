import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock db module
vi.mock('../../src/utils/db', () => ({
    getPnL: vi.fn(),
    getExitState: { get: vi.fn() },
}));

// Mock exitEngine (queryPrice + exitConfig)
vi.mock('../../src/exitEngine', () => ({
    reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
    queryPrice: vi.fn(),
    exitConfig: {
        urgencyWindowMs: 3600000,
        trailingStopPct: 10,
        stopLossPct: 15,
        partialSellTiers: [],
        pollIntervalMs: 5000,
    },
}));

import { buildPositionsWithLivePrices } from '../../src/api/helpers/positions';
import { getPnL, getExitState } from '../../src/utils/db';
import { queryPrice } from '../../src/exitEngine';
import type { ChainContext } from '../../src/chainRegistry';
import { createMockBscMultiDexContext } from '../fixtures/api.fixtures';

// Helper to create a mock ChainContext
function mockCtx(chainName: string): ChainContext {
    return {
        chain: {
            name: chainName,
            displayName: `[${chainName.toUpperCase()}]`,
            chainId: 1,
            enabled: true,
            nativeCurrency: 'ETH',
            wethAddress: '0xweth',
            httpRpcUrl: 'http://rpc',
            wsRpcUrl: 'ws://rpc',
            dexes: [{ name: 'uniswap-v2', dexType: 'v2' as const, factoryAddress: '0xfac', routerAddress: '0xrtr' }],
            mevStrategy: 'passthrough' as const,
            mevConfig: {},
            safetyApis: { honeypot: 'honeypot.is', liquidityLock: 'unicrypt', tokenSecurity: 'goplus' },
            gas: { type: 'eip1559' as const, multiplier: 1.2, maxGasLimit: 300000n },
            snipeAmount: '0.01',
            maxCapital: '1.0',
            explorerUrl: 'https://etherscan.io',
            minLiquidityThreshold: '1.0',
        },
        httpProvider: {} as any,
        wsProvider: null,
        wallet: { address: '0xwallet' } as any,
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as any,
    };
}

describe('buildPositionsWithLivePrices', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns live price from queryPrice when available', async () => {
        // Mock getPnL returns one open trade
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xtoken',
                chain: 'eth',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: -0.011,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
        ]);
        (getExitState as any).get.mockReturnValue({
            trade_id: 1,
            entry_price: 0.01,
            high_water_mark: 0.015,
            trailing_activated: 0,
            partial_tiers_completed: '[]',
            original_token_amount: '1000000000000000000',
            urgency_start_ts: Date.now(),
            volatility_samples: '[]',
        });
        // queryPrice returns the live value in wei (an exact bigint, plan 24-28 AUD-API-029)
        (queryPrice as any).mockResolvedValue(12000000000000000n); // 0.012 ETH in wei

        const contexts = [mockCtx('eth')];
        const positions = await buildPositionsWithLivePrices(contexts);

        expect(positions).toHaveLength(1);
        expect(positions[0].priceStale).toBe(false);
        expect(positions[0].currentPrice).toBeCloseTo(0.012, 6);
        expect(queryPrice).toHaveBeenCalledOnce();
    });

    it('quotes the HELD token amount (not the ETH cost) and shows Entry as the cost basis — 21.4 regression', async () => {
        // Regression for the 21-07 dashboard defect: queryPrice was called with
        // parseEther(buy_cost) (an ETH value used as a token amount) → a meaningless
        // ~4053-wei micro-quote → the dashboard rendered "Current 0.0000" + a full-loss
        // P&L, and "Entry" as the engine's pseudo-reference (e.g. 4053). The fix quotes the
        // ACTUAL held token amount and shows Entry as the ETH cost basis.
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xtoken',
                chain: 'eth',
                buy_cost: '0.001',
                buy_cost_wei: '1000000000000000',
                buy_gas: '0.0001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: 0,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '245215490550933374669867436',
            },
        ]);
        const HELD = '245215490550933374669867436'; // real LADYS held amount from the live capture
        (getExitState as any).get.mockReturnValue({
            trade_id: 1,
            entry_price: 4053,
            high_water_mark: 4053,
            trailing_activated: 0,
            partial_tiers_completed: '[]',
            original_token_amount: HELD,
            urgency_start_ts: Date.now(),
            volatility_samples: '[]',
        });
        // queryPrice returns the real liquidation value (WETH wei) for the held balance
        (queryPrice as any).mockResolvedValue(993814525259157n);

        const positions = await buildPositionsWithLivePrices([mockCtx('eth')]);

        // Called with the HELD token amount — NOT parseEther('0.001') === 1e15 (the old bug)
        expect(queryPrice).toHaveBeenCalledWith(expect.anything(), expect.anything(), '0xtoken', null, BigInt(HELD));
        expect(queryPrice).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), '0xtoken', null, 1000000000000000n);
        // currentPrice is the real liquidation value (~0.000994 ETH), not ~0
        expect(positions[0].currentPrice as number).toBeGreaterThan(0);
        expect(positions[0].currentPrice).toBeCloseTo(0.000994, 6);
        // "Entry" is the ETH cost basis (0.001) — consistent unit with currentPrice,
        // NOT the engine's pseudo-reference (4053)
        expect(positions[0].entryPrice).toBeCloseTo(0.001, 9);
    });

    // Plan 24-09 Task 11 (AUD-API-016, OD-58, D-21): the old case "falls back to highWaterMark with
    // priceStale when queryPrice returns null" pinned the bug; its counterpart: no fallback value, the
    // reason quote-failed, no unrealized P&L.
    it('shows no value (quote-failed) and priceStale when queryPrice returns null', async () => {
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xtoken',
                chain: 'eth',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: -0.011,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
        ]);
        (getExitState as any).get.mockReturnValue({
            trade_id: 1,
            entry_price: 0.01,
            high_water_mark: 0.015,
            trailing_activated: 0,
            partial_tiers_completed: '[]',
            original_token_amount: '1000000000000000000',
            urgency_start_ts: Date.now(),
            volatility_samples: '[]',
        });
        (queryPrice as any).mockResolvedValue(null);

        const contexts = [mockCtx('eth')];
        const positions = await buildPositionsWithLivePrices(contexts);

        expect(positions[0].priceStale).toBe(true);
        expect(positions[0]).toMatchObject({ currentPrice: null, valueWei: null, valueReason: 'quote-failed', unrealizedPnl: null });
    });

    it('filters out closed trades', async () => {
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xa',
                chain: 'eth',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: 0,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
            },
            {
                buy_id: 2,
                token: '0xb',
                chain: 'eth',
                buy_status: 'sold',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0.02,
                sell_gas: 0.001,
                realized_pnl: 0.008,
                buy_time: 1000,
                sell_time: 2000,
                sell_count: 1,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
            },
        ]);
        (queryPrice as any).mockResolvedValue(null);

        const positions = await buildPositionsWithLivePrices([mockCtx('eth')]);
        expect(positions).toHaveLength(1);
        expect(positions[0].token).toBe('0xa');
    });

    it('computes unrealizedPnl with net cost basis', async () => {
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xtoken',
                chain: 'eth',
                buy_cost: '0.1',
                buy_cost_wei: '100000000000000000',
                buy_gas: '0.005',
                sell_revenue: 0.03,
                sell_gas: 0.001,
                realized_pnl: -0.076,
                buy_time: 1000,
                sell_time: null,
                sell_count: 1,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
        ]);
        (getExitState as any).get.mockReturnValue({
            trade_id: 1,
            entry_price: 0.1,
            high_water_mark: 0.15,
            trailing_activated: 0,
            partial_tiers_completed: '[0]',
            original_token_amount: '1000000000000000000',
            urgency_start_ts: Date.now(),
            volatility_samples: '[]',
        });
        // Current value: 0.12 ETH in wei
        (queryPrice as any).mockResolvedValue(120000000000000000n);

        const positions = await buildPositionsWithLivePrices([mockCtx('eth')]);
        // Plan 24-09 Task 11 (D-21): unrealizedPnl = value/1e18 + realized_pnl (proceeds - cost - buy gas -
        // sell gas, getPnL) = 0.12 + (0.03 - 0.1 - 0.005 - 0.001) = 0.044 (before: 0.049, which left out the
        // buy gas).
        expect(positions[0].unrealizedPnl).toBeCloseTo(0.044, 3);
        expect(positions[0].valueWei).toBe('120000000000000000');
    });

    it('positions with no matching ChainContext get priceStale and null currentPrice', async () => {
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xtoken',
                chain: 'arbitrum',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: -0.011,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
        ]);

        // Only 'eth' context provided, but trade is on 'arbitrum'
        const positions = await buildPositionsWithLivePrices([mockCtx('eth')]);

        expect(positions).toHaveLength(1);
        // No matching ctx means queryPrice is never called, currentPrice stays null
        expect(positions[0].currentPrice).toBeNull();
        expect(queryPrice).not.toHaveBeenCalled();
    });

    it('queries all open positions prices in parallel via Promise.all', async () => {
        (getPnL as any).mockReturnValue([
            {
                buy_id: 1,
                token: '0xa',
                chain: 'eth',
                buy_cost: '0.01',
                buy_cost_wei: '10000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: 0,
                buy_time: 1000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
            {
                buy_id: 2,
                token: '0xb',
                chain: 'eth',
                buy_cost: '0.02',
                buy_cost_wei: '20000000000000000',
                buy_gas: '0.001',
                sell_revenue: 0,
                sell_gas: 0,
                realized_pnl: 0,
                buy_time: 2000,
                sell_time: null,
                sell_count: 0,
                pool_type: 'v2',
                fee_tier: null,
                dex_name: 'uniswap-v2',
                buy_status: 'pending',
                held_token_units: '1000000000000000000',
            },
        ]);
        (queryPrice as any).mockResolvedValue(10000000000000000n); // 0.01 ETH

        const positions = await buildPositionsWithLivePrices([mockCtx('eth')]);

        // queryPrice should have been called once for each open position
        expect(queryPrice).toHaveBeenCalledTimes(2);
        expect(positions).toHaveLength(2);
    });

    describe('multi-dex resolution (D-02, D-03)', () => {
        it('resolves PancakeSwap V3 dex when trade has dex_name pancakeswap-v3', async () => {
            (getPnL as any).mockReturnValue([
                {
                    buy_id: 10,
                    token: '0xbsctoken',
                    chain: 'bsc',
                    buy_cost: '0.5',
                    buy_cost_wei: '500000000000000000',
                    buy_gas: '0.001',
                    sell_revenue: 0,
                    sell_gas: 0,
                    realized_pnl: -0.501,
                    buy_time: 5000,
                    sell_time: null,
                    sell_count: 0,
                    pool_type: 'v3',
                    fee_tier: 2500,
                    buy_status: 'pending',
                    held_token_units: '1000000000000000000',
                    dex_name: 'pancakeswap-v3',
                },
            ]);
            (getExitState as any).get.mockReturnValue(null);
            (queryPrice as any).mockResolvedValue(500000000000000000n); // 0.5 BNB in wei

            const bscCtx = createMockBscMultiDexContext();
            const positions = await buildPositionsWithLivePrices([bscCtx]);

            expect(positions).toHaveLength(1);
            expect(positions[0].priceStale).toBe(false);
            // Verify queryPrice was called with the PancakeSwap V3 dex (2nd dex), not Uniswap V3
            expect(queryPrice).toHaveBeenCalledWith(
                bscCtx,
                expect.objectContaining({ name: 'pancakeswap-v3', quoterAddress: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997' }),
                '0xbsctoken',
                2500,
                expect.any(BigInt),
            );
        });

        // Plan 24-28 Task 3 (AUD-API-029, 24-REVIEW.md IN-40, D-37): the old case "falls back to first V3 dex when
        // trade has dex_name null (legacy)" pinned the bug; its counterpart: a row naming no DEX is not quoted on any
        // DEX (the sell path, storedPositionDex, resolves none for it either), and shows no value, reason quote-failed.
        it('does not quote a legacy row (dex_name null) on any DEX: no value, reason quote-failed', async () => {
            (getPnL as any).mockReturnValue([
                {
                    buy_id: 11,
                    token: '0xlegacy',
                    chain: 'bsc',
                    buy_cost: '0.5',
                    buy_cost_wei: '500000000000000000',
                    buy_gas: '0.001',
                    sell_revenue: 0,
                    sell_gas: 0,
                    realized_pnl: -0.501,
                    buy_time: 5000,
                    sell_time: null,
                    sell_count: 0,
                    pool_type: 'v3',
                    fee_tier: 500,
                    buy_status: 'pending',
                    held_token_units: '1000000000000000000',
                    dex_name: null,
                },
            ]);
            (queryPrice as any).mockResolvedValue(500000000000000000n);

            const bscCtx = createMockBscMultiDexContext();
            const positions = await buildPositionsWithLivePrices([bscCtx]);

            expect(positions).toHaveLength(1);
            expect(queryPrice).not.toHaveBeenCalled();
            expect(positions[0]).toMatchObject({
                tradeId: 11,
                currentPrice: null,
                valueWei: null,
                valueReason: 'quote-failed',
                priceStale: true,
                unrealizedPnl: null,
            });
        });

        it('returns priceStale when dex_name does not match any configured dex', async () => {
            // Addresses review concern: "trade has dex_name, matching chain exists, but configured dex was removed/renamed"
            (getPnL as any).mockReturnValue([
                {
                    buy_id: 12,
                    token: '0xorphan',
                    chain: 'bsc',
                    buy_cost: '0.5',
                    buy_cost_wei: '500000000000000000',
                    buy_gas: '0.001',
                    sell_revenue: 0,
                    sell_gas: 0,
                    realized_pnl: -0.501,
                    buy_time: 5000,
                    sell_time: null,
                    sell_count: 0,
                    pool_type: 'v3',
                    fee_tier: 500,
                    buy_status: 'pending',
                    held_token_units: '1000000000000000000',
                    dex_name: 'removed-dex',
                },
            ]);

            const bscCtx = createMockBscMultiDexContext();
            const positions = await buildPositionsWithLivePrices([bscCtx]);

            expect(positions).toHaveLength(1);
            // No matching dex, queryPrice should not be called, currentPrice null
            expect(queryPrice).not.toHaveBeenCalled();
            expect(positions[0].currentPrice).toBeNull();
            // Position should be marked as priceStale since price could not be fetched
            expect(positions[0].priceStale).toBe(true);
        });

        it('resolves uniswap-v3 dex when trade explicitly has dex_name uniswap-v3', async () => {
            (getPnL as any).mockReturnValue([
                {
                    buy_id: 13,
                    token: '0xunitoken',
                    chain: 'bsc',
                    buy_cost: '0.3',
                    buy_cost_wei: '300000000000000000',
                    buy_gas: '0.001',
                    sell_revenue: 0,
                    sell_gas: 0,
                    realized_pnl: -0.301,
                    buy_time: 5000,
                    sell_time: null,
                    sell_count: 0,
                    pool_type: 'v3',
                    fee_tier: 3000,
                    buy_status: 'pending',
                    held_token_units: '1000000000000000000',
                    dex_name: 'uniswap-v3',
                },
            ]);
            (getExitState as any).get.mockReturnValue(null);
            (queryPrice as any).mockResolvedValue(300000000000000000n);

            const bscCtx = createMockBscMultiDexContext();
            const positions = await buildPositionsWithLivePrices([bscCtx]);

            expect(positions).toHaveLength(1);
            expect(queryPrice).toHaveBeenCalledWith(
                bscCtx,
                expect.objectContaining({ name: 'uniswap-v3', quoterAddress: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077' }),
                '0xunitoken',
                3000,
                expect.any(BigInt),
            );
        });
    });
});
