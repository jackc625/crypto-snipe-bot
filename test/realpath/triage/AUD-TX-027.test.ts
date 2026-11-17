// test/realpath/triage/AUD-TX-027.test.ts
// Phase 24 plan 24-12 Task 2 (card OD-72, ruling D-18): AUD-TX-027, two gas bases for one position.
// The entry gate (src/preflight.ts checkEntryExitAffordability) prices the buy and the exit at the
// chain's maxGasLimit, while every MEV strategy reserves sell gas at the buy's own gas limit (the
// node's estimate: flashbots.ts, passthrough.ts, bloxroute.ts `sellGasLimit = buyGasLimit`), and no
// buy builder caps the estimate (src/bot.ts: the V2 and V3 snipe builders and the deliberate private
// leg leave gasLimit to ethers populateTransaction, which fills eth_estimateGas). D-18: one basis,
// the chain maxGasLimit: a buy whose estimate exceeds it is skipped with an alert, and the
// strategies reserve sell gas at it. One claim per test:
//   - sell-reserve-at-buy-estimate: the real Flashbots strategy, sent a buy whose gas limit (an
//     estimate of 200 000) is below the ETH maxGasLimit (300 000), with a wallet that covers the sell
//     reserve at 200 000 gas and not at 300 000: correct, it refuses as unaffordable reserving
//     300 000; observed, it sends the bundle (the reserve sized at the estimate);
//   - buy-gas-limit-uncapped: a V2 snipe whose node estimate is 1 000 000 gas: correct, the buy is
//     skipped with an alert and nothing is sent; observed, the bundle is sent with gas limit 1 000 000;
//   - deliberate-buy-gas-limit-uncapped: the same estimate on a deliberate buy (the finding's third
//     builder, bot.ts executeDeliberateBuy's private leg): correct, refused with nothing sent;
//     observed, the private bundle is sent with gas limit 1 000 000.
// The strategy claim drives the real strategy through the real sendTxWithRetry inside the wallet lock
// (the seam every buy and exit uses), so the reserve basis decides on its own: a full snipe cannot
// show it, because the entry gate already prices the exit at maxGasLimit and refuses first.
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Interface, Transaction, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world';
import { encodeResult } from '../harness/chain';

const GWEI = 1_000_000_000n;
const BASE_FEE = 20n * GWEI;
/** A buy estimate below the ETH maxGasLimit (300 000). */
const LOW_ESTIMATE = 200_000n;
/** A buy estimate above the ETH maxGasLimit (a token with heavy transfer code). */
const HEAVY_ESTIMATE = 1_000_000n;

const V2_ROUTER = new Interface(['function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)']);

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
    await stepUntilTrue(
        () => sc.node.subscriptions.some((s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase()),
        { what: 'the listener subscribing to the factory' },
    );
}

function skipAlerted(): boolean {
    return recordedAlerts().some((a) => String(a.message).startsWith('*Buy SKIPPED*') && String(a.message).includes('maxGasLimit'));
}

describe('AUD-TX-027: one gas basis, the chain maxGasLimit (OD-72, D-18)', () => {
    it('sell-reserve-at-buy-estimate: the Flashbots strategy reserves sell gas at the buy estimate (200 000), not the chain maxGasLimit (300 000)', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        sc.node.mine({ include: [], baseFeePerGas: BASE_FEE });
        await stepFor(1_000);
        const reconciliation = await import('../../../src/utils/mevStrategies/reconciliation');
        const txManager = await import('../../../src/utils/txManager');
        const nonceAuthority = await import('../../../src/utils/nonceAuthority');
        const maxGasLimit = sc.ctx.chain.gas.maxGasLimit;
        expect(maxGasLimit).toBe(300_000n);
        // A live pair, so the swap simulates as it would on a real launch (no listener: no snipe).
        await sc.fireNewPair();
        const value = parseEther(sc.ctx.chain.snipeAmount);
        // What the strategy's affordability clamp needs with the sell reserve sized at `sellGas`:
        // value + the public-exit reserve + the buy gas limit x the base fee it prices with.
        const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
        const baseFee = block?.baseFeePerGas ?? 0n;
        const needed = (sellGas: bigint): bigint => value + reconciliation.computePublicExitReserveWei({ baseFeeWei: baseFee, sellGasLimit: sellGas }) + LOW_ESTIMATE * baseFee;
        expect(needed(LOW_ESTIMATE)).toBeLessThan(needed(maxGasLimit));
        // Covers the reserve at the estimate, not at maxGasLimit.
        node.setBalance(wallet.address, (needed(LOW_ESTIMATE) + needed(maxGasLimit)) / 2n);

        const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);
        const data = V2_ROUTER.encodeFunctionData('swapExactETHForTokens', [1n, [sc.weth, sc.token], wallet.address, deadline]);
        let settled = false;
        void nonceAuthority
            .withNonceLock(wallet.address, () => txManager.sendTxWithRetry(async () => ({ to: sc.dex.routerAddress, data, value, gasLimit: LOW_ESTIMATE }), sc.ctx), { op: 'buy.snipe' })
            .then(
                () => void (settled = true),
                () => void (settled = true),
            );
        await stepUntilTrue(() => opEntry('mev.escalation.unaffordable') !== undefined || node.relay.some((r) => r.method === 'eth_sendBundle') || settled, { what: 'the strategy deciding', maxSteps: 20_000 });
        await stepFor(1_000);

        const unaffordable = opEntry('mev.escalation.unaffordable');
        knownBug(ctx, 'AUD-TX-027', {
            claim: 'sell-reserve-at-buy-estimate',
            correct: { refusedAsUnaffordable: true, reservedSellGasLimit: maxGasLimit.toString() },
            observed: { refusedAsUnaffordable: false, reservedSellGasLimit: null },
            actual: { refusedAsUnaffordable: unaffordable !== undefined, reservedSellGasLimit: unaffordable ? String(unaffordable.sellGasLimit) : null },
            expectedPlain: 'The strategy reserves the eventual sell at the chain maxGasLimit (300 000 gas on ETH), the basis the entry gate uses, so a wallet that covers the sell only at the buy estimate is refused.',
            actualPlain: 'The strategy reserved the sell at the buy estimate (200 000 gas) and sent the buy, leaving less than the exit at maxGasLimit needs.',
        });
        // Observed shape: the bundle went to the relay with the buy estimate as its gas limit.
        const sent = node.relay.find((r) => r.method === 'eth_sendBundle');
        expect(sent).toBeDefined();
        expect(Transaction.from(node.submitted[0].raw).gasLimit).toBe(LOW_ESTIMATE);
    });

    it('buy-gas-limit-uncapped: a V2 snipe whose node estimate (1 000 000 gas) exceeds the ETH maxGasLimit is sent with that gas limit, not skipped', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        node.setFees({ estimateGas: HEAVY_ESTIMATE });
        node.setBalance(sc.wallet.address, parseEther('10'));
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => node.submitted.length > 0 || opEntry('buy.skip.gas-above-max') !== undefined || opEntry('buy.snipe.fail-clean') !== undefined, { what: 'the snipe deciding', maxSteps: 20_000 });
        await stepFor(1_000);
        const sentGasLimit = node.submitted.length > 0 ? Transaction.from(node.submitted[0].raw).gasLimit.toString() : null;
        knownBug(ctx, 'AUD-TX-027', {
            claim: 'buy-gas-limit-uncapped',
            correct: { sent: false, sentGasLimit: null, skippedWithAlert: true },
            observed: { sent: true, sentGasLimit: HEAVY_ESTIMATE.toString(), skippedWithAlert: false },
            actual: { sent: node.submitted.length > 0, sentGasLimit, skippedWithAlert: skipAlerted() },
            expectedPlain: 'A buy whose gas estimate exceeds the chain maxGasLimit is skipped with an alert; nothing is sent.',
            actualPlain: 'The buy was sent with the node estimate (1 000 000 gas), three times the ETH maxGasLimit the entry gate priced it at.',
        });
        expect(node.submitted.map((s) => s.route)).toEqual(['bundle']);
        expect(node.callLog.some((c) => c.method === 'eth_estimateGas')).toBe(true);
    });

    it('deliberate-buy-gas-limit-uncapped: a deliberate buy whose estimate (1 000 000 gas) exceeds the ETH maxGasLimit sends its private bundle with that gas limit', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, dex } = sc;
        node.setFees({ estimateGas: HEAVY_ESTIMATE });
        node.setBalance(sc.wallet.address, parseEther('10'));
        // A deliberate buy is made on a live pair; the factory answers getPair for it.
        await sc.fireNewPair();
        node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const amountIn = parseEther(sc.ctx.chain.snipeAmount);
        let settled = false;
        let buyError: unknown;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amountIn, dex).then(
            () => void (settled = true),
            (e: unknown) => {
                buyError = e;
                settled = true;
            },
        );
        await stepUntilTrue(() => node.submitted.length > 0 || settled, { what: 'the private leg sending (or the deliberate buy settling)', maxSteps: 20_000 });
        const sentGasLimit = node.submitted.length > 0 ? Transaction.from(node.submitted[0].raw).gasLimit.toString() : null;
        knownBug(ctx, 'AUD-TX-027', {
            claim: 'deliberate-buy-gas-limit-uncapped',
            correct: { sent: false, sentGasLimit: null, skippedWithAlert: true },
            observed: { sent: true, sentGasLimit: HEAVY_ESTIMATE.toString(), skippedWithAlert: false },
            actual: { sent: node.submitted.length > 0, sentGasLimit, skippedWithAlert: skipAlerted() },
            expectedPlain: 'A deliberate buy whose gas estimate exceeds the chain maxGasLimit is refused with an alert; nothing is sent.',
            actualPlain: 'The deliberate buy sent its private bundle with the node estimate (1 000 000 gas), above the ETH maxGasLimit.',
        });
        expect(node.submitted.map((s) => s.route)).toEqual(['bundle']);
        expect(buyError).toBeUndefined();
    });
});
