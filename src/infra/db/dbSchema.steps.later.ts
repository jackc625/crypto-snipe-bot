import Database from 'better-sqlite3';
import { ethers } from 'ethers';
import { logger } from '../logger.ts';
import { stampUserVersion } from './dbSchema.steps.ts';

export function migrateToVersion10(db: Database.Database): void {
    // Phase 24 / Plan 24-09 Task 8 / D-21 / OD-58 / AUD-DB-002: every stored NATIVE amount is a wei
    // integer string. Until this version a buy row's amount_in held the configured native amount
    // as text (ctx.chain.snipeAmount, "1" or "0.01"; the deliberate buy wrote formatEther of its
    // wei), while a sell-side row's amount_out and gas_cost were already wei (the receipt
    // decoder), so the daily-loss breaker and the exposure cap compared decimal ETH with wei.
    //
    // The rule is keyed on schema version, action and column, never on how the text looks: every
    // 'buy' row existing now has its amount_in converted with parseEther (18 decimals; BNB also 18),
    // integer or decimal text alike ("1" is one ETH, 1000000000000000000 wei, never one wei), and a
    // 'fail' row with an amount_in the same way. Sell-side rows ('sell', 'partial_sell', and the
    // zero-balance close) are untouched: their amount_in is a TOKEN quantity in token base units
    // and their amount_out and gas_cost are already wei. A buy amount parseEther cannot read (or a
    // negative one) aborts the whole migration in its transaction, naming the row id, so nothing
    // is half-converted (fail closed; R9 shows it on a copy first). One-way (D-21): the Phase 22
    // newer-schema guard then refuses a version 9 build on this database.
    db.transaction(() => {
        const rows = db
            .prepare(`SELECT id, action, amount_in FROM trades WHERE action IN ('buy', 'fail') AND amount_in IS NOT NULL ORDER BY id`)
            .all() as Array<{ id: number; action: string; amount_in: string }>;
        const update = db.prepare('UPDATE trades SET amount_in = ? WHERE id = ?');
        for (const r of rows) {
            let wei: bigint;
            try {
                wei = ethers.parseEther(r.amount_in);
            } catch {
                throw new Error(
                    `schema version 10 refused: trades row ${r.id} (${r.action}) has amount_in ${JSON.stringify(r.amount_in)}, which is not a native amount parseEther can read; nothing was converted`,
                );
            }
            if (wei < 0n)
                throw new Error(
                    `schema version 10 refused: trades row ${r.id} (${r.action}) has a negative amount_in ${JSON.stringify(r.amount_in)}; nothing was converted`,
                );
            update.run(wei.toString(), r.id);
        }
    })();
    logger.info('Converted buy amounts to wei (schema version 10)');
    stampUserVersion(db, 10);
}

export function migrateToVersion11(db: Database.Database): void {
    // Phase 24 / Plan 24-09 Task 9 / D-21 / OD-58 / AUD-DB-013: cost-basis risk formulas need, on rows
    // that survive a position's close, what the buy paid for gas, the position's token total and
    // which buy each sell-side row belongs to. Until this version buy gas was never stored, the
    // only token total was exit_state.original_token_amount (deleted at the genuine close,
    // src/exitEngine.ts teardownGenuineClose), and the risk readers matched a sell to every
    // earlier buy of the same token and chain.
    //
    // In one transaction, three nullable columns on trades, NULL for every existing row unless the
    // backfill below sets them:
    //   - buy_gas_wei TEXT: a buy's gasUsed x effectiveGasPrice in wei (written by the landed-buy
    //     writers from now on; NULL for an old row, which the risk readers count as 0).
    //   - position_token_units TEXT: on a buy row, the position's total in token base units, the
    //     value the exit monitor seeds as exit_state.original_token_amount (written with that seed).
    //   - buy_trade_id INTEGER REFERENCES trades(id): on a sell-side row, its buy row's id.
    // Backfill, only into NULL columns (a re-run changes nothing), keyed on the stored rows:
    //   1. Each sell-side row ('sell', 'partial_sell', the zero-balance close) gets buy_trade_id =
    //      the latest LANDED 'buy' row of the same token and chain with a lower id than the sell
    //      whose timestamp is at or before the sell's (ties on timestamp: the highest id). Landed
    //      means status is not 'failed': after version 9 a 'failed' buy is exactly one that never
    //      landed (D-23). The id rule keeps a re-buy made in the same second as the previous
    //      position's closing sell from capturing it (a sell row is always inserted after its own
    //      buy row). A sell with no such buy keeps NULL.
    //   2. Each landed buy row gets position_token_units = its exit_state.original_token_amount when
    //      that row exists (an integer text), else the sum of amount_in over its linked sell-side
    //      rows that have one (a closed position was sold out through them), else NULL. A 'failed'
    //      buy keeps NULL.
    // No other column changes. The column guards make a re-run skip the ALTERs. One-way (D-21): the
    // Phase 22 newer-schema guard then refuses a version 10 build on this database.
    db.transaction(() => {
        const columns = (db.prepare("PRAGMA table_info('trades')").all() as Array<{ name: string }>).map((c) => c.name);
        if (!columns.includes('buy_gas_wei')) db.exec('ALTER TABLE trades ADD COLUMN buy_gas_wei TEXT');
        if (!columns.includes('position_token_units')) db.exec('ALTER TABLE trades ADD COLUMN position_token_units TEXT');
        if (!columns.includes('buy_trade_id')) db.exec('ALTER TABLE trades ADD COLUMN buy_trade_id INTEGER REFERENCES trades(id)');
        db.exec(`
                UPDATE trades SET buy_trade_id = (
                    SELECT b.id FROM trades b
                    WHERE b.action = 'buy' AND b.status <> 'failed'
                      AND b.token = trades.token AND b.chain = trades.chain
                      AND b.id < trades.id AND b.timestamp <= trades.timestamp
                    ORDER BY b.timestamp DESC, b.id DESC
                    LIMIT 1
                )
                WHERE action IN ('sell', 'partial_sell') AND buy_trade_id IS NULL
            `);
        const buys = db
            .prepare(
                `SELECT t.id, e.original_token_amount AS original FROM trades t LEFT JOIN exit_state e ON e.trade_id = t.id
                     WHERE t.action = 'buy' AND t.status <> 'failed' AND t.position_token_units IS NULL ORDER BY t.id`,
            )
            .all() as Array<{ id: number; original: string | null }>;
        const linkedUnits = db.prepare(`SELECT amount_in FROM trades WHERE buy_trade_id = ? AND action IN ('sell', 'partial_sell') AND amount_in IS NOT NULL`);
        const setUnits = db.prepare('UPDATE trades SET position_token_units = ? WHERE id = ?');
        for (const b of buys) {
            let units: bigint | null = null;
            if (b.original !== null && /^(0|[1-9][0-9]*)$/.test(b.original)) {
                units = BigInt(b.original);
            } else {
                const sold = linkedUnits.all(b.id) as Array<{ amount_in: string }>;
                if (sold.length > 0 && sold.every((s) => /^(0|[1-9][0-9]*)$/.test(s.amount_in))) units = sold.reduce((sum, s) => sum + BigInt(s.amount_in), 0n);
            }
            if (units !== null && units > 0n) setUnits.run(units.toString(), b.id);
        }
    })();
    logger.info('Added trades.buy_gas_wei, position_token_units and buy_trade_id, linked sell-side rows to their buys (schema version 11)');
    stampUserVersion(db, 11);
}

export function migrateToVersion12(db: Database.Database): void {
    // Phase 24 / Plan 24-10 Task 2 / D-12 / OD-18 / OD-27 (the write-ahead buy intent, AUD-DB-004,
    // AUD-BUY-002; RESEARCH Pattern 4): one row per buy attempt, written inside the wallet's nonce
    // lock BEFORE the buy strategy runs, so a crash, kill or stop between the first broadcast and
    // the trades row can never leave a landed buy the bot does not know about; boot reconciles
    // every unresolved row against the chain (receipts, the wallet nonce, balanceOf).
    //
    // Columns:
    //   - chain, token (COLLATE NOCASE: a checksummed and a lowercase address are one token), wallet
    //     (the signing wallet, COLLATE NOCASE), pool_type / dex_name / fee_tier / pair_or_pool (what
    //     a recovered position needs to be armed), amount_in_wei (the buy's native amount in wei,
    //     D-21), source (which buy path wrote it, for example 'snipe-v2', 'snipe-v3', 'deliberate').
    //   - nonce: the nonce of the last recorded signed hash (NULL until one is recorded).
    //   - signed_hashes: JSON text, an array of { hash, nonce, lastTargetBlock?, deadlineTs?,
    //     takeover? } appended BEFORE each send. lastTargetBlock is a Flashbots bundle's last target
    //     block; deadlineTs a public transaction's swap deadline (unix seconds); takeover: { by }
    //     marks the hash of an anti-rug transaction that took the intent's stuck nonce over (written
    //     from plan 24-12, D-57/D-58), which extends no validity window.
    //   - valid_until_block / valid_until_ts: the latest window over the non-takeover hashes, the
    //     point after which no recorded transaction can still land.
    //   - state: claimed (row written, nothing signed) | signed (a hash recorded) |
    //     held-receipt-pending (the nonce is consumed and the token is held, the receipt is not yet
    //     visible; tracked and armed) | landed | not-landed | reverted | landed-not-ours. The last
    //     four are terminal (resolved); the first three are unresolved, and only those count in the
    //     risk gate and hold the chain:token claim.
    //   - resolution_reason: why a terminal state was reached (for example 'refused-before-sign:
    //     <cause>', 'window-passed', 'reorged-out', 'closed-before-row: <sell hash>', from 24-12
    //     'preempted-by-antirug: <takeover hash>').
    //   - trade_id: the trades row the intent became (REFERENCES trades(id)), set in the same
    //     transaction that inserts that row.
    //   - created_block: the chain head when the intent was claimed, the lower bound of the boot
    //     reconciliation's nonce-identity scan.
    //
    // Additive only: no existing table, row or column changes, and the new table starts empty (R9
    // proves it on a real copy). DDL in one transaction (the v6/v7/v8 idiom); CREATE ... IF NOT
    // EXISTS makes a re-run a no-op. One-way (D-12): the Phase 22 newer-schema guard then refuses a
    // version 11 build on this database.
    db.transaction(() => {
        db.exec(`
                CREATE TABLE IF NOT EXISTS buy_intents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chain TEXT NOT NULL,
                    token TEXT NOT NULL COLLATE NOCASE,
                    wallet TEXT NOT NULL COLLATE NOCASE,
                    source TEXT,
                    pool_type TEXT CHECK(pool_type IS NULL OR pool_type IN ('v2', 'v3')),
                    dex_name TEXT,
                    fee_tier INTEGER,
                    pair_or_pool TEXT COLLATE NOCASE,
                    amount_in_wei TEXT NOT NULL,
                    nonce INTEGER,
                    signed_hashes TEXT NOT NULL DEFAULT '[]',
                    state TEXT NOT NULL CHECK(state IN ('claimed', 'signed', 'held-receipt-pending', 'landed', 'not-landed', 'reverted', 'landed-not-ours')),
                    resolution_reason TEXT,
                    trade_id INTEGER REFERENCES trades(id),
                    created_block INTEGER NOT NULL,
                    valid_until_block INTEGER,
                    valid_until_ts INTEGER,
                    created_ts INTEGER NOT NULL,
                    resolved_ts INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_buy_intents_state ON buy_intents(state);
                CREATE INDEX IF NOT EXISTS idx_buy_intents_chain_token ON buy_intents(chain, token);
            `);
    })();
    logger.info('Created buy_intents table (schema version 12)');
    stampUserVersion(db, 12);
}

export function migrateToVersion13(db: Database.Database): void {
    // Phase 24 / Plan 24-17 Task 1 / D-29 / D-30 / OD-35 / OD-36 (the exit_state rebuild; a shared
    // neutral step the fixes of AUD-EXIT-002, AUD-EXIT-003 and AUD-EXIT-015 read). Until this
    // version exit_state.entry_price and high_water_mark were REAL NOT NULL, so a monitor whose
    // first quote failed could not save a row (D-29 arms it unbaselined: both NULL until the
    // first good quote), and the price probe was not stored (D-30: the probe amount and the
    // token's decimals are persisted with the entry, so resume and re-arm use them).
    //
    // SQLite cannot drop NOT NULL in place, so the table is rebuilt in one transaction: the new
    // table has every column of today's table in the same order and with the same definition,
    // except entry_price REAL and high_water_mark REAL (nullable), then three new nullable columns:
    //   - probe_amount_raw TEXT: the probe's raw token amount (an integer string, D-30).
    //   - token_decimals INTEGER: the token's decimals, read once per position (D-30).
    //   - sell_tax_bps INTEGER: the sell tax the buy's honeypot round trip measured (plan 24-16's
    //     net-of-tax V2 floor carries it on the position in memory; review L379@0b6e6a0).
    // Every existing row is copied with every value unchanged and the three new columns NULL (a
    // row from before this version keeps 24-16's maximum-allowed-tax fallback and, from 24-17
    // Task 3, is re-baselined at resume). The index is re-created. The column guard makes a re-run
    // a no-op. One-way (D-29, D-30): the Phase 22 newer-schema guard then refuses a version 12
    // build on this database.
    db.transaction(() => {
        const columns = db.prepare("PRAGMA table_info('exit_state')").all() as Array<{ name: string }>;
        if (!columns.some((c) => c.name === 'probe_amount_raw')) {
            // Plan 24-23 Task 2 (AUD-DB-035, 24-REVIEW.md IN-27): exit_state_new declares its foreign key
            // to trades and better-sqlite3 enforces foreign keys, so an exit_state row with no trades row
            // would abort the copy with SQLite's bare "FOREIGN KEY constraint failed". Refuse first, by name.
            const orphans = (
                db
                    .prepare('SELECT e.trade_id AS id FROM exit_state e LEFT JOIN trades t ON t.id = e.trade_id WHERE t.id IS NULL ORDER BY e.trade_id')
                    .all() as Array<{ id: number }>
            ).map((r) => r.id);
            if (orphans.length > 0) {
                const shown = orphans.slice(0, 20).join(', ') + (orphans.length > 20 ? `, and ${orphans.length - 20} more` : '');
                throw new Error(
                    `schema version 13 refused: ${orphans.length} exit_state row(s) have no trades row (trade_id ${shown}); nothing was rebuilt and the whole migration was rolled back. Find out why each row has no trades row before changing it, then run the upgrade again`,
                );
            }
            db.exec(`
                    CREATE TABLE exit_state_new (
                        trade_id INTEGER PRIMARY KEY,
                        entry_price REAL,
                        high_water_mark REAL,
                        trailing_activated INTEGER NOT NULL DEFAULT 0,
                        partial_tiers_completed TEXT NOT NULL DEFAULT '[]',
                        original_token_amount TEXT NOT NULL,
                        urgency_start_ts INTEGER NOT NULL,
                        volatility_samples TEXT NOT NULL DEFAULT '[]',
                        exit_failure_count INTEGER NOT NULL DEFAULT 0,
                        exit_status TEXT,
                        probe_amount_raw TEXT,
                        token_decimals INTEGER,
                        sell_tax_bps INTEGER,
                        FOREIGN KEY (trade_id) REFERENCES trades(id)
                    );
                    INSERT INTO exit_state_new (trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, exit_failure_count, exit_status)
                        SELECT trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, exit_failure_count, exit_status FROM exit_state;
                    DROP TABLE exit_state;
                    ALTER TABLE exit_state_new RENAME TO exit_state;
                    CREATE INDEX IF NOT EXISTS idx_exit_state_trade ON exit_state(trade_id);
                `);
        }
    })();
    logger.info('Rebuilt exit_state with a nullable entry price and high-water mark and the probe and sell-tax columns (schema version 13)');
    stampUserVersion(db, 13);
}

export function migrateToVersion14(db: Database.Database): void {
    // Phase 24 / Plan 24-17 Task 9 / D-36 / OD-42 (AUD-EXIT-025): completed partial-sell tiers were stored
    // as indices into PARTIAL_SELL_TARGETS (exit_state.partial_tiers_completed), and the targets in force
    // when a row was written were never stored, so a changed target list re-read old indices against new
    // tiers and could repeat a sale. From this version completed tiers are stored by target value:
    //   - partial_tiers_completed_targets TEXT: a JSON array of the completed targets as decimal strings
    //     (the multiple, e.g. "2", "1.5"); NULL for every existing row (no target was ever stored);
    //   - tiers_legacy INTEGER NOT NULL DEFAULT 0: 1 on every row whose legacy index list is not empty
    //     (any text other than '[]'). A migration has no access to the targets that wrote a list, so a
    //     legacy list is NEVER converted or reinterpreted: it stays byte for byte, and at resume a flagged
    //     row keeps its stop-loss, trailing and urgency exits and anti-rug while its partial-tier sells
    //     are suspended, with one alert (until the position closes).
    // Additive, one transaction; the column guard makes a re-run a no-op. One-way (D-36): the Phase 22
    // newer-schema guard then refuses a version 13 build on this database.
    db.transaction(() => {
        const columns = db.prepare("PRAGMA table_info('exit_state')").all() as Array<{ name: string }>;
        if (!columns.some((c) => c.name === 'partial_tiers_completed_targets')) {
            db.exec(`
                    ALTER TABLE exit_state ADD COLUMN partial_tiers_completed_targets TEXT;
                    ALTER TABLE exit_state ADD COLUMN tiers_legacy INTEGER NOT NULL DEFAULT 0;
                    UPDATE exit_state SET tiers_legacy = 1 WHERE TRIM(partial_tiers_completed) <> '[]';
                `);
        }
    })();
    logger.info('Added exit_state.partial_tiers_completed_targets and tiers_legacy; legacy completed-tier lists are kept and flagged (schema version 14)');
    stampUserVersion(db, 14);
}

export function migrateToVersion15(db: Database.Database): void {
    // Phase 24 / Plan 24-17 Task 10 / D-36 / OD-42 (AUD-EXIT-017): every exit sell transaction gets a durable
    // identity before it is broadcast (the buy side's D-12 write-ahead pattern applied to exits). One row per
    // exit sell attempt (a private sell, a public fallback sell, a partial take-profit sell, an anti-rug sell),
    // written synchronously when its first transaction is signed and before any send, so a crash between the
    // broadcast and the bot's own record still leaves the hash for boot reconciliation
    // (src/exitEngine.ts reconcileExitAttempts):
    //   - trade_id / intent_id: the position (its trades row, or, while its trades write keeps failing, its buy
    //     intent, 24-10 Task 4); exactly one is set (CHECK). The intent's rebind moves its rows to the trade.
    //   - kind: full (a routine private sell) | partial | fallback (the public fallback) | antirug.
    //   - tier_target: a partial sell's tier targets (a JSON array of tierTargetKey strings); NULL otherwise.
    //   - amount_raw: the token units the attempt sells (an integer string).
    //   - nonce, signed_hashes: the first nonce and every signed hash with its nonce and validity window
    //     (JSON array; an anti-rug takeover of the attempt's nonce is tagged takeover, the stuck hashes a
    //     taker watches are tagged contested).
    //   - state: signed (unresolved) | landed | reverted | not-landed | preempted-by-antirug | reorged-out.
    //   - created_block: the head before the attempt signed (the lower bound of any nonce scan).
    //   - outcome_json: what resolved it (the landed hash and its trades row, the takeover hash, the reason).
    // Additive only: no existing table, row or column changes, and the new table starts empty (R9 proves it on
    // a real copy). DDL in one transaction; IF NOT EXISTS makes a re-run a no-op. One-way (D-36): the Phase 22
    // newer-schema guard then refuses a version 14 build on this database.
    db.transaction(() => {
        db.exec(`
                CREATE TABLE IF NOT EXISTS exit_attempts (
                    id INTEGER PRIMARY KEY,
                    trade_id INTEGER REFERENCES trades(id),
                    intent_id INTEGER REFERENCES buy_intents(id),
                    kind TEXT NOT NULL CHECK(kind IN ('full', 'partial', 'fallback', 'antirug')),
                    tier_target TEXT,
                    amount_raw TEXT NOT NULL,
                    nonce INTEGER,
                    signed_hashes TEXT NOT NULL DEFAULT '[]',
                    state TEXT NOT NULL CHECK(state IN ('signed', 'landed', 'reverted', 'not-landed', 'preempted-by-antirug', 'reorged-out')),
                    created_block INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    resolved_at INTEGER,
                    outcome_json TEXT,
                    CHECK((trade_id IS NULL) <> (intent_id IS NULL))
                );
                CREATE INDEX IF NOT EXISTS idx_exit_attempts_unresolved ON exit_attempts(resolved_at);
                CREATE INDEX IF NOT EXISTS idx_exit_attempts_trade ON exit_attempts(trade_id);
            `);
    })();
    logger.info('Created exit_attempts table (schema version 15)');
    stampUserVersion(db, 15);
}

export function migrateToVersion16(db: Database.Database): void {
    // Phase 24 / Plan 24-19 Task 9 / D-43 / OD-50 (AUD-ANTIRUG-010): the anti-rug circuit breaker's state lived only
    // in module memory, so a restart silently cleared a trip and its trigger evidence. One row per chain whose
    // breaker has ever tripped (src/anti-rug/circuitBreaker.ts):
    //   - tripped_at: when the breaker last tripped (ms since the epoch);
    //   - reset_at: when the operator last reset it on the dashboard (ms); NULL while the trip stands;
    //   - events_json: the trigger events the trip rests on (the reset modal's evidence), a JSON array.
    // The chain is tripped while tripped_at is set and reset_at is NULL. Only the dashboard reset sets reset_at.
    // Additive only: no existing table, row or column changes, and the new table starts empty (no trip at
    // migration; R9 proves it on a real copy). IF NOT EXISTS makes a re-run a no-op. One-way: the Phase 22
    // newer-schema guard then refuses a version 15 build on this database.
    db.transaction(() => {
        db.exec(`
                CREATE TABLE IF NOT EXISTS antirug_breaker (
                    chain TEXT PRIMARY KEY,
                    tripped_at INTEGER,
                    reset_at INTEGER,
                    events_json TEXT NOT NULL DEFAULT '[]'
                );
            `);
    })();
    logger.info('Created antirug_breaker table (schema version 16)');
    stampUserVersion(db, 16);
}

export function migrateToVersion17(db: Database.Database): void {
    // Phase 24 / Plan 24-19 Task 10 / D-45 / OD-67 (AUD-DASH-003): the dry-run evidence the operator reviews before
    // switching a chain's anti-rug to live selling existed only in one browser tab. One row per dry-run detection
    // (src/anti-rug/dryRunOutcomes.ts):
    //   - chain, token, pool, block: where the rug was seen (block: the rug event's block, NULL when unknown);
    //   - detected_at: when the dry-run exit would have fired (ms since the epoch);
    //   - signals_json: each fired signal's name and measured value, a JSON array; verdict: the detector's verdict;
    //   - trade_id: the position's trades row (NULL for a position still under its buy intent);
    //   - price_at_detection: the exit monitor's probe price at detection (WETH wei per whole token), NULL when the
    //     probe failed;
    //   - outcome_json, outcome_at: what happened an hour later (held or sold, the price then, the change, how late
    //     it was measured), written once by the outcome job; NULL while pending;
    //   - rug_event_id: the detector's rug event id; one row per (chain, rug event), so a rug re-detected after a
    //     restart is not counted twice;
    //   - dex_name, fee_tier, probe_amount_raw, token_decimals: the probe the price was measured with, so the
    //     later price is measured the same way even after the position closed.
    // Additive only: no existing table, row or column changes, and the new table starts empty (R9 proves it on a
    // real copy). DDL in one transaction; IF NOT EXISTS makes a re-run a no-op. One-way: the Phase 22 newer-schema
    // guard then refuses a version 16 build on this database.
    db.transaction(() => {
        db.exec(`
                CREATE TABLE IF NOT EXISTS antirug_dryrun_events (
                    id INTEGER PRIMARY KEY,
                    chain TEXT NOT NULL,
                    token TEXT NOT NULL COLLATE NOCASE,
                    pool TEXT,
                    block INTEGER,
                    detected_at INTEGER NOT NULL,
                    signals_json TEXT NOT NULL,
                    verdict TEXT NOT NULL,
                    trade_id INTEGER REFERENCES trades(id),
                    price_at_detection TEXT,
                    outcome_json TEXT,
                    outcome_at INTEGER,
                    rug_event_id TEXT,
                    dex_name TEXT,
                    fee_tier INTEGER,
                    probe_amount_raw TEXT,
                    token_decimals INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_antirug_dryrun_chain_detected ON antirug_dryrun_events(chain, detected_at);
                CREATE INDEX IF NOT EXISTS idx_antirug_dryrun_pending ON antirug_dryrun_events(detected_at) WHERE outcome_json IS NULL;
                CREATE UNIQUE INDEX IF NOT EXISTS idx_antirug_dryrun_rug_event ON antirug_dryrun_events(chain, rug_event_id) WHERE rug_event_id IS NOT NULL;
            `);
    })();
    logger.info('Created antirug_dryrun_events table (schema version 17)');
    stampUserVersion(db, 17);
}

export function migrateToVersion18(db: Database.Database): void {
    // Phase 24 / Plan 24-28 Task 4 / D-259 (AUD-API-028, 24-REVIEW.md IN-39): the dashboard's per-chain Stop lived only
    // in module memory (src/chainStop.ts), so a crash or restart silently resumed buying on a chain the operator had
    // stopped. One row per stopped chain: chain (ChainConfig.name) and stopped_at (ms since the epoch, when Stop was
    // pressed). Stop writes the row, Start deletes it, and src/chainStop.ts seeds its set from the table on first
    // read. chain_state cannot carry it: its last_seen_block is the anti-rug checkpoint.
    // Additive only: no existing table, row or column changes, and the new table starts empty (no chain is stopped
    // by the migration; R9 proves it on a real copy). IF NOT EXISTS makes a re-run a no-op. One-way: the Phase 22
    // newer-schema guard then refuses a version 17 build on this database.
    db.transaction(() => {
        db.exec(`
                CREATE TABLE IF NOT EXISTS chain_stop (
                    chain TEXT PRIMARY KEY,
                    stopped_at INTEGER NOT NULL
                );
            `);
    })();
    logger.info('Created chain_stop table (schema version 18)');
    stampUserVersion(db, 18);
}
