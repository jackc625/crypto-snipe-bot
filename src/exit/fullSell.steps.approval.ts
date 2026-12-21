import type { Contract, TransactionRequest } from 'ethers';
import type { ChainContext, DexConfigV2 } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import { currentTakeover } from '../submission/txSettle.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import { nonceLockOptsForExit, ANTIRUG_PRIVATE_MIN_OUT } from './sellPolicy.ts';
import { buildV2SellTx, buildV3SellTx, ensureApproval } from './sellTx.ts';
import { routineSellFloor, emergencySellFloor, routineSellNotSent, sellQuoteUsable } from './sellFloor.ts';
import type { FullSellRun } from './fullSell.steps.ts';

export async function takeRoutineFloor(ctx: ChainContext, run: FullSellRun, sellLock: SellLockHeld, balance: bigint): Promise<boolean> {
    const { dex, tokenAddress, feeTier, ref, position, attempt, nonClosing } = run;
    if (run.reason !== 'anti-rug') {
        // Plan 24-18 Task 6 (AUD-API-004, D-48): Emergency Sell All's floor is 15% under the same net quote.
        const f =
            run.reason === 'operator-emergency'
                ? await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance)
                : await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
        if (!f.ok) {
            await routineSellNotSent(ctx, tokenAddress, ref, run.reason, balance, f.cause);
            // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the enumerated no-floor outcome; nothing of this
            // attempt is signed yet, so it is not a failed exit (24-16's rule; plan check round 3). Plan
            // 24-18 Task 6: Emergency Sell All names it no-sell-quote (the same uncounted outcome).
            await nonClosing(position, run.reason, run.reason === 'operator-emergency' ? 'no-sell-quote' : 'no-floor', {
                countsAsFailure: attempt.signedAny,
                detail: f.cause,
            });
            return false;
        }
        sellQuoteUsable(ctx, tokenAddress, ref);
        run.routineFloor = f.floor;
        ctx.log.info(
            {
                token: tokenAddress,
                reason: run.reason,
                ...positionLogFields(ref),
                amountIn: balance.toString(),
                quote: f.quote.toString(),
                floor: f.floor.toString(),
                slippageBps: f.slippageBps,
                op: 'exit.sell.floor',
            },
            'Routine sell floor from a fresh sell quote of the amount sold',
        );
    }
    return true;
}

export async function approveForSell(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    balance: bigint,
    gasLimit: bigint,
): Promise<{ txBuilder: () => Promise<TransactionRequest>; approvedAtExit: boolean }> {
    const { dex, tokenAddress, feeTier, lockOpts, budget, ticket, markSigned } = run;
    // The private sell's amountOutMin at build time: 0 only for an anti-rug exit (an exit an
    // anti-rug exit of the same token upgraded is one, AUD-EXIT-014), the routine floor otherwise.
    const privateSellMinOut = (): bigint => {
        if (run.reason === 'anti-rug' || ticket?.promoted === true) return ANTIRUG_PRIVATE_MIN_OUT;
        if (run.routineFloor === null) throw new Error('a routine private sell was built with no floor');
        return run.routineFloor;
    };

    // Build txBuilder for MEV-protected submission. The private-leg approval
    // signs a tx, so it routes through withNonceLock too (D-NONCE-AUTHORITY-ALL
    // — EVERY signing site, including approvals).
    let txBuilder: () => Promise<TransactionRequest>;
    let approvedAtExit = false;
    // Plan 24-18 Task 6 (AUD-API-004, D-48): a dashboard sell's budget starts right before an exit-time approval
    // is signed (the exit's first acquisition that signs), and is checked there.
    const approvalBeforeSign =
        budget === undefined
            ? undefined
            : (): void => {
                  budget.begin('approval-acquisition');
                  budget.check();
              };
    if (dex.dexType === 'v3' && feeTier != null) {
        // Plan 24-12 Task 10 (D-57): the takeover grant is read first, whatever the call-time reason.
        await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                approvedAtExit = await ensureApproval(
                    token,
                    dex.swapRouterAddress,
                    balance,
                    ctx.wallet.address,
                    ctx,
                    takeover,
                    tokenAddress,
                    { reason: run.reason, ticket },
                    approvalBeforeSign,
                );
                if (approvedAtExit) markSigned();
            },
            { ...nonceLockOptsForExit(run.reason, 'approve', ticket), ...lockOpts },
        );
        txBuilder = buildV3SellTx(dex, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, feeTier, gasLimit, privateSellMinOut);
    } else {
        const v2 = dex as DexConfigV2;
        await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                const takeover = currentTakeover(ctx.chain.name, ctx.wallet.address);
                approvedAtExit = await ensureApproval(
                    token,
                    v2.routerAddress,
                    balance,
                    ctx.wallet.address,
                    ctx,
                    takeover,
                    tokenAddress,
                    { reason: run.reason, ticket },
                    approvalBeforeSign,
                );
                if (approvedAtExit) markSigned();
            },
            { ...nonceLockOptsForExit(run.reason, 'approve', ticket), ...lockOpts },
        );
        txBuilder = buildV2SellTx(v2, tokenAddress, ctx.chain.wethAddress, ctx.wallet.address, balance, gasLimit, privateSellMinOut);
    }
    return { txBuilder, approvedAtExit };
}

export async function requoteAfterApproval(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    balance: bigint,
    approvedAtExit: boolean,
): Promise<boolean> {
    const { dex, tokenAddress, feeTier, ref, ticket, position, attempt, nonClosing } = run;
    if (approvedAtExit && run.routineFloor !== null && run.reason !== 'operator-emergency' && !(run.reason === 'anti-rug' || ticket?.promoted === true)) {
        const g = await routineSellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
        if (!g.ok) {
            await routineSellNotSent(ctx, tokenAddress, ref, run.reason, balance, g.cause);
            // Plan 24-17 Task 5 (AUD-EXIT-007, D-35): the no-floor outcome after this attempt signed its
            // exit-time approval: an attempt that signed counts once (the default through signedAny).
            await nonClosing(position, run.reason, 'no-floor', { countsAsFailure: attempt.signedAny, detail: g.cause });
            return false;
        }
        run.routineFloor = g.floor;
        ctx.log.info(
            {
                token: tokenAddress,
                reason: run.reason,
                ...positionLogFields(ref),
                amountIn: balance.toString(),
                quote: g.quote.toString(),
                floor: g.floor.toString(),
                slippageBps: g.slippageBps,
                op: 'exit.sell.floor-requoted',
            },
            'Routine sell floor taken again after the exit-time approval settled (D-32)',
        );
    }
    return true;
}
