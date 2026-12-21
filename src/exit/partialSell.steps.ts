import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { delay } from '../infra/timers.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { upsertExitState, getExitState, deleteExitState, updateTradeBlockById, markExitAttemptReorgedOut } from '../infra/db/index.ts';
import type { FinalityHandler, FinalityOutcome, InclusionInfo } from '../submission/mev/types.ts';
import { positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import type { PartialTier } from './config.ts';
import type { ExitAttemptRecorder } from './attemptRecorder.ts';
import { type ExitStateData, type ExitStateRow, stateRef, serializeExitState, deserializeExitState } from './strategyMath.ts';
import {
    reorgedSellState,
    settleReorgedSell,
    sellRowForRemoval,
    removedRowText,
    logRemovedSellRow,
    deleteRemovedSellRow,
    restoreHeldOrAlert,
} from './reorg.ts';
import { dustThresholdFor } from './positionMemory.ts';

export interface PartialSellRun {
    readonly dex: DexConfig;
    readonly tokenAddress: string;
    readonly feeTier: number | null;
    readonly tiers: { tier: PartialTier; index: number }[];
    readonly state: ExitStateData;
    readonly currentMultiple: number;
    readonly ticket: NonceLockTicket;
    readonly ref: PositionRef;
    readonly tierIndices: number[];
    yielded: boolean;
    partialRowId: number | null;
    partialRec: ExitAttemptRecorder | null;
    partialDeadlineSec: number | null;
    readonly partialRowReady: Promise<void>;
    readonly partialRowSettled: () => void;
    partialClosePending: boolean;
    closeSaved: ExitStateRow | undefined;
    readonly yieldToAntiRug: (stage: string) => false;
}

export function openPartialSellRun(
    ctx: ChainContext,
    sellLock: SellLockHeld,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
    ticket: NonceLockTicket,
): PartialSellRun {
    const yieldToAntiRug = (stage: string): false => {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), stage, op: 'exit.partial.yielded-to-antirug' },
            'Partial sell yields to an anti-rug exit of the same token: nothing signed',
        );
        return false;
    };

    const ref = stateRef(state);
    const tierIndices = tiers.map((t) => t.index);
    let partialRowSettled!: () => void;
    const partialRowReady = new Promise<void>((r) => (partialRowSettled = r));
    const run: PartialSellRun = {
        dex,
        tokenAddress,
        feeTier,
        tiers,
        state,
        currentMultiple,
        ticket,
        ref,
        tierIndices,
        yielded: false,
        partialRowId: null,
        // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): the partial sell's exit attempt (recorded before its first send).
        partialRec: null,
        partialDeadlineSec: null,
        partialRowReady,
        partialRowSettled,
        // Plan 24-27 Task 3 (AUD-EXIT-040, WR-15): a partial sell that left the wallet at or below dust closed the
        // position; its exit_state row (the restart state, read here as `closeSaved`) is kept until the sell is
        // final at the confirmation depth, as a full sell's close (AUD-EXIT-020, D-36).
        partialClosePending: false,
        closeSaved: undefined,
        yieldToAntiRug,
    };
    return run;
}

export function partialFinalityHandler(ctx: ChainContext, run: PartialSellRun): FinalityHandler {
    const { tokenAddress, tiers, state, ref, tierIndices } = run;
    // AUD-TX-031 (OD-54, D-04; REORG-REVIEW-01): the partial sell's inclusion is provisional. Its
    // re-check at the chain's confirmation depth calls this repair: a relanded sell updates its row's
    // block; a reorged-out sell changes nothing while it could still land (its row stays and its
    // tiers stay completed, so the tier is never sold twice), and once it can no longer land its
    // partial_sell row is removed (every column logged and named in the one alert first) and its
    // tiers are reopened in memory and in exit_state, so the poll can sell them again. It never takes
    // the nonce lock (it signs nothing).
    const onPartialFinality: FinalityHandler = async (outcome, info) => {
        await Promise.race([run.partialRowReady, delay('exit.partial-sell-row-wait', 120_000, { unref: true })]);
        if (outcome.kind === 'final') {
            if (!run.partialClosePending || ref.kind !== 'trade') return;
            run.partialClosePending = false;
            const heldAtDepth = await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            });
            if (heldAtDepth <= (await dustThresholdFor(ctx, tokenAddress, ref))) {
                deleteExitState.run(ref.tradeId);
                ctx.log.info(
                    { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, op: 'exit.partial.final-teardown' },
                    'The partial sell that closed the position is final at the confirmation depth and the balance is still at or below dust: exit_state deleted',
                );
                return;
            }
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, held: heldAtDepth.toString(), op: 'exit.partial.held-at-depth' },
                'The partial sell that closed the position is final, but the re-read balance is above dust: the position is restored as held',
            );
            await restoreHeldOrAlert(ctx, ref, tokenAddress, 'held-at-depth', run.closeSaved);
            return;
        }
        await repairPartialAfterReorg(outcome, info);
        if (!run.partialClosePending || outcome.kind === 'relanded') return;
        // A reorg of the sell that closed the position: the balance decides. Still at or below dust, the close
        // stays pending (the sell may land again); above it (or unreadable), the position is restored as held.
        let held = -1n;
        try {
            held = await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            });
        } catch (err) {
            ctx.log.warn(
                { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.reorg-balance-failed' },
                'Could not re-read the balance after a reorg of the partial sell that closed the position: restoring it as held (fail safe)',
            );
        }
        if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;
        run.partialClosePending = false;
        await restoreHeldOrAlert(ctx, ref, tokenAddress, 'reorged-out', run.closeSaved);
    };
    const repairPartialAfterReorg = async (outcome: Exclude<FinalityOutcome, { kind: 'final' }>, info: InclusionInfo): Promise<void> => {
        if (run.partialRowId === null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), hash: info.hash, outcome: outcome.kind, op: 'exit.partial.reorged-unbound' },
                'Partial sell inclusion changed after a reorg, but the partial sell wrote no row; nothing to repair',
            );
            return;
        }
        const rowId = run.partialRowId;
        if (outcome.kind === 'relanded') {
            updateTradeBlockById.run(outcome.blockNumber, rowId);
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), rowId, hash: info.hash, block: outcome.blockNumber, op: 'exit.partial.relanded' },
                'Partial sell relanded in another block after a reorg',
            );
            return;
        }
        const deadlineSec = run.partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        let settled = await reorgedSellState(ctx, outcome, info, deadlineSec);
        if (settled === 'can-land') {
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    lastTargetBlock: info.lastTargetBlock,
                    op: 'exit.partial.reorged-pending',
                },
                'Partial sell reorged out, but it could still land: its row and completed tiers stay until it lands again or can no longer land',
            );
            settled = await settleReorgedSell(ctx, outcome, info, deadlineSec);
        }
        if (settled === 'landed') {
            const r = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (r) updateTradeBlockById.run(r.blockNumber, rowId);
            ctx.log.warn(
                {
                    token: tokenAddress,
                    ...positionLogFields(ref),
                    rowId,
                    hash: info.hash,
                    block: r?.blockNumber ?? null,
                    op: 'exit.partial.relanded-after-reorg',
                },
                'The reorged-out partial sell landed again; its row and tiers stay',
            );
            return;
        }
        const row = await sellRowForRemoval(ctx, rowId);
        if (!row) return;
        logRemovedSellRow(ctx, row, 'reorged-out', info.hash);
        if (run.partialRec?.id != null) markExitAttemptReorgedOut(run.partialRec.id, { hash: info.hash });
        const labels = tiers.map((t) => `${t.tier.multiple}x:${t.tier.percent}%`).join('+');
        alertNoWait(
            ctx,
            `*[REORG]* \`${tokenAddress}\` partial sell (${labels}) was reorged out of the chain and can no longer land: ${removedRowText(row)}; the take-profit target(s) can be sold again.`,
        );
        deleteRemovedSellRow(ctx, row);
        for (const i of tierIndices) state.completedTierIndices.delete(i);
        const stored = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;
        if (stored) {
            const fresh = deserializeExitState(stored);
            for (const i of tierIndices) fresh.completedTierIndices.delete(i);
            upsertExitState.run(serializeExitState(fresh));
        }
        ctx.log.warn(
            { token: tokenAddress, ...positionLogFields(ref), tiers: tierIndices, stored: stored !== undefined, op: 'exit.partial.reorged-tiers-reopened' },
            'Reorged-out partial sell: its tiers are reopened',
        );
    };
    return onPartialFinality;
}
