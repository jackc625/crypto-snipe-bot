import Database from 'better-sqlite3';
import { preparedStatement } from './connection.ts';

// --- Prepared Statements (cached for performance) ---

const insertTradeStmt = preparedStatement(`
    INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name, buy_trade_id)
    VALUES (@token, @chain, @action, @txHash, @block, @timestamp, @amountIn, @amountOut, @gasCost, @priceAtAction, @status, @poolType, @feeTier, @dexName, @buyTradeId)
`);

/** The named parameters of insertTrade.run (buyTradeId: a sell-side row's buy row id, plan 24-09 Task 9). */
export interface InsertTradeParams {
    token: string;
    chain: string;
    action: string;
    txHash: string | null;
    block: number | null;
    timestamp: number;
    amountIn: string | null;
    amountOut: string | null;
    gasCost: string | null;
    priceAtAction: string | null;
    status: string;
    poolType: string;
    feeTier: number | null;
    dexName: string | null;
    buyTradeId?: number | null;
}

// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): every sell-side insert
// passes buyTradeId, the id of the position's buy row, so the risk formulas read which buy a sell
// belongs to instead of matching it to every earlier buy of the token. A buy row (and any caller that
// does not pass it) stores NULL.
export const insertTrade = {
    run(params: InsertTradeParams): Database.RunResult {
        return insertTradeStmt.run({ ...params, buyTradeId: params.buyTradeId ?? null });
    },
};

export const updateTradeStatus = preparedStatement(`
    UPDATE trades SET status = ? WHERE token = ? AND chain = ? AND status = 'pending'
`);

// Phase 24 plan 24-05 (AUD-TX-012, OD-54, D-04): one row by its id, for the reorg repair: a buy reorged
// out for good is set 'failed' by its own id (updateTradeStatus above would change every pending row
// of the token on the chain), and a sell reorged out restores its buy row to 'pending' (D-23). Status
// only: no new column, no schema step.
export const updateTradeStatusById = preparedStatement(`
    UPDATE trades SET status = ? WHERE id = ?
`);
// AUD-TX-012: a relanded inclusion updates the block a row stores, by the row's id.
export const updateTradeBlockById = preparedStatement(`
    UPDATE trades SET block = ? WHERE id = ?
`);
// AUD-TX-012: the trade row a reorg repair acts on (token, DEX, pool type, fee tier).
export const getTradeById = preparedStatement(`SELECT * FROM trades WHERE id = ?`);
// Phase 24 plan 24-05 (AUD-TX-031, OD-54, D-04; operator ruling REORG-REVIEW-01): a sell-side row
// (sell or partial_sell) of a sale that was reorged out of the chain and can no longer land is
// removed by the exact id the sell wrote, never by token or chain, so trades only ever lists sales
// that really happened and no money reader counts one that did not. The caller logs every column
// of the row and sends the alert that names it first (src/exitEngine.ts sellRowForRemoval and its callers).
export const deleteTradeById = preparedStatement(`
    DELETE FROM trades WHERE id = ? AND action IN ('sell', 'partial_sell')
`);

/**
 * Factory for the chain-scoped `isTokenSniped` prepared statement.
 *
 * Exported so unit tests can build an equivalent statement against a fresh
 * in-memory DB and exercise the EXACT same SQL literal as production. Without
 * this factory, tests would have to either (a) import the production singleton
 * (which is bound to the real DB file via DB_PATH) or (b) copy the SQL into
 * the test file — the latter being what Gemini/Codex flagged in Phase 15
 * review as "testing the map, not the territory".
 *
 * Phase 15 / CHAIN-02 / INT-DEDUP-NO-CHAIN.
 */
export function makeIsTokenSnipedStmt(database: Database.Database): Database.Statement {
    return database.prepare(`
        SELECT 1 FROM trades WHERE token = ? AND chain = ? LIMIT 1
    `);
}

export const isTokenSniped = preparedStatement(makeIsTokenSnipedStmt);

/**
 * Phase 24 plan 24-13 (operator ruling D-70, OD-26, OD-69): the oldest OPEN buy row of a token on a
 * chain, or undefined. Open is D-23's one meaning (schema version 9): a buy row the wallet may still
 * hold stays status 'pending', including a held position after a failed exit (exit_state
 * 'exit_failed_held'); 'sold' is a genuine close (the zero-balance close included) and 'failed' a buy
 * that never landed. The token is compared in lower case. The deliberate buy is refused while this
 * returns a row (src/bot.ts deliberateHeldReason).
 */
export const selectOpenBuyOfToken = preparedStatement(`
    SELECT id, status FROM trades WHERE lower(token) = lower(?) AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id LIMIT 1
`);

// --- Risk Management readers ---

// RISK-03: Count open positions across all chains (D-10)
export const getOpenPositionCount = preparedStatement(`SELECT COUNT(*) AS count FROM trades WHERE status = 'pending' AND action = 'buy'`);

// Phase 24 plan 24-09 Task 9 (AUD-DB-013, D-21): a landed buy's gas, recorded by its writer from the
// buy receipt (gasUsed x effectiveGasPrice) once the row exists; never overwrites a recorded value.
export const setBuyGasWei = preparedStatement(`
    UPDATE trades SET buy_gas_wei = ? WHERE id = ? AND action = 'buy' AND buy_gas_wei IS NULL
`);

export const getTradeIdForPendingToken = preparedStatement(
    `SELECT id FROM trades WHERE token = ? AND chain = ? AND status = 'pending' AND action = 'buy' ORDER BY timestamp DESC LIMIT 1`,
);

// WR-06: cached prepared statement for src/preflight.ts checkStaleData scan.
// Previously the statement was rebuilt inside checkStaleData on every call,
// bypassing the prepared-statement caching pattern used everywhere else here.
// One-shot scan today; setInterval-driven by a future phase (the comment at
// preflight.ts:482 already hints). Hoisting now keeps the SQL literal under
// the same test surface as the other cached statements and surfaces SQL syntax
// errors at module load instead of first call.
export const getStaleTradesQuery = preparedStatement(
    `SELECT id, token, chain, timestamp FROM trades WHERE status = 'pending' AND action = 'buy' AND timestamp < ?`,
);

// --- Restart-Resume Scan (Phase 21.2 / Plan 21.2-11 / STOP-THE-LINE-04-D / S-1) ---
//
// THE BUG THIS CLOSES (finding S-1, surfaced by the 21.2-10 fork-rehearsal gate):
// 21.2-07 persists a failed-still-held position as exit_state.exit_status=
// 'exit_failed_held' (markExitFailedHeld, db.ts:540) and KEEPS anti-rug + re-arms
// the poll timer AT RUNTIME — but the balance-truth catch stamps trades.status=
// 'failed' for operator visibility (exitEngine.ts:1054). The two reboot scans
// previously filtered `status='pending' AND action='buy'` ONLY (and exit_status
// was READ nowhere on restart), so a catch-path exit_failed_held row was SILENTLY
// DROPPED on reboot: no exit monitor, no anti-rug — the LADYS-class harm
// (T-21.2-DROPRUG) surviving a restart. The DESIGN always intended a restart to
// resume it (db.ts:529 "so the row re-enters monitoring + re-registers anti-rug");
// only the READ side was missing. These two statements ARE that read side.
//
// D-QUALITY-FIRST: we read the DISTINCT `exit_failed_held` lifecycle marker rather
// than collapsing the catch path back to 'pending' — preserving the operator-
// visible trades.status='failed' (a failed-still-held position is NOT a healthy
// open buy; the operator must still see it as failed) while the resume set unions
// it back into monitoring by its durable identity.
//
// The set is the UNION of (a) the pre-existing healthy open-buy scan and (b) every
// trade whose exit_state row is stamped `exit_failed_held`, REGARDLESS of
// trades.status. exit_state.trade_id is a PRIMARY KEY → at most one exit_state row
// per trade, so the LEFT JOIN yields exactly one row per trade (DISTINCT is a
// belt-and-suspenders guard). `is_failed_held` is the discriminator the resume
// loop logs on (D-ALERTS op:'exit.failed-held.resumed'); COALESCE(...,0) because a
// LEFT JOIN miss makes `e.exit_status` NULL and `NULL = 'x'` is NULL in SQLite.
// The literal MUST stay exactly 'exit_failed_held' (the markExitFailedHeld
// contract at db.ts:537 + the 21.2-10 fork restart-resume test).
//
// Phase 24 plan 24-09 (AUD-API-001, AUD-DB-003; OD-64, D-23; ESC-PRE-04): the status
// lifecycle replaces the union above. A position the wallet still holds stays
// trades.status = 'pending' after a failed exit (the catch path writes exit_state only),
// and schema version 9 moved every landed 'failed' buy row (one with an exit_state row)
// back to 'pending', so 'pending' is the single meaning of open and both scans select
// pending buys only, with no per-query union. The union is gone on purpose: it also
// selected a buy row already 'sold' whose exit_state still read exit_failed_held (a
// position sold after a failed exit, kept until the sell is final at the confirmation
// depth), and a restart in that window would have resumed a sold position, read its
// zero balance and recorded a second, zero-proceeds close for it. `is_failed_held`
// stays the discriminator the resume loop logs on (op 'exit.failed-held.resumed').
//
// getResumeExitMonitorTrades — drives resumeMultiChainMonitoring (re-arm the poll
// loop via resumeExitMonitor; the balanceOf guard stays the source of truth so a
// genuinely-closed position is never resurrected).
export const getResumeExitMonitorTrades = preparedStatement(`
    SELECT DISTINCT t.token, t.chain, t.pool_type, t.fee_tier, t.id, t.dex_name,
        COALESCE(e.exit_status = 'exit_failed_held', 0) AS is_failed_held
    FROM trades t
    LEFT JOIN exit_state e ON e.trade_id = t.id
    WHERE t.status = 'pending' AND t.action = 'buy'
`);

// getResumeAntiRugTrades — drives resumeAntiRugMonitoring. SAME pending-buy set, but INNER
// JOIN lp_baseline (the anti-rug register precondition: registerAntiRugPosition
// needs the baseline row). The INNER JOIN naturally excludes any position lacking
// a baseline row — for an exit_failed_held position that is the pre-Phase-19 gap,
// which resumeAntiRugMonitoring logs (NOT silently drops) before this query, so
// the exclusion is operator-visible rather than invisible.
export const getResumeAntiRugTrades = preparedStatement(`
    SELECT DISTINCT t.id, t.token, t.chain, t.pool_type, t.fee_tier, t.dex_name, b.pair_or_pool_address,
        COALESCE(e.exit_status = 'exit_failed_held', 0) AS is_failed_held
    FROM trades t
    INNER JOIN lp_baseline b ON b.trade_id = t.id
    LEFT JOIN exit_state e ON e.trade_id = t.id
    WHERE t.status = 'pending' AND t.action = 'buy'
`);
