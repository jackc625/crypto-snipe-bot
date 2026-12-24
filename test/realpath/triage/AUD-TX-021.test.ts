// test/realpath/triage/AUD-TX-021.test.ts
// Phase 24 plan 24-12 Task 3 (card OD-55, ruling D-17): AUD-TX-021, the exit reserve counts only the
// buffered base fee. Every strategy's affordability clamp (src/utils/mevStrategies/reconciliation.ts
// computeAffordablePriorityFee -> computePublicExitReserveWei) reserves sellGasLimit x (base fee x
// 1.5) for the eventual sell: no priority fee for the sell itself, and on Base no L1 data fee, which
// every Base transaction pays on top of its L2 gas (the GasPriceOracle predeploy
// 0x420000000000000000000000000000000000000F, getL1Fee(bytes)). One claim per test:
//   - reserve-omits-priority-fee (eth): the real Flashbots strategy, sent a buy by the real
//     sendTxWithRetry inside the wallet lock, with a wallet that covers the reserve at base fee only
//     and not with the sell's priority fee (the sell tip ceiling, MEV_SELL_MAX_PRIORITY_FEE_GWEI):
//     correct, refused as unaffordable with the sell tip counted; observed, the bundle is sent;
//   - reserve-omits-l1-fee (base): the real passthrough strategy, the GasPriceOracle answering an
//     L1 data fee of 0.001 ETH, a wallet that covers the reserve without the L1 fee and not with it:
//     correct, refused with the L1 fee counted; observed, the transaction is sent and no L1 fee read.
// Both drive the strategy directly through the real sendTxWithRetry (the seam every buy and exit
// uses), as AUD-TX-027.test.ts does: a full snipe cannot show the strategy's reserve, because the
// entry gate prices the exit at maxGasLimit with a 2x buffer and refuses first. Base is disabled for
// trading; its path is proven on the harness only (D-17, 24-12 context).
//
// Plan 24-12 Task 3 fixed it (OD-55, D-17): the reserve is (sellGasLimit + approval) x (buffered base
// fee + the sell tip ceiling) + the buffered L1 data fee, read on Base from the GasPriceOracle for a
// representative sell (exitL1FeeWei, bounded; a failed read refuses the buy as unaffordable). Both
// claims are converted to fixedBug; the balances are cut so that at the fix each claim is decided by
// its own term (the sell tip, the L1 fee). A plain case guards the fail-closed L1 read the fix adds
// (its RED under a named mutation is in the 24-12 SUMMARY).
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Interface, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const ESTIMATE = 200_000n;
/** The GasPriceOracle predeploy on Base (OP Stack). */
const L1_ORACLE = '0x420000000000000000000000000000000000000F';
/** The L1 data fee the Base oracle answers in the L1 claim: 0.001 ETH. */
const L1_FEE = parseEther('0.001');

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

/** Send a snipe-shaped buy through the real strategy, inside the wallet lock, and wait for its decision. */
async function sendBuy(sc: Scenario, value: bigint): Promise<void> {
    const txManager = await import('../../../src/submission/txManager.ts');
    const nonceAuthority = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);
    const data = V2_ROUTER.encodeFunctionData('swapExactETHForTokens', [1n, [sc.weth, sc.token], sc.wallet.address, deadline]);
    let settled = false;
    void nonceAuthority
        .withNonceLock(
            sc.ctx.chain.name,
            sc.wallet.address,
            () => txManager.sendTxWithRetry(async () => ({ to: v2Dex(sc.dex).routerAddress, data, value, gasLimit: ESTIMATE }), sc.ctx),
            { op: 'buy.snipe' },
        )
        .then(
            () => void (settled = true),
            () => void (settled = true),
        );
    await stepUntilTrue(() => opEntry('mev.escalation.unaffordable') !== undefined || sc.node.submitted.length > 0 || settled, {
        what: 'the strategy deciding',
        maxSteps: 20_000,
    });
    await stepFor(1_000);
}

describe('AUD-TX-021: the exit reserve counts only the buffered base fee (OD-55, D-17)', () => {
    it('reserve-omits-priority-fee: on eth the strategy reserves the sell at base fee x 1.5 with no priority fee, and sends a buy that cannot also pay the sell tip', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        node.mine({ include: [], baseFeePerGas: 20n * GWEI });
        await stepFor(1_000);
        await sc.fireNewPair();
        const reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
        const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
        const baseFee = block?.baseFeePerGas ?? 0n;
        const value = parseEther(sc.ctx.chain.snipeAmount);
        const sellGas = sc.ctx.chain.gas.maxGasLimit;
        const sellTipCeiling = reconciliation.buildReconcileConfig(process.env, sellGas, 3, 'sell', sc.ctx.chain).maxPriorityFeeCeilingWei;
        expect(sellTipCeiling).toBe(25n * GWEI);
        // The clamp's need at the base-fee-only reserve, and with the sell tip on top of it.
        const neededBaseOnly =
            value +
            reconciliation.computePublicExitReserveWei({ baseFeeWei: baseFee, sellGasLimit: sellGas, sellPriorityFeeWei: 0n, l1FeeWei: 0n }) +
            ESTIMATE * baseFee;
        const neededWithTip = neededBaseOnly + sellGas * sellTipCeiling;
        node.setBalance(wallet.address, (neededBaseOnly + neededWithTip) / 2n);
        await sendBuy(sc, value);

        const unaffordable = opEntry('mev.escalation.unaffordable');
        // closes-finding: AUD-TX-021
        fixedBug(ctx, 'AUD-TX-021', {
            claim: 'reserve-omits-priority-fee',
            correct: { refusedAsUnaffordable: true, reservedSellTipWei: sellTipCeiling.toString() },
            // prettier-ignore
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
            actual: { refusedAsUnaffordable: unaffordable !== undefined, reservedSellTipWei: unaffordable?.sellPriorityReserveWei !== undefined ? String(unaffordable.sellPriorityReserveWei) : null },
        });
        // Counterparts (old -> new, plan 24-12 Task 3): "one bundle sent" -> nothing sent; the refusal
        // reserves the sell at the chain maxGasLimit and counts no L1 fee on eth.
        expect(node.submitted).toHaveLength(0);
        expect(must(unaffordable, 'unaffordable').sellGasLimit).toBe(sellGas.toString());
        expect(must(unaffordable, 'unaffordable').l1ExitFeeWei).toBe('0');
    });

    it('reserve-omits-l1-fee: on base the strategy reserves no L1 data fee for the sell, and sends a buy that cannot pay the L1 fee of its exit', async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node, wallet } = sc;
        await sc.fireNewPair();
        // The Base GasPriceOracle answers every getL1Fee(bytes) with the claim's L1 data fee.
        node.setRead(L1_ORACLE, 'getL1Fee(bytes)', encodeResult(['uint256'], [L1_FEE]));
        const reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
        const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
        const baseFee = block?.baseFeePerGas ?? 0n;
        const value = parseEther(sc.ctx.chain.snipeAmount);
        const sellGas = sc.ctx.chain.gas.maxGasLimit;
        // The balance covers the reserve with the sell tip and without the L1 fee, plus half the L1 fee,
        // so at the fix the L1 fee alone decides.
        const sellTipCeiling = reconciliation.buildReconcileConfig(process.env, sellGas, 3, 'sell', sc.ctx.chain).maxPriorityFeeCeilingWei;
        const neededNoL1 =
            value +
            reconciliation.computePublicExitReserveWei({ baseFeeWei: baseFee, sellGasLimit: sellGas, sellPriorityFeeWei: 0n, l1FeeWei: 0n }) +
            sellGas * sellTipCeiling +
            ESTIMATE * baseFee;
        node.setBalance(wallet.address, neededNoL1 + L1_FEE / 2n);
        await sendBuy(sc, value);

        const unaffordable = opEntry('mev.escalation.unaffordable');
        // closes-finding: AUD-TX-021
        fixedBug(ctx, 'AUD-TX-021', {
            claim: 'reserve-omits-l1-fee',
            correct: { refusedAsUnaffordable: true, reservedL1FeeAtLeast: true },
            // prettier-ignore
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
            actual: { refusedAsUnaffordable: unaffordable !== undefined, reservedL1FeeAtLeast: unaffordable?.l1ExitFeeWei !== undefined && BigInt(String(unaffordable.l1ExitFeeWei)) >= L1_FEE },
        });
        // Counterparts (old -> new, plan 24-12 Task 3): "one public transaction sent, the oracle never
        // read" -> nothing sent, the GasPriceOracle read (getL1Fee), and the refusal counts exactly its
        // answer and the sell tip ceiling.
        expect(node.submitted).toHaveLength(0);
        expect(node.callLog.some((c) => c.method === 'eth_call' && c.to === L1_ORACLE.toLowerCase())).toBe(true);
        expect(must(unaffordable, 'unaffordable').l1ExitFeeWei).toBe(L1_FEE.toString());
        expect(must(unaffordable, 'unaffordable').sellPriorityReserveWei).toBe(sellTipCeiling.toString());
    });

    it('a failed L1 data-fee read on base refuses the buy as unaffordable (fail closed): mev.fee.l1fee-unavailable logged and alerted, nothing sent (plain case)', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node } = sc;
        await sc.fireNewPair();
        node.setBalance(sc.wallet.address, parseEther('10'));
        const fault = node.failNext('eth_call', { to: L1_ORACLE, selector: 'getL1Fee(bytes)' });
        await sendBuy(sc, parseEther(sc.ctx.chain.snipeAmount));
        expect(fault.fired).toBe(1);
        const refused = opEntry('mev.fee.l1fee-unavailable');
        expect(refused).toEqual(expect.objectContaining({ chain: 'base', oracle: L1_ORACLE }));
        expect(node.submitted).toHaveLength(0);
        expect(recordedAlerts().some((a) => a.message.startsWith('MEV submit unaffordable on base: the L1 data fee of the exit could not be read'))).toBe(true);
    });
});
