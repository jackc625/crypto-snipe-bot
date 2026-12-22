// test/unit/forkCapture.test.ts
// Phase 24 plan 24-04 Task 3 — the pure parts of scripts/fork-capture.ts (no network: the logs are
// built with ethers' Interface.encodeEventLog in the shape a real receipt carries).

import { must } from '../helpers/must.ts';
import { describe, it, expect } from 'vitest';
import * as http from 'http';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { ethers } from 'ethers';
import {
    assertReadMethod,
    captureMain,
    classifyV3Removal,
    decodeV3RemovalLogs,
    decodeV2BurnTo,
    parseCandidates,
    resolveV2TokenSide,
    ETH_V3_LOCKERS,
    V3_POOL_EVENTS,
    V3_NPM_EVENTS,
    V2_PAIR_EVENTS,
    V3_NPM,
    V3_FACTORY,
    V2_FACTORY,
    WETH,
    type LogLike,
} from '../../scripts/fork-capture.ts';
import { HARDCODED_V3_ALLOWLIST } from '../../src/chain/index.ts';

const POOL = ethers.getAddress('0x1111111111111111111111111111111111111111');
const PAIR = ethers.getAddress('0x2222222222222222222222222222222222222222');
const TOKEN = ethers.getAddress('0x3333333333333333333333333333333333333333');
const RUGGER = ethers.getAddress('0x4444444444444444444444444444444444444444');
const LOCKER = must(ETH_V3_LOCKERS[0], 'the first ETH V3 locker');

function log(iface: ethers.Interface, name: string, address: string, args: unknown[]): LogLike {
    const ev = must(iface.getEvent(name), `the ${name} event`);
    const { data, topics } = iface.encodeEventLog(ev, args);
    return { address, data, topics };
}

/** A real-shaped NPM removal: DecreaseLiquidity + pool Burn (owner = NPM) + pool Collect + NPM Collect. */
function removal(amount: bigint, recipient: string): LogLike[] {
    return [
        log(V3_NPM_EVENTS, 'DecreaseLiquidity', V3_NPM, [7n, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Burn', POOL, [V3_NPM, -600, 600, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Collect', POOL, [V3_NPM, recipient, -600, 600, 10n, 20n]),
        log(V3_NPM_EVENTS, 'Collect', V3_NPM, [7n, recipient, 10n, 20n]),
    ];
}

describe('fork-capture classifier and resolvers', () => {
    it('a removal of >= 90 % of in-range liquidity to a non-locker classifies as a rug', () => {
        const r = decodeV3RemovalLogs(removal(950n, RUGGER));
        expect(r.burns).toHaveLength(1);
        expect(r.npmDecreases).toHaveLength(1);
        const c = classifyV3Removal({ pool: POOL, removal: r, liquidityBefore: 1000n, tickBefore: 0, positionOwners: [RUGGER], lockers: ETH_V3_LOCKERS });
        expect(c.removedBps).toBe(9500);
        expect(c.recipients).toEqual([RUGGER]);
        expect(c.isRug).toBe(true);
    });

    it('a removal whose position a V3 locker owns, or whose tokens a locker receives, is not a rug', () => {
        const owned = classifyV3Removal({
            pool: POOL,
            removal: decodeV3RemovalLogs(removal(1000n, RUGGER)),
            liquidityBefore: 1000n,
            tickBefore: 0,
            positionOwners: [LOCKER],
            lockers: ETH_V3_LOCKERS,
        });
        expect(owned.lockerInvolved).toBe(true);
        expect(owned.isRug).toBe(false);
        const received = classifyV3Removal({
            pool: POOL,
            removal: decodeV3RemovalLogs(removal(1000n, LOCKER)),
            liquidityBefore: 1000n,
            tickBefore: 0,
            positionOwners: [RUGGER],
            lockers: ETH_V3_LOCKERS,
        });
        expect(received.isRug).toBe(false);
    });

    it('a 40 % removal is not a rug', () => {
        const c = classifyV3Removal({
            pool: POOL,
            removal: decodeV3RemovalLogs(removal(400n, RUGGER)),
            liquidityBefore: 1000n,
            tickBefore: 0,
            positionOwners: [RUGGER],
            lockers: ETH_V3_LOCKERS,
        });
        expect(c.removedBps).toBe(4000);
        expect(c.isRug).toBe(false);
    });

    it('the read-only allowlist refuses eth_sendRawTransaction (and any non-read method) before sending', () => {
        expect(() => {
            assertReadMethod('eth_sendRawTransaction');
        }).toThrow(/refuses JSON-RPC method eth_sendRawTransaction/);
        expect(() => {
            assertReadMethod('eth_sendTransaction');
        }).toThrow(/read-only/);
        expect(() => {
            assertReadMethod('hardhat_reset');
        }).toThrow(/read-only/);
        for (const m of ['eth_getLogs', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt'])
            expect(() => {
                assertReadMethod(m);
            }).not.toThrow();
    });

    it('a candidates file missing v3RugTxs fails naming the field', () => {
        const good = { v2Fixtures: ['test/fork/fixtures/rugs/eth-v2-horse.json'], v3RugTxs: [], taxedTokens: [], scanWindow: { from: 1, to: 2 } };
        expect(() => parseCandidates(good)).not.toThrow();
        const missing = { v2Fixtures: good.v2Fixtures, taxedTokens: good.taxedTokens, scanWindow: good.scanWindow };
        expect(() => parseCandidates(missing)).toThrow(/capture-candidates: v3RugTxs is missing/);
    });

    it('a v3ScanHits entry needs only its tx hash; a v3RugTxs entry still needs its pool; each fails by name', () => {
        const base = { v2Fixtures: [], v3RugTxs: [], taxedTokens: [], scanWindow: { from: 1, to: 2 } };
        expect(() => parseCandidates({ ...base, v3ScanHits: [{ tx: '0x' + '11'.repeat(32), source: 'on-chain scan' }] })).not.toThrow();
        expect(() => parseCandidates({ ...base, v3ScanHits: [{ tx: '0x12', source: 'on-chain scan' }] })).toThrow(
            /capture-candidates: v3ScanHits\[0\]\.tx must be a 0x hash/,
        );
        expect(() => parseCandidates({ ...base, v3ScanHits: [{ tx: '0x' + '11'.repeat(32), pool: POOL, source: 'on-chain scan' }] })).toThrow(
            /capture-candidates: v3ScanHits\[0\]\.pool must be absent/,
        );
        expect(() => parseCandidates({ ...base, v3RugTxs: [{ tx: '0x' + '11'.repeat(32), source: 'x' }] })).toThrow(
            /capture-candidates: v3RugTxs\[0\]\.pool must be a 0x address/,
        );
    });

    it('the committed candidates file parses and carries the three scan hits of the first operator run', () => {
        const c = parseCandidates(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'fork', 'fixtures', 'capture-candidates.json'), 'utf8')));
        expect((c.v3ScanHits ?? []).map((h) => h.tx)).toEqual([
            '0x063146dc39169f94519653cc01abac64bd80e70aaeb978dbc6761058646181be',
            '0xdef7346d4de173ee2226c328a8a097355f7bf074710bfe8be211d9168a055d69',
            '0x2b270145d8a05f68690cddf4ca16f37ec3292defa28a4aa282641deb0594efd6',
        ]);
        expect(c.v2Fixtures).toContain('test/fork/fixtures/rugs/eth-v2-horse.json');
    });

    it('the V2 fixture resolver takes the non-WETH side of the pair and decodes the Burn destination', () => {
        expect(resolveV2TokenSide(WETH, TOKEN)).toBe(TOKEN);
        expect(resolveV2TokenSide(TOKEN, WETH.toLowerCase())).toBe(TOKEN);
        const burn = log(V2_PAIR_EVENTS, 'Burn', PAIR, [RUGGER, 1n, 2n, RUGGER]);
        expect(decodeV2BurnTo([burn], PAIR)).toBe(RUGGER);
        expect(() => decodeV2BurnTo([burn], POOL)).toThrow(/no V2 Burn/);
    });

    it('the V2 fixture resolver refuses a pair with WETH on both sides or on neither', () => {
        expect(() => resolveV2TokenSide(WETH, WETH)).toThrow(/WETH on both sides/);
        expect(() => resolveV2TokenSide(TOKEN, RUGGER)).toThrow(/no WETH side/);
    });

    it('the script lockers equal src/chainRegistry.ts HARDCODED_V3_ALLOWLIST.eth', () => {
        expect([...ETH_V3_LOCKERS].map((a) => a.toLowerCase()).sort()).toEqual(
            must(HARDCODED_V3_ALLOWLIST.eth, 'the eth V3 allowlist')
                .map((e) => e.address.toLowerCase())
                .sort(),
        );
    });

    it('a provider error that echoes the URL reaches the operator only redacted (loopback 401 server)', { timeout: 30_000 }, async () => {
        // A loopback server that answers every request 401 and echoes the request path, the way a
        // provider names a bad key. The sentinel URL holds no real key.
        const server = http.createServer((req, res) => {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: `invalid api key in ${String(req.url)}` }));
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', () => {
                resolve();
            }),
        );
        try {
            const port = (server.address() as AddressInfo).port;
            const url = `http://user:SENTINELPASS@127.0.0.1:${port}/v2/SENTINELKEY0123456789?apikey=SENTINELQ`;
            const lines: string[] = [];
            const code = await captureMain(['v3-rug', '--tx', '0x' + '00'.repeat(32)], { ETH_FORK_RPC_URL: url }, (l) => lines.push(l));
            expect(code).toBe(1);
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatch(/^fork-capture: .*401/);
            expect(lines[0]).not.toContain('SENTINEL');
        } finally {
            await new Promise<void>((resolve) =>
                server.close(() => {
                    resolve();
                }),
            );
        }
    });
});

// ---------------------------------------------------------------------------
// `all` end to end against a loopback fake archive node (plan 24-04 Task 7). The node answers only
// the read methods the script uses, refuses eth_getLogs ranges over 10 blocks the way the operator's
// provider tier does, and serves one small mainnet-shaped history:
//   - POOL_R (TOKEN_R/WETH), created at 900_000, first Mint at 900_003, rugged by TX_RUG at 900_100
//     (95 % of in-range liquidity removed to RUGGER);
//   - TX_MULTI at 900_200 burns 40 % of POOL_A first and 95 % of POOL_R second;
//   - TAXED with a WETH V2 pair (5 WETH) and a 0.3 % WETH V3 pool (3 WETH).
// The URL's path key SENTINELK123 is 12 characters (below the 32+ backstop); the planted case makes
// the chain hand it back as a token symbol.
// ---------------------------------------------------------------------------

const FAKE = {
    head: 1_000_000,
    created: 900_000,
    firstMint: 900_003,
    rugBlock: 900_100,
    multiBlock: 900_200,
    poolR: ethers.getAddress('0x5555555555555555555555555555555555555555'),
    poolA: ethers.getAddress('0x6666666666666666666666666666666666666666'),
    tokenR: ethers.getAddress('0x3333333333333333333333333333333333333333'),
    taxed: ethers.getAddress('0x7777777777777777777777777777777777777777'),
    pairT: ethers.getAddress('0x8888888888888888888888888888888888888888'),
    poolT3: ethers.getAddress('0x9999999999999999999999999999999999999999'),
    txRug: '0x' + 'a1'.repeat(32),
    txMulti: '0x' + 'b2'.repeat(32),
    key: 'SENTINELK123',
};

const FAKE_ABI = new ethers.Interface([
    'function liquidity() view returns (uint128)',
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function fee() view returns (uint24)',
    'function ownerOf(uint256) view returns (address)',
    'function symbol() view returns (string)',
    'function balanceOf(address) view returns (uint256)',
    'function getPair(address, address) view returns (address)',
    'function getReserves() view returns (uint112, uint112, uint32)',
    'function getPool(address, address, uint24) view returns (address)',
]);

function hexN(n: number): string {
    return '0x' + n.toString(16);
}

function blockHashOf(block: number): string {
    return '0x' + block.toString(16).padStart(64, '0');
}

function fakeLog(l: LogLike, block: number, tx: string, index: number) {
    return {
        ...l,
        blockNumber: hexN(block),
        blockHash: blockHashOf(block),
        transactionHash: tx,
        transactionIndex: '0x0',
        logIndex: hexN(index),
        removed: false,
    };
}

function fakeReceipt(tx: string, block: number, logs: LogLike[]) {
    return {
        transactionHash: tx,
        transactionIndex: '0x0',
        blockHash: blockHashOf(block),
        blockNumber: hexN(block),
        from: RUGGER,
        to: V3_NPM,
        contractAddress: null,
        cumulativeGasUsed: '0x5208',
        gasUsed: '0x5208',
        effectiveGasPrice: '0x3b9aca00',
        logsBloom: '0x' + '00'.repeat(256),
        status: '0x1',
        type: '0x0',
        logs: logs.map((l, i) => fakeLog(l, block, tx, i)),
    };
}

function fakeTx(tx: string, block: number) {
    return {
        hash: tx,
        blockHash: blockHashOf(block),
        blockNumber: hexN(block),
        transactionIndex: '0x0',
        from: RUGGER,
        to: V3_NPM,
        nonce: '0x1',
        gas: '0x5208',
        gasPrice: '0x3b9aca00',
        value: '0x0',
        input: '0x',
        type: '0x0',
        chainId: '0x1',
        v: '0x25',
        r: '0x' + '22'.repeat(32),
        s: '0x' + '11'.repeat(32),
    };
}

/** A pool Burn + NPM DecreaseLiquidity/Collect for one position, as a real NPM removal logs it. */
function npmRemoval(pool: string, tokenId: bigint, amount: bigint): LogLike[] {
    return [
        log(V3_NPM_EVENTS, 'DecreaseLiquidity', V3_NPM, [tokenId, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Burn', pool, [V3_NPM, -600, 600, amount, 10n, 20n]),
        log(V3_POOL_EVENTS, 'Collect', pool, [V3_NPM, RUGGER, -600, 600, 10n, 20n]),
        log(V3_NPM_EVENTS, 'Collect', V3_NPM, [tokenId, RUGGER, 10n, 20n]),
    ];
}

interface FakeNode {
    url: string;
    calls: { method: string; params: unknown[] }[];
    close(): Promise<void>;
}

type RpcAnswer = { result?: unknown; error?: { code: number; message: string } };

/** One JSON-RPC request as the node reads it, and the params of the two methods it decodes. */
interface WireCall {
    id: unknown;
    method: string;
    params: unknown[];
}
interface LogFilter {
    fromBlock: string;
    toBlock: string;
    address?: string | string[];
    topics?: Array<string | null>;
}

/** The fields of the capture output file the cases read. */
interface CaptureOut {
    v3Rugs: Array<{
        classification: { isRug: boolean; pool: string };
        fixture: { bugPattern: string; poolAddress: string; lpAddBlock: number; forkBlockNumber: number };
    }>;
    v3Scan: unknown[];
    taxed: unknown;
    taxedV3: unknown;
}

async function startFakeNode(opts: { symbol: string }): Promise<FakeNode> {
    const receipts: Record<string, ReturnType<typeof fakeReceipt>> = {
        [FAKE.txRug]: fakeReceipt(FAKE.txRug, FAKE.rugBlock, npmRemoval(FAKE.poolR, 7n, 950n)),
        [FAKE.txMulti]: fakeReceipt(FAKE.txMulti, FAKE.multiBlock, [...npmRemoval(FAKE.poolA, 8n, 400n), ...npmRemoval(FAKE.poolR, 7n, 950n)]),
    };
    const mintT = must(V3_POOL_EVENTS.getEvent('Mint'), 'the Mint event').topicHash;
    const mints = [
        fakeLog(log(V3_POOL_EVENTS, 'Mint', FAKE.poolR, [V3_NPM, V3_NPM, -600, 600, 1000n, 10n, 20n]), FAKE.firstMint, '0x' + 'c3'.repeat(32), 0),
        fakeLog(log(V3_POOL_EVENTS, 'Mint', FAKE.poolA, [V3_NPM, V3_NPM, -600, 600, 1000n, 10n, 20n]), FAKE.firstMint + 1, '0x' + 'c4'.repeat(32), 0),
    ];
    const calls: { method: string; params: unknown[] }[] = [];
    const eqA = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const isPool = (a: string) => eqA(a, FAKE.poolR) || eqA(a, FAKE.poolA) || eqA(a, FAKE.poolT3);
    const answer = (method: string, params: unknown[]): RpcAnswer => {
        if (method === 'eth_chainId') return { result: '0x1' };
        if (method === 'eth_blockNumber') return { result: hexN(FAKE.head) };
        if (method === 'eth_getTransactionReceipt') return { result: receipts[String(params[0]).toLowerCase()] ?? null };
        if (method === 'eth_getTransactionByHash') {
            const r = receipts[String(params[0]).toLowerCase()];
            return { result: r ? fakeTx(r.transactionHash, Number(r.blockNumber)) : null };
        }
        if (method === 'eth_getCode') return { result: isPool(String(params[0])) && Number(params[1]) >= FAKE.created ? '0x6080' : '0x' };
        if (method === 'eth_getLogs') {
            const f = params[0] as LogFilter;
            const from = Number(f.fromBlock);
            const to = Number(f.toBlock);
            if (to - from + 1 > 10) return { error: { code: -32600, message: 'eth_getLogs is limited to a 10 block range on this plan' } };
            const addrs: string[] = (Array.isArray(f.address) ? f.address : [f.address]).filter((a): a is string => Boolean(a)).map((a) => a.toLowerCase());
            const t0 = f.topics?.[0];
            if (t0 !== mintT) return { result: [] };
            return {
                result: mints.filter(
                    (l) => Number(l.blockNumber) >= from && Number(l.blockNumber) <= to && (addrs.length === 0 || addrs.includes(l.address.toLowerCase())),
                ),
            };
        }
        if (method === 'eth_call') {
            const { to, data } = params[0] as { to: string; data: string };
            const tx = FAKE_ABI.parseTransaction({ data });
            if (!tx) return { error: { code: -32000, message: 'execution reverted' } };
            const enc = (v: unknown[]): RpcAnswer => ({ result: FAKE_ABI.encodeFunctionResult(tx.name, v) });
            if (eqA(to, FAKE.poolR) || eqA(to, FAKE.poolA)) {
                if (tx.name === 'liquidity') return enc([1000n]);
                if (tx.name === 'slot0') return enc([2n ** 96n, 0, 0, 1, 1, 0, true]);
                if (tx.name === 'token0') return enc([FAKE.tokenR]);
                if (tx.name === 'token1') return enc([WETH]);
                if (tx.name === 'fee') return enc([3000]);
            }
            if (eqA(to, V3_NPM) && tx.name === 'ownerOf') return enc([RUGGER]);
            if (eqA(to, FAKE.tokenR) && tx.name === 'symbol') return enc([opts.symbol]);
            if (eqA(to, V2_FACTORY) && tx.name === 'getPair') return enc([eqA(String(tx.args[0]), FAKE.taxed) ? FAKE.pairT : ethers.ZeroAddress]);
            if (eqA(to, FAKE.pairT) && tx.name === 'token0') return enc([WETH]);
            if (eqA(to, FAKE.pairT) && tx.name === 'getReserves') return enc([ethers.parseEther('5'), 10n ** 24n, 0]);
            if (eqA(to, V3_FACTORY) && tx.name === 'getPool')
                return enc([eqA(String(tx.args[0]), FAKE.taxed) && Number(tx.args[2]) === 3000 ? FAKE.poolT3 : ethers.ZeroAddress]);
            if (eqA(to, WETH) && tx.name === 'balanceOf') return enc([eqA(String(tx.args[0]), FAKE.poolT3) ? ethers.parseEther('3') : 0n]);
            return { error: { code: -32000, message: 'execution reverted' } };
        }
        return { error: { code: -32601, message: `method ${method} not served by the fake node` } };
    };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
            const msg = JSON.parse(body) as WireCall | WireCall[];
            const one = (m: WireCall) => {
                calls.push({ method: m.method, params: m.params });
                return { jsonrpc: '2.0', id: m.id, ...answer(m.method, m.params) };
            };
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(Array.isArray(msg) ? msg.map(one) : one(msg)));
        });
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            resolve();
        }),
    );
    const port = (server.address() as AddressInfo).port;
    return {
        url: `http://127.0.0.1:${port}/v2/${FAKE.key}`,
        calls,
        close: () =>
            new Promise<void>((resolve) =>
                server.close(() => {
                    resolve();
                }),
            ),
    };
}

async function runAll(
    node: FakeNode,
    v3RugTxs: unknown[],
    v3ScanHits?: unknown[],
): Promise<{ code: number; errors: string[]; out: CaptureOut | null; stdout: string[] }> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-fork-capture-all-'));
    const cand = path.join(dir, 'candidates.json');
    const outFile = path.join(dir, 'capture.json');
    fs.writeFileSync(
        cand,
        JSON.stringify({
            v2Fixtures: [],
            v3RugTxs,
            ...(v3ScanHits ? { v3ScanHits } : {}),
            taxedTokens: [{ token: FAKE.taxed, symbol: 'TAX', source: 'unit test' }],
            scanWindow: { from: 899_990, to: 899_999 },
        }),
    );
    const errors: string[] = [];
    const stdout: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => void stdout.push(a.map(String).join(' '));
    try {
        const code = await captureMain(['all', '--candidates', cand, '--out', outFile], { ETH_FORK_RPC_URL: node.url }, (l) => errors.push(l));
        const out = fs.existsSync(outFile) ? (JSON.parse(fs.readFileSync(outFile, 'utf8')) as CaptureOut) : null;
        return { code, errors, out, stdout };
    } finally {
        console.log = origLog;
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

// Timing (2026-11-14, Node 22): each `all` case below took 0.60-0.75 s alone and 0.83-1.40 s in the
// full unit run (414 suites). The explicit 30 s limit is kept because a regression to the old shape
// falls back to the 10-block-capped scan, measured at 21.4 s, and must fail on its assertion, not time out.
describe('fork-capture all (loopback fake archive node)', () => {
    it('writes the output with the V3 fixture field set intact (bugPattern is not refused)', { timeout: 30_000 }, async () => {
        const node = await startFakeNode({ symbol: 'RUGTKN' });
        try {
            const r = await runAll(node, [{ tx: FAKE.txRug, pool: FAKE.poolR, source: 'unit test' }]);
            expect(r.errors).toEqual([]);
            expect(r.code).toBe(0);
            const rug = must(must(r.out, 'the capture output').v3Rugs[0], 'the first V3 rug');
            expect(rug.classification.isRug).toBe(true);
            expect(rug.fixture.bugPattern).toBe('v3-decrease-liquidity-then-collect');
            expect(rug.fixture.poolAddress).toBe(FAKE.poolR);
            expect(rug.fixture.lpAddBlock).toBe(FAKE.firstMint);
            expect(rug.fixture.forkBlockNumber).toBe(FAKE.rugBlock - 1);
        } finally {
            await node.close();
        }
    });

    it('a v3ScanHits entry takes its pool from the receipt, preferring the burned pool that classifies as a rug', { timeout: 30_000 }, async () => {
        const node = await startFakeNode({ symbol: 'RUGTKN' });
        try {
            const r = await runAll(node, [], [{ tx: FAKE.txMulti, source: 'unit test' }]);
            expect(r.errors).toEqual([]);
            expect(r.code).toBe(0);
            const out = must(r.out, 'the capture output');
            expect(out.v3Rugs).toHaveLength(1);
            const rug = must(out.v3Rugs[0], 'the V3 rug');
            expect(rug.classification.pool).toBe(FAKE.poolR);
            expect(rug.classification.isRug).toBe(true);
            expect(out.v3Scan).toEqual([]);
        } finally {
            await node.close();
        }
    });

    it('the first-Mint search stops at the first 10-block range holding a Mint', { timeout: 30_000 }, async () => {
        const node = await startFakeNode({ symbol: 'RUGTKN' });
        try {
            const r = await runAll(node, [{ tx: FAKE.txRug, pool: FAKE.poolR, source: 'unit test' }]);
            expect(r.code).toBe(0);
            const mintT = must(V3_POOL_EVENTS.getEvent('Mint'), 'the Mint event').topicHash;
            const served = node.calls.filter(
                (c) =>
                    c.method === 'eth_getLogs' &&
                    (c.params[0] as LogFilter).topics?.[0] === mintT &&
                    Number((c.params[0] as LogFilter).toBlock) - Number((c.params[0] as LogFilter).fromBlock) + 1 <= 10,
            );
            expect(served).toHaveLength(1);
        } finally {
            await node.close();
        }
    });

    it("records the taxed token's WETH V3 pool beside its V2 pair (D-34, the V3 taxed-token question)", { timeout: 30_000 }, async () => {
        const node = await startFakeNode({ symbol: 'RUGTKN' });
        try {
            const r = await runAll(node, [{ tx: FAKE.txRug, pool: FAKE.poolR, source: 'unit test' }]);
            expect(r.code).toBe(0);
            expect(must(r.out, 'the capture output').taxed).toEqual([{ token: FAKE.taxed, pair: FAKE.pairT, block: FAKE.head - 64 }]);
            expect(must(r.out, 'the capture output').taxedV3).toEqual([
                { token: FAKE.taxed, pool: FAKE.poolT3, fee: 3000, block: FAKE.head - 64, wethBalance: ethers.parseEther('3').toString() },
            ]);
        } finally {
            await node.close();
        }
    });

    it("refuses to write when a chain value holds the fork URL's 12-character key, naming only the JSON path", { timeout: 30_000 }, async () => {
        const node = await startFakeNode({ symbol: FAKE.key });
        try {
            const r = await runAll(node, [{ tx: FAKE.txRug, pool: FAKE.poolR, source: 'unit test' }]);
            expect(r.code).toBe(1);
            expect(r.out).toBeNull();
            expect(r.errors).toHaveLength(1);
            expect(r.errors[0]).toMatch(/refused to write the output: .*\$\.v3Rugs\[0\]\.fixture\.tokenSymbol holds the fork URL or a part of it/);
            expect([...r.errors, ...r.stdout].join('\n')).not.toContain('SENTINEL');
        } finally {
            await node.close();
        }
    });
});
