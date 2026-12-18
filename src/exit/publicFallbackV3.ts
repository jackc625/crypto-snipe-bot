import { ethers, Contract } from 'ethers';
import type { TransactionRequest } from 'ethers';
import { floorFromQuote, pctToBps } from '../submission/minOut.ts';
import type { ChainContext, DexConfigV3 } from '../chain/index.ts';
import { V3_SWAP_ROUTER_ABI } from '../infra/abis.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, type NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import { type FullSellReason, nonceLockOptsForExit, fallbackSlippagePct, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { sendAsTakeover, exitSettleLeg, settleExitSend } from './sellTx.ts';
import { sellQuoteForFloor, adoptFallbackUpgrade } from './sellFloor.ts';
import { openPublicFallbackV3Run, approveFallbackV3 } from './publicFallbackV3.steps.ts';

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; D-17, D-28, D-57, D-58, D-92): the V3 public fallback, the
 * V3 counterpart of {@link executePublicFallbackSell}, run when a V3 position's private sell did not land
 * (before it, a V3 position had no fallback and the exit ended with nothing sent). One SwapRouter02
 * exactInputSingle of the re-fetched held balance (in a multicall with a deadline, as the private V3 sell),
 * sent publicly, its fees capped by the exit leg's ceiling (publicFeeOverrides), settled through the settle
 * helper (settleExitSend: bounded wait, chain truth, the D-57/D-58 takeover with kind sell, the token and
 * the anti-rug upgrade signal, exactly as the V2 fallback). Its amountOutMinimum is
 * floorFromQuote(<a fresh QuoterV2 quote of the held amount>, <the reason's slippage in bps>)
 * (fallbackSlippagePct: the routine exit slippage, or for anti-rug MEV_SELL_ANTIRUG_SLIPPAGE_PCT with its
 * 10 % floor; D-28's 0 is only the PRIVATE anti-rug attempt's). It is never 0: when the quote fails or is
 * 0, or the floor would round to 0, nothing is built or signed (op exit.sell.no-floor) and `sent: false`
 * comes back with the cause. A short allowance is approved first, publicly and capped (D-92, as the V2
 * fallback's own approval), and the floor is then taken again from a fresh quote (D-32).
 */
export async function executePublicFallbackSellV3(
    ctx: ChainContext,
    sellLock: SellLockHeld,
    dex: DexConfigV3,
    token: Contract,
    tokenAddress: string,
    heldBalance: bigint,
    feeTier: number,
    reason: FullSellReason,
    ref: PositionRef,
    lockOpts: NonceLockOptions,
    onSent: () => void,
    rec?: ExitAttemptRecorder,
    beforeSend?: () => void,
): Promise<{ sent: true; hash: string } | { sent: false; cause: string }> {
    const run = openPublicFallbackV3Run(ctx, sellLock, dex, tokenAddress, heldBalance, feeTier, reason, ref, lockOpts, onSent, rec, beforeSend);
    const { floorFor, refuse, sent, sellSigned, position } = run;

    let f = await floorFor(heldBalance);
    if (!f.ok) return refuse(f.cause, 'v3-public-fallback');
    ctx.log.info(
        {
            token: tokenAddress,
            reason,
            dexType: 'v3',
            amountIn: heldBalance.toString(),
            expectedOut: f.quote.toString(),
            minOut: f.floor.toString(),
            slippagePct: run.slippagePct,
            op: 'exit.fallback.public.submit',
        },
        'Public-mempool fallback sell (V3; private escalation did not land)',
    );

    // Approval (nonce-locked, public and capped, D-92). The private leg of this exit approved the same
    // spender, so it is usually in place; it fires only when the allowance is short.
    const currentAllowance: bigint = await token.allowance(ctx.wallet.address, dex.swapRouterAddress);
    if (currentAllowance < heldBalance) {
        await withNonceLock(ctx.chain.name, ctx.wallet.address, (held) => approveFallbackV3(ctx, run, sellLock, held, token, currentAllowance), {
            ...nonceLockOptsForExit(reason, 'approve', lockOpts.ticket),
            ...lockOpts,
        });
        // D-32: the approval waited while the pool may have moved, so the floor's quote is taken again.
        f = await floorFor(heldBalance);
        if (!f.ok) return refuse(f.cause, 'v3-public-fallback-requote');
        ctx.log.info(
            {
                token: tokenAddress,
                reason,
                dexType: 'v3',
                amountIn: heldBalance.toString(),
                quote: f.quote.toString(),
                minOut: f.floor.toString(),
                slippagePct: run.slippagePct,
                op: 'exit.fallback.public.requoted',
            },
            'V3 public fallback floor taken again after its approval settled (D-32)',
        );
    }
    let minOut = f.floor;
    const swapRouter = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI, ctx.wallet);
    const swapData = (amountIn: bigint, amountOutMinimum: bigint): string =>
        swapRouter.interface.encodeFunctionData('exactInputSingle', [
            {
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                fee: feeTier,
                recipient: ctx.wallet.address,
                amountIn,
                amountOutMinimum,
                sqrtPriceLimitX96: 0n,
            },
        ]);
    const deadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    const hash = await withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // D-57: the takeover grant first, whatever the call-time reason.
            const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
            // AUD-EXIT-037 (WR-12): a promotion since the fallback began makes this swap an anti-rug sell (see the V2 fallback).
            const upgraded = await adoptFallbackUpgrade(ctx, { reason, ticket: lockOpts.ticket, tokenAddress, ref, slippagePct: run.slippagePct }, (pct) =>
                floorFor(heldBalance, pct),
            );
            if (upgraded !== null) {
                run.slippagePct = upgraded.slippagePct;
                minOut = upgraded.floor;
            }
            if (takeover !== null) {
                rec?.contest(takeover.payload.hashes);
                const taken = await sendAsTakeover(
                    ctx,
                    takeover,
                    async () => ({ ...(await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)])), from: undefined }),
                    tokenAddress,
                    'sell',
                    sellSigned,
                );
                rec?.clearContest();
                if (taken !== null) {
                    sent();
                    ctx.log.info(
                        { token: tokenAddress, reason, dexType: 'v3', txHash: taken, op: 'exit.fallback.public.mined' },
                        'V3 public-mempool fallback sell mined (on the lent nonce)',
                    );
                    return taken;
                }
            }
            const feeOverrides = await publicFeeOverrides(ctx, exitSettleLeg({ reason, ticket: lockOpts.ticket }), {
                alert: (m) => sendCtxAlert(ctx, m),
                logSink: ctx.log,
            });
            // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): signed, recorded in the exit attempt, then broadcast (the wallet's
            // own sendTransaction steps, as the V2 fallback).
            const swapReq = await swapRouter.multicall.populateTransaction(deadline, [swapData(heldBalance, minOut)], feeOverrides);
            const swapPop = await ctx.wallet.populateTransaction(swapReq);
            delete swapPop.from;
            const swapRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(swapPop));
            sellSigned({ hash: ethers.keccak256(swapRaw), nonce: Number(swapPop.nonce) });
            if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the V3 fallback sell through');
            const stx = await ctx.wallet.provider.broadcastTransaction(swapRaw);
            sent();
            // An upgraded routine exit takes its own stuck sell over with a sell rebuilt with anti-rug
            // settings: the balance still held, a fresh quote, the anti-rug slippage floor (never 0: no
            // usable quote means no rebuild).
            const rebuildAntiRug = async (): Promise<TransactionRequest> => {
                const held: bigint = await token.balanceOf(ctx.wallet.address);
                const quote = await sellQuoteForFloor(ctx, position, held);
                if (quote === null) throw new Error('the V3 fallback rebuild has no usable quote for its floor');
                const antiRugFloor = floorFromQuote(quote, pctToBps(Math.min(fallbackSlippagePct('anti-rug'), 99)));
                const antiRugDeadline = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
                return { ...(await swapRouter.multicall.populateTransaction(antiRugDeadline, [swapData(held, antiRugFloor)])), from: undefined };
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
                { token: tokenAddress, reason, dexType: 'v3', txHash: minedHash, signedTxHash: stx.hash, op: 'exit.fallback.public.mined' },
                'V3 public-mempool fallback sell mined',
            );
            return minedHash;
        },
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash };
}
