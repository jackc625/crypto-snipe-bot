// test/integration/api/trades.test.ts
// Tests for GET /api/trades and GET /api/trades/export endpoints.
// Verifies pagination, filtering, and CSV export.
//
// Phase 28 plan 28-24 (TEST-06, D-07, AUD-TESTI-012): rewritten in place on the real modules. The database is no longer
// faked: each position is written into the file's temporary database (test/rails/initSetup.ts) by the bot's own write
// paths, amounts in wei as the bot stores them: the landed buy's row and its receipt gas (insertTradeInTransaction with
// setBuyGasWei), each landed sell's row (recordLandedExitSell) and the close of the buy row (updateTradeStatusById). The
// route reads them back through the real getPnL, and each case asserts the numbers it shows. Nothing here is mocked.
import { beforeEach, describe, it, expect } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { initForTest } from '../../rails/initSetup.ts';

const { tradeRoutes } = await import('../../../src/api/routes/trades.ts');
const db = await import('../../../src/infra/db/index.ts');
await initForTest();

const ETH = 10n ** 18n;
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
    timestamp: number;
    poolType?: string;
    feeTier?: number | null;
}

/** A landed buy's row and its receipt gas, written as the buy writer writes them; returns its id. */
function writeBuy(spec: BuySpec): number {
    return db.insertTradeInTransaction(
        {
            token: spec.token,
            chain: spec.chain ?? 'eth',
            action: 'buy',
            txHash: txHash(nextHash++),
            block: 100,
            timestamp: spec.timestamp,
            amountIn: spec.costWei.toString(),
            amountOut: '1000000',
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: spec.poolType ?? 'v2',
            feeTier: spec.feeTier ?? null,
            dexName: spec.poolType === 'v3' ? 'uniswap-v3' : 'uniswap-v2',
        },
        (id) => {
            if (spec.gasWei !== undefined) db.setBuyGasWei.run(spec.gasWei.toString(), id);
        },
    );
}

interface SellSpec {
    buyId: number;
    token: string;
    chain?: string;
    action: 'sell' | 'partial_sell';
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
        amountIn: '500000',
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

/**
 * A closed position bought for 0.05 ETH with 0.001 ETH of buy gas and sold `sells` times for 0.1 ETH in total with
 * 0.001 ETH of sell gas in total: a realized 0.1 - 0.05 - 0.001 - 0.001 = 0.048 ETH. Bought at `at`, last sold 1000 s
 * later.
 */
function writeClosedPosition(addr: string, at: number, opts: { chain?: string; poolType?: string; feeTier?: number | null; sells?: number } = {}): number {
    const buyId = writeBuy({
        token: addr,
        chain: opts.chain,
        costWei: (5n * ETH) / 100n,
        gasWei: ETH / 1000n,
        timestamp: at,
        poolType: opts.poolType,
        feeTier: opts.feeTier,
    });
    const sells = opts.sells ?? 1;
    // Each partial sell takes an equal share; the closing sell takes what is left, so the totals are exact.
    const share = (total: bigint, i: number): bigint => (i < sells ? total / BigInt(sells) : total - (total / BigInt(sells)) * BigInt(sells - 1));
    for (let i = 1; i <= sells; i++) {
        writeSell({
            buyId,
            token: addr,
            chain: opts.chain,
            action: i === sells ? 'sell' : 'partial_sell',
            proceedsWei: share(ETH / 10n, i),
            gasWei: share(ETH / 1000n, i),
            timestamp: at + Math.round((1000 * i) / sells),
        });
    }
    return buyId;
}

function listenLoopback(server: http.Server): Promise<number> {
    return new Promise((done) =>
        server.listen(0, '127.0.0.1', () => {
            done((server.address() as AddressInfo).port);
        }),
    );
}

interface Reply {
    status: number;
    text: string;
    headers: http.IncomingHttpHeaders;
}

/** GET `path` on an http server serving the trades routes on a loopback port. */
async function request(path: string): Promise<Reply> {
    const app = express();
    app.use('/', tradeRoutes());
    const server = http.createServer(app);
    const port = await listenLoopback(server);
    try {
        return await new Promise((done, fail) => {
            const req = http.request({ hostname: '127.0.0.1', port, path, method: 'GET', agent: false }, (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), headers: res.headers });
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

interface TradeRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    pnl: number;
    sellCount: number;
    buyTime: number;
    sellTime: number | null;
    durationHeld: number | null;
    buyCost: string | null;
    buyGas: string | null;
    sellRevenue: number;
    sellGas: number;
    poolType: string;
    feeTier: number | null;
}

interface TradeList {
    trades: TradeRow[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

async function listTrades(path: string): Promise<TradeList> {
    const reply = await request(path);
    expect(reply.status).toBe(200);
    return JSON.parse(reply.text) as TradeList;
}

function first(list: TradeList): TradeRow {
    const row = list.trades[0];
    if (row === undefined) throw new Error('no trade listed');
    return row;
}

beforeEach(() => {
    // Each case reads only the positions it writes.
    db.requireDb().prepare('DELETE FROM trades').run();
});

describe('GET /api/trades', () => {
    it('filters trades by chain', async () => {
        const t0 = nowSec() - 3600;
        writeClosedPosition(token(0xa), t0, { chain: 'eth' });
        writeClosedPosition(token(0xb), t0 + 10, { chain: 'bsc' });

        const list = await listTrades('/?chain=eth');

        expect(list.trades.map((t) => [t.token, t.chain])).toEqual([[token(0xa), 'eth']]);
        expect(list.pagination.total).toBe(1);
    });

    it('paginates results', async () => {
        // 30 positions, newest first: token 0 is the newest, so page 2 of 10 starts at token 10.
        const t0 = nowSec() - 3600;
        for (let i = 0; i < 30; i++) writeBuy({ token: token(i + 1), costWei: ETH / 100n, timestamp: t0 - i });

        const list = await listTrades('/?page=2&limit=10');

        expect(list.trades).toHaveLength(10);
        expect(list.pagination).toEqual({ page: 2, limit: 10, total: 30, totalPages: 3 });
        expect(list.trades.map((t) => t.token)).toEqual(Array.from({ length: 10 }, (_, i) => token(i + 11)));
    });

    it('defaults to 7 day time range', async () => {
        // A position bought 8 days ago and one bought 6 days ago: with no from, only the second is listed.
        writeBuy({ token: token(0x8), costWei: ETH / 100n, timestamp: nowSec() - 8 * DAY });
        writeBuy({ token: token(0x6), costWei: ETH / 100n, timestamp: nowSec() - 6 * DAY });

        const list = await listTrades('/');

        expect(list.trades.map((t) => t.token)).toEqual([token(0x6)]);
        expect(list.pagination.total).toBe(1);
    });

    it('returns all column groups per D-27', async () => {
        const t0 = nowSec() - 3600;
        const buyId = writeClosedPosition(token(0xabc), t0, { poolType: 'v3', feeTier: 3000 });

        const trade = first(await listTrades('/'));

        expect(trade).toEqual({
            id: buyId,
            // Core: 0.1 - 0.05 - 0.001 - 0.001 ETH, from the wei rows.
            token: token(0xabc),
            chain: 'eth',
            action: 'closed',
            pnl: 0.048,
            sellCount: 1,
            // Timing
            buyTime: t0,
            sellTime: t0 + 1000,
            durationHeld: 1000,
            // Amounts
            buyCost: '0.05',
            buyGas: '0.001',
            sellRevenue: 0.1,
            sellGas: 0.001,
            // Exit
            poolType: 'v3',
            feeTier: 3000,
        });
    });

    it('includes sellCount in response per D-02', async () => {
        // Two partial sells, then the closing sell: three sell rows linked to the buy.
        writeClosedPosition(token(0xabc), nowSec() - 3600, { sells: 3 });

        const trade = first(await listTrades('/'));

        expect(trade.sellCount).toBe(3);
        expect(trade.action).toBe('closed');
        expect(trade.sellRevenue).toBe(0.1);
        expect(trade.pnl).toBe(0.048);
    });

    it('shows open status for pending buy with partial sells', async () => {
        // Bought for 0.05 ETH with 0.001 ETH of gas, a partial sell for 0.02 ETH with 0.0005 ETH of gas: still held.
        const t0 = nowSec() - 3600;
        const addr = token(0xdef);
        const buyId = writeBuy({ token: addr, costWei: (5n * ETH) / 100n, gasWei: ETH / 1000n, timestamp: t0 });
        writeSell({ buyId, token: addr, action: 'partial_sell', proceedsWei: (2n * ETH) / 100n, gasWei: ETH / 2000n, timestamp: t0 + 500 });

        const trade = first(await listTrades('/'));

        // Open although sell_time is set (a partial sell was taken).
        expect(trade.action).toBe('open');
        expect(trade.sellCount).toBe(1);
        expect(trade.sellTime).toBe(t0 + 500);
        expect(trade.pnl).toBe(-0.0315);
    });

    it('filters by outcome profit', async () => {
        const t0 = nowSec() - 3600;
        writeClosedPosition(token(0xa), t0);
        // Bought for 0.05 ETH, sold for 0.01 ETH with 0.001 ETH of gas: -0.041 ETH.
        const lossId = writeBuy({ token: token(0xb), costWei: (5n * ETH) / 100n, timestamp: t0 + 10 });
        writeSell({ buyId: lossId, token: token(0xb), action: 'sell', proceedsWei: ETH / 100n, gasWei: ETH / 1000n, timestamp: t0 + 20 });

        const list = await listTrades('/?outcome=profit');

        expect(list.trades.map((t) => [t.token, t.pnl])).toEqual([[token(0xa), 0.048]]);
        expect((await listTrades('/?outcome=loss')).trades.map((t) => [t.token, t.pnl])).toEqual([[token(0xb), -0.041]]);
    });
});

describe('GET /api/trades/export', () => {
    it('exports CSV with correct headers', async () => {
        const t0 = nowSec() - 3600;
        writeClosedPosition(token(0xabc), t0);

        const res = await request('/export');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain('attachment');
        expect(res.headers['content-disposition']).toContain('trades-');
        const iso = (s: number): string => new Date(s * 1000).toISOString();
        expect(res.text.split('\n')).toEqual([
            'Token,Chain,P&L,Sell Count,Buy Cost,Buy Gas,Sell Revenue,Sell Gas,Buy Time,Sell Time,Duration (s),Pool Type,Fee Tier',
            `${token(0xabc)},eth,0.048,1,0.05,0.001,0.1,0.001,${iso(t0)},${iso(t0 + 1000)},1000,v2,`,
        ]);
    });

    it('exports all matching trades without pagination', async () => {
        const t0 = nowSec() - 3600;
        for (let i = 0; i < 30; i++) writeBuy({ token: token(i + 1), costWei: ETH / 100n, timestamp: t0 - i });

        const res = await request('/export');

        // Header + 30 data rows = 31 lines
        const lines = res.text.split('\n');
        expect(lines.length).toBe(31);
    });
});
