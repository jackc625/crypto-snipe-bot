// test/realpath/triage/AUD-EXIT-011.test.ts
// Phase 24 plan 24-03 Task 9 (R3, AC-16; card OD-43 / D-32): AUD-EXIT-011, the public fallback
// quotes first, then waits for an approve with no timeout, then swaps with the old quote as its
// floor, so a pool that moved during the approve makes the fallback revert.
//
// The site (re-read at HEAD), src/exitEngine.ts executePublicFallbackSell: getAmountsOut(held) ->
// minOut = computePublicMinOut(expectedOut, slippage) -> alert -> allowance(wallet, router); when it
// is short of the held balance, approve under withNonceLock and await approveTx.wait() -> the
// swapExactTokensForETHSupportingFeeOnTransferTokens(held, minOut, ...) with that pre-approve minOut.
//
// When the fallback needs an approval: the private leg's ensureApproval approves the balance held
// when the exit began, so the fallback's allowance is short only when the wallet holds MORE by the
// time the private leg gave up. Modelled here by a real one: another holder sends the wallet tokens
// (a real signed ERC-20 transfer, mined; fixtures/AUD-API-001-dashboard-sell.ts incomingHolder)
// after the private leg's approval.
//
// Proof on the real path, claim fallback-floor-from-pre-approve-quote: a real ETH V2 snipe, bought
// and armed; another wallet dumps 30 percent of the pool's tokens and the real stop-loss fires. The
// private leg's approve is mined, a holder's transfer of 10 percent more tokens is mined, and both
// private attempts miss their blocks, so the exit goes to the public fallback, quotes, and has to
// approve. That approve is mined, but the bot's receipt read for it is HELD (FakeNode.hold on
// eth_getTransactionReceipt; the test asserts the hold parked a call, so the approve wait really was
// in progress) while another wallet dumps 10 percent of the pool's tokens, moving the quote far
// more than the 5 percent exit slippage. Released, the bot builds its swap; the swap's calldata is
// read from its eth_estimateGas (ethers estimates before it signs). The router answers sells with
// its own constant-product math and refuses an output under amountOutMin, as a router does.
// The held read is the approve's own receipt wait: one held read on the bot's HTTP provider stalls
// every later call on it (AUD-TX-028), but nothing else the bot does decides this result.
// Correct: the swap's amountOutMin comes from a quote taken after the approval landed, so it does
// not exceed what the pool pays at the swap. Today: the pre-approve floor, above the post-approve
// quote, so the router refuses the swap (here already at its gas estimate, so no gas is spent): that
// exit fails, the position is saved exit_failed_held and counted as a failure, and only the next
// poll's new exit (fresh quote, allowance now in place) sells. During an anti-rug exit that retry is
// a routine one (two private attempts first; the finding's sibling note).
//
// Not claimed here, fallback-approve-wait-unbounded (the plan's second, "if reproducible", claim):
// the approve's wait() has no timeout inside withNonceLock at src/exitEngine.ts executePublic-
// FallbackSell, which is exactly an RC-10 site of AUD-EXIT-009 (its evidence cites the same lines;
// proven in test/realpath/triage/AUD-TX-002.test.ts). Claiming it again here would register one
// defect twice; it is fixed with AUD-EXIT-009 under D-04.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { Interface, getAddress } from 'ethers';
import { encodeResult, revertReason, type HoldHandle, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, v2AmountOut, type Scenario } from '../harness/world.ts';
import { heldPosition, incomingHolder } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { exitStateRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const SELLS = new Interface([
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
    'function approve(address spender, uint256 amount)',
]);
const APPROVE = must(SELLS.getFunction('approve'), "SELLS.getFunction('approve')").selector;
const FOT_SELL = must(
    SELLS.getFunction('swapExactTokensForETHSupportingFeeOnTransferTokens'),
    "SELLS.getFunction('swapExactTokensForETHSupportingFeeOnTransferTokens')",
).selector;

/** The router's answer to a V2 sell, simulated or mined: constant product, and the minimum output enforced. */
function installSellReads(sc: Scenario<'v2'>): void {
    const { node, token, weth, reserves } = sc;
    for (const sig of [
        'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
        'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
    ]) {
        node.setRead(sc.dex.routerAddress, sig, ({ args }) => {
            const [amountIn, minOut, path] = args as unknown as [bigint, bigint, string[]];
            if (path.length !== 2 || getAddress(must(path[0], 'path[0]')) !== getAddress(token) || getAddress(must(path[1], 'path[1]')) !== getAddress(weth))
                return revertReason('UniswapV2Router: INVALID_PATH');
            const out = v2AmountOut(amountIn, reserves.token, reserves.weth);
            if (out < minOut) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
            return encodeResult(['uint256[]'], [[amountIn, out]]);
        });
    }
}

describe('AUD-EXIT-011: the public fallback floor', () => {
    // Limit 240 s: two full exits with their private legs, in 200 ms fake-clock steps; measured 12.2
    // and 12.5 s alone, and (with 50 ms steps, before this step size) 180.5 s in the full railed run
    // at 48 s alone: under load the run is several times slower, so the limit keeps a wide margin.
    it(
        'fallback-floor-from-pre-approve-quote: a fallback sell that must approve first swaps with the floor of its pre-approve quote, above what the moved pool pays',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const holder = incomingHolder(sc, { bought: pos.bought, holding: pos.bought * 10n });
            installSellReads(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const fromLog = recordedLogs().length;
            const fromSubmit = node.submitted.length;
            const mine = (s: Submitted): void => void node.mine({ include: [s.hash] });
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });

            let receiptHold: HoldHandle | undefined;
            let sentTransfer = false;
            let firstSwapEstimate: { amountIn: bigint; minOut: bigint; quote: bigint } | undefined;
            const seenAt = new Map<string, number>();
            const fotEstimates = (): Array<{ data: string }> =>
                node.callLog
                    .filter((c) => c.method === 'eth_estimateGas' && c.selector === FOT_SELL && c.data !== undefined)
                    .map((c) => ({ data: must(c.data, 'c.data') }));
            let estimatesSeen = 0;
            /** Drive the chain one 200 ms step, as the network would, with this test's two interventions. */
            const step = async (): Promise<void> => {
                await vi.advanceTimersByTimeAsync(200);
                for (const s of node.submitted.slice(fromSubmit).filter((x) => x.status === 'accepted' && (x.tx.from ?? '').toLowerCase() === wallet)) {
                    if (s.route === 'bundle') {
                        // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): the buy's own approval (approve-at-buy,
                        // landed by heldPosition) covers the balance held when the exit began, so the private leg
                        // sends no approve; the holder's transfer is mined once its first private sell is seen
                        // (was: once its public approve was mined), so the fallback must approve as before.
                        if (!sentTransfer && s.tx.data.slice(0, 10) !== APPROVE) {
                            sentTransfer = true;
                            const t = await holder.send(pos.bought / 10n);
                            node.mine({ include: [t.hash], logs: [t.log] });
                        }
                        // Each private attempt's slot passes without it (12 s), as at a builder that skips it.
                        if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
                        if (Date.now() - must(seenAt.get(s.hash), 'seenAt.get(s.hash)') >= 12_000) {
                            node.mine({ include: [] });
                            seenAt.set(s.hash, Date.now());
                        }
                        continue;
                    }
                    const isApprove = s.tx.data.slice(0, 10) === APPROVE;
                    if (isApprove && !opLogged('exit.fallback.public.submit', fromLog)) {
                        // The private leg's approve: mined in the next block; then the holder's transfer.
                        mine(s);
                        if (!sentTransfer) {
                            sentTransfer = true;
                            const t = await holder.send(pos.bought / 10n);
                            node.mine({ include: [t.hash], logs: [t.log] });
                        }
                    } else if (isApprove && receiptHold === undefined) {
                        // The fallback's approve: mined, its receipt read held while the pool moves.
                        receiptHold = node.hold('eth_getTransactionReceipt');
                        mine(s);
                        const until = Date.now() + 10_000;
                        while (receiptHold.parkedNow === 0 && Date.now() < until) await vi.advanceTimersByTimeAsync(50);
                        await foreignTrade(sc, { sellTokens: sc.reserves.token / 10n });
                        receiptHold.release();
                    } else {
                        mine(s);
                    }
                }
                // The fallback's first swap, as the bot builds it (its gas estimate carries the calldata).
                const est = fotEstimates();
                if (firstSwapEstimate === undefined && receiptHold !== undefined && est.length > estimatesSeen) {
                    const [amountIn, minOut] = SELLS.decodeFunctionData(
                        'swapExactTokensForETHSupportingFeeOnTransferTokens',
                        must(est[estimatesSeen], 'est[estimatesSeen]').data,
                    ) as unknown as [bigint, bigint];
                    firstSwapEstimate = { amountIn, minOut, quote: v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth) };
                }
                estimatesSeen = est.length;
            };
            const end = Date.now() + 400_000;
            while (firstSwapEstimate === undefined) {
                if (Date.now() >= end) throw new Error('the fallback swap was not built within 400 s of fake time');
                await step();
            }
            const submit = opEntries('exit.fallback.public.submit', fromLog);
            // The scenario really happened: the fallback ran, had to approve, and its approve wait was held.
            expect(submit.length).toBeGreaterThanOrEqual(1);
            expect(receiptHold?.heldCount ?? 0).toBeGreaterThanOrEqual(1);
            expect(firstSwapEstimate.amountIn).toBe(pos.bought + pos.bought / 10n);
            expect(BigInt(String(must(submit[0], 'submit[0]').amountIn))).toBe(firstSwapEstimate.amountIn);

            // closes-finding: AUD-EXIT-011
            fixedBug(ctx, 'AUD-EXIT-011', {
                claim: 'fallback-floor-from-pre-approve-quote',
                correct: { floorWithinPostApproveQuote: true },
                actual: { floorWithinPostApproveQuote: firstSwapEstimate.minOut > 0n && firstSwapEstimate.minOut <= firstSwapEstimate.quote },
            });
            // Correct-behavior details (were: the swap carried the pre-approve floor, quote x 95 / 100, the
            // router refused it at the gas estimate and that exit failed): the fallback took its quote again
            // after the approval settled (exit.fallback.public.requoted) and the swap carries that floor
            // (fresh quote x 95 / 100, below the pre-approve one); no exit failed on INSUFFICIENT_OUTPUT_AMOUNT.
            const requoted = opEntries('exit.fallback.public.requoted', fromLog);
            expect(requoted.length).toBeGreaterThanOrEqual(1);
            expect(firstSwapEstimate.minOut).toBe((BigInt(String(must(requoted[0], 'requoted[0]').quote)) * 95n) / 100n);
            expect(firstSwapEstimate.minOut).toBeLessThan((BigInt(String(must(submit[0], 'submit[0]').expectedOut)) * 95n) / 100n);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some(
                        (l) =>
                            l.obj?.op === 'exit.full.failed' &&
                            /INSUFFICIENT_OUTPUT_AMOUNT/.test(String((l.obj.err as Error | undefined)?.message ?? l.obj.err)),
                    ),
            ).toBe(false);
            // The fallback sell executes and the position closes (teardown deletes its exit_state row).
            // Since plan 24-05 (AUD-EXIT-020, OD-42, D-36) the exit_state row is deleted only once the
            // sell is final at the confirmation depth, so once the sell has mined the chain goes on, one
            // block per 12 s.
            const sellUntil = Date.now() + 400_000;
            const sold = (): boolean => node.submitted.slice(fromSubmit).some((x) => x.tx.data.slice(0, 10) === FOT_SELL && node.succeeded(x.hash));
            let nextBlock = Date.now() + 12_000;
            while (exitStateRow(sc, pos.tradeId) !== undefined && Date.now() < sellUntil) {
                await step();
                if (Date.now() >= nextBlock) {
                    if (sold()) node.mine({ include: [] });
                    nextBlock = Date.now() + 12_000;
                }
            }
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
            expect(node.submitted.slice(fromSubmit).some((x) => x.tx.data.slice(0, 10) === FOT_SELL && node.succeeded(x.hash))).toBe(true);
        },
    );
});
