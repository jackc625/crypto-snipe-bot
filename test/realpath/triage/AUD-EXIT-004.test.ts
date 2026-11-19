// test/realpath/triage/AUD-EXIT-004.test.ts
// Phase 23 plan 23-07 Task 3 (AUDIT-02, RC-15): AUD-EXIT-004. Sell approvals go to the public
// mempool with ethers' default fees, outside the sell fee ceiling, and are for the exact amount,
// so each exit first needs a public approve before its private sell.
//
// The sites (src/exitEngine.ts): ensureApproval reads allowance and calls token.approve(spender,
// amount) through the wallet, then waits for it to be mined ("Approval does not need MEV
// protection -- sent directly"). executeFullSell and executePartialSell call it with exactly the
// amount being sold, before the private sell. A contract call through the wallet with no fee
// fields takes them from provider.getFeeData() (ethers abstract-signer populateTransaction):
// maxPriorityFeePerGas = the node's suggestion, maxFeePerGas = 2 x base fee + that suggestion. The
// sell-leg ceiling MEV_SELL_MAX_PRIORITY_FEE_GWEI (25 in the test env) is applied only inside the
// private escalation.
//
// Proof on the real path: a real ETH V2 snipe is bought and armed (PARTIAL_SELL_TARGETS 2x:25).
// The node's priority fee suggestion then rises to 50 gwei, as during a busy launch. Another
// wallet buys with half the pool's ETH (price about 2.25x), the 2x tier fires and executePartialSell
// sells a quarter of the position; later another wallet dumps half the pool's tokens (price down
// about 56 percent from the peak) and the trailing stop sells the rest through executeFullSell.
// The chain answers as fixtures/AUD-EXIT-001-sell-path.ts describes (allowance from mined
// approves and sells). Every approve and sell is decoded with real ethers from node.submitted.
//
// What is measured (each on the bot's own transactions, in the order the node received them):
//   - approve-sent-public-before-private-sell: an approve went to the public mempool before the
//     private sell. Correct: none (approve at buy time, or inside the private bundle).
//   - approve-fees-outside-sell-ceiling: that approve's priority fee is above the sell-leg
//     ceiling. Correct: no exit transaction outside the ceiling.
//   - second-exit-needs-new-public-approve: the next exit of the same position sent another public
//     approve, because the first was for exactly the amount sold. Correct: no second approve.
// Each measure reads "looks fixed" under its own fix shape (D-08); the details (spender, exact
// amounts, the fee fields equal to the provider's defaults, route) are asserted after the markers.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, parseUnits } from 'ethers';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world';
import { recordedLogs } from '../harness/capture';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { approvalsSubmitted, foreignTrade, installSellPath, landNextSell, sellRouterOf, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live';

const GWEI = 1_000_000_000n;
/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: { lpRemovedPct: 80, destination: '0x000000000000000000000000000000000000dead', allowlistHit: 'unsafe' as const, sellSimSlippagePct: 90, v2ReservePctBelow: null },
};

describe('AUD-EXIT-004: sell approvals go public with default fees, outside the sell ceiling, one per exit (RC-15)', () => {
    it('approve-sent-public-before-private-sell: each exit first sends an exact-amount approve to the public mempool at the provider default fee, above the sell ceiling', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const { node } = sc;
        const sellCeiling = parseUnits(String(process.env.MEV_SELL_MAX_PRIORITY_FEE_GWEI), 'gwei');
        expect(sellCeiling).toBe(25n * GWEI);
        const index = (hash: string): number => node.submitted.findIndex((s) => s.hash === hash);

        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        expect(opLogged('exit.monitor.started')).toBe(true);
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        installSellPath(sc, { bought });
        // A busy launch: the node now suggests a 50 gwei priority fee.
        node.setFees({ maxPriorityFeePerGas: 50n * GWEI });

        // Exit 1: the 2x take-profit tier.
        const fromLog = recordedLogs().length;
        const from1 = node.submitted.length;
        await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
        const first = await landNextSell(sc, { fromSubmit: from1 });
        // Setup facts, true under the bug and every fix: the private partial sell of a quarter.
        expect(first.sell).toEqual(expect.objectContaining({ route: 'bundle', call: 'swapExactTokensForETHSupportingFeeOnTransferTokens', amountIn: (bought * 25n) / 100n }));
        const publicBefore1 = first.approvals.filter((a) => a.route === 'public' && index(a.hash) < index(first.sell.hash));

        knownBug(ctx, 'AUD-EXIT-004', {
            claim: 'approve-sent-public-before-private-sell',
            correct: { publicApproveBeforePrivateSell: false },
            observed: { publicApproveBeforePrivateSell: true },
            actual: { publicApproveBeforePrivateSell: publicBefore1.length > 0 },
            expectedPlain: 'Before a private sell the bot sends no public transaction that announces it: the approval is done at buy time or travels inside the private bundle.',
            actualPlain: 'Before its private take-profit sell the bot first sent an approve of the token to the router through the public mempool and waited for it to be mined.',
        });
        knownBug(ctx, 'AUD-EXIT-004', {
            claim: 'approve-fees-outside-sell-ceiling',
            correct: { approvePriorityAboveSellCeiling: false },
            observed: { approvePriorityAboveSellCeiling: true },
            actual: { approvePriorityAboveSellCeiling: first.approvals.some((a) => a.route === 'public' && (a.maxPriorityFeePerGas ?? a.gasPrice ?? 0n) > sellCeiling) },
            expectedPlain: 'Every transaction of an exit, the approval included, stays inside the configured sell fee ceiling (25 gwei priority here).',
            actualPlain: 'The approve paid the node\'s 50 gwei priority suggestion, twice the 25 gwei sell ceiling, because it takes ethers\' default fees.',
        });
        // Details: one approve, to the router, at the provider's default fees (2 x the 10 gwei base
        // fee + the 50 gwei suggestion), mined before the private sell was sent.
        expect(publicBefore1).toEqual([
            expect.objectContaining({ spender: getAddress(sc.dex.routerAddress), type: 2, maxPriorityFeePerGas: 50n * GWEI, maxFeePerGas: 2n * 10n * GWEI + 50n * GWEI }),
        ]);
        expect(node.statusOf(publicBefore1[0].hash)).toBe('mined');
        await stepUntilTrue(() => opLogged('exit.partial.executed', fromLog), { what: 'the partial sell confirming', maxSteps: 20_000 });

        // Exit 2: the trailing stop after another wallet dumps half the pool's tokens.
        const from2 = node.submitted.length;
        await foreignTrade(sc, { sellTokens: sc.reserves.token / 2n });
        const second = await landNextSell(sc, { fromSubmit: from2 });
        expect(second.sell).toEqual(expect.objectContaining({ route: 'bundle', call: 'swapExactTokensForETHSupportingFeeOnTransferTokens', amountIn: bought - (bought * 25n) / 100n }));

        knownBug(ctx, 'AUD-EXIT-004', {
            claim: 'second-exit-needs-new-public-approve',
            correct: { secondExitSentPublicApprove: false },
            observed: { secondExitSentPublicApprove: true },
            actual: { secondExitSentPublicApprove: second.approvals.some((a) => a.route === 'public') },
            expectedPlain: 'A position needs at most one approval for all its exits.',
            actualPlain: 'The first approve covered exactly the quarter sold, so the trailing-stop exit of the rest had to send a second public approve first.',
        });
        // Details: each approve was for exactly the amount its exit sold.
        expect(publicBefore1[0].amount).toBe((bought * 25n) / 100n);
        expect(second.approvals).toEqual([expect.objectContaining({ route: 'public', spender: getAddress(sc.dex.routerAddress), amount: bought - (bought * 25n) / 100n, maxPriorityFeePerGas: 50n * GWEI })]);
        expect(opEntries('exit.trigger.trailing-stop', fromLog).length).toBeGreaterThanOrEqual(1);
        await stepUntilTrue(() => buyRow(sc)!.status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    // Plan 24-16 Task 4 (OD-37, D-31, D-17; threat T-24-11612): an anti-rug exit whose allowance to its
    // sell router is short (another holder sent the wallet as many tokens again, so the wallet holds
    // twice what any buy-time approval covered) while the latest base fee is 200 gwei, above the
    // routine ceiling ETH_MAX_GAS_PRICE_GWEI 100 and below the anti-rug one ETH_ANTIRUG_MAX_GAS_PRICE_GWEI
    // 300. The exit runs through the real anti-rug dispatch (src/anti-rug/exitTrigger.ts). Correct: its
    // approval goes privately, on the anti-rug leg (total fee within 300 gwei; a routine-leg approval
    // would be refused above 100), the sell follows, and no wallet-lock acquire is re-entrant. Today the
    // approval goes to the public mempool at ethers' default fees (2 x base + tip), outside any ceiling.
    it('antirug-exit-approval-public-uncapped: an anti-rug exit with a short allowance at a 200 gwei base fee approves publicly at uncapped default fees', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) });
        const { node } = sc;
        liveGates(sc, 10);
        expect([process.env.ETH_MAX_GAS_PRICE_GWEI, process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI]).toEqual(['100', '300']);
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const tradeId = buyRow(sc)!.id;
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        // 30 s of chain at the network's pace: any transaction the bot sends after its buy lands.
        const settleUntil = Date.now() + 30_000;
        await driveChain(sc, { mode: 'land', until: () => Date.now() >= settleUntil, what: 'the post-buy settle window' });
        installSellPath(sc, { bought: 2n * bought });
        node.mine({ baseFeePerGas: 200n * GWEI });
        const fromSubmit = node.submitted.length;
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        let result: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId }, RUG).then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        const sellsSince = (): number => sellsSubmitted(sc).filter((x) => node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit).length;
        await driveChain(sc, { mode: 'land', until: () => sellsSince() > 0 || result !== undefined, what: 'the anti-rug exit sending its sell', maxVirtualMs: 120_000 });
        const approval = approvalsSubmitted(sc).find((a) => node.submitted.findIndex((y) => y.hash === a.hash) >= fromSubmit);
        expect(approval).toBeDefined();
        expect(approval!.spender).toBe(sellRouterOf(sc));
        const maxFee = approval!.maxFeePerGas ?? approval!.gasPrice ?? 0n;
        const legOf = (fee: bigint): string => (fee <= 100n * GWEI ? 'sell' : fee <= 300n * GWEI ? 'antirug-sell' : 'uncapped');

        knownBug(ctx, 'AUD-EXIT-004', {
            claim: 'antirug-exit-approval-public-uncapped',
            correct: { approvalRoute: 'private', approvalLeg: 'antirug-sell', approvalWithinAntirugCeiling: true, sellSent: true, reentrantErrors: 0 },
            observed: { approvalRoute: 'public', approvalLeg: 'uncapped', approvalWithinAntirugCeiling: false, sellSent: true, reentrantErrors: 0 },
            actual: {
                approvalRoute: approval!.route === 'public' ? 'public' : 'private',
                approvalLeg: legOf(maxFee),
                approvalWithinAntirugCeiling: maxFee <= 300n * GWEI,
                sellSent: sellsSince() > 0,
                reentrantErrors: opEntries('nonce.lock.reentrant').length,
            },
            expectedPlain: 'An anti-rug exit that needs an approval sends it privately, priced on the anti-rug leg under its 300 gwei total ceiling, then sells; no lock acquire is re-entrant.',
            actualPlain: 'At a 200 gwei base fee the anti-rug exit approved its router through the public mempool at the default fees of ethers (401 gwei maximum), outside every ceiling, before its private sell.',
        });
        await driveChain(sc, { mode: 'land', until: () => result !== undefined, what: 'the anti-rug exit ending', maxVirtualMs: 120_000 });
    });

    // Plan 24-16 Task 4 (review L381@0b6e6a0, suggestion L387@0b6e6a0; threat T-24-11610): approve-at-buy.
    // The real V2 buy handler runs (called directly, so the test sees when it returns), its buy bundle
    // lands, and no block is mined for 30 s of fake time after it. Correct: one approval of the bought
    // token to its sell router is sent after the buy, only after the exit monitor started and the
    // anti-rug registration was made, and the handler returned while that approval was still unmined
    // (it does not wait for it). Today no approval is sent after the buy at all.
    it('approve-at-buy-missing-or-before-arming: after a landed buy no approval is sent, so the first exit must approve', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await sc.fireNewPair();
        const weth = getAddress(sc.weth);
        const token = getAddress(sc.token);
        const [token0, token1] = token.toLowerCase() < weth.toLowerCase() ? [token, weth] : [weth, token];
        let returned = false;
        const handler = (sc.graph.bot.handleNewPairForChain as (c: Scenario['ctx'], d: Scenario['dex'], a: string, b: string, p: string) => Promise<void>)(sc.ctx, sc.dex, token0, token1, sc.pair);
        void handler.then(() => (returned = true));
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
        const buy = node.submitted[0];
        await stepFor(12_000);
        node.mine({ include: [buy.hash] });
        await waitAntiRugArmed(sc);
        await stepUntilTrue(() => returned, { what: 'the buy handler returning', maxSteps: 20_000 });
        await stepFor(30_000, 50);
        const tl = sc.timeline.entries;
        const at = (pred: (e: (typeof tl)[number]) => boolean): number => tl.findIndex(pred);
        const approval = approvalsSubmitted(sc).find((a) => a.spender === sellRouterOf(sc));
        const approvalAt = approval ? at((e) => e.kind === 'submit' && e.hash === approval.hash) : -1;
        const buyAt = at((e) => e.kind === 'submit' && e.hash === buy.hash);
        const monitorAt = at((e) => e.kind === 'op' && e.op === 'exit.monitor.started');
        const antiRugAt = at((e) => e.kind === 'op' && e.op === 'antirug.register');
        expect(buyAt).toBeGreaterThanOrEqual(0);

        knownBug(ctx, 'AUD-EXIT-004', {
            claim: 'approve-at-buy-missing-or-before-arming',
            correct: { approvalSentAfterBuy: true, monitorArmedBeforeApproval: true, antiRugArmedBeforeApproval: true, buyHandlerReturnedWhileApprovalHeld: true },
            observed: { approvalSentAfterBuy: false, monitorArmedBeforeApproval: false, antiRugArmedBeforeApproval: false, buyHandlerReturnedWhileApprovalHeld: false },
            actual: {
                approvalSentAfterBuy: approvalAt > buyAt,
                monitorArmedBeforeApproval: approvalAt >= 0 && monitorAt >= 0 && monitorAt < approvalAt,
                antiRugArmedBeforeApproval: approvalAt >= 0 && antiRugAt >= 0 && antiRugAt < approvalAt,
                buyHandlerReturnedWhileApprovalHeld: returned && approval !== undefined && node.statusOf(approval.hash) !== 'mined',
            },
            expectedPlain: 'Right after a buy lands and its exit monitor and anti-rug protection are armed, the bot starts one approval of the bought tokens to the sell router, without making the buy handler wait for it.',
            actualPlain: 'After the landed buy no approval was sent at all, so the first exit of the position must approve first.',
        });
        // Let any approval still waiting land before teardown.
        if (approval) await driveChain(sc, { mode: 'land', until: () => node.statusOf(approval.hash) === 'mined', what: 'the approval landing', maxVirtualMs: 120_000 });
    });
});
