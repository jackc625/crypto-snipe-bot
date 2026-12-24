// test/unit/forkCaptureRelay.test.ts
// Phase 24 plan 24-16 Task 7 — the offline unit of forkCaptureRelay (test/fork/phase24/forkCaptureRelay.ts),
// the relay hop of the post-fix production sell replay. The replay itself needs the operator's archive
// RPC (ETH_FORK_RPC_URL); this file proves, with no fork, that the relay answers in exactly the shapes
// the bot's Flashbots strategy parses: it drives the REAL @flashbots/ethers-provider-bundle library
// (the one src/utils/mevStrategies/flashbots.ts uses: simulate, sendRawBundle, getBundleStatsV2, each
// sending the X-Flashbots-Signature header) and the strategy's own raw eth_sendBundle fanout body at
// the relay, over loopback, with a stub node in place of the Hardhat node:
//   - a simulation that executes gives a success result with no firstRevert (the strategy goes on to send);
//   - a simulation that reverts gives firstRevert with `error` and the node's revert text (the strategy
//     then throws "tx would revert" and sends nothing, as against a real relay);
//   - eth_sendBundle forwards the signed bytes to the node unchanged, exactly once however many times
//     the same bytes are sent (the library send plus the strategy's multi-block fanout), and answers
//     a bundleHash; the library computes bundleTransactions[0].hash = keccak256(bytes);
//   - a node error on the forward is recorded and the relay still answers a bundleHash (the strategy
//     decides from the receipt);
//   - getBundleStatsV2 answers an error object (the strategy skips its telemetry);
//   - every request is logged with its method, its transaction hashes and the signature header.

import { must } from '../helpers/must.ts';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ethers } from 'ethers';
import { FlashbotsBundleProvider } from '@flashbots/ethers-provider-bundle';
import { ForkCaptureRelay, type CaptureNode } from '../fork/phase24/forkCaptureRelay.ts';
import { asUnknown } from '../../src/infra/guardReads.ts';

const CHAIN_ID = 31337n;

/** The node calls the relay makes, answered in memory (no network). */
class StubNode implements CaptureNode {
    readonly calls: { method: string; params: unknown[] }[] = [];
    /** When set, eth_call fails the way ethers reports a node revert (the node's JSON-RPC error kept in `error`). */
    callRevert: string | null = null;
    /** When set, eth_sendRawTransaction fails with this node message. */
    sendError: string | null = null;
    head = 100;
    /** Each sender's next nonce: a forward the node accepts uses its nonce (the relay's once-per-node-state rule reads it). */
    readonly nonces = new Map<string, number>();

    async send(method: string, params: unknown[]): Promise<unknown> {
        this.calls.push({ method, params });
        if (method === 'eth_call') {
            if (this.callRevert !== null) throw Object.assign(new Error('could not coalesce error'), { error: { code: -32603, message: this.callRevert } });
            return '0x';
        }
        if (method === 'eth_getTransactionCount') return ethers.toQuantity(this.nonces.get(String(params[0]).toLowerCase()) ?? 0);
        if (method === 'eth_sendRawTransaction') {
            if (this.sendError !== null) throw Object.assign(new Error('could not coalesce error'), { error: { code: -32603, message: this.sendError } });
            const tx = ethers.Transaction.from(params[0] as string);
            const from = String(tx.from).toLowerCase();
            this.nonces.set(from, Math.max(this.nonces.get(from) ?? 0, tx.nonce + 1));
            this.head += 1;
            return ethers.keccak256(params[0] as string);
        }
        throw new Error(`StubNode: unexpected ${method}`);
    }

    async getBlockNumber(): Promise<number> {
        return this.head;
    }
}

/** A signed EIP-1559 transaction, as the strategy signs a sell (fresh key: nothing real). */
async function signedTx(signer: ethers.Wallet, nonce: number, data = '0x095ea7b3' + '00'.repeat(64)): Promise<string> {
    return signer.signTransaction({
        type: 2,
        chainId: CHAIN_ID,
        nonce,
        to: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
        data,
        value: 0n,
        gasLimit: 500_000n,
        maxFeePerGas: 30_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
    });
}

let node: StubNode;
let relay: ForkCaptureRelay;
let fb: FlashbotsBundleProvider;
let signer: ethers.Wallet;
let genericProvider: ethers.JsonRpcProvider;

beforeEach(async () => {
    node = new StubNode();
    relay = new ForkCaptureRelay(node);
    await relay.start();
    signer = new ethers.Wallet(ethers.Wallet.createRandom().privateKey);
    // Never contacted: the network is given (no detection), simulate gets a numeric block, and
    // sendRawBundle reads nothing from it.
    genericProvider = new ethers.JsonRpcProvider('http://127.0.0.1:9', Number(CHAIN_ID), { staticNetwork: true });
    fb = await FlashbotsBundleProvider.create(genericProvider, ethers.Wallet.createRandom(), relay.url, {
        chainId: Number(CHAIN_ID),
        name: 'fork',
    });
});

afterEach(async () => {
    await relay.stop();
    genericProvider.destroy();
});

describe('forkCaptureRelay (the relay hop of the post-fix production sell replay)', () => {
    it('a simulation that executes: the library reads a success with no firstRevert, and nothing is forwarded', async () => {
        const raw = await signedTx(signer, 0);
        const sim = await fb.simulate([raw], 101);
        expect('error' in sim).toBe(false);
        if ('error' in sim) return;
        expect(sim.firstRevert).toBeUndefined();
        expect(sim.results.map((r) => r.txHash)).toEqual([ethers.keccak256(raw)]);
        expect(node.calls.map((c) => c.method)).toEqual(['eth_call']);
        const call = must(node.calls[0], 'the eth_call').params[0] as { from: string; to: string; data: string };
        expect(call.from).toBe(signer.address);
        expect(call.data).toBe(ethers.Transaction.from(raw).data);
        expect(relay.txs.get(ethers.keccak256(raw))?.simulations).toEqual([{ reverted: false, reason: null }]);
        expect(relay.txs.get(ethers.keccak256(raw))?.forwarded).toBeNull();
    });

    it("a simulation that reverts: firstRevert carries `error` and the node's revert text (the strategy sends nothing)", async () => {
        node.callRevert = "Error: VM Exception while processing transaction: reverted with reason string 'TransferHelper: TRANSFER_FROM_FAILED'";
        const raw = await signedTx(signer, 0);
        const sim = await fb.simulate([raw], 101);
        if ('error' in sim) throw new Error('the relay answered a top-level error for a reverting simulation');
        expect(sim.firstRevert).toBeDefined();
        expect(sim.firstRevert !== undefined && 'error' in sim.firstRevert).toBe(true);
        expect(JSON.stringify(sim.firstRevert)).toContain('TRANSFER_FROM_FAILED');
        expect(must(relay.txs.get(ethers.keccak256(raw))?.simulations[0], 'the simulation').reverted).toBe(true);
        expect(node.calls.some((c) => c.method === 'eth_sendRawTransaction')).toBe(false);
    });

    it('eth_sendBundle forwards the signed bytes unchanged, once, across the library send and the raw multi-block fanout', async () => {
        const raw = await signedTx(signer, 7);
        const res = await fb.sendRawBundle([raw], 101);
        if ('error' in res) throw new Error(`the relay answered an error to eth_sendBundle: ${res.error.message}`);
        const bundled = must(res.bundleTransactions[0], 'the bundle transaction');
        expect(bundled.hash).toBe(ethers.keccak256(raw));
        expect(bundled.nonce).toBe(7);
        expect(res.bundleHash).toMatch(/^0x[0-9a-f]{64}$/);
        // The strategy's raw fanout (flashbots.ts rawSendBundle): the same bytes to blocks 101..103.
        for (const tb of [101, 102, 103]) {
            const body = JSON.stringify({
                method: 'eth_sendBundle',
                params: [{ txs: [raw], blockNumber: `0x${tb.toString(16)}`, builders: ['flashbots'] }],
                id: 1,
                jsonrpc: '2.0',
            });
            const req = new ethers.FetchRequest(relay.url);
            req.setHeader('Content-Type', 'application/json');
            req.setHeader('X-Flashbots-Signature', `${signer.address}:${await signer.signMessage(ethers.id(body))}`);
            req.body = body;
            const resp = await req.send();
            resp.assertOk();
            const json = resp.bodyJson as { result?: { bundleHash?: string }; error?: unknown };
            expect(json.error).toBeUndefined();
            expect(json.result?.bundleHash).toBe(res.bundleHash);
        }
        const forwards = node.calls.filter((c) => c.method === 'eth_sendRawTransaction');
        expect(forwards).toHaveLength(1);
        expect(must(forwards[0], 'the forward').params).toEqual([raw]);
        expect(relay.txs.get(ethers.keccak256(raw))?.forwarded?.error).toBeNull();
        expect(relay.eventsSince(0).map((e) => e.method)).toEqual(['eth_sendBundle', 'eth_sendBundle', 'eth_sendBundle', 'eth_sendBundle']);
        expect(relay.eventsSince(0).every((e) => e.signedRequest && e.txHashes[0] === ethers.keccak256(raw))).toBe(true);
    });

    it('a node error on the forward is recorded, and the relay still answers a bundleHash (chain truth decides)', async () => {
        node.sendError = "Error: VM Exception while processing transaction: reverted with reason string 'UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT'";
        const raw = await signedTx(signer, 3);
        const res = await fb.sendRawBundle([raw], 101);
        expect('error' in res).toBe(false);
        expect(relay.txs.get(ethers.keccak256(raw))?.forwarded?.error).toContain('INSUFFICIENT_OUTPUT_AMOUNT');
    });

    it('withholdNext(n): the next n distinct transactions get a bundleHash and are never forwarded (repeats included); the next one is', async () => {
        expect(() => {
            relay.withholdNext(-1);
        }).toThrow(/not a whole number/);
        expect(() => {
            relay.withholdNext(1.5);
        }).toThrow(/not a whole number/);
        relay.withholdNext(1);
        const first = await signedTx(signer, 5);
        const res1 = await fb.sendRawBundle([first], 101);
        if ('error' in res1) throw new Error(`the relay answered an error to a withheld eth_sendBundle: ${res1.error.message}`);
        expect(must(res1.bundleTransactions[0], 'the bundle transaction').hash).toBe(ethers.keccak256(first));
        expect(relay.withholdRemaining()).toBe(0);
        // The same bytes again (the strategy's fanout): still withheld, never forwarded.
        await fb.sendRawBundle([first], 102);
        // A later attempt at the same nonce (other bytes) is forwarded.
        const second = await signedTx(signer, 5, '0x095ea7b3' + '11'.repeat(64));
        await fb.sendRawBundle([second], 103);
        const forwards = node.calls.filter((c) => c.method === 'eth_sendRawTransaction');
        expect(forwards.map((c) => c.params)).toEqual([[second]]);
        expect(relay.txs.get(ethers.keccak256(first))).toMatchObject({ withheld: true, forwarded: null });
        expect(relay.txs.get(ethers.keccak256(second))).toMatchObject({ withheld: false, forwarded: { error: null } });
    });

    it('getBundleStatsV2 answers an error object (the strategy skips its telemetry); marks read later events only', async () => {
        const raw = await signedTx(signer, 0);
        await fb.simulate([raw], 101);
        const mark = relay.mark();
        const stats = await fb.getBundleStatsV2(ethers.ZeroHash, 101);
        expect(asUnknown(stats) !== null && typeof stats === 'object' && 'error' in stats).toBe(true);
        expect(relay.eventsSince(mark).map((e) => e.method)).toEqual(['flashbots_getBundleStatsV2']);
        expect(relay.txsSince(mark)).toEqual([]);
        expect(relay.txsSince(0).map((t) => t.hash)).toEqual([ethers.keccak256(raw)]);
    });
});
