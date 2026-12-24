// scripts/fork-capture.ts
//
// Phase 24 / Plan 24-04 Task 3 (D-55, D-34, review L107@0b6e6a0) — READ-ONLY archive capture of the
// fork fixtures the Phase 24 fork checks need: a real Uniswap V3 liquidity-removal rug (D-55), WETH V2
// pairs of real fee-on-transfer tokens (D-34), and the two null pins of the HORSE V2 rug fixture.
//
// The operator runs it in their own shell. The archive URL comes from ETH_FORK_RPC_URL through the
// one shell-only resolver (test/fork/helpers/forkRpcUrl.ts) and is never printed; every error is
// printed only through redactForkError (test/fork/helpers/redactForkUrl.ts). It never reads .env and
// imports nothing from src/ (src/config.ts reads and validates process.env at import).
//
// READ-ONLY, enforced: the provider refuses, before sending, every JSON-RPC method outside
// eth_chainId, eth_blockNumber, eth_getBlockByNumber, eth_getLogs, eth_call, eth_getCode,
// eth_getTransactionReceipt and eth_getTransactionByHash. It has no key, no signer, no wallet.
// Its FetchRequest times out after 30 s and the network is static (chain 1), so an unreachable or
// refusing endpoint fails in seconds instead of ethers' endless network-detection retry.
//
// Usage (Node 26 or newer, .nvmrc; ETH_FORK_RPC_URL set in the shell, e.g. with read -rs):
//   node scripts/fork-capture.ts --help
//   ... scripts/fork-capture.ts v3-rug --tx <removal tx hash>
//         verify one candidate removal: decode the V3 DecreaseLiquidity / Burn / Collect logs, the
//         share of the pool's in-range liquidity removed, the collect destination, whether the
//         position owner or the recipient is a V3 locker, the pool's creation block and first Mint;
//         prints { tx, classification, fixture } (fixture in the eth-v3-CANDIDATE.json field set,
//         forkBlockNumber = removal block - 1).
//   ... scripts/fork-capture.ts v3-rug --scan --from <block> --to <block> [--chunk <n>]
//         WETH pools created in [from - 7200, to] (V3 factory PoolCreated), and for each the Burns
//         within 7200 blocks of its first Mint that remove at least 90 % of its in-range liquidity.
//   ... scripts/fork-capture.ts taxed-v2 --candidates <capture-candidates.json>
//         for each taxedTokens entry: its WETH V2 pair and a recent block where the pair holds at
//         least 2 WETH; prints [{ token, pair, block }].
//   ... scripts/fork-capture.ts taxed-v3 --candidates <capture-candidates.json>
//         for each taxedTokens entry: its WETH V3 pool (fee tiers 100/500/3000/10000) holding the most
//         WETH, at a recent block where it holds at least 2 WETH (D-34's V3 half, 24-03 hand-off);
//         prints [{ token, pool, fee, block, wethBalance }].
//   ... scripts/fork-capture.ts v2-fixture --fixture <V2 rug fixture>
//         the pair's non-WETH side at forkBlockNumber (tokenAddress) and the removal receipt's V2
//         Burn `to` (destinationOnBurn); prints { file, tokenAddress, destinationOnBurn, checkedAtBlock }.
//   ... scripts/fork-capture.ts all --candidates <capture-candidates.json> --out <file>
//         v2-fixture for each v2Fixtures entry, v3-rug --tx for each v3RugTxs entry (on its pool) and
//         each optional v3ScanHits entry (earlier scan hits named by tx hash only, classified on every
//         pool the receipt burns, the first rug kept), v3-rug --scan over scanWindow only if no --tx
//         candidate classifies as a rug, then taxed-v2 and taxed-v3; writes
//         { v2Fixtures, v3Rugs, v3Scan, taxed, taxedV3 }.
//
// Output holds addresses, hashes, block numbers, amounts, percentages and the fixture field set's
// fixed words only, and is refused (nothing printed or written; the refusal names JSON paths, never
// a value) if any string in it matches the URL/key patterns of scripts/fork-results-extract.ts or
// holds the ETH_FORK_RPC_URL value or any part the redactor derives from it (its path key, query
// values, userinfo, their percent-encoded forms), at any length.
// Exit codes: 0 done, 1 any failure (the redacted error is the only error text printed).

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import { ethers } from 'ethers';
import { resolveForkRpcUrl } from '../test/fork/helpers/forkRpcUrl.ts';
import { redactForkError } from '../test/fork/helpers/redactForkUrl.ts';
import { scanForSecrets } from './fork-results-extract.ts';
import { must } from './lib/must.ts';

/** A decoded ABI address (ethers types decoded values as any): checksummed, or a TypeError naming what it was. */
function toAddress(v: unknown): string {
    if (typeof v !== 'string') throw new TypeError(`fork-capture: expected an address string, got ${typeof v}`);
    return ethers.getAddress(v);
}

/** A decoded ABI integer (ethers types decoded values as any) as BigInt() converts it, or a TypeError naming what it was. */
function toBig(v: unknown): bigint {
    if (typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return BigInt(v);
    throw new TypeError(`fork-capture: expected an integer, got ${typeof v}`);
}

/** A chain-read value as String() writes it. */
const asText = (v: unknown): string => String(v);

// ---------------------------------------------------------------------------
// Constants (public Ethereum mainnet contract addresses)
// ---------------------------------------------------------------------------

export const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
export const V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
export const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
export const V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
export const V3_SWAP_ROUTER02 = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
export const V3_QUOTER_V2 = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';

/**
 * The ETH V3 locker allowlist (src/chainRegistry.ts HARDCODED_V3_ALLOWLIST.eth), copied because
 * importing src/chainRegistry.ts from a plain script loads src/config.ts, which reads .env;
 * test/unit/forkCapture.test.ts keeps the two lists equal.
 */
export const ETH_V3_LOCKERS: readonly string[] = Object.freeze(
    ['0xFD235968e65B0990584585763f837A5b5330e6DE', '0xe2fe530c047f2d85298b07d9333c05737f1435fb'].map((a) => ethers.getAddress(a)),
);

export const READ_METHODS: readonly string[] = Object.freeze([
    'eth_chainId',
    'eth_blockNumber',
    'eth_getBlockByNumber',
    'eth_getLogs',
    'eth_call',
    'eth_getCode',
    'eth_getTransactionReceipt',
    'eth_getTransactionByHash',
]);

/** Throws before anything is sent when `method` is not a read in the allowlist. */
export function assertReadMethod(method: string): void {
    if (!READ_METHODS.includes(method))
        throw new Error(`fork-capture refuses JSON-RPC method ${method}: it is read-only (allowed: ${READ_METHODS.join(', ')})`);
}

/** A JsonRpcProvider that refuses every non-read method before sending it. */
export class ReadOnlyProvider extends ethers.JsonRpcProvider {
    override async send(method: string, params: unknown[] | Record<string, unknown>): Promise<unknown> {
        assertReadMethod(method);
        return super.send(method, params);
    }
}

export function makeReadOnlyProvider(url: string): ReadOnlyProvider {
    const req = new ethers.FetchRequest(url);
    req.timeout = 30_000;
    return new ReadOnlyProvider(req, ethers.Network.from(1), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
}

// ---------------------------------------------------------------------------
// Event shapes
// ---------------------------------------------------------------------------

export const V3_POOL_EVENTS = new ethers.Interface([
    'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
    'event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)',
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);
export const V3_NPM_EVENTS = new ethers.Interface([
    'event DecreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
    'event Collect(uint256 indexed tokenId, address recipient, uint256 amount0, uint256 amount1)',
]);
export const V3_FACTORY_EVENTS = new ethers.Interface([
    'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
]);
export const V2_PAIR_EVENTS = new ethers.Interface(['event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)']);

const POOL_ABI = [
    'function liquidity() view returns (uint128)',
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function fee() view returns (uint24)',
];
const PAIR_ABI = [
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function getReserves() view returns (uint112, uint112, uint32)',
];
const ERC20_ABI = ['function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'];
const NPM_ABI = ['function ownerOf(uint256) view returns (address)'];
const V2_FACTORY_ABI = ['function getPair(address, address) view returns (address)'];
const V3_FACTORY_ABI = ['function getPool(address, address, uint24) view returns (address)'];
/** The Uniswap V3 fee tiers searched for a taxed token's WETH pool. */
export const V3_FEE_TIERS: readonly number[] = Object.freeze([100, 500, 3000, 10000]);

export interface LogLike {
    address: string;
    topics: readonly string[];
    data: string;
}

export interface V3Removal {
    burns: { pool: string; owner: string; tickLower: number; tickUpper: number; amount: bigint }[];
    poolCollects: { pool: string; owner: string; recipient: string }[];
    npmDecreases: { tokenId: bigint; liquidity: bigint }[];
    npmCollects: { tokenId: bigint; recipient: string }[];
}

function eq(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

/** Decode the V3 removal logs of one receipt (pool Burn/Collect, position-manager DecreaseLiquidity/Collect). */
export function decodeV3RemovalLogs(logs: readonly LogLike[]): V3Removal {
    const out: V3Removal = { burns: [], poolCollects: [], npmDecreases: [], npmCollects: [] };
    const burnT = must(V3_POOL_EVENTS.getEvent('Burn'), 'the V3 pool Burn event').topicHash;
    const pcollT = must(V3_POOL_EVENTS.getEvent('Collect'), 'the V3 pool Collect event').topicHash;
    const decT = must(V3_NPM_EVENTS.getEvent('DecreaseLiquidity'), 'the position-manager DecreaseLiquidity event').topicHash;
    const ncollT = must(V3_NPM_EVENTS.getEvent('Collect'), 'the position-manager Collect event').topicHash;
    for (const l of logs) {
        const t0 = l.topics[0];
        if (t0 === burnT) {
            const d = V3_POOL_EVENTS.decodeEventLog('Burn', l.data, l.topics);
            out.burns.push({
                pool: ethers.getAddress(l.address),
                owner: toAddress(d.owner),
                tickLower: Number(d.tickLower),
                tickUpper: Number(d.tickUpper),
                amount: toBig(d.amount),
            });
        } else if (t0 === pcollT && !eq(l.address, V3_NPM)) {
            const d = V3_POOL_EVENTS.decodeEventLog('Collect', l.data, l.topics);
            out.poolCollects.push({ pool: ethers.getAddress(l.address), owner: toAddress(d.owner), recipient: toAddress(d.recipient) });
        } else if (t0 === decT && eq(l.address, V3_NPM)) {
            const d = V3_NPM_EVENTS.decodeEventLog('DecreaseLiquidity', l.data, l.topics);
            out.npmDecreases.push({ tokenId: toBig(d.tokenId), liquidity: toBig(d.liquidity) });
        } else if (t0 === ncollT && eq(l.address, V3_NPM)) {
            const d = V3_NPM_EVENTS.decodeEventLog('Collect', l.data, l.topics);
            out.npmCollects.push({ tokenId: toBig(d.tokenId), recipient: toAddress(d.recipient) });
        }
    }
    return out;
}

export interface V3Classification {
    pool: string;
    removedBps: number;
    inRangeBurned: string;
    liquidityBefore: string;
    owners: string[];
    recipients: string[];
    lockerInvolved: boolean;
    isRug: boolean;
    reason: string;
}

/**
 * A removal is a rug when it takes at least 90 % (9000 bps) of the pool's in-range liquidity and
 * neither a position owner nor a collect recipient is a V3 locker.
 */
export function classifyV3Removal(input: {
    pool: string;
    removal: V3Removal;
    liquidityBefore: bigint;
    tickBefore: number;
    positionOwners: readonly string[];
    lockers: readonly string[];
}): V3Classification {
    const { pool, removal, liquidityBefore, tickBefore, positionOwners, lockers } = input;
    const burns = removal.burns.filter((b) => eq(b.pool, pool));
    const inRange = burns.filter((b) => b.tickLower <= tickBefore && tickBefore < b.tickUpper).reduce((s, b) => s + b.amount, 0n);
    const removedBps = liquidityBefore > 0n ? Number((inRange * 10000n) / liquidityBefore) : 0;
    const recipients = [...removal.poolCollects.filter((c) => eq(c.pool, pool)).map((c) => c.recipient), ...removal.npmCollects.map((c) => c.recipient)];
    const owners = [...positionOwners, ...burns.filter((b) => !eq(b.owner, V3_NPM)).map((b) => b.owner)];
    const isLocker = (a: string) => lockers.some((l) => eq(l, a));
    const lockerInvolved = owners.some(isLocker) || recipients.some(isLocker);
    const isRug = burns.length > 0 && removedBps >= 9000 && !lockerInvolved;
    const reason =
        burns.length === 0
            ? 'no V3 Burn of this pool in the transaction'
            : lockerInvolved
              ? 'a V3 locker owns the position or receives the tokens'
              : removedBps < 9000
                ? `removes ${removedBps} bps of in-range liquidity (< 9000)`
                : 'removes >= 90 % of in-range liquidity to a non-locker';
    return {
        pool: ethers.getAddress(pool),
        removedBps,
        inRangeBurned: inRange.toString(),
        liquidityBefore: liquidityBefore.toString(),
        owners: [...new Set(owners)],
        recipients: [...new Set(recipients)],
        lockerInvolved,
        isRug,
        reason,
    };
}

/** The non-WETH side of a V2 pair; refuses a pair with WETH on both sides or neither. */
export function resolveV2TokenSide(token0: string, token1: string): string {
    const w0 = eq(token0, WETH);
    const w1 = eq(token1, WETH);
    if (w0 && w1) throw new Error('v2-fixture: the pair has WETH on both sides');
    if (!w0 && !w1) throw new Error('v2-fixture: the pair has no WETH side');
    return ethers.getAddress(w0 ? token1 : token0);
}

/** The `to` of the pair's V2 Burn in a removal receipt; refuses a receipt with no Burn of that pair. */
export function decodeV2BurnTo(logs: readonly LogLike[], pair: string): string {
    const t = must(V2_PAIR_EVENTS.getEvent('Burn'), 'the V2 pair Burn event').topicHash;
    const burn = logs.find((l) => eq(l.address, pair) && l.topics[0] === t);
    if (!burn) throw new Error('v2-fixture: the removal receipt has no V2 Burn of the pair');
    return toAddress(V2_PAIR_EVENTS.decodeEventLog('Burn', burn.data, burn.topics).to);
}

// ---------------------------------------------------------------------------
// Candidates file (test/fork/fixtures/capture-candidates.json)
// ---------------------------------------------------------------------------

export interface Candidates {
    v2Fixtures: string[];
    v3RugTxs: { tx: string; pool: string; source: string }[];
    /**
     * Optional: removal transactions an earlier on-chain scan classified as rugs, named by tx hash
     * only; each is classified again on every pool its receipt burns (the pool is never invented).
     */
    v3ScanHits?: { tx: string; source: string }[];
    taxedTokens: { token: string; symbol: string; source: string }[];
    scanWindow: { from: number; to: number };
}

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

/** Validate the candidates file shape; a malformed file fails naming the field. */
export function parseCandidates(data: unknown): Candidates {
    const bad: (field: string, why: string) => never = (field, why) => {
        throw new Error(`capture-candidates: ${field} ${why}`);
    };
    if (!data || typeof data !== 'object' || Array.isArray(data)) bad('(top level)', 'must be an object');
    const c = data as Record<string, unknown>;
    if (!Array.isArray(c.v2Fixtures)) bad('v2Fixtures', 'is missing or not an array');
    (c.v2Fixtures as unknown[]).forEach((f, i) => {
        if (typeof f !== 'string' || !/^test\/fork\/fixtures\/rugs\/[a-z0-9-]+\.json$/.test(f))
            bad(`v2Fixtures[${i}]`, 'must be a test/fork/fixtures/rugs/<name>.json path');
    });
    if (!Array.isArray(c.v3RugTxs)) bad('v3RugTxs', 'is missing or not an array');
    (c.v3RugTxs as unknown[]).forEach((x, i) => {
        const e = x as Record<string, unknown> | null | undefined;
        if (!e || typeof e !== 'object') bad(`v3RugTxs[${i}]`, 'must be an object');
        if (typeof e.tx !== 'string' || !HASH_RE.test(e.tx)) bad(`v3RugTxs[${i}].tx`, 'must be a 0x hash of 64 hex');
        if (typeof e.pool !== 'string' || !ADDR_RE.test(e.pool)) bad(`v3RugTxs[${i}].pool`, 'must be a 0x address of 40 hex');
        if (typeof e.source !== 'string' || e.source === '') bad(`v3RugTxs[${i}].source`, 'must name a public page');
    });
    if (c.v3ScanHits !== undefined) {
        if (!Array.isArray(c.v3ScanHits)) bad('v3ScanHits', 'must be an array when present');
        (c.v3ScanHits as unknown[]).forEach((x, i) => {
            const e = x as Record<string, unknown> | null | undefined;
            if (!e || typeof e !== 'object') bad(`v3ScanHits[${i}]`, 'must be an object');
            if (typeof e.tx !== 'string' || !HASH_RE.test(e.tx)) bad(`v3ScanHits[${i}].tx`, 'must be a 0x hash of 64 hex');
            if (e.pool !== undefined) bad(`v3ScanHits[${i}].pool`, 'must be absent (the pool is taken from the receipt; list a known pool under v3RugTxs)');
            if (typeof e.source !== 'string' || e.source === '') bad(`v3ScanHits[${i}].source`, 'must say where the hit came from');
        });
    }
    if (!Array.isArray(c.taxedTokens)) bad('taxedTokens', 'is missing or not an array');
    (c.taxedTokens as unknown[]).forEach((x, i) => {
        const e = x as Record<string, unknown> | null | undefined;
        if (!e || typeof e !== 'object') bad(`taxedTokens[${i}]`, 'must be an object');
        if (typeof e.token !== 'string' || !ADDR_RE.test(e.token)) bad(`taxedTokens[${i}].token`, 'must be a 0x address of 40 hex');
        if (typeof e.symbol !== 'string' || e.symbol === '') bad(`taxedTokens[${i}].symbol`, 'must be a non-empty text');
        if (typeof e.source !== 'string' || e.source === '') bad(`taxedTokens[${i}].source`, 'must name a public page');
    });
    const w = c.scanWindow as Record<string, unknown> | undefined;
    if (!w || typeof w !== 'object') bad('scanWindow', 'is missing');
    if (!Number.isSafeInteger(w.from) || !Number.isSafeInteger(w.to) || (w.from as number) <= 0 || (w.to as number) < (w.from as number))
        bad('scanWindow', 'needs integer from <= to');
    return c as unknown as Candidates;
}

// ---------------------------------------------------------------------------
// Chain reads
// ---------------------------------------------------------------------------

const say = (s: string): void => {
    console.log(`fork-capture: ${s}`);
};

/**
 * eth_getLogs over [from, to] in ascending chunks; a refused range shrinks the chunk (down to 10
 * blocks). With `stopAtFirst` it returns as soon as a chunk holds a log, so the earliest log is found
 * without reading the rest of the range (the first-Mint search: on a provider capped at 10 blocks per
 * eth_getLogs, one call instead of up to 720 per pool).
 */
export async function getLogsChunked(
    provider: ethers.JsonRpcProvider,
    filter: { address?: string | string[]; topics?: (string | string[] | null)[] },
    from: number,
    to: number,
    chunk: number,
    opts: { stopAtFirst?: boolean } = {},
): Promise<ethers.Log[]> {
    const out: ethers.Log[] = [];
    let size = Math.max(1, chunk);
    let start = from;
    while (start <= to) {
        const end = Math.min(to, start + size - 1);
        try {
            out.push(...(await provider.getLogs({ ...filter, fromBlock: start, toBlock: end })));
            start = end + 1;
            if (opts.stopAtFirst && out.length > 0) break;
        } catch (err) {
            if (size > 10) {
                size = Math.max(10, Math.floor(size / 4));
                continue;
            }
            throw err;
        }
    }
    return out;
}

/** The first block at which `address` has code (binary search over eth_getCode). */
async function creationBlock(provider: ethers.JsonRpcProvider, address: string, atOrBefore: number): Promise<number> {
    let lo = 0;
    let hi = atOrBefore;
    if ((await provider.getCode(address, hi)) === '0x') throw new Error(`no code at ${address} by block ${hi}`);
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if ((await provider.getCode(address, mid)) === '0x') lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

function safeSymbol(s: unknown): string {
    const t = asText(s ?? '')
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 12);
    return t === '' ? 'token' : t;
}

async function symbolOf(provider: ethers.JsonRpcProvider, token: string): Promise<string> {
    try {
        return safeSymbol(await new ethers.Contract(token, ERC20_ABI, provider).getFunction('symbol')());
    } catch {
        return 'token';
    }
}

type V3RugCapture = { tx: string; classification: V3Classification; fixture: Record<string, unknown> };

/**
 * Classify one removal transaction. With `poolHint` (a pool the transaction burned) that pool is
 * classified, and a hint the receipt does not burn is refused (24-REVIEW.md IN-57: a typo in
 * capture-candidates.json must never capture another pool under that candidate); without it (a
 * candidate named by its tx hash only) every pool the receipt burns is classified in receipt order
 * and the first that classifies as a rug is returned, else the first pool.
 */
export async function captureV3RugTx(provider: ethers.JsonRpcProvider, tx: string, poolHint?: string, createdHint?: number): Promise<V3RugCapture> {
    const receipt = await provider.getTransactionReceipt(tx);
    if (!receipt) throw new Error(`v3-rug: no receipt for ${tx}`);
    if (receipt.status !== 1) throw new Error(`v3-rug: ${tx} reverted`);
    const removal = decodeV3RemovalLogs(receipt.logs);
    const pools = [...new Set(removal.burns.map((b) => b.pool))];
    if (pools.length === 0) throw new Error(`v3-rug: ${tx} holds no V3 Burn`);
    if (poolHint !== undefined) {
        if (!pools.some((p) => eq(p, poolHint))) throw new Error(`v3-rug: ${tx} burns no liquidity of the named pool ${poolHint}`);
        return captureV3RugPool(provider, tx, receipt, removal, ethers.getAddress(poolHint), createdHint);
    }
    let first: V3RugCapture | null = null;
    for (const pool of pools) {
        const r = await captureV3RugPool(provider, tx, receipt, removal, pool, undefined);
        if (r.classification.isRug) return r;
        first ??= r;
    }
    return first as V3RugCapture;
}

async function captureV3RugPool(
    provider: ethers.JsonRpcProvider,
    tx: string,
    receipt: ethers.TransactionReceipt,
    removal: V3Removal,
    pool: string,
    createdHint: number | undefined,
): Promise<V3RugCapture> {
    const block = receipt.blockNumber;
    const pc = new ethers.Contract(pool, POOL_ABI, provider);
    const liquidityBefore = toBig(await pc.getFunction('liquidity')({ blockTag: block - 1 }));
    const slot0 = (await pc.getFunction('slot0')({ blockTag: block - 1 })) as ethers.Result;
    const tickBefore = Number(slot0[1]);
    const npm = new ethers.Contract(V3_NPM, NPM_ABI, provider);
    const owners: string[] = [];
    for (const d of removal.npmDecreases) {
        try {
            owners.push(toAddress(await npm.getFunction('ownerOf')(d.tokenId, { blockTag: block - 1 })));
        } catch {
            /* position burned in the same block: no owner at block - 1 is possible only for a new position */
        }
    }
    const classification = classifyV3Removal({ pool, removal, liquidityBefore, tickBefore, positionOwners: owners, lockers: ETH_V3_LOCKERS });
    const token0 = toAddress(await pc.getFunction('token0')({ blockTag: block - 1 }));
    const token1 = toAddress(await pc.getFunction('token1')({ blockTag: block - 1 }));
    const fee = Number(await pc.getFunction('fee')({ blockTag: block - 1 }));
    const token = eq(token0, WETH) ? token1 : eq(token1, WETH) ? token0 : null;
    // The scan already knows the pool's creation block (its PoolCreated log); a --tx candidate finds it by eth_getCode search.
    const created = createdHint !== undefined ? createdHint : await creationBlock(provider, pool, block - 1);
    const mintT = must(V3_POOL_EVENTS.getEvent('Mint'), 'the V3 pool Mint event').topicHash;
    // Only the earliest Mint is used (lpAddBlock), so the ascending search stops at the first hit.
    const mints = await getLogsChunked(provider, { address: pool, topics: [mintT] }, created, Math.min(block - 1, created + 7200), 2000, { stopAtFirst: true });
    const lpAddBlock = mints.length ? must(mints[0], 'the earliest Mint log').blockNumber : null;
    const symbol = token ? await symbolOf(provider, token) : 'token';
    const burnOwner = removal.burns.find((b) => eq(b.pool, pool))?.owner ?? null;
    const recipient = classification.recipients[0] ?? null;
    const fixture = {
        slug: `eth-v3-${symbol.toLowerCase()}`,
        chain: 'eth',
        dexType: 'v3',
        tokenAddress: token,
        tokenSymbol: symbol,
        poolAddress: pool,
        swapRouterAddress: V3_SWAP_ROUTER02,
        quoterAddress: V3_QUOTER_V2,
        nonfungiblePositionManager: V3_NPM,
        feeTier: fee,
        poolCreatedBlock: created,
        lpAddBlock,
        lpRemovalBlock: block,
        removalTxHash: tx,
        forkBlockNumber: block - 1,
        destinationOnBurn: burnOwner,
        destinationOnCollect: recipient,
        removerAddress: (await provider.getTransaction(tx))?.from ?? null,
        expectedVerdict: 'unsafe',
        expectedSignals: { lpRemovedPct: '>50', allowlistHit: 'unsafe', sellSimSlippagePct: '>50' },
        bugPattern: 'v3-decrease-liquidity-then-collect',
        removedBps: classification.removedBps,
        blocksFromFirstMint: lpAddBlock === null ? null : block - lpAddBlock,
        discoveredVia: null,
        discoveredOn: new Date().toISOString().slice(0, 10),
    };
    return { tx, classification, fixture };
}

export async function scanV3Rugs(
    provider: ethers.JsonRpcProvider,
    from: number,
    to: number,
    chunk: number,
): Promise<{ tx: string; pool: string; removedBps: number; block: number; createdBlock: number }[]> {
    const createdT = must(V3_FACTORY_EVENTS.getEvent('PoolCreated'), 'the V3 factory PoolCreated event').topicHash;
    const wethTopic = ethers.zeroPadValue(WETH.toLowerCase(), 32);
    const created = [
        ...(await getLogsChunked(provider, { address: V3_FACTORY, topics: [createdT, wethTopic] }, Math.max(1, from - 7200), to, chunk)),
        ...(await getLogsChunked(provider, { address: V3_FACTORY, topics: [createdT, null, wethTopic] }, Math.max(1, from - 7200), to, chunk)),
    ];
    say(`scan: ${created.length} WETH pool(s) created in the window`);
    const burnT = must(V3_POOL_EVENTS.getEvent('Burn'), 'the V3 pool Burn event').topicHash;
    const createdAt = new Map<string, number>();
    for (const c of created) createdAt.set(toAddress(V3_FACTORY_EVENTS.decodeEventLog('PoolCreated', c.data, c.topics).pool), c.blockNumber);
    // One Burn query over every candidate pool at once (address groups of 100), not one per pool:
    // on a provider capped at 10 blocks per eth_getLogs that is the difference between thousands
    // and hundreds of thousands of archive reads.
    const pools = [...createdAt.keys()];
    const burns: ethers.Log[] = [];
    for (let i = 0; i < pools.length; i += 100)
        burns.push(...(await getLogsChunked(provider, { address: pools.slice(i, i + 100), topics: [burnT] }, from, to, chunk)));
    say(`scan: ${burns.length} V3 Burn(s) on those pools in the window`);
    const out: { tx: string; pool: string; removedBps: number; block: number; createdBlock: number }[] = [];
    const seen = new Set<string>();
    for (const b of burns.sort((x, y) => x.blockNumber - y.blockNumber)) {
        const pool = ethers.getAddress(b.address);
        const createdBlock = createdAt.get(pool);
        if (createdBlock === undefined || b.blockNumber > createdBlock + 7200 || seen.has(b.transactionHash)) continue;
        seen.add(b.transactionHash);
        const r = await captureV3RugTx(provider, b.transactionHash, pool, createdBlock);
        if (r.classification.isRug) out.push({ tx: b.transactionHash, pool, removedBps: r.classification.removedBps, block: b.blockNumber, createdBlock });
        if (out.length >= 3) break;
    }
    return out;
}

export async function captureTaxedV2(provider: ethers.JsonRpcProvider, candidates: Candidates): Promise<{ token: string; pair: string; block: number }[]> {
    const head = await provider.getBlockNumber();
    const factory = new ethers.Contract(V2_FACTORY, V2_FACTORY_ABI, provider);
    const out: { token: string; pair: string; block: number }[] = [];
    for (const t of candidates.taxedTokens) {
        const token = ethers.getAddress(t.token);
        const pair = toAddress(await factory.getFunction('getPair')(token, WETH, { blockTag: head }));
        if (pair === ethers.ZeroAddress) {
            say(`taxed-v2: ${token} has no WETH V2 pair; skipped`);
            continue;
        }
        const pc = new ethers.Contract(pair, PAIR_ABI, provider);
        const wethIs0 = eq(String(await pc.getFunction('token0')({ blockTag: head })), WETH);
        let found: number | null = null;
        for (let k = 0; k < 24 && found === null; k++) {
            const block = head - 64 - k * 50_000;
            if (block <= 0) break;
            try {
                const r = (await pc.getFunction('getReserves')({ blockTag: block })) as ethers.Result;
                const wethReserve = toBig(wethIs0 ? r[0] : r[1]);
                if (wethReserve >= ethers.parseEther('2')) found = block;
            } catch {
                /* the pair did not exist yet at that block */
            }
        }
        if (found === null) {
            say(`taxed-v2: ${token} never held 2 WETH at the sampled blocks; skipped`);
            continue;
        }
        say(`taxed-v2: ${token} pair ${pair} at block ${found}`);
        out.push({ token, pair, block: found });
    }
    return out;
}

/**
 * D-34, the V3 half (24-03 hand-off: whether the deployed checker reports a tax for a real taxed V3
 * token is open): for each taxedTokens entry, its WETH Uniswap V3 pool with the largest WETH balance
 * over the fee tiers, at the first sampled block (head - 64, then every 50 000 blocks back) where that
 * pool holds at least 2 WETH; prints [{ token, pool, fee, block, wethBalance }]. A token with no such
 * pool is reported and skipped.
 */
export async function captureTaxedV3(
    provider: ethers.JsonRpcProvider,
    candidates: Candidates,
): Promise<{ token: string; pool: string; fee: number; block: number; wethBalance: string }[]> {
    const head = await provider.getBlockNumber();
    const factory = new ethers.Contract(V3_FACTORY, V3_FACTORY_ABI, provider);
    const weth = new ethers.Contract(WETH, ERC20_ABI, provider);
    const out: { token: string; pool: string; fee: number; block: number; wethBalance: string }[] = [];
    for (const t of candidates.taxedTokens) {
        const token = ethers.getAddress(t.token);
        const pools: { pool: string; fee: number }[] = [];
        for (const fee of V3_FEE_TIERS) {
            const pool = toAddress(await factory.getFunction('getPool')(token, WETH, fee, { blockTag: head }));
            if (pool !== ethers.ZeroAddress) pools.push({ pool, fee });
        }
        let best: { pool: string; fee: number; block: number; bal: bigint } | null = null;
        for (let k = 0; k < 24 && best === null; k++) {
            const block = head - 64 - k * 50_000;
            if (block <= 0) break;
            for (const p of pools) {
                let bal: bigint;
                try {
                    bal = toBig(await weth.getFunction('balanceOf')(p.pool, { blockTag: block }));
                } catch {
                    continue;
                }
                if (bal >= ethers.parseEther('2') && (best === null || bal > best.bal)) best = { ...p, block, bal };
            }
        }
        if (best === null) {
            say(`taxed-v3: ${token} has no WETH V3 pool holding 2 WETH at the sampled blocks; skipped`);
            continue;
        }
        say(`taxed-v3: ${token} pool ${best.pool} fee ${best.fee} at block ${best.block}`);
        out.push({ token, pool: best.pool, fee: best.fee, block: best.block, wethBalance: best.bal.toString() });
    }
    return out;
}

export async function captureV2Fixture(
    provider: ethers.JsonRpcProvider,
    file: string,
): Promise<{ file: string; tokenAddress: string; destinationOnBurn: string; checkedAtBlock: number }> {
    const f = JSON.parse(fs.readFileSync(file, 'utf8')) as { pairAddress?: string; forkBlockNumber?: number; lpRemovalTxHash?: string };
    if (!f.pairAddress || !ADDR_RE.test(f.pairAddress)) throw new Error(`v2-fixture: ${file} pairAddress malformed`);
    if (!Number.isSafeInteger(f.forkBlockNumber)) throw new Error(`v2-fixture: ${file} forkBlockNumber malformed`);
    if (!f.lpRemovalTxHash || !HASH_RE.test(f.lpRemovalTxHash)) throw new Error(`v2-fixture: ${file} lpRemovalTxHash malformed`);
    const block = f.forkBlockNumber as number;
    const pc = new ethers.Contract(f.pairAddress, PAIR_ABI, provider);
    const token0 = String(await pc.getFunction('token0')({ blockTag: block }));
    const token1 = String(await pc.getFunction('token1')({ blockTag: block }));
    const tokenAddress = resolveV2TokenSide(token0, token1);
    const receipt = await provider.getTransactionReceipt(f.lpRemovalTxHash);
    if (!receipt) throw new Error(`v2-fixture: no receipt for the removal of ${file}`);
    const destinationOnBurn = decodeV2BurnTo(receipt.logs, f.pairAddress);
    return { file, tokenAddress, destinationOnBurn, checkedAtBlock: block };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `Usage (read-only; ETH_FORK_RPC_URL set in the shell):
  fork-capture.ts v3-rug --tx <hash>
  fork-capture.ts v3-rug --scan --from <block> --to <block> [--chunk <n>]
  fork-capture.ts taxed-v2 --candidates <file>
  fork-capture.ts taxed-v3 --candidates <file>
  fork-capture.ts v2-fixture --fixture <file>
  fork-capture.ts all --candidates <file> --out <file>
  fork-capture.ts --help`;

function opt(args: string[], name: string): string | undefined {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
}

function needInt(v: string | undefined, name: string): number {
    const n = Number(v);
    if (v === undefined || !Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} needs a positive integer block`);
    return n;
}

const bigintSafe = (_k: string, x: unknown) => (typeof x === 'bigint' ? x.toString() : x);

/**
 * Throws (naming JSON paths only) when the output holds URL/key text, including the exact fork URL
 * and every part the redactor derives from it at any length (plan 24-04 Task 7: the operator's key
 * part is 21 characters, below the scan's 32+ backstop).
 */
export function assertSafeOutput(v: unknown, url: string | undefined, what: string): void {
    const bad = scanForSecrets(JSON.parse(JSON.stringify(v, bigintSafe)), { url });
    if (bad.length) throw new Error(`refused to ${what}: ${bad.join('; ')}`);
}

function printJson(v: unknown, url: string): void {
    assertSafeOutput(v, url, 'print output');
    console.log(JSON.stringify(v, bigintSafe, 2));
}

async function run(args: string[], provider: ethers.JsonRpcProvider, url: string): Promise<void> {
    const [cmd] = args;
    if (cmd === 'v3-rug') {
        if (args.includes('--scan')) {
            printJson(
                await scanV3Rugs(provider, needInt(opt(args, '--from'), '--from'), needInt(opt(args, '--to'), '--to'), Number(opt(args, '--chunk') ?? 2000)),
                url,
            );
            return;
        }
        const tx = opt(args, '--tx');
        if (!tx || !HASH_RE.test(tx)) throw new Error('v3-rug --tx needs a 0x transaction hash of 64 hex');
        printJson(await captureV3RugTx(provider, tx), url);
        return;
    }
    if (cmd === 'taxed-v2' || cmd === 'taxed-v3') {
        const f = opt(args, '--candidates');
        if (!f) throw new Error(`${cmd} needs --candidates <file>`);
        const c = parseCandidates(JSON.parse(fs.readFileSync(f, 'utf8')));
        printJson(cmd === 'taxed-v2' ? await captureTaxedV2(provider, c) : await captureTaxedV3(provider, c), url);
        return;
    }
    if (cmd === 'v2-fixture') {
        const f = opt(args, '--fixture');
        if (!f) throw new Error('v2-fixture needs --fixture <file>');
        printJson(await captureV2Fixture(provider, f), url);
        return;
    }
    if (cmd === 'all') {
        const f = opt(args, '--candidates');
        const outFile = opt(args, '--out');
        if (!f || !outFile) throw new Error('all needs --candidates <file> --out <file>');
        const c = parseCandidates(JSON.parse(fs.readFileSync(f, 'utf8')));
        const v2Fixtures = [];
        for (const file of c.v2Fixtures) {
            say(`v2-fixture ${file}`);
            v2Fixtures.push(await captureV2Fixture(provider, file));
        }
        const v3Rugs = [];
        // Named candidates first (with their pool), then earlier scan hits (pool from the receipt).
        const v3Candidates: { tx: string; pool?: string }[] = [...c.v3RugTxs, ...(c.v3ScanHits ?? [])];
        for (const cand of v3Candidates) {
            say(`v3-rug --tx ${cand.tx}`);
            try {
                const r = await captureV3RugTx(provider, cand.tx, cand.pool);
                say(`  ${r.classification.isRug ? 'RUG' : 'not a rug'}: ${r.classification.reason}`);
                v3Rugs.push(r);
            } catch (err) {
                const why = redactForkError(err, url);
                say(`  not usable: ${why}`);
                v3Rugs.push({ tx: cand.tx, error: why });
            }
        }
        let v3Scan: unknown[] = [];
        if (!v3Rugs.some((r) => 'classification' in r && r.classification.isRug)) {
            say(`no candidate classified as a rug; scanning ${c.scanWindow.from}..${c.scanWindow.to}`);
            v3Scan = await scanV3Rugs(provider, c.scanWindow.from, c.scanWindow.to, 2000);
            for (const s of v3Scan as { tx: string; pool: string; createdBlock: number }[]) {
                say(`  scan hit ${s.tx}`);
                v3Rugs.push(await captureV3RugTx(provider, s.tx, s.pool, s.createdBlock));
            }
        }
        const taxed = await captureTaxedV2(provider, c);
        const taxedV3 = await captureTaxedV3(provider, c);
        const doc = { v2Fixtures, v3Rugs, v3Scan, taxed, taxedV3 };
        assertSafeOutput(doc, url, 'write the output');
        fs.writeFileSync(outFile, JSON.stringify(doc, bigintSafe, 2) + '\n');
        say(
            `wrote ${v2Fixtures.length} V2 fixture pin set(s), ${v3Rugs.length} V3 candidate(s) (${v3Rugs.filter((r) => 'classification' in r && r.classification.isRug).length} rug), ${taxed.length} taxed V2 pair(s), ${taxedV3.length} taxed V3 pool(s) to csb-fork-capture output ${outFile.replace(/^.*[\\/]/, '')}`,
        );
        return;
    }
    throw new Error(`unknown command ${JSON.stringify(cmd)}\n${HELP}`);
}

/** The one error line the script prints: redacted (the URL, its key and their encodings removed). */
export function formatCaptureError(err: unknown, url: string | undefined): string {
    return `fork-capture: ${redactForkError(err, url)}`;
}

/** The CLI, callable in process (test/unit/forkCapture.test.ts drives its error path on a loopback server). */
export async function captureMain(
    args: string[],
    env: NodeJS.ProcessEnv = process.env,
    printError: (line: string) => void = (l) => {
        console.error(l);
    },
): Promise<number> {
    if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
        console.log(HELP);
        return 0;
    }
    let url: string | undefined;
    try {
        url = resolveForkRpcUrl(env);
        const provider = makeReadOnlyProvider(url);
        try {
            await run(args, provider, url);
        } finally {
            provider.destroy();
        }
        return 0;
    } catch (err) {
        // The only error output: redacted (the URL, its key and their encodings removed).
        printError(formatCaptureError(err, url));
        return 1;
    }
}

if (import.meta.main) {
    void captureMain(process.argv.slice(2)).then((code) => process.exit(code));
}
