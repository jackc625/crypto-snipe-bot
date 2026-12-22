// test/realpath/triage/AUD-SCRIPTS-018.test.ts
// Phase 24 plan 24-22 Task 4 (card OD-14, D-59): AUD-SCRIPTS-018 (24-REVIEW.md IN-57, S3).
//
// The finding: scripts/fork-capture.ts captureV3RugTx classifies the pool a `v3RugTxs` candidate
// names (poolHint) only when the receipt burns that pool. When it does not (a typo in
// capture-candidates.json, or the wrong transaction), the hint is silently dropped and every pool
// the receipt burns is classified instead, so another pool's classification and fixture are
// captured under that candidate.
//
// How: the reviewer's case on the real captureV3RugTx with the scenario's real JSON-RPC provider and the
// harness fake node (no network; plan 28-38, D-10, replaced an in-memory stub cast to JsonRpcProvider):
// transaction T, a call to pool A mined on the node, carries one V3 Burn of pool A in its receipt; the
// candidate names pool B. The node answers the pool reads (liquidity, slot0, token0, token1, fee), symbol
// and eth_getCode, and eth_getLogs and the transaction lookup from its own chain, so the classification
// of pool A can run to its end.
//   Correct:  captureV3RugTx refuses: "v3-rug: <T> burns no liquidity of the named pool <B>".
//   Observed before the 24-22 fix: it returns pool A's classification.
// Since the fix a poolHint the receipt does not burn is refused before any pool is read; the claim
// below is a fixedBug.
//
// Nothing here touches the network, data/ or a real node.

import { describe, it } from 'vitest';
import { ethers } from 'ethers';
import { captureV3RugTx, V3_POOL_EVENTS, WETH } from '../../../scripts/fork-capture.ts';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const POOL_A = ethers.getAddress('0x00000000000000000000000000000000000a0a0a');
const POOL_B = ethers.getAddress('0x00000000000000000000000000000000000b0b0b');
const TOKEN = ethers.getAddress('0x0000000000000000000000000000000000c0c0c0');
const GWEI = 1_000_000_000n;

const READS = new ethers.Interface([
    'function liquidity() view returns (uint128)',
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function fee() view returns (uint24)',
    'function symbol() view returns (string)',
]);

/** Pool A's answers: in-range liquidity 1000 at tick 0, WETH/TOKEN, fee 3000; the token's symbol. */
const ANSWERS: Array<{ to: string; name: string; values: unknown[] }> = [
    { to: POOL_A, name: 'liquidity', values: [1000n] },
    { to: POOL_A, name: 'slot0', values: [2n ** 96n, 0, 0, 1, 1, 0, true] },
    { to: POOL_A, name: 'token0', values: [WETH] },
    { to: POOL_A, name: 'token1', values: [TOKEN] },
    { to: POOL_A, name: 'fee', values: [3000] },
    { to: TOKEN, name: 'symbol', values: ['TKN'] },
];

/**
 * Transaction T on the fake node: a rugger's call to pool A, mined, whose receipt carries one V3 Burn of pool A
 * owned by the rugger. Pool A's reads and code are answered so its classification can run. Returns T's hash.
 */
async function burnOfPoolA(sc: Scenario): Promise<string> {
    const { node } = sc;
    const rugger = ethers.Wallet.createRandom();
    node.setBalance(rugger.address, ethers.parseEther('1'));
    const ev = must(V3_POOL_EVENTS.getEvent('Burn'), 'the V3 pool Burn event');
    const burn = V3_POOL_EVENTS.encodeEventLog(ev, [rugger.address, -60, 60, 1000n, 10n, 20n]);
    node.setReceiptLogs({ to: POOL_A }, () => [{ address: POOL_A, topics: burn.topics, data: burn.data }]);
    for (const a of ANSWERS) {
        const fn = must(READS.getFunction(a.name), `the ${a.name} read`);
        node.setRead(
            a.to,
            fn.format('sighash'),
            encodeResult(
                fn.outputs.map((o) => o.format()),
                a.values,
            ),
        );
    }
    node.setCode(POOL_A, '0x6080');
    node.setCode(TOKEN, '0x6080');
    const raw = await rugger.signTransaction({
        type: 2,
        chainId: 1n,
        nonce: 0,
        to: POOL_A,
        data: '0x',
        value: 0n,
        gasLimit: 100_000n,
        maxFeePerGas: 40n * GWEI,
        maxPriorityFeePerGas: 3n * GWEI,
    });
    const tx = node.addForeignTransaction(raw);
    node.mine({ include: [tx] });
    return tx;
}

describe('AUD-SCRIPTS-018: captureV3RugTx and a named pool the receipt does not burn', () => {
    it('a candidate naming pool B for a transaction that burns only pool A is refused, not classified as pool A', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const TX = await burnOfPoolA(sc);
        let outcome: string;
        try {
            const r = await stepUntil(captureV3RugTx(sc.ctx.httpProvider, TX, POOL_B));
            outcome = `classified ${r.classification.pool}`;
        } catch (e) {
            outcome = `refused: ${e instanceof Error ? e.message : String(e)}`;
        }
        // closes-finding: AUD-SCRIPTS-018
        fixedBug(ctx, 'AUD-SCRIPTS-018', {
            claim: 'unburned-pool-hint-ignored',
            correct: { outcome: `refused: v3-rug: ${TX} burns no liquidity of the named pool ${POOL_B}` },
            actual: { outcome },
        });
    });
});
