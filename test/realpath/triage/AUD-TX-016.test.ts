// test/realpath/triage/AUD-TX-016.test.ts
// Phase 24 plan 24-12 Task 6 (card OD-55, ruling D-17): AUD-TX-016, the tip escalation step and floor
// are one global value tuned for Ethereum. submitWithReconciliation
// (src/utils/mevStrategies/reconciliation.ts) bids desired = max(step x (attempt + 1), the market
// priority fee) with step = MEV_PRIORITY_FEE_STEP_GWEI (default 1 gwei) on every chain, so the first
// attempt of every submit already tips at least 1 gwei. On Base, where the going priority fee is
// about 0.001 gwei, that is about a thousand times the market on every submit.
// One claim:
//   - eth-tip-floor-on-every-chain (base): the real passthrough strategy (Base's), sent a buy by the
//     real sendTxWithRetry inside the wallet lock, at a realistic Base fee market (base fee 0.005 gwei,
//     market tip 0.001 gwei): correct, the first attempt tips the Base floor (the shipped
//     BASE_PRIORITY_FEE_FLOOR_GWEI default, 0.01 gwei), well under 1 gwei; observed, 1 gwei.
// It drives the strategy directly through sendTxWithRetry (the seam every buy and exit uses), as
// AUD-TX-021.test.ts does. Base is disabled for trading; its path is proven on the harness only
// (D-17, 24-12 context).
//
// Plan 24-12 Task 6 fixed it (OD-55, D-17): the tip schedule is per chain,
// <PREFIX>_PRIORITY_FEE_FLOOR_GWEI (the first attempt's tip) and <PREFIX>_PRIORITY_FEE_STEP_GWEI
// (added per retry), read by the chain registry into chain.gas; attempt n bids at least
// floor + n x step, or the market tip if higher. ETH keeps 1 / 1 gwei; BSC 0.1, Base and Arbitrum
// 0.01 gwei. The global MEV_PRIORITY_FEE_STEP_GWEI is deleted. The claim is converted to fixedBug.
//
// Hold points (AUD-TX-028): nothing here holds a call. Only the harness mocks are in use.

import { describe, it, expect } from 'vitest';
import { Interface, parseEther, Transaction } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const ESTIMATE = 200_000n;
/** A realistic Base fee market: base fee 0.005 gwei, market priority fee 0.001 gwei. */
const BASE_BASE_FEE = 5_000_000n;
const BASE_MARKET_TIP = 1_000_000n;
/** The Base tip floor the fix ships (BASE_PRIORITY_FEE_FLOOR_GWEI default 0.01 gwei), in wei. */
const BASE_FLOOR_WEI = 10_000_000n;

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

/** Send a snipe-shaped buy through the real strategy, inside the wallet lock, and wait for its first submission. */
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
    await stepUntilTrue(
        () => sc.node.submitted.length > 0 || opEntry('mev.escalation.unaffordable') !== undefined || opEntry('mev.fee.total-ceiling') !== undefined || settled,
        {
            what: 'the strategy submitting its first attempt',
            maxSteps: 20_000,
        },
    );
    await stepFor(1_000);
}

describe('AUD-TX-016: the tip escalation step and floor are Ethereum values on every chain (OD-55, D-17)', () => {
    it('eth-tip-floor-on-every-chain: on base the first attempt of a buy tips at least 1 gwei, about a thousand times the market', async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node, wallet } = sc;
        node.setFees({ maxPriorityFeePerGas: BASE_MARKET_TIP });
        node.mine({ include: [], baseFeePerGas: BASE_BASE_FEE });
        await stepFor(1_000);
        await sc.fireNewPair();
        node.setBalance(wallet.address, parseEther('10'));
        await sendBuy(sc, parseEther(sc.ctx.chain.snipeAmount));

        const first = node.submitted[0] ? Transaction.from(node.submitted[0].raw) : null;
        const tipWei = first?.maxPriorityFeePerGas ?? null;
        // closes-finding: AUD-TX-016
        fixedBug(ctx, 'AUD-TX-016', {
            claim: 'eth-tip-floor-on-every-chain',
            correct: { firstAttemptTipWei: BASE_FLOOR_WEI.toString() },
            actual: { firstAttemptTipWei: tipWei === null ? null : tipWei.toString() },
        });
        // The buy went out once, on the public route Base uses, as an EIP-1559 transaction whose fee
        // cap is the real base fee doubled plus that tip, far under 1 gwei.
        expect(node.submitted).toHaveLength(1);
        expect(must(first, 'first').type).toBe(2);
        expect(must(first, 'first').maxFeePerGas).toBe(2n * BASE_BASE_FEE + BASE_FLOOR_WEI);
        expect(must(must(first, 'first').maxFeePerGas, 'first.maxFeePerGas') < GWEI).toBe(true);
    });
});
