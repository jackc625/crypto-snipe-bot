import { ethers, Contract } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import {
    upsertExitState,
    getExitState,
    updateTradeStatusById,
    updateTradeBlockById,
    getTradeById,
    markExitAttemptReorgedOut,
    recordLandedExitSell,
} from '../infra/db/index.ts';
import type { ExitAttemptRow, ExitAttemptState, UnresolvedExitAttempt } from '../infra/db/index.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { startInclusionRecheck } from '../submission/mev/reconciliation.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { positionLabel, positionLogFields, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';
import { type ExitStateData, type ExitStateRow, serializeExitState, deserializeExitState, markTargetsCompleted } from './strategyMath.ts';
import { liveExitState } from './liveState.ts';
import { sellRowForRemoval, removedRowText, logRemovedSellRow, deleteRemovedSellRow, restoreHeldAfterReorg } from './reorg.ts';
import { dustThresholdFor, landedSaleEndsFailures, teardownGenuineClose, beginPendingClose } from './positionMemory.ts';

/** The tier targets a partial attempt sells (its tier_target JSON). */
function attemptTargets(row: Pick<ExitAttemptRow, 'tier_target'>): string[] {
    try {
        const v: unknown = row.tier_target ? JSON.parse(row.tier_target) : [];
        return Array.isArray(v) ? v.map((x) => String(x)) : [];
    } catch {
        return [];
    }
}

/** An attempt's position. */
export function attemptRef(row: Pick<ExitAttemptRow, 'trade_id' | 'intent_id'>): PositionRef {
    return row.trade_id !== null ? tradeRef(row.trade_id) : { kind: 'intent', intentId: row.intent_id as number };
}

export type ExitAttemptDecision = { kind: 'resolved'; state: Exclude<ExitAttemptState, 'signed'> } | { kind: 'open'; why: string };

/** The token units this receipt moved out of the wallet (a Transfer of the token from the wallet). */
export function receiptSoldToken(receipt: ethers.TransactionReceipt, token: string, wallet: string): boolean {
    const topic = ethers.id('Transfer(address,address,uint256)');
    return receipt.logs.some(
        (l) =>
            l.address.toLowerCase() === token.toLowerCase() &&
            l.topics[0] === topic &&
            l.topics.length >= 3 &&
            `0x${l.topics[1].slice(26)}`.toLowerCase() === wallet.toLowerCase(),
    );
}

/**
 * Record a landed attempt from chain truth (its receipt), once: a partial sell's partial_sell row and its
 * tier completion; a full, fallback or anti-rug sell's sell row (action 'sell' when the re-read balance is at
 * or below dust, then the position is closed: its buy row 'sold' and, once the sale is final at the
 * confirmation depth, the teardown; 'partial_sell' when the wallet still holds the position, which stays
 * monitored), each in one transaction with the attempt's resolution.
 */
export async function recordAttemptFromChain(
    ctx: ChainContext,
    row: UnresolvedExitAttempt,
    hash: string,
    receipt: ethers.TransactionReceipt,
): Promise<ExitAttemptDecision> {
    const ref = attemptRef(row);
    const tokenAddress = row.token;
    const trade =
        row.trade_id !== null
            ? (getTradeById.get(row.trade_id) as { pool_type: string | null; fee_tier: number | null; dex_name: string | null } | undefined)
            : undefined;
    const decoded = await decodeReceipt(hash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
    const base: Omit<InsertTradeParams, 'action'> = {
        token: tokenAddress.toLowerCase(),
        chain: ctx.chain.name,
        txHash: hash,
        block: receipt.blockNumber,
        timestamp: Math.floor(Date.now() / 1000),
        amountIn: row.amount_raw,
        amountOut: decoded.amountOut,
        gasCost: decoded.gasCost,
        priceAtAction: null,
        status: 'sold',
        poolType: trade?.pool_type ?? 'v2',
        feeTier: trade?.fee_tier ?? null,
        dexName: trade?.dex_name ?? null,
        buyTradeId: row.trade_id,
    };
    if (row.kind === 'partial') {
        const targets = attemptTargets(row);
        const live = liveExitState(ref);
        const rec = recordLandedExitSell(row.id, { ...base, action: 'partial_sell' }, () => {
            if (row.trade_id === null) return;
            if (live) {
                const copy: ExitStateData = {
                    ...live,
                    completedTierIndices: new Set(live.completedTierIndices),
                    extraCompletedTargets: [...(live.extraCompletedTargets ?? [])],
                };
                markTargetsCompleted(copy, targets);
                upsertExitState.run(serializeExitState(copy));
                return;
            }
            const stored = getExitState.get(row.trade_id) as ExitStateRow | undefined;
            if (!stored) return;
            const fresh = deserializeExitState(stored);
            markTargetsCompleted(fresh, targets);
            upsertExitState.run(serializeExitState(fresh));
        });
        if (live) markTargetsCompleted(live, targets);
        // Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a landed sale, recorded from chain truth, ends the run of failures.
        landedSaleEndsFailures(ctx, tokenAddress, ref);
        ctx.log.warn(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                attemptId: row.id,
                hash,
                block: receipt.blockNumber,
                targets,
                sellRowId: rec.rowId,
                inserted: rec.inserted,
                op: 'exit.attempt.recovered-partial',
            },
            'A landed partial sell recorded from chain truth: its row and its tiers completed, once',
        );
        if (rec.inserted)
            alertNoWait(
                ctx,
                `*[EXIT RECOVERED]* \`${tokenAddress}\` (${positionLabel(ref)}): the partial sell ${hash} landed while the bot was not tracking it; recorded from the chain (tiers ${targets.join(', ')} completed), it is not sold again.`,
            );
        // Plan 24-31 Task 4 (AUD-EXIT-053, 24-REVIEW.md WR-71; OD-42, D-36): balance-is-truth after a partial sale
        // recorded from chain truth, as the live path (AUD-EXIT-040): a sale that left the wallet at or below dust
        // closed the position. A trade position's close waits for the sale to be final at the confirmation depth
        // (exit_state kept until then); an intent-identity position closes at once. A failed read keeps it open
        // (fail safe: it stays monitored and its next poll decides from the balance).
        let heldAfter = -1n;
        try {
            heldAfter = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), attemptId: row.id, op: 'exit.attempt.recovered-partial.balance-failed' },
                'Could not re-read the balance after the partial sale recorded from chain truth: the position stays open (fail safe)',
            );
        }
        if (heldAfter < 0n || heldAfter > (await dustThresholdFor(ctx, tokenAddress, ref))) return { kind: 'resolved', state: 'landed' };
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                attemptId: row.id,
                hash,
                held: heldAfter.toString(),
                op: 'exit.attempt.recovered-partial.closed-position',
            },
            'The partial sale recorded from chain truth left the wallet at or below dust: the position is closed',
        );
        if (ref.kind !== 'trade') {
            teardownGenuineClose(ctx, tokenAddress, ref);
            return { kind: 'resolved', state: 'landed' };
        }
        return await closeRecordedSale(ctx, row, ref, tokenAddress, hash, receipt, rec.rowId);
    }
    const held: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.wallet).balanceOf(ctx.wallet.address);
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    const closed = held <= dust;
    const rec = recordLandedExitSell(row.id, { ...base, action: closed ? 'sell' : 'partial_sell' }, () => {
        if (closed && row.trade_id !== null) {
            const buy = getTradeById.get(row.trade_id) as { status: string } | undefined;
            if (buy && buy.status === 'pending') updateTradeStatusById.run('sold', row.trade_id);
        }
    });
    ctx.log.warn(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            attemptId: row.id,
            hash,
            block: receipt.blockNumber,
            held: held.toString(),
            closed,
            sellRowId: rec.rowId,
            inserted: rec.inserted,
            op: 'exit.attempt.recovered-sell',
        },
        closed
            ? 'A landed sell recorded from chain truth: the position is closed (sold), once'
            : 'A landed sell recorded from chain truth: the wallet still holds the position, which stays monitored',
    );
    if (rec.inserted)
        alertNoWait(
            ctx,
            `*[EXIT RECOVERED]* \`${tokenAddress}\` (${positionLabel(ref)}): the sell ${hash} landed while the bot was not tracking it; recorded from the chain${closed ? ' and the position closed (sold)' : '; the wallet still holds part of the position, which stays monitored'}.`,
        );
    if (!closed) landedSaleEndsFailures(ctx, tokenAddress, ref);
    if (!closed || ref.kind !== 'trade') return { kind: 'resolved', state: 'landed' };
    return await closeRecordedSale(ctx, row, ref, tokenAddress, hash, receipt, rec.rowId);
}

/**
 * The close of a trade position whose landed sale, recorded from chain truth (recordAttemptFromChain), left the
 * wallet at or below dust. Final at the confirmation depth: the genuine-close teardown. Not yet final (AUD-EXIT-020,
 * D-36): plan 24-31 Task 4 (AUD-EXIT-053, WR-71) closes it in memory first (beginPendingClose: the buy row sold, its
 * poll, anti-rug and monitor state ended, so no poll in that window runs an exit of the empty wallet), and the
 * sale's finality re-check deletes exit_state at the depth (a reorg restores the position from it), as the live
 * path does.
 */
async function closeRecordedSale(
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
