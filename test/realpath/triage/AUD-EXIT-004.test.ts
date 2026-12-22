// test/realpath/triage/AUD-EXIT-004.test.ts
// Phase 23 plan 23-07 Task 3 (AUDIT-02, RC-15): AUD-EXIT-004. Sell approvals went to the public
// mempool with ethers' default fees, outside the sell fee ceiling, and were for the exact amount,
// so each exit first needed a public approve before its private sell.
//
// Fixed by plan 24-16 Task 4 (card OD-37, rulings D-31 and D-17; D-57 and D-58 on the takeover path,
// cards OD-17 and OD-54; D-92 for the public fallback's own approval): src/utils/privateApproval.ts
// approvePrivatelyLocked (an exit's approval wrap, which already holds the wallet lock) and
// approvePrivately (approve-at-buy, which takes it once in the routine lane). Right after a landed buy
// is armed (exit monitor, then anti-rug registration), src/bot.ts approveAtBuy approves the whole
// received balance to the position's sell router, privately on the routine 'sell' leg, contained and
// not awaited by the buy handler. A still-short allowance at exit time is approved privately on the
// exit's own leg (src/exitEngine.ts exitLegForReason: 'antirug-sell' for an anti-rug exit, else
// 'sell'), inside the exit's own approval acquisition. On a public-only chain (passthrough) the
// approval is a public send capped by its leg's ceiling and settled under the lock; there a queued
// anti-rug op may take a settling approve-at-buy's nonce over (D-57, D-58: preempted-by-antirug, no
// failure, no retry). The public fallback's own approval stays public, fee-capped (operator ruling
// D-92, an exception to D-31 for that approval only).
//
// The five claims (each in its own test, fixedBug since 24-16):
//   - approve-sent-public-before-private-sell, approve-fees-outside-sell-ceiling,
//     second-exit-needs-new-public-approve: the Phase 23 proof, split one claim per test. A real ETH
//     V2 snipe, bought and armed (PARTIAL_SELL_TARGETS 2x:25); the node suggests a 50 gwei priority
//     fee; the 2x tier sells a quarter, later the trailing stop the rest.
//   - antirug-exit-approval-public-uncapped: an anti-rug exit with a short allowance at a 200 gwei
//     base fee approves privately on the anti-rug leg, within its 300 gwei ceiling, then sells; no
//     re-entrant lock acquire.
//   - approve-at-buy-missing-or-before-arming: after a landed buy the approval is sent only after the
//     exit monitor and anti-rug are armed, and the buy handler does not wait for it.
// The three plain cases guard the mechanism the fix creates (each RED under its named mutation in the
// 24-16 SUMMARY):
//   - antirug-sell-behind-approve-at-buy (ETH, Flashbots): an anti-rug sell queued behind an
//     approve-at-buy whose private attempt cannot land is signed at that attempt's boundary, before the
//     approval's next attempt (mutation "approve-at-buy's settle never steps aside").
//   - antirug-takeover-of-stuck-approve-at-buy (base, passthrough): an approve-at-buy stuck at the
//     routine ceiling is taken over by the anti-rug exit of the same token, whose approval wrap
//     re-sends it on the stuck nonce (mutation "approvePrivatelyLocked ignores the takeover grant").
//   - antirug-takeover-of-settling-approve-at-buy-below-ceiling (base, passthrough): a settling
//     approve-at-buy well under the ceiling is taken over within one wake by another position's
//     anti-rug sell; approve-at-buy ends preempted-by-antirug with no failure and no retry (mutation
//     "approve-at-buy treats preempted-by-antirug as a failure and re-sends its approval").
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, parseUnits } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world.ts';
import {
    ERC20,
    buyAndMine,
    buyRow,
    listen,
    opEntries,
    opLogged,
    settleApproveAtBuy,
    subscribedTo,
    waitAntiRugArmed,
} from './fixtures/AUD-EXIT-002-position.ts';
import { approvalsSubmitted, foreignTrade, installSellPath, landNextSell, sellRouterOf, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { secondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const APPROVE_SELECTOR = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};
/** PUBLIC_TX_WAIT_MS in test/.env.test. */
const SETTLE_WAIT_MS = 60_000;
/** The base template's block time. */
const BASE_BLOCK_MS = 2_000;

function gweiWei(text: string): bigint {
    const [i, f = ''] = text.split('.');
    return BigInt(must(i, 'the integer part')) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

/** At least 12.5% higher (the D-57/D-58 takeover bid floor). */
function bumped(prev: bigint | null | undefined, next: bigint | null | undefined): boolean {
    return prev !== null && prev !== undefined && next !== null && next !== undefined && next * 8n >= prev * 9n;
}

function atMost(v: bigint | null | undefined, cap: bigint): boolean {
    return v !== null && v !== undefined && v <= cap;
}

const SENDER = new WeakMap<Submitted, string>();
/** Transaction.from recovers the sender on every read: read it once per submission. */
function senderOf(s: Submitted): string {
    let from = SENDER.get(s);
    if (from === undefined) {
        from = (s.tx.from ?? '').toLowerCase();
        SENDER.set(s, from);
    }
    return from;
}

function isApproveOf(s: Submitted, token: string): boolean {
    return s.tx.to !== null && getAddress(s.tx.to) === getAddress(token) && s.tx.data.startsWith(APPROVE_SELECTOR);
}

/** The anti-rug dispatch of a held position through the real src/anti-rug/exitTrigger.ts. */
async function dispatchAntiRug(sc: Scenario, dex: Scenario['dex'], token: string, feeTier: number | null, tradeId: number) {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
    const from = sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(sc.ctx, dex, token, feeTier, { kind: 'trade', tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, settled: () => result !== undefined, result: () => result };
}

/**
 * A public-only chain at the network's pace: one block per block time, holding every accepted public
 * transaction of the wallet except the `held` ones (a held transaction keeps its nonce unconsumed, and
 * its receipt read answers a valid null).
 */
async function drivePublic(
    sc: Scenario,
    opts: { forMs: number; held: Set<string>; seenAt: Map<string, number>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(BASE_BLOCK_MS, 50);
        const used = sc.node.minedCount(sc.wallet.address);
        const ready: Submitted[] = [];
        for (const s of sc.node.submitted) {
            if (!opts.seenAt.has(s.hash)) opts.seenAt.set(s.hash, Date.now());
            if (s.status !== 'accepted' || s.route !== 'public' || senderOf(s) !== wallet || s.tx.nonce < used) continue;
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
            if (!opts.held.has(s.hash)) ready.push(s);
        }
        // As a real node does, never mine past a nonce gap (a transaction whose lower nonces are not all
        // minable now stays pending), so a wrong nonce shows in the case's assertions, not as a refused mine.
        const nonces = new Set(ready.map((s) => s.tx.nonce));
        const include = ready
            .filter((s) => {
                for (let n = used; n < s.tx.nonce; n++) if (!nonces.has(n)) return false;
                return true;
            })
            .map((s) => s.hash);
        sc.node.mine({ include });
    }
    return opts.until?.() ?? false;
}

function failureCount(sc: Scenario, tradeId: number): number {
    return (sc.graph.db.prepare('SELECT exit_failure_count AS n FROM exit_state WHERE trade_id = ?').get(tradeId) as { n: number | null } | undefined)?.n ?? 0;
}

describe('AUD-EXIT-004: sell approvals go public with default fees, outside the sell ceiling, one per exit (RC-15)', () => {
    /**
     * The Phase 23 proof's flow, shared by its three claims (split into one test each by plan 24-16 Task
     * 4; every assertion kept or replaced by its correct-behavior counterpart, listed in each test): a
     * real ETH V2 snipe, bought and armed (PARTIAL_SELL_TARGETS 2x:25); the node suggests a 50 gwei
     * priority fee, as during a busy launch; another wallet buys with half the pool's ETH and the 2x tier
     * sells a quarter. The arming wait leaves approve-at-buy in flight (so the flow reads the same at a
     * build without it); landNextSell lands it one slot after it was first seen, as a builder would.
     * `feesBeforeApproval` sets the 50 gwei suggestion before the bought block is mined, so approve-at-buy
     * (which starts once the position is armed) is priced in it; otherwise it is set after the arming.
     */
    async function firstExit(opts: { feesBeforeApproval?: boolean } = {}) {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const { node } = sc;
        const sellCeiling = parseUnits(String(process.env.MEV_SELL_MAX_PRIORITY_FEE_GWEI), 'gwei');
        expect(sellCeiling).toBe(25n * GWEI);
        const index = (hash: string): number => node.submitted.findIndex((s) => s.hash === hash);

        await listen(sc);
        const busy = (): void => {
            node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
        };
        const { buy } = await buyAndMine(sc, opts.feesBeforeApproval ? { beforeMine: busy } : {});
        await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
        expect(opLogged('exit.monitor.started')).toBe(true);
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        installSellPath(sc, { bought });
        // A busy launch: the node now suggests a 50 gwei priority fee.
        if (!opts.feesBeforeApproval) busy();

        // Exit 1: the 2x take-profit tier.
        const fromLog = recordedLogs().length;
        const from1 = node.submitted.length;
        await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
        const first = await landNextSell(sc, { fromSubmit: from1 });
        // Setup facts, true under the bug and every fix: the private partial sell of a quarter.
        expect(first.sell).toEqual(
            expect.objectContaining({ route: 'bundle', call: 'swapExactTokensForETHSupportingFeeOnTransferTokens', amountIn: (bought * 25n) / 100n }),
        );
        const publicBefore1 = first.approvals.filter((a) => a.route === 'public' && index(a.hash) < index(first.sell.hash));
        // Every approve of the token the wallet sent since its buy (approve-at-buy included).
        const approvalsSinceBuy = approvalsSubmitted(sc).filter((a) => index(a.hash) > index(buy.hash));
        return { sc, node, sellCeiling, index, bought, fromLog, first, publicBefore1, approvalsSinceBuy };
    }

    // Own time limit: the flow steps about 3 minutes of fake time in 10 ms steps (landNextSell), the
    // approve-at-buy slot included. Measured on Node 22.16.0: 16.5 s alone (24-16 Task 4).
    it(
        'approve-sent-public-before-private-sell: an exit sends no public approve before its private sell; the approval was made privately right after the buy',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc, node, index, bought, fromLog, first, publicBefore1, approvalsSinceBuy } = await firstExit();

            // closes-finding: AUD-EXIT-004
            fixedBug(ctx, 'AUD-EXIT-004', {
                claim: 'approve-sent-public-before-private-sell',
                correct: { publicApproveBeforePrivateSell: false },
                actual: { publicApproveBeforePrivateSell: publicBefore1.length > 0 },
            });
            // Correct-behavior details (were: one public approve to the router at the provider's default
            // fees, mined before the private sell): the only approve since the buy is approve-at-buy's,
            // private (a bundle), to the router, for the whole bought balance, mined before the private sell
            // was sent; the exit sent no approve of its own.
            expect(publicBefore1).toEqual([]);
            expect(approvalsSinceBuy).toEqual([expect.objectContaining({ route: 'bundle', spender: getAddress(sc.dex.routerAddress), amount: bought })]);
            expect(node.statusOf(must(approvalsSinceBuy[0], 'approvalsSinceBuy[0]').hash)).toBe('mined');
            expect(index(must(approvalsSinceBuy[0], 'approvalsSinceBuy[0]').hash)).toBeLessThan(index(first.sell.hash));
            expect(first.approvals.filter((a) => a.route === 'public')).toEqual([]);
            await stepUntilTrue(() => opLogged('exit.partial.executed', fromLog), { what: 'the partial sell confirming', maxSteps: 20_000 });
        },
    );

    // Own time limit: the flow steps about 3 minutes of fake time in 10 ms steps (landNextSell), the
    // approve-at-buy slot included. Measured on Node 22.16.0: 16.5 s alone (24-16 Task 4).
    it(
        'approve-fees-outside-sell-ceiling: with the node suggesting a 50 gwei priority fee, every approve of the position stays inside the 25 gwei sell ceiling',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc, node, sellCeiling, fromLog, approvalsSinceBuy } = await firstExit({ feesBeforeApproval: true });
            const priority = (a: (typeof approvalsSinceBuy)[number]): bigint => a.maxPriorityFeePerGas ?? a.gasPrice ?? 0n;

            // closes-finding: AUD-EXIT-004
            fixedBug(ctx, 'AUD-EXIT-004', {
                claim: 'approve-fees-outside-sell-ceiling',
                correct: { approvePriorityAboveSellCeiling: false },
                // Stricter than the Phase 23 measure (the exit's public approves only): every approve of the
                // position since its buy, on any route, approve-at-buy included.
                actual: { approvePriorityAboveSellCeiling: approvalsSinceBuy.some((a) => priority(a) > sellCeiling) },
            });
            // Correct-behavior details (were: the approve paid the node's 50 gwei suggestion with a
            // 2 x base + 50 gwei maximum): one approve, private, an EIP-1559 transaction whose priority fee
            // stays within the 25 gwei sell ceiling although the node suggested 50, mined.
            expect(approvalsSinceBuy).toEqual([expect.objectContaining({ route: 'bundle', spender: getAddress(sc.dex.routerAddress), type: 2 })]);
            expect(priority(must(approvalsSinceBuy[0], 'approvalsSinceBuy[0]'))).toBeLessThanOrEqual(sellCeiling);
            expect(node.statusOf(must(approvalsSinceBuy[0], 'approvalsSinceBuy[0]').hash)).toBe('mined');
            await stepUntilTrue(() => opLogged('exit.partial.executed', fromLog), { what: 'the partial sell confirming', maxSteps: 20_000 });
        },
    );

    // Own time limit: the flow steps about 3 minutes of fake time in 10 ms steps (landNextSell), the
    // approve-at-buy slot included. Measured on Node 22.16.0: 16.5 s alone (24-16 Task 4).
    it(
        'second-exit-needs-new-public-approve: after a partial sell, the trailing-stop exit of the rest sends no new approve',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc, node, bought, fromLog, approvalsSinceBuy } = await firstExit();
            await stepUntilTrue(() => opLogged('exit.partial.executed', fromLog), { what: 'the partial sell confirming', maxSteps: 20_000 });

            // Exit 2: the trailing stop after another wallet dumps half the pool's tokens.
            const from2 = node.submitted.length;
            await foreignTrade(sc, { sellTokens: sc.reserves.token / 2n });
            const second = await landNextSell(sc, { fromSubmit: from2 });
            expect(second.sell).toEqual(
                expect.objectContaining({
                    route: 'bundle',
                    call: 'swapExactTokensForETHSupportingFeeOnTransferTokens',
                    amountIn: bought - (bought * 25n) / 100n,
                }),
            );

            // closes-finding: AUD-EXIT-004
            fixedBug(ctx, 'AUD-EXIT-004', {
                claim: 'second-exit-needs-new-public-approve',
                correct: { secondExitSentPublicApprove: false },
                actual: { secondExitSentPublicApprove: second.approvals.some((a) => a.route === 'public') },
            });
            // Correct-behavior details (were: each approve was for exactly the amount its exit sold, and the
            // second exit sent a public approve of the rest at 50 gwei): approve-at-buy covered the whole
            // bought balance, so the second exit sends no approve at all, on any route.
            expect(approvalsSinceBuy.map((a) => a.amount)).toEqual([bought]);
            expect(second.approvals).toEqual([]);
            expect(opEntries('exit.trigger.trailing-stop', fromLog).length).toBeGreaterThanOrEqual(1);
            await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
        },
    );

    // Plan 24-16 Task 4 (OD-37, D-31, D-17; threat T-24-11612): an anti-rug exit whose allowance to its
    // sell router is short (another holder sent the wallet as many tokens again, so the wallet holds
    // twice what any buy-time approval covered) while the latest base fee is 200 gwei, above the
    // routine ceiling ETH_MAX_GAS_PRICE_GWEI 100 and below the anti-rug one ETH_ANTIRUG_MAX_GAS_PRICE_GWEI
    // 300. The exit runs through the real anti-rug dispatch (src/anti-rug/exitTrigger.ts). Correct: its
    // approval goes privately, on the anti-rug leg (total fee within 300 gwei; a routine-leg approval
    // would be refused above 100), the sell follows, and no wallet-lock acquire is re-entrant. Before the
    // fix the approval went to the public mempool at ethers' default fees (2 x base + tip), outside any
    // ceiling.
    it(
        'antirug-exit-approval-public-uncapped: an anti-rug exit with a short allowance at a 200 gwei base fee approves publicly at uncapped default fees',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) });
            const { node } = sc;
            liveGates(sc, 10);
            expect([process.env.ETH_MAX_GAS_PRICE_GWEI, process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI]).toEqual(['100', '300']);
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            // 30 s of chain at the network's pace: any transaction the bot sends after its buy lands.
            const settleUntil = Date.now() + 30_000;
            await driveChain(sc, { mode: 'land', until: () => Date.now() >= settleUntil, what: 'the post-buy settle window' });
            installSellPath(sc, { bought: 2n * bought });
            node.mine({ baseFeePerGas: 200n * GWEI });
            const fromSubmit = node.submitted.length;
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let result: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId }, RUG).then(
                (v) => (result = v),
                () => (result = 'threw'),
            );
            const sellsSince = (): number => sellsSubmitted(sc).filter((x) => node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit).length;
            await driveChain(sc, {
                mode: 'land',
                until: () => sellsSince() > 0 || result !== undefined,
                what: 'the anti-rug exit sending its sell',
                maxVirtualMs: 120_000,
            });
            const approval = approvalsSubmitted(sc).find((a) => node.submitted.findIndex((y) => y.hash === a.hash) >= fromSubmit);
            expect(approval).toBeDefined();
            expect(must(approval, 'approval').spender).toBe(sellRouterOf(sc));
            const maxFee = must(approval, 'approval').maxFeePerGas ?? must(approval, 'approval').gasPrice ?? 0n;
            const legOf = (fee: bigint): string => (fee <= 100n * GWEI ? 'sell' : fee <= 300n * GWEI ? 'antirug-sell' : 'uncapped');

            // closes-finding: AUD-EXIT-004
            fixedBug(ctx, 'AUD-EXIT-004', {
                claim: 'antirug-exit-approval-public-uncapped',
                correct: { approvalRoute: 'private', approvalLeg: 'antirug-sell', approvalWithinAntirugCeiling: true, sellSent: true, reentrantErrors: 0 },
                actual: {
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    approvalRoute: approval!.route === 'public' ? 'public' : 'private',
                    approvalLeg: legOf(maxFee),
                    approvalWithinAntirugCeiling: maxFee <= 300n * GWEI,
                    sellSent: sellsSince() > 0,
                    reentrantErrors: opEntries('nonce.lock.reentrant').length,
                },
            });
            // Correct-behavior details: the approval is a Flashbots bundle transaction for the held balance,
            // and the anti-rug sell follows it on the next nonce.
            expect(must(approval, 'approval').route).toBe('bundle');
            expect(must(approval, 'approval').amount).toBe(2n * bought);
            const sell = must(sellsSubmitted(sc).filter((x) => node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit)[0], 'the anti-rug sell');
            expect(sell.nonce).toBe(must(approval, 'approval').nonce + 1);
            await driveChain(sc, { mode: 'land', until: () => result !== undefined, what: 'the anti-rug exit ending', maxVirtualMs: 120_000 });
            expect(result).toBe(true);
        },
    );

    // Plan 24-16 Task 4 (review L381@0b6e6a0, suggestion L387@0b6e6a0; threat T-24-11610): approve-at-buy.
    // The real V2 buy handler runs (called directly, so the test sees when it returns), its buy bundle
    // lands, and no block is mined for 30 s of fake time after it. Correct: one approval of the bought
    // token to its sell router is sent after the buy, only after the exit monitor started and the
    // anti-rug registration was made, and the handler returned while that approval was still unmined
    // (it does not wait for it). Before the fix no approval was sent after the buy at all.
    it('approve-at-buy-missing-or-before-arming: after a landed buy no approval is sent, so the first exit must approve', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await sc.fireNewPair();
        const weth = getAddress(sc.weth);
        const token = getAddress(sc.token);
        const [token0, token1] = token.toLowerCase() < weth.toLowerCase() ? [token, weth] : [weth, token];
        let returned = false;
        const fromLog = recordedLogs().length;
        const handler = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, token0, token1, sc.pair);
        void handler.then(() => (returned = true));
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
        const buy = must(node.submitted[0], 'buy');
        await stepFor(12_000);
        node.mine({ include: [buy.hash] });
        await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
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

        // closes-finding: AUD-EXIT-004
        fixedBug(ctx, 'AUD-EXIT-004', {
            claim: 'approve-at-buy-missing-or-before-arming',
            // prettier-ignore
            correct: { approvalSentAfterBuy: true, monitorArmedBeforeApproval: true, antiRugArmedBeforeApproval: true, buyHandlerReturnedWhileApprovalHeld: true },
            actual: {
                approvalSentAfterBuy: approvalAt > buyAt,
                monitorArmedBeforeApproval: approvalAt >= 0 && monitorAt >= 0 && monitorAt < approvalAt,
                antiRugArmedBeforeApproval: approvalAt >= 0 && antiRugAt >= 0 && antiRugAt < approvalAt,
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                buyHandlerReturnedWhileApprovalHeld: returned && approval !== undefined && node.statusOf(approval.hash) !== 'mined',
            },
        });
        // Correct-behavior details: one approval, private (a bundle), for the whole received balance.
        expect(approval).toEqual(expect.objectContaining({ route: 'bundle', amount: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) }));
        // Land it before teardown (approve-at-buy then ends settled).
        await settleApproveAtBuy(sc, { fromLog });
        expect(opEntries('approval.at-buy.settled', fromLog)).toHaveLength(1);
    });

    // Plan 24-16 Task 4 (plan check round 1; threat T-24-11612; 24-05's stepAside): approve-at-buy is a
    // routine op whose private settle steps aside for a queued priority waiter at an attempt boundary, as
    // a routine sell escalation does. Position A (the scenario token) is held and approved; token B is
    // sniped, lands and is armed, and B's approve-at-buy bundle is not included by any builder (its first
    // attempt's slots pass). An anti-rug exit of A (its allowance already in place) queues behind it.
    // Correct: A's anti-rug sell is signed once that attempt can no longer land and before the approval's
    // next attempt, within one attempt window (3 target blocks x 12 s + RPC_TIMEOUT_MS = 51 s) of the
    // dispatch on the fake clock, on the nonce the attempt left unconsumed; the approval then continues on
    // the next nonce and lands. RED under the named mutation "approve-at-buy's settle never steps aside"
    // (approvePrivatelyLocked without sellEscalation): 24-16 SUMMARY.
    it(
        'antirug-sell-behind-approve-at-buy: an anti-rug sell queued behind approve-at-buy is signed at the approval attempt boundary, before its next attempt',
        { timeout: 600_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) });
            const { node } = sc;
            liveGates(sc, 10);
            const windowMs = 3 * 12_000 + Number(process.env.RPC_TIMEOUT_MS);
            expect(windowMs).toBe(51_000);
            const b = secondLaunch(sc);
            const a = await heldPosition(sc);
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so B's snipe is not refused by the cooldown.
            await stepFor(31_000, 100);
            const fromLog = recordedLogs().length;
            const bApprovals = (): Submitted[] => node.submitted.filter((s) => isApproveOf(s, b.token));
            await b.fire();
            // B's buy lands and is armed; no builder includes B's approval bundles until A's sell is signed.
            // A's sells (decoded swaps of token A through its router; A's own buy is not one).
            const aSells = (): Submitted[] => {
                const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
                return node.submitted.filter((s) => hashes.has(s.hash));
            };
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isApproveOf(s, b.token),
                until: () => bApprovals().length > 0,
                what: "B's approve-at-buy being sent",
                maxVirtualMs: 120_000,
            });
            const firstApproval = must(bApprovals()[0], "B's first approval");
            expect(opEntries('approval.at-buy.start', fromLog).map((e) => getAddress(String(e.token)))).toEqual([getAddress(b.token)]);
            // Setup fact: the approval attempt holds the wallet's next nonce.
            expect(node.minedCount(sc.wallet.address)).toBe(firstApproval.tx.nonce);
            // Mid-attempt (the plan's wording): two of the approval attempt's three target blocks pass
            // before the anti-rug dispatch. Dispatched at the attempt's very start, the rest of the window
            // (about 48 s here) plus the anti-rug sell's own 12 s slot ends just past the exit's 60 s
            // watchdog, whatever the lock does (AUD-TX-032's test, same timing).
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isApproveOf(s, b.token),
                until: () => node.head >= must(must(firstApproval, 'firstApproval').targetBlocks[1], 'firstApproval.targetBlocks[1]'),
                what: "two of the approval attempt's target blocks passing",
                maxVirtualMs: 60_000,
            });
            const d = await dispatchAntiRug(sc, sc.dex, sc.token, null, a.tradeId);
            // Bounded observation: the drive stops when both are seen or 240 s of fake time after the
            // dispatch, whichever comes first, and the assertions below say which (never a driver timeout).
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isApproveOf(s, b.token) || aSells().length > 0,
                until: () =>
                    (aSells().length > 0 && bApprovals().some((s) => s.hash !== must(firstApproval, 'firstApproval').hash)) || Date.now() - d.at >= 240_000,
                what: "A's anti-rug sell and B's next approval attempt",
                maxVirtualMs: 250_000,
            });
            expect(aSells().length, "A's anti-rug sell signed within 240 s of the dispatch").toBeGreaterThan(0);
            expect(
                bApprovals().some((s) => s.hash !== must(firstApproval, 'firstApproval').hash),
                "B's approval continued on a later attempt",
            ).toBe(true);
            const sellAt = node.submitted.findIndex((s) => s.hash === must(aSells()[0], 'aSells()[0]').hash);
            const nextApproval = must(
                bApprovals().find((s) => s.hash !== firstApproval.hash),
                "B's next approval",
            );
            const nextApprovalAt = node.submitted.findIndex((s) => s.hash === nextApproval.hash);
            const sellSeen = must(
                sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === must(aSells()[0], 'aSells()[0]').hash),
                "sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === aSells()[0].hash)",
            );

            expect(sellAt).toBeLessThan(nextApprovalAt);
            expect(sellSeen.at - d.at).toBeLessThanOrEqual(windowMs);
            expect(must(aSells()[0], 'aSells()[0]').tx.nonce).toBe(firstApproval.tx.nonce);
            expect(nextApproval.tx.nonce).toBe(firstApproval.tx.nonce + 1);
            expect(opEntries('nonce.lock.reentrant')).toEqual([]);
            // Both go on to land: A's anti-rug exit ends, and B's approve-at-buy ends settled on its fresh nonce.
            await driveChain(sc, {
                mode: 'land',
                until: () => d.settled() && opEntries('approval.at-buy.settled', fromLog).length === 1,
                what: "A's exit and B's approval ending",
                maxVirtualMs: 240_000,
            });
            expect(d.result()).toBe(true);
            expect(node.statusOf(nextApproval.hash)).toBe('mined');
            expect(opEntries('approval.at-buy.failed', fromLog)).toEqual([]);
        },
    );

    // Plan 24-16 Task 4 (D-57, OD-17, OD-54; threat T-24-11613): on a public-only chain approve-at-buy is a
    // public send settled under the lock. Here its replacement is blocked by the routine ceiling (it bids
    // 2 x the harness base fee + its tip, exactly BASE_MAX_GAS_PRICE_GWEI 0.011, so no 12.5% replacement
    // fits under it) and it is held unmined past PUBLIC_TX_WAIT_MS. Then an anti-rug exit of the same
    // token T. Correct: the anti-rug exit's approval wrap re-sends T's approval on the stuck nonce at least
    // 12.5% above the stuck fees, within the anti-rug ceiling; the sell is signed on the next nonce;
    // approve-at-buy ends with no failure recorded; no acquire is re-entrant. RED under the named mutation
    // "approvePrivatelyLocked ignores the takeover grant": 24-16 SUMMARY. Since c7e27299 (AUD-TX-047,
    // D-423) the re-sent approval is the same transaction (same token, spender and amount), so
    // approve-at-buy reads it as its own approval landed under the taker's hash (approval.at-buy.settled,
    // alerted once as tx.takeover.same-transaction); it was preempted-by-antirug before.
    it(
        'antirug-takeover-of-stuck-approve-at-buy: an approve-at-buy stuck at the routine ceiling is re-sent on its nonce by the anti-rug exit of the same token, and ends with that re-sent approval landed as its own, with no failure',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({
                chain: 'base',
                dexType: 'v3',
                overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true', BASE_MAX_GAS_PRICE_GWEI: '0.011' },
            });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            // T's approve answers true to an eth_call or estimate, as a real ERC-20 does.
            node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            const seenAt = new Map<string, number>();
            const held = new Set<string>();
            await listen(sc);
            const fromLog = recordedLogs().length;
            const { buy } = await buyAndMine(sc);
            node.mine({ include: [] });
            node.mine({ include: [] });
            await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            const tApprovals = (): Submitted[] => node.submitted.filter((s) => isApproveOf(s, sc.token));
            await drivePublic(sc, { forMs: 30_000, held, seenAt, until: () => tApprovals().length > 0, holdIf: (s) => isApproveOf(s, sc.token) });
            const stuck = must(tApprovals()[0], 'stuck');
            expect(stuck.route).toBe('public');
            // Setup facts: no 12.5% replacement fits under the routine ceiling, and the approval's wait bound
            // elapses with it unmined, holding the wallet's next nonce.
            expect(must(stuck.tx.maxFeePerGas, 'stuck.tx.maxFeePerGas') * 9n).toBeGreaterThan(gweiWei('0.011') * 8n);
            await drivePublic(sc, { forMs: SETTLE_WAIT_MS + 6_000, held, seenAt, holdIf: (s) => isApproveOf(s, sc.token) && s.tx.nonce === stuck.tx.nonce });
            expect(node.minedCount(sc.wallet.address)).toBe(stuck.tx.nonce);
            const d = await dispatchAntiRug(sc, sc.dex, sc.token, sc.feeTier, tradeId);
            await drivePublic(sc, {
                forMs: 5 * 60_000,
                held,
                seenAt,
                until: () =>
                    d.settled() &&
                    opEntries('approval.at-buy.settled', fromLog).length +
                        opEntries('approval.preempted-by-antirug', fromLog).length +
                        opEntries('approval.at-buy.failed', fromLog).length >
                        0,
            });
            const resent = tApprovals().find((s) => s.tx.nonce === stuck.tx.nonce && s.hash !== stuck.hash && node.submitted.indexOf(s) >= d.from);
            const sell = node.submitted
                .slice(d.from)
                .find(
                    (s) => senderOf(s) === sc.wallet.address.toLowerCase() && s.tx.to !== null && getAddress(s.tx.to) === getAddress(sc.dex.swapRouterAddress),
                );

            expect(resent).toBeDefined();
            expect(
                bumped(stuck.tx.maxFeePerGas, must(resent, 'resent').tx.maxFeePerGas) &&
                    bumped(stuck.tx.maxPriorityFeePerGas, must(resent, 'resent').tx.maxPriorityFeePerGas),
            ).toBe(true);
            expect(atMost(must(resent, 'resent').tx.maxFeePerGas, antiRugCeiling)).toBe(true);
            expect(node.statusOf(must(resent, 'resent').hash)).toBe('mined');
            expect(sell?.tx.nonce).toBe(stuck.tx.nonce + 1);
            expect(opEntries('approval.at-buy.settled', fromLog)).toEqual([expect.objectContaining({ tradeId, hash: must(resent, 'resent').hash })]);
            expect(opEntries('tx.takeover.same-transaction', fromLog)).toEqual([
                expect.objectContaining({ nonce: stuck.tx.nonce, hash: must(resent, 'resent').hash }),
            ]);
            expect(opEntries('approval.preempted-by-antirug', fromLog)).toEqual([]);
            expect(opEntries('approval.at-buy.failed', fromLog)).toEqual([]);
            expect(opEntries('nonce.lock.reentrant')).toEqual([]);
            expect(d.result()).toBe(true);
        },
    );

    // Plan 24-16 Task 4 (D-58, plan check round 3; threat T-24-11613): a takeover acts on every settle
    // wait, not only once the ceiling blocks a replacement. Position U (the scenario token, base V3) is
    // held and approved; token T is sniped on base's V2 DEX, lands and is armed, and T's approve-at-buy is
    // sent well under the routine ceiling and held unmined, its first PUBLIC_TX_WAIT_MS wait still
    // running. Then an anti-rug exit of U, whose allowance already suffices, through exitTrigger.ts.
    // Correct: U's anti-rug sell is signed on the approval's nonce within one wake of queueing (before the
    // fake clock passes the approval's wait bound) with both fee fields at least 12.5% above the
    // approval's and within the anti-rug ceiling; no replacement of the approval is signed after U
    // queued; approve-at-buy ends preempted-by-antirug, logs approval.preempted-by-antirug, sends no
    // second approval (no retry) and records no failure (no failure alert, T's exit_failure_count
    // unchanged); T's allowance is still short and left to the exit-time approval (D-31); one alert names
    // both transactions. RED under the named mutation "approve-at-buy treats preempted-by-antirug as a
    // failure and re-sends its approval": 24-16 SUMMARY.
    it(
        "antirug-takeover-of-settling-approve-at-buy-below-ceiling: a settling approve-at-buy under the routine ceiling is taken over within one wake by another position's anti-rug sell, with no failure and no retry",
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            const routineCeiling = gweiWei(must(process.env.BASE_MAX_GAS_PRICE_GWEI, 'process.env.BASE_MAX_GAS_PRICE_GWEI'));
            const seenAt = new Map<string, number>();
            const held = new Set<string>();
            // U: the scenario token, bought, armed and approved (approve-at-buy landed).
            node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            await listen(sc);
            const { buy: uBuy } = await buyAndMine(sc);
            node.mine({ include: [] });
            node.mine({ include: [] });
            await waitAntiRugArmed(sc);
            const uTradeId = must(buyRow(sc), 'buyRow(sc)').id;
            installSellPath(sc, { bought: v3AmountOut(uBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            expect(opEntries('approval.at-buy.settled').map((e) => e.tradeId)).toEqual([uTradeId]);
            // T: a second token on base's V2 DEX, sniped 31 s later (past SNIPE_COOLDOWN_MS).
            const t = secondV2Launch(sc);
            node.setRead(t.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            await t.listen();
            await drivePublic(sc, { forMs: 31_000, held, seenAt });
            const fromLog = recordedLogs().length;
            await t.fire();
            const tApprovals = (): Submitted[] => node.submitted.filter((s) => isApproveOf(s, t.token));
            await drivePublic(sc, { forMs: 60_000, held, seenAt, until: () => tApprovals().length > 0, holdIf: (s) => isApproveOf(s, t.token) });
            const approval = must(tApprovals()[0], 'approval');
            const tTradeId = (sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(t.token) as { id: number }).id;
            const failuresBefore = failureCount(sc, tTradeId);
            // Setup facts: the approval is public, priced far under the routine ceiling, holds the wallet's
            // next nonce, and its first wait is still running.
            expect(approval.route).toBe('public');
            expect(must(approval.tx.maxFeePerGas, 'approval.tx.maxFeePerGas') * 4n).toBeLessThan(routineCeiling);
            expect(node.minedCount(sc.wallet.address)).toBe(approval.tx.nonce);
            const approvalSentAt = must(seenAt.get(approval.hash), 'seenAt.get(approval.hash)');
            await drivePublic(sc, { forMs: 4_000, held, seenAt });
            expect(Date.now() - approvalSentAt).toBeLessThan(SETTLE_WAIT_MS);
            const d = await dispatchAntiRug(sc, sc.dex, sc.token, sc.feeTier, uTradeId);
            await drivePublic(sc, {
                forMs: 5 * 60_000,
                held,
                seenAt,
                until: () =>
                    d.settled() && opEntries('approval.preempted-by-antirug', fromLog).length + opEntries('approval.at-buy.failed', fromLog).length > 0,
            });
            const wallet = sc.wallet.address.toLowerCase();
            const uSell = node.submitted
                .slice(d.from)
                .find((s) => senderOf(s) === wallet && s.tx.to !== null && getAddress(s.tx.to) === getAddress(sc.dex.swapRouterAddress));
            const tApprovalsAfter = tApprovals().filter((s) => node.submitted.indexOf(s) >= d.from);
            const preempted = opEntries('approval.preempted-by-antirug', fromLog);

            expect(uSell).toBeDefined();
            expect(must(uSell, 'uSell').tx.nonce).toBe(approval.tx.nonce);
            expect(must(seenAt.get(must(uSell, 'uSell').hash), 'seenAt.get(uSell.hash)') - approvalSentAt).toBeLessThan(SETTLE_WAIT_MS);
            expect(
                bumped(approval.tx.maxFeePerGas, must(uSell, 'uSell').tx.maxFeePerGas) &&
                    bumped(approval.tx.maxPriorityFeePerGas, must(uSell, 'uSell').tx.maxPriorityFeePerGas),
            ).toBe(true);
            expect(atMost(must(uSell, 'uSell').tx.maxFeePerGas, antiRugCeiling)).toBe(true);
            expect(tApprovalsAfter).toEqual([]);
            expect(preempted).toEqual([expect.objectContaining({ tradeId: tTradeId, nonce: approval.tx.nonce, allowance: '0', short: true })]);
            expect(opEntries('approval.at-buy.failed', fromLog)).toEqual([]);
            expect(
                recordedAlerts()
                    .slice(d.alertFrom)
                    .filter((a) => /APPROVE-AT-BUY FAILED/.test(a.message)),
            ).toEqual([]);
            expect(failureCount(sc, tTradeId)).toBe(failuresBefore);
            expect(
                recordedAlerts()
                    .slice(d.alertFrom)
                    .filter((a) => a.message.includes(approval.hash) && a.message.includes(must(uSell, 'uSell').hash)),
            ).toHaveLength(1);
            expect(d.result()).toBe(true);
            // T's position stays armed with its allowance short (left to its exit-time approval, D-31).
            expect(subscribedTo(sc, t.pair)).toBe(true);
        },
    );
});
