// test/realpath/triage/AUD-SCRIPTS-018.test.ts
// Phase 24 plan 24-22 Task 4 (card OD-14, D-59): AUD-SCRIPTS-018 (24-REVIEW.md IN-57, S3).
//
// The finding: scripts/fork-capture.ts captureV3RugTx classifies the pool a `v3RugTxs` candidate
// names (poolHint) only when the receipt burns that pool. When it does not (a typo in
// capture-candidates.json, or the wrong transaction), the hint is silently dropped and every pool
// the receipt burns is classified instead, so another pool's classification and fixture are
// captured under that candidate.
//
// How: the reviewer's case on the real captureV3RugTx with an in-memory read-only stub provider (no
// network): the receipt of transaction T carries one V3 Burn of pool A; the candidate names pool B.
// The stub answers the pool reads (liquidity, slot0, token0, token1, fee), symbol, eth_getCode,
// eth_getLogs and the transaction lookup, so the classification of pool A can run to its end.
//   Correct:  captureV3RugTx refuses: "v3-rug: <T> burns no liquidity of the named pool <B>".
//   Observed: it returns pool A's classification.
//
// Nothing here touches the network, data/ or a real node.

import { describe, it } from 'vitest';
import { ethers } from 'ethers';
import { captureV3RugTx, V3_POOL_EVENTS, WETH } from '../../../scripts/fork-capture';
import { knownBug } from '../harness/knownBug';

const POOL_A = ethers.getAddress('0x00000000000000000000000000000000000a0a0a');
const POOL_B = ethers.getAddress('0x00000000000000000000000000000000000b0b0b');
const TOKEN = ethers.getAddress('0x0000000000000000000000000000000000c0c0c0');
const RUGGER = ethers.getAddress('0x0000000000000000000000000000000000d0d0d0');
const TX = `0x${'7e'.repeat(32)}`;
const BLOCK = 100;

const READS = new ethers.Interface([
    'function liquidity() view returns (uint128)',
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function fee() view returns (uint24)',
    'function symbol() view returns (string)',
]);

/** Pool A's answers: in-range liquidity 1000 at tick 0, WETH/TOKEN, fee 3000. */
const ANSWERS: Record<string, unknown[]> = {
    liquidity: [1000n],
    slot0: [2n ** 96n, 0, 0, 1, 1, 0, true],
    token0: [WETH],
    token1: [TOKEN],
    fee: [3000],
    symbol: ['TKN'],
};

/** A read-only stub with the provider methods captureV3RugTx and its contract reads use. */
function stubProvider(): ethers.JsonRpcProvider {
    const ev = V3_POOL_EVENTS.getEvent('Burn')!;
    const burn = V3_POOL_EVENTS.encodeEventLog(ev, [RUGGER, -60, 60, 1000n, 10n, 20n]);
    const stub = {
        provider: null as unknown,
        async getTransactionReceipt(hash: string) {
            if (hash !== TX) return null;
            return { status: 1, blockNumber: BLOCK, logs: [{ address: POOL_A, topics: burn.topics, data: burn.data }] };
        },
        async call(tx: { to?: string; data?: string }) {
            const parsed = READS.parseTransaction({ data: String(tx.data) });
            if (!parsed || !(parsed.name in ANSWERS)) throw new Error(`stub: no answer for ${String(tx.data).slice(0, 10)} on ${tx.to}`);
            return READS.encodeFunctionResult(parsed.name, ANSWERS[parsed.name]);
        },
        async getCode() {
            return '0x6080';
        },
        async getLogs() {
            return [];
        },
        async getTransaction() {
            return { from: RUGGER };
        },
    };
    stub.provider = stub;
    return stub as unknown as ethers.JsonRpcProvider;
}

describe('AUD-SCRIPTS-018: captureV3RugTx and a named pool the receipt does not burn', () => {
    it('a candidate naming pool B for a transaction that burns only pool A is refused, not classified as pool A', async (ctx) => {
        let outcome: string;
        try {
            const r = await captureV3RugTx(stubProvider(), TX, POOL_B);
            outcome = `classified ${r.classification.pool}`;
        } catch (e) {
            outcome = `refused: ${e instanceof Error ? e.message : String(e)}`;
        }
        knownBug(ctx, 'AUD-SCRIPTS-018', {
            claim: 'unburned-pool-hint-ignored',
            correct: { outcome: `refused: v3-rug: ${TX} burns no liquidity of the named pool ${POOL_B}` },
            observed: { outcome: `classified ${POOL_A}` },
            actual: { outcome },
            expectedPlain: 'A capture candidate whose named pool the transaction does not burn is refused with a message naming that pool.',
            actualPlain: 'The named pool is silently ignored and the pool the transaction does burn is classified under that candidate.',
        });
    });
});
