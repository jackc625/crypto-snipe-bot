import Database from 'better-sqlite3';
import { preparedStatement, requireDb } from './connection.ts';
import { updateTradeStatusById, getTradeById } from './trades.ts';

// --- Exit State Prepared Statements (Phase 7) ---
const upsertExitStateStmt = preparedStatement(`
    INSERT INTO exit_state (trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, probe_amount_raw, token_decimals, sell_tax_bps, partial_tiers_completed_targets, tiers_legacy)
    VALUES (@tradeId, @entryPrice, @highWaterMark, @trailingActivated, @partialTiersCompleted, @originalTokenAmount, @urgencyStartTs, @volatilitySamples, @probeAmountRaw, @tokenDecimals, @sellTaxBps, @partialTiersCompletedTargets, COALESCE(@tiersLegacy, 0))
    ON CONFLICT(trade_id) DO UPDATE SET
        partial_tiers_completed_targets = COALESCE(@partialTiersCompletedTargets, exit_state.partial_tiers_completed_targets),
        tiers_legacy = COALESCE(@tiersLegacy, exit_state.tiers_legacy),
        entry_price = COALESCE(exit_state.entry_price, @entryPrice),
        probe_amount_raw = COALESCE(exit_state.probe_amount_raw, @probeAmountRaw),
        token_decimals = COALESCE(exit_state.token_decimals, @tokenDecimals),
        sell_tax_bps = COALESCE(exit_state.sell_tax_bps, @sellTaxBps),
        high_water_mark = @highWaterMark,
        trailing_activated = @trailingActivated,
        partial_tiers_completed = @partialTiersCompleted,
        volatility_samples = @volatilitySamples
`);

// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): the position's token total
// is kept on its buy row, so a cost share still has its denominator after the genuine close deletes
// the exit_state row. Written in the same transaction as the exit_state seed, with the same value
// (exit_state.original_token_amount), and never overwritten (the IS NULL guard keeps the first seed's
// value on every later upsert, which leaves original_token_amount unchanged too).
const setPositionTokenUnits = preparedStatement(`
    UPDATE trades SET position_token_units = @originalTokenAmount
    WHERE id = @tradeId AND action = 'buy' AND position_token_units IS NULL
`);

export interface ExitStateParams {
    tradeId: number;
    /** NULL while the monitor is unbaselined (plan 24-17, D-29); set once by the first good quote, never overwritten. */
    entryPrice: number | null;
    highWaterMark: number | null;
    trailingActivated: number;
    partialTiersCompleted: string;
    originalTokenAmount: string;
    urgencyStartTs: number;
    volatilitySamples: string;
    /** Plan 24-17 Task 2 (D-30): the stored price probe (raw token units) and the token's decimals; kept once set. Omitted means NULL. */
    probeAmountRaw?: string | null;
    tokenDecimals?: number | null;
    /** Plan 24-17 Task 3 (D-28, 24-16): the buy's measured sell tax in bps, kept once set. Omitted means NULL. */
    sellTaxBps?: number | null;
    /**
     * Plan 24-17 Task 9 (AUD-EXIT-025, D-36): the completed partial-sell tiers by target value (a JSON array of
     * decimal strings) and the legacy flag of a row whose pre-upgrade index list cannot be matched to targets.
     * Omitted (NULL) keeps the stored values; a new row gets NULL and 0.
     */
    partialTiersCompletedTargets?: string | null;
    tiersLegacy?: number | null;
}

export const upsertExitState = {
    run(params: ExitStateParams): Database.RunResult {
        return requireDb().transaction((): Database.RunResult => {
            const r = upsertExitStateStmt.run({
                ...params,
                probeAmountRaw: params.probeAmountRaw ?? null,
                tokenDecimals: params.tokenDecimals ?? null,
                sellTaxBps: params.sellTaxBps ?? null,
                partialTiersCompletedTargets: params.partialTiersCompletedTargets ?? null,
                tiersLegacy: params.tiersLegacy ?? null,
            });
            setPositionTokenUnits.run({ tradeId: params.tradeId, originalTokenAmount: params.originalTokenAmount });
            return r;
        })();
    },
};

// Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): a row written before schema 13 (no stored probe) is
// re-armed unbaselined: its entry price and high-water mark (measured with an unknown probe, in another
// unit), its trailing activation and volatility samples are cleared and the new probe is stored; the
// first good quote then sets the baseline through upsertExitState (entry_price is set while NULL).
export const rebaselineExitState = preparedStatement(`
    UPDATE exit_state
    SET entry_price = NULL, high_water_mark = NULL, trailing_activated = 0, volatility_samples = '[]',
        probe_amount_raw = @probeAmountRaw, token_decimals = NULL
    WHERE trade_id = @tradeId
`);

// getExitState returns the FULL row including the v7 columns (exit_failure_count +
// exit_status). The restart-resume path (21.2-10) reads exit_status to decide
// whether a row re-enters monitoring as a still-held failed exit.
export const getExitState = preparedStatement(`SELECT * FROM exit_state WHERE trade_id = ?`);

// --- Failed-Held Exit Persistence (Phase 21.2 / Plan 21.2-03 / D-PERSIST-FAILED-HELD) ---
//
// markExitFailedHeld: on a failed exit of a STILL-HELD position (on-chain
// balanceOf > dust), the exit engine (21.2-07) calls this INSTEAD of
// deleteExitState. It stamps the distinct lifecycle status `exit_failed_held`
// (separate from `sold` and from `trades.status='failed'`=dead) and atomically
// increments the persisted consecutive-failure counter. The counter drives the
// bounded-routine-retry logic (default N=5 → pause routine retries + hard-alert;
// anti-rug emergency exits still fire). On restart, getExitState surfaces
// exit_status so the row re-enters monitoring + re-registers anti-rug.
//
// `exit_failure_count + 1` reads the persisted column inside the UPDATE so the
// count is monotonic across process restarts (it is NOT reset by a reboot — that
// is the whole point of persisting it). A successful close calls deleteExitState,
// which removes the row (and thus the counter) entirely; on a fresh re-buy a new
// exit_state row starts the counter back at the DEFAULT 0.
//
// The status string literal MUST stay exactly 'exit_failed_held' — it is the
// shared contract with the consumer in 21.2-07 and the fork restart-resume test
// in 21.2-10.
export const markExitFailedHeld = preparedStatement(`
    UPDATE exit_state
    SET exit_status = 'exit_failed_held',
        exit_failure_count = exit_failure_count + 1
    WHERE trade_id = ?
`);

// Plan 24-27 Task 4 (AUD-EXIT-036, 24-REVIEW.md WR-11): a landed sale of the position ends its run of failed
// exits, so the count is consecutive, as the routine pause and its alert say: exit_failure_count back to 0 and
// the 'exit_failed_held' marker cleared (another marker, such as 'closed_zero_balance', is kept). A row with no
// failure to clear is not written.
export const resetExitFailures = preparedStatement(`
    UPDATE exit_state
    SET exit_failure_count = 0,
        exit_status = CASE WHEN exit_status = 'exit_failed_held' THEN NULL ELSE exit_status END
    WHERE trade_id = ? AND (exit_failure_count <> 0 OR exit_status = 'exit_failed_held')
`);

export const deleteExitState = preparedStatement(`DELETE FROM exit_state WHERE trade_id = ?`);

// Phase 24 plan 24-09 Task 6 (AUD-DB-003, OD-64, OD-58, D-23): the resume's zero-balance close. A
// landed position the wallet no longer holds at resume (sold or drained outside the bot) is recorded
// closed in one transaction, with or without an exit_state row: its buy row is set 'sold' by its own
// id, one synthetic sell row is written for it (close_kind 'zero-balance', no transaction hash, zero
// proceeds and zero gas; its amount_in the still-unsold token amount in token base units when the
// exit_state row gives the original amount, else NULL), and an existing exit_state row is marked
// 'closed_zero_balance'. Nothing is written to exit_state when it has no row (its entry price and
// original amount are NOT NULL and unknown). Under D-21 the daily-loss rule charges this row the
// position's remaining cost (the bot cannot see the proceeds of a sale made outside it).
export const insertZeroBalanceCloseRow = preparedStatement(`
    INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name, close_kind, buy_trade_id)
    VALUES (@token, @chain, 'sell', NULL, NULL, @timestamp, @amountIn, '0', '0', NULL, 'sold', @poolType, @feeTier, @dexName, 'zero-balance', @buyTradeId)
`);
// Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's own sell-side rows, linked by buy_trade_id.
const sellSideAmountsOfBuy = preparedStatement(`
    SELECT amount_in FROM trades
    WHERE buy_trade_id = ? AND action IN ('sell', 'partial_sell')
`);
const markExitStateClosedZeroBalance = preparedStatement(`UPDATE exit_state SET exit_status = 'closed_zero_balance' WHERE trade_id = ?`);

export interface ZeroBalanceCloseResult {
    /** The synthetic sell row's id. */
    sellRowId: number;
    /** Its amount_in (token base units), or null when unknown. */
    unsoldTokenUnits: string | null;
    /** Whether an exit_state row existed (and is now 'closed_zero_balance'). */
    hadExitState: boolean;
}

/**
 * Record the landed buy row `tradeId` closed with zero balance (see above). Throws, writing nothing,
 * when the row is not a buy row.
 */
export function closeZeroBalancePosition(tradeId: number, nowSec: number = Math.floor(Date.now() / 1000)): ZeroBalanceCloseResult {
    return requireDb().transaction((): ZeroBalanceCloseResult => {
        const buy = getTradeById.get(tradeId) as
            | {
                  id: number;
                  token: string;
                  chain: string;
                  action: string;
                  status: string;
                  pool_type: string | null;
                  fee_tier: number | null;
                  dex_name: string | null;
              }
            | undefined;
        if (!buy || buy.action !== 'buy') throw new Error(`closeZeroBalancePosition: trade ${tradeId} is not a buy row`);
        // Only an open position is closed: a buy row already 'sold' (or a 'failed' buy that never
        // landed) is never given a second, zero-proceeds close (AUD-API-001, D-23).
        if (buy.status !== 'pending') throw new Error(`closeZeroBalancePosition: trade ${tradeId} is '${buy.status}', not an open position`);
        const state = getExitState.get(tradeId) as { original_token_amount: string } | undefined;
        let unsold: string | null = null;
        if (state && /^\d+$/.test(state.original_token_amount)) {
            let left = BigInt(state.original_token_amount);
            let known = true;
            for (const r of sellSideAmountsOfBuy.all(buy.id) as Array<{ amount_in: string | null }>) {
                if (r.amount_in === null || !/^\d+$/.test(r.amount_in)) {
                    known = false;
                    break;
                }
                left -= BigInt(r.amount_in);
            }
            if (known) unsold = (left > 0n ? left : 0n).toString();
        }
        updateTradeStatusById.run('sold', tradeId);
        const ins = insertZeroBalanceCloseRow.run({
            token: buy.token,
            chain: buy.chain,
            timestamp: nowSec,
            amountIn: unsold,
            poolType: buy.pool_type ?? 'v2',
            feeTier: buy.fee_tier,
            dexName: buy.dex_name,
            buyTradeId: tradeId,
        });
        if (state) markExitStateClosedZeroBalance.run(tradeId);
        return { sellRowId: Number(ins.lastInsertRowid), unsoldTokenUnits: unsold, hadExitState: state !== undefined };
    })();
}
