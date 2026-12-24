import { Contract } from 'ethers';
import type { ChainContext, DexConfigV3 } from '../chain/index.ts';
import { ERC20_ABI, V3_SWAP_ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, type NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import { type FullSellReason, nonceLockOptsForExit, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { openPublicFallbackV3Run, approveFallbackV3, swapFallbackV3 } from './publicFallbackV3.steps.ts';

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
    const { floorFor, refuse } = run;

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
    const currentAllowance = await readContract(ctx, {
        address: tokenAddress,
        abi: ERC20_ABI,
        fn: 'allowance',
        args: [ctx.wallet.address, dex.swapRouterAddress],
        runner: ctx.wallet,
        role: 'held',
    });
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
    const minOut = f.floor;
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
        (nonceHeld) => swapFallbackV3(ctx, run, sellLock, nonceHeld, token, swapRouter, swapData, minOut, deadline),
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash };
}
