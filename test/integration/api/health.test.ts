// test/integration/api/health.test.ts
// Health endpoint tests: 200 ok when connected, 503 degraded when disconnected.
//
// Phase 28 plan 28-23 (TEST-06, D-07): rewritten in place on the real modules. The database and risk manager are
// no longer faked: positions are written by the bot's own trade statements into the file's temporary database
// (test/rails/initSetup.ts), and the route's position numbers are what the real risk manager reads back from them.
// Each chain context is made of real parts (test/fixtures/api.fixtures.ts): its ethers provider asks a loopback
// JSON-RPC node in this file for the block number, or a loopback port nothing listens on (disconnected).
// Nothing here is mocked.
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createMockChainContext } from '../../fixtures/api.fixtures.ts';
import { initForTest } from '../../rails/initSetup.ts';

const { healthRoutes, healthDetailRoutes } = await import('../../../src/api/routes/health.ts');
const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
const db = await import('../../../src/infra/db/index.ts');
await initForTest();

const BLOCK = 12_345_678;

/** A loopback JSON-RPC node that answers eth_blockNumber with BLOCK and records every method asked. */
interface LoopbackNode {
    url: string;
    methods: string[];
    close(): Promise<void>;
}

function rpcAnswer(req: unknown): unknown {
    const { id, method } = req as { id?: unknown; method?: unknown };
    if (method === 'eth_blockNumber') return { jsonrpc: '2.0', id, result: '0x' + BLOCK.toString(16) };
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not served: ${String(method)}` } };
}

function listenLoopback(server: http.Server): Promise<number> {
    return new Promise((done) =>
        server.listen(0, '127.0.0.1', () => {
            done((server.address() as AddressInfo).port);
        }),
    );
}

async function startNode(): Promise<LoopbackNode> {
    const methods: string[] = [];
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const reqs = Array.isArray(body) ? (body as unknown[]) : [body];
            for (const r of reqs) methods.push(String((r as { method?: unknown }).method));
            const answers = reqs.map(rpcAnswer);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(Array.isArray(body) ? answers : answers[0]));
        });
    });
    const port = await listenLoopback(server);
    return {
        url: `http://127.0.0.1:${port}/`,
        methods,
        close: () =>
            new Promise<void>((done) =>
                server.close(() => {
                    done();
                }),
            ),
    };
}

/** A loopback URL nothing listens on: a port taken and released. */
async function deadUrl(): Promise<string> {
    const server = http.createServer();
    const port = await listenLoopback(server);
    await new Promise<void>((done) =>
        server.close(() => {
            done();
        }),
    );
    return `http://127.0.0.1:${port}/`;
}

function parseBody(text: string): Record<string, unknown> {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`not a JSON object: ${text}`);
    return value as Record<string, unknown>;
}

/** GET `path` on an http server serving `app` on a loopback port. */
async function requestHealth(app: express.Express, path = '/health'): Promise<{ status: number; body: Record<string, unknown> }> {
    const server = http.createServer(app);
    const port = await listenLoopback(server);
    try {
        return await new Promise((done, fail) => {
            const req = http.request({ hostname: '127.0.0.1', port, path, method: 'GET', agent: false }, (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    done({ status: res.statusCode ?? 0, body: parseBody(Buffer.concat(chunks).toString('utf8')) });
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

const ETH = 10n ** 18n;
const nowSec = (): number => Math.floor(Date.now() / 1000);

/** A buy row written by the bot's own insert statement; returns its id. */
function writeBuy(token: string, chain: string, costWei: bigint): number {
    return Number(
        db.insertTrade.run({
            token,
            chain,
            action: 'buy',
            txHash: `0x${token.slice(2, 10).padEnd(64, '1')}`,
            block: null,
            timestamp: nowSec() - 600,
            amountIn: costWei.toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        }).lastInsertRowid,
    );
}

let node: LoopbackNode;
let offline: string;

beforeAll(async () => {
    node = await startNode();
    offline = await deadUrl();
    // Two open positions (an ETH one of 0.05 ETH, a BSC one of 0.2 BNB) and an ETH position of 0.06 ETH sold
    // 10 minutes ago for 0.08 ETH with 0.001 ETH of sell gas: a realized 0.019 ETH within the last 24 h.
    writeBuy('0x00000000000000000000000000000000000000a1', 'eth', (5n * ETH) / 100n);
    writeBuy('0x00000000000000000000000000000000000000b1', 'bsc', (2n * ETH) / 10n);
    const closed = writeBuy('0x00000000000000000000000000000000000000c1', 'eth', (6n * ETH) / 100n);
    db.insertTrade.run({
        token: '0x00000000000000000000000000000000000000c1',
        chain: 'eth',
        action: 'sell',
        txHash: `0x${'c2'.repeat(32)}`,
        block: null,
        timestamp: nowSec() - 300,
        amountIn: '1000',
        amountOut: ((8n * ETH) / 100n).toString(),
        gasCost: (ETH / 1000n).toString(),
        priceAtAction: null,
        status: 'sold',
        poolType: 'v2',
        feeTier: null,
        dexName: 'uniswap-v2',
        buyTradeId: closed,
    });
    db.updateTradeStatusById.run('sold', closed);
});

afterAll(async () => {
    await node.close();
});

const liveCtx = () => createMockChainContext({ httpRpcUrl: node.url });

describe('GET /health', () => {
    it('returns 200 with status ok when chain connected', async () => {
        const ctx = liveCtx();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.status).toBe('ok');
        expect(body).toHaveProperty('version');
        expect(typeof body.version).toBe('string');
        expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
        expect((body.chains as Array<Record<string, unknown>>)[0]?.connected).toBe(true);
        expect((body.positions as Record<string, unknown>).open).toBeTypeOf('number');
        // What the real risk manager reads from the rows written above: two open buys, the deployed cost per
        // currency, and the sold position's 0.08 - 0.06 - 0.001 ETH.
        expect(body.positions).toEqual({ open: 2, totalExposureByCurrency: { ETH: 0.05, BNB: 0.2 }, dailyPnLByCurrency: { ETH: 0.019 } });
        expect(body.uptime).toBeTypeOf('number');
    });

    it('returns 503 when chain disconnected', async () => {
        const ctx = createMockChainContext({ httpRpcUrl: offline });
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(503);
        expect(body.status).toBe('degraded');
        expect((body.chains as Array<Record<string, unknown>>)[0]).toMatchObject({ name: 'eth', connected: false, latestBlock: null });
    });

    it('returns chain details', async () => {
        const ctx = liveCtx();
        const app = express();
        app.use('/health', healthRoutes([ctx]));
        const asked = node.methods.length;

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        const chains = body.chains as Array<Record<string, unknown>>;
        expect(chains[0]?.name).toBe('eth');
        expect(chains[0]?.latestBlock).toBe(BLOCK);
        // The block number came from the node: one eth_blockNumber request, nothing else.
        expect(node.methods.slice(asked)).toEqual(['eth_blockNumber']);
    });

    // D-19: Telegram status tests
    it('includes telegramConnected: true when getter reports connected', async () => {
        const ctx = liveCtx();
        const getTelegramStatus = () => ({ connected: true, error: null });
        const app = express();
        app.use('/health', healthRoutes([ctx], getTelegramStatus));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(true);
        expect(body.telegramError).toBeNull();
    });

    it('includes telegramConnected: false when getter reports not configured', async () => {
        const ctx = liveCtx();
        const getTelegramStatus = () => ({ connected: false, error: 'Not configured' });
        const app = express();
        app.use('/health', healthRoutes([ctx], getTelegramStatus));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(false);
        expect(body.telegramError).toBe('Not configured');
    });

    it('defaults telegramConnected to false when no getter provided', async () => {
        const ctx = liveCtx();
        const app = express();
        // No getTelegramStatus parameter
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        expect(status).toBe(200);
        expect(body.telegramConnected).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Phase 17 / DEBT-05 retroactive harm-prevention block.
// Phase 8 DASH/MON: /health body.version emits the package.json version field
// (INT-HEALTH-VERSION closure from v6.16-MILESTONE-AUDIT.md line 167).
// ---------------------------------------------------------------------------

describe('Phase 8 harm-prevention: DASH/MON /health emits version from package.json (INT-HEALTH-VERSION closure)', () => {
    it('GET /health response body.version equals package.json version field exactly', async () => {
        const pkg = parseBody(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));

        const ctx = liveCtx();
        const app = express();
        app.use('/health', healthRoutes([ctx]));

        const { status, body } = await requestHealth(app);

        // D-04 observable effect 1: 200 OK
        expect(status).toBe(200);
        // D-04 observable effect 2: version field present and string-typed
        expect(typeof body.version).toBe('string');
        // D-04 observable effect 3: dynamic equality with package.json (MATERIALLY STRONGER than the existing semver-only check at lines 57-72;
        // semver regex passes against any '1.0.0'-shaped string, but `.toBe(pkg.version)` falsifies if pkg.version → body.version flow breaks).
        expect(body.version).toBe(pkg.version);
        // D-04 observable effect 4: still semver-shaped (regression guard against non-semver string sneaking in)
        expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    });

    // Plan 24-12 (AUD-TX-002, D-05; review L289@0b6e6a0): the quarantine of a ceiling-blocked wallet is visible.
    // Plan 24-28 Task 2 (AUD-API-026, IN-36): at the authenticated GET /api/health/detail (healthDetailRoutes), never on
    // the unauthenticated /health.
    it('reports stuckWallets: [] when no wallet is stuck, and a marked wallet until its mark is cleared', async () => {
        const app = express();
        app.use('/health', healthRoutes([liveCtx()]));
        app.use('/api/health', healthDetailRoutes([liveCtx()]));
        const requestDetail = () => requestHealth(app, '/api/health/detail');
        expect((await requestDetail()).body.stuckWallets).toEqual([]);
        nonceAuthority.markWalletStuck('eth', '0xAbC0000000000000000000000000000000000001', {
            nonce: 7,
            hash: '0x' + '11'.repeat(32),
            since: 1_700_000_000_000,
            reason: 'test',
            ownerOp: 'test',
            takeoverBlocked: false,
        });
        try {
            expect((await requestDetail()).body.stuckWallets).toEqual([
                {
                    chain: 'eth',
                    wallet: '0xabc0000000000000000000000000000000000001',
                    nonce: 7,
                    hash: '0x' + '11'.repeat(32),
                    since: 1_700_000_000_000,
                    reason: 'test',
                    ownerOp: 'test',
                    takeoverBlocked: false,
                },
            ]);
            expect('stuckWallets' in (await requestHealth(app)).body).toBe(false);
        } finally {
            nonceAuthority.clearWalletStuck('eth', '0xabc0000000000000000000000000000000000001');
        }
        expect((await requestDetail()).body.stuckWallets).toEqual([]);
    });
});
