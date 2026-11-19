// test/realpath/triage/AUD-EXIT-024.test.ts
// Phase 24 plan 24-16 Task 5 (AUD-EXIT-024, card OD-37, ruling D-31): an exit-time approval replaces a
// non-zero allowance directly (src/exitEngine.ts ensureApproval -> approvePrivatelyLocked, which sends
// one approve(spender, amount)). A token that requires its allowance to be reset to zero before a new
// non-zero value (the USDT pattern: approve reverts unless the current allowance or the new amount is
// 0) refuses that approve, so the exit cannot approve its router and does not sell.
//
// Claim nonzero-allowance-replaced-directly, on the real path: a real ETH V2 snipe of the scenario
// token, bought and armed, its approve-at-buy refused (fixtures/AUD-EXIT-002-position.ts
// refuseApproveAtBuy), so its router allowance is a small leftover (1000 raw units, short of the
// balance). The token is modelled as reset-required: its approve(spender, amount > 0) reverts while the
// allowance is not 0, the allowance being the amount of the wallet's last approve that mined and
// executed. A routine stop-loss exit (executeFullSell, the entry point that exists before and after
// the fix) runs; every transaction lands one slot after it is first seen. Correct: the exit sends
// approve(router, 0) and then approve(router, amount), and its sell is sent. Today: it sends only
// approve(router, amount), which the token refuses, and no sell is sent.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, v2AmountOut, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { approvalsSubmitted, installSellPath, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path';
import { buyAndMine, buyRow, listen, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

/** The leftover allowance the position starts its exit with (raw token units, short of the balance). */
const LEFTOVER = 1000n;

/**
 * Model `sc.token` as a reset-required token for `spender`: the allowance is the amount of the wallet's
 * last approve of `spender` that mined and executed (LEFTOVER before any), and approve(spender, x > 0)
 * reverts while that allowance is not 0.
 */
function resetRequiredToken(sc: Scenario, spender: string): void {
    const { node } = sc;
    const allowanceNow = (): bigint => {
        const mined = approvalsSubmitted(sc).filter((a) => a.spender === getAddress(spender) && node.statusOf(a.hash) === 'mined');
        const last = mined[mined.length - 1];
        return last === undefined ? LEFTOVER : last.amount;
    };
    node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [allowanceNow()]));
    node.setRead(sc.token, 'approve(address,uint256)', (call) => {
        const amount = call.args[1] as bigint;
        if (amount > 0n && allowanceNow() > 0n) return revertReason('approve from non-zero to non-zero allowance');
        return encodeResult(['bool'], [true]);
    });
}

describe('AUD-EXIT-024: an exit-time approval replaces a non-zero allowance directly, which a reset-required token refuses', () => {
    it('nonzero-allowance-replaced-directly: a reset-required token with a small leftover allowance is approved to 0 first, then to the amount, and the exit sells', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        const { node } = sc;
        await listen(sc);
        refuseApproveAtBuy(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
        resetRequiredToken(sc, sc.dex.routerAddress);
        const tradeId = buyRow(sc)!.id;
        const approvalsFrom = approvalsSubmitted(sc).length;
        const sellsFrom = sellsSubmitted(sc).length;
        // Setup fact: no approval of the router went out before the exit (approve-at-buy was refused).
        expect(approvalsFrom).toBe(0);

        let result: boolean | 'threw' | undefined;
        sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId }, 'triage AUD-EXIT-024 reset-required approval').then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        await driveChain(sc, { mode: 'land', until: () => result !== undefined, what: 'the stop-loss exit ending', maxVirtualMs: 300_000 });
        const approvals = approvalsSubmitted(sc).slice(approvalsFrom).filter((a) => a.spender === getAddress(sc.dex.routerAddress));
        const firstZero = approvals.findIndex((a) => a.amount === 0n);
        const resetFirst = firstZero >= 0 && approvals.slice(firstZero + 1).some((a) => a.amount > 0n);
        const sellSent = sellsSubmitted(sc).length > sellsFrom;

        knownBug(ctx, 'AUD-EXIT-024', {
            claim: 'nonzero-allowance-replaced-directly',
            correct: { resetToZeroFirst: true, sellSent: true },
            observed: { resetToZeroFirst: false, sellSent: false },
            actual: { resetToZeroFirst: resetFirst, sellSent },
            expectedPlain: 'For a token that requires a reset, an exit with a small leftover allowance sends approve(router, 0), then approve(router, amount), and then its sell.',
            actualPlain: 'The exit tries only approve(router, amount); the reset-required token refuses it (the private bundle simulation reverts, so nothing is sent), the approval fails and no sell is sent.',
        });
        // Bug detail, after the marker: no approve(router, 0) was signed and the exit did not succeed.
        expect(approvals.some((a) => a.amount === 0n)).toBe(false);
        expect(result).not.toBe(true);
        expect(node.head).toBeGreaterThan(0);
    });
});
