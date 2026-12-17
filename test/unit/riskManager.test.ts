// test/unit/riskManager.test.ts
// Unit tests for risk manager gate checks.
// Mocks DB and config to test each risk rule independently.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTestDb } from '../helpers/testDb.ts';
import type Database from 'better-sqlite3';
import { parseEther } from 'ethers';
import { initForTest } from '../rails/initSetup.ts';

// ---- Mock dependencies ----

let testDb: Database.Database;

// The db readers canSnipe calls. Plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): every stored native
// amount is wei. Plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): the cost-basis formulas (daily loss,
// exposure per chain and per currency) live in src/riskManager.ts over the rows src/utils/db.ts
// positionsForRisk loads (each buy row with its linked sell-side rows), so this mock answers with rows
// in wei and token base units, and the real formulas compute from them.
const mockGetOpenPositionCount = { get: vi.fn() };
const mockPositionsForRisk = vi.fn();

vi.mock('../../src/infra/db/index.ts', () => ({
    getOpenPositionCount: mockGetOpenPositionCount,
    // Plan 24-10 Task 7 (AUD-BUY-010, D-13): canSnipe also counts unresolved buy intents (none here).
    selectUnresolvedIntents: { all: () => [] },
    positionsForRisk: mockPositionsForRisk,
}));

/** A buy row as positionsForRisk loads it (cost in ETH/BNB, stored in wei). */
function buyRow(id: number, chain: string, costEth: string, status: 'pending' | 'sold', units: string | null = null) {
    return {
        id,
        token: `0x${String(id).padStart(40, '1')}`,
        chain,
        action: 'buy',
        amount_in: parseEther(costEth).toString(),
        amount_out: null,
        gas_cost: null,
        buy_gas_wei: null,
        position_token_units: units,
        timestamp: 1_000,
        pool_type: 'v2',
        fee_tier: null,
        dex_name: 'uniswap-v2',
        status,
    };
}

/** A sell-side row linked to buy `buyId` (sold token units, proceeds in ETH/BNB, stored in wei). */
function sellRow(id: number, buyId: number, chain: string, action: 'sell' | 'partial_sell', units: string, proceedsEth: string) {
    return {
        id,
        token: `0x${String(buyId).padStart(40, '1')}`,
        chain,
        action,
        amount_in: units,
        amount_out: parseEther(proceedsEth).toString(),
        gas_cost: '0',
        timestamp: Math.floor(Date.now() / 1000),
        close_kind: null,
        buy_trade_id: buyId,
    };
}

/** positionsForRisk's answer for the given positions (no unlinked sell-side row). */
function positions(...list: Array<{ buy: ReturnType<typeof buyRow>; sells?: Array<ReturnType<typeof sellRow>> }>) {
    return { positions: list.map((p) => ({ buy: p.buy, sells: p.sells ?? [] })), unlinked: [] };
}

vi.mock('../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
        }),
    },
}));

let canSnipe: (typeof import('../../src/risk/riskManager.ts'))['canSnipe'];
let recordSnipe: (typeof import('../../src/risk/riskManager.ts'))['recordSnipe'];

beforeEach(async () => {
    // Reset mocks
    mockGetOpenPositionCount.get.mockReset();
    mockPositionsForRisk.mockReset();

    // Default: all checks pass
    mockGetOpenPositionCount.get.mockReturnValue({ count: 0 });
    mockPositionsForRisk.mockReturnValue(positions());

    // Set env vars for risk config
    process.env.MAX_OPEN_POSITIONS = '5';
    process.env.MAX_TOTAL_EXPOSURE = '10.0';
    process.env.DAILY_LOSS_PCT = '10';
    process.env.SNIPE_COOLDOWN_MS = '60000';
    process.env.MAX_POSITION_SIZE = '0.1';

    const mod = await import('../../src/risk/riskManager.ts');
    await initForTest();
    canSnipe = mod.canSnipe;
    recordSnipe = mod.recordSnipe;
});

describe('canSnipe risk gate', () => {
    it('returns {allowed:true} when all limits OK', () => {
        const result = canSnipe('eth', '0.05', '1.0');
        expect(result.allowed).toBe(true);
        expect(result.reason).toBeUndefined();
    });

    it('returns {allowed:false, reason:"position_size"} when amount exceeds max', () => {
        const result = canSnipe('eth', '0.5', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('position_size');
    });

    it('returns {allowed:false, reason:"daily_loss_limit"} when daily loss exceeded', () => {
        // maxCapital = 1.0, dailyLossPct = 10%, so threshold = -0.1
        // a closed 0.15 ETH position sold for nothing: a loss of -0.15 exceeds the threshold
        mockPositionsForRisk.mockReturnValue(positions({ buy: buyRow(1, 'eth', '0.15', 'sold', '1000'), sells: [sellRow(2, 1, 'eth', 'sell', '1000', '0')] }));
        const result = canSnipe('eth', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('daily_loss_limit');
    });

    it('returns {allowed:false, reason:"max_positions"} when max positions reached', () => {
        mockGetOpenPositionCount.get.mockReturnValue({ count: 5 });
        const result = canSnipe('eth', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('max_positions');
    });

    it('returns {allowed:false, reason:"cooldown"} when cooldown active', () => {
        // Record a snipe to activate cooldown
        recordSnipe('eth');
        const result = canSnipe('eth', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('cooldown');
    });

    it('returns {allowed:false, reason:"exposure_cap"} when total exposure exceeded', () => {
        // Use a chain not affected by previous cooldown test: 9.96 BNB still deployed on bsc, so the
        // next 0.05 BNB is over the 10 cap (the cap is compared in the buying chain's currency).
        mockPositionsForRisk.mockReturnValue(positions({ buy: buyRow(1, 'bsc', '9.96', 'pending') }));
        const result = canSnipe('bsc', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('exposure_cap');
    });
});

describe('getPortfolioExposure with partial sells (Phase 10)', () => {
    it('returns exposure reduced by partial sell proceeds', async () => {
        // Plan 24-09 Task 9 (AUD-DB-013, D-21): an ETH position of 0.1 with 30 of its 100 token units sold
        // keeps 0.07 deployed (the unsold cost share, whatever the proceeds), and a BSC one of 0.15 BNB.
        mockPositionsForRisk.mockReturnValue(
            positions(
                { buy: buyRow(1, 'eth', '0.1', 'pending', '100'), sells: [sellRow(2, 1, 'eth', 'partial_sell', '30', '0.5')] },
                { buy: buyRow(3, 'bsc', '0.15', 'pending', '1000') },
            ),
        );

        const { getPortfolioExposure } = await import('../../src/risk/riskManager.ts');
        await initForTest();
        const result = getPortfolioExposure();

        expect(result.total).toBe(0.22);
        expect(result.byChain.eth).toBe(0.07);
        expect(result.byChain.bsc).toBe(0.15);
        expect(result.byCurrency).toEqual({ ETH: 0.07, BNB: 0.15 });
    });
});

// ---------------------------------------------------------------------------
// Phase 17 / DEBT-05 retroactive harm-prevention block.
// Phase 6 RISK: daily-loss gate must (a) block the snipe AND (b) emit a structured
// pino warn line so operator-side observability is preserved.
// ---------------------------------------------------------------------------

describe('Phase 6 harm-prevention: RISK daily-loss gate blocks the snipe with structured pino warn', () => {
    let warnMock: ReturnType<typeof vi.fn>;
    let canSnipeLocal: typeof import('../../src/risk/riskManager.ts').canSnipe;

    beforeEach(async () => {
        // The canonical logger mock at the top of this file creates a fresh `child()` per call
        // returning fresh `vi.fn()`s — meaning we cannot capture warn calls from the outside.
        // Override the mock for THIS describe block via vi.doMock + vi.resetModules + dynamic re-import.
        // (See test/unit/configEnvVar.test.ts:170-176 for the canonical `expect.objectContaining` +
        // `expect.any(String)` shape; mirrors test/integration/exitMonitor.test.ts:12-29 pattern.)

        warnMock = vi.fn();
        vi.doMock('../../src/infra/logger.ts', () => ({
            logger: {
                child: () => ({
                    info: vi.fn(),
                    warn: warnMock,
                    debug: vi.fn(),
                    error: vi.fn(),
                }),
            },
        }));
        vi.resetModules();

        // Re-establish DB mock implementations (mockReset: true wipes them between tests).
        mockGetOpenPositionCount.get.mockReturnValue({ count: 0 });
        mockPositionsForRisk.mockReturnValue(positions());

        // Re-set env vars for risk config (Map of imported module needs fresh canSnipe binding).
        process.env.MAX_OPEN_POSITIONS = '5';
        process.env.MAX_TOTAL_EXPOSURE = '10.0';
        process.env.DAILY_LOSS_PCT = '10';
        process.env.SNIPE_COOLDOWN_MS = '60000';
        process.env.MAX_POSITION_SIZE = '0.1';

        // Re-import canSnipe so the new logger mock takes effect.
        const mod = await import('../../src/risk/riskManager.ts');
        await initForTest();
        canSnipeLocal = mod.canSnipe;
    });

    it('returns {allowed: false, reason: "daily_loss_limit"} AND emits log.warn with structured payload when daily loss exceeded', () => {
        // Setup: daily realized loss exceeds 10% of maxCapital (threshold = -0.1)
        mockPositionsForRisk.mockReturnValue(positions({ buy: buyRow(1, 'eth', '0.15', 'sold', '1000'), sells: [sellRow(2, 1, 'eth', 'sell', '1000', '0')] }));

        const result = canSnipeLocal('eth', '0.05', '1.0');

        // D-04 observable effect 1: function-return state
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('daily_loss_limit');

        // D-04 observable effect 2: structured pino warn emission (per src/riskManager.ts log.warn shape)
        expect(warnMock).toHaveBeenCalledWith(
            expect.objectContaining({
                chain: 'eth',
                reason: 'daily_loss_limit',
            }),
            expect.any(String),
        );
    });
});
