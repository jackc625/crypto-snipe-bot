// test/realpath/migrations/migrations.golden.test.ts
//
// Phase 23 plan 23-03 (CHAR-05, AC-04, AC-05, AC-06): golden tests over the REAL migrations.
//
// Each test runs src/utils/dbSchema.ts migrateSchema itself (never a mirror of it) on an
// in-memory database and compares the result with the recording of the current schema version,
// fixtures/schema-v18.json (Phase 24 plan 24-28 Task 4, D-259: schema-v17.json plus the chain_stop table);
// schema-v17.json (Phase 24 plan 24-19 Task 10, D-45: schema-v16.json plus the antirug_dryrun_events table);
// schema-v16.json (Phase 24 plan 24-19 Task 9, D-43: schema-v15.json plus the antirug_breaker table);
// schema-v15.json (Phase 24 plan 24-17 Task 10, D-36: schema-v14.json plus the exit_attempts table);
// schema-v14.json (Phase 24 plan 24-17 Task 9, D-36: schema-v13.json plus
// exit_state.partial_tiers_completed_targets and tiers_legacy; schema-v13.json (Phase 24 plan 24-17 Task 1, D-29, D-30: schema-v12.json with exit_state rebuilt,
// entry_price and high_water_mark nullable plus probe_amount_raw, token_decimals and sell_tax_bps;
// schema-v12.json (Phase 24 plan 24-10 Task 2, D-12: schema-v11.json plus the buy_intents table) and
// schema-v11.json (Phase 24 plan 24-09 Task 9, D-21: schema-v10.json plus trades.buy_gas_wei,
// position_token_units and buy_trade_id), schema-v10.json (Task 8, the version 10 step converts data
// only, so it is schema-v9.json with user_version 10) and schema-v9.json (Task 6, D-23: schema-v8.json
// plus trades.close_kind) stay as their versions' records, as schema-v8.json and schema-v7.json do), which was
// generated from the real migration on an empty database and committed. migrateSchema and
// CURRENT_SCHEMA_VERSION are imported from dbSchema.ts, not db.ts, because db.ts opens a
// connection at import.
//
// What is compared, per table (describeSchema below):
//   - PRAGMA table_xinfo (table_info plus hidden and generated columns): name, type, notnull,
//     default, primary key position
//   - PRAGMA index_list, plus each index's index_xinfo (key and auxiliary columns, collation,
//     descending order, expression columns) and its stored SQL
//   - PRAGMA foreign_key_list
//   - the table's stored SQL
// and any view or trigger in the schema. Stored SQL is compared after removing whitespace,
// `--` and `/* */` comments outside string literals, and double quotes around a plain identifier
// (RESEARCH Pitfall 9). These are the only differences between the two upgrade paths, measured
// at 5b2168f: `ALTER TABLE ... ADD COLUMN` writes `fee_tier INTEGER\n , dex_name` where a fresh
// table writes `fee_tier INTEGER,\n dex_name`; the version 3 table rebuild leaves SQLite's
// RENAME writing `CREATE TABLE "trades"` in quotes; and the frozen version 4 fixture carries a
// `--` comment. Everything inside a string literal (CHECK lists, defaults) is compared as is.
//
// The better-sqlite3 handle is always named `db` (the spawn gate accepts `.exec()` only on named
// receivers).

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { R9_ASSERTIONS, R9_PRE_FACTS, exitStateProbeFacts, tableFacts, tiersLegacyFacts } from '../../../scripts/check-real-db-migration.ts';
import { applyV4Schema } from './fixtures/v4Schema.ts';
import { V11_EXIT_STATE, V11_EXPECTED_LINKS, V11_EXPECTED_TOTALS, V11_TRADES } from './fixtures/v11-backfill.ts';
import { must } from '../../helpers/must.ts';

const RECORDING = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'schema-v18.json');

type Row = Record<string, unknown>;

interface IndexDescription {
    name: string;
    unique: number;
    origin: string;
    partial: number;
    sql: string | null;
    columns: Row[];
}

interface TableDescription {
    sql: string | null;
    columns: Row[];
    indexes: IndexDescription[];
    foreign_keys: Row[];
}

interface SchemaDescription {
    user_version: number;
    tables: Record<string, TableDescription>;
    other_objects: Row[];
}

/**
 * Stored SQL with the text SQLite or a hand-written statement may carry without changing the
 * schema removed: whitespace, comments, and double quotes around a plain identifier. String
 * literals are copied unchanged, so a changed CHECK list or default still differs.
 */
function normalizeSql(sql: string | null): string | null {
    if (sql === null) return null;
    let out = '';
    let i = 0;
    while (i < sql.length) {
        const c = must(sql[i], 'sql[i]');
        if (c === "'") {
            let j = i + 1;
            while (j < sql.length) {
                if (sql[j] === "'") {
                    if (sql[j + 1] === "'") {
                        j += 2;
                        continue;
                    }
                    break;
                }
                j += 1;
            }
            if (j >= sql.length) throw new Error(`normalizeSql: unterminated string literal in ${JSON.stringify(sql)}`);
            out += sql.slice(i, j + 1);
            i = j + 1;
            continue;
        }
        if (c === '-' && sql[i + 1] === '-') {
            const nl = sql.indexOf('\n', i);
            i = nl === -1 ? sql.length : nl;
            continue;
        }
        if (c === '/' && sql[i + 1] === '*') {
            const end = sql.indexOf('*/', i + 2);
            if (end === -1) throw new Error(`normalizeSql: unterminated comment in ${JSON.stringify(sql)}`);
            i = end + 2;
            continue;
        }
        if (c === '"') {
            const end = sql.indexOf('"', i + 1);
            if (end === -1) throw new Error(`normalizeSql: unterminated quoted identifier in ${JSON.stringify(sql)}`);
            const ident = sql.slice(i + 1, end);
            // A plain name loses its quotes; any other quoted identifier is kept verbatim.
            out += /^[A-Za-z_][A-Za-z0-9_]*$/.test(ident) ? ident : sql.slice(i, end + 1);
            i = end + 1;
            continue;
        }
        if (/\s/.test(c)) {
            i += 1;
            continue;
        }
        out += c;
        i += 1;
    }
    return out;
}

function quoteIdent(name: string): string {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`unexpected schema object name ${JSON.stringify(name)}`);
    return `"${name}"`;
}

/** The whole schema of a connection, in a stable order, as plain JSON. */
function describeSchema(db: Database.Database): SchemaDescription {
    const tables: Record<string, TableDescription> = {};
    const tableRows = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string; sql: string | null }>;
    for (const t of tableRows) {
        const indexList = db.prepare('SELECT name, "unique", origin, partial FROM pragma_index_list(?) ORDER BY name').all(t.name) as Array<{
            name: string;
            unique: number;
            origin: string;
            partial: number;
        }>;
        const indexes: IndexDescription[] = indexList.map((ix) => {
            const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(ix.name) as { sql: string | null } | undefined;
            if (!stored) throw new Error(`index ${ix.name} is in index_list but not in sqlite_master`);
            return {
                name: ix.name,
                unique: ix.unique,
                origin: ix.origin,
                partial: ix.partial,
                sql: normalizeSql(stored.sql),
                columns: db.prepare('SELECT seqno, cid, name, "desc", coll, "key" FROM pragma_index_xinfo(?) ORDER BY seqno').all(ix.name) as Row[],
            };
        });
        tables[t.name] = {
            sql: normalizeSql(t.sql),
            columns: db.prepare('SELECT cid, name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?) ORDER BY cid').all(t.name) as Row[],
            indexes,
            foreign_keys: db
                .prepare('SELECT id, seq, "table", "from", "to", on_update, on_delete, "match" FROM pragma_foreign_key_list(?) ORDER BY id, seq')
                .all(t.name) as Row[],
        };
    }
    // Every index must belong to a described table, so none can hide from the comparison.
    const allIndexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all() as Array<{ name: string }>;
    const described = new Set(Object.values(tables).flatMap((t) => t.indexes.map((ix) => ix.name)));
    for (const ix of allIndexes) {
        if (!described.has(ix.name)) throw new Error(`index ${ix.name} is not reported by any table's index_list`);
    }
    const otherObjects = (
        db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type NOT IN ('table', 'index') ORDER BY type, name").all() as Row[]
    ).map((o) => ({ ...o, sql: normalizeSql(o.sql as string | null) }));
    return {
        user_version: db.pragma('user_version', { simple: true }) as number,
        tables,
        other_objects: otherObjects,
    };
}

/** Every row of every table, in rowid order. */
/** Every table's rows except `table`'s. */
function withoutTable(rows: Record<string, Row[]>, table: string): Record<string, Row[]> {
    return Object.fromEntries(Object.entries(rows).filter(([name]) => name !== table));
}

function allRows(db: Database.Database): Record<string, Row[]> {
    const out: Record<string, Row[]> = {};
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>;
    for (const { name } of names) {
        out[name] = db.prepare(`SELECT * FROM ${quoteIdent(name)} ORDER BY rowid`).all() as Row[];
    }
    return out;
}

function loadRecording(): SchemaDescription {
    return JSON.parse(fs.readFileSync(RECORDING, 'utf8')) as SchemaDescription;
}

function userVersion(db: Database.Database): number {
    return db.pragma('user_version', { simple: true }) as number;
}

// Rows seeded into the frozen version 4 database (AC-05). Every column is given explicitly, so
// nothing depends on unixepoch() or on the clock.
const V4_TRADES: Row[] = [
    {
        id: 1,
        token: '0x1111111111111111111111111111111111111111',
        chain: 'eth',
        action: 'buy',
        tx_hash: '0xaaaa000000000000000000000000000000000000000000000000000000000001',
        block: 18000000,
        timestamp: 1700000000,
        amount_in: '0.05',
        amount_out: '123456789000000000000',
        gas_cost: '2100000000000000',
        price_at_action: '0.000000000405',
        status: 'pending',
        pool_type: 'v2',
        fee_tier: null,
        dex_name: 'uniswap-v2',
    },
    {
        id: 2,
        token: '0x2222222222222222222222222222222222222222',
        chain: 'eth',
        action: 'sell',
        tx_hash: '0xbbbb000000000000000000000000000000000000000000000000000000000002',
        block: 18000050,
        timestamp: 1700000600,
        amount_in: '987654321000000000000',
        amount_out: '61000000000000000',
        gas_cost: '1900000000000000',
        price_at_action: '0.000000000061',
        status: 'sold',
        pool_type: 'v3',
        fee_tier: 3000,
        dex_name: 'uniswap-v3',
    },
];

/**
 * A seeded row as the migrations leave it at the current version: close_kind NULL (version 9); for a
 * buy, its native amount_in converted to wei with parseEther (version 10, D-21; keyed on the version,
 * the action and the column, never on the text's shape); buy_gas_wei, position_token_units and
 * buy_trade_id NULL unless the version 11 backfill gives them a value (`v11`, D-21). Sell-side rows
 * are otherwise unchanged.
 */
function atCurrent(r: Row, v11: Row = {}): Row {
    const out: Row = { ...r, close_kind: null, buy_gas_wei: null, position_token_units: null, buy_trade_id: null, ...v11 };
    if (r.action === 'buy' && typeof r.amount_in === 'string') out.amount_in = parseEther(r.amount_in).toString();
    return out;
}

const V4_EXIT_STATE: Row = {
    trade_id: 1,
    entry_price: 0.000000000405,
    high_water_mark: 0.0000000005,
    trailing_activated: 1,
    partial_tiers_completed: '[1]',
    original_token_amount: '123456789000000000000',
    urgency_start_ts: 1700000000000,
    volatility_samples: '[0.01,0.02]',
};

/** The exit_state columns schema version 13 adds (D-29, D-30), NULL on every row the step copies. */
const V13_NULLS: Row = { probe_amount_raw: null, token_decimals: null, sell_tax_bps: null };

/**
 * The exit_state columns schema version 14 adds (D-36, AUD-EXIT-025) on a row the step copies: no target
 * list, and tiers_legacy 1 exactly when the row's legacy index list is not '[]'.
 */
function v14(r: Row): Row {
    return {
        ...r,
        partial_tiers_completed_targets: null,
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a SQLite column of any type: String() reads the stored tier text as the migration does
        tiers_legacy: String(r.partial_tiers_completed ?? '[]').trim() !== '[]' ? 1 : 0,
    };
}

function insertRow(db: Database.Database, table: string, row: Row): void {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(row);
}

/** A version 4 database built from the frozen fixture, with its seed rows. */
function seededV4(): Database.Database {
    const db = new Database(':memory:');
    applyV4Schema(db);
    for (const row of V4_TRADES) insertRow(db, 'trades', row);
    insertRow(db, 'exit_state', V4_EXIT_STATE);
    return db;
}

/** A version 0 database migrated to the current version, then given rows in every table it has (db_meta claimed). */
function populatedV7FromV0(): Database.Database {
    const db = new Database(':memory:');
    migrateSchema(db);
    for (const row of V4_TRADES) insertRow(db, 'trades', row);
    insertRow(db, 'exit_state', { ...V4_EXIT_STATE, exit_failure_count: 2, exit_status: 'exit_failed_held' });
    insertRow(db, 'lp_baseline', {
        trade_id: 1,
        pool_type: 'v2',
        pair_or_pool_address: '0x3333333333333333333333333333333333333333',
        v2_token0_reserve: '1000000000000000000000',
        v2_token1_reserve: '5000000000000000000',
        v2_lp_total_supply: '70710678118654752440',
        v3_active_liquidity: null,
        v3_tick_at_snapshot: null,
        v3_position_nft_id: null,
        v3_fee_tier: null,
        snapshot_block: 18000001,
        snapshot_ts: 1700000012,
    });
    insertRow(db, 'chain_state', { chain: 'eth', last_seen_block: 18000100, last_updated_ts: 1700001200, antirug_dry_run_started: 1699000000 });
    // A paused bot: a second migration run must not reset the operator's kill switch.
    db.prepare("UPDATE pause_state SET paused = 1, paused_at = 1700001300, paused_by = 'cli', reason = 'golden test' WHERE id = 1").run();
    // A claimed owner (D-08): a second migration run must not reset it.
    db.prepare("UPDATE db_meta SET owner_wallet = '0x4444444444444444444444444444444444444444' WHERE id = 1").run();
    // An unresolved buy intent (version 12, D-12): a second migration run must not touch it.
    insertRow(db, 'buy_intents', BUY_INTENT_ROW);
    return db;
}

/** One signed buy intent with every column given (version 12). */
const BUY_INTENT_ROW: Row = {
    id: 1,
    chain: 'eth',
    token: '0x5555555555555555555555555555555555555555',
    wallet: '0x4444444444444444444444444444444444444444',
    source: 'snipe-v2',
    pool_type: 'v2',
    dex_name: 'uniswap-v2',
    fee_tier: null,
    pair_or_pool: '0x6666666666666666666666666666666666666666',
    amount_in_wei: '10000000000000000',
    nonce: 7,
    signed_hashes: '[{"hash":"0x' + '77'.repeat(32) + '","nonce":7,"lastTargetBlock":18000103}]',
    state: 'signed',
    resolution_reason: null,
    trade_id: null,
    created_block: 18000100,
    valid_until_block: 18000103,
    valid_until_ts: null,
    created_ts: 1700001400,
    resolved_ts: null,
};

describe('real migrations, golden schema (CHAR-05)', () => {
    it('the recording is the current schema version and holds every production table', () => {
        const rec = loadRecording();
        expect(rec.user_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(Object.keys(rec.tables)).toEqual(
            expect.arrayContaining(['trades', 'exit_state', 'lp_baseline', 'chain_state', 'pause_state', 'db_meta', 'buy_intents']),
        );
        // The failed-held and pause columns production has, which the old hand-written helper
        // did not (AUD-TESTI-001, RC-28).
        const cols = (t: string): unknown[] => must(rec.tables[t], 'rec.tables[t]').columns.map((c) => c.name);
        expect(cols('exit_state')).toEqual(expect.arrayContaining(['exit_failure_count', 'exit_status']));
        expect(cols('pause_state')).toEqual(['id', 'paused', 'paused_at', 'paused_by', 'reason']);
        expect(cols('chain_state')).toContain('antirug_dry_run_started');
        // Version 8 (D-08): the single-row owner record.
        expect(cols('db_meta')).toEqual(['id', 'owner_wallet']);
        // Version 9 (D-23): the zero-balance close marker; version 11 (D-21): buy gas, the position's
        // token total and the sell-side row's buy link, the last trades columns.
        expect(cols('trades').slice(-4)).toEqual(['close_kind', 'buy_gas_wei', 'position_token_units', 'buy_trade_id']);
        // Version 12 (D-12): the write-ahead buy intent.
        expect(cols('buy_intents')).toEqual(BUY_INTENT_COLUMNS);
    });

    it('AC-04: the real migrations take an empty version 0 database to the current version and match the recorded schema', () => {
        const db = new Database(':memory:');
        try {
            expect(userVersion(db)).toBe(0);
            expect(db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get()).toEqual({ n: 0 });

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            // The rows a fresh migration writes: the unpaused kill-switch row, the unclaimed owner
            // row (version 8, D-08), and a sqlite_sequence row at 0 for trades. The last is
            // SQLite's, not the bot's: the version 3 rebuild runs INSERT INTO trades_new SELECT *
            // FROM trades into an AUTOINCREMENT table, which writes the sequence row even when no
            // row is copied, and the RENAME carries it over to `trades` (measured at 5b2168f).
            expect(allRows(db)).toEqual({
                antirug_breaker: [],
                antirug_dryrun_events: [],
                buy_intents: [],
                chain_state: [],
                chain_stop: [],
                db_meta: [{ id: 1, owner_wallet: null }],
                exit_attempts: [],
                exit_state: [],
                lp_baseline: [],
                pause_state: [{ id: 1, paused: 0, paused_at: null, paused_by: null, reason: null }],
                sqlite_sequence: [{ name: 'trades', seq: 0 }],
                trades: [],
            });
        } finally {
            db.close();
        }
    });

    it('AC-05: a frozen version 4 database upgrades to the current version, matches the recorded schema, and keeps the rows seeded at version 4', () => {
        const db = seededV4();
        try {
            // The fixture really is a version 4 database: none of the version 5 to 8 objects exist.
            expect(userVersion(db)).toBe(4);
            const tablesAt4 = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map(
                (r) => r.name,
            );
            expect(tablesAt4).toEqual(['exit_state', 'sqlite_sequence', 'trades']);
            const exitColsAt4 = (db.prepare("SELECT name FROM pragma_table_info('exit_state')").all() as Array<{ name: string }>).map((r) => r.name);
            expect(exitColsAt4).not.toContain('exit_failure_count');
            const before = allRows(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());

            const after = allRows(db);
            // Seeded trades rows: present, with every value unchanged except the buy's native
            // amount_in, now wei (version 10: '0.05' -> '50000000000000000'); the close_kind column
            // added at version 9 holds NULL; the version 11 backfill gives the buy its exit_state
            // row's total and links nothing (the sell is another token's); the sell row is otherwise
            // byte-identical.
            const v11 = [{ position_token_units: V4_EXIT_STATE.original_token_amount }, {}];
            expect(after.trades).toEqual(V4_TRADES.map((r, i) => atCurrent(r, v11[i])));
            expect(after.trades).toEqual(must(before.trades, 'before.trades').map((r, i) => atCurrent(r, v11[i])));
            expect(must(must(after.trades, 'after.trades')[0], "must(after.trades, 'after.trades')[0]").amount_in).toBe('50000000000000000');
            expect(must(after.trades, 'after.trades')[1]).toEqual({
                ...V4_TRADES[1],
                close_kind: null,
                buy_gas_wei: null,
                position_token_units: null,
                buy_trade_id: null,
            });
            // The seeded exit_state row keeps its values; the columns added at version 7 hold
            // their defaults (exit_failure_count 0, exit_status NULL) and those added at version 13
            // (D-29, D-30) are NULL.
            expect(after.exit_state).toEqual([v14({ ...V4_EXIT_STATE, exit_failure_count: 0, exit_status: null, ...V13_NULLS })]);
            // Tables added after version 4: empty, apart from the default unpaused row.
            expect(after.lp_baseline).toEqual([]);
            expect(after.chain_state).toEqual([]);
            expect(after.pause_state).toEqual([{ id: 1, paused: 0, paused_at: null, paused_by: null, reason: null }]);
            // Version 8 (D-08): one owner row, unclaimed (the first bot start claims it).
            expect(after.db_meta).toEqual([{ id: 1, owner_wallet: null }]);
            // Version 12 (D-12): the buy intents table, empty.
            expect(after.buy_intents).toEqual([]);
            expect(after.sqlite_sequence).toEqual(before.sqlite_sequence);
            expect(after.sqlite_sequence).toEqual([{ name: 'trades', seq: 2 }]);
        } finally {
            db.close();
        }
    });

    it.each([
        ['an empty version 0 database migrated to the current version, with rows in every table', populatedV7FromV0],
        [
            'the seeded version 4 database upgraded to the current version',
            (): Database.Database => {
                const db = seededV4();
                migrateSchema(db);
                return db;
            },
        ],
    ])('AC-06: running the migrations again on %s leaves schema and rows unchanged', (_label, build) => {
        const db = build();
        try {
            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            const schemaBefore = describeSchema(db);
            const rowsBefore = allRows(db);
            expect(schemaBefore).toEqual(loadRecording());

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(schemaBefore);
            expect(allRows(db)).toEqual(rowsBefore);
        } finally {
            db.close();
        }
    });

    it('AC-06: the rows survive a second run, including a paused kill switch and a failed-held exit', () => {
        const db = populatedV7FromV0();
        try {
            migrateSchema(db);
            const rows = allRows(db);
            expect(rows.pause_state).toEqual([{ id: 1, paused: 1, paused_at: 1700001300, paused_by: 'cli', reason: 'golden test' }]);
            // The row was written after the first run (the version 14 step never saw it), so it is not flagged.
            expect(rows.exit_state).toEqual([
                {
                    ...V4_EXIT_STATE,
                    exit_failure_count: 2,
                    exit_status: 'exit_failed_held',
                    ...V13_NULLS,
                    partial_tiers_completed_targets: null,
                    tiers_legacy: 0,
                },
            ]);
            expect(rows.chain_state).toEqual([{ chain: 'eth', last_seen_block: 18000100, last_updated_ts: 1700001200, antirug_dry_run_started: 1699000000 }]);
            expect(rows.trades).toEqual(V4_TRADES.map((r) => ({ ...r, close_kind: null, buy_gas_wei: null, position_token_units: null, buy_trade_id: null })));
            expect(rows.lp_baseline).toHaveLength(1);
            expect(rows.db_meta).toEqual([{ id: 1, owner_wallet: '0x4444444444444444444444444444444444444444' }]);
            expect(rows.buy_intents).toEqual([BUY_INTENT_ROW]);
        } finally {
            db.close();
        }
    });
});

describe('version 9 status lifecycle (Phase 24 plan 24-09 Task 6, D-23, AUD-DB-003)', () => {
    // A version 4 database (the frozen fixture) holding, besides its seeded rows, a landed buy the old
    // code marked 'failed' (its exit_state row still present) and a buy that never landed,
    // marked 'failed' with no exit_state row. The real migrations take it to the current version.
    it('moves a landed failed buy back to pending, keeps a never-landed failed buy failed, and leaves close_kind NULL', () => {
        const db = seededV4();
        try {
            insertRow(db, 'trades', { ...V4_TRADES[0], id: 3, token: '0x5555555555555555555555555555555555555555', status: 'failed' });
            insertRow(db, 'exit_state', { ...V4_EXIT_STATE, trade_id: 3 });
            insertRow(db, 'trades', { ...V4_TRADES[0], id: 4, token: '0x6666666666666666666666666666666666666666', status: 'failed' });

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            const rows = allRows(db);
            expect(must(rows.trades, 'rows.trades').map((r) => [r.id, r.action, r.status, r.close_kind])).toEqual([
                [1, 'buy', 'pending', null],
                [2, 'sell', 'sold', null],
                [3, 'buy', 'pending', null],
                [4, 'buy', 'failed', null],
            ]);
            // Every other value of the two added rows is unchanged (their native amount_in is wei from
            // version 10, as every buy row's is).
            // (version 11 gives the landed one its exit_state total; the failed one keeps NULL).
            expect(must(rows.trades, 'rows.trades')[2]).toEqual(
                atCurrent(
                    { ...V4_TRADES[0], id: 3, token: '0x5555555555555555555555555555555555555555', status: 'pending' },
                    { position_token_units: V4_EXIT_STATE.original_token_amount },
                ),
            );
            expect(must(rows.trades, 'rows.trades')[3]).toEqual(
                atCurrent({ ...V4_TRADES[0], id: 4, token: '0x6666666666666666666666666666666666666666', status: 'failed' }),
            );
            // The column refuses any close kind but the zero-balance close.
            expect(() => db.prepare("UPDATE trades SET close_kind = 'other' WHERE id = 1").run()).toThrow(/CHECK constraint failed/);
        } finally {
            db.close();
        }
    });
});

describe('version 10 wei units (Phase 24 plan 24-09 Task 8, D-21, AUD-DB-002)', () => {
    /** A database at version 9 (the current schema with user_version 9) holding the rows a version 9 build wrote. */
    function v9WithRows(rows: Row[]): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        db.pragma('user_version = 9');
        for (const r of rows) insertRow(db, 'trades', r);
        return db;
    }
    const base = (id: number, action: string, amount_in: string | null, extra: Row = {}): Row => ({
        id,
        token: `0x${String(id).padStart(40, '7')}`,
        chain: 'eth',
        action,
        tx_hash: `0x${String(id).padStart(64, 'c')}`,
        block: 18000000 + id,
        timestamp: 1700000000 + id,
        amount_in,
        amount_out: null,
        gas_cost: null,
        price_at_action: null,
        status: action === 'buy' ? 'pending' : 'sold',
        pool_type: 'v2',
        fee_tier: null,
        dex_name: 'uniswap-v2',
        close_kind: null,
        buy_gas_wei: null,
        position_token_units: null,
        buy_trade_id: null,
        ...extra,
    });

    it('converts every buy amount_in with parseEther (integer and decimal text alike) and a fail row with an amount, and leaves 6- and 18-decimal sell-side rows byte-identical', () => {
        const rows = [
            base(1, 'buy', '1'), // one ETH, never one wei
            base(2, 'buy', '0.01'),
            base(3, 'sell', '5000000', { amount_out: '4000000000000000', gas_cost: '2000000000000000' }), // 6-decimal token: 5 tokens
            base(4, 'partial_sell', '250000000000000000000', { amount_out: '300000000000000000', gas_cost: '1000000000000000' }), // 18-decimal token: 250 tokens
            base(5, 'fail', '0.02'),
            base(6, 'fail', null),
            base(7, 'sell', null, { amount_out: '0', gas_cost: '0', close_kind: 'zero-balance' }), // a zero-balance close
        ];
        const db = v9WithRows(rows);
        try {
            migrateSchema(db);
            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            const after = must(allRows(db).trades, 'allRows(db).trades');
            expect(after.map((r) => [r.id, r.action, r.amount_in])).toEqual([
                [1, 'buy', '1000000000000000000'],
                [2, 'buy', '10000000000000000'],
                [3, 'sell', '5000000'],
                [4, 'partial_sell', '250000000000000000000'],
                [5, 'fail', '20000000000000000'],
                [6, 'fail', null],
                [7, 'sell', null],
            ]);
            // Every sell-side row is byte-identical, and no other column of any row changed.
            for (const i of [2, 3, 6]) expect(after[i]).toEqual(rows[i]);
            for (const i of [0, 1, 4, 5]) expect({ ...after[i], amount_in: must(rows[i], 'rows[i]').amount_in }).toEqual(rows[i]);
            // A second run changes nothing (the step ran once, at version 9).
            const once = allRows(db);
            migrateSchema(db);
            expect(allRows(db)).toEqual(once);
        } finally {
            db.close();
        }
    });

    it('refuses a buy amount parseEther cannot read ("1e-2"), naming the row, and converts nothing', () => {
        const rows = [base(1, 'buy', '0.01'), base(2, 'buy', '1e-2')];
        const db = v9WithRows(rows);
        try {
            expect(() => {
                migrateSchema(db);
            }).toThrow(/schema version 10 refused: trades row 2 \(buy\) has amount_in "1e-2"/);
            expect(userVersion(db)).toBe(9);
            expect(allRows(db).trades).toEqual(rows);
        } finally {
            db.close();
        }
    });
});

describe('version 11 buy gas, position totals and buy links (Phase 24 plan 24-09 Task 9, D-21, AUD-DB-013)', () => {
    /** A database at version 10 (the current schema with user_version 10) holding the rows of fixtures/v11-backfill.ts. */
    function v10WithHistories(): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        db.pragma('user_version = 10');
        for (const r of V11_TRADES) insertRow(db, 'trades', r);
        insertRow(db, 'exit_state', V11_EXIT_STATE);
        return db;
    }
    const linkOf = (db: Database.Database, id: number): unknown =>
        (db.prepare('SELECT buy_trade_id AS v FROM trades WHERE id = ?').get(id) as { v: unknown }).v;

    it('links every sell to the latest landed buy of its token with a lower id (never a failed buy, never a same-second re-buy), totals each landed buy, and changes no other column', () => {
        const db = v10WithHistories();
        try {
            const pre = R9_PRE_FACTS(db);
            migrateSchema(db);
            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            const after = must(allRows(db).trades, 'allRows(db).trades');
            expect(after).toHaveLength(V11_TRADES.length);
            // The backfilled links and totals, exactly the fixture's expected values.
            for (const [sell, buy] of Object.entries(V11_EXPECTED_LINKS)) expect([Number(sell), linkOf(db, Number(sell))]).toEqual([Number(sell), buy]);
            for (const [buy, total] of Object.entries(V11_EXPECTED_TOTALS)) {
                expect([Number(buy), (db.prepare('SELECT position_token_units AS v FROM trades WHERE id = ?').get(Number(buy)) as { v: unknown }).v]).toEqual([
                    Number(buy),
                    total,
                ]);
            }
            // Every pre-existing column byte-identical; buy_gas_wei NULL on every row (old rows record no gas).
            for (let i = 0; i < V11_TRADES.length; i++) {
                const r = must(V11_TRADES[i], 'V11_TRADES[i]');
                const id = Number(r.id);
                expect(after[i]).toEqual({ ...r, position_token_units: V11_EXPECTED_TOTALS[id] ?? null, buy_trade_id: V11_EXPECTED_LINKS[id] ?? null });
            }
            // The rows left NULL: every buy row's gas, and the totals of the failed buy D and the open
            // re-buy F (no exit_state row, no sell); no sell-side row is left unlinked.
            expect(
                (db.prepare("SELECT id FROM trades WHERE action = 'buy' AND position_token_units IS NULL ORDER BY id").all() as Array<{ id: number }>).map(
                    (r) => r.id,
                ),
            ).toEqual([16, 20]);
            expect(db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action IN ('sell', 'partial_sell') AND buy_trade_id IS NULL").get()).toEqual({ n: 0 });
            // R9's independent recompute of the rule passes on the migrated fixture.
            expect(must(R9_ASSERTIONS[11], 'R9_ASSERTIONS[11]')(db, pre, {})).toEqual([]);
            // A second run changes nothing.
            const once = allRows(db);
            migrateSchema(db);
            expect(allRows(db)).toEqual(once);
        } finally {
            db.close();
        }
    });

    it.each([
        ["V's sell re-linked to the failed buy D", 17, 16],
        ["W's sell re-linked to the same-second re-buy F", 19, 20],
    ])('R9_ASSERTIONS[11] fails a copy with %s, naming that row', (_label, sellId, wrongBuy) => {
        const db = v10WithHistories();
        try {
            const pre = R9_PRE_FACTS(db);
            migrateSchema(db);
            db.prepare('UPDATE trades SET buy_trade_id = ? WHERE id = ?').run(wrongBuy, sellId);
            const failures = must(R9_ASSERTIONS[11], 'R9_ASSERTIONS[11]')(db, pre, {});
            expect(failures.length).toBeGreaterThan(0);
            for (const f of failures) expect(f).toContain(`sell-side row ${sellId}`);
            expect(failures).toContain(`sell-side row ${sellId}: buy_trade_id ${wrongBuy}, expected ${String(V11_EXPECTED_LINKS[sellId])}`);
        } finally {
            db.close();
        }
    });
});

/** The buy_intents columns of version 12, in order. */
const BUY_INTENT_COLUMNS = [
    'id',
    'chain',
    'token',
    'wallet',
    'source',
    'pool_type',
    'dex_name',
    'fee_tier',
    'pair_or_pool',
    'amount_in_wei',
    'nonce',
    'signed_hashes',
    'state',
    'resolution_reason',
    'trade_id',
    'created_block',
    'valid_until_block',
    'valid_until_ts',
    'created_ts',
    'resolved_ts',
];

describe('version 12 buy intents (Phase 24 plan 24-10 Task 2, D-12, OD-18, OD-27)', () => {
    /** A database at version 11 with rows in every table (the current schema with buy_intents dropped and user_version 11). */
    function v11Populated(): Database.Database {
        const db = populatedV7FromV0();
        db.exec('DROP TABLE buy_intents');
        db.pragma('user_version = 11');
        return db;
    }

    it('adds an empty buy_intents table and leaves every other table row for row unchanged', () => {
        const db = v11Populated();
        try {
            expect((db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'buy_intents'").get() as { n: number }).n).toBe(0);
            const before = allRows(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const after = allRows(db);
            expect(after.buy_intents).toEqual([]);
            expect(withoutTable(after, 'buy_intents')).toEqual(before);
        } finally {
            db.close();
        }
    });

    it('the state CHECK holds exactly the seven states; token, wallet and pair compare case-insensitively; signed_hashes defaults to []', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            const ins = db.prepare(
                "INSERT INTO buy_intents (chain, token, wallet, pair_or_pool, amount_in_wei, state, created_block, created_ts) VALUES ('eth', ?, ?, ?, '10000000000000000', ?, 100, 1700000000)",
            );
            const states = ['claimed', 'signed', 'held-receipt-pending', 'landed', 'not-landed', 'reverted', 'landed-not-ours'];
            for (const s of states) ins.run('0xAbCd000000000000000000000000000000000001', '0xWaLLet', '0xPaIr', s);
            for (const bad of ['resolved', 'failed', '']) expect(() => ins.run('0x01', '0x02', null, bad)).toThrow(/CHECK constraint failed/);
            const n = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
            expect(n('SELECT COUNT(*) AS n FROM buy_intents WHERE token = ?', '0xabcd000000000000000000000000000000000001')).toBe(states.length);
            expect(n('SELECT COUNT(*) AS n FROM buy_intents WHERE wallet = ? AND pair_or_pool = ?', '0xwallet', '0xPAIR')).toBe(states.length);
            expect(n("SELECT COUNT(*) AS n FROM buy_intents WHERE signed_hashes = '[]'")).toBe(states.length);
            expect(() =>
                db
                    .prepare(
                        "INSERT INTO buy_intents (chain, token, wallet, amount_in_wei, state, created_block, created_ts, pool_type) VALUES ('eth', '0x01', '0x02', '1', 'claimed', 1, 1, 'v4')",
                    )
                    .run(),
            ).toThrow(/CHECK constraint failed/);
            expect(() =>
                db
                    .prepare(
                        "INSERT INTO buy_intents (chain, token, wallet, amount_in_wei, state, created_ts) VALUES ('eth', '0x01', '0x02', '1', 'claimed', 1)",
                    )
                    .run(),
            ).toThrow(/NOT NULL constraint failed: buy_intents.created_block/);
        } finally {
            db.close();
        }
    });
});

describe('version 13 exit_state rebuild (Phase 24 plan 24-17 Task 1, D-29, D-30, OD-35, OD-36)', () => {
    /** The version 12 exit_state table (schema-v12.json's definition), recreated for a copy set back to version 12. */
    function v12Populated(): Database.Database {
        const db = populatedV7FromV0();
        insertRow(db, 'trades', { ...V4_TRADES[0], id: 3, token: '0x7777777777777777777777777777777777777777', tx_hash: null });
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, trade_id: 3, entry_price: 1.5e-12, high_water_mark: 3e-12, partial_tiers_completed: '[]' });
        db.exec(`
            CREATE TABLE exit_state_v12 (
                trade_id INTEGER PRIMARY KEY,
                entry_price REAL NOT NULL,
                high_water_mark REAL NOT NULL,
                trailing_activated INTEGER NOT NULL DEFAULT 0,
                partial_tiers_completed TEXT NOT NULL DEFAULT '[]',
                original_token_amount TEXT NOT NULL,
                urgency_start_ts INTEGER NOT NULL,
                volatility_samples TEXT NOT NULL DEFAULT '[]',
                exit_failure_count INTEGER NOT NULL DEFAULT 0,
                exit_status TEXT,
                FOREIGN KEY (trade_id) REFERENCES trades(id)
            );
            INSERT INTO exit_state_v12 SELECT trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, exit_failure_count, exit_status FROM exit_state;
            DROP TABLE exit_state;
            ALTER TABLE exit_state_v12 RENAME TO exit_state;
            CREATE INDEX IF NOT EXISTS idx_exit_state_trade ON exit_state(trade_id);
        `);
        db.pragma('user_version = 12');
        return db;
    }

    it('keeps every exit_state row with every value, adds the three columns as NULL, and leaves every other table row for row unchanged', () => {
        const db = v12Populated();
        try {
            const before = allRows(db);
            expect(before.exit_state).toHaveLength(2);
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const after = allRows(db);
            expect(after.exit_state).toEqual(must(before.exit_state, 'before.exit_state').map((r) => v14({ ...r, ...V13_NULLS })));
            expect(withoutTable(after, 'exit_state')).toEqual(withoutTable(before, 'exit_state'));
            // The R9 entry for this step agrees on the same copy, and reports the rows with no probe data.
            expect(must(R9_ASSERTIONS[13], 'R9_ASSERTIONS[13]')(db, pre, preTables)).toEqual([]);
            expect(exitStateProbeFacts(db)).toEqual({ rows: 2, rows_without_probe: 2, rows_without_sell_tax: 2 });
        } finally {
            db.close();
        }
    });

    it('entry_price and high_water_mark take NULL after the step (an unbaselined monitor, D-29); the copied NOT NULL columns still refuse NULL', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
            insertRow(db, 'exit_state', {
                ...V4_EXIT_STATE,
                entry_price: null,
                high_water_mark: null,
                probe_amount_raw: '123456789000000000',
                token_decimals: 18,
                sell_tax_bps: 500,
            });
            expect(db.prepare('SELECT entry_price, high_water_mark, probe_amount_raw, token_decimals, sell_tax_bps FROM exit_state').get()).toEqual({
                entry_price: null,
                high_water_mark: null,
                probe_amount_raw: '123456789000000000',
                token_decimals: 18,
                sell_tax_bps: 500,
            });
            expect(() => {
                insertRow(db, 'exit_state', { ...V4_EXIT_STATE, trade_id: 2, original_token_amount: null });
            }).toThrow(/NOT NULL constraint failed: exit_state.original_token_amount/);
        } finally {
            db.close();
        }
    });

    it('R9_ASSERTIONS[13] fails a copy whose step changed an existing value or left a NULL baseline, naming the row', () => {
        const db = v12Populated();
        try {
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);
            migrateSchema(db);
            db.prepare('UPDATE exit_state SET high_water_mark = NULL WHERE trade_id = 3').run();
            const failures = must(R9_ASSERTIONS[13], 'R9_ASSERTIONS[13]')(db, pre, preTables);
            expect(failures).toEqual(
                expect.arrayContaining([
                    expect.stringContaining('exit_state row 3 column high_water_mark is null'),
                    expect.stringContaining('NULL entry_price or high_water_mark'),
                ]),
            );
        } finally {
            db.close();
        }
    });
});

describe('version 14 completed tiers by target value (Phase 24 plan 24-17 Task 9, D-36, OD-42, AUD-EXIT-025)', () => {
    /** A copy at version 13: two exit_state rows, one with a legacy index list ('[1]') and one empty ('[]'). */
    function v13Populated(): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
        insertRow(db, 'trades', { ...V4_TRADES[0], id: 3, token: '0x7777777777777777777777777777777777777777', tx_hash: null });
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, partial_tiers_completed: '[1]' });
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, trade_id: 3, partial_tiers_completed: '[]' });
        db.exec('ALTER TABLE exit_state DROP COLUMN tiers_legacy; ALTER TABLE exit_state DROP COLUMN partial_tiers_completed_targets;');
        db.pragma('user_version = 13');
        return db;
    }

    it('keeps every exit_state row with every value (the legacy list byte for byte), adds the target list as NULL, flags only the non-empty legacy list, and leaves every other table unchanged', () => {
        const db = v13Populated();
        try {
            const before = allRows(db);
            expect(before.exit_state).toHaveLength(2);
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const after = allRows(db);
            expect(after.exit_state).toEqual(must(before.exit_state, 'before.exit_state').map((r) => v14(r)));
            expect(must(after.exit_state, 'after.exit_state').map((r) => [r.trade_id, r.partial_tiers_completed, r.tiers_legacy])).toEqual([
                [1, '[1]', 1],
                [3, '[]', 0],
            ]);
            expect(withoutTable(after, 'exit_state')).toEqual(withoutTable(before, 'exit_state'));
            // The R9 entry for this step agrees on the same copy, and reports the flagged row (held: its buy is pending).
            expect(must(R9_ASSERTIONS[14], 'R9_ASSERTIONS[14]')(db, pre, preTables)).toEqual([]);
            expect(tiersLegacyFacts(db)).toEqual({ tiers_legacy_rows: 1, tiers_legacy_held: 1 });
        } finally {
            db.close();
        }
    });

    it('a row written after the step stores its targets and is not legacy; tiers_legacy refuses NULL', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
            insertRow(db, 'exit_state', { ...V4_EXIT_STATE, partial_tiers_completed: '[]', partial_tiers_completed_targets: '["2","1.5"]' });
            expect(db.prepare('SELECT partial_tiers_completed_targets AS t, tiers_legacy AS l FROM exit_state').get()).toEqual({ t: '["2","1.5"]', l: 0 });
            expect(() => db.prepare('UPDATE exit_state SET tiers_legacy = NULL').run()).toThrow(/NOT NULL constraint failed: exit_state.tiers_legacy/);
        } finally {
            db.close();
        }
    });

    it('R9_ASSERTIONS[14] fails a copy whose step changed a legacy list or flagged a row wrongly, naming the row', () => {
        const db = v13Populated();
        try {
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);
            migrateSchema(db);
            db.prepare("UPDATE exit_state SET partial_tiers_completed = '[0]' WHERE trade_id = 1").run();
            db.prepare('UPDATE exit_state SET tiers_legacy = 1 WHERE trade_id = 3').run();
            const failures = must(R9_ASSERTIONS[14], 'R9_ASSERTIONS[14]')(db, pre, preTables);
            expect(failures).toEqual(
                expect.arrayContaining([
                    expect.stringContaining('exit_state row 1 column partial_tiers_completed is "[0]"'),
                    expect.stringContaining('exit_state row 3 has tiers_legacy 1, expected 0'),
                ]),
            );
        } finally {
            db.close();
        }
    });
});

describe('version 16 anti-rug circuit breaker state (Phase 24 plan 24-19 Task 9, D-43, OD-50, AUD-ANTIRUG-010)', () => {
    /** A copy at version 15 with rows in trades and exit_state (the current schema without antirug_breaker and the later antirug_dryrun_events and chain_stop). */
    function v15Populated(): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, partial_tiers_completed: '[]' });
        db.exec('DROP TABLE antirug_breaker');
        db.exec('DROP TABLE antirug_dryrun_events');
        db.exec('DROP TABLE chain_stop');
        db.pragma('user_version = 15');
        return db;
    }

    it('creates the empty antirug_breaker table (no trip at migration), leaves every other table unchanged, and matches the recording', () => {
        const db = v15Populated();
        try {
            const before = allRows(db);
            expect(before.trades).toHaveLength(1);
            expect(before.antirug_breaker).toBeUndefined();
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const { antirug_breaker: breakerRows, antirug_dryrun_events: dryRunRows, chain_stop: stopRows, ...restAfter } = allRows(db);
            expect(breakerRows).toEqual([]);
            expect(dryRunRows).toEqual([]);
            expect(stopRows).toEqual([]);
            expect(restAfter).toEqual(before);
            expect(must(R9_ASSERTIONS[16], 'R9_ASSERTIONS[16]')(db, pre, preTables)).toEqual([]);
        } finally {
            db.close();
        }
    });

    it('a trip row defaults its events to an empty list and a chain has one row', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            db.prepare('INSERT INTO antirug_breaker (chain, tripped_at) VALUES (?, ?)').run('eth', 1_700_000_000_000);
            expect(db.prepare('SELECT chain, tripped_at, reset_at, events_json FROM antirug_breaker').all()).toEqual([
                { chain: 'eth', tripped_at: 1_700_000_000_000, reset_at: null, events_json: '[]' },
            ]);
            expect(() => db.prepare('INSERT INTO antirug_breaker (chain, tripped_at) VALUES (?, ?)').run('eth', 1)).toThrow(
                /UNIQUE constraint failed: antirug_breaker.chain/,
            );
            expect(() => db.prepare("UPDATE antirug_breaker SET events_json = NULL WHERE chain = 'eth'").run()).toThrow(
                /NOT NULL constraint failed: antirug_breaker.events_json/,
            );
        } finally {
            db.close();
        }
    });

    it('R9_ASSERTIONS[16] fails a copy whose step recorded a trip or changed another table, naming them', () => {
        const db = v15Populated();
        try {
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);
            migrateSchema(db);
            db.prepare('INSERT INTO antirug_breaker (chain, tripped_at) VALUES (?, ?)').run('eth', 1);
            db.prepare('UPDATE trades SET amount_in = ? WHERE id = 1').run('1');
            const failures = must(R9_ASSERTIONS[16], 'R9_ASSERTIONS[16]')(db, pre, preTables);
            expect(failures).toEqual(
                expect.arrayContaining([
                    expect.stringContaining('antirug_breaker holds 1 row(s)'),
                    expect.stringContaining('table trades changed across the version 16 step'),
                ]),
            );
        } finally {
            db.close();
        }
    });
});

describe('version 17 anti-rug dry-run evidence (Phase 24 plan 24-19 Task 10, D-45, OD-67, AUD-DASH-003)', () => {
    /** A copy at version 16 with rows in trades, exit_state and antirug_breaker (the current schema without antirug_dryrun_events and the later chain_stop). */
    function v16Populated(): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, partial_tiers_completed: '[]' });
        db.prepare('INSERT INTO antirug_breaker (chain, tripped_at) VALUES (?, ?)').run('eth', 1_700_000_000_000);
        db.exec('DROP TABLE antirug_dryrun_events');
        db.exec('DROP TABLE chain_stop');
        db.pragma('user_version = 16');
        return db;
    }

    /** A detection row with the required columns. */
    function insertDetection(db: Database.Database, rugEventId: string | null, chain = 'eth'): number {
        return db
            .prepare(
                "INSERT OR IGNORE INTO antirug_dryrun_events (chain, token, detected_at, signals_json, verdict, rug_event_id) VALUES (?, '0xAbC', 1, '[]', 'unsafe', ?)",
            )
            .run(chain, rugEventId).changes;
    }

    it('creates the empty antirug_dryrun_events table with its indexes (no detection at migration), leaves every other table unchanged, and matches the recording', () => {
        const db = v16Populated();
        try {
            const before = allRows(db);
            expect(before.trades).toHaveLength(1);
            expect(before.antirug_breaker).toHaveLength(1);
            expect(before.antirug_dryrun_events).toBeUndefined();
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const { antirug_dryrun_events: dryRunRows, chain_stop: stopRows, ...restAfter } = allRows(db);
            expect(dryRunRows).toEqual([]);
            expect(stopRows).toEqual([]);
            expect(restAfter).toEqual(before);
            expect(must(R9_ASSERTIONS[17], 'R9_ASSERTIONS[17]')(db, pre, preTables)).toEqual([]);
        } finally {
            db.close();
        }
    });

    it('one row per chain and rug event (a re-detection is ignored), rows without a rug event id are all kept, the token matches without case, and the required columns refuse NULL', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            expect(insertDetection(db, 'trade:1@0xaaaa')).toBe(1);
            expect(insertDetection(db, 'trade:1@0xaaaa')).toBe(0);
            expect(insertDetection(db, 'trade:1@0xaaaa', 'base')).toBe(1);
            expect(insertDetection(db, null)).toBe(1);
            expect(insertDetection(db, null)).toBe(1);
            expect(db.prepare('SELECT COUNT(*) AS c FROM antirug_dryrun_events').get()).toEqual({ c: 4 });
            expect(db.prepare("SELECT COUNT(*) AS c FROM antirug_dryrun_events WHERE token = '0xabc'").get()).toEqual({ c: 4 });
            expect(() =>
                db.prepare("INSERT INTO antirug_dryrun_events (chain, token, detected_at, signals_json) VALUES ('eth', '0x1', 1, '[]')").run(),
            ).toThrow(/NOT NULL constraint failed: antirug_dryrun_events.verdict/);
            expect(() =>
                db.prepare("INSERT INTO antirug_dryrun_events (chain, token, signals_json, verdict) VALUES ('eth', '0x1', '[]', 'unsafe')").run(),
            ).toThrow(/NOT NULL constraint failed: antirug_dryrun_events.detected_at/);
        } finally {
            db.close();
        }
    });

    it('R9_ASSERTIONS[17] fails a copy whose step recorded a detection or changed another table, naming them', () => {
        const db = v16Populated();
        try {
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);
            migrateSchema(db);
            insertDetection(db, 'trade:1@0xbbbb');
            db.prepare('UPDATE trades SET amount_in = ? WHERE id = 1').run('1');
            const failures = must(R9_ASSERTIONS[17], 'R9_ASSERTIONS[17]')(db, pre, preTables);
            expect(failures).toEqual(
                expect.arrayContaining([
                    expect.stringContaining('antirug_dryrun_events holds 1 row(s)'),
                    expect.stringContaining('table trades changed across the version 17 step'),
                ]),
            );
        } finally {
            db.close();
        }
    });
});

describe("version 18 each chain's dashboard Stop, saved (Phase 24 plan 24-28 Task 4, D-259, AUD-API-028)", () => {
    /** A copy at version 17 with rows in trades, exit_state, antirug_breaker and antirug_dryrun_events (the current schema without chain_stop). */
    function v17Populated(): Database.Database {
        const db = new Database(':memory:');
        migrateSchema(db);
        insertRow(db, 'trades', must(V4_TRADES[0], 'V4_TRADES[0]'));
        insertRow(db, 'exit_state', { ...V4_EXIT_STATE, partial_tiers_completed: '[]' });
        db.prepare('INSERT INTO antirug_breaker (chain, tripped_at) VALUES (?, ?)').run('eth', 1_700_000_000_000);
        db.prepare(
            "INSERT INTO antirug_dryrun_events (chain, token, detected_at, signals_json, verdict, rug_event_id) VALUES ('eth', '0xAbC', 1, '[]', 'unsafe', 'trade:1@0xaaaa')",
        ).run();
        db.exec('DROP TABLE chain_stop');
        db.pragma('user_version = 17');
        return db;
    }

    it('creates the empty chain_stop table (no chain stopped at migration), leaves every other table unchanged, and matches the recording', () => {
        const db = v17Populated();
        try {
            const before = allRows(db);
            expect(before.trades).toHaveLength(1);
            expect(before.antirug_dryrun_events).toHaveLength(1);
            expect(before.chain_stop).toBeUndefined();
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);

            migrateSchema(db);

            expect(userVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
            expect(describeSchema(db)).toEqual(loadRecording());
            const { chain_stop: stopRows, ...restAfter } = allRows(db);
            expect(stopRows).toEqual([]);
            expect(restAfter).toEqual(before);
            expect(must(R9_ASSERTIONS[18], 'R9_ASSERTIONS[18]')(db, pre, preTables)).toEqual([]);
        } finally {
            db.close();
        }
    });

    it('a chain has one row, and its stop time refuses NULL', () => {
        const db = new Database(':memory:');
        try {
            migrateSchema(db);
            db.prepare('INSERT INTO chain_stop (chain, stopped_at) VALUES (?, ?)').run('eth', 1_700_000_000_000);
            expect(db.prepare('SELECT chain, stopped_at FROM chain_stop').all()).toEqual([{ chain: 'eth', stopped_at: 1_700_000_000_000 }]);
            expect(() => db.prepare('INSERT INTO chain_stop (chain, stopped_at) VALUES (?, ?)').run('eth', 1)).toThrow(
                /UNIQUE constraint failed: chain_stop.chain/,
            );
            expect(() => db.prepare('INSERT INTO chain_stop (chain, stopped_at) VALUES (?, NULL)').run('bsc')).toThrow(
                /NOT NULL constraint failed: chain_stop.stopped_at/,
            );
        } finally {
            db.close();
        }
    });

    it('R9_ASSERTIONS[18] fails a copy whose step stopped a chain or changed another table, naming them', () => {
        const db = v17Populated();
        try {
            const pre = R9_PRE_FACTS(db);
            const preTables = tableFacts(db);
            migrateSchema(db);
            db.prepare('INSERT INTO chain_stop (chain, stopped_at) VALUES (?, ?)').run('eth', 1);
            db.prepare('UPDATE trades SET amount_in = ? WHERE id = 1').run('1');
            const failures = must(R9_ASSERTIONS[18], 'R9_ASSERTIONS[18]')(db, pre, preTables);
            expect(failures).toEqual(
                expect.arrayContaining([
                    expect.stringContaining('chain_stop holds 1 row(s)'),
                    expect.stringContaining('table trades changed across the version 18 step'),
                ]),
            );
        } finally {
            db.close();
        }
    });
});

describe('normalizeSql (the stored-SQL comparison used above)', () => {
    it('removes only whitespace, comments and plain identifier quotes', () => {
        expect(normalizeSql('CREATE TABLE "trades" (\n  a INTEGER -- note\n , b TEXT /* x */)')).toBe('CREATETABLEtrades(aINTEGER,bTEXT)');
        expect(normalizeSql(null)).toBeNull();
    });

    it('keeps string literals, so a changed CHECK list or default still differs', () => {
        expect(normalizeSql("CHECK(a IN ('v2', 'v3'))")).toBe("CHECK(aIN('v2','v3'))");
        expect(normalizeSql("CHECK(a IN ('v2', 'v3'))")).not.toBe(normalizeSql("CHECK(a IN ('v2', 'v4'))"));
        expect(normalizeSql("DEFAULT 'a b'")).not.toBe(normalizeSql("DEFAULT 'ab'"));
        expect(normalizeSql("DEFAULT '-- not a comment'")).toBe("DEFAULT'-- not a comment'");
        expect(normalizeSql("DEFAULT 'it''s'")).toBe("DEFAULT'it''s'");
    });

    it('keeps quotes around an identifier that is not a plain name', () => {
        expect(normalizeSql('CREATE TABLE "odd name" (a)')).toBe('CREATETABLE"odd name"(a)');
    });
});
