import { preparedStatement } from './connection.ts';

// --- Anti-Rug Prepared Statements (Phase 19 / ANTIRUG-04 / ANTIRUG-16) ---
//
// upsertLpBaseline: insert or refresh the LP-baseline snapshot for a trade.
// Called from src/anti-rug/lpBaseline.ts (Plan 19-03) on buy-success. Named bind
// parameters match better-sqlite3 v12.8 convention used by upsertExitState above.
// V2 callers populate v2_* columns and set v3_* to null; V3 callers do the inverse.
// On conflict (re-snapshot during resume / partial replay), V2 reserve fields and
// V3 active-liquidity / tick fields are refreshed alongside the new snapshot block
// + ts; pair_or_pool_address and pool_type are immutable per row (set on first insert).
export const upsertLpBaseline = preparedStatement(`
    INSERT INTO lp_baseline (
        trade_id, pool_type, pair_or_pool_address,
        v2_token0_reserve, v2_token1_reserve, v2_lp_total_supply,
        v3_active_liquidity, v3_tick_at_snapshot, v3_position_nft_id, v3_fee_tier,
        snapshot_block, snapshot_ts
    )
    VALUES (
        @tradeId, @poolType, @pairOrPoolAddress,
        @v2Token0Reserve, @v2Token1Reserve, @v2LpTotalSupply,
        @v3ActiveLiquidity, @v3TickAtSnapshot, @v3PositionNftId, @v3FeeTier,
        @snapshotBlock, @snapshotTs
    )
    ON CONFLICT(trade_id) DO UPDATE SET
        v2_token0_reserve = @v2Token0Reserve,
        v2_token1_reserve = @v2Token1Reserve,
        v2_lp_total_supply = @v2LpTotalSupply,
        v3_active_liquidity = @v3ActiveLiquidity,
        v3_tick_at_snapshot = @v3TickAtSnapshot,
        snapshot_block = @snapshotBlock,
        snapshot_ts = @snapshotTs
`);

export const getLpBaseline = preparedStatement(`SELECT * FROM lp_baseline WHERE trade_id = ?`);

export const deleteLpBaseline = preparedStatement(`DELETE FROM lp_baseline WHERE trade_id = ?`);

// chain_state: per-chain last-seen block for restart-time getLogs(lastSeen+1, current)
// backfill per CONTEXT.md D-BACKFILL. Consumed by src/anti-rug/detector.ts (Plan 19-04)
// on every confirmed event processed and on restart resume. Positional binds used to
// stay symmetric with the simple two-column row shape.
export const upsertChainState = preparedStatement(`
    INSERT INTO chain_state (chain, last_seen_block, last_updated_ts)
    VALUES (?, ?, ?)
    ON CONFLICT(chain) DO UPDATE SET
        last_seen_block = excluded.last_seen_block,
        last_updated_ts = excluded.last_updated_ts
`);

export const getChainState = preparedStatement(`SELECT last_seen_block, last_updated_ts FROM chain_state WHERE chain = ?`);

// --- Anti-Rug Dry-Run Gate (Phase 20 / Plan 20-01 / D-ANTIRUG-LIVE-GATE-CODE) ---
//
// setAntirugDryRunStarted is intentionally idempotent: ONLY the first call per
// chain records the timestamp. Subsequent calls preserve the original ts via
// COALESCE(chain_state.antirug_dry_run_started, excluded.antirug_dry_run_started).
// This guarantees the 7-day live-gate floor is measured from the operator's
// real first-ever dry-run boot, not from the most recent restart.
//
// Three positional binds: (chain, now-unix-ts as last_updated_ts, now-unix-ts as
// antirug_dry_run_started). When chain row already exists, last_updated_ts may
// also need refresh elsewhere — this statement is scoped to the dry-run-start
// signal only. last_seen_block defaults to 0 on first insert (the anti-rug
// detector will overwrite via upsertChainState on first event).
export const setAntirugDryRunStarted = preparedStatement(`
    INSERT INTO chain_state (chain, last_seen_block, last_updated_ts, antirug_dry_run_started)
    VALUES (?, 0, ?, ?)
    ON CONFLICT(chain) DO UPDATE SET
        antirug_dry_run_started = COALESCE(chain_state.antirug_dry_run_started, excluded.antirug_dry_run_started)
`);

export const getAntirugDryRunStarted = preparedStatement(`SELECT antirug_dry_run_started FROM chain_state WHERE chain = ?`);

// ---------------------------------------------------------------------------
// Anti-rug circuit breaker state (Phase 24 plan 24-19 Task 9, AUD-ANTIRUG-010; OD-50, D-43; schema version 16)
//
// One row per chain whose breaker has ever tripped (src/anti-rug/circuitBreaker.ts). A chain is tripped while
// tripped_at is set and reset_at is NULL. A trip writes tripped_at and its trigger events and clears reset_at;
// only the operator's dashboard reset writes reset_at.
// ---------------------------------------------------------------------------

/** An antirug_breaker row as stored. */
export interface AntiRugBreakerRow {
    chain: string;
    tripped_at: number | null;
    reset_at: number | null;
    events_json: string;
}

const upsertBreakerTripStmt = preparedStatement(`
    INSERT INTO antirug_breaker (chain, tripped_at, reset_at, events_json) VALUES (@chain, @trippedAt, NULL, @eventsJson)
    ON CONFLICT(chain) DO UPDATE SET tripped_at = excluded.tripped_at, reset_at = NULL, events_json = excluded.events_json
`);
const updateBreakerEventsStmt = preparedStatement(
    `UPDATE antirug_breaker SET events_json = @eventsJson WHERE chain = @chain AND tripped_at IS NOT NULL AND reset_at IS NULL`,
);
const resetBreakerStmt = preparedStatement(
    `UPDATE antirug_breaker SET reset_at = @resetAt WHERE chain = @chain AND tripped_at IS NOT NULL AND reset_at IS NULL`,
);
const selectTrippedBreakersStmt = preparedStatement(
    `SELECT chain, tripped_at, reset_at, events_json FROM antirug_breaker WHERE tripped_at IS NOT NULL AND reset_at IS NULL ORDER BY chain`,
);
const getBreakerStmt = preparedStatement(`SELECT chain, tripped_at, reset_at, events_json FROM antirug_breaker WHERE chain = ?`);

/** Record a trip of `chain`'s breaker at `trippedAt` (ms) with its trigger events (a JSON array). */
export function recordBreakerTrip(chain: string, trippedAt: number, eventsJson: string): void {
    upsertBreakerTripStmt.run({ chain, trippedAt, eventsJson });
}

/** Replace the trigger events of `chain`'s standing trip; no-op when it is not tripped. */
export function updateBreakerTripEvents(chain: string, eventsJson: string): void {
    updateBreakerEventsStmt.run({ chain, eventsJson });
}

/** Record the operator's reset of `chain`'s standing trip at `resetAt` (ms). Returns whether a standing trip was reset. */
export function recordBreakerReset(chain: string, resetAt: number): boolean {
    return resetBreakerStmt.run({ chain, resetAt }).changes > 0;
}

/** Every chain whose breaker trip stands (tripped_at set, reset_at NULL). */
export function selectTrippedBreakers(): AntiRugBreakerRow[] {
    return selectTrippedBreakersStmt.all() as AntiRugBreakerRow[];
}

/** `chain`'s breaker row, if it ever tripped. */
export function getBreakerRow(chain: string): AntiRugBreakerRow | undefined {
    return getBreakerStmt.get(chain) as AntiRugBreakerRow | undefined;
}

// ---------------------------------------------------------------------------
// Anti-rug dry-run evidence (Phase 24 plan 24-19 Task 10, AUD-DASH-003; OD-67, D-45; schema version 17)
//
// One row per dry-run detection (src/anti-rug/dryRunOutcomes.ts writes it from the dry-run path of
// src/anti-rug/exitTrigger.ts), and its outcome an hour later, written once by the outcome job. One row per
// (chain, rug event id): a rug re-detected after a restart is not inserted again.
// ---------------------------------------------------------------------------

/** An antirug_dryrun_events row as stored. */
export interface DryRunEventRow {
    id: number;
    chain: string;
    token: string;
    pool: string | null;
    block: number | null;
    detected_at: number;
    signals_json: string;
    verdict: string;
    trade_id: number | null;
    price_at_detection: string | null;
    outcome_json: string | null;
    outcome_at: number | null;
    rug_event_id: string | null;
    dex_name: string | null;
    fee_tier: number | null;
    probe_amount_raw: string | null;
    token_decimals: number | null;
}

/** What the dry-run path records for one detection. */
export interface DryRunEventInsert {
    chain: string;
    token: string;
    pool: string | null;
    block: number | null;
    detectedAt: number;
    signalsJson: string;
    verdict: string;
    tradeId: number | null;
    priceAtDetection: string | null;
    rugEventId: string | null;
    dexName: string | null;
    feeTier: number | null;
    probeAmountRaw: string | null;
    tokenDecimals: number | null;
}

const insertDryRunEventStmt = preparedStatement(`
    INSERT OR IGNORE INTO antirug_dryrun_events
        (chain, token, pool, block, detected_at, signals_json, verdict, trade_id, price_at_detection, rug_event_id, dex_name, fee_tier, probe_amount_raw, token_decimals)
    VALUES (@chain, @token, @pool, @block, @detectedAt, @signalsJson, @verdict, @tradeId, @priceAtDetection, @rugEventId, @dexName, @feeTier, @probeAmountRaw, @tokenDecimals)
`);
const selectPendingDryRunEventsStmt = preparedStatement(
    `SELECT * FROM antirug_dryrun_events WHERE outcome_json IS NULL AND detected_at <= ? ORDER BY detected_at, id`,
);
const writeDryRunOutcomeStmt = preparedStatement(
    `UPDATE antirug_dryrun_events SET outcome_json = @outcomeJson, outcome_at = @outcomeAt WHERE id = @id AND outcome_json IS NULL`,
);
const selectDryRunEventsStmt = preparedStatement(`SELECT * FROM antirug_dryrun_events WHERE chain = ? ORDER BY detected_at DESC, id DESC LIMIT ?`);
const selectBuyStatusStmt = preparedStatement(`SELECT status FROM trades WHERE id = ? AND action = 'buy'`);
const selectLastSellTimeStmt = preparedStatement(`SELECT MAX(timestamp) AS t FROM trades WHERE buy_trade_id = ? AND action = 'sell'`);

/** Record one dry-run detection. Returns false when the same (chain, rug event id) is already recorded. */
export function insertDryRunEvent(row: DryRunEventInsert): { inserted: boolean; id: number | null } {
    const r = insertDryRunEventStmt.run(row);
    return r.changes > 0 ? { inserted: true, id: Number(r.lastInsertRowid) } : { inserted: false, id: null };
}

/** Every detection with no outcome yet that was made at or before `detectedAtOrBefore` (ms), oldest first. */
export function selectPendingDryRunEvents(detectedAtOrBefore: number): DryRunEventRow[] {
    return selectPendingDryRunEventsStmt.all(detectedAtOrBefore) as DryRunEventRow[];
}

/** Write a detection's outcome once. Returns false when it already had one. */
export function writeDryRunOutcome(id: number, outcomeJson: string, outcomeAt: number): boolean {
    return writeDryRunOutcomeStmt.run({ id, outcomeJson, outcomeAt }).changes > 0;
}

/** A chain's detections, newest first, at most `limit`. */
export function selectDryRunEvents(chain: string, limit: number): DryRunEventRow[] {
    return selectDryRunEventsStmt.all(chain, limit) as DryRunEventRow[];
}

/** A buy row's status and its last sell's time (unix seconds), for the dry-run outcome; undefined when no buy row. */
export function getDryRunPositionFacts(tradeId: number): { status: string; lastSellSec: number | null } | undefined {
    const buy = selectBuyStatusStmt.get(tradeId) as { status: string } | undefined;
    if (!buy) return undefined;
    const sell = selectLastSellTimeStmt.get(tradeId) as { t: number | null } | undefined;
    return { status: buy.status, lastSellSec: sell?.t ?? null };
}
