import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { positionLogFields } from '../chain/positionRef.ts';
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
