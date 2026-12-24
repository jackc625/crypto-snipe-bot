// test/unit/riskManager.test.ts
// Unit tests for risk manager gate checks.
//
// Phase 28 plan 28-29 Task 2 (D-07, AUD-TESTU-017, AUD-TESTU-015): the database fake is removed. canSnipe and
// getPortfolioExposure run the real statements (getOpenPositionCount, positionsForRisk, selectUnresolvedIntents)
// on the file's temporary database (test/rails/initSetup.ts), whose positions are written by the bot's own write
// paths in wei (test/helpers/riskRows.ts). The risk limits go through vi.stubEnv, restored after each case. Only
// the logger is faked.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initForTest } from '../rails/initSetup.ts';
import { clearPositions, milli, tokenAddress, writeBuy, writeSell } from '../helpers/riskRows.ts';

// The root logger's methods too: the real database module logs at init (its migration lines).
vi.mock('../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
        }),
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
        error: vi.fn(),
    },
}));

type DbModule = typeof import('../../src/infra/db/index.ts');

let db: DbModule;
let canSnipe: (typeof import('../../src/risk/riskManager.ts'))['canSnipe'];
let recordSnipe: (typeof import('../../src/risk/riskManager.ts'))['recordSnipe'];

const nowSec = (): number => Math.floor(Date.now() / 1000);

/** The risk limits the risk manager reads at its init. */
function stubRiskLimits(): void {
    vi.stubEnv('MAX_OPEN_POSITIONS', '5');
    vi.stubEnv('MAX_TOTAL_EXPOSURE', '10.0');
    vi.stubEnv('DAILY_LOSS_PCT', '10');
    vi.stubEnv('SNIPE_COOLDOWN_MS', '60000');
    vi.stubEnv('MAX_POSITION_SIZE', '0.1');
}

/** A 0.15 ETH position bought and sold whole for nothing in the last day: a realized loss of 0.15. */
function writeClosedAtTotalLoss(dbm: DbModule): void {
    const token = tokenAddress(1);
    const buyId = writeBuy(dbm, { token, chain: 'eth', costWei: milli(150), units: 1000n, timestamp: nowSec() - 120 });
    writeSell(dbm, { buyId, token, chain: 'eth', action: 'sell', units: 1000n, proceedsWei: 0n, gasWei: 0n, timestamp: nowSec() - 60 });
}

beforeEach(async () => {
    stubRiskLimits();

    db = await import('../../src/infra/db/index.ts');
    const mod = await import('../../src/risk/riskManager.ts');
    await initForTest();
    canSnipe = mod.canSnipe;
    recordSnipe = mod.recordSnipe;

    // Default: no position, so every check passes.
    clearPositions(db);
});

afterEach(() => {
    vi.unstubAllEnvs();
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
        writeClosedAtTotalLoss(db);
        const result = canSnipe('eth', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('daily_loss_limit');
    });

    it('returns {allowed:false, reason:"max_positions"} when max positions reached', () => {
        // Five open buys of 0.01 ETH each (the limit is 5), well under the exposure and capital caps.
        for (let n = 1; n <= 5; n++) writeBuy(db, { token: tokenAddress(n), chain: 'eth', costWei: milli(10), units: 1000n, timestamp: nowSec() - 60 });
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
        writeBuy(db, { token: tokenAddress(1), chain: 'bsc', costWei: milli(9960), timestamp: nowSec() - 60 });
        const result = canSnipe('bsc', '0.05', '1.0');
        expect(result.allowed).toBe(false);
        expect(result.reason).toBe('exposure_cap');
    });
});

describe('getPortfolioExposure with partial sells (Phase 10)', () => {
    it('returns exposure reduced by partial sell proceeds', async () => {
        // Plan 24-09 Task 9 (AUD-DB-013, D-21): an ETH position of 0.1 with 30 of its 100 token units sold
        // keeps 0.07 deployed (the unsold cost share, whatever the proceeds), and a BSC one of 0.15 BNB.
        const eth = tokenAddress(1);
        const ethBuy = writeBuy(db, { token: eth, chain: 'eth', costWei: milli(100), units: 100n, timestamp: nowSec() - 120 });
        writeSell(db, {
            buyId: ethBuy,
            token: eth,
            chain: 'eth',
            action: 'partial_sell',
            units: 30n,
            proceedsWei: milli(500),
            gasWei: 0n,
            timestamp: nowSec() - 60,
        });
        writeBuy(db, { token: tokenAddress(3), chain: 'bsc', costWei: milli(150), units: 1000n, timestamp: nowSec() - 120 });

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
    let dbLocal: DbModule;
    let canSnipeLocal: typeof import('../../src/risk/riskManager.ts').canSnipe;

    beforeEach(async () => {
        // The canonical logger mock at the top of this file creates a fresh `child()` per call
        // returning fresh `vi.fn()`s — meaning we cannot capture warn calls from the outside.
        // Override the mock for THIS describe block via vi.doMock + vi.resetModules + dynamic re-import.
        // (See test/unit/configEnvVar.test.ts for the canonical `expect.objectContaining` +
        // `expect.any(String)` shape.)

        warnMock = vi.fn();
        vi.doMock('../../src/infra/logger.ts', () => ({
            logger: {
                child: () => ({
                    info: vi.fn(),
                    warn: warnMock,
                    debug: vi.fn(),
                    error: vi.fn(),
                }),
                info: vi.fn(),
                warn: vi.fn(),
                debug: vi.fn(),
                error: vi.fn(),
            },
        }));
        vi.resetModules();

        // Re-import canSnipe so the new logger mock takes effect; the fresh database module opens its own
        // temporary database at initForTest, which this block's positions are written into.
        dbLocal = await import('../../src/infra/db/index.ts');
        const mod = await import('../../src/risk/riskManager.ts');
        await initForTest();
        canSnipeLocal = mod.canSnipe;
    });

    it('returns {allowed: false, reason: "daily_loss_limit"} AND emits log.warn with structured payload when daily loss exceeded', () => {
        // Setup: daily realized loss exceeds 10% of maxCapital (threshold = -0.1)
        writeClosedAtTotalLoss(dbLocal);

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
