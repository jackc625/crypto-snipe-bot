import { Contract } from 'ethers';
import type { ChainContext, DexConfigV2 } from '../chain/index.ts';
import { ERC20_ABI, ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock, type NonceLockOptions } from '../infra/concurrency/nonceAuthority.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import { type FullSellReason, nonceLockOptsForExit, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { openPublicFallbackV2Run, approveFallbackV2, swapFallbackV2 } from './publicFallbackV2.steps.ts';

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
    const { floorFor, refuse } = run;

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
    const currentAllowance = await readContract(ctx, {
        address: tokenAddress,
        abi: ERC20_ABI,
        fn: 'allowance',
        args: [ctx.wallet.address, dex.routerAddress],
        runner: ctx.wallet,
        role: 'held',
    });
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
        (nonceHeld) => swapFallbackV2(ctx, run, sellLock, nonceHeld, token, router, minOut, deadline),
        { ...nonceLockOptsForExit(reason, 'sell', lockOpts.ticket), ...lockOpts },
    );
    return { sent: true, hash: txHash };
}
