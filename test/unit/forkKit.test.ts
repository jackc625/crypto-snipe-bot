// test/unit/forkKit.test.ts
// Phase 24 plan 24-04 Task 11 (repair route) — unit cases for the shared fork-check helpers in
// test/fork/phase24/forkKit.ts that the operator's first fork run showed broken, run without
// Hardhat or an archive URL.
//
// impersonate(): the first real run (2026-11-15) failed all five phase24 cases that send from an
// impersonated account with "Error: invalid account" at JsonRpcProvider.getSigner: ethers 6.16
// getSigner(address) looks the address up in eth_accounts, and Hardhat's eth_accounts lists only
// its configured accounts. The fake node below answers JSON-RPC the way Hardhat does for these
// methods (eth_accounts holds only Hardhat account #0; impersonation and setBalance succeed;
// eth_sendTransaction returns a hash) on a loopback port, so the case shows the ethers side of the
// defect and that the repaired helper sends from the impersonated address.
//
// zeroV3RemovalMins / zeroV2RemovalMins / replayTimestamp: the replay fallback a removal replay takes
// when its exact calldata reverts at the pinned state (found by reading replayTx after the run-1
// failure, before it could be reached): the V3 rug replay had no zero-minimum fallback although its
// case trades the pool first, and a fallback attempt reused the original timestamp after the first
// attempt had already been mined at it.

import { must } from '../helpers/must.ts';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { ethers } from 'ethers';
import {
    impersonate,
    zeroV2RemovalMins,
    zeroV3RemovalMins,
    replayTimestamp,
    safeReason,
    blockPrefixOf,
    prefixTimestamps,
    seedTokenBalance,
    replayFeeFields,
    nextBlockBaseFee,
    FORK_DEFAULT_PRIORITY_FEE,
    forkSendFees,
    v2Buy,
    V2_ROUTER,
} from '../fork/phase24/forkKit.ts';
import { refusalReason } from '../../scripts/fork-results-extract.ts';

const HARDHAT_ACCOUNT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const IMPERSONATED = ethers.getAddress('0x00000000000000000000000000000000000b0b08');
const TX_HASH = '0x' + '11'.repeat(32);

interface RpcCall {
    method: string;
    params: unknown[];
}

let server: http.Server;
let url: string;
const calls: RpcCall[] = [];
/** When set, eth_sendTransaction answers with this JSON-RPC error object (the shape Hardhat's node sends). */
let sendError: { code: number; message: string; data?: unknown } | null = null;
/** The raw blocks eth_getBlockByNumber answers for 'pending' and 'latest' (fee cases); null refuses the tag. */
let pendingBlock: { baseFeePerGas?: string } | null = null;
let latestBlock: Record<string, unknown> | null = null;
/** ERC-20 storage for the seedTokenBalance cases: balances live in mapping slot BALANCE_SLOT. */
const storage = new Map<string, string>();
const BALANCE_SLOT = 3;
const ZERO_WORD = '0x' + '0'.repeat(64);

class RpcErrorAnswer {
    readonly error: { code: number; message: string; data?: unknown };
    constructor(error: { code: number; message: string; data?: unknown }) {
        this.error = error;
    }
}

function answer(c: RpcCall): unknown {
    switch (c.method) {
        case 'eth_getStorageAt':
            return storage.get(`${String(c.params[0]).toLowerCase()}:${String(c.params[1]).toLowerCase()}`) ?? ZERO_WORD;
        case 'hardhat_setStorageAt':
            storage.set(`${String(c.params[0]).toLowerCase()}:${String(c.params[1]).toLowerCase()}`, String(c.params[2]));
            return true;
        case 'eth_call': {
            // balanceOf(address) only: the value stored at keccak256(abi.encode(holder, BALANCE_SLOT)).
            const tx = c.params[0] as { to: string; data: string };
            const holder = ethers.getAddress('0x' + tx.data.slice(34, 74));
            const slot = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [holder, BALANCE_SLOT]));
            return storage.get(`${tx.to.toLowerCase()}:${slot.toLowerCase()}`) ?? ZERO_WORD;
        }
        case 'eth_chainId':
            return '0x7a69';
        case 'net_version':
            return '31337';
        case 'eth_blockNumber':
            return '0x1';
        case 'eth_accounts':
            return [HARDHAT_ACCOUNT_0.toLowerCase()];
        case 'hardhat_impersonateAccount':
        case 'hardhat_setBalance':
        case 'hardhat_stopImpersonatingAccount':
            return true;
        case 'eth_getTransactionCount':
            return '0x0';
        case 'eth_sendRawTransaction':
            // The v2Buy fee case reads the signed bytes from `calls`; refusing the broadcast ends the buy there.
            return new RpcErrorAnswer({ code: -32000, message: 'fake node: raw transactions are recorded, not mined' });
        case 'eth_sendTransaction':
            if (sendError) return new RpcErrorAnswer(sendError);
            return TX_HASH;
        case 'eth_getBlockByNumber': {
            // Only the fee cases answer blocks: a raw block carrying just its base fee (pendingBlock /
            // latestBlock); a tag with no answer set is refused, the way a node without that tag would.
            const b = c.params[0] === 'pending' ? pendingBlock : c.params[0] === 'latest' ? latestBlock : null;
            if (!b) throw new Error(`fake node: no ${String(c.params[0])} block set`);
            return b;
        }
        default:
            throw new Error(`fake node: unexpected method ${c.method}`);
    }
}

beforeAll(async () => {
    server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (d) => (body += String(d)));
        req.on('end', () => {
            const parsed = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
            const one = (r: { id: number; method: string; params: unknown[] }) => {
                calls.push({ method: r.method, params: r.params });
                try {
                    const a = answer(r);
                    if (a instanceof RpcErrorAnswer) return { jsonrpc: '2.0', id: r.id, error: a.error };
                    return { jsonrpc: '2.0', id: r.id, result: a };
                } catch (e) {
                    return { jsonrpc: '2.0', id: r.id, error: { code: -32601, message: (e as Error).message } };
                }
            };
            const out = Array.isArray(parsed) ? parsed.map(one) : one(parsed);
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(out));
        });
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            resolve();
        }),
    );
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve) =>
        server.close(() => {
            resolve();
        }),
    );
});

function freshProvider(): ethers.JsonRpcProvider {
    calls.length = 0;
    return new ethers.JsonRpcProvider(url, ethers.Network.from(31337), { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 });
}

describe('forkKit impersonate (24-04 repair: ethers getSigner refuses an impersonated account)', () => {
    it('control: ethers getSigner(address) throws "invalid account" when eth_accounts does not list the address (the run 1 failure)', async () => {
        const provider = freshProvider();
        try {
            await expect(provider.getSigner(IMPERSONATED)).rejects.toThrow('invalid account');
        } finally {
            provider.destroy();
        }
    });

    it('impersonate() returns a signer for the impersonated address and sends eth_sendTransaction from it', async () => {
        const provider = freshProvider();
        try {
            const signer = await impersonate(provider, IMPERSONATED.toLowerCase());
            expect(await signer.getAddress()).toBe(IMPERSONATED);
            const hash = await signer.sendUncheckedTransaction({ to: HARDHAT_ACCOUNT_0, data: '0x', value: 0n, gasLimit: 21_000n });
            expect(hash).toBe(TX_HASH);
            const methods = calls.map((c) => c.method);
            expect(methods.indexOf('hardhat_impersonateAccount')).toBeGreaterThanOrEqual(0);
            expect(methods.indexOf('hardhat_impersonateAccount')).toBeLessThan(methods.indexOf('eth_sendTransaction'));
            expect(methods).not.toContain('eth_accounts');
            const sent = calls.find((c) => c.method === 'eth_sendTransaction');
            expect(ethers.getAddress((must(sent, 'the eth_sendTransaction').params[0] as { from: string }).from)).toBe(IMPERSONATED);
        } finally {
            provider.destroy();
        }
    });
});

const NPM_IFACE = new ethers.Interface([
    'function multicall(bytes[] data) payable returns (bytes[] results)',
    'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)',
    'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)',
    'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
    'function sweepToken(address token, uint256 amountMinimum, address recipient) payable',
    'function burn(uint256 tokenId) payable',
]);
const V2_IFACE = new ethers.Interface([
    'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
]);
const TOKEN = '0x7777717b75815Db52cd382A3cb46D8af0930f0CD';
const RECIPIENT = '0x9C937Efc05061b98838C5937302350e0d6B9e875';
const MAX128 = (1n << 128n) - 1n;

function rugMulticall(min0: bigint, min1: bigint, unwrapMin: bigint, sweepMin: bigint): string {
    return NPM_IFACE.encodeFunctionData('multicall', [
        [
            NPM_IFACE.encodeFunctionData('decreaseLiquidity', [
                { tokenId: 777n, liquidity: 28483999892792455n, amount0Min: min0, amount1Min: min1, deadline: 1900000000n },
            ]),
            NPM_IFACE.encodeFunctionData('collect', [{ tokenId: 777n, recipient: ethers.ZeroAddress, amount0Max: MAX128, amount1Max: MAX128 }]),
            NPM_IFACE.encodeFunctionData('unwrapWETH9', [unwrapMin, RECIPIENT]),
            NPM_IFACE.encodeFunctionData('sweepToken', [TOKEN, sweepMin, RECIPIENT]),
        ],
    ]);
}

describe('forkKit removal replay fallback (24-04 repair)', () => {
    it('zeroV3RemovalMins zeroes decreaseLiquidity, unwrapWETH9 and sweepToken minimums in an NPM multicall and keeps every other byte', () => {
        const zeroed = zeroV3RemovalMins(rugMulticall(5n, 6n, 7n, 8n));
        expect(zeroed).toBe(rugMulticall(0n, 0n, 0n, 0n));
    });

    it('zeroV3RemovalMins returns null when the removal already has no minimum, or is not an NPM removal', () => {
        expect(zeroV3RemovalMins(rugMulticall(0n, 0n, 0n, 0n))).toBeNull();
        expect(zeroV3RemovalMins(NPM_IFACE.encodeFunctionData('multicall', [[NPM_IFACE.encodeFunctionData('burn', [777n])]]))).toBeNull();
        expect(zeroV3RemovalMins('0xdeadbeef')).toBeNull();
        expect(zeroV3RemovalMins(V2_IFACE.encodeFunctionData('removeLiquidityETH', [TOKEN, 10n, 1n, 2n, RECIPIENT, 1900000000n]))).toBeNull();
    });

    it('zeroV3RemovalMins zeroes a bare decreaseLiquidity call', () => {
        const bare = (a: bigint, b: bigint) =>
            NPM_IFACE.encodeFunctionData('decreaseLiquidity', [{ tokenId: 1n, liquidity: 2n, amount0Min: a, amount1Min: b, deadline: 3n }]);
        expect(zeroV3RemovalMins(bare(4n, 0n))).toBe(bare(0n, 0n));
    });

    it('zeroV2RemovalMins (unchanged) still zeroes a V2 router removal and refuses V3 calldata', () => {
        const v2 = (a: bigint, b: bigint) => V2_IFACE.encodeFunctionData('removeLiquidityETH', [TOKEN, 10n, a, b, RECIPIENT, 1900000000n]);
        expect(zeroV2RemovalMins(v2(1n, 2n))).toBe(v2(0n, 0n));
        expect(zeroV2RemovalMins(rugMulticall(5n, 6n, 7n, 8n))).toBeNull();
    });

    it('replayTimestamp keeps the original timestamp when it is ahead of the latest block, else latest + 1', () => {
        expect(replayTimestamp(1000, 990)).toBe(1000);
        expect(replayTimestamp(1000, 1000)).toBe(1001);
        expect(replayTimestamp(1000, 1005)).toBe(1006);
    });
});

// safeReason (24-04 repair, second operator run 2026-11-15): every revert the phase24 checks recorded
// read "could not coalesce error". ethers 6.16 JsonRpcApiProvider.getRpcError returns that
// UNKNOWN_ERROR for any eth_sendTransaction / eth_sendRawTransaction error whose message is not a
// nonce, funds or replacement error, and keeps the node's own JSON-RPC error in `error`. Hardhat's
// node sends { code, message, data: { message, txHash, data: <return data> } }
// (hardhat/internal/hardhat-network/jsonrpc/handler.js _handleError).
const REVERT_REASON = 'UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT';
const ERROR_STRING_DATA = ethers.concat(['0x08c379a0', ethers.AbiCoder.defaultAbiCoder().encode(['string'], [REVERT_REASON])]);
const hardhatRevert = (message: string, data?: string) => ({
    code: -32603,
    message,
    data: { message, txHash: TX_HASH, ...(data === undefined ? {} : { data }) },
});

async function sendRejection(error: { code: number; message: string; data?: unknown }): Promise<unknown> {
    const provider = freshProvider();
    sendError = error;
    try {
        const signer = new ethers.JsonRpcSigner(provider, HARDHAT_ACCOUNT_0);
        return await signer.sendUncheckedTransaction({ to: IMPERSONATED, data: '0x', value: 0n, gasLimit: 21_000n }).then(
            () => {
                throw new Error('expected eth_sendTransaction to be rejected');
            },
            (e: unknown) => e,
        );
    } finally {
        sendError = null;
        provider.destroy();
    }
}

describe('forkKit safeReason (24-04 repair: the node reason behind ethers "could not coalesce error")', () => {
    it('control: ethers turns a Hardhat revert on eth_sendTransaction into shortMessage "could not coalesce error"', async () => {
        const err = (await sendRejection(
            hardhatRevert(`Error: VM Exception while processing transaction: reverted with reason string '${REVERT_REASON}'`, ERROR_STRING_DATA),
        )) as { shortMessage?: string };
        expect(err.shortMessage).toBe('could not coalesce error');
    });

    it("records the node's revert reason, not ethers' fallback text", async () => {
        const err = await sendRejection(
            hardhatRevert(`Error: VM Exception while processing transaction: reverted with reason string '${REVERT_REASON}'`, ERROR_STRING_DATA),
        );
        const r = safeReason(err);
        expect(r).toContain(`reverted with reason string '${REVERT_REASON}'`);
        expect(r).not.toBe('could not coalesce error');
    });

    it('decodes Error(string) return data when the node message does not carry the reason', async () => {
        const err = await sendRejection(hardhatRevert('Transaction reverted', ERROR_STRING_DATA));
        expect(safeReason(err)).toContain(REVERT_REASON);
    });

    it('a long hex run in the reason is shortened, so the extractor accepts the recorded text', async () => {
        const custom = '0x12345678' + 'ab'.repeat(64);
        const err = await sendRejection(
            hardhatRevert(`Error: VM Exception while processing transaction: reverted with an unrecognized custom error (return data: ${custom})`, custom),
        );
        const r = safeReason(err);
        expect(r).toContain('0x12345678');
        expect(r).not.toContain('ab'.repeat(40));
        expect(refusalReason(r)).toBeNull();
    });

    it('a node message holding a URL is withheld whole', async () => {
        const err = await sendRejection({ code: -32603, message: 'Failed to fetch from https://rpc.example.test/v2/SENTINELKEY0123456789' });
        expect(safeReason(err)).toBe('revert (message withheld: it held a URL)');
    });

    it('an error ethers already classified keeps its own reason', () => {
        expect(safeReason({ reason: 'UniswapV2Router: EXPIRED', shortMessage: 'execution reverted' })).toBe('UniswapV2Router: EXPIRED');
        expect(safeReason(new Error('plain failure\nsecond line'))).toBe('plain failure');
    });
});

// Block-prefix replay (24-04 repair, second operator run 2026-11-15): UFV-06 replays the HORSE removal
// at forkBlockNumber, the END of the block before it, so the transactions mined ahead of the removal
// in its own block are missing; there its exact calldata AND the zero-minimum form both reverted,
// while the same zero-minimum removal executed in the OD-14 case after that case's own buy. The
// replay's last fallback now replays those earlier transactions first, from their own senders, in
// block order, then the removal. These are its pure pieces.
describe('forkKit block-prefix replay (24-04 repair)', () => {
    it('blockPrefixOf keeps only the transactions mined ahead of the replayed one, in block order', () => {
        const t = (index: number) => ({
            index,
            hash: '0x' + String(index).padStart(64, '0'),
            from: HARDHAT_ACCOUNT_0,
            to: TOKEN,
            data: '0x',
            value: 0n,
            gasLimit: 21_000n,
        });
        const prefix = blockPrefixOf([t(3), t(0), t(5), t(1), t(2)], 3);
        expect(prefix.map((p) => p.hash)).toEqual([t(0).hash, t(1).hash, t(2).hash]);
        expect(blockPrefixOf([t(0), t(1)], 0)).toEqual([]);
    });

    it('blockPrefixOf keeps a contract creation (no `to`) as to null', () => {
        const prefix = blockPrefixOf(
            [{ index: 0, hash: '0x' + '0'.repeat(64), from: HARDHAT_ACCOUNT_0, to: null, data: '0x6000', value: 0n, gasLimit: 90_000n }],
            1,
        );
        expect(prefix).toHaveLength(1);
        expect(must(prefix[0], 'the prefix transaction').to).toBeNull();
    });

    it('prefixTimestamps places the earlier transactions before the original timestamp when there is room', () => {
        expect(prefixTimestamps(3, 1000, 988)).toEqual({ prefix: [997, 998, 999], replay: 1000 });
    });

    it('prefixTimestamps starts right after the latest block when there is no room, keeping every timestamp increasing', () => {
        expect(prefixTimestamps(20, 1000, 988)).toEqual({ prefix: Array.from({ length: 20 }, (_, i) => 989 + i), replay: 1009 });
        expect(prefixTimestamps(2, 1000, 1004)).toEqual({ prefix: [1005, 1006], replay: 1007 });
    });

    it('prefixTimestamps with no earlier transaction gives the replayTimestamp of the replay alone', () => {
        expect(prefixTimestamps(0, 1000, 988)).toEqual({ prefix: [], replay: replayTimestamp(1000, 988) });
        expect(prefixTimestamps(0, 1000, 1000)).toEqual({ prefix: [], replay: replayTimestamp(1000, 1000) });
    });
});

// seedTokenBalance (24-04 repair, second operator run 2026-11-15): UFV-09's V3 case took PEPE by
// impersonating its V2 pair, then its V3 pool, and both transfers reverted. The third source writes
// the wallet's balance straight into the token's balance mapping (the storage-slot probe
// test/fork/realLaunchReplay.fork.test.ts seedTokenBalance uses for PEPE, which passed in the
// Phase-22-files run): no transfer, no pool touched. The fake node keeps balances in mapping slot 3.
describe('forkKit seedTokenBalance (24-04 repair: a token source that moves no token)', () => {
    const SEED_TOKEN = ethers.getAddress('0x00000000000000000000000000000000000c0c0a');
    const slotOf = (holder: string, i: number) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [holder, i])).toLowerCase();

    it('finds the balance slot, sets the balance, and restores every slot it probed wrongly', async () => {
        storage.clear();
        const before1 = '0x' + '00'.repeat(31) + '2a';
        storage.set(`${SEED_TOKEN.toLowerCase()}:${slotOf(IMPERSONATED, 1)}`, before1);
        const provider = freshProvider();
        try {
            const slot = await seedTokenBalance(provider, SEED_TOKEN, IMPERSONATED, 123_456n);
            expect(slot).toBe(BALANCE_SLOT);
            expect(BigInt(must(storage.get(`${SEED_TOKEN.toLowerCase()}:${slotOf(IMPERSONATED, BALANCE_SLOT)}`), 'the seeded balance slot'))).toBe(123_456n);
            expect(storage.get(`${SEED_TOKEN.toLowerCase()}:${slotOf(IMPERSONATED, 1)}`)).toBe(before1);
            for (const i of [0, 2]) expect(storage.get(`${SEED_TOKEN.toLowerCase()}:${slotOf(IMPERSONATED, i)}`)).toBe(ZERO_WORD);
        } finally {
            provider.destroy();
            storage.clear();
        }
    });

    it('throws by name when no slot up to the limit holds the balance, leaving every probed slot restored', async () => {
        storage.clear();
        const provider = freshProvider();
        try {
            await expect(seedTokenBalance(provider, SEED_TOKEN, IMPERSONATED, 5n, 3)).rejects.toThrow('seedTokenBalance: no balance slot found');
            for (const i of [0, 1, 2]) expect(storage.get(`${SEED_TOKEN.toLowerCase()}:${slotOf(IMPERSONATED, i)}`)).toBe(ZERO_WORD);
        } finally {
            provider.destroy();
            storage.clear();
        }
    });
});

// Fee fields of impersonated sends (24-04 repair, third round, read from the operator's second fork
// run 2026-11-15 once safeReason recorded the node's own reason): every impersonated send that ran
// right after a pin, before any local block was mined, was refused by the node before it ran, e.g.
// UFV-06's HORSE removal "Transaction maxFeePerGas (308456482) is too low for the next block, which
// has a baseFeePerGas of 9070071007" in every replay mode (and 16 of 16 block-prefix transactions),
// and UFV-09's two PEPE token sources the same way (next base fee 30511832792). The fee was left for
// the node to fill in (ethers' JsonRpcSigner sends eth_sendTransaction without fee fields), and the
// node's filled-in maxFeePerGas differed between the two runs (0.308, 0.326, 0.251 and 0.271 gwei),
// so it did not come from the pinned state. A replayed mainnet transaction now carries its own
// mined fee fields when they cover the next block's base fee (else its priority fee on a raised
// maxFeePerGas), and an impersonated send with no fee fields gets a fee derived from the pinned
// state. These are its pieces.
describe('forkKit fee fields of impersonated sends (24-04 repair: the node-filled fee was below the pinned base fee)', () => {
    const GWEI = 1_000_000_000n;
    const BASE = 9_070_071_007n;

    it("replayFeeFields keeps an EIP-1559 transaction's own fees when its maxFeePerGas covers the next base fee", () => {
        const r = replayFeeFields({ gasPrice: null, maxFeePerGas: 40n * GWEI, maxPriorityFeePerGas: 3n * GWEI }, BASE);
        expect(r).toEqual({ fields: { maxFeePerGas: 40n * GWEI, maxPriorityFeePerGas: 3n * GWEI }, source: 'original' });
    });

    it('replayFeeFields raises maxFeePerGas to 2 x base + its own priority fee when its maxFeePerGas is below the next base fee', () => {
        const r = replayFeeFields({ gasPrice: null, maxFeePerGas: 308_456_482n, maxPriorityFeePerGas: 100_000_000n }, BASE);
        expect(r).toEqual({ fields: { maxFeePerGas: 2n * BASE + 100_000_000n, maxPriorityFeePerGas: 100_000_000n }, source: 'raised' });
    });

    it('replayFeeFields keeps a legacy gasPrice that covers the next base fee, else raises it', () => {
        expect(replayFeeFields({ gasPrice: 12n * GWEI, maxFeePerGas: null, maxPriorityFeePerGas: null }, BASE)).toEqual({
            fields: { gasPrice: 12n * GWEI },
            source: 'original',
        });
        expect(replayFeeFields({ gasPrice: 5n * GWEI, maxFeePerGas: null, maxPriorityFeePerGas: null }, BASE)).toEqual({
            fields: { gasPrice: 2n * BASE + FORK_DEFAULT_PRIORITY_FEE },
            source: 'raised',
        });
    });

    it('replayFeeFields with no fee fields gives 2 x base + the default priority fee', () => {
        expect(replayFeeFields(null, BASE)).toEqual({
            fields: { maxFeePerGas: 2n * BASE + FORK_DEFAULT_PRIORITY_FEE, maxPriorityFeePerGas: FORK_DEFAULT_PRIORITY_FEE },
            source: 'default',
        });
    });

    it('nextBlockBaseFee reads the pending block; without one, the 12.5 % bound over the latest block', async () => {
        const provider = freshProvider();
        try {
            pendingBlock = { baseFeePerGas: ethers.toQuantity(BASE) };
            latestBlock = { baseFeePerGas: ethers.toQuantity(8_000_000_000n) };
            expect(await nextBlockBaseFee(provider)).toBe(BASE);
            pendingBlock = null;
            expect(await nextBlockBaseFee(provider)).toBe(9_000_000_000n);
            latestBlock = { baseFeePerGas: ethers.toQuantity(9n) };
            expect(await nextBlockBaseFee(provider)).toBe(11n);
        } finally {
            pendingBlock = null;
            latestBlock = null;
            provider.destroy();
        }
    });

    it('an impersonated send with no fee fields carries a fee from the pinned state; explicit fees are sent unchanged', async () => {
        const provider = freshProvider();
        try {
            pendingBlock = { baseFeePerGas: ethers.toQuantity(BASE) };
            latestBlock = { baseFeePerGas: ethers.toQuantity(BASE) };
            const signer = await impersonate(provider, IMPERSONATED);
            await signer.sendUncheckedTransaction({ to: HARDHAT_ACCOUNT_0, data: '0x', value: 0n, gasLimit: 21_000n });
            const first = must(calls.filter((c) => c.method === 'eth_sendTransaction')[0], 'the first send').params[0] as {
                maxFeePerGas?: string;
                maxPriorityFeePerGas?: string;
                gasPrice?: string;
            };
            expect(first.maxFeePerGas, 'the send carries a maxFeePerGas (not left for the node to fill in)').toBeDefined();
            expect(BigInt(must(first.maxFeePerGas, 'the first maxFeePerGas'))).toBe(2n * BASE + FORK_DEFAULT_PRIORITY_FEE);
            expect(BigInt(must(first.maxPriorityFeePerGas, 'the first maxPriorityFeePerGas'))).toBe(FORK_DEFAULT_PRIORITY_FEE);
            expect(first.gasPrice).toBeUndefined();
            await signer.sendUncheckedTransaction({
                to: HARDHAT_ACCOUNT_0,
                data: '0x',
                value: 0n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 2n * GWEI,
            });
            const second = must(calls.filter((c) => c.method === 'eth_sendTransaction')[1], 'the second send').params[0] as {
                maxFeePerGas?: string;
                maxPriorityFeePerGas?: string;
            };
            expect(BigInt(must(second.maxFeePerGas, 'the second maxFeePerGas'))).toBe(40n * GWEI);
            expect(BigInt(must(second.maxPriorityFeePerGas, 'the second maxPriorityFeePerGas'))).toBe(2n * GWEI);
        } finally {
            pendingBlock = null;
            latestBlock = null;
            provider.destroy();
        }
    });

    it("blockPrefixOf carries each earlier transaction's own fee fields (legacy gasPrice only for a pre-1559 type)", () => {
        const prefix = blockPrefixOf(
            [
                {
                    index: 0,
                    hash: '0x' + '0'.repeat(64),
                    from: HARDHAT_ACCOUNT_0,
                    to: TOKEN,
                    data: '0x',
                    value: 0n,
                    gasLimit: 21_000n,
                    type: 2,
                    gasPrice: 10n * GWEI,
                    maxFeePerGas: 30n * GWEI,
                    maxPriorityFeePerGas: GWEI,
                },
                {
                    index: 1,
                    hash: '0x' + '1'.repeat(64),
                    from: HARDHAT_ACCOUNT_0,
                    to: TOKEN,
                    data: '0x',
                    value: 0n,
                    gasLimit: 21_000n,
                    type: 0,
                    gasPrice: 11n * GWEI,
                    maxFeePerGas: null,
                    maxPriorityFeePerGas: null,
                },
            ],
            2,
        );
        expect(prefix.map((p) => p.fees)).toEqual([
            { gasPrice: null, maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: GWEI },
            { gasPrice: 11n * GWEI, maxFeePerGas: null, maxPriorityFeePerGas: null },
        ]);
    });
});

// 24-16 repair (the post-fix replay's run 1, 2026-11-19): every captured V3 rug and every taxed
// candidate stopped at its buy, refused by the node ("Transaction maxFeePerGas (1328283430) is too low
// for the next block, which has a baseFeePerGas of 10000000000"). The replay sets the next block's base
// fee to 10 gwei after each pin; the buy named no fee, so ethers capped it at 2 x the pinned block's
// base fee + 1 gwei (164141715 wei at eth-v3-agi.json's block -> 1328283430). The pinned blocks of the
// cases that passed (8.4 to 88 gwei) cleared 10 gwei by luck. A test-side send now carries fee fields
// built on the set base fee. These are its pieces.
describe('forkKit fee fields of test-side sends (24-16 repair: a buy priced from the pinned block was below the set base fee)', () => {
    const GWEI = 1_000_000_000n;
    const SET = 10n * GWEI;
    const AGI_PINNED_BASE = 164_141_715n;

    it('forkSendFees takes the set base fee as the floor when the pending block still shows the pinned one (the run 1 refusal)', async () => {
        const provider = freshProvider();
        try {
            pendingBlock = { baseFeePerGas: ethers.toQuantity(AGI_PINNED_BASE) };
            const fees = await forkSendFees(provider, SET);
            expect(fees).toEqual({ maxFeePerGas: 2n * SET + FORK_DEFAULT_PRIORITY_FEE, maxPriorityFeePerGas: FORK_DEFAULT_PRIORITY_FEE });
            // The node refuses a send whose maxFeePerGas is below the next block's base fee; run 1's cap was.
            expect(fees.maxFeePerGas >= SET + FORK_DEFAULT_PRIORITY_FEE, 'the cap covers the set base fee and the tip').toBe(true);
            expect(2n * AGI_PINNED_BASE + FORK_DEFAULT_PRIORITY_FEE, "run 1: ethers' cap from the pinned block").toBe(1_328_283_430n);
            expect(2n * AGI_PINNED_BASE + FORK_DEFAULT_PRIORITY_FEE < SET, 'run 1: that cap was below the set base fee').toBe(true);
        } finally {
            pendingBlock = null;
            provider.destroy();
        }
    });

    it("forkSendFees follows the next block's base fee when it is above the floor, and with no floor", async () => {
        const provider = freshProvider();
        try {
            pendingBlock = { baseFeePerGas: ethers.toQuantity(88n * GWEI) };
            expect((await forkSendFees(provider, SET)).maxFeePerGas).toBe(176n * GWEI + FORK_DEFAULT_PRIORITY_FEE);
            pendingBlock = { baseFeePerGas: ethers.toQuantity(AGI_PINNED_BASE) };
            expect((await forkSendFees(provider)).maxFeePerGas).toBe(2n * AGI_PINNED_BASE + FORK_DEFAULT_PRIORITY_FEE);
        } finally {
            pendingBlock = null;
            provider.destroy();
        }
    });

    it("v2Buy signs the fee fields it is given (the replay's buys), not an estimate from the pinned block", async () => {
        const provider = freshProvider();
        try {
            latestBlock = {
                hash: '0x' + '22'.repeat(32),
                parentHash: '0x' + '33'.repeat(32),
                number: '0x1',
                timestamp: ethers.toQuantity(1_700_000_000),
                nonce: '0x0000000000000000',
                difficulty: '0x0',
                gasLimit: ethers.toQuantity(30_000_000),
                gasUsed: '0x0',
                miner: ethers.ZeroAddress,
                extraData: '0x',
                baseFeePerGas: ethers.toQuantity(AGI_PINNED_BASE),
                transactions: [],
            };
            pendingBlock = { baseFeePerGas: ethers.toQuantity(AGI_PINNED_BASE) };
            const wallet = new ethers.Wallet(ethers.Wallet.createRandom().privateKey, provider);
            const fees = await forkSendFees(provider, SET);
            // The fake node records the signed bytes and refuses the broadcast, so the buy ends there by name.
            await expect(v2Buy(wallet, TOKEN, 50_000_000_000_000_000n, 'unit-buy', fees)).rejects.toThrow(/unit-buy: the V2 buy reverted/);
            const raws = calls.filter((c) => c.method === 'eth_sendRawTransaction');
            expect(raws.length, 'the buy was signed and broadcast once').toBe(1);
            const tx = ethers.Transaction.from(must(raws[0], 'the broadcast').params[0] as string);
            expect(tx.to).toBe(V2_ROUTER);
            expect(tx.maxFeePerGas).toBe(2n * SET + FORK_DEFAULT_PRIORITY_FEE);
            expect(tx.maxPriorityFeePerGas).toBe(FORK_DEFAULT_PRIORITY_FEE);
            expect(tx.gasLimit).toBe(1_500_000n);
        } finally {
            pendingBlock = null;
            latestBlock = null;
            provider.destroy();
        }
    });
});
