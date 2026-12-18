import { ethers, Contract } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { getExitState, updateTradeBlockById, markExitAttemptReorgedOut } from '../infra/db/index.ts';
import type { ExitAttemptRow, ExitAttemptState, UnresolvedExitAttempt } from '../infra/db/index.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { startInclusionRecheck } from '../submission/mev/reconciliation.ts';
import type { PositionRef } from '../chain/positionRef.ts';
import type { ExitStateRow } from './strategyMath.ts';
import { sellRowForRemoval, removedRowText, logRemovedSellRow, deleteRemovedSellRow, restoreHeldAfterReorg } from './reorg.ts';
import { dustThresholdFor, teardownGenuineClose, beginPendingClose } from './positionMemory.ts';

/** The tier targets a partial attempt sells (its tier_target JSON). */
export function attemptTargets(row: Pick<ExitAttemptRow, 'tier_target'>): string[] {
    try {
        const v: unknown = row.tier_target ? JSON.parse(row.tier_target) : [];
        return Array.isArray(v) ? v.map((x) => String(x)) : [];
    } catch {
        return [];
    }
}

export type ExitAttemptDecision = { kind: 'resolved'; state: Exclude<ExitAttemptState, 'signed'> } | { kind: 'open'; why: string };

/**
 * The close of a trade position whose landed sale, recorded from chain truth (recordAttemptFromChain), left the
 * wallet at or below dust. Final at the confirmation depth: the genuine-close teardown. Not yet final (AUD-EXIT-020,
 * D-36): plan 24-31 Task 4 (AUD-EXIT-053, WR-71) closes it in memory first (beginPendingClose: the buy row sold, its
 * poll, anti-rug and monitor state ended, so no poll in that window runs an exit of the empty wallet), and the
 * sale's finality re-check deletes exit_state at the depth (a reorg restores the position from it), as the live
 * path does.
 */
export async function closeRecordedSale(
    ctx: ChainContext,
    row: UnresolvedExitAttempt,
    ref: Extract<PositionRef, { kind: 'trade' }>,
    tokenAddress: string,
    hash: string,
    receipt: ethers.TransactionReceipt,
    sellRowId: number,
): Promise<ExitAttemptDecision> {
    const depth = ctx.chain.confirmDepth ?? 3;
    const head = await ctx.httpProvider.getBlockNumber();
    if (head - receipt.blockNumber + 1 >= depth) {
        teardownGenuineClose(ctx, tokenAddress, ref);
        return { kind: 'resolved', state: 'landed' };
    }
    // AUD-EXIT-020 (D-36): the exit_state row stays until the sale is final at the confirmation depth.
    const saved = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
    beginPendingClose(ctx, tokenAddress, ref);
    startInclusionRecheck({
        hash,
        submittedNonce: (await ctx.httpProvider.getTransaction(hash))?.nonce ?? row.nonce ?? 0,
        receipt: null,
        lastTargetBlock: null,
        wallet: ctx.wallet,
        provider: ctx.httpProvider,
        finality: { depth, blockTimeMs: ctx.chain.blockTimeMs ?? 12_000, alert: (m: string) => sendCtxAlert(ctx, m) },
        onFinality: async (outcome, info) => {
            if (outcome.kind === 'relanded') {
                updateTradeBlockById.run(outcome.blockNumber, sellRowId);
                return;
            }
            const nowHeld: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
            if (nowHeld <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
                if (outcome.kind === 'final') teardownGenuineClose(ctx, tokenAddress, ref);
                return;
            }
            const removable = await sellRowForRemoval(ctx, sellRowId);
            markExitAttemptReorgedOut(row.id, { hash: info.hash, reason: outcome.kind });
            await restoreHeldAfterReorg(
                ctx,
                ref.tradeId,
                outcome.kind === 'final' ? 'held-at-depth' : 'reorged-out',
                saved,
                removable ? `The sell can no longer land: ${removedRowText(removable)}` : '',
            );
            if (removable && outcome.kind !== 'final') {
                logRemovedSellRow(ctx, removable, 'reorged-out', info.hash);
                deleteRemovedSellRow(ctx, removable);
            }
        },
    });
    return { kind: 'resolved', state: 'landed' };
}
