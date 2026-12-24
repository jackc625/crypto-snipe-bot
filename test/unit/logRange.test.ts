// test/unit/logRange.test.ts
// Phase 24 plan 24-07 Task 2 (D-41, C11): the shared chunked eth_getLogs helper,
// src/utils/logRange.ts getLogsChunked. A recording provider stands in for the RPC (the helper
// only calls provider.getLogs), so each case asserts the exact requests and their order.

import { describe, expect, it, vi } from 'vitest';
import { JsonRpcProvider, Log, Network, ZeroHash, type Filter } from 'ethers';
import { chunkRanges, getLogsChunked } from '../../src/infra/logRange.ts';

const FILTER = { address: ['0x00000000000000000000000000000000000000aa'], topics: [['0x' + '11'.repeat(32)]] };

// The provider each Log belongs to: a real ethers provider that is sent nothing (plan 28-40, D-10: real Log objects, no cast).
const OFFLINE = new JsonRpcProvider('http://127.0.0.1:1', 1, { staticNetwork: Network.from(1) });

/** A real ethers Log of block `b`. */
function logAt(b: number): Log {
    return new Log(
        {
            transactionHash: ZeroHash,
            blockHash: ZeroHash,
            blockNumber: b,
            removed: false,
            address: '0x00000000000000000000000000000000000000aa',
            data: '0x',
            topics: [],
            index: 0,
            transactionIndex: 0,
        },
        OFFLINE,
    );
}

/** A provider whose getLogs records each request and answers one fake log per block of the range. */
function recordingProvider(opts: { failAt?: number } = {}) {
    const calls: Array<{ fromBlock: number; toBlock: number; address: unknown; topics: unknown }> = [];
    return {
        calls,
        async getLogs(f: Filter): Promise<Log[]> {
            const from = Number(f.fromBlock);
            const to = Number(f.toBlock);
            calls.push({ fromBlock: from, toBlock: to, address: f.address, topics: f.topics });
            if (opts.failAt !== undefined && opts.failAt >= from && opts.failAt <= to) throw new Error('query returned more than 10000 results');
            const logs: Log[] = [];
            for (let b = from; b <= to; b++) logs.push(logAt(b));
            return logs;
        },
    };
}

function ranges(calls: Array<{ fromBlock: number; toBlock: number }>): Array<[number, number]> {
    return calls.map((c) => [c.fromBlock, c.toBlock]);
}

describe('getLogsChunked: inclusive chunks of at most chunkSize blocks, in order, concatenated', () => {
    it('chunk size 1: one request per block', async () => {
        const p = recordingProvider();
        const logs = await getLogsChunked(p, FILTER, 100, 103, 1);
        expect(ranges(p.calls)).toEqual([
            [100, 100],
            [101, 101],
            [102, 102],
            [103, 103],
        ]);
        expect(logs.map((l) => l.blockNumber)).toEqual([100, 101, 102, 103]);
    });

    it('chunk size 10 (the ETH cap): exact boundaries, the last chunk shrinks to toBlock', async () => {
        const p = recordingProvider();
        const logs = await getLogsChunked(p, FILTER, 100, 150, 10);
        expect(ranges(p.calls)).toEqual([
            [100, 109],
            [110, 119],
            [120, 129],
            [130, 139],
            [140, 149],
            [150, 150],
        ]);
        expect(logs).toHaveLength(51);
        expect(logs.map((l) => l.blockNumber)).toEqual(Array.from({ length: 51 }, (_, i) => 100 + i));
    });

    it('chunk size 10: a range that ends exactly on a chunk boundary has no extra chunk', async () => {
        const p = recordingProvider();
        await getLogsChunked(p, FILTER, 0, 19, 10);
        expect(ranges(p.calls)).toEqual([
            [0, 9],
            [10, 19],
        ]);
    });

    it("chunk size 500 (the other chains' cap): exact boundaries", async () => {
        const p = recordingProvider();
        const logs = await getLogsChunked(p, FILTER, 1_000, 2_200, 500);
        expect(ranges(p.calls)).toEqual([
            [1_000, 1_499],
            [1_500, 1_999],
            [2_000, 2_200],
        ]);
        expect(logs).toHaveLength(1_201);
    });

    it('a single-block range is one request for that block', async () => {
        const p = recordingProvider();
        const logs = await getLogsChunked(p, FILTER, 42, 42, 10);
        expect(ranges(p.calls)).toEqual([[42, 42]]);
        expect(logs.map((l) => l.blockNumber)).toEqual([42]);
    });

    it('from > to returns nothing and sends no request', async () => {
        const p = recordingProvider();
        expect(await getLogsChunked(p, FILTER, 101, 100, 10)).toEqual([]);
        expect(p.calls).toEqual([]);
    });

    it("every chunk carries the caller's address and topics unchanged", async () => {
        const p = recordingProvider();
        await getLogsChunked(p, FILTER, 1, 25, 10);
        expect(p.calls.every((c) => c.address === FILTER.address && c.topics === FILTER.topics)).toBe(true);
    });

    it('a failed chunk throws naming its range, stops there and returns no partial result', async () => {
        const p = recordingProvider({ failAt: 125 });
        const err = await getLogsChunked(p, FILTER, 100, 150, 10).then(
            () => null,
            (e: unknown) => e as Error & { cause?: unknown },
        );
        expect(err?.message).toBe('getLogsChunked: eth_getLogs for blocks 120-129 failed (chunk 3 of 6, 2 read): query returned more than 10000 results');
        expect((err?.cause as Error | undefined)?.message).toBe('query returned more than 10000 results');
        expect(ranges(p.calls)).toEqual([
            [100, 109],
            [110, 119],
            [120, 129],
        ]);
    });

    it('a request that never answers is bounded by RPC_TIMEOUT_MS and names its range', async () => {
        const previous = process.env.RPC_TIMEOUT_MS;
        process.env.RPC_TIMEOUT_MS = '1000';
        vi.useFakeTimers();
        try {
            const never = { getLogs: (): Promise<Log[]> => new Promise<Log[]>(() => undefined) };
            const outcome = getLogsChunked(never, FILTER, 7, 9, 10).then(
                () => 'resolved',
                (e: unknown) => (e as Error).message,
            );
            await vi.advanceTimersByTimeAsync(999);
            let settled = false;
            void outcome.then(() => {
                settled = true;
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(settled, 'still waiting just before RPC_TIMEOUT_MS').toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expect(await outcome).toBe('getLogsChunked: eth_getLogs for blocks 7-9 failed (chunk 1 of 1, 0 read): RPC timeout after 1000ms: eth_getLogs 7-9');
        } finally {
            vi.useRealTimers();
            if (previous === undefined) delete process.env.RPC_TIMEOUT_MS;
            else process.env.RPC_TIMEOUT_MS = previous;
        }
    });

    it('refuses a chunk size below 1 or a non-integer block before any request', async () => {
        const p = recordingProvider();
        await expect(getLogsChunked(p, FILTER, 1, 5, 0)).rejects.toThrow('getLogsChunked: chunkSize must be an integer of at least 1, got 0');
        await expect(getLogsChunked(p, FILTER, 1.5, 5, 10)).rejects.toThrow('getLogsChunked: fromBlock must be a non-negative integer block number, got 1.5');
        await expect(getLogsChunked(p, FILTER, 1, -1, 10)).rejects.toThrow('getLogsChunked: toBlock must be a non-negative integer block number, got -1');
        expect(p.calls).toEqual([]);
    });

    it('chunkRanges is the same chunking without a provider', () => {
        expect(chunkRanges(100, 150, 10)).toEqual([
            [100, 109],
            [110, 119],
            [120, 129],
            [130, 139],
            [140, 149],
            [150, 150],
        ]);
        expect(chunkRanges(5, 4, 10)).toEqual([]);
    });
});
