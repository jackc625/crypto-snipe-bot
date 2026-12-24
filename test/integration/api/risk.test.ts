// test/integration/api/risk.test.ts
// Tests for GET /api/risk/exposure, /pnl, /limits endpoints.
// Verifies portfolio exposure, cumulative P&L, and risk limit utilization.
//
// Phase 28 plan 28-24 (TEST-06, D-07, AUD-TESTI-012): rewritten in place on the real modules. The database and the
// risk manager are no longer faked: each position is written into the file's temporary database
// (test/rails/initSetup.ts) by the bot's own write paths, amounts in wei as the bot stores them: the landed buy's row
// and its receipt gas (insertTradeInTransaction with setBuyGasWei), the exit monitor's seed of the position's token
// total (upsertExitState), each landed sell's row (recordLandedExitSell) and the close of the buy row
// (updateTradeStatusById). The route's exposure, P&L series and limits are what the real risk manager computes from
// them, with the limits it read at its init (test/.env.test). Each chain context is made of real parts
// (test/fixtures/api.fixtures.ts); the risk routes never use its provider. Nothing here is mocked.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMockChainContext } from '../../fixtures/api.fixtures.ts';
import { initForTest } from '../../rails/initSetup.ts';
import { clearPositions } from '../../helpers/riskRows.ts';

const { riskRoutes } = await import('../../../src/api/routes/risk.ts');
const db = await import('../../../src/infra/db/index.ts');
await initForTest();

const ETH = 10n ** 18n;
/** `n` thousandths of a whole ETH or BNB, in wei. */
const milli = (n: number): bigint => (BigInt(n) * ETH) / 1000n;
const DAY = 24 * 60 * 60;
const nowSec = (): number => Math.floor(Date.now() / 1000);

/** A token address numbered n. */
const token = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`;
/** A transaction hash numbered n. */
const txHash = (n: number): string => `0x${n.toString(16).padStart(64, '0')}`;
let nextHash = 1;

interface BuySpec {
    token: string;
    chain?: string;
    costWei: bigint;
    gasWei?: bigint;
    /** The position's token total, seeded by the exit monitor; omitted: not seeded (unknown). */
    units?: bigint;
    timestamp: number;
}

/** A landed buy's row and its receipt gas, written as the buy writer writes them, and the monitor's seed; returns its id. */
function writeBuy(spec: BuySpec): number {
    const id = db.insertTradeInTransaction(
        {
            token: spec.token,
            chain: spec.chain ?? 'eth',
            action: 'buy',
            txHash: txHash(nextHash++),
            block: 100,
            timestamp: spec.timestamp,
            amountIn: spec.costWei.toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        },
        (tradeId) => {
            if (spec.gasWei !== undefined) db.setBuyGasWei.run(spec.gasWei.toString(), tradeId);
        },
    );
    if (spec.units !== undefined) {
        db.upsertExitState.run({
            tradeId: id,
            entryPrice: 1,
            highWaterMark: 1,
            trailingActivated: 0,
            partialTiersCompleted: '[]',
            originalTokenAmount: spec.units.toString(),
            urgencyStartTs: spec.timestamp * 1000,
            volatilitySamples: '[]',
        });
    }
    return id;
}

interface SellSpec {
    buyId: number;
    token: string;
    chain?: string;
    action: 'sell' | 'partial_sell';
    units: bigint;
    proceedsWei: bigint;
    gasWei: bigint;
    timestamp: number;
}

/** A landed sell's row, linked to its buy row, as the exit writes it; a full sell also closes the buy row. */
function writeSell(spec: SellSpec): void {
    db.recordLandedExitSell(null, {
        token: spec.token,
        chain: spec.chain ?? 'eth',
        action: spec.action,
        txHash: txHash(nextHash++),
        block: 200,
        timestamp: spec.timestamp,
        amountIn: spec.units.toString(),
        amountOut: spec.proceedsWei.toString(),
        gasCost: spec.gasWei.toString(),
        priceAtAction: null,
        status: 'sold',
        poolType: 'v2',
        feeTier: null,
        dexName: 'uniswap-v2',
        buyTradeId: spec.buyId,
    });
    if (spec.action === 'sell') db.updateTradeStatusById.run('sold', spec.buyId);
}

/** A position bought for `costWei` and sold whole for `proceedsWei`, no gas, sold at `at`. */
function writeClosed(addr: string, chain: string, costWei: bigint, proceedsWei: bigint, at: number): void {
    const buyId = writeBuy({ token: addr, chain, costWei, units: 1000n, timestamp: at - 60 });
    writeSell({ buyId, token: addr, chain, action: 'sell', units: 1000n, proceedsWei, gasWei: 0n, timestamp: at });
}

// Two enabled chains with 5.0 of max capital each.
const contexts = [createMockChainContext({ maxCapital: '5.0' }), createMockChainContext({ name: 'bsc', displayName: '[BSC]', chainId: 56, maxCapital: '5.0' })];

function listenLoopback(server: http.Server): Promise<number> {
    return new Promise((done) =>
        server.listen(0, '127.0.0.1', () => {
            done((server.address() as AddressInfo).port);
        }),
    );
}

/** GET `path` on an http server serving the risk routes on a loopback port; the JSON answer. */
async function request(path: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const app = express();
    app.use('/', riskRoutes(contexts));
    const server = http.createServer(app);
    const port = await listenLoopback(server);
    try {
        return await new Promise((done, fail) => {
            const req = http.request({ hostname: '127.0.0.1', port, path, method: 'GET', agent: false }, (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    done({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> });
                });
            });
            req.on('error', fail);
            req.end();
        });
    } finally {
        await new Promise<void>((done) =>
            server.close(() => {
                done();
            }),
        );
    }
}

beforeEach(() => {
    // Each case reads only the positions it writes.
    clearPositions(db);
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('GET /api/risk/exposure', () => {
    // Plan 24-28 Task 3 (AUD-API-027, 24-REVIEW.md IN-38, D-21): the old case "returns total and byChain exposure"
    // pinned the mixed-currency `total`; its counterpart: by chain and by currency, no total.
    it('returns byChain and byCurrency exposure, and no total adding ETH and BNB', async () => {
        // Open positions: 0.5 and 1.0 ETH on eth, 1.0 BNB on bsc; a closed eth position deploys nothing.
        const t0 = nowSec() - 3600;
        writeBuy({ token: token(1), costWei: milli(500), timestamp: t0 });
        writeBuy({ token: token(2), costWei: milli(1000), timestamp: t0 });
        writeBuy({ token: token(3), chain: 'bsc', costWei: milli(1000), timestamp: t0 });
        writeClosed(token(4), 'eth', milli(700), milli(800), t0 + 60);

        const res = await request('/exposure');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ byChain: { eth: 1.5, bsc: 1.0 }, byCurrency: { ETH: 1.5, BNB: 1.0 } });
    });

    it('returns zero exposure when no positions', async () => {
        const res = await request('/exposure');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ byChain: {}, byCurrency: {} });
    });
});

describe('GET /api/risk/pnl', () => {
    it('returns cumulative data points from per-event sell data (D-07)', async () => {
        // Each event's cost-basis P&L, as the risk manager's positionCostShares charges it (plan 24-09 Task 9): 0xa,
        // bought for 0.05 ETH with 0.001 ETH of buy gas, 1000 units: a half-position partial (0.03 - 0.025 cost share -
        // 0.0005 buy-gas share - 0.001 gas = 0.0035), then the closing sell (0.04 - 0.025 - 0.0005 - 0.001 = 0.0135);
        // 0xb on bsc, a whole-position sell (0.15 - 0.05 - 0.001 - 0.001 = 0.098).
        const t0 = nowSec() - 3 * DAY;
        const a = writeBuy({ token: token(0xa), costWei: milli(50), gasWei: milli(1), units: 1000n, timestamp: t0 });
        writeSell({ buyId: a, token: token(0xa), action: 'partial_sell', units: 500n, proceedsWei: milli(30), gasWei: milli(1), timestamp: t0 + 2000 });
        writeSell({ buyId: a, token: token(0xa), action: 'sell', units: 500n, proceedsWei: milli(40), gasWei: milli(1), timestamp: t0 + 3000 });
        const b = writeBuy({ token: token(0xb), chain: 'bsc', costWei: milli(50), gasWei: milli(1), units: 1000n, timestamp: t0 + 4000 });
        writeSell({ buyId: b, token: token(0xb), chain: 'bsc', action: 'sell', units: 1000n, proceedsWei: milli(150), gasWei: milli(1), timestamp: t0 + 5000 });

        const res = await request('/pnl?range=7d');

        expect(res.status).toBe(200);
        // Plan 24-28 (AUD-API-033, D-21): one running series per native currency. The old pin added the bsc event to
        // the eth events' line (0.0035, 0.017, 0.115: ETH plus BNB); each currency now runs on its own: ETH 0.0035
        // then + 0.0135, BNB 0.098.
        expect(res.body.dataPoints).toBeUndefined();
        expect(res.body.seriesByCurrency).toEqual({
            ETH: [
                { time: t0 + 2000, value: 0.0035 },
                { time: t0 + 3000, value: 0.017 },
            ],
            BNB: [{ time: t0 + 5000, value: 0.098 }],
        });
    });

    it('defaults to 7d range', async () => {
        // A sale 8 days ago and one 6 days ago: with no range, the series starts 7 days back.
        const sixDaysAgo = nowSec() - 6 * DAY;
        writeClosed(token(1), 'eth', milli(100), milli(150), sixDaysAgo - 2 * DAY);
        writeClosed(token(2), 'eth', milli(100), milli(120), sixDaysAgo);

        const res = await request('/pnl');

        expect(res.status).toBe(200);
        expect(res.body.range).toBe('7d');
        expect(res.body.seriesByCurrency).toEqual({ ETH: [{ time: sixDaysAgo, value: 0.02 }], BNB: [] });
    });

    it('returns empty data points when no sell events exist', async () => {
        // An open position with no sale yet.
        writeBuy({ token: token(1), costWei: milli(100), timestamp: nowSec() - 3600 });

        const res = await request('/pnl?range=all');

        expect(res.status).toBe(200);
        // Each enabled chain's currency is listed, empty (AUD-API-033).
        expect(res.body.seriesByCurrency).toEqual({ ETH: [], BNB: [] });
    });

    it('handles all range values', async () => {
        // Sales 1 hour, 10 days and 40 days ago, each 0.01 ETH of profit.
        const at = [nowSec() - 3600, nowSec() - 10 * DAY, nowSec() - 40 * DAY];
        at.forEach((t, i) => {
            writeClosed(token(i + 1), 'eth', milli(100), milli(110), t);
        });
        const series = async (range: string): Promise<{ range: unknown; eth: unknown }> => {
            const res = await request(`/pnl?range=${range}`);
            return { range: res.body.range, eth: (res.body.seriesByCurrency as Record<string, unknown>).ETH };
        };

        expect(await series('24h')).toEqual({ range: '24h', eth: [{ time: at[0], value: 0.01 }] });
        expect(await series('30d')).toEqual({
            range: '30d',
            eth: [
                { time: at[1], value: 0.01 },
                { time: at[0], value: 0.02 },
            ],
        });
        expect(await series('all')).toEqual({
            range: 'all',
            eth: [
                { time: at[2], value: 0.01 },
                { time: at[1], value: 0.02 },
                { time: at[0], value: 0.03 },
            ],
        });
    });
});

describe('GET /api/risk/limits', () => {
    it('returns position limit, exposure limit, and daily loss utilization', async () => {
        // Three open eth positions of 0.5 ETH, and an eth position bought for 0.3 ETH and sold 10 minutes ago for 0.05
        // ETH: a realized 0.25 ETH loss within 24 hours, half of eth's 0.5 ETH breaker (5.0 x DAILY_LOSS_PCT 10 %).
        const t0 = nowSec() - 3600;
        for (let i = 1; i <= 3; i++) writeBuy({ token: token(i), costWei: milli(500), timestamp: t0 });
        writeClosed(token(9), 'eth', milli(300), milli(50), nowSec() - 600);

        const res = await request('/limits');

        expect(res.status).toBe(200);
        expect(res.body.positionLimit).toEqual({ used: 3, max: 10 });
        // Plan 24-28 Task 3 (AUD-API-027, D-21): the exposure used per currency (was `used`, every currency added).
        expect(res.body.exposureLimit).toEqual({ usedByCurrency: { ETH: 1.5 }, max: 10.0 });
        // Plan 24-09 Task 12 (AUD-API-017, OD-58, D-21): the old pin "daily loss is the sum across chains
        // (-0.25 x 2 = -0.5)" pinned the bug; its counterpart: each enabled chain's loss against its own breaker, for
        // the max capital canSnipe uses, and no summed amount.
        expect(res.body.dailyLoss).toEqual({
            limitPct: 10,
            byChain: {
                eth: { lossWei: milli(250).toString(), thresholdWei: milli(500).toString(), pct: 50 },
                bsc: { lossWei: '0', thresholdWei: milli(500).toString(), pct: 0 },
            },
        });
    });

    // Plan 24-09 Task 2 (AUD-API-003): the old case "reads risk config from environment variables"
    // pinned the bug; its counterpart: the route reports the risk manager's enforced limits, whatever
    // the environment holds at request time.
    it('reports the limits the risk manager enforces (getRiskLimits), not the environment at request time', async () => {
        // The risk manager read 10, 10.0 and 10 at its init (test/.env.test); the environment now says otherwise.
        vi.stubEnv('MAX_OPEN_POSITIONS', '20');
        vi.stubEnv('MAX_TOTAL_EXPOSURE', '50.0');
        vi.stubEnv('DAILY_LOSS_PCT', '5');

        const res = await request('/limits');

        expect((res.body.positionLimit as Record<string, unknown>).max).toBe(10);
        expect((res.body.exposureLimit as Record<string, unknown>).max).toBe(10);
        expect((res.body.dailyLoss as Record<string, unknown>).limitPct).toBe(10);
    });
});
