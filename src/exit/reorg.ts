import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { hasExitMonitorTimer } from '../infra/concurrency/exitManager.ts';
import { upsertExitState, getExitState, updateTradeStatusById, getTradeById, getLpBaseline, deleteTradeById } from '../infra/db/index.ts';
import type { FinalityOutcome, InclusionInfo } from '../submission/mev/types.ts';
import { escapeTelegramMarkdown } from '../infra/telegramMarkdown.ts';
import { armAntiRugPosition } from '../anti-rug/registry.ts';
import { positionKey, positionLabel, positionLogFields, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import { positionDexUnresolved, storedPositionDex } from '../chain/positionDex.ts';
import { alertNoWait } from './log.ts';
import { armResumeExitMonitor, armStartExitMonitor } from './monitorArm.ts';
import { SELL_REORG_WATCH_MAX_MS } from './sellPolicy.ts';
import { type ExitStateRow, serializeExitState, deserializeExitState } from './strategyMath.ts';
import { delay } from '../infra/timers.ts';

type ReorgedSellState = 'landed' | 'can-land' | 'cannot-land';

/**
 * Whether a sell the depth re-check reported reorged out can still land, read from chain truth: a
 * status-1 receipt of its hash means it landed again; a nonce used by another transaction, a head
 * at or past a bundle's last target block or a passed swap deadline means it can no longer land.
 * `deadlineSec` is an upper bound of the sell's signed swap deadline.
 */
export async function reorgedSellState(ctx: ChainContext, outcome: FinalityOutcome, info: InclusionInfo, deadlineSec: number): Promise<ReorgedSellState> {
    const receipt = await ctx.httpProvider.getTransactionReceipt(info.hash);
    if (receipt && receipt.status === 1) return 'landed';
    if (outcome.kind === 'reorged-out' && outcome.nonceConsumedByOther) return 'cannot-land';
    const nonce = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
    if (nonce > info.submittedNonce) return 'cannot-land';
    if (info.lastTargetBlock !== null) {
        const head = await ctx.httpProvider.getBlockNumber();
        return head >= info.lastTargetBlock ? 'cannot-land' : 'can-land';
    }
    return Math.floor(Date.now() / 1000) > deadlineSec ? 'cannot-land' : 'can-land';
}

/** Re-read {@link reorgedSellState} once per block until the sell landed again or can no longer land. */
export async function settleReorgedSell(
    ctx: ChainContext,
    outcome: FinalityOutcome,
    info: InclusionInfo,
    deadlineSec: number,
): Promise<'landed' | 'cannot-land'> {
    const end = Date.now() + SELL_REORG_WATCH_MAX_MS;
    for (;;) {
        const state = await reorgedSellState(ctx, outcome, info, deadlineSec);
        if (state !== 'can-land') return state;
        if (Date.now() >= end) return 'cannot-land';
        await delay('exit.reorg-watch', ctx.chain.blockTimeMs ?? 12_000);
    }
}

/**
 * Read the sell-side row a reorged-out sell wrote, by its exact id, for removal: every column, or
 * null (logged and alerted) when the row is gone, is not a sell or partial_sell, or is referenced as
 * a position by exit_state or lp_baseline (both keyed by the buy row; a sell row is never one), so
 * nothing can be left pointing at a removed id.
 */
export async function sellRowForRemoval(ctx: ChainContext, rowId: number): Promise<Record<string, unknown> | null> {
    const row = getTradeById.get(rowId) as Record<string, unknown> | undefined;
    let refusal: string | null = null;
    if (!row) refusal = 'no such trade row';
    else if (row.action !== 'sell' && row.action !== 'partial_sell') refusal = `the row is a ${String(row.action)} row, not a sell`;
    else if (getExitState.get(rowId) || getLpBaseline.get(rowId)) refusal = 'the row id is referenced by exit_state or lp_baseline';
    if (refusal === null) return row!;
    ctx.log.error({ rowId, refusal, row: row ?? null, op: 'exit.sell.reorged-row-kept' }, 'Reorged-out sell: its trade row is not removed');
    alertNoWait(ctx, `*[REORG]* a reorged-out sell's trade row ${rowId} was NOT removed (${refusal}); inspect the trades table by hand.`);
    return null;
}

/** The removal note an alert carries: the row's every column, inline (Markdown code keeps it literal). */
export function removedRowText(row: Record<string, unknown>): string {
    return `its trade row ${String(row.id)} is removed: \`${JSON.stringify(row)}\``;
}

/** Log every column of the row, then (after the caller's alert named it) delete it by its exact id. */
export function logRemovedSellRow(ctx: ChainContext, row: Record<string, unknown>, why: string, hash: string): void {
    ctx.log.error(
        { rowId: row.id, row, hash, why, op: 'exit.sell.reorged-row-removed' },
        'Reorged-out sell can no longer land: its trade row is removed (every column in row)',
    );
}

export function deleteRemovedSellRow(ctx: ChainContext, row: Record<string, unknown>): void {
    const res = deleteTradeById.run(row.id);
    if (res.changes !== 1)
        ctx.log.error(
            { rowId: row.id, changes: res.changes, op: 'exit.sell.reorged-row-delete-mismatch' },
            'Reorged-out sell row delete did not remove exactly one row',
        );
}

/**
 * AUD-TX-012 (OD-54, D-04; review L129@0b6e6a0): a sell (or the close it caused) was reorged out of
 * the chain and the wallet still holds the position, so restore it as held: the buy row back to
 * 'pending' (D-23), exit_state re-seeded from its last stored values (`saved`, the row read before
 * the teardown) or re-baselined at the current price if none was kept, the exit monitor and anti-rug
 * re-armed, and one alert (op exit.sell.reorged-restored). It never takes the nonce lock. The
 * in-memory watch that calls it does not survive a restart; the durable records that replace it at
 * boot are 24-10's buy intents and 24-17's exit attempts.
 */
export async function restoreHeldAfterReorg(ctx: ChainContext, tradeId: number, reason: string, saved?: ExitStateRow, alertNote = ''): Promise<void> {
    // AUD-TX-031: `alertNote` is appended to the one alert this sends (the reorged-out sell's row
    // removal, which the caller performs only after this alert), so a restore still sends one alert.
    const note = alertNote ? ` ${alertNote}` : '';
    const row = getTradeById.get(tradeId) as { token: string; dex_name: string | null; pool_type: string | null; fee_tier: number | null } | undefined;
    if (!row) {
        ctx.log.error({ tradeId, reason, op: 'exit.sell.reorged-restore-failed' }, 'Reorg restore: no trade row for this position');
        alertNoWait(ctx, `*[REORG]* a sell of trade ${tradeId} was reorged out, but its trade row is missing; inspect the position by hand.${note}`);
        return;
    }
    const tokenAddress = row.token;
    const feeTier = row.pool_type === 'v3' ? row.fee_tier : null;
    const poolType = row.pool_type ?? 'v2';
    // Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the stored DEX only, never the first of its type.
    const dex = storedPositionDex(ctx, { dex_name: row.dex_name, pool_type: poolType });
    updateTradeStatusById.run('pending', tradeId);
    if (!dex) {
        ctx.log.error(
            { tradeId, reason, dexName: row.dex_name, op: 'exit.sell.reorged-restore-failed' },
            'Reorg restore: the position DEX is missing or not configured on this chain',
        );
        positionDexUnresolved(ctx, { tradeId, token: tokenAddress, dexName: row.dex_name, poolType, where: 'reorg restore' });
        alertNoWait(
            ctx,
            `*[REORG]* ${tokenAddress} sell was reorged out and the wallet still holds the position; it is recorded pending again, but its DEX is not configured, so it is NOT monitored. Inspect it by hand.${note}`,
        );
        return;
    }
    // exit_state: re-seed from its last stored values, or re-baseline when none was kept.
    if (!getExitState.get(tradeId) && saved) upsertExitState.run(serializeExitState(deserializeExitState(saved)));
    if (getExitState.get(tradeId)) {
        if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(tradeRef(tradeId))))
            await armResumeExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, tradeRef(tradeId));
    } else {
        const held = await readContract(ctx, {
            address: tokenAddress,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        });
        await armStartExitMonitor(ctx, dex, tokenAddress, feeTier, ctx.chain.snipeAmount, tradeRef(tradeId), held);
    }
    // Anti-rug: re-register from the position's LP baseline (kept across the teardown).
    const lp = getLpBaseline.get(tradeId) as { pair_or_pool_address?: string } | undefined;
    let antiRug = false;
    // 25-REVIEW IN-07/IN-90 (OD-78, D-14): why anti-rug is not re-armed, for the alert. With a baseline,
    // a failed re-registration (ANTIRUG_ARM_UNBOUND included) names the caught error's code, or its
    // message when it has none, escaped for the alert's legacy Markdown.
    let antiRugWhy = 'no LP baseline';
    if (lp?.pair_or_pool_address) {
        try {
            await armAntiRugPosition(ctx, dex, tokenAddress, lp.pair_or_pool_address, tradeRef(tradeId), feeTier);
            antiRug = true;
        } catch (err) {
            const code = (err as { code?: unknown } | null)?.code;
            const cause = typeof code === 'string' && code !== '' ? code : err instanceof Error ? err.message : String(err);
            antiRugWhy = `re-registration failed: ${escapeTelegramMarkdown(cause)}`;
            ctx.log.error({ err, tradeId, op: 'exit.sell.reorged-restore-antirug-failed' }, 'Reorg restore: anti-rug re-registration failed');
        }
    }
    ctx.log.warn(
        { token: tokenAddress, tradeId, reason, antiRug, op: 'exit.sell.reorged-restored' },
        'Sell reorged out: the still-held position is restored (pending, exit monitor and anti-rug re-armed)',
    );
    alertNoWait(
        ctx,
        `*[REORG]* ${tokenAddress} sell was reorged out of the chain and the wallet still holds the position: restored as held (pending), exit monitor re-armed, anti-rug ${antiRug ? 're-armed' : `NOT re-armed (${antiRugWhy}; inspect by hand)`}.${note}`,
    );
}

/**
 * Plan 24-10 Task 4 (AUD-BUY-002, D-12): the reorg repair of a sell. A trade position is restored as
 * held (restoreHeldAfterReorg). A position monitored under its buy intent has no trades row to
 * restore, so the operator is told to inspect it by hand (its monitor and anti-rug registration were
 * not torn down by an intent close, which waits for nothing).
 */
export async function restoreHeldOrAlert(
    ctx: ChainContext,
    ref: PositionRef,
    tokenAddress: string,
    reason: string,
    saved?: ExitStateRow,
    alertNote = '',
): Promise<void> {
    if (ref.kind === 'trade') {
        await restoreHeldAfterReorg(ctx, ref.tradeId, reason, saved, alertNote);
        return;
    }
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), reason, op: 'exit.sell.reorged-intent-position' },
        'A sell of a position monitored under its buy intent was reorged out: no trades row to restore; inspect by hand',
    );
    alertNoWait(
        ctx,
        `*[REORG]* ${tokenAddress} (${positionLabel(ref)}): a sell was reorged out (${reason}) while the position had no trades row; inspect the position by hand.${alertNote ? ' ' + alertNote : ''}`,
    );
}
