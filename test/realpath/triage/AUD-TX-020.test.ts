// test/realpath/triage/AUD-TX-020.test.ts
// Phase 24 plan 24-03 Task 3 (R3, AC-16; card OD-54 / D-04): AUD-TX-020, a Flashbots native
// confirmation is treated as success without reading the transaction's receipt status.
//
// The sites (re-read at HEAD): src/utils/mevStrategies/flashbots.ts returns nativeConfirmed when the
// library's bundle.wait() answers 0 (BundleIncluded), and src/utils/mevStrategies/reconciliation.ts
// submitWithReconciliation returns the signed hash at once on nativeConfirmed, before (and instead
// of) the receipt-reading reconcileInclusion that maps status 0 to "reverted". The library decides
// BundleIncluded from the target block's transaction list alone
// (node_modules/@flashbots/ethers-provider-bundle/build/index.js waitForBundleInclusion: every
// bundle hash is in getBlock(target).transactions), never from a receipt.
//
// Reachability: the strategy simulates first (eth_callBundle) and sends no revertingTxHashes, so a
// builder following the bundle rules drops a bundle transaction that reverts in its block; a status
// 0 receipt for an included bundle transaction needs a builder that includes it anyway. The trigger
// is therefore uncommon, but the missing status read is real code: whatever the cause of a mined
// status-0 transaction in the target block, the bot reports it as landed. A block holding the hash
// and a status-0 receipt are RPC-visible facts the fake node serves byte for byte, so no fork is
// needed (24-03 reachability rule).
//
// Proof on the real path: a real ETH V2 launch, the real snipe through the real Flashbots strategy.
// The router's swap read answers as the scenario's own does (constant product on the reserves),
// so the relay's simulation passes; once the bundle is submitted, the pool moves before the bot's
// transaction in its block, so the same read now reverts "UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT"
// and the transaction is mined in its target block with receipt status 0 (one revert source,
// WR-01). The library's wait then answers BundleIncluded.
//
// Correct: the snipe is treated as reverted (no open buy row, no exit monitor). Today: success:
// a 'pending' buy row, the position armed with an exit monitor for tokens the wallet never got.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/**
 * The scenario router's swap read, answered as the scenario answers it, except that once `moved()`
 * holds the pool has moved before this transaction, and the minimum output can no longer be met.
 */
function installSwapRead(sc: Scenario<'v2'>, moved: () => boolean): void {
    const { node, weth, reserves } = sc;
    node.setRead(sc.dex.routerAddress, 'swapExactETHForTokens(uint256,address[],address,uint256)', ({ args, value }) => {
        const p = (args[1] as string[]).map(String);
        if (getAddress(must(p[0], 'p[0]')) !== getAddress(weth)) return revertReason('UniswapV2Router: INVALID_PATH');
        if ((args[3] as bigint) < BigInt(Math.floor(Date.now() / 1000))) return revertReason('UniswapV2Router: EXPIRED');
        const out = v2AmountOut(value, reserves.weth, reserves.token);
        if (moved() || out < (args[0] as bigint)) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
        return encodeResult(['uint256[]'], [[value, out]]);
    });
}

describe('AUD-TX-020: a Flashbots native confirmation skips the receipt status', () => {
    it('native-confirm-ignores-receipt-status: a snipe bundle mined in its target block with receipt status 0 is treated as a landed buy', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        let poolMoved = false;
        installSwapRead(sc, () => poolMoved);
        await listen(sc);
        await sc.fireNewPair();
        const fromLog = recordedLogs().length;
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy bundle' });
        const buy = must(node.submitted[0], 'buy');
        // The relay simulated the bundle while the pool had not moved: it passed.
        expect(opEntries('flashbots.simulate.revert', fromLog)).toEqual([]);
        expect(node.relay.some((r) => r.method === 'eth_callBundle')).toBe(true);
        // One slot later the pool moves before the bot's transaction in its target block.
        await stepFor(12_000);
        poolMoved = true;
        const block = node.mine({ include: [buy.hash] });
        expect(buy.targetBlocks).toContain(block);
        expect(node.isMined(buy.hash)).toBe(true);
        expect(node.succeeded(buy.hash)).toBe(false);
        await stepUntilTrue(
            () =>
                opLogged('flashbots.bundle.included', fromLog) ||
                opLogged('buy.snipe.fail-clean', fromLog) ||
                opLogged('mev.reconcile.mined-but-reverted', fromLog),
            {
                what: 'the bot deciding the outcome of its mined buy',
                maxSteps: 20_000,
            },
        );
        // Whatever the bot decided, let it finish (arming, if it armed), so nothing is in flight.
        await stepFor(10_000);
        const row = buyRow(sc);
        const armed = opLogged('exit.monitor.started', fromLog);
        if (row !== undefined) await waitAntiRugArmed(sc);

        // Phase 24 plan 24-05 (OD-54, D-04): converted to fixedBug; correct unchanged (byte-identical).
        // A buy whose transaction was mined but reverted (receipt status 0) is treated as a failed buy:
        // no open position is recorded and nothing is armed for tokens the wallet never received.
        // closes-finding: AUD-TX-020
        fixedBug(ctx, 'AUD-TX-020', {
            claim: 'native-confirm-ignores-receipt-status',
            correct: { revertedBuyTreatedAsLanded: false },
            actual: { revertedBuyTreatedAsLanded: row?.status === 'pending' && armed },
        });
        // Correct-behavior detail, after the marker: the strategy's native signal still reports the
        // bundle included (since AUD-TX-009, Phase 24 plan 24-05, it is the strategy's own wait finding
        // a receipt for the signed hash, the library's BundleIncluded meaning, not the library's wait),
        // and the shared loop reads the receipt's status before believing it: status 0 is a revert,
        // reported once with the native confirmation named, and no buy row is written.
        expect(opEntries('flashbots.bundle.included', fromLog)).toHaveLength(1);
        expect(opEntries('mev.reconcile.mined-but-reverted', fromLog)).toEqual([
            expect.objectContaining({ op: 'mev.reconcile.mined-but-reverted', signedTxHash: buy.hash, nativeConfirmed: true }),
        ]);
        expect(row).toBeUndefined();
        expect(armed).toBe(false);
    });
});
