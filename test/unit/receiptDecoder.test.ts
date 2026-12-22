// test/unit/receiptDecoder.test.ts
// Unit tests for receiptDecoder.ts -- V2 Withdrawal, V3 Transfer, retry, missing events,
// spoofed logs, malformed logs, multiple transfers. Plan 28-40: the missing-gasPrice case moved to
// test/realpath/triage/AUD-TX-077.test.ts (through real ethers a missing gas price reads as 0, not null: AUD-TX-077).
// Covers all behaviors listed in 14-01-PLAN.md Task 1.

import { afterEach, describe, it, expect, vi } from 'vitest';
import { toQuantity } from 'ethers';
import {
    createMockReceipt,
    createWithdrawalLog,
    createTransferLog,
    createMalformedWethLog,
    WETH_ADDRESS,
    WALLET_ADDRESS,
    FAKE_TX_HASH,
    FOREIGN_TOKEN_ADDRESS,
    type MockReceipt,
} from '../fixtures/receipt.fixtures.ts';
import { startLoopbackRpc, type LoopbackRpc } from '../helpers/loopbackRpc.ts';

vi.mock('../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
        }),
    },
}));

// Import after mocks
import { decodeReceipt } from '../../src/submission/receiptDecoder.ts';

// Plan 28-40 (D-10): the receipts come from a loopback JSON-RPC node through a real JsonRpcProvider (it was a hand-built
// provider cast to any): each eth_getTransactionReceipt answers the next scripted receipt (the last one repeats) as the
// JSON a node sends, so ethers formats it as it would a real one.
const BLOCK_HASH = '0x' + 'b1'.repeat(32);
const nodes: LoopbackRpc[] = [];

afterEach(async () => {
    for (const n of nodes.splice(0)) await n.close();
});

function receiptJson(r: MockReceipt): Record<string, unknown> {
    const blockNumber = toQuantity(r.blockNumber);
    return {
        transactionHash: FAKE_TX_HASH,
        transactionIndex: '0x0',
        blockHash: BLOCK_HASH,
        blockNumber,
        from: WALLET_ADDRESS,
        to: WETH_ADDRESS,
        contractAddress: null,
        cumulativeGasUsed: toQuantity(r.gasUsed),
        gasUsed: toQuantity(r.gasUsed),
        ...(r.gasPrice === null ? {} : { effectiveGasPrice: toQuantity(r.gasPrice) }),
        logsBloom: '0x' + '00'.repeat(256),
        type: '0x2',
        status: '0x1',
        logs: r.logs.map((l, i) => ({
            ...l,
            blockNumber,
            blockHash: BLOCK_HASH,
            transactionHash: FAKE_TX_HASH,
            transactionIndex: '0x0',
            logIndex: toQuantity(i),
            removed: false,
        })),
    };
}

async function makeProvider(receipts: Array<MockReceipt | null>) {
    let call = 0;
    const node = await startLoopbackRpc((c) => {
        if (c.method !== 'eth_getTransactionReceipt') return { error: { code: -32601, message: `unexpected method ${c.method}` } };
        const r = receipts[Math.min(call, receipts.length - 1)];
        call++;
        if (r === undefined) throw new Error('makeProvider: no receipt scripted');
        return { result: r === null ? null : receiptJson(r) };
    });
    nodes.push(node);
    return { provider: node.provider(1), receiptReads: (): number => node.calls.filter((c) => c.method === 'eth_getTransactionReceipt').length };
}

describe('decodeReceipt', () => {
    it('extracts amountOut from V2 WETH Withdrawal event', async () => {
        const receipt = createMockReceipt({
            logs: [createWithdrawalLog(WETH_ADDRESS, WALLET_ADDRESS, 5000000000000000000n)],
        });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBe('5000000000000000000');
    });

    it('extracts amountOut from V3 WETH Transfer-to-wallet fallback', async () => {
        const receipt = createMockReceipt({
            logs: [createTransferLog(WETH_ADDRESS, FOREIGN_TOKEN_ADDRESS, WALLET_ADDRESS, 3000000000000000000n)],
        });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBe('3000000000000000000');
    });

    it('computes gas cost as gasUsed * gasPrice string', async () => {
        const receipt = createMockReceipt({
            gasUsed: 100000n,
            gasPrice: 30000000000n, // 30 gwei
            logs: [createWithdrawalLog(WETH_ADDRESS, WALLET_ADDRESS, 1n)],
        });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.gasCost).toBe((100000n * 30000000000n).toString());
    });

    it('extracts block number from receipt', async () => {
        const receipt = createMockReceipt({
            blockNumber: 999888777,
            logs: [createWithdrawalLog(WETH_ADDRESS, WALLET_ADDRESS, 1n)],
        });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.blockNumber).toBe(999888777);
    });

    it('retries receipt fetch once after 2s when first attempt returns null (D-05)', async () => {
        const receipt = createMockReceipt({
            logs: [createWithdrawalLog(WETH_ADDRESS, WALLET_ADDRESS, 7n)],
        });
        const { provider, receiptReads } = await makeProvider([null, receipt]);
        // The decoder waits its real 2 s before the retry (the receipts come over a real socket, so the clock is real).
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(receiptReads()).toBe(2);
        expect(result.amountOut).toBe('7');
    });

    it('returns all nulls and warns when receipt still null after retry (D-05)', async () => {
        const { provider } = await makeProvider([null, null]);
        // The decoder waits its real 2 s before the retry (the receipts come over a real socket, so the clock is real).
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBeNull();
        expect(result.gasCost).toBeNull();
        expect(result.blockNumber).toBeNull();
    });

    it('returns null amountOut but non-null gasCost/block when no WETH event present (D-02)', async () => {
        const receipt = createMockReceipt({ logs: [] });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBeNull();
        expect(result.gasCost).not.toBeNull();
        expect(result.blockNumber).toBe(12345678);
    });

    it('ignores spoofed Transfer events from non-WETH contracts (T-14-01)', async () => {
        // Malicious token emits Transfer at its own address -- must NOT be trusted.
        const spoofed = createTransferLog(FOREIGN_TOKEN_ADDRESS, FOREIGN_TOKEN_ADDRESS, WALLET_ADDRESS, 999999999999999999n);
        const receipt = createMockReceipt({ logs: [spoofed] });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBeNull();
    });

    it('picks the first WETH Transfer-to-wallet match when multiple exist (documented first-match behavior)', async () => {
        // Two Transfer(to=wallet) events from the WETH contract in the same receipt.
        // First-match wins -- single-hop sells should produce exactly one, but this
        // test locks in the behavior.
        const first = createTransferLog(WETH_ADDRESS, FOREIGN_TOKEN_ADDRESS, WALLET_ADDRESS, 1000000000000000000n);
        const second = createTransferLog(WETH_ADDRESS, FOREIGN_TOKEN_ADDRESS, WALLET_ADDRESS, 9000000000000000000n);
        const receipt = createMockReceipt({ logs: [first, second] });
        const { provider } = await makeProvider([receipt]);
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        // First match wins
        expect(result.amountOut).toBe('1000000000000000000');
    });

    it('does not throw on malformed WETH log payloads and falls through to null', async () => {
        const malformed = createMalformedWethLog(WETH_ADDRESS);
        const receipt = createMockReceipt({ logs: [malformed] });
        const { provider } = await makeProvider([receipt]);
        // Must not throw
        const result = await decodeReceipt(FAKE_TX_HASH, provider, WETH_ADDRESS, WALLET_ADDRESS);
        expect(result.amountOut).toBeNull();
        // gasCost should still be computed since receipt is valid
        expect(result.gasCost).not.toBeNull();
    });
});
