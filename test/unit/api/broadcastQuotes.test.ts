// test/unit/api/broadcastQuotes.test.ts
// Phase 27 plan 27-21 Task 3 (AUD-API-012; card OD-80, rulings D-22 and D-26; AC-37, AC-38): the dashboard
// broadcast's position values (buildPositionsWithLivePrices with the broadcast's option, reuseExitQuotes).
//
// - A position whose exit monitor took a probe price within the last two exit-poll intervals is valued at that
//   per-token price times the held amount, with no quote of its own; the value has the quote's type and units
//   (valueWei the integer wei as text, currentPrice that value in ETH).
// - A position with no fresh probe price is quoted within RPC_TIMEOUT_MS; a quote that does not answer in time
//   is sent as today's failed quote (valueWei null, priceStale true, valueReason 'quote-failed') and every other
//   position is still sent.
// - The field set of each position and the order of positions are today's.
// - Without the option (GET /api/positions) nothing changes: every position is quoted as before.
//
// The exit monitor's in-memory state is the real one (src/exit/liveState.ts liveExitStates, which the poll
// writes); the database's two reads and the exit quote (src/exit/pricing.ts queryPrice) are mocked. The clock is
// fake (Date included), so freshness and the bound run on it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';
import type { ChainContext } from '../../../src/chain/index.ts';
import { createMockChainConfig } from '../../fixtures/api.fixtures.ts';

const { getPnL, getExitStateGet, queryPrice } = vi.hoisted(() => ({
    getPnL: vi.fn(),
    getExitStateGet: vi.fn(),
    queryPrice: vi.fn<(...a: unknown[]) => Promise<bigint | null>>(),
}));

vi.mock('../../../src/infra/db/index.ts', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getPnL,
    getExitState: { get: getExitStateGet },
}));
vi.mock('../../../src/exit/pricing.ts', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    queryPrice,
}));

import { buildPositionsWithLivePrices } from '../../../src/api/helpers/positions.ts';
import { exitConfig } from '../../../src/exit/exitEngine.ts';
import { liveExitStates } from '../../../src/exit/liveState.ts';
import type { ExitStateData } from '../../../src/exit/strategyMath.ts';

const RPC_TIMEOUT_MS = 15_000;
const NOW = 1_800_000_000_000;
const ONE = 10n ** 18n;
/** Today's LivePosition fields, in today's order (AC-38). */
const FIELDS = [
    'tradeId',
    'token',
    'chain',
    'currency',
    'entryPrice',
    'currentPrice',
    'priceStale',
    'valueWei',
    'valueReason',
    'unrealizedPnl',
    'pnl',
    'buyCost',
    'buyGas',
    'buyTime',
    'poolType',
    'feeTier',
    'sellRevenue',
    'dexName',
    'exitStatus',
    'exitFailureCount',
    'exitState',
];

function ctx(): ChainContext {
    return {
        chain: createMockChainConfig({
            name: 'eth',
            displayName: '[ETH]',
            wethAddress: '0xweth',
            httpRpcUrl: 'http://rpc',
            wsRpcUrl: 'ws://rpc',
            dexes: [{ name: 'uniswap-v2', dexType: 'v2' as const, factoryAddress: '0xfac', routerAddress: '0xrtr' }],
            mevStrategy: 'passthrough' as const,
            minLiquidityThreshold: '1.0',
        }),
        httpProvider: {} as never,
        wsProvider: null,
        wallet: { address: '0xwallet' } as never,
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    };
}

/** One open position (getPnL row), holding `held` raw token units. */
function trade(buyId: number, held: bigint): Record<string, unknown> {
    return {
        buy_id: buyId,
        token: `0xtoken${String(buyId)}`,
        chain: 'eth',
        buy_cost: '0.01',
        buy_cost_wei: '10000000000000000',
        buy_gas: '0.001',
        buy_time: 1_700_000_000,
        buy_status: 'pending',
        pool_type: 'v2',
        fee_tier: null,
        dex_name: 'uniswap-v2',
        sell_revenue: 0,
        realized_pnl: -0.011,
        held_token_units: held.toString(),
    };
}

/** The exit monitor's state of trade `tradeId` carrying a probe price taken `ageMs` ago (as the poll writes it). */
function monitorWithQuote(tradeId: number, pricePerToken: number, ageMs: number): void {
    liveExitStates.set(`trade:${String(tradeId)}`, { tradeId, lastQuote: { pricePerToken, decimals: 18, at: NOW - ageMs } } as unknown as ExitStateData);
}

beforeEach(async () => {
    await initForTest();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    getExitStateGet.mockReturnValue(undefined);
});

afterEach(() => {
    vi.useRealTimers();
    liveExitStates.clear();
});

describe('the dashboard broadcast values (AUD-API-012, D-22, AC-37, AC-38)', () => {
    it('a fresh exit probe price (within two exit-poll intervals) values the position at price x held, with no quote, in the quote type and units', async () => {
        getPnL.mockReturnValue([trade(1, 3n * ONE)]);
        // 0.002 ETH per whole token (WETH wei per whole token, the probe price unit), taken just inside the window.
        monitorWithQuote(1, 2e15, 2 * exitConfig.pollIntervalMs);
        queryPrice.mockResolvedValue(5n);

        const [p] = await buildPositionsWithLivePrices([ctx()], { reuseExitQuotes: true });

        expect(queryPrice, 'no quote of its own').not.toHaveBeenCalled();
        expect(p).toMatchObject({ valueWei: '6000000000000000', currentPrice: 0.006, priceStale: false, valueReason: null });
        expect(typeof p.valueWei).toBe('string');
        expect(p.unrealizedPnl).toBeCloseTo(0.006 - 0.011, 12);
    });

    it('a probe price older than two exit-poll intervals is not reused: the position is quoted', async () => {
        getPnL.mockReturnValue([trade(1, 3n * ONE)]);
        monitorWithQuote(1, 2e15, 2 * exitConfig.pollIntervalMs + 1);
        queryPrice.mockResolvedValue(5_900_000_000_000_000n);

        const [p] = await buildPositionsWithLivePrices([ctx()], { reuseExitQuotes: true });

        expect(queryPrice).toHaveBeenCalledTimes(1);
        expect(p).toMatchObject({ valueWei: '5900000000000000', priceStale: false });
    });

    it("a quote that does not answer within RPC_TIMEOUT_MS is today's failed quote, and every other position is still sent, in order", async () => {
        getPnL.mockReturnValue([trade(1, 3n * ONE), trade(2, ONE), trade(3, 2n * ONE)]);
        monitorWithQuote(3, 1e15, 1_000);
        queryPrice.mockImplementation(async (...args: unknown[]) =>
            (args[4] as bigint) === ONE ? 700_000_000_000_000n : new Promise<bigint | null>(() => {}),
        );

        let result: Awaited<ReturnType<typeof buildPositionsWithLivePrices>> | null = null;
        void buildPositionsWithLivePrices([ctx()], { reuseExitQuotes: true }).then((r) => (result = r));
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS - 1);
        expect(result, 'still within the bound').toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        expect(result, 'sent at the bound').not.toBeNull();
        const sent = result as unknown as Array<Record<string, unknown>>;

        expect(sent.map((p) => p.tradeId)).toEqual([1, 2, 3]);
        expect(sent[0]).toMatchObject({ valueWei: null, currentPrice: null, priceStale: true, valueReason: 'quote-failed', unrealizedPnl: null });
        expect(sent[1]).toMatchObject({ valueWei: '700000000000000', priceStale: false, valueReason: null });
        expect(sent[2]).toMatchObject({ valueWei: '2000000000000000', priceStale: false, valueReason: null });
        for (const p of sent) expect(Object.keys(p)).toEqual(FIELDS);
    });

    it('without the option (GET /api/positions) every position is quoted as before, a fresh probe price notwithstanding', async () => {
        getPnL.mockReturnValue([trade(1, 3n * ONE)]);
        monitorWithQuote(1, 2e15, 1_000);
        queryPrice.mockResolvedValue(5_900_000_000_000_000n);

        const [p] = await buildPositionsWithLivePrices([ctx()]);

        expect(queryPrice).toHaveBeenCalledTimes(1);
        expect(p).toMatchObject({ valueWei: '5900000000000000', priceStale: false });
        expect(Object.keys(p)).toEqual(FIELDS);
    });
});
