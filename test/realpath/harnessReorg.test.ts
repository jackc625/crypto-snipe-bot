// test/realpath/harnessReorg.test.ts
// Phase 24 plan 24-03 Task 2 (R3; review L84@0b6e6a0): HARNESS-SELFTEST cases for the additive
// FakeNode.reorg({ fromBlock, drop }) capability (test/realpath/harness/chain.ts).
//
// A reorg is modelled at the RPC surface, which is all a client ever sees of one: every block at
// or above `fromBlock` gets a new hash (and the parent hashes chain on), the transactions in `drop`
// lose their receipts (eth_getTransactionReceipt answers null), their logs are no longer returned
// by eth_getLogs or by any receipt, and the sender's `latest` nonce no longer counts them. The
// transactions that were not dropped keep their receipts, now carrying the new block hash. A
// dropped transaction is not mined again unless the test names it in mine({ include }).
//
// Case 5 is the "no reorg, no change" proof: a fixed RPC transcript (sends, mining with logs,
// receipts, blocks by number and by hash, nonces, balances, logs, a contract read) on a node that
// never calls reorg hashes to the value recorded from test/realpath/harness/chain.ts BEFORE the
// capability was added. The recorded golden-master scenarios (test/realpath/scenarios, run in the
// same verify) compare their recordings byte for byte as well.
//
// The node is driven through its own JSON-RPC entry point (FakeNode.handle) under the fixed clock,
// and registered on the harness state, so the setup.ts afterEach stray and fault checks apply.

import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { Interface, Wallet, ethers, parseEther } from 'ethers';
import { FakeNode, encodeResult, harnessState, labelAddress } from './harness/chain.ts';
import { useFixedClock } from './harness/world.ts';
import { must } from '../helpers/must.ts';

const CHAIN_ID = 1;
const ALICE = new Wallet(ethers.id('realpath.harness-reorg.alice'));
const BOB = new Wallet(ethers.id('realpath.harness-reorg.bob'));
const TARGET = labelAddress('harness-reorg.target');
const TOKEN = labelAddress('harness-reorg.token');
const ERC20 = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)', 'function balanceOf(address) view returns (uint256)']);

/** A node with no bot graph, under the fixed clock, torn down by the setup.ts afterEach. */
function bareNode(): FakeNode {
    const st = harnessState();
    const installedClock = !vi.isFakeTimers();
    useFixedClock();
    const node = new FakeNode({ chainId: CHAIN_ID, headBlock: 1_000 });
    st.node = node;
    st.nodes.push(node);
    st.disposers.push(async () => {
        node.releaseAll();
        if (st.node === node) st.node = null;
        if (installedClock && vi.isFakeTimers()) vi.useRealTimers();
    });
    node.setBalance(ALICE.address, parseEther('10'));
    node.setBalance(BOB.address, parseEther('10'));
    return node;
}

let rpcId = 0;
async function rpc(node: FakeNode, method: string, params: unknown[] = []): Promise<unknown> {
    rpcId += 1;
    const reply = (await node.handle({ jsonrpc: '2.0', id: rpcId, method, params })) as { result?: unknown; error?: { message: string } };
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result;
}

function sign(w: Wallet, nonce: number, value = parseEther('0.01'), data = '0x'): Promise<string> {
    return w.signTransaction({
        chainId: CHAIN_ID,
        nonce,
        to: TARGET,
        value,
        data,
        gasLimit: 60_000n,
        type: 2,
        maxFeePerGas: 50_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
}

async function send(node: FakeNode, raw: string): Promise<string> {
    return (await rpc(node, 'eth_sendRawTransaction', [raw])) as string;
}

function transferLog(txHash: string, to: string, value: bigint): { address: string; topics: string[]; data: string; transactionHash: string } {
    const ev = ERC20.encodeEventLog('Transfer', [TARGET, to, value]);
    return { address: TOKEN, topics: ev.topics, data: ev.data, transactionHash: txHash };
}

type Block = { hash: string; parentHash: string; number: string; transactions: string[] };
type Receipt = {
    blockHash: string;
    blockNumber: string;
    transactionIndex: string;
    logs: Array<{ blockHash: string; transactionHash: string; logIndex: string }>;
} | null;

const block = async (node: FakeNode, n: number): Promise<Block> => (await rpc(node, 'eth_getBlockByNumber', [ethers.toQuantity(n), false])) as Block;
const receipt = async (node: FakeNode, h: string): Promise<Receipt> => (await rpc(node, 'eth_getTransactionReceipt', [h])) as Receipt;
const latestNonce = async (node: FakeNode, a: string): Promise<number> => Number(await rpc(node, 'eth_getTransactionCount', [a, 'latest']));

/**
 * The fixed transcript of case 5: every answer, in order, as JSON text. It never calls reorg, so
 * its bytes must equal those the node gave before the capability existed.
 */
async function transcript(node: FakeNode): Promise<string[]> {
    const out: string[] = [];
    const call = async (method: string, params: unknown[] = []): Promise<unknown> => {
        rpcId += 1;
        const reply = await node.handle({ jsonrpc: '2.0', id: 7_000 + out.length, method, params });
        out.push(JSON.stringify(reply));
        return (reply as { result?: unknown }).result;
    };
    node.setRead(TOKEN, 'balanceOf(address)', encodeResult(['uint256'], [123n]));
    await call('eth_chainId');
    await call('eth_blockNumber');
    const a0 = (await call('eth_sendRawTransaction', [await sign(ALICE, 0)])) as string;
    const b0 = (await call('eth_sendRawTransaction', [await sign(BOB, 0, parseEther('0.02'))])) as string;
    await call('eth_getTransactionCount', [ALICE.address, 'pending']);
    await call('eth_getTransactionReceipt', [a0]);
    node.mine({ include: [a0, b0], logs: [transferLog(a0, ALICE.address, 5n), transferLog(b0, BOB.address, 7n)] });
    const a1 = (await call('eth_sendRawTransaction', [await sign(ALICE, 1)])) as string;
    node.mine();
    node.mine({ include: [] });
    for (const h of [a0, b0, a1]) {
        await call('eth_getTransactionReceipt', [h]);
        await call('eth_getTransactionByHash', [h]);
    }
    for (let n = 1_000; n <= 1_004; n++) await call('eth_getBlockByNumber', [ethers.toQuantity(n), n % 2 === 0]);
    const head = (await call('eth_getBlockByNumber', ['latest', false])) as Block;
    await call('eth_getBlockByHash', [head.hash, false]);
    await call('eth_getBlockByHash', [head.parentHash, true]);
    await call('eth_getTransactionCount', [ALICE.address, 'latest']);
    await call('eth_getTransactionCount', [BOB.address, 'latest']);
    await call('eth_getTransactionCount', [ALICE.address, ethers.toQuantity(1_001)]);
    await call('eth_getBalance', [ALICE.address, 'latest']);
    await call('eth_getLogs', [{ fromBlock: ethers.toQuantity(1_000), toBlock: 'latest' }]);
    await call('eth_getLogs', [
        {
            fromBlock: ethers.toQuantity(1_001),
            toBlock: ethers.toQuantity(1_001),
            address: TOKEN,
            topics: [must(ERC20.getEvent('Transfer'), "ERC20.getEvent('Transfer')").topicHash],
        },
    ]);
    await call('eth_call', [{ to: TOKEN, data: ERC20.encodeFunctionData('balanceOf', [ALICE.address]) }, 'latest']);
    await call('eth_gasPrice');
    return out;
}

describe('HARNESS-SELFTEST FakeNode.reorg at the RPC surface (plan 24-03 Task 2)', () => {
    it('HARNESS-SELFTEST reorg: the block hash at a reorged height changes and the parent chain links on, below it nothing changes', async () => {
        const node = bareNode();
        const a0 = await send(node, await sign(ALICE, 0));
        const n1 = node.mine({ include: [a0] });
        const b0 = await send(node, await sign(BOB, 0));
        const n2 = node.mine({ include: [b0] });
        const n3 = node.mine({ include: [] });
        const before = [await block(node, n1), await block(node, n2), await block(node, n3)];
        expect(must(before[1], 'before[1]').parentHash).toBe(must(before[0], 'before[0]').hash);

        const r = node.reorg({ fromBlock: n2, drop: [b0] });
        expect(r).toEqual({ fromBlock: n2, head: n3, dropped: [b0] });
        expect(node.head).toBe(n3);
        const after = [await block(node, n1), await block(node, n2), await block(node, n3)];
        // Below the reorg: unchanged. At and above it: new hashes, the parent links chain on.
        expect(after[0]).toEqual(before[0]);
        expect(must(after[1], 'after[1]').hash).not.toBe(must(before[1], 'before[1]').hash);
        expect(must(after[2], 'after[2]').hash).not.toBe(must(before[2], 'before[2]').hash);
        expect(must(after[1], 'after[1]').parentHash).toBe(must(after[0], 'after[0]').hash);
        expect(must(after[2], 'after[2]').parentHash).toBe(must(after[1], 'after[1]').hash);
        expect(must(after[1], 'after[1]').transactions).toEqual([]);
        // The old hashes are no longer blocks of this chain; the new ones are.
        expect(await rpc(node, 'eth_getBlockByHash', [must(before[1], 'before[1]').hash, false])).toBeNull();
        expect(((await rpc(node, 'eth_getBlockByHash', [must(after[2], 'after[2]').hash, false])) as Block).number).toBe(ethers.toQuantity(n3));
        expect(((await rpc(node, 'eth_getBlockByNumber', ['latest', false])) as Block).hash).toBe(must(after[2], 'after[2]').hash);
        expect(node.history.filter((h) => h.hash === b0).map((h) => h.event)).toEqual(['accepted', 'mined', 'reorged']);
    });

    it('HARNESS-SELFTEST reorg: a dropped receipt reads null while a kept one in the same block carries the new block hash', async () => {
        const node = bareNode();
        const a0 = await send(node, await sign(ALICE, 0));
        const b0 = await send(node, await sign(BOB, 0));
        const n = node.mine({ include: [b0, a0] });
        const keptBefore = await receipt(node, a0);
        expect(keptBefore?.transactionIndex).toBe('0x1');

        node.reorg({ fromBlock: n, drop: [b0] });
        expect(await receipt(node, b0)).toBeNull();
        expect(node.isMined(b0)).toBe(false);
        expect(node.statusOf(b0)).toBe('accepted');
        // The dropped transaction is back to pending: known, in no block.
        const seen = (await rpc(node, 'eth_getTransactionByHash', [b0])) as { blockHash: string | null; blockNumber: string | null };
        expect(seen).toMatchObject({ blockHash: null, blockNumber: null });
        const kept = await receipt(node, a0);
        const newBlock = await block(node, n);
        expect(kept?.blockHash).toBe(newBlock.hash);
        expect(kept?.blockHash).not.toBe(keptBefore?.blockHash);
        expect(kept?.blockNumber).toBe(ethers.toQuantity(n));
        expect(kept?.transactionIndex).toBe('0x0');
        expect(newBlock.transactions).toEqual([a0]);
        expect(node.succeeded(a0)).toBe(true);
    });

    it("HARNESS-SELFTEST reorg: the sender's latest nonce drops by the number of dropped transactions, its gas and value come back, and a dropped transaction is mined again only when named", async () => {
        const node = bareNode();
        const a0 = await send(node, await sign(ALICE, 0));
        const n1 = node.mine({ include: [a0] });
        const a1 = await send(node, await sign(ALICE, 1));
        node.mine({ include: [a1] });
        expect(await latestNonce(node, ALICE.address)).toBe(2);
        const spentBalance = BigInt((await rpc(node, 'eth_getBalance', [ALICE.address, 'latest'])) as string);
        expect(spentBalance).toBeLessThan(parseEther('10'));

        // Dropping nonce 0 while nonce 1 stays mined is a chain no node can have: refused by name.
        expect(() => node.reorg({ fromBlock: n1, drop: [a0] })).toThrow(/leaves .* nonce 1 .* mined/);
        // Arguments that cannot describe a reorg are refused.
        expect(() => node.reorg({ fromBlock: node.head + 1, drop: [] })).toThrow(/fromBlock/);
        expect(() => node.reorg({ fromBlock: n1, drop: ['0x' + '11'.repeat(32)] })).toThrow(/never accepted|not mined/);

        node.reorg({ fromBlock: n1, drop: [a0, a1] });
        expect(await latestNonce(node, ALICE.address)).toBe(0);
        expect(BigInt((await rpc(node, 'eth_getBalance', [ALICE.address, 'latest'])) as string)).toBe(parseEther('10'));
        // Back in the pool, but a default block does not take them.
        expect(Number(await rpc(node, 'eth_getTransactionCount', [ALICE.address, 'pending']))).toBe(2);
        node.mine();
        expect(node.isMined(a0)).toBe(false);
        expect(await latestNonce(node, ALICE.address)).toBe(0);
        // Named, they are mined again.
        const again = node.mine({ include: [a0, a1] });
        expect(await latestNonce(node, ALICE.address)).toBe(2);
        expect((await receipt(node, a1))?.blockNumber).toBe(ethers.toQuantity(again));
    });

    it("HARNESS-SELFTEST reorg: eth_getLogs over the range and the receipts no longer return the dropped transaction's logs; the kept logs carry the new block hash", async () => {
        const node = bareNode();
        const a0 = await send(node, await sign(ALICE, 0));
        const b0 = await send(node, await sign(BOB, 0));
        const n = node.mine({ include: [a0, b0], logs: [transferLog(a0, ALICE.address, 5n), transferLog(b0, BOB.address, 7n)] });
        const range = [{ fromBlock: ethers.toQuantity(n - 1), toBlock: 'latest', address: TOKEN }];
        expect(((await rpc(node, 'eth_getLogs', range)) as unknown[]).length).toBe(2);

        node.reorg({ fromBlock: n, drop: [a0] });
        const logs = (await rpc(node, 'eth_getLogs', range)) as Array<{
            transactionHash: string;
            blockHash: string;
            logIndex: string;
            transactionIndex: string;
        }>;
        const newHash = (await block(node, n)).hash;
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({ transactionHash: b0, blockHash: newHash, logIndex: '0x0', transactionIndex: '0x0' });
        expect(((await rpc(node, 'eth_getLogs', [{ blockHash: newHash }])) as unknown[]).length).toBe(1);
        expect((await receipt(node, b0))?.logs.map((l) => l.blockHash)).toEqual([newHash]);
        // Contract reads stay whatever the scenario table says: a test re-programs them itself.
        node.setRead(TOKEN, 'balanceOf(address)', encodeResult(['uint256'], [42n]));
        expect(await rpc(node, 'eth_call', [{ to: TOKEN, data: ERC20.encodeFunctionData('balanceOf', [ALICE.address]) }, 'latest'])).toBe(
            encodeResult(['uint256'], [42n]),
        );
    });

    it('HARNESS-SELFTEST reorg: a node that never calls reorg answers a fixed transcript byte for byte as before the capability existed', async () => {
        const node = bareNode();
        const answers = await transcript(node);
        // Every answer is a node answer, not an error.
        expect(answers.filter((a) => a.includes('"error"'))).toEqual([]);
        const digest = createHash('sha256').update(answers.join('\n')).digest('hex');
        // Recorded twice, on two runs, from test/realpath/harness/chain.ts at 4a8f407 (before reorg existed).
        expect({ answers: answers.length, digest }).toEqual({ answers: 29, digest: 'e028e3a1c05bcb7a897d81c75ad1af8f0d0daeb6f871a24efb978fbefe2d2a3b' });
    });
});
