// src/utils/db.ts
// SQLite database singleton with WAL mode, schema migrations, and prepared statements.
// Reads DB_PATH directly from process.env to avoid circular dependency with config.ts.
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { logger } from '../logger.ts';
import { findRepoRoot } from '../repoRoot.ts';
import { assertNotProdDbUnderVitest, openGuardedDb, resolveDbPath } from '../../utils/dbPath.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema, normalizeLegacyMainnetRowsOn, runLegacyDataUpgrade } from '../../utils/dbSchema.ts';
import { buyCostWei, buyGasWei, gasWei, positionTokenUnits, sellProceedsWei, soldTokenUnits, weiToEth, weiToEthText } from '../amounts.ts';

// Anchored to the repository root, never the directory the process started in (SAFE-05).
const vitest = !!process.env.VITEST;
const repoRoot = findRepoRoot(import.meta.filename);
const DB_PATH = resolveDbPath(process.env.DB_PATH, repoRoot, { vitest });

if (vitest) {
    // Src-layer tripwire (SAFE-02): under Vitest the live data folder can never be opened from
    // here, independently of the setup-layer rails.
    assertNotProdDbUnderVitest(DB_PATH, repoRoot);
    // Tests create fresh DBs; a temp folder may not exist yet.
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }
}

// Plan 24-14 Task 5 (AUD-DB-006, OD-74, D-54) and plan 24-23 Task 3 (AUD-DB-030): loading this
// module never changes the database. openGuardedDb reads the schema facts from a probe copy and
// makes every refusal before its read-write open, so no pragma or write happens first (SAFE-05): a
// newer schema, (outside Vitest) a missing or uninitialised file, a database below this build's
// schema (DB_REFUSED_OLDER_SCHEMA), and one at the current schema that still holds legacy data (a
// trades row stamped 'mainnet', or a .bot-state.json in this working folder waiting for an empty
// trades table: DB_REFUSED_PENDING_UPGRADE), the last two naming npm run db:upgrade, which upgrades
// after a verified backup. A refusal never closes a read-write connection (closing the last
// connection of a WAL database checkpoints it, a write). The one exception is today's: under Vitest
// a missing, empty or version-0 file is a fresh test database, created and migrated below.
const db = openGuardedDb(DB_PATH, { vitest, current: CURRENT_SCHEMA_VERSION, legacyCwd: process.cwd() });
const creatingTestDb = vitest && (db.pragma('user_version', { simple: true }) as number) === 0;

// Enable WAL mode for concurrent reads during monitoring loops
db.pragma('journal_mode = WAL');
// synchronous = FULL (AUD-DB-021, D-12): every commit syncs the WAL before it returns, so a
// just-written position record survives a power loss or OS crash. Under NORMAL a WAL database
// keeps committed frames across a process crash but can roll back its last commits on a power
// loss or OS crash.
db.pragma('synchronous = FULL');
// Wait 5s for locks instead of failing immediately
db.pragma('busy_timeout = 5000');

// --- Schema Migration ---
// The schema and its migrations live in ./dbSchema.ts, shared with scripts/db-init.ts and
// scripts/db-upgrade.ts. Plan 24-14 Task 5 (AUD-DB-006, D-54): they run at load only for the fresh
// Vitest test database; an existing database is upgraded only by npm run db:upgrade.

if (creatingTestDb) {
    migrateSchema(db);
    runLegacyDataUpgrade(db, process.cwd());
}

// --- JSON State Migration (D-07) ---
// Plan 24-14 Task 5 (AUD-DB-006, D-54): moved out of module load into dbSchema.ts
// runLegacyDataUpgrade (the JSON import and the 'mainnet' normalization in one transaction), which
// npm run db:upgrade runs after its verified backup.

// --- Legacy Chain Identifier Normalization (Phase 15, CHAIN-02, D-A1) ---
//
// Pre-Phase-4 ETH trades were stored with chain='mainnet' (the old default
// and the hardcoded literal in migrateJsonState). The runtime identifier
// from chainRegistry.ts is 'eth' for the Ethereum chain. After Phase 15
// adds `WHERE chain = ?` to isTokenSniped, a WHERE clause that binds 'eth'
// would silently miss legacy rows stamped 'mainnet' — causing the bot to
// re-snipe already-sniped ETH tokens.
//
// This helper is idempotent: once all rows are 'eth', subsequent runs
// update zero rows. Safe to call on every module load.
//
// Scope is deliberately narrow: only the exact literal 'mainnet' is
// rewritten to 'eth'. Other chain identifiers ('bsc', 'base', 'arb') are
// untouched.
export function normalizeLegacyMainnetRows(database: Database.Database = db): void {
    // Plan 24-14 Task 5: the same UPDATE, from dbSchema.ts (where db:upgrade reaches it without
    // loading this module). No longer called at module load (AUD-DB-006, D-54).
    const changes = normalizeLegacyMainnetRowsOn(database);
    if (changes > 0) {
        logger.info({ rowsNormalized: changes }, 'Normalized legacy mainnet → eth chain identifiers in trades table');
    }
}

// --- Prepared Statements (cached for performance) ---

const insertTradeStmt = db.prepare(`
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
const insertTrade = {
    run(params: InsertTradeParams): Database.RunResult {
        return insertTradeStmt.run({ ...params, buyTradeId: params.buyTradeId ?? null });
    },
};

const updateTradeStatus = db.prepare(`
    UPDATE trades SET status = ? WHERE token = ? AND chain = ? AND status = 'pending'
`);

// Phase 24 plan 24-05 (AUD-TX-012, OD-54, D-04): one row by its id, for the reorg repair: a buy reorged
// out for good is set 'failed' by its own id (updateTradeStatus above would change every pending row
// of the token on the chain), and a sell reorged out restores its buy row to 'pending' (D-23). Status
// only: no new column, no schema step.
const updateTradeStatusById = db.prepare(`
    UPDATE trades SET status = ? WHERE id = ?
`);
// AUD-TX-012: a relanded inclusion updates the block a row stores, by the row's id.
const updateTradeBlockById = db.prepare(`
    UPDATE trades SET block = ? WHERE id = ?
`);
// AUD-TX-012: the trade row a reorg repair acts on (token, DEX, pool type, fee tier).
const getTradeById = db.prepare(`SELECT * FROM trades WHERE id = ?`);
// Phase 24 plan 24-05 (AUD-TX-031, OD-54, D-04; operator ruling REORG-REVIEW-01): a sell-side row
// (sell or partial_sell) of a sale that was reorged out of the chain and can no longer land is
// removed by the exact id the sell wrote, never by token or chain, so trades only ever lists sales
// that really happened and no money reader counts one that did not. The caller logs every column
// of the row and sends the alert that names it first (src/exitEngine.ts sellRowForRemoval and its callers).
const deleteTradeById = db.prepare(`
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

const isTokenSniped = makeIsTokenSnipedStmt(db);

/**
 * Phase 24 plan 24-13 (operator ruling D-70, OD-26, OD-69): the oldest OPEN buy row of a token on a
 * chain, or undefined. Open is D-23's one meaning (schema version 9): a buy row the wallet may still
 * hold stays status 'pending', including a held position after a failed exit (exit_state
 * 'exit_failed_held'); 'sold' is a genuine close (the zero-balance close included) and 'failed' a buy
 * that never landed. The token is compared in lower case. The deliberate buy is refused while this
 * returns a row (src/bot.ts deliberateHeldReason).
 */
const selectOpenBuyOfToken = db.prepare(`
    SELECT id, status FROM trades WHERE lower(token) = lower(?) AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id LIMIT 1
`);

// --- P&L and risk readers (DB-04: computed on query, not stored) ---
//
// Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): every stored native amount is a wei integer
// string (schema version 10) and every reader reads it through src/utils/amounts.ts, loading the rows
// and computing in BigInt (no SQL arithmetic over amount text, no SQLite SUM over wei). The API JSON
// keeps its ETH-number contract through weiToEth.
//
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): a sell-side row belongs to
// the buy row its buy_trade_id names (written by every sell-side insert, backfilled by version 11),
// never to every earlier buy of the same token and chain. The cost-basis risk formulas (daily loss,
// exposure, the dashboard P&L series) live in src/riskManager.ts with its one share function,
// positionCostShares; this module only loads the rows (positionsForRisk) and the per-position P&L.

/** A buy row as the risk and P&L readers load it. */
export interface RiskBuyRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    buy_gas_wei: string | null;
    position_token_units: string | null;
    timestamp: number;
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null;
    status: string;
}

/** A sell-side row ('sell', 'partial_sell', the zero-balance close) as the risk and P&L readers load it. */
export interface RiskSellRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    timestamp: number;
    close_kind: string | null;
    buy_trade_id: number | null;
}

const BUY_COLUMNS =
    'id, token, chain, action, amount_in, amount_out, gas_cost, buy_gas_wei, position_token_units, timestamp, pool_type, fee_tier, dex_name, status';

const pnlBuyRows = db.prepare(`
    SELECT ${BUY_COLUMNS} FROM trades b
    WHERE b.action = 'buy'
      AND (? IS NULL OR b.token = ?)
      AND (? IS NULL OR b.chain = ?)
      AND (? IS NULL OR b.timestamp >= ?)
      AND (? IS NULL OR b.timestamp <= ?)
    ORDER BY b.timestamp DESC, b.id ASC
`);
const allBuyRows = db.prepare(`SELECT ${BUY_COLUMNS} FROM trades WHERE action = 'buy' ORDER BY id`);
// Sell order: a position's sell-side rows are inserted in the order they happened, so id order.
const allSellSideRows = db.prepare(`
    SELECT id, token, chain, action, amount_in, amount_out, gas_cost, timestamp, close_kind, buy_trade_id
    FROM trades WHERE action IN ('sell', 'partial_sell') ORDER BY id
`);

/** Every sell-side row, grouped by the buy row it is linked to (buy_trade_id), in sell (id) order; unlinked rows apart. */
function sellSideByBuy(): { byBuy: Map<number, RiskSellRow[]>; unlinked: RiskSellRow[] } {
    const byBuy = new Map<number, RiskSellRow[]>();
    const unlinked: RiskSellRow[] = [];
    for (const r of allSellSideRows.all() as RiskSellRow[]) {
        if (r.buy_trade_id === null) {
            unlinked.push(r);
            continue;
        }
        const list = byBuy.get(r.buy_trade_id);
        if (list) list.push(r);
        else byBuy.set(r.buy_trade_id, [r]);
    }
    return { byBuy, unlinked };
}

/** One position: its buy row and the sell-side rows linked to it, in sell order. */
export interface RiskPosition {
    buy: RiskBuyRow;
    sells: RiskSellRow[];
}

/**
 * Every position (each buy row with its linked sell-side rows, buy id order) and the sell-side rows
 * linked to no buy (a sell the version 11 backfill found no earlier landed buy for), for the risk
 * formulas in src/riskManager.ts.
 */
export function positionsForRisk(): { positions: RiskPosition[]; unlinked: RiskSellRow[] } {
    const { byBuy, unlinked } = sellSideByBuy();
    const positions = (allBuyRows.all() as RiskBuyRow[]).map((buy) => ({ buy, sells: byBuy.get(buy.id) ?? [] }));
    return { positions, unlinked };
}

export interface PnLResult {
    buy_id: number;
    token: string;
    chain: string;
    /** The buy's cost as decimal ETH/BNB text (formatted from its stored wei), or null. */
    buy_cost: string | null;
    /** The buy's cost in wei (integer text), or null. */
    buy_cost_wei: string | null;
    /** The buy's own gas (buy_gas_wei) as decimal ETH/BNB text, or null when not recorded. */
    buy_gas: string | null;
    sell_revenue: number; // ETH/BNB, the sum of its sell-side rows' proceeds (0 when none)
    sell_revenue_wei: string;
    sell_gas: number; // ETH/BNB
    sell_gas_wei: string;
    realized_pnl: number; // ETH/BNB: proceeds - cost - buy gas - sell gas (negative when no sells)
    realized_pnl_wei: string;
    buy_time: number;
    sell_time: number | null;
    sell_count: number; // D-02: count of sell + partial_sell events
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null; // DEX identity for multi-dex resolution (Phase 12)
    buy_status: string; // 'pending' | 'sold' | 'failed' -- for open/closed detection
    /**
     * Plan 24-09 Task 11 (AUD-API-016, D-21): the token base units the position still holds, its
     * position_token_units minus every linked sell-side row's sold units (integer text, never below
     * 0), or null when the total or a sold amount is unknown.
     */
    held_token_units: string | null;
}

/** One row per buy (the position), over the sell-side rows linked to it by buy_trade_id. */
export function getPnL(filters?: { token?: string; chain?: string; fromTimestamp?: number; toTimestamp?: number }): PnLResult[] {
    const token = filters?.token?.toLowerCase() ?? null;
    const chain = filters?.chain ?? null;
    const from = filters?.fromTimestamp ?? null;
    const to = filters?.toTimestamp ?? null;
    const buys = pnlBuyRows.all(token, token, chain, chain, from, from, to, to) as RiskBuyRow[];
    const { byBuy } = sellSideByBuy();
    return buys.map((b): PnLResult => {
        const own = byBuy.get(b.id) ?? [];
        const cost = b.amount_in === null ? null : buyCostWei(b);
        const buyGas = buyGasWei(b);
        let revenue = 0n;
        let sellGas = 0n;
        let sellTime: number | null = null;
        for (const s of own) {
            revenue += sellProceedsWei(s) ?? 0n;
            sellGas += gasWei(s);
            sellTime = sellTime === null || s.timestamp > sellTime ? s.timestamp : sellTime;
        }
        const pnl = revenue - (cost ?? 0n) - buyGas - sellGas;
        const total = positionTokenUnits(b);
        let held: bigint | null = total;
        for (const s of own) {
            const sold = soldTokenUnits(s);
            held = held === null || sold === null ? null : held - sold;
        }
        return {
            buy_id: b.id,
            token: b.token,
            chain: b.chain,
            buy_cost: cost === null ? null : weiToEthText(cost),
            buy_cost_wei: cost === null ? null : cost.toString(),
            buy_gas: b.buy_gas_wei === null ? null : weiToEthText(buyGas),
            sell_revenue: weiToEth(revenue),
            sell_revenue_wei: revenue.toString(),
            sell_gas: weiToEth(sellGas),
            sell_gas_wei: sellGas.toString(),
            realized_pnl: weiToEth(pnl),
            realized_pnl_wei: pnl.toString(),
            buy_time: b.timestamp,
            sell_time: sellTime,
            sell_count: own.length,
            pool_type: b.pool_type,
            fee_tier: b.fee_tier,
            dex_name: b.dex_name,
            buy_status: b.status,
            held_token_units: held === null ? null : (held > 0n ? held : 0n).toString(),
        };
    });
}

// --- Risk Management readers ---

// RISK-03: Count open positions across all chains (D-10)
const getOpenPositionCount = db.prepare(`SELECT COUNT(*) AS count FROM trades WHERE status = 'pending' AND action = 'buy'`);

// Phase 24 plan 24-09 Task 9 (AUD-DB-013, D-21): a landed buy's gas, recorded by its writer from the
// buy receipt (gasUsed x effectiveGasPrice) once the row exists; never overwrites a recorded value.
const setBuyGasWei = db.prepare(`
    UPDATE trades SET buy_gas_wei = ? WHERE id = ? AND action = 'buy' AND buy_gas_wei IS NULL
`);

// --- Exit State Prepared Statements (Phase 7) ---
const upsertExitStateStmt = db.prepare(`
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
const setPositionTokenUnits = db.prepare(`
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

const upsertExitState = {
    run(params: ExitStateParams): Database.RunResult {
        return db.transaction((): Database.RunResult => {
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
const rebaselineExitState = db.prepare(`
    UPDATE exit_state
    SET entry_price = NULL, high_water_mark = NULL, trailing_activated = 0, volatility_samples = '[]',
        probe_amount_raw = @probeAmountRaw, token_decimals = NULL
    WHERE trade_id = @tradeId
`);

// getExitState returns the FULL row including the v7 columns (exit_failure_count +
// exit_status). The restart-resume path (21.2-10) reads exit_status to decide
// whether a row re-enters monitoring as a still-held failed exit.
const getExitState = db.prepare(`SELECT * FROM exit_state WHERE trade_id = ?`);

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
const markExitFailedHeld = db.prepare(`
    UPDATE exit_state
    SET exit_status = 'exit_failed_held',
        exit_failure_count = exit_failure_count + 1
    WHERE trade_id = ?
`);

// Plan 24-27 Task 4 (AUD-EXIT-036, 24-REVIEW.md WR-11): a landed sale of the position ends its run of failed
// exits, so the count is consecutive, as the routine pause and its alert say: exit_failure_count back to 0 and
// the 'exit_failed_held' marker cleared (another marker, such as 'closed_zero_balance', is kept). A row with no
// failure to clear is not written.
const resetExitFailures = db.prepare(`
    UPDATE exit_state
    SET exit_failure_count = 0,
        exit_status = CASE WHEN exit_status = 'exit_failed_held' THEN NULL ELSE exit_status END
    WHERE trade_id = ? AND (exit_failure_count <> 0 OR exit_status = 'exit_failed_held')
`);

const deleteExitState = db.prepare(`DELETE FROM exit_state WHERE trade_id = ?`);

// Phase 24 plan 24-09 Task 6 (AUD-DB-003, OD-64, OD-58, D-23): the resume's zero-balance close. A
// landed position the wallet no longer holds at resume (sold or drained outside the bot) is recorded
// closed in one transaction, with or without an exit_state row: its buy row is set 'sold' by its own
// id, one synthetic sell row is written for it (close_kind 'zero-balance', no transaction hash, zero
// proceeds and zero gas; its amount_in the still-unsold token amount in token base units when the
// exit_state row gives the original amount, else NULL), and an existing exit_state row is marked
// 'closed_zero_balance'. Nothing is written to exit_state when it has no row (its entry price and
// original amount are NOT NULL and unknown). Under D-21 the daily-loss rule charges this row the
// position's remaining cost (the bot cannot see the proceeds of a sale made outside it).
const insertZeroBalanceCloseRow = db.prepare(`
    INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name, close_kind, buy_trade_id)
    VALUES (@token, @chain, 'sell', NULL, NULL, @timestamp, @amountIn, '0', '0', NULL, 'sold', @poolType, @feeTier, @dexName, 'zero-balance', @buyTradeId)
`);
// Plan 24-09 Task 9 (AUD-DB-013, D-21): the position's own sell-side rows, linked by buy_trade_id.
const sellSideAmountsOfBuy = db.prepare(`
    SELECT amount_in FROM trades
    WHERE buy_trade_id = ? AND action IN ('sell', 'partial_sell')
`);
const markExitStateClosedZeroBalance = db.prepare(`UPDATE exit_state SET exit_status = 'closed_zero_balance' WHERE trade_id = ?`);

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
    return db.transaction((): ZeroBalanceCloseResult => {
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

// --- Buy intents (Phase 24 plan 24-10 Task 2, D-12, OD-18, OD-27; schema version 12) ---
//
// The write-ahead record of a buy (src/utils/dbSchema.ts version 12 explains every column). An intent is
// inserted 'claimed' inside the wallet's nonce lock before the buy strategy runs; each signed hash is
// appended BEFORE its send (state 'signed'); it is resolved to one of the four terminal states, or moved
// to 'held-receipt-pending', from chain truth. better-sqlite3 writes are synchronous, so a row is
// committed before the next line runs.

/** Every state a buy intent can hold (the table's CHECK list). */
export type BuyIntentState = 'claimed' | 'signed' | 'held-receipt-pending' | 'landed' | 'not-landed' | 'reverted' | 'landed-not-ours';
/** The unresolved states: an intent in one of them counts in the risk gate and holds its chain:token claim. */
export const UNRESOLVED_INTENT_STATES: readonly BuyIntentState[] = ['claimed', 'signed', 'held-receipt-pending'];
/** The terminal states a resolution writes. */
export type ResolvedIntentState = 'landed' | 'not-landed' | 'reverted' | 'landed-not-ours';

/** One element of buy_intents.signed_hashes. */
export interface IntentSignedHash {
    hash: string;
    nonce: number;
    /** A Flashbots bundle: its last target block. */
    lastTargetBlock?: number;
    /** A public transaction: its swap deadline, unix seconds. */
    deadlineTs?: number;
    /** An anti-rug transaction that took the intent's stuck nonce over (plan 24-12, D-57/D-58): extends no window. */
    takeover?: { by: string };
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer, never a buy hash: extends no window. */
    cancel?: true;
}

/** A buy_intents row as stored (signed_hashes is JSON text). */
export interface BuyIntentRow {
    id: number;
    chain: string;
    token: string;
    wallet: string;
    source: string | null;
    pool_type: string | null;
    dex_name: string | null;
    fee_tier: number | null;
    pair_or_pool: string | null;
    amount_in_wei: string;
    nonce: number | null;
    signed_hashes: string;
    state: BuyIntentState;
    resolution_reason: string | null;
    trade_id: number | null;
    created_block: number;
    valid_until_block: number | null;
    valid_until_ts: number | null;
    created_ts: number;
    resolved_ts: number | null;
}

/** The named parameters of insertBuyIntent.run. */
export interface InsertBuyIntentParams {
    chain: string;
    token: string;
    wallet: string;
    source?: string | null;
    poolType?: string | null;
    dexName?: string | null;
    feeTier?: number | null;
    pairOrPool?: string | null;
    amountInWei: string;
    createdBlock: number;
    createdTs?: number;
}

const insertBuyIntentStmt = db.prepare(`
    INSERT INTO buy_intents (chain, token, wallet, source, pool_type, dex_name, fee_tier, pair_or_pool, amount_in_wei, state, created_block, created_ts)
    VALUES (@chain, @token, @wallet, @source, @poolType, @dexName, @feeTier, @pairOrPool, @amountInWei, 'claimed', @createdBlock, @createdTs)
`);
const getBuyIntentStmt = db.prepare(`SELECT * FROM buy_intents WHERE id = ?`);
const setIntentHashesStmt = db.prepare(`
    UPDATE buy_intents SET signed_hashes = @signedHashes, nonce = @nonce, state = @state, valid_until_block = @validUntilBlock, valid_until_ts = @validUntilTs
    WHERE id = @id
`);
const resolveBuyIntentStmt = db.prepare(`
    UPDATE buy_intents SET state = @state, resolution_reason = @reason, trade_id = COALESCE(@tradeId, trade_id), resolved_ts = @resolvedTs
    WHERE id = @id AND state IN ('claimed', 'signed', 'held-receipt-pending')
`);
const selectUnresolvedIntentsStmt = db.prepare(`
    SELECT * FROM buy_intents WHERE state IN ('claimed', 'signed', 'held-receipt-pending') ORDER BY id
`);

/** Inserts an intent in state 'claimed'; the row id is `lastInsertRowid`. */
const insertBuyIntent = {
    run(params: InsertBuyIntentParams): Database.RunResult {
        return insertBuyIntentStmt.run({
            chain: params.chain,
            token: params.token.toLowerCase(),
            wallet: params.wallet.toLowerCase(),
            source: params.source ?? null,
            poolType: params.poolType ?? null,
            dexName: params.dexName ?? null,
            feeTier: params.feeTier ?? null,
            pairOrPool: params.pairOrPool ? params.pairOrPool.toLowerCase() : null,
            amountInWei: params.amountInWei,
            createdBlock: params.createdBlock,
            createdTs: params.createdTs ?? Math.floor(Date.now() / 1000),
        });
    },
};

/** The parsed signed_hashes of a row (a malformed value reads as an error, never as no hashes). */
export function parseIntentHashes(row: Pick<BuyIntentRow, 'id' | 'signed_hashes'>): IntentSignedHash[] {
    const v: unknown = JSON.parse(row.signed_hashes);
    if (!Array.isArray(v)) throw new Error(`buy_intents row ${row.id}: signed_hashes is not a JSON array`);
    return v as IntentSignedHash[];
}

/**
 * The intent's own buy hashes: every signed hash but an anti-rug takeover of its nonce (D-57) and the bloXroute
 * nonce cancel's transfer (plan 24-30, D-600). Only these can be the buy itself.
 */
export function ownIntentHashes(row: Pick<BuyIntentRow, 'id' | 'signed_hashes'>): IntentSignedHash[] {
    return parseIntentHashes(row).filter((h) => !h.takeover && !h.cancel);
}

/**
 * Appends one signed hash to an unresolved intent, in one transaction, BEFORE its send: the state becomes
 * 'signed' (a 'held-receipt-pending' intent keeps its state), `nonce` the element's nonce, and the
 * window columns the latest lastTargetBlock / deadlineTs over the elements that are neither a takeover nor a cancel. Refuses (throws)
 * when the intent does not exist or is already resolved, so a hash is never attached to a closed record.
 */
const appendIntentHash = {
    run(id: number, entry: IntentSignedHash): Database.RunResult {
        return db.transaction((): Database.RunResult => {
            const row = getBuyIntentStmt.get(id) as BuyIntentRow | undefined;
            if (!row) throw new Error(`appendIntentHash: no buy intent ${id}`);
            if (!(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state))
                throw new Error(`appendIntentHash: buy intent ${id} is already resolved (${row.state})`);
            const hashes = parseIntentHashes(row);
            hashes.push(entry);
            let validUntilBlock: number | null = null;
            let validUntilTs: number | null = null;
            for (const h of hashes) {
                if (h.takeover || h.cancel) continue;
                if (typeof h.lastTargetBlock === 'number') validUntilBlock = Math.max(validUntilBlock ?? h.lastTargetBlock, h.lastTargetBlock);
                if (typeof h.deadlineTs === 'number') validUntilTs = Math.max(validUntilTs ?? h.deadlineTs, h.deadlineTs);
            }
            return setIntentHashesStmt.run({
                id,
                signedHashes: JSON.stringify(hashes),
                nonce: entry.nonce,
                state: row.state === 'held-receipt-pending' ? 'held-receipt-pending' : 'signed',
                validUntilBlock,
                validUntilTs,
            });
        })();
    },
};

/** The named parameters of resolveBuyIntent.run. */
export interface ResolveBuyIntentParams {
    id: number;
    state: ResolvedIntentState;
    reason: string | null;
    tradeId?: number | null;
    resolvedTs?: number;
}

/** Moves an unresolved intent to a terminal state (a resolved intent is left as it is: changes 0). */
const resolveBuyIntent = {
    run(params: ResolveBuyIntentParams): Database.RunResult {
        return resolveBuyIntentStmt.run({
            id: params.id,
            state: params.state,
            reason: params.reason,
            tradeId: params.tradeId ?? null,
            resolvedTs: params.resolvedTs ?? Math.floor(Date.now() / 1000),
        });
    },
};

/** Every unresolved intent (claimed, signed, held-receipt-pending), oldest first. */
const selectUnresolvedIntents = {
    all(): BuyIntentRow[] {
        return selectUnresolvedIntentsStmt.all() as BuyIntentRow[];
    },
};

const markIntentHeldStmt = db.prepare(`
    UPDATE buy_intents SET state = 'held-receipt-pending', trade_id = @tradeId WHERE id = @id AND state IN ('claimed', 'signed')
`);
const linkHeldIntentStmt = db.prepare(`
    UPDATE buy_intents SET state = 'landed', resolution_reason = @reason, resolved_ts = @resolvedTs WHERE id = @id AND state = 'held-receipt-pending'
`);

/**
 * Plan 24-10 Task 3 (D-12, AUD-DB-004): the landed buy's trades row and its intent link in ONE
 * transaction: the row is inserted and the intent resolved 'landed' with its trade_id, or neither
 * happens (a failed insert leaves the intent unresolved for chain-truth reconciliation). Returns the
 * inserted row id. The intent must be unresolved; otherwise nothing is written (throws).
 */
function insertTradeAndLinkIntent(intentId: number, params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return db.transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        const linked = resolveBuyIntentStmt.run({ id: intentId, state: 'landed', reason: null, tradeId, resolvedTs: Math.floor(Date.now() / 1000) });
        if (linked.changes !== 1) throw new Error(`insertTradeAndLinkIntent: buy intent ${intentId} is not unresolved; no trades row written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): the rebind of a position armed under its intent
        // identity seeds its exit_state and stores its LP baseline here, in the same transaction.
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

/**
 * Plan 24-10 Task 3 (D-12, AUD-DB-004; review L242@0b6e6a0): a buy whose nonce is consumed and whose
 * token is held while no receipt of its recorded hashes is visible yet. The trades row is written from
 * chain truth (the balance) and the intent moves to 'held-receipt-pending' with that trade_id, in one
 * transaction; it stays unresolved until a receipt confirms or refutes it. Returns the row id.
 */
function insertTradeAndHoldIntent(intentId: number, params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return db.transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        const held = markIntentHeldStmt.run({ id: intentId, tradeId });
        if (held.changes !== 1) throw new Error(`insertTradeAndHoldIntent: buy intent ${intentId} is not claimed or signed; no trades row written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

/**
 * Plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): the pair or pool a trades row's buy intent
 * recorded, for the anti-rug resume's re-baseline of an open position with no lp_baseline row. Undefined
 * when no intent row is linked to the trade (a deliberate buy, or a row older than schema 12).
 */
const getIntentPoolForTrade = db.prepare(`SELECT pair_or_pool FROM buy_intents WHERE trade_id = ? ORDER BY id DESC LIMIT 1`);

/**
 * Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): a landed buy with no intent row
 * (the deliberate buy until 24-13 moves it onto the intent path) writes its trades row and the writes
 * that belong with it (its buy gas, its LP baseline) in ONE transaction, and every later link uses the
 * id this insert returns. Returns the inserted row id; a failed write leaves nothing behind.
 */
function insertTradeInTransaction(params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return db.transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

// Plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12; plan check rounds 2-3): a position that closed while it
// was monitored under its intent identity (no trades row could be written) has its intent resolved
// 'landed' with reason 'closed-before-row: <sell hash> [partials=<hash>,...]' and trade_id NULL until
// its closed records are written. These intents are not unresolved (selectUnresolvedIntents never
// returns them), so boot reconciliation reads them with their own statement.
const selectClosedBeforeRowIntentsStmt = db.prepare(`
    SELECT * FROM buy_intents WHERE state = 'landed' AND resolution_reason LIKE 'closed-before-row:%' AND trade_id IS NULL ORDER BY id
`);
const linkClosedIntentStmt = db.prepare(`
    UPDATE buy_intents SET trade_id = @tradeId WHERE id = @id AND state = 'landed' AND resolution_reason LIKE 'closed-before-row:%' AND trade_id IS NULL
`);
const setClosedBuyUnitsStmt = db.prepare(`
    UPDATE trades SET position_token_units = @units WHERE id = @tradeId AND action = 'buy'
`);
const linkSellRowStmt = db.prepare(`
    UPDATE trades SET buy_trade_id = @buyTradeId WHERE id = @id AND buy_trade_id IS NULL
`);

/** Every closed-before-row intent whose closed records are not written yet, oldest first. */
const selectClosedBeforeRowIntents = {
    all(): BuyIntentRow[] {
        return selectClosedBeforeRowIntentsStmt.all() as BuyIntentRow[];
    },
};

/** A sell-side row of a closed-before-row position: the row to insert, or the id of one already written. */
export interface ClosedSellRecord {
    row: InsertTradeParams;
    rowId: number | null;
}

/**
 * The closed records of a position that closed before its trades row could be written, in ONE
 * transaction: its buy row with status 'sold' (never 'pending'), its buy gas and position_token_units,
 * every sell-side row with buy_trade_id the new buy row's id (a row the exit already wrote is linked,
 * the others inserted), and the intent's trade_id. Throws, writing nothing, when the intent is not a
 * closed-before-row intent without a trade_id (so a second writer, or a second boot, writes nothing).
 * Returns the buy row id.
 */
function writeClosedBeforeRowRecords(
    intentId: number,
    buyRow: InsertTradeParams,
    buyGasWei: string | null,
    positionTokenUnits: string,
    sells: readonly ClosedSellRecord[],
): number {
    return db.transaction((): number => {
        const tradeId = Number(insertTrade.run({ ...buyRow, status: 'sold', buyTradeId: null }).lastInsertRowid);
        if (buyGasWei !== null) setBuyGasWei.run(buyGasWei, tradeId);
        setClosedBuyUnitsStmt.run({ tradeId, units: positionTokenUnits });
        for (const sell of sells) {
            if (sell.rowId !== null) linkSellRowStmt.run({ id: sell.rowId, buyTradeId: tradeId });
            else insertTrade.run({ ...sell.row, buyTradeId: tradeId });
        }
        // A position that closed with no sell of its own (its balance read zero) is closed as 24-09 closes a
        // zero-balance position: one zero-proceeds sell row, so the risk accounting charges its full cost.
        if (sells.length === 0) {
            insertZeroBalanceCloseRow.run({
                token: buyRow.token,
                chain: buyRow.chain,
                timestamp: buyRow.timestamp,
                amountIn: positionTokenUnits,
                poolType: buyRow.poolType,
                feeTier: buyRow.feeTier,
                dexName: buyRow.dexName,
                buyTradeId: tradeId,
            });
        }
        const linked = linkClosedIntentStmt.run({ id: intentId, tradeId });
        if (linked.changes !== 1)
            throw new Error(`writeClosedBeforeRowRecords: buy intent ${intentId} is not a closed-before-row intent without a trade row; nothing written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        return tradeId;
    })();
}

/** A held-receipt-pending intent whose receipt is now visible: resolved 'landed' (its trade_id stays). */
const resolveHeldIntentLanded = {
    run(id: number, reason: string | null, resolvedTs: number = Math.floor(Date.now() / 1000)): Database.RunResult {
        return linkHeldIntentStmt.run({ id, reason, resolvedTs });
    },
};

/** One intent by id. */
const getBuyIntent = {
    get(id: number): BuyIntentRow | undefined {
        return getBuyIntentStmt.get(id) as BuyIntentRow | undefined;
    },
};

const getTradeIdForPendingToken = db.prepare(
    `SELECT id FROM trades WHERE token = ? AND chain = ? AND status = 'pending' AND action = 'buy' ORDER BY timestamp DESC LIMIT 1`,
);

// WR-06: cached prepared statement for src/preflight.ts checkStaleData scan.
// Previously the statement was rebuilt inside checkStaleData on every call,
// bypassing the prepared-statement caching pattern used everywhere else here.
// One-shot scan today; setInterval-driven by a future phase (the comment at
// preflight.ts:482 already hints). Hoisting now keeps the SQL literal under
// the same test surface as the other cached statements and surfaces SQL syntax
// errors at module load instead of first call.
const getStaleTradesQuery = db.prepare(`SELECT id, token, chain, timestamp FROM trades WHERE status = 'pending' AND action = 'buy' AND timestamp < ?`);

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
const getResumeExitMonitorTrades = db.prepare(`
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
const getResumeAntiRugTrades = db.prepare(`
    SELECT DISTINCT t.id, t.token, t.chain, t.pool_type, t.fee_tier, t.dex_name, b.pair_or_pool_address,
        COALESCE(e.exit_status = 'exit_failed_held', 0) AS is_failed_held
    FROM trades t
    INNER JOIN lp_baseline b ON b.trade_id = t.id
    LEFT JOIN exit_state e ON e.trade_id = t.id
    WHERE t.status = 'pending' AND t.action = 'buy'
`);

// --- Anti-Rug Prepared Statements (Phase 19 / ANTIRUG-04 / ANTIRUG-16) ---
//
// upsertLpBaseline: insert or refresh the LP-baseline snapshot for a trade.
// Called from src/anti-rug/lpBaseline.ts (Plan 19-03) on buy-success. Named bind
// parameters match better-sqlite3 v12.8 convention used by upsertExitState above.
// V2 callers populate v2_* columns and set v3_* to null; V3 callers do the inverse.
// On conflict (re-snapshot during resume / partial replay), V2 reserve fields and
// V3 active-liquidity / tick fields are refreshed alongside the new snapshot block
// + ts; pair_or_pool_address and pool_type are immutable per row (set on first insert).
const upsertLpBaseline = db.prepare(`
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

const getLpBaseline = db.prepare(`SELECT * FROM lp_baseline WHERE trade_id = ?`);

const deleteLpBaseline = db.prepare(`DELETE FROM lp_baseline WHERE trade_id = ?`);

// chain_state: per-chain last-seen block for restart-time getLogs(lastSeen+1, current)
// backfill per CONTEXT.md D-BACKFILL. Consumed by src/anti-rug/detector.ts (Plan 19-04)
// on every confirmed event processed and on restart resume. Positional binds used to
// stay symmetric with the simple two-column row shape.
const upsertChainState = db.prepare(`
    INSERT INTO chain_state (chain, last_seen_block, last_updated_ts)
    VALUES (?, ?, ?)
    ON CONFLICT(chain) DO UPDATE SET
        last_seen_block = excluded.last_seen_block,
        last_updated_ts = excluded.last_updated_ts
`);

const getChainState = db.prepare(`SELECT last_seen_block, last_updated_ts FROM chain_state WHERE chain = ?`);

// --- Pause-State Prepared Statements (Phase 20 / Plan 20-01 / OPS-LIVE-09 / D-PAUSE-STORAGE) ---
//
// Single-row pause_state table; CHECK(id=1) guarantees the row is always at id=1
// and the v6 migration seeds it on first boot (INSERT OR IGNORE), so the SELECT
// here always returns a row — readers never need to handle null.
//
// Consumers (Plans 20-02 / 20-04 / 20-05 / 20-07 / 20-08):
//   - getPauseState: kill-switch checkpoints + dashboard read + startMultiChainBot
//                    boot-time pause replay (D-PAUSED-RESTART) read.
//   - setPauseState: dashboard pause endpoint + CLI pause script + preflight wallet
//                    undercut handler (paused_by sentinel values:
//                    'dashboard' / 'cli' / 'preflight' / 'manual').
//   - clearPauseState: dashboard resume + CLI resume.
const getPauseState = db.prepare(`SELECT paused, paused_at, paused_by, reason FROM pause_state WHERE id = 1`);
const setPauseState = db.prepare(`UPDATE pause_state SET paused = 1, paused_at = ?, paused_by = ?, reason = ? WHERE id = 1`);
const clearPauseState = db.prepare(`UPDATE pause_state SET paused = 0, paused_at = NULL, paused_by = NULL, reason = NULL WHERE id = 1`);

// --- Per-chain Stop (Phase 24 / Plan 24-28 Task 4 / D-259, AUD-API-028) ---
//
// One chain_stop row per chain stopped from the dashboard (schema version 18), read and written only by
// src/chainStop.ts: the Stop route inserts it (stopped_at, ms), Start deletes it, and the first read of the stopped set
// after a start loads every row, so a stopped chain stays stopped across a crash or restart until Start.
const listChainStops = db.prepare(`SELECT chain, stopped_at FROM chain_stop ORDER BY chain`);
const insertChainStop = db.prepare(`INSERT OR REPLACE INTO chain_stop (chain, stopped_at) VALUES (?, ?)`);
const deleteChainStop = db.prepare(`DELETE FROM chain_stop WHERE chain = ?`);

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
const setAntirugDryRunStarted = db.prepare(`
    INSERT INTO chain_state (chain, last_seen_block, last_updated_ts, antirug_dry_run_started)
    VALUES (?, 0, ?, ?)
    ON CONFLICT(chain) DO UPDATE SET
        antirug_dry_run_started = COALESCE(chain_state.antirug_dry_run_started, excluded.antirug_dry_run_started)
`);

const getAntirugDryRunStarted = db.prepare(`SELECT antirug_dry_run_started FROM chain_state WHERE chain = ?`);

// --- Exports ---

export function closeDb(): void {
    db.close();
    logger.info('Database connection closed');
}

/** The resolved absolute path of the database this process opened. */
export function getDbFilePath(): string {
    return DB_PATH;
}

/**
 * CR-04 fix: force a WAL fsync after kill-switch state mutations.
 *
 * The connection runs `synchronous = FULL` (AUD-DB-021, plan 24-10), so every
 * commit already syncs the WAL before it returns; a process kill never loses a
 * committed WAL frame under any setting (SQLite: transactions are durable
 * across application crashes regardless of `synchronous`). This checkpoint is
 * kept for the pause/resume kill-switch (the D-PAUSED-RESTART contract per
 * docs/operations/going-live.md and Plan 20-01): it moves the WAL contents into
 * the main DB file right after the flag changes.
 *
 * Call this AFTER setPauseState.run(...) or clearPauseState.run(...). The
 * performance cost is one extra checkpoint per pause/resume — pause/resume are
 * infrequent operator actions, so the cost is amortized away.
 *
 * Implementation note: db.pragma('wal_checkpoint(FULL)') returns a row that
 * we deliberately ignore — the checkpoint succeeding is the durability
 * signal; the (busy, log, checkpointed) tuple is purely diagnostic.
 */
export function forceWalCheckpoint(): void {
    db.pragma('wal_checkpoint(FULL)');
}

/** What claimOrCheckDbOwner found: the database's owner wallet (lowercase) and whether this call claimed it. */
export interface DbOwnerResult {
    owner: string;
    claimed: boolean;
}

const WALLET_ADDRESS_RE = /^0x[0-9a-f]{40}$/;

function ownerRefusal(code: string, message: string): Error & { code: string } {
    const e = new Error(message) as Error & { code: string };
    e.code = code;
    return e;
}

/**
 * Phase 24 plan 24-06 (D-08, OD-59, AUD-DB-015): the boot step that ties the database to one wallet,
 * run by startMultiChainBot before preflight and before any position is resumed. The database
 * records its owner in db_meta (schema version 8). An unclaimed database (the first start after the
 * migration) is claimed for this wallet; a database owned by this wallet passes; a database owned by
 * another wallet throws DB_REFUSED_OTHER_WALLET naming both addresses, and nothing is written.
 *
 * The read and the claim run in one BEGIN IMMEDIATE transaction (busy_timeout 5000), and the claim
 * writes only where owner_wallet is still NULL, so two processes starting at once on an unclaimed
 * database can never both claim it: the second reads the first one's owner and is refused. A claim
 * is checkpointed into the main file (forceWalCheckpoint), as the kill switch is, so it survives a
 * power loss. Fail closed: a missing db_meta row, or a wallet that is not a 20-byte hex address,
 * refuses too (DB_REFUSED_NO_OWNER_RECORD, DB_REFUSED_BAD_WALLET).
 */
export function claimOrCheckDbOwner(walletAddress: string): DbOwnerResult {
    const wallet = typeof walletAddress === 'string' ? walletAddress.toLowerCase() : '';
    if (!WALLET_ADDRESS_RE.test(wallet)) {
        throw ownerRefusal(
            'DB_REFUSED_BAD_WALLET',
            `DB_REFUSED_BAD_WALLET: ${JSON.stringify(walletAddress)} is not a wallet address; the database owner cannot be checked`,
        );
    }
    const result = db
        .transaction((): DbOwnerResult => {
            const row = db.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null } | undefined;
            if (row === undefined) {
                throw ownerRefusal(
                    'DB_REFUSED_NO_OWNER_RECORD',
                    `DB_REFUSED_NO_OWNER_RECORD: database at ${DB_PATH} has no db_meta owner row; refusing to start rather than run without knowing which wallet owns it`,
                );
            }
            if (row.owner_wallet === null) {
                db.prepare('UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL').run(wallet);
                return { owner: wallet, claimed: true };
            }
            return { owner: row.owner_wallet.toLowerCase(), claimed: false };
        })
        .immediate();
    if (result.owner !== wallet) {
        throw ownerRefusal(
            'DB_REFUSED_OTHER_WALLET',
            `DB_REFUSED_OTHER_WALLET: database at ${DB_PATH} belongs to wallet ${result.owner}; this bot's wallet is ${wallet}. ` +
                "Refusing to start, so this wallet can never resume, mark or sell the other wallet's positions. " +
                'Give each wallet its own database (DB_PATH).',
        );
    }
    if (result.claimed) forceWalCheckpoint();
    return result;
}

// ---------------------------------------------------------------------------
// Exit attempts (Phase 24 plan 24-17 Task 10, AUD-EXIT-017; OD-42, D-36; schema version 15)
//
// One row per exit sell attempt, written synchronously when its first transaction is signed and before
// any send (src/exitEngine.ts ExitAttemptRecorder), so every exit transaction has a durable identity
// before it can reach the chain. Each later signed hash (a replacement, a takeover of its nonce) is
// appended before its own send. An attempt is resolved once: live when its outcome is known, else by
// chain truth (reconcileExitAttempts at boot and its per-block re-check). Its landed record (the sell-side
// trades row, a partial sell's tier completion) is written in ONE transaction with its resolution, keyed
// by the transaction hash, so a second write of the same hash is a no-op.
// ---------------------------------------------------------------------------

export type ExitAttemptKind = 'full' | 'partial' | 'fallback' | 'antirug';
export type ExitAttemptState = 'signed' | 'landed' | 'reverted' | 'not-landed' | 'preempted-by-antirug' | 'reorged-out';

/** One element of exit_attempts.signed_hashes. */
export interface ExitAttemptHash {
    hash: string;
    nonce: number;
    /** A Flashbots bundle's last target block (it cannot land after it). */
    lastTargetBlock?: number;
    /** An upper bound of the signed swap deadline (unix seconds). */
    deadlineTs?: number;
    /** D-57: an anti-rug transaction that took this attempt's settling nonce over (extends no window). */
    takeover?: { by: string };
    /** D-57: a stuck transaction of another op this taker attempt races at the same nonce (not ours to record). */
    contested?: true;
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer, never this attempt's sale. */
    cancel?: true;
}

/** An exit_attempts row as stored. */
export interface ExitAttemptRow {
    id: number;
    trade_id: number | null;
    intent_id: number | null;
    kind: ExitAttemptKind;
    tier_target: string | null;
    amount_raw: string;
    nonce: number | null;
    signed_hashes: string;
    state: ExitAttemptState;
    created_block: number;
    created_at: number;
    resolved_at: number | null;
    outcome_json: string | null;
}

/** An unresolved attempt with its position's chain and token (from its trades row or its buy intent). */
export interface UnresolvedExitAttempt extends ExitAttemptRow {
    chain: string;
    token: string;
}

const insertExitAttemptStmt = db.prepare(`
    INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at)
    VALUES (@tradeId, @intentId, @kind, @tierTarget, @amountRaw, @nonce, @signedHashes, 'signed', @createdBlock, @createdAt)
`);
const getExitAttemptStmt = db.prepare(`SELECT * FROM exit_attempts WHERE id = ?`);
const setExitAttemptHashesStmt = db.prepare(`UPDATE exit_attempts SET signed_hashes = @signedHashes WHERE id = @id AND resolved_at IS NULL`);
const resolveExitAttemptStmt = db.prepare(`
    UPDATE exit_attempts SET state = @state, outcome_json = @outcome, resolved_at = @resolvedAt WHERE id = @id AND resolved_at IS NULL
`);
const markExitAttemptReorgedOutStmt = db.prepare(`
    UPDATE exit_attempts SET state = 'reorged-out', outcome_json = @outcome, resolved_at = @resolvedAt WHERE id = @id AND state = 'landed'
`);
const selectUnresolvedExitAttemptsStmt = db.prepare(`
    SELECT a.*, COALESCE(t.chain, i.chain) AS chain, COALESCE(t.token, i.token) AS token
    FROM exit_attempts a
    LEFT JOIN trades t ON t.id = a.trade_id
    LEFT JOIN buy_intents i ON i.id = a.intent_id
    WHERE a.resolved_at IS NULL ORDER BY a.id
`);
const countUnresolvedExitAttemptsForTradeStmt = db.prepare(`SELECT COUNT(*) AS n FROM exit_attempts WHERE trade_id = ? AND resolved_at IS NULL`);
const countUnresolvedExitAttemptsForIntentStmt = db.prepare(`SELECT COUNT(*) AS n FROM exit_attempts WHERE intent_id = ? AND resolved_at IS NULL`);
const selectAttemptsAtNonceStmt = db.prepare(`
    SELECT a.* FROM exit_attempts a
    LEFT JOIN trades t ON t.id = a.trade_id
    LEFT JOIN buy_intents i ON i.id = a.intent_id
    WHERE a.id <> @id AND COALESCE(t.chain, i.chain) = @chain AND a.created_block >= @fromBlock ORDER BY a.id
`);
const sellRowByHashStmt = db.prepare(`SELECT id FROM trades WHERE tx_hash = ? COLLATE NOCASE AND action IN ('sell', 'partial_sell') ORDER BY id LIMIT 1`);
// Plan 24-10 Task 4's rebind and closed-before-row writer move an intent-identity position's attempts to its
// trades row in the same transaction that links the intent (the CHECK allows exactly one of the two).
const relinkExitAttemptsStmt = db.prepare(`UPDATE exit_attempts SET trade_id = @tradeId, intent_id = NULL WHERE intent_id = @intentId`);

/** Parse an attempt's signed_hashes (throws on a value that is not a JSON array). */
export function parseExitAttemptHashes(row: Pick<ExitAttemptRow, 'id' | 'signed_hashes'>): ExitAttemptHash[] {
    const v: unknown = JSON.parse(row.signed_hashes);
    if (!Array.isArray(v)) throw new Error(`exit_attempts row ${row.id}: signed_hashes is not a JSON array`);
    return v as ExitAttemptHash[];
}

/** The named parameters of insertExitAttempt. */
export interface InsertExitAttemptParams {
    tradeId: number | null;
    intentId: number | null;
    kind: ExitAttemptKind;
    tierTarget: string | null;
    amountRaw: string;
    nonce: number | null;
    hashes: readonly ExitAttemptHash[];
    createdBlock: number;
}

/** Insert one attempt (state 'signed', with its first hashes); returns its id. */
function insertExitAttempt(p: InsertExitAttemptParams, nowSec: number = Math.floor(Date.now() / 1000)): number {
    return Number(
        insertExitAttemptStmt.run({
            tradeId: p.tradeId,
            intentId: p.intentId,
            kind: p.kind,
            tierTarget: p.tierTarget,
            amountRaw: p.amountRaw,
            nonce: p.nonce,
            signedHashes: JSON.stringify(p.hashes),
            createdBlock: p.createdBlock,
            createdAt: nowSec,
        }).lastInsertRowid,
    );
}

/** Append one signed hash to an unresolved attempt (synchronous, before the hash is sent). */
function appendExitAttemptHash(id: number, h: ExitAttemptHash): void {
    db.transaction(() => {
        const row = getExitAttemptStmt.get(id) as ExitAttemptRow | undefined;
        if (!row) throw new Error(`appendExitAttemptHash: exit attempt ${id} does not exist`);
        if (row.resolved_at !== null) throw new Error(`appendExitAttemptHash: exit attempt ${id} is already resolved (${row.state})`);
        const hashes = parseExitAttemptHashes(row);
        if (hashes.some((x) => x.hash.toLowerCase() === h.hash.toLowerCase())) return;
        hashes.push(h);
        setExitAttemptHashesStmt.run({ id, signedHashes: JSON.stringify(hashes) });
    })();
}

/** Resolve an unresolved attempt; returns false (writing nothing) when it was already resolved. */
function resolveExitAttempt(
    id: number,
    state: Exclude<ExitAttemptState, 'signed'>,
    outcome: Record<string, unknown>,
    nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
    return resolveExitAttemptStmt.run({ id, state, outcome: JSON.stringify(outcome), resolvedAt: nowSec }).changes === 1;
}

/** A landed attempt whose sell was reorged out and can no longer land (its sell row removed). */
function markExitAttemptReorgedOut(id: number, outcome: Record<string, unknown>, nowSec: number = Math.floor(Date.now() / 1000)): boolean {
    return markExitAttemptReorgedOutStmt.run({ id, outcome: JSON.stringify(outcome), resolvedAt: nowSec }).changes === 1;
}

function getExitAttempt(id: number): ExitAttemptRow | undefined {
    return getExitAttemptStmt.get(id) as ExitAttemptRow | undefined;
}

function selectUnresolvedExitAttempts(): UnresolvedExitAttempt[] {
    return selectUnresolvedExitAttemptsStmt.all() as UnresolvedExitAttempt[];
}

/** True while the position (its trades row or its buy intent) has an unresolved exit attempt. */
function hasUnresolvedExitAttempt(ref: { kind: 'trade'; tradeId: number } | { kind: 'intent'; intentId: number }): boolean {
    const r = (
        ref.kind === 'trade' ? countUnresolvedExitAttemptsForTradeStmt.get(ref.tradeId) : countUnresolvedExitAttemptsForIntentStmt.get(ref.intentId)
    ) as { n: number };
    return Number(r.n) > 0;
}

// Plan 24-27 Task 3 (AUD-EXIT-043, 24-REVIEW.md IN-10): a sold trade's exit_state row is kept until its landed
// sell is final at the confirmation depth (AUD-EXIT-020), by an in-memory re-check a restart loses; the resume
// selects pending buys only, so the row would stay for good. At boot, before the exit attempts are decided, the
// exit_state row of every buy that is no longer pending and has a landed exit attempt and no unresolved one is
// deleted (a resume zero-balance close's 'closed_zero_balance' row is kept). A plain boot-time cleanup, no
// schema change.
const selectClosedTradeExitStatesStmt = db.prepare(`
    SELECT e.trade_id AS tradeId, t.status AS status
    FROM exit_state e
    JOIN trades t ON t.id = e.trade_id
    WHERE t.action = 'buy' AND t.status <> 'pending'
      AND (e.exit_status IS NULL OR e.exit_status <> 'closed_zero_balance')
      AND EXISTS (SELECT 1 FROM exit_attempts a WHERE a.trade_id = t.id AND a.state = 'landed')
      AND NOT EXISTS (SELECT 1 FROM exit_attempts u WHERE u.trade_id = t.id AND u.resolved_at IS NULL)
    ORDER BY e.trade_id
`);

/** Delete the exit_state rows of closed trades (see the statement above); returns the rows deleted. */
function deleteClosedTradeExitStates(): Array<{ tradeId: number; status: string }> {
    return db.transaction(() => {
        const rows = selectClosedTradeExitStatesStmt.all() as Array<{ tradeId: number; status: string }>;
        for (const r of rows) deleteExitState.run(r.tradeId);
        return rows;
    })();
}

/** The other attempts of the chain created at or after `fromBlock` (a nonce-identity check of our own transactions). */
function selectOtherExitAttemptsOnChain(id: number, chain: string, fromBlock: number): ExitAttemptRow[] {
    return selectAttemptsAtNonceStmt.all({ id, chain, fromBlock }) as ExitAttemptRow[];
}

/** The id of the sell-side trades row that records this transaction hash, if one does. */
function sellRowIdByHash(hash: string): number | null {
    const r = sellRowByHashStmt.get(hash) as { id: number } | undefined;
    return r ? Number(r.id) : null;
}

/**
 * A landed exit sell's records in ONE transaction, keyed by its transaction hash: its sell-side trades row
 * (inserted only when no sell-side row records that hash yet), then `alsoInTransaction` (a partial sell's
 * tier completion, a closed position's buy row), then the attempt's resolution 'landed' (when an attempt is
 * named and still unresolved). A second call for the same hash inserts nothing. Returns the sell row's id
 * and whether this call inserted it.
 */
function recordLandedExitSell(
    attemptId: number | null,
    row: InsertTradeParams,
    alsoInTransaction?: (rowId: number, inserted: boolean) => void,
    nowSec: number = Math.floor(Date.now() / 1000),
): { rowId: number; inserted: boolean } {
    if (!row.txHash) throw new Error('recordLandedExitSell: a landed sell has a transaction hash');
    const hash = row.txHash;
    return db.transaction((): { rowId: number; inserted: boolean } => {
        const existing = sellRowIdByHash(hash);
        const rowId = existing ?? Number(insertTrade.run(row).lastInsertRowid);
        alsoInTransaction?.(rowId, existing === null);
        if (attemptId !== null)
            resolveExitAttemptStmt.run({
                id: attemptId,
                state: 'landed',
                outcome: JSON.stringify({ hash, sellRowId: rowId, action: row.action }),
                resolvedAt: nowSec,
            });
        return { rowId, inserted: existing === null };
    })();
}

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

const upsertBreakerTripStmt = db.prepare(`
    INSERT INTO antirug_breaker (chain, tripped_at, reset_at, events_json) VALUES (@chain, @trippedAt, NULL, @eventsJson)
    ON CONFLICT(chain) DO UPDATE SET tripped_at = excluded.tripped_at, reset_at = NULL, events_json = excluded.events_json
`);
const updateBreakerEventsStmt = db.prepare(
    `UPDATE antirug_breaker SET events_json = @eventsJson WHERE chain = @chain AND tripped_at IS NOT NULL AND reset_at IS NULL`,
);
const resetBreakerStmt = db.prepare(`UPDATE antirug_breaker SET reset_at = @resetAt WHERE chain = @chain AND tripped_at IS NOT NULL AND reset_at IS NULL`);
const selectTrippedBreakersStmt = db.prepare(
    `SELECT chain, tripped_at, reset_at, events_json FROM antirug_breaker WHERE tripped_at IS NOT NULL AND reset_at IS NULL ORDER BY chain`,
);
const getBreakerStmt = db.prepare(`SELECT chain, tripped_at, reset_at, events_json FROM antirug_breaker WHERE chain = ?`);

/** Record a trip of `chain`'s breaker at `trippedAt` (ms) with its trigger events (a JSON array). */
function recordBreakerTrip(chain: string, trippedAt: number, eventsJson: string): void {
    upsertBreakerTripStmt.run({ chain, trippedAt, eventsJson });
}

/** Replace the trigger events of `chain`'s standing trip; no-op when it is not tripped. */
function updateBreakerTripEvents(chain: string, eventsJson: string): void {
    updateBreakerEventsStmt.run({ chain, eventsJson });
}

/** Record the operator's reset of `chain`'s standing trip at `resetAt` (ms). Returns whether a standing trip was reset. */
function recordBreakerReset(chain: string, resetAt: number): boolean {
    return resetBreakerStmt.run({ chain, resetAt }).changes > 0;
}

/** Every chain whose breaker trip stands (tripped_at set, reset_at NULL). */
function selectTrippedBreakers(): AntiRugBreakerRow[] {
    return selectTrippedBreakersStmt.all() as AntiRugBreakerRow[];
}

/** `chain`'s breaker row, if it ever tripped. */
function getBreakerRow(chain: string): AntiRugBreakerRow | undefined {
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

const insertDryRunEventStmt = db.prepare(`
    INSERT OR IGNORE INTO antirug_dryrun_events
        (chain, token, pool, block, detected_at, signals_json, verdict, trade_id, price_at_detection, rug_event_id, dex_name, fee_tier, probe_amount_raw, token_decimals)
    VALUES (@chain, @token, @pool, @block, @detectedAt, @signalsJson, @verdict, @tradeId, @priceAtDetection, @rugEventId, @dexName, @feeTier, @probeAmountRaw, @tokenDecimals)
`);
const selectPendingDryRunEventsStmt = db.prepare(
    `SELECT * FROM antirug_dryrun_events WHERE outcome_json IS NULL AND detected_at <= ? ORDER BY detected_at, id`,
);
const writeDryRunOutcomeStmt = db.prepare(
    `UPDATE antirug_dryrun_events SET outcome_json = @outcomeJson, outcome_at = @outcomeAt WHERE id = @id AND outcome_json IS NULL`,
);
const selectDryRunEventsStmt = db.prepare(`SELECT * FROM antirug_dryrun_events WHERE chain = ? ORDER BY detected_at DESC, id DESC LIMIT ?`);
const selectBuyStatusStmt = db.prepare(`SELECT status FROM trades WHERE id = ? AND action = 'buy'`);
const selectLastSellTimeStmt = db.prepare(`SELECT MAX(timestamp) AS t FROM trades WHERE buy_trade_id = ? AND action = 'sell'`);

/** Record one dry-run detection. Returns false when the same (chain, rug event id) is already recorded. */
function insertDryRunEvent(row: DryRunEventInsert): { inserted: boolean; id: number | null } {
    const r = insertDryRunEventStmt.run(row);
    return r.changes > 0 ? { inserted: true, id: Number(r.lastInsertRowid) } : { inserted: false, id: null };
}

/** Every detection with no outcome yet that was made at or before `detectedAtOrBefore` (ms), oldest first. */
function selectPendingDryRunEvents(detectedAtOrBefore: number): DryRunEventRow[] {
    return selectPendingDryRunEventsStmt.all(detectedAtOrBefore) as DryRunEventRow[];
}

/** Write a detection's outcome once. Returns false when it already had one. */
function writeDryRunOutcome(id: number, outcomeJson: string, outcomeAt: number): boolean {
    return writeDryRunOutcomeStmt.run({ id, outcomeJson, outcomeAt }).changes > 0;
}

/** A chain's detections, newest first, at most `limit`. */
function selectDryRunEvents(chain: string, limit: number): DryRunEventRow[] {
    return selectDryRunEventsStmt.all(chain, limit) as DryRunEventRow[];
}

/** A buy row's status and its last sell's time (unix seconds), for the dry-run outcome; undefined when no buy row. */
function getDryRunPositionFacts(tradeId: number): { status: string; lastSellSec: number | null } | undefined {
    const buy = selectBuyStatusStmt.get(tradeId) as { status: string } | undefined;
    if (!buy) return undefined;
    const sell = selectLastSellTimeStmt.get(tradeId) as { t: number | null } | undefined;
    return { status: buy.status, lastSellSec: sell?.t ?? null };
}

/**
 * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): run `fn`'s writes in one SQLite transaction (all of them
 * or none; a throw rolls every write back). src/exitEngine.ts runs a genuine close's writes through it.
 */
function runInTransaction<T>(fn: () => T): T {
    return db.transaction(fn)();
}

export {
    db,
    runInTransaction,
    insertTrade,
    updateTradeStatus,
    updateTradeStatusById,
    updateTradeBlockById,
    getTradeById,
    deleteTradeById,
    isTokenSniped,
    // Phase 24 plan 24-13 (D-70): an open buy row of a token refuses a deliberate buy of it
    selectOpenBuyOfToken,
    getOpenPositionCount,
    // Phase 24 plan 24-09 Task 9 (AUD-DB-013): a landed buy's receipt gas
    setBuyGasWei,
    upsertExitState,
    rebaselineExitState,
    getExitState,
    // Phase 21.2 / Plan 21.2-03 / D-PERSIST-FAILED-HELD
    markExitFailedHeld,
    resetExitFailures,
    deleteExitState,
    getTradeIdForPendingToken,
    // Phase 24 plan 24-10 Task 2 (D-12): the write-ahead buy intents (schema version 12)
    insertBuyIntent,
    appendIntentHash,
    resolveBuyIntent,
    selectUnresolvedIntents,
    getBuyIntent,
    // Plan 24-10 Task 3 (D-12, AUD-DB-004): the landed buy's row and its intent link, one transaction each
    insertTradeAndLinkIntent,
    insertTradeAndHoldIntent,
    resolveHeldIntentLanded,
    // Plan 24-10 Task 5 (AUD-BUY-020, D-12, D-66): a landed buy's row with its gas and LP baseline, one transaction
    insertTradeInTransaction,
    // Plan 24-10 Task 5 (AUD-ANTIRUG-027, D-66): the pool a trade's buy intent recorded
    getIntentPoolForTrade,
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): positions closed before their trades row was written
    selectClosedBeforeRowIntents,
    writeClosedBeforeRowRecords,
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): exit attempts (schema version 15)
    insertExitAttempt,
    appendExitAttemptHash,
    resolveExitAttempt,
    markExitAttemptReorgedOut,
    getExitAttempt,
    selectUnresolvedExitAttempts,
    hasUnresolvedExitAttempt,
    selectOtherExitAttemptsOnChain,
    // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): the boot cleanup of closed trades' exit_state rows
    deleteClosedTradeExitStates,
    sellRowIdByHash,
    recordLandedExitSell,
    // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): anti-rug circuit breaker state (schema version 16)
    recordBreakerTrip,
    updateBreakerTripEvents,
    recordBreakerReset,
    selectTrippedBreakers,
    getBreakerRow,
    // Plan 24-19 Task 10 (AUD-DASH-003, D-45): anti-rug dry-run evidence (schema version 17)
    insertDryRunEvent,
    selectPendingDryRunEvents,
    writeDryRunOutcome,
    selectDryRunEvents,
    getDryRunPositionFacts,
    // WR-06: cached query for preflight checkStaleData
    getStaleTradesQuery,
    // Phase 21.2 / Plan 21.2-11 / STOP-THE-LINE-04-D / S-1 — restart-resume read side
    getResumeExitMonitorTrades,
    getResumeAntiRugTrades,
    // Phase 19 / ANTIRUG-04 / ANTIRUG-16
    upsertLpBaseline,
    getLpBaseline,
    deleteLpBaseline,
    upsertChainState,
    getChainState,
    // Phase 20 / Plan 20-01 / OPS-LIVE-09 / D-PAUSE-STORAGE + D-ANTIRUG-LIVE-GATE-CODE
    getPauseState,
    listChainStops,
    insertChainStop,
    deleteChainStop,
    setPauseState,
    clearPauseState,
    setAntirugDryRunStarted,
    getAntirugDryRunStarted,
};
