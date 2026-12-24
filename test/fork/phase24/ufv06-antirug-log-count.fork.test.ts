// test/fork/phase24/ufv06-antirug-log-count.fork.test.ts
// Phase 24 plan 24-04 Task 5 — UFV-06 (finding AUD-ANTIRUG-003 sub-claim 2, ruling D-40, premise check D-49).
//
// The question (.planning/audit/inputs/unrun-fork-verifications.json, UFV-06): how many logs that the
// anti-rug filter matches does one real removeLiquidityETH through the Uniswap V2 router emit on
// mainnet, and in what order? The bot subscribes per chain to the union of four topics (V2 Pair Burn,
// V2 Pair Transfer, V3 Pool Burn, V3 Pool Collect; src/anti-rug/events.ts) on the registered pair, so a
// "matched" log is one emitted by the pair with one of those topics. D-40 counts the breaker once per
// position per rug event; its premise is that one removal produces several matched logs.
//
// At the HORSE rug (eth-v2-horse.json), the real removal transaction is read through the local node
// (pinned at the removal block, so the original mainnet receipt is recorded too), then replayed at
// forkBlockNumber from its impersonated sender with the same calldata and its own timestamp, and the
// mined receipt's matched logs are listed with their order. If the exact calldata reverts at that
// state (the pin is the end of the block before, without the transactions ahead of the removal in its
// own block), the same removal is re-sent once with its minimum amounts set to 0 (replayTx
// zeroMinsFallback, added by the 24-04 repair route); if that reverts too, the fork goes back to the
// pinned state, the transactions mined ahead of the removal in its own block are replayed first from
// their own senders, then the removal (replayTx blockPrefixFallback, added by the 24-04 repair route
// after the operator's second run, where the exact and the zero-minimum replays both reverted).
// replayMode records which one ran, replayFailedAttempts the reasons of the modes before it, and the
// mainnet receipt's own matched logs are recorded beside it (originalMatched*). Asserts only that the
// scenario ran and recorded its answer.
// Fees (24-04 repair route, third round): in the operator's second run, once the node's own reasons
// were recorded, every mode had been refused before it ran ("Transaction maxFeePerGas (308456482) is
// too low for the next block, which has a baseFeePerGas of 9070071007"): the replay left its fee for
// the node to fill in, and right after the pin the node's filled-in fee was below the pinned base fee.
// The replay now sends the removal's own mined fee fields when they cover the next base fee, else
// raises them to it; replayFeeSource records which.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from '../../../src/anti-rug/events.ts';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import { localForkProvider, forkWallet, prepareFork, fixtureFile, readRemoteTx, replayTx } from './forkKit.ts';
import { must } from '../../helpers/must.ts';

const UNION = [PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC];
const NAMES: Record<string, string> = {
    [PAIR_BURN_TOPIC]: 'V2 Burn',
    [PAIR_TRANSFER_TOPIC]: 'V2 Transfer',
    [POOL_BURN_TOPIC]: 'V3 Burn',
    [POOL_COLLECT_TOPIC]: 'V3 Collect',
};

let provider: ethers.JsonRpcProvider;

beforeAll(() => {
    provider = localForkProvider();
});

afterAll(() => {
    provider.destroy();
});

function matched(
    logs: readonly { address: string; topics: readonly string[]; index: number }[],
    pair: string,
): { index: number; event: string; from: string | null; to: string | null }[] {
    return logs
        .filter((l) => l.address.toLowerCase() === pair.toLowerCase() && l.topics[0] !== undefined && UNION.includes(l.topics[0]))
        .sort((a, b) => a.index - b.index)
        .map((l) => {
            const topic0 = must(l.topics[0], 'topic 0 of a matched log');
            return {
                index: l.index,
                event: must(NAMES[topic0], `the event name of topic ${topic0}`),
                from: topic0 === PAIR_TRANSFER_TOPIC ? ethers.getAddress('0x' + must(l.topics[1], 'the from topic of an LP Transfer').slice(26)) : null,
                to:
                    topic0 === PAIR_TRANSFER_TOPIC || topic0 === PAIR_BURN_TOPIC
                        ? ethers.getAddress('0x' + must(l.topics[2], 'the to topic of an LP Transfer or Burn').slice(26))
                        : null,
            };
        });
}

describe('UFV-06: matched anti-rug logs of one real V2 liquidity removal (AUD-ANTIRUG-003, D-40)', () => {
    it('HORSE removal: count and order of the logs the anti-rug filter matches', { timeout: 600_000 }, async (ctx) => {
        const f = validateForkFixture<{ pairAddress: string; lpRemovalTxHash: string; lpRemovalBlock: number; forkBlockNumber: number }>(
            fixtureFile('rugs/eth-v2-horse.json'),
            ['pairAddress', 'lpRemovalTxHash', 'lpRemovalBlock', 'forkBlockNumber'],
        );
        await pinFork(provider, f.lpRemovalBlock, 'UFV-06 (read the removal)');
        const removal = await readRemoteTx(provider, f.lpRemovalTxHash, 'UFV-06');
        const original = matched(removal.logs, f.pairAddress);

        const forkBlock = await pinFork(provider, f.forkBlockNumber, 'UFV-06');
        await prepareFork(provider, forkWallet(provider));
        const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
        const replayed = matched(
            replay.receipt.logs.map((l) => ({ address: l.address, topics: [...l.topics], index: l.index })),
            f.pairAddress,
        );
        const selector = removal.data.slice(0, 10);

        recordForkResult(ctx, {
            id: 'UFV-06',
            forkBlock,
            result: {
                removalSelector: selector,
                removalTo: removal.to,
                replayMode: replay.mode,
                replayFailedAttempts: replay.failedAttempts,
                replayBlockPrefix: replay.blockPrefix,
                replayFeeSource: replay.feeSource,
                removalIndexInBlock: removal.index,
                matchedCount: replayed.length,
                matchedOrder: replayed.map((m) => m.event),
                matched: replayed,
                originalMatchedCount: original.length,
                originalMatchedOrder: original.map((m) => m.event),
                totalLogsInReceipt: replay.receipt.logs.length,
            },
            detail: 'HORSE removal replayed at forkBlockNumber from its sender with the same calldata; matched = pair logs with an anti-rug filter topic',
        });
        expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-06')).toBe(true);
    });
});
