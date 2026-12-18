import { ethers, Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import type { ChainContext, DexConfigV2 } from '../chain/index.ts';
import { ROUTER_ABI } from '../infra/abis.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, type NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import { type FullSellReason, nonceLockOptsForExit, fallbackSlippagePct, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { sendAsTakeover, exitSettleLeg, settleExitSend } from './sellTx.ts';
import { adoptFallbackUpgrade } from './sellFloor.ts';
import { openPublicFallbackV2Run, approveFallbackV2 } from './publicFallbackV2.steps.ts';

/**
 * The GUARANTEED public-mempool fallback sell (Finding A). Promotes the
 * mainnet-proven recover-sell-ladys.ts logic into the engine: quote → approve (if
 * needed) → swapExactTokensForETHSupportingFeeOnTransferTokens (fee-on-transfer-
 * safe). Both the approval AND the swap each run inside withNonceLock so the
 * per-wallet nonce authority serializes them (D-NONCE-AUTHORITY-ALL). The
 * `amountIn` is the RE-FETCHED held balance (sell only what is still held).
 *
 * Plan 24-27 Task 2 (AUD-EXIT-030, AUD-EXIT-031; 24-REVIEW.md CR-05, CR-06; D-250, D-48): the floor is
 * floorFromQuote(<sellQuoteForFloor of the held amount>, <the reason's slippage in bps>): the quote of the
 * amount the pair receives net of the position's measured sell tax (or the chain maximum), so a taxed
 * token's fallback is not refused by the router (CR-06). It is never 0, for every exit reason: when that
 * quote fails or is 0, or the floor would round to 0, nothing is built or signed (op exit.sell.no-floor)
 * and `sent: false` comes back with the cause; the caller keeps the position held and armed, as for the
 * V3 fallback. This replaces, for the public fallback, the 24-16 reading of D-59 that sold into a drained
 * pool at 0 (CR-05). Returns the real on-chain tx hash when sent.
 */
export async function executePublicFallbackSell(
    ctx: ChainContext,
    sellLock: SellLockHeld,
    dex: DexConfigV2,
    token: Contract,
    tokenAddress: string,
    heldBalance: bigint,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions = {},
    onSent: () => void = () => undefined,
    rec?: ExitAttemptRecorder,
    beforeSend?: () => void,
): Promise<{ sent: true; hash: string } | { sent: false; cause: string }> {
    const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.wallet);
    const run = openPublicFallbackV2Run(ctx, sellLock, dex, tokenAddress, heldBalance, reason, ref, lockOpts, onSent, rec, beforeSend);
    const { floorFor, refuse, sent, sellSigned, path } = run;

    let f = await floorFor(heldBalance, run.slippagePct);
    if (!f.ok) return refuse(f.cause, 'v2-public-fallback');
    const expectedOut = f.quote;
    let minOut = f.floor;

    ctx.log.info(
        {
            token: tokenAddress,
            reason,
            amountIn: heldBalance.toString(),
            expectedOut: expectedOut.toString(),
            minOut: minOut.toString(),
            slippagePct: run.slippagePct,
            op: 'exit.fallback.public.submit',
        },
        'Public-mempool fallback sell (private escalation did not land)',
    );
    // Approval (nonce-locked). Only fires when the current allowance is short.
    const currentAllowance: bigint = await token.allowance(ctx.wallet.address, dex.routerAddress);
    if (currentAllowance < heldBalance) {
        await withNonceLock(ctx.chain.name, ctx.wallet.address, (held) => approveFallbackV2(ctx, run, sellLock, held, token, currentAllowance), {
            ...nonceLockOptsForExit(reason, 'approve', lockOpts.ticket),
            ...lockOpts,
        });
        // Plan 24-16 Task 6 (AUD-EXIT-011, OD-43, D-32): the approval waited (a bounded settle) while the
        // pool may have moved, so the floor's quote is taken again now, right before the swap.
        // Plan 24-27 (AUD-EXIT-030, D-250): the requote refuses a 0 floor too.
        f = await floorFor(heldBalance, run.slippagePct);
        if (!f.ok) return refuse(f.cause, 'v2-public-fallback-requote');
        minOut = f.floor;
        ctx.log.info(
            {
                token: tokenAddress,
                reason,
                amountIn: heldBalance.toString(),
                preApproveQuote: expectedOut.toString(),
                quote: f.quote.toString(),
                minOut: minOut.toString(),
                slippagePct: run.slippagePct,
                op: 'exit.fallback.public.requoted',
            },
            'Public fallback floor taken again after its approval settled (D-32)',
        );
    }

    // The swap (nonce-locked). Fee-on-transfer-safe variant + a generous deadline
    // (promoted from recover-sell-ladys.ts:76-80).
    const deadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    const txHash = await withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // Plan 24-12 Task 10 (D-57): the takeover grant first (see the approval body above).
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            // Plan 24-27 Task 5 (AUD-EXIT-037, WR-12): an anti-rug exit of the token may have promoted this routine
            // exit since the fallback began (its quote, its approval, its wait for this lock). The swap is then an
            // anti-rug sell: its floor is taken again at the anti-rug slippage, and it is priced on the anti-rug leg.
            const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct: run.slippagePct }, (pct) =>
                floorFor(heldBalance, pct),
            );
            if (upgraded !== null) {
                run.slippagePct = upgraded.slippagePct;
                minOut = upgraded.floor;
            }
            if (takeover !== null) {
                // Plan 24-17 Task 10 (D-57): the taker's attempt records the stuck hashes it races (contested).
                rec?.contest(takeover.payload.hashes);
                const taken = await sendAsTakeover(
                    ctx,
                    takeover,
                    async () => ({
                        ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                            heldBalance,
                            minOut,
                            path,
                            ctx.wallet.address,
                            deadline,
                        )),
                        from: undefined,
                    }),
                    tokenAddress,
                    'sell',
                    sellSigned,
                );
                rec?.clearContest();
                if (taken !== null) {
                    sent();
                    ctx.log.info(
                        { token: tokenAddress, reason, txHash: taken, op: 'exit.fallback.public.mined' },
                        'Public-mempool fallback sell mined (on the lent nonce)',
                    );
                    return taken;
                }
            }
            // AUD-TX-019 (OD-55, D-17): the fee ethers would fill, clamped to the leg's total gas-price
            // ceiling (the anti-rug one for an anti-rug exit, or a routine one promoted to it, AUD-EXIT-037); above it
            // the sell is not sent (alerted).
            const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
                alert: (m) => sendCtxAlert(ctx, m),
                logSink: ctx.log,
            });
            // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast.
            // The steps the wallet's own sendTransaction runs (populate, drop `from`, sign, broadcast through the
            // wallet's provider), so the signed bytes and the RPC calls are the same, with the signed hash reported to
            // the exit attempt in between (a throw there broadcasts nothing).
            const swapReq = await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                heldBalance,
                minOut,
                path,
                ctx.wallet.address,
                deadline,
                feeOverrides,
            );
            const swapPop = await ctx.wallet.populateTransaction(swapReq);
            delete swapPop.from;
            const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
            sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
            if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the fallback sell through');
            const stx = await ctx.wallet.provider.broadcastTransaction(swapRaw);
            sent();
            // Plan 24-12 Task 12 (AUD-EXIT-009, AUD-EXIT-010; OD-54, OD-42; D-04, D-05, D-36, D-57, D-58): the
            // fallback sell settles through the settle helper (was an unbounded wait() whose errors fell into
            // the generic catch): our own repriced copy that mined is our sell under its hash, a status-0
            // receipt is recorded as a revert naming its hash. An upgraded routine exit (antirug-takeover-due)
            // takes its own stuck sell over with a sell rebuilt with anti-rug settings: a fresh quote and the
            // anti-rug slippage floor (MEV_SELL_ANTIRUG_SLIPPAGE_PCT), for the balance still held. Plan 24-27
            // (AUD-EXIT-030, AUD-EXIT-031, D-250): floored at the net-of-tax quote and never 0, as the V3
            // fallback's rebuild (no usable floor means no rebuild).
            const rebuildAntiRug = async (): Promise<TransactionRequest> => {
                const held: bigint = await token.balanceOf(ctx.wallet.address);
                const g = await floorFor(held, fallbackSlippagePct('anti-rug'));
                if (!g.ok) throw new Error(`the V2 fallback rebuild has no usable floor: ${g.cause}`);
                const antiRugMinOut = g.floor;
                const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                return {
                    ...(await router.swapExactTokensForETHSupportingFeeOnTransferTokens.populateTransaction(
                        held,
                        antiRugMinOut,
                        path,
                        ctx.wallet.address,
                        antiRugDeadline,
                    )),
                    from: undefined,
                };
            };
            const minedHash = await settleExitSend(ctx, stx, {
                reason,
                ticket: lockOpts.ticket,
                what: 'sell',
                tokenAddress,
                rebuild: rebuildAntiRug,
                onSigned: rec?.onSettleSigned,
            });
            ctx.log.info(
                { token: tokenAddress, reason, txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
                'Public-mempool fallback sell mined',
            );
            return minedHash;
        },
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash: txHash };
}
