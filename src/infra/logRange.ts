// src/utils/logRange.ts
// Phase 24 plan 24-07 (D-41, research correction C11): the one chunked eth_getLogs range helper.
//
// RPC providers limit how many blocks one eth_getLogs may span (the Alchemy free tier allows 10, the
// 23-10 fixture), so a range wider than that is read in consecutive chunks. Every block-range scan
// of the bot goes through this helper: the WebSocket owner's DEX backfill after a reconnect (24-07),
// the factory rescan (24-11) and the anti-rug and DEX HTTP pollers (24-19, AUD-ANTIRUG-018 and
// AUD-BUY-036). The chunk size is the chain's existing <PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS (ETH 10,
// other chains 500); no new setting.
//
// Contract:
//   - the inclusive range [fromBlock, toBlock] is read as inclusive chunks of at most `chunkSize`
//     blocks, in ascending order, one request at a time: [from, from + size - 1], ..., the last
//     chunk ending at toBlock;
//   - each chunk's request is bounded by RPC_TIMEOUT_MS (the providers' own transport bound, plus a
//     wall-clock bound here for a provider built without one);
//   - the results are concatenated in chunk order;
//   - a failed chunk throws an Error naming its range and the chunks already read, with the
//     provider's error as `cause`; nothing after it is requested, and no partial result is returned;
//   - fromBlock > toBlock is an empty range: no request, an empty result;
//   - blocks and the chunk size must be non-negative safe integers (chunk size at least 1), else it
//     throws before any request.
import type { Filter, Log, Provider } from 'ethers';
import { readEnvNumber } from '../config/envNumber.ts';
import { withTimeout } from './withTimeout.ts';

/** A log filter without its block range (the helper sets fromBlock and toBlock per chunk). */
export type RangeFilter = Omit<Filter, 'fromBlock' | 'toBlock'>;

/** The inclusive chunks [from, to] that cover [fromBlock, toBlock] with at most `chunkSize` blocks each. */
export function chunkRanges(fromBlock: number, toBlock: number, chunkSize: number): Array<[number, number]> {
    for (const [name, v] of [
        ['fromBlock', fromBlock],
        ['toBlock', toBlock],
    ] as const) {
        if (!Number.isSafeInteger(v) || v < 0) throw new Error(`getLogsChunked: ${name} must be a non-negative integer block number, got ${String(v)}`);
    }
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1)
        throw new Error(`getLogsChunked: chunkSize must be an integer of at least 1, got ${String(chunkSize)}`);
    const out: Array<[number, number]> = [];
    for (let start = fromBlock; start <= toBlock; start += chunkSize) {
        out.push([start, Math.min(start + chunkSize - 1, toBlock)]);
    }
    return out;
}

/**
 * Read the logs matching `filter` over the inclusive range [fromBlock, toBlock] in chunks of at most
 * `chunkSize` blocks (see the file header for the contract).
 */
export async function getLogsChunked(
    provider: Pick<Provider, 'getLogs'>,
    filter: RangeFilter,
    fromBlock: number,
    toBlock: number,
    chunkSize: number,
): Promise<Log[]> {
    const chunks = chunkRanges(fromBlock, toBlock, chunkSize);
    if (chunks.length === 0) return [];
    const timeoutMs = readEnvNumber('RPC_TIMEOUT_MS');
    const all: Log[] = [];
    for (let i = 0; i < chunks.length; i++) {
        const [from, to] = chunks[i];
        let logs: Log[];
        try {
            logs = await withTimeout(() => provider.getLogs({ ...filter, fromBlock: from, toBlock: to }), timeoutMs, `eth_getLogs ${from}-${to}`);
        } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            throw new Error(`getLogsChunked: eth_getLogs for blocks ${from}-${to} failed (chunk ${i + 1} of ${chunks.length}, ${i} read): ${reason}`, {
                cause: err,
            });
        }
        for (const log of logs) all.push(log);
    }
    return all;
}
