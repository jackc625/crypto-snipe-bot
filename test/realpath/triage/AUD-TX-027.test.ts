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
// Plan 24-12 Task 2 fixed it (OD-72, D-18): src/bot.ts capBuyGasLimit caps every buy (both snipe
// builders through submitBuyTx, the deliberate private leg, and the deliberate public leg, whose gas
// is now estimated explicitly) at the chain maxGasLimit and skips a buy whose estimate exceeds it
// (op buy.skip.gas-above-max, an alert, nothing signed); every strategy reserves sell gas at
// ctx.chain.gas.maxGasLimit. The three claims are converted to fixedBug; a plain case guards the
// public-leg cap the fix adds (its RED under a named mutation is in the 24-12 SUMMARY).
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Interface, Transaction, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { encodeResult } from '../harness/chain.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const BASE_FEE = 20n * GWEI;
/** A buy estimate below the ETH maxGasLimit (300 000). */
const LOW_ESTIMATE = 200_000n;
/** A buy estimate above the ETH maxGasLimit (a token with heavy transfer code). */
const HEAVY_ESTIMATE = 1_000_000n;

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the factory' },
    );
}

function skipAlerted(): boolean {
    return recordedAlerts().some((a) => a.message.startsWith('*Buy SKIPPED*') && a.message.includes('maxGasLimit'));
}

describe('AUD-TX-027: one gas basis, the chain maxGasLimit (OD-72, D-18)', () => {
    it('sell-reserve-at-buy-estimate: the Flashbots strategy reserves sell gas at the buy estimate (200 000), not the chain maxGasLimit (300 000)', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        sc.node.mine({ include: [], baseFeePerGas: BASE_FEE });
        await stepFor(1_000);
        const reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
        const txManager = await import('../../../src/submission/txManager.ts');
        const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
        const maxGasLimit = sc.ctx.chain.gas.maxGasLimit;
        expect(maxGasLimit).toBe(300_000n);
        // A live pair, so the swap simulates as it would on a real launch (no listener: no snipe).
        await sc.fireNewPair();
        const value = parseEther(sc.ctx.chain.snipeAmount);
        // What the strategy's affordability clamp needs with the sell reserve sized at `sellGas`:
        // value + the public-exit reserve + the buy gas limit x the base fee it prices with.
        const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
        const baseFee = block?.baseFeePerGas ?? 0n;
        // Since AUD-TX-021's fix (plan 24-12 Task 3) the reserve also counts the sell tip ceiling.
        const sellTip = reconciliation.buildReconcileConfig(process.env, maxGasLimit, 3, 'sell', sc.ctx.chain).maxPriorityFeeCeilingWei;
        const needed = (sellGas: bigint): bigint =>
            value +
            reconciliation.computePublicExitReserveWei({ baseFeeWei: baseFee, sellGasLimit: sellGas, sellPriorityFeeWei: sellTip, l1FeeWei: 0n }) +
            LOW_ESTIMATE * baseFee;
        expect(needed(LOW_ESTIMATE)).toBeLessThan(needed(maxGasLimit));
        // Covers the reserve at the estimate, not at maxGasLimit.
        node.setBalance(wallet.address, (needed(LOW_ESTIMATE) + needed(maxGasLimit)) / 2n);

        const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);
        const data = V2_ROUTER.encodeFunctionData('swapExactETHForTokens', [1n, [sc.weth, sc.token], wallet.address, deadline]);
        let settled = false;
        void nonceAuthority
            .withNonceLock(
                sc.ctx.chain.name,
                wallet.address,
                () => txManager.sendTxWithRetry(async () => ({ to: sc.dex.routerAddress, data, value, gasLimit: LOW_ESTIMATE }), sc.ctx),
                { op: 'buy.snipe' },
            )
            .then(
                () => void (settled = true),
                () => void (settled = true),
            );
        await stepUntilTrue(() => opEntry('mev.escalation.unaffordable') !== undefined || node.relay.some((r) => r.method === 'eth_sendBundle') || settled, {
            what: 'the strategy deciding',
            maxSteps: 20_000,
        });
        await stepFor(1_000);

        const unaffordable = opEntry('mev.escalation.unaffordable');
        // closes-finding: AUD-TX-027
        fixedBug(ctx, 'AUD-TX-027', {
            claim: 'sell-reserve-at-buy-estimate',
            correct: { refusedAsUnaffordable: true, reservedSellGasLimit: maxGasLimit.toString() },
            actual: { refusedAsUnaffordable: unaffordable !== undefined, reservedSellGasLimit: unaffordable ? String(unaffordable.sellGasLimit) : null },
        });
        // Counterparts (old -> new, plan 24-12 Task 2): "the bundle went to the relay with the buy
        // estimate as its gas limit" -> nothing reached the relay or the node, and the refusal names
        // the buy's own gas limit (the estimate) and this wallet's balance.
        expect(node.relay.some((r) => r.method === 'eth_sendBundle')).toBe(false);
        expect(node.submitted).toHaveLength(0);
        expect(must(unaffordable, 'unaffordable').buyGasLimit).toBe(LOW_ESTIMATE.toString());
        expect(must(unaffordable, 'unaffordable').walletBalanceWei).toBe(((needed(LOW_ESTIMATE) + needed(maxGasLimit)) / 2n).toString());
    });

    it('buy-gas-limit-uncapped: a V2 snipe whose node estimate (1 000 000 gas) exceeds the ETH maxGasLimit is sent with that gas limit, not skipped', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        node.setFees({ estimateGas: HEAVY_ESTIMATE });
        node.setBalance(sc.wallet.address, parseEther('10'));
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(
            () => node.submitted.length > 0 || opEntry('buy.skip.gas-above-max') !== undefined || opEntry('buy.snipe.fail-clean') !== undefined,
            { what: 'the snipe deciding', maxSteps: 20_000 },
        );
        await stepFor(1_000);
        const sentGasLimit = node.submitted.length > 0 ? Transaction.from(must(node.submitted[0], 'node.submitted[0]').raw).gasLimit.toString() : null;
        // closes-finding: AUD-TX-027
        fixedBug(ctx, 'AUD-TX-027', {
            claim: 'buy-gas-limit-uncapped',
            correct: { sent: false, sentGasLimit: null, skippedWithAlert: true },
            actual: { sent: node.submitted.length > 0, sentGasLimit, skippedWithAlert: skipAlerted() },
        });
        // Counterparts (old -> new, plan 24-12 Task 2): "one bundle sent" -> nothing sent and one
        // buy.skip.gas-above-max line naming the estimate, the cap and the route; the bot still priced
        // the buy with the node's estimate (kept). Also: no fail-clean line, the intent resolved
        // not-landed before anything was signed, no trades row.
        expect(node.submitted).toHaveLength(0);
        expect(node.callLog.some((c) => c.method === 'eth_estimateGas')).toBe(true);
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'buy.skip.gas-above-max')
                .map((l) => [l.obj?.estimate, l.obj?.maxGasLimit, l.obj?.route]),
        ).toEqual([[HEAVY_ESTIMATE.toString(), '300000', 'snipe-v2']]);
        expect(opEntry('buy.snipe.fail-clean')).toBeUndefined();
        const intent = sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents').get() as
            { state: string; resolution_reason: string } | undefined;
        expect(intent?.state).toBe('not-landed');
        expect(String(intent?.resolution_reason)).toMatch(/^refused-before-sign: buy skipped: its gas estimate 1000000 exceeds the chain maxGasLimit 300000/);
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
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
        const sentGasLimit = node.submitted.length > 0 ? Transaction.from(must(node.submitted[0], 'node.submitted[0]').raw).gasLimit.toString() : null;
        // closes-finding: AUD-TX-027
        fixedBug(ctx, 'AUD-TX-027', {
            claim: 'deliberate-buy-gas-limit-uncapped',
            correct: { sent: false, sentGasLimit: null, skippedWithAlert: true },
            actual: { sent: node.submitted.length > 0, sentGasLimit, skippedWithAlert: skipAlerted() },
        });
        // Counterparts (old -> new, plan 24-12 Task 2): "one private bundle sent, no error" -> nothing
        // sent, the deliberate buy rejected with DeliberateBuyRefused naming the estimate and the cap,
        // one buy.skip.gas-above-max line for the private leg, no public leg, no trades row.
        await stepUntilTrue(() => settled, { what: 'the deliberate buy settling' });
        expect(node.submitted).toHaveLength(0);
        expect((buyError as Error | undefined)?.name).toBe('DeliberateBuyRefused');
        expect((buyError as Error).message).toBe('gas estimate 1000000 exceeds the chain maxGasLimit 300000; no buy was sent');
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'buy.skip.gas-above-max')
                .map((l) => l.obj?.route),
        ).toEqual(['deliberate-private']);
        expect(opEntry('buy.fallback.public.submit')).toBeUndefined();
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
    });

    it('the deliberate public leg is capped too: a public leg whose estimate exceeds the ETH maxGasLimit is skipped with an alert and nothing public is sent (plain case)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, dex } = sc;
        node.setBalance(sc.wallet.address, parseEther('10'));
        await sc.fireNewPair();
        node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const amountIn = parseEther(sc.ctx.chain.snipeAmount);
        let settled = false;
        let buyResult: string | null | undefined;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amountIn, dex).then(
            (v) => {
                buyResult = v;
                settled = true;
            },
            () => void (settled = true),
        );
        // Both private attempts (the ordinary estimate, under the cap) are not included at their
        // target blocks; from the public leg on the node estimates the swap at 1 000 000 gas.
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'private attempt 0' });
        await stepFor(12_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => node.submitted.length === 2, { what: 'private attempt 1', maxSteps: 20_000 });
        node.setFees({ estimateGas: HEAVY_ESTIMATE });
        await stepFor(12_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => settled || node.submitted.some((s) => s.route === 'public'), {
            what: 'the deliberate buy settling (or the public leg sending)',
            maxSteps: 40_000,
        });
        expect(node.submitted.filter((s) => s.route === 'public')).toHaveLength(0);
        await stepUntilTrue(() => settled, { what: 'the deliberate buy settling', maxSteps: 40_000 });
        expect(buyResult).toBeNull();
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'buy.skip.gas-above-max')
                .map((l) => [l.obj?.estimate, l.obj?.route]),
        ).toEqual([[HEAVY_ESTIMATE.toString(), 'deliberate-public']]);
        expect(skipAlerted()).toBe(true);
        expect(opEntry('buy.fallback.public.submit')).toBeUndefined();
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
    });
});
