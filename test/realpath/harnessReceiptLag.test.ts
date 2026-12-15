// test/realpath/harnessReceiptLag.test.ts
// Phase 24 plan 24-10 (R3; 24-FIX-PROTOCOL.md section 4, an additive self-tested harness capability
// in its own commit): HARNESS-SELFTEST cases for FakeNode.hideReceipt (test/realpath/harness/chain.ts).
// AC-33's KP3-receipt-lag case (review L242@0b6e6a0) needs a buy that is mined, so the wallet's nonce
// is consumed and the token is held, while eth_getTransactionReceipt for its hash still answers null:
// a node whose receipt index lags the blocks it already serves. Before this, the node had no way to
// answer null for a mined transaction (failNext answers an error, hold parks the call, and one parked
// read stalls every later call through the bot's provider, AUD-TX-028).
//
// What these cases hold the fake to: the next `reads` receipt reads for the named hash answer a valid
// null; every other method answers from the chain as before (the nonce, the block, other hashes'
// receipts); after the count the receipt is served normally and byte for byte the receipt the node
// gave before the hide; a hash never mined answers null as before; a bad argument is refused by name.
//
// Driven through FakeNode.handle under the fixed clock; the setup.ts afterEach stray and fault checks
// apply.

import { describe, expect, it, vi } from 'vitest';
import { Wallet, ethers, parseEther } from 'ethers';
import { FakeNode, harnessState, labelAddress } from './harness/chain.ts';
import { useFixedClock } from './harness/world.ts';

const CHAIN_ID = 1;
const ALICE = new Wallet(ethers.id('realpath.harness-receipt-lag.alice'));
const TARGET = labelAddress('harness-receipt-lag.target');

/** A node with no bot graph, under the fixed clock, torn down by the setup.ts afterEach. */
function bareNode(): FakeNode {
    const st = harnessState();
    const installedClock = !vi.isFakeTimers();
    useFixedClock();
    const node = new FakeNode({ chainId: CHAIN_ID, headBlock: 2_000 });
    st.node = node;
    st.nodes.push(node);
    st.disposers.push(async () => {
        node.releaseAll();
        if (st.node === node) st.node = null;
        if (installedClock && vi.isFakeTimers()) vi.useRealTimers();
    });
    node.setBalance(ALICE.address, parseEther('10'));
    return node;
}

let rpcId = 0;
async function rpc(node: FakeNode, method: string, params: unknown[] = []): Promise<unknown> {
    rpcId += 1;
    const reply = (await node.handle({ jsonrpc: '2.0', id: rpcId, method, params })) as { result?: unknown; error?: { message: string } };
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result;
}

async function sendSigned(node: FakeNode, nonce: number): Promise<string> {
    const raw = await ALICE.signTransaction({
        chainId: CHAIN_ID,
        nonce,
        to: TARGET,
        value: parseEther('0.01'),
        gasLimit: 60_000n,
        type: 2,
        maxFeePerGas: 50_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    return (await rpc(node, 'eth_sendRawTransaction', [raw])) as string;
}

const receipt = (node: FakeNode, h: string): Promise<unknown> => rpc(node, 'eth_getTransactionReceipt', [h]);

describe('HARNESS-SELFTEST FakeNode.hideReceipt (plan 24-10)', () => {
    it('HARNESS-SELFTEST receipt lag: a mined transaction answers null for the named number of receipt reads, then its unchanged receipt', async () => {
        const node = bareNode();
        const h = await sendSigned(node, 0);
        node.mine({ include: [h] });
        const before = JSON.stringify(await receipt(node, h));
        expect(JSON.parse(before)).toMatchObject({ transactionHash: h, status: '0x1' });

        const lag = node.hideReceipt(h, 2);
        expect({ hidden: lag.hidden, remaining: lag.remaining }).toEqual({ hidden: 0, remaining: 2 });
        expect(await receipt(node, h)).toBeNull();
        // The chain still shows the mined transaction: the nonce is consumed and the block holds it.
        expect(Number(await rpc(node, 'eth_getTransactionCount', [ALICE.address, 'latest']))).toBe(1);
        const head = Number(await rpc(node, 'eth_blockNumber'));
        const block = (await rpc(node, 'eth_getBlockByNumber', [ethers.toQuantity(head), false])) as { transactions: string[] };
        expect(block.transactions).toContain(h);
        // Upper case is the same hash.
        expect(await receipt(node, h.toUpperCase().replace('0X', '0x'))).toBeNull();
        expect({ hidden: lag.hidden, remaining: lag.remaining }).toEqual({ hidden: 2, remaining: 0 });
        // After the count the receipt is served again, byte for byte as before the hide.
        expect(JSON.stringify(await receipt(node, h))).toBe(before);
        expect(JSON.stringify(await receipt(node, h))).toBe(before);
        expect(lag.hidden).toBe(2);
        expect(node.strays).toEqual([]);
    });

    it("HARNESS-SELFTEST receipt lag: another hash's receipt is unaffected, a hash never mined answers null as before, and a second hide replaces the count", async () => {
        const node = bareNode();
        const a = await sendSigned(node, 0);
        const b = await sendSigned(node, 1);
        node.mine({ include: [a, b] });
        const lag = node.hideReceipt(a, 1);
        expect(await receipt(node, b)).toMatchObject({ transactionHash: b, status: '0x1' });
        expect(lag.hidden).toBe(0);
        // A pending transaction (never mined) answers null whether hidden or not.
        const c = await sendSigned(node, 2);
        expect(await receipt(node, c)).toBeNull();
        node.hideReceipt(c, 1);
        expect(await receipt(node, c)).toBeNull();
        expect(await receipt(node, c)).toBeNull();
        // A second hide of `a` replaces its count: three null answers from here.
        const again = node.hideReceipt(a, 3);
        for (let i = 0; i < 3; i++) expect(await receipt(node, a)).toBeNull();
        expect(again.hidden).toBe(3);
        expect(lag.hidden).toBe(0);
        expect(await receipt(node, a)).toMatchObject({ transactionHash: a, status: '0x1' });
        expect(node.strays).toEqual([]);
    });

    it('HARNESS-SELFTEST receipt lag: a bad hash or count is a harness mistake, refused by name', () => {
        const node = bareNode();
        expect(() => node.hideReceipt('0x1234', 1)).toThrow(/not a transaction hash/);
        expect(() => node.hideReceipt(ethers.ZeroHash, 0)).toThrow(/at least 1/);
        expect(() => node.hideReceipt(ethers.ZeroHash, 1.5)).toThrow(/at least 1/);
    });
});
