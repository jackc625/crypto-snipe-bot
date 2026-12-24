// test/realpath/modules/submission/flashbotsBundleHash.test.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08): the EXIT-LIVE-04 capture log of the Flashbots strategy
// (src/submission/mev/flashbots.steps.ts, op flashbots.bundle.included): when a bundle's transaction is in a block, the
// strategy logs the bundle hash and the mined transaction hash from the same send, so a live capture can map one to
// the other; the log carries only public, on-chain values (T-21-01-03). Rewritten from
// test/unit/mevStrategies/flashbotsBundleHash.test.ts, which faked the Flashbots library and ethers' FetchRequest and
// cast hand-built provider and wallet objects to ethers types.
//
// Here the real Flashbots library signs and sends the bundle to the FakeNode's relay, which records it; the bundle
// hash the bot logs is checked against the one computed from the signed transactions the relay recorded (keccak256
// of their hashes, as the relay computes it). The old file's three cases (the hash pair, no leak, the block) are one
// case below (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Transaction, concat, keccak256, parseEther } from 'ethers';
import { must } from '../../../helpers/must.ts';
import { createScenario } from '../../harness/world.ts';
import { bundles, drive, firstParam, graphModules, ops, relayCalls, underLock } from './sendRun.ts';

const DEAD = '0x000000000000000000000000000000000000dEaD';

describe('the Flashbots bundle-included log (EXIT-LIVE-04, T-21-01-03)', () => {
    it(
        'a bundle mined in its target block logs flashbots.bundle.included with the bundle hash of the signed transactions the relay received, the mined hash and its block, and no signed transaction or auth key',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            const { tx } = await graphModules();
            const strategy = tx.createMevStrategy(sc.ctx.chain);
            const send = await underLock(sc, () =>
                strategy.sendTransaction({ to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n }, sc.ctx.wallet, sc.ctx.httpProvider, 3),
            );
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the strategy's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            const minedHash = must(h, 'the signed bundle transaction');
            const block = sc.node.mine({ include: [minedHash] });
            await drive(sc, () => send.done(), 'the send ending');

            // The send returns the mined transaction's hash, after one signed transaction (no second send).
            expect(send.value()).toBe(minedHash);
            expect(bundles(sc)).toEqual([minedHash]);

            // The library's eth_sendBundle (the first one; the fan-out sends the same bytes) carries the signed transaction.
            const signed = must(firstParam(must(relayCalls(sc, 'eth_sendBundle')[0], 'the library eth_sendBundle call')).txs, 'its txs') as string[];
            expect(signed.map((raw) => Transaction.from(raw).hash)).toEqual([minedHash]);
            const bundleHash = keccak256(concat(signed.map((raw) => must(Transaction.from(raw).hash, 'a signed transaction hash'))));

            const included = ops('flashbots.bundle.included');
            expect(included).toEqual([{ op: 'flashbots.bundle.included', bundleHash, minedTxHash: minedHash, block }]);
            expect(bundleHash).not.toBe(minedHash);
            const text = JSON.stringify(included);
            for (const raw of signed) expect(text).not.toContain(raw.slice(2));
            expect(text).not.toContain(must(sc.ctx.chain.mevConfig.authKey, 'the Flashbots auth key').slice(2));
        },
    );
});
