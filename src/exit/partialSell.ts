import { Contract } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { tryAcquireSellLock, releaseSellLock, type SellLockRelease } from '../infra/concurrency/exitManager.ts';
import { createNonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import type { PartialTier } from './config.ts';
import type { ExitStateData } from './strategyMath.ts';
import { ExitPreemptedByAntiRug } from './sellTx.ts';
import { monitorClosed } from './liveState.ts';
import { rearmPollOrAlert } from './nonClosing.ts';
import { watchExitAttempt } from './attempts.ts';
import { openPartialSellRun, partialFinalityHandler } from './partialSell.steps.ts';
import { partialSellAllowed, floorAndApprove, submitPartial } from './partialSell.steps.sell.ts';
import { recordPartial, closeAfterPartial } from './partialSell.steps.record.ts';

/**
 * Execute a partial sell for one or more tiers combined.
 * Per D-07: percentage of ORIGINAL buy amount.
 * Per D-08: combined into single TX for gap sells.
 * Per D-09: same V2/V3 sell path with reduced amount.
 * Per D-10: recorded as 'partial_sell' trade row.
 * Per D-11: high-water mark NOT reset after partial sell.
 * Routes through sendTxWithRetry for MEV protection.
 * On failure: logs warning, does NOT kill the exit monitor (Pitfall 6).
 */
export async function executePartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): Promise<boolean> {
    // AUD-EXIT-014 (OD-45, D-03): the partial sell's nonce-lock ticket. An anti-rug exit of the same
    // token promotes it (requestAntiRugUpgrade): each locked body reads the flag as its first
    // statement and, when set, returns without signing; the partial then resolves false (nothing
    // sold, no tier completed, no failure recorded) and the anti-rug dispatch, handed the sell lock,
    // sells the position.
    const ticket = createNonceLockTicket();
    const sellLock = tryAcquireSellLock(ctx.chain.name, tokenAddress, { ticket, holder: 'partial-sell' });
    if (!sellLock) {
        ctx.log.info({ token: tokenAddress }, 'Sell lock held, skipping partial sell this cycle');
        return false;
    }
    const run = openPartialSellRun(ctx, sellLock, dex, tokenAddress, feeTier, tiers, state, currentMultiple, ticket);
    const { ref } = run;
    const onPartialFinality = partialFinalityHandler(ctx, run);

    try {
        if (!partialSellAllowed(ctx, sellLock, run)) return false;
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });

        // Clamp sell amount to actual balance (Pitfall 7: gap sell exceed)
        const actualSellAmount = sellAmount > balance ? balance : sellAmount;
        if (actualSellAmount === 0n) {
            ctx.log.warn({ token: tokenAddress }, 'Partial sell amount is 0, skipping');
            return false;
        }

        const txBuilder = await floorAndApprove(ctx, run, sellLock, token, actualSellAmount);
        if (txBuilder === false) return false;
        const sent = await submitPartial(ctx, run, sellLock, txBuilder, actualSellAmount, onPartialFinality);
        if (sent === false) return false;
        const { txHash, pRec } = sent;

        await recordPartial(ctx, run, sellLock, txHash, pRec, actualSellAmount);

        return await closeAfterPartial(ctx, run, sellLock, token, txHash);
    } catch (e) {
        if (e instanceof ExitPreemptedByAntiRug) {
            // Plan 24-12 Task 12 (D-57): the partial sell's settling approval was taken over by an anti-rug op;
            // nothing executed, nothing is counted, the next poll re-evaluates (the settle sent the one alert).
            ctx.log.warn(
                {
                    token: tokenAddress,
                    what: e.what,
                    nonce: e.outcome.nonce,
                    takeoverHash: e.outcome.takeoverHash,
                    takenBy: e.outcome.takenBy,
                    op: 'exit.preempted-by-antirug',
                },
                'Partial sell cancelled: an anti-rug op took its settling nonce over',
            );
            const partialRec = run.partialRec;
            if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec.owns(h)))
                partialRec.resolve('preempted-by-antirug', { takeoverHash: e.outcome.takeoverHash, takenBy: e.outcome.takenBy, nonce: e.outcome.nonce });
            return false;
        }
        // Pitfall 6: partial sell failure does NOT kill exit monitor
        ctx.log.warn({ err: e, token: tokenAddress, op: 'exit.partial.failed' }, 'Partial sell failed, will retry next cycle');
        return false;
    } finally {
        run.partialRowSettled();
        // Plan 24-17 Task 10 (D-36): an attempt this sell did not settle is decided from chain truth each block.
        const pr = run.partialRec;
        if (pr !== null && pr.id !== null && pr.unresolved()) watchExitAttempt(ctx, pr.id);
        const released: SellLockRelease = releaseSellLock(ctx.chain.name, tokenAddress);
        // AUD-TX-032 (D-93): as in executeFullSell, the run's wallet hold ends here unless it passed
        // to the waiting anti-rug dispatch with the sell lock.
        if (released !== 'handed-off') ticket.finish();
        // Plan 24-27 Task 3 (AUD-EXIT-033, CR-08): a caller that cleared the token's poll while this partial
        // held the sell lock (a refused force-sell or Emergency Sell All) left the position with no poll; it
        // is re-armed here, once the partial's tiers are stored, when the position is still held. Not when the
        // lock went to a waiting anti-rug dispatch (its own outcome re-arms), nor for a closed monitor.
        if (released === 'upgrade-cancelled' || (released !== 'handed-off' && !monitorClosed(state)))
            await rearmPollOrAlert(ctx, dex, tokenAddress, feeTier, ref);
    }
}
