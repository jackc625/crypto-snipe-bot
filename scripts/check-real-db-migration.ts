// scripts/check-real-db-migration.ts
//
// Phase 24 / Plan 24-02 Task 12 — R9, the real-database-copy migration check (24-SPEC R9, AC-56..AC-59;
// 24-FIX-PROTOCOL.md section 7). For a schema step, it proves on a COPY of the real bot.db, built from
// the verified Phase 24 baseline backup, that the migration keeps every row, keeps the risk-query
// values and the kill-switch state, is idempotent, and that a build at the previous schema version
// refuses the migrated copy.
//
// Steps:
//   1. Refuse unless `scripts/backup-state.ts --verify <backup folder>` passes (run as a child). There
//      is no empty-input path: without a verified backup nothing runs (R9 empty edge).
//   2. Sweep leftover r9-work-* folders under the backup root (only those whose embedded pid is no
//      longer a live process, IN-58: a concurrent run's folder is kept), then make
//      <backup root>/r9-work-<pid>-<hex> (never under data/, never in the OS temp folder, so trade
//      data never lands in the temp folder: the group-H concern) and copy data/bot.db and
//      data/bot.db-wal from the backup into it as raw bytes.
//   3. Open the copy (read-write, so SQLite recovers its WAL inside the work folder) and record the
//      pre-facts: user_version, rows and a content hash per table, and R9_PRE_FACTS (open positions,
//      exposure and realized loss as the CURRENT risk manager's SQL computes them, the kill-switch
//      and chain pause rows, trades rows with no dex_name (D-37) and how many of those are still
//      held, open positions (D-30)).
//   4. db:upgrade's own sequence on the copy (src/utils/dbUpgrade.ts runUpgradeTransaction, WR-56:
//      BEGIN EXCLUSIVE, the stored rows' 'mainnet' -> 'eth' rewrite, migrateSchema,
//      runLegacyDataUpgrade with the work folder as its working folder, the owner claim and its
//      read-back, the user_version check, COMMIT). The owner claim runs as db:upgrade runs it
//      (AUD-SCRIPTS-025): R9 passes the fixed fixture wallet R9_OWNER_WALLET as ownerWallet, or the
//      copy's own owner when it already has one (a copy another wallet owns would otherwise be refused
//      DB_REFUSED_OTHER_WALLET, as db:upgrade refuses it for any wallet but its owner). The one step of
//      db:upgrade R9 does not run is inHold, its re-check that the database still equals the backup
//      just taken: R9 takes no backup of the copy (the copy IS the verified backup's bytes, step 1-2),
//      so there is nothing newer to compare it with. Assert user_version === N, the same rows per
//      table, the 'mainnet' rows rewritten (the pre-facts and the table hashes the checks compare
//      against are read with them folded into 'eth' and the owner claimed, foldedPreFacts, inside a
//      transaction that is rolled back, AUD-SCRIPTS-024; the report keeps the unfolded hashes), the risk
//      facts and the kill-switch state unchanged (unless a version in the range is listed in
//      R9_RISK_FACTS_CHANGED_BY, whose R9_ASSERTIONS entry then states the expected values), every table
//      no version in the range lists in R9_TABLES_CHANGED_BY unchanged row for row against those
//      folded hashes (content hash, WR-55), and every R9_ASSERTIONS[v] for v in (pre, N]. On the real
//      7 -> current range trades gets no content hash (versions 9, 10 and 11 declare it), so entries 9
//      and 10 judge its status and amount_in row by row from the captured rows (AUD-SCRIPTS-023).
//   5. The same sequence again: the schema description and every table hash are unchanged (AC-57).
//   6. Close every handle; build the probe of the copy directly (fs.statSync bigint for size and
//      identity, one read-only open in the work folder for user_version and the sqlite_master count;
//      never probeExistingDb, which copies a WAL database into the OS temp folder), then
//      assertDbOpenable(copy, probe, { vitest: false, current: N - 1 }) must throw
//      DB_REFUSED_NEWER_SCHEMA (AC-57). Skipped, with the reason, only when the copy was already at N
//      (no step ran).
//   7. Delete the work folder in finally, on every path (AC-58).
// Run it under `scripts/verify-prod-untouched.ts --manifest <baseline manifest>` so the live data/ is
// proven byte-identical (AC-59, AC-74). It never imports src/utils/db.ts (which opens DB_PATH at import)
// and never reads .env or data/.
//
// The report (--out) holds only versions, row counts, hashes, booleans and the D-37/D-30 counts: never
// token addresses or amounts. Top-level `user_version` (after migrating) and `result` ("pass"|"fail")
// are read by later plans (24-17, 24-21).
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   N26=/c/Users/jackc/AppData/Local/nvm/v$(cat .nvmrc)
//   PATH="$N26:$PATH" node scripts/verify-prod-untouched.ts --manifest <baseline manifest> -- \
//       node scripts/check-real-db-migration.ts --expect-version 7 --out <file>
//   PATH="$N26:$PATH" node scripts/check-real-db-migration.ts --self-test
// Flags: --backup <folder> (default: the folder of .planning/phases/24-capital-safety-fixes/24-BASELINE.json's
// manifest), --expect-version <N> (must equal CURRENT_SCHEMA_VERSION), --out <file>, --self-test.
//
// --preflight-rehearsal [--backup <folder>] [--out <file>] (plan 24-14 Task 6; review L502@0b6e6a0;
// D-54, AC-74): the R10 rehearsal. It re-verifies the backup and builds the work copy as R9 does, does
// NOT migrate it, runs scripts/preflight.ts on it in a railed child (the sentinel env, DB_PATH the
// copy) and asserts the pending-upgrade NOTE, an unchanged copy and no secret value in the output;
// report { result, userVersion, pendingNotes, copyUnchanged, ... }. 24-21 runs it before R10.
// R9_PRE_FACTS (and the R9 report) also carry legacy_mainnet_rows, the rows db:upgrade rewrites.
//
// Exit codes: 0 pass, 1 fail (an assertion, an unverified backup, a missing refusal), 2 usage or wrong Node.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { createHash, randomBytes } from 'crypto';
import Database from 'better-sqlite3';
import { ethers } from 'ethers';
import { must } from './lib/must.ts';
import { migrateSchema, CURRENT_SCHEMA_VERSION, normalizeLegacyMainnetRowsOn } from '../src/infra/db/dbSchema.ts';
import { runUpgradeTransaction } from '../src/infra/db/dbUpgrade.ts';
import { assertDbOpenable, type DbProbe, type OpenableCheckOptions } from '../src/infra/db/dbPath.ts';
import { isSecretSettingName, readEnvText } from '../src/config/envNumber.ts';
import { initLogger } from '../src/infra/logger.ts';
import { mayBeMissing, readNow } from '../src/infra/guardReads.ts';

class UsageError extends Error {}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE_REL = '.planning/phases/24-capital-safety-fixes/24-BASELINE.json';
const WORK_PREFIX = 'r9-work-';
/**
 * AUD-SCRIPTS-025 (24-REVIEW.md IN-87): the fixed fixture wallet R9 claims an unclaimed copy for, so the
 * upgrade runs db:upgrade's owner claim as the operator's run does (db:upgrade claims for the
 * configured wallet). Never a real wallet; the report never prints it.
 */
export const R9_OWNER_WALLET = '0x9999999999999999999999999999999999999999';
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** The risk and state facts of a database, as the CURRENT bot computes them (src/utils/db.ts SQL, mirrored here; db.ts is never imported). */
export interface R9Facts {
    open_positions: number;
    exposure_total: number;
    exposure_by_chain: Record<string, number>;
    realized_loss_by_chain: Record<string, number>;
    kill_switch: unknown;
    chain_state: unknown[];
    trades_rows: number;
    missing_dex_name: number;
    missing_dex_name_held: number;
    exit_state_rows: number;
    /** Buy rows with status 'failed' (schema 9, D-23). */
    failed_buys: number;
    /** Of those, the landed ones: an exit_state row exists (the rows the schema 9 step moves to 'pending'). */
    landed_failed_buys: number;
    /** The exposure the landed failed buys add once they count as open (the exposure SQL over them), in total and by chain. */
    landed_failed_exposure_total: number;
    landed_failed_exposure_by_chain: Record<string, number>;
    /** Landed failed buys with no dex_name (they join missing_dex_name_held once 'pending'). */
    landed_failed_missing_dex_name: number;
    /**
     * Schema 10 (D-21, AUD-DB-002): exposure and realized loss in WEI (integer text), by the formulas
     * the bot uses (src/utils/db.ts totalExposureWei, exposureWeiByChain, dailyRealizedLossWei with a
     * cutoff of 0), computed in BigInt over the rows. A database before version 10 stores a buy's
     * amount_in as native text, so it is converted here by hand (parseEther, the OLD semantics in
     * wei); from version 10 it is read as stored wei. Sell-side amounts are wei in every version.
     */
    wei_exposure_total: string;
    wei_exposure_by_chain: Record<string, string>;
    wei_realized_loss_by_chain: Record<string, string>;
    /** The wei exposure the landed failed buys add once they count as open (schema 9). */
    landed_failed_wei_exposure_total: string;
    landed_failed_wei_exposure_by_chain: Record<string, string>;
    /** Buy rows whose amount_in the version's rule cannot read (ids), and buy rows at version 10+ whose amount_in is not an integer string. */
    unreadable_amount_rows: number[];
    /** sha256 over every sell-side row's (id, action, amount_in, amount_out, gas_cost), id order: the units step must leave it byte-identical. */
    sell_side_amounts_sha256: string;
    /**
     * Schema 11 (D-21, AUD-DB-013): the buy links and position totals (counts, and the ids left NULL),
     * null before the version 11 columns exist. The risk facts above keep the pre-version-11 formulas
     * (R9_ASSERTIONS[10] compares them across a run), so a version 11 step leaves them unchanged.
     */
    links: LinkFacts | null;
    /**
     * Plan 24-14 Task 6 (D-54): trades rows still stamped chain 'mainnet', the rows npm run db:upgrade
     * rewrites to 'eth' (the legacy data the bot now refuses to start on, DB_REFUSED_PENDING_UPGRADE).
     * migrateSchema never changes it, so the risk-facts comparison is unaffected.
     */
    legacy_mainnet_rows: number;
}

const INTEGER_TEXT = /^(0|[1-9][0-9]*)$/;
/** A SQLite cell (text, integer, bigint, blob or NULL) as String() writes it, for messages and parsing. */
const cellText = (v: unknown): string => String(v);

/** The wei facts of R9Facts (schema 10): BigInt over the rows, with the version's unit rule for buy amounts. */
function weiFacts(
    db: Database.Database,
    landedFailed: string,
): Pick<
    R9Facts,
    | 'wei_exposure_total'
    | 'wei_exposure_by_chain'
    | 'wei_realized_loss_by_chain'
    | 'landed_failed_wei_exposure_total'
    | 'landed_failed_wei_exposure_by_chain'
    | 'unreadable_amount_rows'
    | 'sell_side_amounts_sha256'
> {
    const version = Number(db.pragma('user_version', { simple: true }));
    const unreadable: number[] = [];
    type Row = {
        id: number;
        token: string;
        chain: string;
        action: string;
        amount_in: string | null;
        amount_out: string | null;
        gas_cost: string | null;
        timestamp: number;
        status: string;
    };
    const rows = db.prepare('SELECT id, token, chain, action, amount_in, amount_out, gas_cost, timestamp, status FROM trades ORDER BY id').all() as Row[];
    const landedIds = new Set((db.prepare(`SELECT b.id AS id FROM trades b WHERE ${landedFailed}`).all() as { id: number }[]).map((r) => r.id));
    const wei = (r: Row, col: 'amount_in' | 'amount_out' | 'gas_cost', native: boolean): bigint => {
        const t = r[col];
        if (t === null) return 0n;
        if (native && version < 10) {
            try {
                return ethers.parseEther(t);
            } catch {
                unreadable.push(r.id);
                return 0n;
            }
        }
        if (!INTEGER_TEXT.test(t)) {
            unreadable.push(r.id);
            return 0n;
        }
        return BigInt(t);
    };
    const buys = rows.filter((r) => r.action === 'buy');
    const sellSide = rows.filter((r) => r.action === 'sell' || r.action === 'partial_sell');
    const key = (r: Row) => `${r.chain}\u0000${r.token}`;
    const partialProceeds = new Map<string, bigint>();
    for (const sr of sellSide)
        if (sr.action === 'partial_sell') partialProceeds.set(key(sr), (partialProceeds.get(key(sr)) ?? 0n) + wei(sr, 'amount_out', false));
    const cost = new Map<number, bigint>(buys.map((b) => [b.id, wei(b, 'amount_in', true)]));
    const deployed = (b: Row) => (cost.get(b.id) ?? 0n) - (partialProceeds.get(key(b)) ?? 0n);
    const sumBy = (list: Row[]) => {
        let total = 0n;
        const byChain: Record<string, bigint> = {};
        for (const b of list) {
            const d = deployed(b);
            total += d;
            byChain[b.chain] = (byChain[b.chain] ?? 0n) + d;
        }
        return { total, byChain };
    };
    const open = sumBy(buys.filter((b) => b.status === 'pending'));
    const landed = sumBy(buys.filter((b) => landedIds.has(b.id)));
    const loss: Record<string, bigint> = {};
    for (const b of buys) {
        for (const sr of sellSide) {
            if (sr.token !== b.token || sr.chain !== b.chain || sr.timestamp < b.timestamp) continue;
            const pnl = wei(sr, 'amount_out', false) - (cost.get(b.id) ?? 0n) - wei(b, 'gas_cost', false) - wei(sr, 'gas_cost', false);
            if (pnl < 0n) loss[b.chain] = (loss[b.chain] ?? 0n) + pnl;
        }
    }
    const text = (m: Record<string, bigint>) =>
        Object.fromEntries(
            Object.keys(m)
                .sort()
                .map((k) => [k, must(m[k], `the ${k} total`).toString()]),
        );
    return {
        wei_exposure_total: open.total.toString(),
        wei_exposure_by_chain: text(open.byChain),
        wei_realized_loss_by_chain: text(loss),
        landed_failed_wei_exposure_total: landed.total.toString(),
        landed_failed_wei_exposure_by_chain: text(landed.byChain),
        unreadable_amount_rows: [...new Set(unreadable)].sort((a, b) => a - b),
        sell_side_amounts_sha256: sha256(JSON.stringify(sellSide.map((r) => [r.id, r.action, r.amount_in, r.amount_out, r.gas_cost]))),
    };
}

/**
 * Schema 11 (D-21, AUD-DB-013): the trades and exit_state rows as they were before the migration, held
 * in memory for R9_ASSERTIONS[11]'s independent recompute of the backfill. Kept in a WeakMap keyed on
 * the pre-facts object, so it is never written to the report (which keeps only counts and ids).
 */
interface PreRows {
    version: number;
    trades: Record<string, unknown>[];
    exitOriginal: Map<number, string>;
    /** Schema 13 (D-29, D-30): every exit_state row before the migration, for R9_ASSERTIONS[13]'s row-for-row check. */
    exitRows: Record<string, unknown>[];
}
const PRE_ROWS = new WeakMap<R9Facts, PreRows>();

function captureRows(db: Database.Database): PreRows {
    const version = Number(db.pragma('user_version', { simple: true }));
    const trades = db.prepare('SELECT * FROM trades ORDER BY id').all() as Record<string, unknown>[];
    const exitOriginal = new Map<number, string>();
    if (hasTable(db, 'exit_state'))
        for (const r of db.prepare('SELECT trade_id, original_token_amount FROM exit_state').all() as { trade_id: number; original_token_amount: string }[])
            exitOriginal.set(r.trade_id, r.original_token_amount);
    const exitRows = hasTable(db, 'exit_state') ? (db.prepare('SELECT * FROM exit_state ORDER BY trade_id').all() as Record<string, unknown>[]) : [];
    return { version, trades, exitOriginal, exitRows };
}

/** Schema 11 (D-21): the backfilled links and totals, as counts and the ids left NULL; null before version 11's columns exist. */
interface LinkFacts {
    sell_side_rows: number;
    linked_sell_side_rows: number;
    unlinked_sell_side_ids: number[];
    landed_buys: number;
    landed_buys_with_total: number;
    landed_buys_without_total_ids: number[];
    buys_without_gas: number;
}

function linkFacts(db: Database.Database): LinkFacts | null {
    if (!['buy_gas_wei', 'position_token_units', 'buy_trade_id'].every((c) => hasColumn(db, 'trades', c))) return null;
    const sells = db.prepare("SELECT id, buy_trade_id FROM trades WHERE action IN ('sell', 'partial_sell') ORDER BY id").all() as {
        id: number;
        buy_trade_id: number | null;
    }[];
    const buys = db.prepare("SELECT id, position_token_units FROM trades WHERE action = 'buy' AND status <> 'failed' ORDER BY id").all() as {
        id: number;
        position_token_units: string | null;
    }[];
    return {
        sell_side_rows: sells.length,
        linked_sell_side_rows: sells.filter((s) => s.buy_trade_id !== null).length,
        unlinked_sell_side_ids: sells.filter((s) => s.buy_trade_id === null).map((s) => s.id),
        landed_buys: buys.length,
        landed_buys_with_total: buys.filter((b) => b.position_token_units !== null).length,
        landed_buys_without_total_ids: buys.filter((b) => b.position_token_units === null).map((b) => b.id),
        buys_without_gas: Number(
            (db.prepare("SELECT COUNT(*) AS v FROM trades WHERE action = 'buy' AND buy_gas_wei IS NULL").get() as { v: number | bigint }).v,
        ),
    };
}

function tableNames(db: Database.Database): string[] {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
}

const hasTable = (db: Database.Database, t: string) => tableNames(db).includes(t);
const hasColumn = (db: Database.Database, t: string, c: string) =>
    hasTable(db, t) && (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(t) as { name: string }[]).some((r) => r.name === c);

/**
 * R9_PRE_FACTS: open positions, exposure and realized loss exactly as src/utils/db.ts and
 * src/riskManager.ts compute them today (getOpenPositionCount, getTotalExposure, exposureByChain,
 * getDailyRealizedLoss with a cutoff of 0 so the value does not depend on the clock), the kill-switch
 * row, the chain pause rows, the trades rows with no dex_name (D-37) and how many of them are still
 * held (status 'pending'), and the exit_state rows (D-30).
 */
export function R9_PRE_FACTS(db: Database.Database): R9Facts {
    const n = (sql: string, ...args: unknown[]) => Number((db.prepare(sql).get(...args) as Record<string, number | bigint> | undefined)?.v ?? 0);
    const exposureSql = `COALESCE(SUM(CAST(b.amount_in AS REAL) - COALESCE((SELECT SUM(CAST(COALESCE(ps.amount_out, '0') AS REAL)) FROM trades ps WHERE ps.token = b.token AND ps.chain = b.chain AND ps.action = 'partial_sell'), 0)), 0)`;
    const chains = (db.prepare('SELECT DISTINCT chain FROM trades ORDER BY chain').all() as { chain: string }[]).map((r) => r.chain);
    const exposure_by_chain: Record<string, number> = {};
    const realized_loss_by_chain: Record<string, number> = {};
    const landed_failed_exposure_by_chain: Record<string, number> = {};
    const exit = hasTable(db, 'exit_state');
    const landedFailed = exit ? `b.action = 'buy' AND b.status = 'failed' AND EXISTS (SELECT 1 FROM exit_state e WHERE e.trade_id = b.id)` : '0';
    for (const c of chains) {
        exposure_by_chain[c] = n(`SELECT ${exposureSql} AS v FROM trades b WHERE b.status = 'pending' AND b.action = 'buy' AND b.chain = ?`, c);
        landed_failed_exposure_by_chain[c] = n(`SELECT ${exposureSql} AS v FROM trades b WHERE ${landedFailed} AND b.chain = ?`, c);
        realized_loss_by_chain[c] = n(
            `SELECT COALESCE(SUM(CAST(COALESCE(s.amount_out, '0') AS REAL) - CAST(b.amount_in AS REAL) - CAST(COALESCE(b.gas_cost, '0') AS REAL) - CAST(COALESCE(s.gas_cost, '0') AS REAL)), 0) AS v
             FROM trades b INNER JOIN trades s ON b.token = s.token AND b.chain = s.chain AND s.action IN ('sell', 'partial_sell') AND s.timestamp >= b.timestamp
             WHERE b.action = 'buy' AND b.chain = ? AND s.timestamp >= ?
               AND (CAST(COALESCE(s.amount_out, '0') AS REAL) - CAST(b.amount_in AS REAL) - CAST(COALESCE(b.gas_cost, '0') AS REAL) - CAST(COALESCE(s.gas_cost, '0') AS REAL)) < 0`,
            c,
            0,
        );
    }
    const dex = hasColumn(db, 'trades', 'dex_name');
    const facts: R9Facts = {
        open_positions: n(`SELECT COUNT(*) AS v FROM trades WHERE status = 'pending' AND action = 'buy'`),
        exposure_total: n(`SELECT ${exposureSql} AS v FROM trades b WHERE b.status = 'pending' AND b.action = 'buy'`),
        exposure_by_chain,
        realized_loss_by_chain,
        kill_switch: hasTable(db, 'pause_state') ? db.prepare('SELECT * FROM pause_state ORDER BY id').all() : null,
        chain_state: hasTable(db, 'chain_state') ? db.prepare('SELECT * FROM chain_state ORDER BY rowid').all() : [],
        trades_rows: n('SELECT COUNT(*) AS v FROM trades'),
        missing_dex_name: dex ? n(`SELECT COUNT(*) AS v FROM trades WHERE dex_name IS NULL OR TRIM(dex_name) = ''`) : n('SELECT COUNT(*) AS v FROM trades'),
        missing_dex_name_held: dex
            ? n(`SELECT COUNT(*) AS v FROM trades WHERE (dex_name IS NULL OR TRIM(dex_name) = '') AND status = 'pending'`)
            : n(`SELECT COUNT(*) AS v FROM trades WHERE status = 'pending'`),
        exit_state_rows: hasTable(db, 'exit_state') ? n('SELECT COUNT(*) AS v FROM exit_state') : 0,
        failed_buys: n(`SELECT COUNT(*) AS v FROM trades WHERE action = 'buy' AND status = 'failed'`),
        landed_failed_buys: n(`SELECT COUNT(*) AS v FROM trades b WHERE ${landedFailed}`),
        landed_failed_exposure_total: n(`SELECT ${exposureSql} AS v FROM trades b WHERE ${landedFailed}`),
        landed_failed_exposure_by_chain,
        landed_failed_missing_dex_name: dex
            ? n(`SELECT COUNT(*) AS v FROM trades b WHERE ${landedFailed} AND (b.dex_name IS NULL OR TRIM(b.dex_name) = '')`)
            : n(`SELECT COUNT(*) AS v FROM trades b WHERE ${landedFailed}`),
        ...weiFacts(db, landedFailed),
        links: linkFacts(db),
        legacy_mainnet_rows: n(`SELECT COUNT(*) AS v FROM trades WHERE chain = 'mainnet'`),
    };
    PRE_ROWS.set(facts, captureRows(db));
    return facts;
}

/**
 * WR-56 (AUD-SCRIPTS-014): the pre-facts as db:upgrade's sequence is meant to leave them. runR9 runs
 * runUpgradeTransaction, which rewrites every trades row stamped chain 'mainnet' to 'eth' on purpose,
 * so the facts are read (R9_PRE_FACTS, which also captures the rows for the per-version assertions)
 * with that rewrite applied (normalizeLegacyMainnetRowsOn, the upgrade's own statement) inside a
 * transaction that is then rolled back: the copy is unchanged, and every by-chain value, partial-sell
 * match and loss join is the one the rewritten rows give, not a sum of two keys. `mainnetRows` is the
 * count before the fold.
 * AUD-SCRIPTS-024 (24-REVIEW.md IN-86) and AUD-SCRIPTS-025 (IN-87): `tables`, the content hashes the
 * per-version entries and the WR-55 rule compare against, are read inside the same rolled-back
 * transaction with the fold applied and, when `ownerWallet` is given and db_meta exists, the upgrade's
 * owner claim too (its own statement): the changes db:upgrade makes to existing tables on purpose
 * outside the schema steps. The caller keeps the unfolded hashes for the report.
 */
export function foldedPreFacts(db: Database.Database, ownerWallet?: string): { facts: R9Facts; mainnetRows: number; tables: TableFactsMap } {
    const mainnetRows = hasTable(db, 'trades')
        ? Number((db.prepare(`SELECT COUNT(*) AS v FROM trades WHERE chain = 'mainnet'`).get() as { v: number | bigint }).v)
        : 0;
    db.exec('BEGIN');
    try {
        if (mainnetRows > 0) normalizeLegacyMainnetRowsOn(db);
        if (ownerWallet !== undefined && hasTable(db, 'db_meta'))
            db.prepare('UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL').run(ownerWallet.toLowerCase());
        return { facts: R9_PRE_FACTS(db), mainnetRows, tables: tableFacts(db) };
    } finally {
        db.exec('ROLLBACK');
    }
}

/**
 * AUD-SCRIPTS-025: the wallet R9's upgrade claims the copy for: the copy's own owner when db_meta
 * already names one (db:upgrade run by the owning wallet finds it "already"), else R9_OWNER_WALLET.
 */
function r9OwnerWallet(db: Database.Database): { wallet: string; fixture: boolean } {
    if (hasTable(db, 'db_meta')) {
        const row = db.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null } | undefined;
        if (row && typeof row.owner_wallet === 'string') return { wallet: row.owner_wallet.toLowerCase(), fixture: false };
    }
    return { wallet: R9_OWNER_WALLET, fixture: true };
}

/** Rows and a content hash per table, as tableFacts reports them. */
export type TableFactsMap = Record<string, { rows: number; sha256: string }>;

/**
 * Per schema version, the extra assertions R9 runs when a migration passes through that version:
 * (migrated copy, pre-facts, the pre-migration table facts) -> failures. Each schema step adds its
 * entry in the commit that adds the step (24-FIX-PROTOCOL.md section 7).
 */
export const R9_ASSERTIONS: Record<number, (db: Database.Database, pre: R9Facts, preTables: TableFactsMap) => string[]> = {
    // Schema 8 (Phase 24 plan 24-06, D-08, OD-59, AUD-DB-015): the db_meta owner record. The step is
    // additive: db_meta has exactly the columns id and owner_wallet and one row, claimed by the upgrade's
    // owner claim for R9_OWNER_WALLET (the step creates the row unclaimed; db:upgrade's claim, which R9
    // runs as db:upgrade does, AUD-SCRIPTS-025, claims it for the configured wallet), and, when version 8 is the last step this run applied,
    // every table that existed before is unchanged row for row (content hash) and no other table
    // appeared. A run through later versions leaves that last check to those versions' own entries,
    // which state what they change; the generic row-count check still covers every table.
    8: (db, _pre, preTables) => {
        if (!hasTable(db, 'db_meta')) return ['the db_meta table does not exist after the version 8 step'];
        const failures: string[] = [];
        const cols = (db.prepare("SELECT name FROM pragma_table_info('db_meta') ORDER BY cid").all() as { name: string }[]).map((r) => r.name);
        if (JSON.stringify(cols) !== JSON.stringify(['id', 'owner_wallet']))
            failures.push(`db_meta has the columns ${JSON.stringify(cols)}, not ["id","owner_wallet"]`);
        const rows = db.prepare('SELECT id, owner_wallet FROM db_meta ORDER BY rowid').all();
        if (JSON.stringify(rows) !== JSON.stringify([{ id: 1, owner_wallet: R9_OWNER_WALLET }]))
            failures.push(`db_meta holds ${JSON.stringify(rows)}, not one owner row claimed for the R9 fixture wallet (the claim db:upgrade makes)`);
        if (Number(db.pragma('user_version', { simple: true })) === 8) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                if (t === 'db_meta') continue;
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 8 step`);
            }
            for (const t of Object.keys(post)) if (t !== 'db_meta' && !(t in preTables)) failures.push(`table ${t} appeared across the version 8 step`);
        }
        return failures;
    },
    // Schema 9 (Phase 24 plan 24-09 Task 6, D-23, OD-64, OD-58, AUD-DB-003): the status lifecycle.
    // Always: trades has close_kind, and every row's close_kind is NULL (the step writes no row), and
    // no landed buy row (one with an exit_state row) is still 'failed'. Also always, whenever 9 is in
    // the range (WR-55, AUD-SCRIPTS-013: nothing after 9 changes a status, and no step adds or removes
    // a trades or exit_state row), the counts are exactly the pre-migration ones with the landed failed
    // buys counted open: open positions + the landed failed buys, held rows with no dex_name + theirs,
    // failed buys - them, no landed failed buy left, and trades rows, rows with no dex_name and
    // exit_state rows equal. When version 9 is the last step this run applied, the native-unit values
    // are checked too: exposure + their exposure (total and by chain) and the realized loss equal (it
    // reads no status). A run through version 10 leaves those to R9_ASSERTIONS[10], which states them
    // in wei.
    9: (db, pre) => {
        const failures: string[] = [];
        if (!hasColumn(db, 'trades', 'close_kind')) return ['trades has no close_kind column after the version 9 step'];
        const withKind = Number((db.prepare('SELECT COUNT(*) AS v FROM trades WHERE close_kind IS NOT NULL').get() as { v: number | bigint }).v);
        if (withKind !== 0) failures.push(`${withKind} trades row(s) have a close_kind after the version 9 step, which writes none`);
        const stillFailed = (
            db
                .prepare(
                    `SELECT b.id FROM trades b WHERE b.action = 'buy' AND b.status = 'failed' AND EXISTS (SELECT 1 FROM exit_state e WHERE e.trade_id = b.id) ORDER BY b.id`,
                )
                .all() as { id: number }[]
        ).map((r) => r.id);
        if (stillFailed.length) failures.push(`landed buy row(s) ${stillFailed.join(', ')} are still 'failed' after the version 9 step`);
        const post = R9_PRE_FACTS(db);
        if (post.open_positions !== pre.open_positions + pre.landed_failed_buys)
            failures.push(`open positions ${post.open_positions}, expected ${pre.open_positions} + ${pre.landed_failed_buys} landed failed buys`);
        if (post.missing_dex_name_held !== pre.missing_dex_name_held + pre.landed_failed_missing_dex_name)
            failures.push(
                `held rows with no dex_name ${post.missing_dex_name_held}, expected ${pre.missing_dex_name_held} + ${pre.landed_failed_missing_dex_name}`,
            );
        if (post.failed_buys !== pre.failed_buys - pre.landed_failed_buys)
            failures.push(`failed buys ${post.failed_buys}, expected ${pre.failed_buys} - ${pre.landed_failed_buys}`);
        for (const k of ['trades_rows', 'missing_dex_name', 'exit_state_rows'] as const)
            if (post[k] !== pre[k]) failures.push(`${k} ${post[k]} after the version 9 step, ${pre[k]} before`);
        if (post.landed_failed_buys !== 0) failures.push('landed failed buys remain after the version 9 step');
        // AUD-SCRIPTS-023 (24-REVIEW.md WR-101): row by row, from the rows captured before the migration
        // (nothing after version 9 changes a status): a 'failed' buy with an exit_state row is 'pending',
        // every other row keeps its status. Counts alone pass a swap of two rows' statuses.
        const captured = PRE_ROWS.get(pre);
        if (!captured) {
            failures.push('the pre-migration rows were not captured');
        } else {
            const statusById = new Map(
                (db.prepare('SELECT id, status FROM trades').all() as { id: number | bigint; status: unknown }[]).map((r) => [Number(r.id), r.status]),
            );
            const wrong: string[] = [];
            for (const r of captured.trades) {
                const id = Number(r.id);
                const want = r.action === 'buy' && r.status === 'failed' && captured.exitOriginal.has(id) ? 'pending' : r.status;
                const got = statusById.get(id);
                if (got !== want) wrong.push(`${id} (${JSON.stringify(got)}, expected ${JSON.stringify(want)})`);
            }
            if (wrong.length) failures.push(`trades row(s) ${wrong.join(', ')} have a status other than the version 9 rule gives`);
        }
        if (Number(db.pragma('user_version', { simple: true })) === 9) {
            const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
            if (!near(post.exposure_total, pre.exposure_total + pre.landed_failed_exposure_total))
                failures.push(`exposure ${post.exposure_total}, expected ${pre.exposure_total} + ${pre.landed_failed_exposure_total}`);
            for (const c of new Set([...Object.keys(pre.exposure_by_chain), ...Object.keys(post.exposure_by_chain)])) {
                const want = (pre.exposure_by_chain[c] ?? 0) + (pre.landed_failed_exposure_by_chain[c] ?? 0);
                if (!near(post.exposure_by_chain[c] ?? 0, want)) failures.push(`exposure on ${c} ${post.exposure_by_chain[c] ?? 0}, expected ${want}`);
            }
            if (JSON.stringify(post.realized_loss_by_chain) !== JSON.stringify(pre.realized_loss_by_chain))
                failures.push('the realized loss changed across the version 9 step');
            if (post.landed_failed_exposure_total !== 0) failures.push('landed failed exposure remains after the version 9 step');
        }
        return failures;
    },
    // Schema 10 (Phase 24 plan 24-09 Task 8, D-21, OD-58, AUD-DB-002): every stored native amount in
    // wei. Always: every buy row's amount_in is an integer string, no amount the version's rule cannot
    // read, every sell-side row's amount_in, amount_out and gas_cost byte-identical to before (they
    // were already wei / token base units), and the wei exposure and realized loss equal the
    // pre-migration values computed with the OLD semantics converted by hand (each buy amount x 10^18,
    // parseEther), plus, for exposure, the landed failed buys a version 9 step in the same run counts
    // open (0 when the copy was already at version 9). Kill switch and row counts: the generic checks.
    10: (db, pre) => {
        const failures: string[] = [];
        const notInteger = (
            db.prepare("SELECT id, amount_in FROM trades WHERE action IN ('buy', 'fail') AND amount_in IS NOT NULL ORDER BY id").all() as {
                id: number;
                amount_in: string;
            }[]
        )
            .filter((r) => !INTEGER_TEXT.test(r.amount_in))
            .map((r) => r.id);
        if (notInteger.length) failures.push(`buy row(s) ${notInteger.join(', ')} have an amount_in that is not a wei integer after the version 10 step`);
        const post = R9_PRE_FACTS(db);
        if (pre.unreadable_amount_rows.length)
            failures.push(`row(s) ${pre.unreadable_amount_rows.join(', ')} held an amount the pre-version-10 rule cannot read`);
        if (post.unreadable_amount_rows.length)
            failures.push(`row(s) ${post.unreadable_amount_rows.join(', ')} hold an amount that is not a wei integer after the version 10 step`);
        if (post.sell_side_amounts_sha256 !== pre.sell_side_amounts_sha256)
            failures.push('a sell-side row amount (amount_in, amount_out or gas_cost) changed across the version 10 step');
        const wantTotal = BigInt(pre.wei_exposure_total) + BigInt(pre.landed_failed_wei_exposure_total);
        if (BigInt(post.wei_exposure_total) !== wantTotal)
            failures.push(
                `wei exposure ${post.wei_exposure_total}, expected ${pre.wei_exposure_total} + ${pre.landed_failed_wei_exposure_total} (the pre-migration values converted by hand)`,
            );
        for (const c of new Set([
            ...Object.keys(pre.wei_exposure_by_chain),
            ...Object.keys(pre.landed_failed_wei_exposure_by_chain),
            ...Object.keys(post.wei_exposure_by_chain),
        ])) {
            const want = BigInt(pre.wei_exposure_by_chain[c] ?? '0') + BigInt(pre.landed_failed_wei_exposure_by_chain[c] ?? '0');
            if (BigInt(post.wei_exposure_by_chain[c] ?? '0') !== want)
                failures.push(`wei exposure on ${c} ${post.wei_exposure_by_chain[c] ?? '0'}, expected ${want}`);
        }
        if (JSON.stringify(post.wei_realized_loss_by_chain) !== JSON.stringify(pre.wei_realized_loss_by_chain))
            failures.push(
                `wei realized loss ${JSON.stringify(post.wei_realized_loss_by_chain)}, expected ${JSON.stringify(pre.wei_realized_loss_by_chain)} (the pre-migration values converted by hand)`,
            );
        // AUD-SCRIPTS-023 (24-REVIEW.md WR-101): row by row, from the rows captured before the migration:
        // every buy and fail row's amount_in is parseEther of its old native text when the copy was below
        // version 10 (NULL stays NULL), byte-identical otherwise. The sums above cover only pending buys
        // and losing sell pairs, so a sold profitable buy's amount is judged only here.
        const captured = PRE_ROWS.get(pre);
        if (!captured) {
            failures.push('the pre-migration rows were not captured');
        } else {
            const amountById = new Map(
                (db.prepare('SELECT id, amount_in FROM trades').all() as { id: number | bigint; amount_in: unknown }[]).map((r) => [Number(r.id), r.amount_in]),
            );
            const wrong: string[] = [];
            for (const r of captured.trades) {
                if (r.action !== 'buy' && r.action !== 'fail') continue;
                const id = Number(r.id);
                let want: unknown;
                if (r.amount_in === null || r.amount_in === undefined) want = null;
                else if (captured.version >= 10) want = r.amount_in;
                else {
                    try {
                        want = ethers.parseEther(cellText(r.amount_in)).toString();
                    } catch {
                        continue; // an amount the rule cannot read is reported above (unreadable_amount_rows)
                    }
                }
                const got = amountById.get(id);
                if (got !== want) wrong.push(`${id} (${JSON.stringify(got)}, expected ${JSON.stringify(want)})`);
            }
            if (wrong.length) failures.push(`buy row(s) ${wrong.join(', ')} have an amount_in other than parseEther of the pre-version-10 amount`);
        }
        return failures;
    },
    // Schema 11 (Phase 24 plan 24-09 Task 9, D-21, OD-58, AUD-DB-013): buy gas, position totals and buy
    // links. The backfill rule is recomputed here in TypeScript from the rows captured before the
    // migration (PRE_ROWS), never trusting the step's SQL: every sell-side row's buy_trade_id must be
    // its pre-migration link when it had one, else the latest LANDED buy of the same token and chain
    // with a lower id than the sell and a timestamp at or before it (ties: the highest id), and a sell
    // is never linked to a 'failed' buy; every landed buy's position_token_units must be its old value,
    // else its exit_state.original_token_amount, else the sum of its linked sell-side rows' amount_in
    // (all integer text), else NULL; a 'failed' buy keeps NULL. Each buy's landed status is read from
    // the migrated copy's status column, the status this version's input saw: the pre-facts are taken
    // before migrateSchema runs every pending version in one pass, so they predate the version 9 step,
    // which moves landed 'failed' rows to 'pending' (D-23; nothing after it changes a status). Every
    // pre-existing column of every row is byte-identical (except status and amount_in when the run
    // also passed through versions 9 and 10, whose entries judge them), and buy_gas_wei is NULL on
    // every row the copy had. When the copy was already at version 10, the risk facts (computed with
    // the pre-version-11 formulas) are unchanged too.
    11: (db, pre) => {
        for (const c of ['buy_gas_wei', 'position_token_units', 'buy_trade_id'])
            if (!hasColumn(db, 'trades', c)) return [`trades has no ${c} column after the version 11 step`];
        const captured = PRE_ROWS.get(pre);
        if (!captured) return ['the pre-migration rows were not captured'];
        const failures: string[] = [];
        const post = db.prepare('SELECT * FROM trades ORDER BY id').all() as Record<string, unknown>[];
        const postById = new Map(post.map((r) => [Number(r.id), r]));
        const statusOf = (id: number) => postById.get(id)?.status;
        const sellSide = (r: Record<string, unknown>) => r.action === 'sell' || r.action === 'partial_sell';
        const buys = captured.trades.filter((r) => r.action === 'buy');
        const expectedLink = new Map<number, number | null>();
        for (const s of captured.trades.filter(sellSide)) {
            const id = Number(s.id);
            let want: number | null = s.buy_trade_id === undefined || s.buy_trade_id === null ? null : Number(s.buy_trade_id);
            if (want === null) {
                const candidates = buys
                    .filter(
                        (b) =>
                            String(b.token).toLowerCase() === String(s.token).toLowerCase() &&
                            b.chain === s.chain &&
                            Number(b.id) < id &&
                            Number(b.timestamp) <= Number(s.timestamp) &&
                            statusOf(Number(b.id)) !== 'failed',
                    )
                    .sort((a, b) => Number(b.timestamp) - Number(a.timestamp) || Number(b.id) - Number(a.id));
                want = candidates.length ? Number(must(candidates[0], 'the latest candidate buy').id) : null;
            }
            expectedLink.set(id, want);
            const got = postById.get(id)?.buy_trade_id ?? null;
            if (got !== want) failures.push(`sell-side row ${id}: buy_trade_id ${cellText(got)}, expected ${String(want)}`);
            if (got !== null && statusOf(Number(got)) === 'failed') failures.push(`sell-side row ${id} is linked to failed buy ${cellText(got)}`);
        }
        for (const b of buys) {
            const id = Number(b.id);
            let want: string | null = b.position_token_units === undefined || b.position_token_units === null ? null : cellText(b.position_token_units);
            if (want === null && statusOf(id) !== 'failed') {
                const original = captured.exitOriginal.get(id);
                if (original !== undefined && INTEGER_TEXT.test(original) && BigInt(original) > 0n) {
                    want = original;
                } else {
                    const sold = captured.trades.filter((s) => sellSide(s) && expectedLink.get(Number(s.id)) === id && s.amount_in !== null);
                    if (sold.length && sold.every((s) => INTEGER_TEXT.test(String(s.amount_in)))) {
                        const sum = sold.reduce((a, s) => a + BigInt(String(s.amount_in)), 0n);
                        if (sum > 0n) want = sum.toString();
                    }
                }
            }
            const got = postById.get(id)?.position_token_units ?? null;
            if (got !== want) failures.push(`buy row ${id}: position_token_units ${cellText(got)}, expected ${String(want)}`);
        }
        // The three version 11 columns are judged by the recompute above (a copy built at the current
        // schema and set back to an older user_version already has them, NULL).
        const ownedEarlier = new Set(
            captured.version < 10
                ? ['status', 'amount_in', 'buy_gas_wei', 'position_token_units', 'buy_trade_id']
                : ['buy_gas_wei', 'position_token_units', 'buy_trade_id'],
        );
        for (const r of captured.trades) {
            const p = postById.get(Number(r.id));
            if (!p) {
                failures.push(`trades row ${cellText(r.id)} is missing after the version 11 step`);
                continue;
            }
            for (const [k, v] of Object.entries(r))
                if (!ownedEarlier.has(k) && p[k] !== v) failures.push(`trades row ${cellText(r.id)}: column ${k} changed across the version 11 step`);
            if ((r.buy_gas_wei === undefined || r.buy_gas_wei === null) && p.buy_gas_wei !== null)
                failures.push(`trades row ${cellText(r.id)}: buy_gas_wei ${cellText(p.buy_gas_wei)} after the version 11 step, which records no gas`);
        }
        if (captured.version >= 10) {
            const after = R9_PRE_FACTS(db);
            const strip = (f: R9Facts) => JSON.stringify({ ...f, links: undefined, kill_switch: undefined, chain_state: undefined });
            if (strip(after) !== strip(pre)) failures.push('the risk facts (pre-version-11 formulas) changed across the version 11 step');
        }
        return failures;
    },
    // Schema 12 (Phase 24 plan 24-10 Task 2, D-12, OD-18, OD-27): the write-ahead buy intents table. The
    // step is additive: buy_intents exists with exactly its version 12 columns and holds no row (the step
    // writes none; the bot inserts an intent only inside a buy), and, when version 12 is the only step this
    // run applied (the copy was at version 11), every table that existed before is unchanged row for row
    // (content hash) and no other table appeared. A run through earlier versions leaves those tables to
    // the earlier versions' entries, which state what they change; the generic row-count check still
    // covers every table.
    12: (db, pre, preTables) => {
        if (!hasTable(db, 'buy_intents')) return ['the buy_intents table does not exist after the version 12 step'];
        const failures: string[] = [];
        const cols = (db.prepare("SELECT name FROM pragma_table_info('buy_intents') ORDER BY cid").all() as { name: string }[]).map((r) => r.name);
        if (JSON.stringify(cols) !== JSON.stringify(BUY_INTENT_COLUMNS))
            failures.push(`buy_intents has the columns ${JSON.stringify(cols)}, not ${JSON.stringify(BUY_INTENT_COLUMNS)}`);
        const rows = Number((db.prepare('SELECT COUNT(*) AS v FROM buy_intents').get() as { v: number | bigint }).v);
        if (rows !== 0) failures.push(`buy_intents holds ${rows} row(s) after the version 12 step, which writes none`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration version was not captured'];
        if (captured.version === 11) {
            // A run through version 13 (the exit_state rebuild, D-29, D-30) changes exit_state on purpose;
            // R9_ASSERTIONS[13] states that change row for row.
            const through13 = Number(db.pragma('user_version', { simple: true })) >= 13;
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                if (t === 'buy_intents' || (through13 && t === 'exit_state')) continue;
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 12 step`);
            }
            for (const t of Object.keys(post))
                if (t !== 'buy_intents' && !(t in preTables) && !laterStepTable(db, t)) failures.push(`table ${t} appeared across the version 12 step`);
        }
        return failures;
    },
    // Schema 13 (Phase 24 plan 24-17 Task 1, D-29, D-30, OD-35, OD-36): the exit_state rebuild. Always:
    // exit_state has exactly the version 13 columns in order; entry_price and high_water_mark are
    // nullable and the other copied columns keep their NOT NULL; every exit_state row that existed
    // before the migration is present with every value it had (the columns that existed then) and the
    // three new columns NULL; no row has a NULL entry_price or high_water_mark (the step copies, it
    // never writes NULL); the rows with no probe data or sell tax are reported (exit_state_probe). When
    // the copy was at version 12, every other table is unchanged row for row and no table appeared.
    13: (db, pre, preTables) => {
        if (!hasTable(db, 'exit_state')) return ['the exit_state table does not exist after the version 13 step'];
        const failures: string[] = [];
        const info = db.prepare(`SELECT name, "notnull" AS nn FROM pragma_table_info('exit_state') ORDER BY cid`).all() as { name: string; nn: number }[];
        // A run through version 14 (tier targets, D-36) adds its two columns after these; R9_ASSERTIONS[14]
        // states them.
        const through14 = Number(db.pragma('user_version', { simple: true })) >= 14;
        const cols = info.map((r) => r.name).slice(0, through14 ? EXIT_STATE_V13_COLUMNS.length : undefined);
        if (JSON.stringify(cols) !== JSON.stringify(EXIT_STATE_V13_COLUMNS))
            failures.push(`exit_state has the columns ${JSON.stringify(cols)}, not ${JSON.stringify(EXIT_STATE_V13_COLUMNS)}`);
        const nullable = new Set(['entry_price', 'high_water_mark', 'exit_status', ...EXIT_STATE_V13_NEW]);
        for (const c of info) {
            if (c.name === 'trade_id' || (through14 && EXIT_STATE_V14_NEW.includes(c.name))) continue;
            const want = nullable.has(c.name) ? 0 : 1;
            if (c.nn !== want) failures.push(`exit_state.${c.name} has notnull ${c.nn}, expected ${want}`);
        }
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration rows were not captured'];
        const after = db.prepare('SELECT * FROM exit_state ORDER BY trade_id').all() as Record<string, unknown>[];
        if (after.length !== captured.exitRows.length)
            failures.push(`exit_state holds ${after.length} rows after the version 13 step, ${captured.exitRows.length} before`);
        const byId = new Map(after.map((r) => [Number(r.trade_id), r]));
        for (const old of captured.exitRows) {
            const now = byId.get(Number(old.trade_id));
            if (!now) {
                failures.push(`exit_state row ${String(old.trade_id)} is missing after the version 13 step`);
                continue;
            }
            for (const [k, v] of Object.entries(old))
                if (now[k] !== v && !(through14 && k === 'tiers_legacy'))
                    failures.push(
                        `exit_state row ${String(old.trade_id)} column ${k} is ${JSON.stringify(now[k])} after the version 13 step, ${JSON.stringify(v)} before`,
                    );
            for (const k of EXIT_STATE_V13_NEW)
                if (!(k in old) && now[k] !== null)
                    failures.push(`exit_state row ${String(old.trade_id)} column ${k} is ${JSON.stringify(now[k])}, expected NULL for a copied row`);
        }
        if (captured.version < 13) {
            const nullBaseline = Number(
                (db.prepare('SELECT COUNT(*) AS v FROM exit_state WHERE entry_price IS NULL OR high_water_mark IS NULL').get() as { v: number | bigint }).v,
            );
            if (nullBaseline !== 0)
                failures.push(
                    `${nullBaseline} exit_state row(s) have a NULL entry_price or high_water_mark after the version 13 step, which copies every value`,
                );
        }
        if (captured.version === 12) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                if (t === 'exit_state') continue;
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 13 step`);
            }
            for (const t of Object.keys(post)) if (!(t in preTables) && !laterStepTable(db, t)) failures.push(`table ${t} appeared across the version 13 step`);
        }
        return failures;
    },
    // Schema 14 (Phase 24 plan 24-17 Task 9, D-36, OD-42, AUD-EXIT-025): completed partial-sell tiers by
    // target value. Always: exit_state has the version 13 columns then partial_tiers_completed_targets
    // (nullable) and tiers_legacy (NOT NULL, default 0); every exit_state row that existed before is present
    // with every value it had, its legacy index list byte for byte, partial_tiers_completed_targets NULL
    // (no target was ever stored) and tiers_legacy 1 exactly when its legacy list is not '[]'; the flagged
    // rows (and how many are still held) are reported (tiers_legacy). When the copy was at version 13, every
    // other table is unchanged row for row and no table appeared.
    14: (db, pre, preTables) => {
        if (!hasTable(db, 'exit_state')) return ['the exit_state table does not exist after the version 14 step'];
        const failures: string[] = [];
        const info = db.prepare(`SELECT name, "notnull" AS nn, dflt_value AS d FROM pragma_table_info('exit_state') ORDER BY cid`).all() as {
            name: string;
            nn: number;
            d: string | null;
        }[];
        const cols = info.map((r) => r.name);
        const want = [...EXIT_STATE_V13_COLUMNS, ...EXIT_STATE_V14_NEW];
        if (JSON.stringify(cols) !== JSON.stringify(want)) failures.push(`exit_state has the columns ${JSON.stringify(cols)}, not ${JSON.stringify(want)}`);
        const targetsCol = info.find((r) => r.name === 'partial_tiers_completed_targets');
        if (targetsCol && targetsCol.nn !== 0) failures.push('exit_state.partial_tiers_completed_targets is NOT NULL, expected nullable');
        const legacyCol = info.find((r) => r.name === 'tiers_legacy');
        if (legacyCol && (legacyCol.nn !== 1 || legacyCol.d !== '0'))
            failures.push(`exit_state.tiers_legacy has notnull ${legacyCol.nn} default ${String(legacyCol.d)}, expected NOT NULL default 0`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration rows were not captured'];
        if (captured.version < 14) {
            const after = db.prepare('SELECT * FROM exit_state ORDER BY trade_id').all() as Record<string, unknown>[];
            if (after.length !== captured.exitRows.length)
                failures.push(`exit_state holds ${after.length} rows after the version 14 step, ${captured.exitRows.length} before`);
            const byId = new Map(after.map((r) => [Number(r.trade_id), r]));
            for (const old of captured.exitRows) {
                const now = byId.get(Number(old.trade_id));
                if (!now) {
                    failures.push(`exit_state row ${String(old.trade_id)} is missing after the version 14 step`);
                    continue;
                }
                // Columns the version 13 step added on this same run are R9_ASSERTIONS[13]'s; every value the
                // row had before this run is compared (the legacy list byte for byte).
                for (const [k, v] of Object.entries(old))
                    if (now[k] !== v)
                        failures.push(
                            `exit_state row ${String(old.trade_id)} column ${k} is ${JSON.stringify(now[k])} after the version 14 step, ${JSON.stringify(v)} before`,
                        );
                if (now.partial_tiers_completed_targets !== null)
                    failures.push(
                        `exit_state row ${String(old.trade_id)} has partial_tiers_completed_targets ${JSON.stringify(now.partial_tiers_completed_targets)}, expected NULL for a copied row`,
                    );
                const legacy = cellText(old.partial_tiers_completed ?? '[]').trim() !== '[]';
                if (Number(now.tiers_legacy) !== (legacy ? 1 : 0))
                    failures.push(
                        `exit_state row ${String(old.trade_id)} has tiers_legacy ${String(now.tiers_legacy)}, expected ${legacy ? 1 : 0} for the legacy list ${JSON.stringify(old.partial_tiers_completed)}`,
                    );
            }
        }
        if (captured.version === 13) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                if (t === 'exit_state') continue;
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 14 step`);
            }
            for (const t of Object.keys(post)) if (!(t in preTables) && !laterStepTable(db, t)) failures.push(`table ${t} appeared across the version 14 step`);
        }
        return failures;
    },
    // Schema 15 (Phase 24 plan 24-17 Task 10, D-36, OD-42, AUD-EXIT-017): the exit attempts table. The step is
    // additive: exit_attempts exists with exactly its version 15 columns, its kind and state CHECKs and its
    // one-of trade_id / intent_id CHECK, and holds no row (the step writes none; the bot inserts an attempt only
    // when an exit signs). When version 15 is the only step this run applied (the copy was at version 14), every
    // table that existed before is unchanged row for row and no other table appeared; a run through earlier
    // versions leaves those tables to their own entries.
    15: (db, pre, preTables) => {
        if (!hasTable(db, 'exit_attempts')) return ['the exit_attempts table does not exist after the version 15 step'];
        const failures: string[] = [];
        const cols = (db.prepare("SELECT name FROM pragma_table_info('exit_attempts') ORDER BY cid").all() as { name: string }[]).map((r) => r.name);
        if (JSON.stringify(cols) !== JSON.stringify(EXIT_ATTEMPT_COLUMNS))
            failures.push(`exit_attempts has the columns ${JSON.stringify(cols)}, not ${JSON.stringify(EXIT_ATTEMPT_COLUMNS)}`);
        const sql = String(
            (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'exit_attempts'").get() as { sql: string | null }).sql,
        ).replace(/\s+/g, ' ');
        for (const want of [
            "CHECK(kind IN ('full', 'partial', 'fallback', 'antirug'))",
            'CHECK((trade_id IS NULL) <> (intent_id IS NULL))',
            'REFERENCES trades(id)',
            'REFERENCES buy_intents(id)',
        ]) {
            if (!sql.includes(want)) failures.push(`exit_attempts is missing ${want}`);
        }
        const rows = Number((db.prepare('SELECT COUNT(*) AS v FROM exit_attempts').get() as { v: number | bigint }).v);
        if (rows !== 0) failures.push(`exit_attempts holds ${rows} row(s) after the version 15 step, which writes none`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration version was not captured'];
        if (captured.version === 14) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 15 step`);
            }
            for (const t of Object.keys(post))
                if (t !== 'exit_attempts' && !(t in preTables) && !laterStepTable(db, t)) failures.push(`table ${t} appeared across the version 15 step`);
        }
        return failures;
    },
    // Schema 16 (Phase 24 plan 24-19 Task 9, D-43, OD-50, AUD-ANTIRUG-010): the anti-rug circuit breaker state table.
    // The step is additive: antirug_breaker exists with exactly its version 16 columns (chain the primary key,
    // events_json NOT NULL DEFAULT '[]') and holds no row (no trip at migration: the step writes none; the bot writes
    // a chain's row only when its breaker trips). When version 16 is the only step this run applied (the copy was at
    // version 15), every table that existed before is unchanged row for row and no other table appeared; a run
    // through earlier versions leaves those tables to their own entries.
    16: (db, pre, preTables) => {
        if (!hasTable(db, 'antirug_breaker')) return ['the antirug_breaker table does not exist after the version 16 step'];
        const failures: string[] = [];
        const cols = db.prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('antirug_breaker') ORDER BY cid`).all() as {
            name: string;
            type: string;
            nn: number;
            d: string | null;
            pk: number;
        }[];
        const got = JSON.stringify(cols.map((c) => [c.name, c.type, c.nn, c.d, c.pk]));
        if (got !== JSON.stringify(ANTIRUG_BREAKER_COLUMNS))
            failures.push(`antirug_breaker has the columns ${got}, not ${JSON.stringify(ANTIRUG_BREAKER_COLUMNS)}`);
        const rows = Number((db.prepare('SELECT COUNT(*) AS v FROM antirug_breaker').get() as { v: number | bigint }).v);
        if (rows !== 0) failures.push(`antirug_breaker holds ${rows} row(s) after the version 16 step, which records no trip`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration version was not captured'];
        if (captured.version === 15) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 16 step`);
            }
            for (const t of Object.keys(post))
                if (t !== 'antirug_breaker' && !(t in preTables) && !laterStepTable(db, t)) failures.push(`table ${t} appeared across the version 16 step`);
        }
        return failures;
    },
    // Schema 17 (Phase 24 plan 24-19 Task 10, D-45, OD-67, AUD-DASH-003): the anti-rug dry-run evidence table.
    // The step is additive: antirug_dryrun_events exists with exactly its version 17 columns and its three indexes
    // (newest-first listing per chain, pending outcomes, one row per chain and rug event), and holds no row (no
    // detection at migration: the bot writes a row only at a dry-run detection). When version 17 is the only step
    // this run applied (the copy was at version 16), every table that existed before is unchanged row for row and
    // no other table appeared; a run through earlier versions leaves those tables to their own entries.
    17: (db, pre, preTables) => {
        if (!hasTable(db, 'antirug_dryrun_events')) return ['the antirug_dryrun_events table does not exist after the version 17 step'];
        const failures: string[] = [];
        const cols = db
            .prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('antirug_dryrun_events') ORDER BY cid`)
            .all() as { name: string; type: string; nn: number; d: string | null; pk: number }[];
        const got = JSON.stringify(cols.map((c) => [c.name, c.type, c.nn, c.d, c.pk]));
        if (got !== JSON.stringify(ANTIRUG_DRYRUN_COLUMNS))
            failures.push(`antirug_dryrun_events has the columns ${got}, not ${JSON.stringify(ANTIRUG_DRYRUN_COLUMNS)}`);
        const indexes = (
            db
                .prepare(
                    `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'antirug_dryrun_events' AND name NOT LIKE 'sqlite_autoindex_%' ORDER BY name`,
                )
                .all() as { name: string }[]
        ).map((r) => r.name);
        if (JSON.stringify(indexes) !== JSON.stringify(ANTIRUG_DRYRUN_INDEXES))
            failures.push(`antirug_dryrun_events has the indexes ${JSON.stringify(indexes)}, not ${JSON.stringify(ANTIRUG_DRYRUN_INDEXES)}`);
        const rows = Number((db.prepare('SELECT COUNT(*) AS v FROM antirug_dryrun_events').get() as { v: number | bigint }).v);
        if (rows !== 0) failures.push(`antirug_dryrun_events holds ${rows} row(s) after the version 17 step, which records no detection`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration version was not captured'];
        if (captured.version === 16) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 17 step`);
            }
            for (const t of Object.keys(post))
                if (t !== 'antirug_dryrun_events' && !(t in preTables) && !laterStepTable(db, t))
                    failures.push(`table ${t} appeared across the version 17 step`);
        }
        return failures;
    },
    // Schema 18 (Phase 24 plan 24-28 Task 4, D-259, AUD-API-028): each chain's dashboard Stop, saved. The step is
    // additive: chain_stop exists with exactly its version 18 columns (chain the primary key, stopped_at INTEGER NOT
    // NULL) and holds no row (no chain is stopped by the migration: the bot writes a chain's row only when the operator
    // presses Stop). When version 18 is the only step this run applied (the copy was at version 17), every table that
    // existed before is unchanged row for row and no other table appeared; a run through earlier versions leaves those
    // tables to their own entries.
    18: (db, pre, preTables) => {
        if (!hasTable(db, 'chain_stop')) return ['the chain_stop table does not exist after the version 18 step'];
        const failures: string[] = [];
        const cols = db.prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('chain_stop') ORDER BY cid`).all() as {
            name: string;
            type: string;
            nn: number;
            d: string | null;
            pk: number;
        }[];
        const got = JSON.stringify(cols.map((c) => [c.name, c.type, c.nn, c.d, c.pk]));
        if (got !== JSON.stringify(CHAIN_STOP_COLUMNS)) failures.push(`chain_stop has the columns ${got}, not ${JSON.stringify(CHAIN_STOP_COLUMNS)}`);
        const rows = Number((db.prepare('SELECT COUNT(*) AS v FROM chain_stop').get() as { v: number | bigint }).v);
        if (rows !== 0) failures.push(`chain_stop holds ${rows} row(s) after the version 18 step, which stops no chain`);
        const captured = PRE_ROWS.get(pre);
        if (!captured) return [...failures, 'the pre-migration version was not captured'];
        if (captured.version === 17) {
            const post = tableFacts(db);
            for (const [t, a] of Object.entries(preTables)) {
                const b = post[t];
                if (!b || b.rows !== a.rows || b.sha256 !== a.sha256) failures.push(`table ${t} changed across the version 18 step`);
            }
            for (const t of Object.keys(post)) if (t !== 'chain_stop' && !(t in preTables)) failures.push(`table ${t} appeared across the version 18 step`);
        }
        return failures;
    },
};

/** The chain_stop columns of schema version 18, in order: [name, type, notnull, default, pk] (R9_ASSERTIONS[18]). */
const CHAIN_STOP_COLUMNS = [
    ['chain', 'TEXT', 0, null, 1],
    ['stopped_at', 'INTEGER', 1, null, 0],
];

/** The antirug_dryrun_events columns of schema version 17, in order: [name, type, notnull, default, pk] (R9_ASSERTIONS[17]). */
const ANTIRUG_DRYRUN_COLUMNS = [
    ['id', 'INTEGER', 0, null, 1],
    ['chain', 'TEXT', 1, null, 0],
    ['token', 'TEXT', 1, null, 0],
    ['pool', 'TEXT', 0, null, 0],
    ['block', 'INTEGER', 0, null, 0],
    ['detected_at', 'INTEGER', 1, null, 0],
    ['signals_json', 'TEXT', 1, null, 0],
    ['verdict', 'TEXT', 1, null, 0],
    ['trade_id', 'INTEGER', 0, null, 0],
    ['price_at_detection', 'TEXT', 0, null, 0],
    ['outcome_json', 'TEXT', 0, null, 0],
    ['outcome_at', 'INTEGER', 0, null, 0],
    ['rug_event_id', 'TEXT', 0, null, 0],
    ['dex_name', 'TEXT', 0, null, 0],
    ['fee_tier', 'INTEGER', 0, null, 0],
    ['probe_amount_raw', 'TEXT', 0, null, 0],
    ['token_decimals', 'INTEGER', 0, null, 0],
];

/** The antirug_dryrun_events indexes of schema version 17, by name (R9_ASSERTIONS[17]). */
const ANTIRUG_DRYRUN_INDEXES = ['idx_antirug_dryrun_chain_detected', 'idx_antirug_dryrun_pending', 'idx_antirug_dryrun_rug_event'];

/** The antirug_breaker columns of schema version 16, in order: [name, type, notnull, default, pk] (R9_ASSERTIONS[16]). */
const ANTIRUG_BREAKER_COLUMNS = [
    ['chain', 'TEXT', 0, null, 1],
    ['tripped_at', 'INTEGER', 0, null, 0],
    ['reset_at', 'INTEGER', 0, null, 0],
    ['events_json', 'TEXT', 1, "'[]'", 0],
];

/** The exit_attempts columns of schema version 15, in order (R9_ASSERTIONS[15]). */
const EXIT_ATTEMPT_COLUMNS = [
    'id',
    'trade_id',
    'intent_id',
    'kind',
    'tier_target',
    'amount_raw',
    'nonce',
    'signed_hashes',
    'state',
    'created_block',
    'created_at',
    'resolved_at',
    'outcome_json',
];

/** A table a later schema step creates on this same run (its own R9_ASSERTIONS entry states it). */
function laterStepTable(db: Database.Database, table: string): boolean {
    const v = Number(db.pragma('user_version', { simple: true }));
    return (
        (table === 'exit_attempts' && v >= 15) ||
        (table === 'antirug_breaker' && v >= 16) ||
        (table === 'antirug_dryrun_events' && v >= 17) ||
        (table === 'chain_stop' && v >= 18)
    );
}

/** The exit_state columns of schema version 13, in order (R9_ASSERTIONS[13]). */
const EXIT_STATE_V13_COLUMNS = [
    'trade_id',
    'entry_price',
    'high_water_mark',
    'trailing_activated',
    'partial_tiers_completed',
    'original_token_amount',
    'urgency_start_ts',
    'volatility_samples',
    'exit_failure_count',
    'exit_status',
    'probe_amount_raw',
    'token_decimals',
    'sell_tax_bps',
];

/** The columns schema version 13 adds to exit_state (NULL on every row the step copies). */
const EXIT_STATE_V13_NEW = ['probe_amount_raw', 'token_decimals', 'sell_tax_bps'];

/** The columns schema version 14 adds to exit_state (D-36, R9_ASSERTIONS[14]), after the version 13 ones. */
const EXIT_STATE_V14_NEW = ['partial_tiers_completed_targets', 'tiers_legacy'];

/**
 * Schema 14 (D-36, AUD-EXIT-025): the exit_state rows flagged tiers_legacy (a pre-upgrade completed-tier
 * index list that cannot be matched to targets; their partial-tier sells are suspended until they close)
 * and how many of them are still held (their buy row pending). Null before version 14.
 */
export function tiersLegacyFacts(db: Database.Database): { tiers_legacy_rows: number; tiers_legacy_held: number } | null {
    if (!hasColumn(db, 'exit_state', 'tiers_legacy')) return null;
    const n = (sql: string) => Number((db.prepare(sql).get() as { v: number | bigint }).v);
    return {
        tiers_legacy_rows: n('SELECT COUNT(*) AS v FROM exit_state WHERE tiers_legacy = 1'),
        tiers_legacy_held: n("SELECT COUNT(*) AS v FROM exit_state e JOIN trades t ON t.id = e.trade_id WHERE e.tiers_legacy = 1 AND t.status = 'pending'"),
    };
}

/**
 * Schema 13 (D-29, D-30): the exit_state rows, those with no stored probe data (probe_amount_raw or
 * token_decimals NULL), which 24-17 Task 3's resume re-baselines, and those with no stored sell tax (which
 * keep 24-16's maximum-allowed-tax fallback); null before version 13's columns exist.
 */
export function exitStateProbeFacts(db: Database.Database): { rows: number; rows_without_probe: number; rows_without_sell_tax: number } | null {
    if (!EXIT_STATE_V13_NEW.every((c) => hasColumn(db, 'exit_state', c))) return null;
    const n = (sql: string) => Number((db.prepare(sql).get() as { v: number | bigint }).v);
    return {
        rows: n('SELECT COUNT(*) AS v FROM exit_state'),
        rows_without_probe: n('SELECT COUNT(*) AS v FROM exit_state WHERE probe_amount_raw IS NULL OR token_decimals IS NULL'),
        rows_without_sell_tax: n('SELECT COUNT(*) AS v FROM exit_state WHERE sell_tax_bps IS NULL'),
    };
}

/** The buy_intents columns of schema version 12, in order (R9_ASSERTIONS[12]). */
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

/**
 * Versions whose step changes a risk fact on purpose (for example a lifecycle migration that counts
 * failed-held rows as open). For a range holding one, the generic "risk facts unchanged" assertion is
 * replaced by that version's R9_ASSERTIONS entry, which states the expected values. Empty at schema 7.
 * Schema 9 (D-23): landed failed buys count as open (R9_ASSERTIONS[9] states the expected values).
 * Schema 10 (D-21): buy amounts become wei, so the native-unit facts change on purpose (R9_ASSERTIONS[10]
 * states the wei values, which equal the pre-migration ones converted by hand).
 * Schema 11 (D-21): the link facts (`links`) appear with the new columns on purpose; R9_ASSERTIONS[11]
 * recomputes them and, for a copy already at version 10, states that every other risk fact is unchanged.
 */
export const R9_RISK_FACTS_CHANGED_BY: ReadonlySet<number> = new Set<number>([9, 10, 11]);
// Schema 12 (D-12) changes no risk fact: the generic "risk facts unchanged" check applies to it. Schema
// 13 (D-29, D-30, the exit_state rebuild) changes none either.

/**
 * WR-55 (AUD-SCRIPTS-013): per schema version, the tables whose CONTENTS its step changes on purpose
 * (rows rewritten, columns added, a rebuild) or that it creates; its R9_ASSERTIONS entry states how.
 * runR9 requires every table that existed before the run and that no version in the range lists
 * (nor the legacy rewrite, which changes trades) to keep its content hash exactly, on any range,
 * including the operator's real 7 -> current one. A new schema step adds its entry here in the
 * commit that adds the step.
 */
export const R9_TABLES_CHANGED_BY: Readonly<Record<number, readonly string[]>> = {
    8: ['db_meta'],
    9: ['trades'],
    10: ['trades'],
    11: ['trades'],
    12: ['buy_intents'],
    13: ['exit_state'],
    14: ['exit_state'],
    15: ['exit_attempts'],
    16: ['antirug_breaker'],
    17: ['antirug_dryrun_events'],
    18: ['chain_stop'],
};

/** Rows and a content hash per table (rows in rowid order, JSON with BigInt and Buffers as text). */
export function tableFacts(db: Database.Database): TableFactsMap {
    const out: TableFactsMap = {};
    for (const t of tableNames(db)) {
        const rows = db.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}" ORDER BY rowid`).all();
        const h = createHash('sha256');
        for (const r of rows)
            h.update(JSON.stringify(r, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : Buffer.isBuffer(v) ? v.toString('hex') : v)) + '\n');
        out[t] = { rows: rows.length, sha256: h.digest('hex') };
    }
    return out;
}

/** A hash of the schema: every sqlite_master row and every table's columns (PRAGMA table_xinfo). */
function schemaHash(db: Database.Database): string {
    const master = db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all();
    const cols: Record<string, unknown> = {};
    for (const t of tableNames(db)) cols[t] = db.prepare('SELECT * FROM pragma_table_xinfo(?)').all(t);
    return sha256(JSON.stringify({ master, cols }));
}

const factsHash = (f: R9Facts) => sha256(JSON.stringify({ ...f, kill_switch: undefined, chain_state: undefined }));
const stateHash = (f: R9Facts) => sha256(JSON.stringify({ kill_switch: f.kill_switch, chain_state: f.chain_state }));

/** Seams for the self-test, passed by function parameter only (never a flag or env var). */
export interface R9Hooks {
    verifyBackup?: (folder: string) => { ok: boolean; detail: string };
    migrate?: (db: Database.Database) => void;
    assertOpenable?: (p: string, probe: DbProbe, opts: OpenableCheckOptions) => void;
    afterCopy?: (workDir: string) => void;
    current?: number;
    /** The self-test's fake backups live under the OS temp folder; real trade data never may. */
    allowTempRoot?: boolean;
}

export interface R9Report {
    tool: string;
    backup_folder: string;
    expect_version: number;
    pre_user_version: number | null;
    user_version: number | null;
    tables: Record<string, { pre_rows: number; post_rows: number; pre_sha256: string; post_sha256: string }>;
    row_counts_equal: boolean;
    risk_facts: { pre_sha256: string | null; post_sha256: string | null; equal: boolean | null; changed_on_purpose_by: number[] };
    kill_switch_unchanged: boolean | null;
    missing_dex_name: number | null;
    missing_dex_name_held: number | null;
    open_positions: number | null;
    exit_state_rows: number | null;
    /** Plan 24-14 (D-54): trades rows stamped chain 'mainnet' on the copy before migrating (what npm run db:upgrade rewrites). */
    legacy_mainnet_rows: number | null;
    /** WR-56 (AUD-SCRIPTS-014): what runLegacyDataUpgrade did inside the upgrade transaction on the copy. */
    legacy_upgrade?: { mainnet_normalized: number; json_imported: number } | null;
    /** AUD-SCRIPTS-025: the upgrade's owner claim: whether it claimed for the fixture wallet (not the copy's own owner) and whether it wrote the claim (no wallet address is reported). */
    owner_claim?: { fixture_wallet: boolean; claimed: boolean } | null;
    /** Schema 11 (D-21, AUD-DB-013): the buy links and position totals before and after (counts, and the ids left NULL). */
    links: { pre: LinkFacts | null; post: LinkFacts | null } | null;
    /** Schema 13 (D-29, D-30): exit_state rows after the migration, and how many have no probe data or no sell tax. */
    exit_state_probe?: { rows: number; rows_without_probe: number; rows_without_sell_tax: number } | null;
    /** Schema 14 (D-36, AUD-EXIT-025): exit_state rows flagged tiers_legacy (partial tiers suspended), and how many are held. */
    tiers_legacy?: { tiers_legacy_rows: number; tiers_legacy_held: number } | null;
    versions_asserted: number[];
    second_migration_unchanged: boolean | null;
    older_build_refused?: boolean;
    older_build_check?: string;
    older_build_refusal_code?: string | null;
    work_folder_removed: boolean;
    failures: string[];
    result: 'pass' | 'fail';
}

function realVerify(folder: string): { ok: boolean; detail: string } {
    const r = cp.spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'backup-state.ts'), '--verify', folder], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
    });
    const last = `${mayBeMissing(r.stdout) ?? ''}${mayBeMissing(r.stderr) ?? ''}`.trim().split(/\r?\n/).pop() ?? '';
    return { ok: r.status === 0, detail: `backup-state.ts --verify exit ${String(r.status)}: ${last}` };
}

/**
 * IN-58 (AUD-SCRIPTS-019): whether the run that made a work folder named r9-work-<pid>-<hex> has
 * ended. Only a pid that `process.kill(pid, 0)` reports as no such process (ESRCH) counts as ended;
 * a live pid (another R9 run or rehearsal sharing this backup root), one this user may not signal
 * (EPERM, so it exists), any other error or a name with no pid keeps the folder.
 */
export function workFolderRunEnded(name: string): boolean {
    const m = new RegExp(`^${WORK_PREFIX}([1-9][0-9]*)-[0-9a-f]+$`).exec(name);
    if (!m) return false;
    const pid = Number(m[1]);
    if (!Number.isSafeInteger(pid)) return false;
    try {
        process.kill(pid, 0);
        return false;
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'ESRCH';
    }
}

function sweep(root: string, log: (l: string) => void): void {
    for (const n of fs.readdirSync(root).filter((x) => x.startsWith(WORK_PREFIX))) {
        const p = path.join(root, n);
        if (fs.lstatSync(p).isSymbolicLink()) throw new UsageError(`${p} is a link; refusing to sweep it`);
        if (!workFolderRunEnded(n)) {
            log(`r9: kept the work folder ${n}: its run may still be in progress (its pid is live, or the name carries none)`);
            continue;
        }
        fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        log(`r9: swept a leftover work folder ${n}`);
    }
}

/** Runs R9 on a backup folder. Always deletes its work folder. */
export function runR9(backupFolder: string, expectVersion: number, hooks: R9Hooks = {}, log: (l: string) => void = console.log): R9Report {
    const current = hooks.current ?? CURRENT_SCHEMA_VERSION;
    const failures: string[] = [];
    const report: R9Report = {
        tool: 'scripts/check-real-db-migration.ts',
        backup_folder: backupFolder,
        expect_version: expectVersion,
        pre_user_version: null,
        user_version: null,
        tables: {},
        row_counts_equal: false,
        risk_facts: { pre_sha256: null, post_sha256: null, equal: null, changed_on_purpose_by: [] },
        kill_switch_unchanged: null,
        missing_dex_name: null,
        missing_dex_name_held: null,
        open_positions: null,
        exit_state_rows: null,
        legacy_mainnet_rows: null,
        links: null,
        versions_asserted: [],
        second_migration_unchanged: null,
        work_folder_removed: true,
        failures,
        result: 'fail',
    };
    const finish = () => {
        report.result = failures.length ? 'fail' : 'pass';
        return report;
    };
    // 1. A verified backup, or nothing runs.
    const v = (hooks.verifyBackup ?? realVerify)(backupFolder);
    if (!v.ok) {
        failures.push(`the backup is not verified, so R9 refuses to run (AC-56): ${v.detail}`);
        return finish();
    }
    const src = path.join(backupFolder, 'data', 'bot.db');
    if (!fs.existsSync(src)) {
        failures.push(`the backup has no data/bot.db (${src})`);
        return finish();
    }
    const root = path.dirname(path.resolve(backupFolder));
    const inside = (child: string, parent: string) => {
        const r = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
        return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
    };
    if (inside(root, os.tmpdir()) && !hooks.allowTempRoot) {
        failures.push(`the backup root ${root} is inside the OS temp folder; R9 copies trade data only under the backup root (AC-58)`);
        return finish();
    }
    if (inside(root, REPO_ROOT)) {
        failures.push(`the backup root ${root} is inside the repository (so possibly under data/); R9 copies trade data only outside it (AC-58)`);
        return finish();
    }
    // 2. The work folder.
    sweep(root, log);
    const work = path.join(root, `${WORK_PREFIX}${process.pid}-${randomBytes(4).toString('hex')}`);
    fs.mkdirSync(work);
    const copy = path.join(work, 'bot.db');
    const handles: Database.Database[] = [];
    const open = (p: string, o?: Database.Options) => {
        const d = new Database(p, o);
        handles.push(d);
        return d;
    };
    try {
        fs.copyFileSync(src, copy);
        if (fs.existsSync(`${src}-wal`)) fs.copyFileSync(`${src}-wal`, `${copy}-wal`);
        hooks.afterCopy?.(work);
        // 3. Pre-facts (the risk facts with every 'mainnet' row folded into 'eth', the rewrite db:upgrade makes on purpose).
        const db = open(copy);
        const pre = Number(db.pragma('user_version', { simple: true }));
        report.pre_user_version = pre;
        // The unfolded hashes (the report and the row counts) and, AUD-SCRIPTS-024, the hashes with the
        // 'mainnet' fold and the owner claim applied, which every content check compares against.
        const preTables = tableFacts(db);
        const owner = r9OwnerWallet(db);
        const { facts: preFacts, mainnetRows, tables: expectedTables } = foldedPreFacts(db, owner.wallet);
        // 4. Upgrade: db:upgrade's own sequence (runUpgradeTransaction: BEGIN EXCLUSIVE, the 'mainnet'
        // rewrite, the schema steps, runLegacyDataUpgrade with the work folder as its working folder, the
        // owner claim and its read-back, AUD-SCRIPTS-025, the user_version check, COMMIT). inHold, the
        // backup re-check, is the one db:upgrade step not run: R9 has no newer backup of the copy.
        const migrate = hooks.migrate ?? migrateSchema;
        const upgrade = () => runUpgradeTransaction(db, work, { migrate, current, ownerWallet: owner.wallet });
        const first = upgrade();
        const legacy = first.legacy;
        report.legacy_upgrade = { mainnet_normalized: legacy.mainnetNormalized, json_imported: legacy.jsonImported };
        report.owner_claim = { fixture_wallet: owner.fixture, claimed: first.owner?.claimed ?? false };
        if (legacy.mainnetNormalized !== mainnetRows)
            failures.push(`the legacy upgrade rewrote ${legacy.mainnetNormalized} 'mainnet' trades row(s), but the copy held ${mainnetRows}`);
        if (legacy.jsonImported !== 0)
            failures.push(`the legacy upgrade imported ${legacy.jsonImported} row(s) from a .bot-state.json in the work folder, which holds none`);
        const post = Number(db.pragma('user_version', { simple: true }));
        report.user_version = post;
        if (post !== expectVersion) failures.push(`user_version after migrating is ${post}, not ${expectVersion}`);
        const postTables = tableFacts(db);
        const postFacts = R9_PRE_FACTS(db);
        const names = [...new Set([...Object.keys(preTables), ...Object.keys(postTables)])].sort();
        let countsEqual = true;
        for (const t of names) {
            const a = preTables[t];
            const b = postTables[t];
            report.tables[t] = { pre_rows: a?.rows ?? -1, post_rows: b?.rows ?? -1, pre_sha256: a?.sha256 ?? '', post_sha256: b?.sha256 ?? '' };
            // A table a step adds starts empty; every table that existed keeps its row count.
            if (a && (!b || a.rows !== b.rows)) {
                countsEqual = false;
                failures.push(`table ${t}: ${a.rows} rows before the migration, ${b ? b.rows : 'none'} after`);
            }
        }
        report.row_counts_equal = countsEqual;
        const range = Array.from({ length: Math.max(0, expectVersion - pre) }, (_, i) => pre + 1 + i);
        const onPurpose = range.filter((x) => R9_RISK_FACTS_CHANGED_BY.has(x));
        report.risk_facts = {
            pre_sha256: factsHash(preFacts),
            post_sha256: factsHash(postFacts),
            equal: factsHash(preFacts) === factsHash(postFacts),
            changed_on_purpose_by: onPurpose,
        };
        if (!onPurpose.length && !report.risk_facts.equal)
            failures.push('the risk-query values (open positions, exposure, realized loss, dex_name counts) changed across the migration (AC-56)');
        report.kill_switch_unchanged = stateHash(preFacts) === stateHash(postFacts);
        if (!report.kill_switch_unchanged) failures.push('the kill-switch or chain pause state changed across the migration (AC-56)');
        for (const x of range) {
            const fn = R9_ASSERTIONS[x];
            if (!fn) continue;
            report.versions_asserted.push(x);
            for (const f of fn(db, preFacts, expectedTables)) failures.push(`R9_ASSERTIONS[${x}]: ${f}`);
        }
        // WR-55: every table that existed before keeps its contents (as the 'mainnet' fold and the owner
        // claim leave them, AUD-SCRIPTS-024) unless a version in the range (or a legacy JSON import, which
        // changes trades) declares it changes.
        const declared = new Set<string>(range.flatMap((x) => R9_TABLES_CHANGED_BY[x] ?? []));
        if (legacy.jsonImported > 0) declared.add('trades');
        const span = range.length ? `${String(range[0])}..${String(range[range.length - 1])}` : 'the (empty) range';
        for (const [t, a] of Object.entries(expectedTables)) {
            const b = postTables[t];
            if (b && !declared.has(t) && b.sha256 !== a.sha256)
                failures.push(`table ${t} changed across the upgrade, and no version in ${span} declares that it changes (R9_TABLES_CHANGED_BY)`);
        }
        report.missing_dex_name = preFacts.missing_dex_name;
        report.missing_dex_name_held = preFacts.missing_dex_name_held;
        report.open_positions = preFacts.open_positions;
        report.exit_state_rows = preFacts.exit_state_rows;
        report.legacy_mainnet_rows = mainnetRows;
        report.links = { pre: preFacts.links, post: postFacts.links };
        report.exit_state_probe = exitStateProbeFacts(db);
        report.tiers_legacy = tiersLegacyFacts(db);
        // 5. A second run of the same upgrade sequence changes nothing (AC-57).
        const schemaBefore = schemaHash(db);
        const tablesBefore = JSON.stringify(tableFacts(db));
        upgrade();
        report.second_migration_unchanged = schemaHash(db) === schemaBefore && JSON.stringify(tableFacts(db)) === tablesBefore;
        if (!report.second_migration_unchanged) failures.push('a second migration of the migrated copy changed its schema or a table (AC-57)');
        for (const h of handles.splice(0)) h.close();
        // 6. An older build refuses the migrated copy (AC-57).
        if (pre >= current) {
            report.older_build_check = 'skipped-no-step';
            log(`r9: the copy was already at schema ${pre}; no step ran, so the older-build refusal check is skipped`);
        } else {
            const st = fs.statSync(copy, { bigint: true });
            const ro = open(copy, { readonly: true, fileMustExist: true });
            const probe: DbProbe = {
                exists: true,
                size: Number(st.size),
                userVersion: Number(ro.pragma('user_version', { simple: true })),
                schemaObjectCount: Number((ro.prepare('SELECT count(*) AS c FROM sqlite_master').get() as { c: number | bigint }).c),
                identity: { dev: st.dev, ino: st.ino },
                pendingLegacy: null,
            };
            for (const h of handles.splice(0)) h.close();
            let code: string | null = null;
            try {
                (hooks.assertOpenable ?? assertDbOpenable)(copy, probe, { vitest: false, current: current - 1 });
            } catch (e) {
                code = (e as { code?: string }).code ?? 'NO_CODE';
            }
            report.older_build_refusal_code = code;
            report.older_build_refused = code === 'DB_REFUSED_NEWER_SCHEMA';
            if (!report.older_build_refused)
                failures.push(
                    `a build at schema ${current - 1} did not refuse the migrated copy with DB_REFUSED_NEWER_SCHEMA (got ${code ?? 'no refusal'}) (AC-57)`,
                );
        }
    } catch (e) {
        failures.push(`R9 stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
        for (const h of handles.splice(0)) {
            try {
                h.close();
            } catch {
                /* already closed */
            }
        }
        fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        report.work_folder_removed = !fs.existsSync(work);
        if (!report.work_folder_removed) failures.push(`the work folder ${work} could not be removed (AC-58)`);
    }
    return finish();
}

// ---------------------------------------------------------------------------
// The R10 preflight rehearsal (plan 24-14 Task 6; review suggestion L502@0b6e6a0; D-54, AC-74)
// ---------------------------------------------------------------------------

export interface RehearsalHooks {
    verifyBackup?: (folder: string) => { ok: boolean; detail: string };
    /** The self-test's fake backups live under the OS temp folder; real trade data never may. */
    allowTempRoot?: boolean;
}

export interface RehearsalReport {
    tool: string;
    mode: 'preflight-rehearsal';
    backup_folder: string;
    /** The copy's user_version (it is never migrated). */
    userVersion: number | null;
    /** trades rows stamped chain 'mainnet' on the copy (what npm run db:upgrade would rewrite). */
    legacy_mainnet_rows: number | null;
    /** Every "NOTE db-schema: ..." text the preflight run printed. */
    pendingNotes: string[];
    /** The copy's main file and -wal hashes and its data_version are the same after the run. */
    copyUnchanged: boolean | null;
    /** The preflight child's exit status (0 all checks passed, 1 a check failed; never 2 or none). */
    preflightExit: number | null;
    /** Sentinel values of secret-named keys found in the preflight output (must be none). */
    secretValuesSeen: number;
    work_folder_removed: boolean;
    failures: string[];
    result: 'pass' | 'fail';
}

/**
 * Plan 24-14 Task 6: rehearse the operator's R10 preflight on an UNMIGRATED copy of the baseline
 * backup with the final code, before the real command is presented (24-21 runs it). It re-verifies
 * the backup and builds the work copy exactly as runR9 does (under the backup root, never under
 * data/ or in the OS temp folder), does NOT migrate it, records its main-file and -wal hashes and holds
 * a connection to read data_version, runs `scripts/preflight.ts` in a railed child (spawnRailedChild:
 * the sentinel env of test/.env.test, VITEST unset, DB_PATH the copy, the work folder as its working
 * folder, so it reaches no network beyond loopback and reads no .env), and asserts: the output holds a
 * pending-upgrade NOTE naming the copy's schema version and the current one (and the legacy item when
 * the copy holds 'mainnet' rows), nothing was applied (the hashes and data_version unchanged), and no
 * sentinel value of a secret-named key appears. The work folder is deleted in finally.
 */
export async function runPreflightRehearsal(
    backupFolder: string,
    hooks: RehearsalHooks = {},
    log: (l: string) => void = console.log,
): Promise<RehearsalReport> {
    const failures: string[] = [];
    const report: RehearsalReport = {
        tool: 'scripts/check-real-db-migration.ts',
        mode: 'preflight-rehearsal',
        backup_folder: backupFolder,
        userVersion: null,
        legacy_mainnet_rows: null,
        pendingNotes: [],
        copyUnchanged: null,
        preflightExit: null,
        secretValuesSeen: 0,
        work_folder_removed: true,
        failures,
        result: 'fail',
    };
    const finish = () => {
        report.result = failures.length ? 'fail' : 'pass';
        return report;
    };
    const v = (hooks.verifyBackup ?? realVerify)(backupFolder);
    if (!v.ok) {
        failures.push(`the backup is not verified, so the rehearsal refuses to run (AC-56): ${v.detail}`);
        return finish();
    }
    const src = path.join(backupFolder, 'data', 'bot.db');
    if (!fs.existsSync(src)) {
        failures.push(`the backup has no data/bot.db (${src})`);
        return finish();
    }
    const root = path.dirname(path.resolve(backupFolder));
    const inside = (child: string, parent: string) => {
        const r = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
        return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
    };
    if (inside(root, os.tmpdir()) && !hooks.allowTempRoot) {
        failures.push(`the backup root ${root} is inside the OS temp folder; the rehearsal copies trade data only under the backup root (AC-58)`);
        return finish();
    }
    if (inside(root, REPO_ROOT)) {
        failures.push(`the backup root ${root} is inside the repository (so possibly under data/); the rehearsal copies trade data only outside it (AC-58)`);
        return finish();
    }
    sweep(root, log);
    const work = path.join(root, `${WORK_PREFIX}${process.pid}-${randomBytes(4).toString('hex')}`);
    fs.mkdirSync(work);
    const copy = path.join(work, 'bot.db');
    let held: Database.Database | null = null;
    const mainPlusWal = (): string => {
        const h = createHash('sha256');
        h.update(fs.readFileSync(copy));
        if (fs.existsSync(`${copy}-wal`)) h.update(fs.readFileSync(`${copy}-wal`));
        return h.digest('hex');
    };
    try {
        fs.copyFileSync(src, copy);
        if (fs.existsSync(`${src}-wal`)) fs.copyFileSync(`${src}-wal`, `${copy}-wal`);
        // A read-write handle so SQLite recovers the copied WAL inside the work folder (as runR9 does);
        // it only reads, and it stays open across the child so no checkpoint can hide a write.
        held = new Database(copy, { fileMustExist: true });
        const userVersion = Number(held.pragma('user_version', { simple: true }));
        report.userVersion = userVersion;
        report.legacy_mainnet_rows = hasTable(held, 'trades')
            ? Number((held.prepare(`SELECT COUNT(*) AS c FROM trades WHERE chain = 'mainnet'`).get() as { c: number | bigint }).c)
            : 0;
        const versionBefore = held.pragma('data_version', { simple: true });
        const hashBefore = mainPlusWal();

        const rails = await import('../test/rails/spawnRailedChild.ts');
        const run = rails.spawnRailedChild(process.execPath, [path.join(REPO_ROOT, 'scripts', 'preflight.ts')], {
            cwd: work,
            withVitestEnv: false,
            envOverrides: { DB_PATH: copy },
            timeoutMs: 180_000,
        });
        report.preflightExit = run.status;
        const out = `${run.stdout}\n${run.stderr}`;
        if (run.status !== 0 && run.status !== 1)
            failures.push(`the preflight run ended with ${String(run.status)}, not 0 or 1 (a crash or a timeout): ${out.slice(-1500)}`);
        if (out.includes('Preflight stopped before the checks')) failures.push('the preflight settings stage stopped the run before the database step');
        for (const line of out.split(/\r?\n/)) {
            const i = line.indexOf('NOTE db-schema: ');
            if (i < 0) continue;
            let text = line.slice(i + 'NOTE db-schema: '.length);
            try {
                const msg = (JSON.parse(line) as { msg?: unknown }).msg;
                if (typeof msg === 'string') text = msg.slice(msg.indexOf('NOTE db-schema: ') + 'NOTE db-schema: '.length);
            } catch {
                // a plain-text line: keep the slice
            }
            report.pendingNotes.push(text);
        }
        if (
            userVersion < CURRENT_SCHEMA_VERSION &&
            !report.pendingNotes.some((n) => n.includes(`schema upgrade pending: ${userVersion} → ${CURRENT_SCHEMA_VERSION}`))
        ) {
            failures.push(`no pending-upgrade NOTE naming schema ${userVersion} → ${CURRENT_SCHEMA_VERSION} in the preflight output`);
        }
        if (report.legacy_mainnet_rows > 0 && !report.pendingNotes.some((n) => n.includes('legacy data pending'))) {
            failures.push(`the copy holds ${report.legacy_mainnet_rows} 'mainnet' trades row(s) but no NOTE names the legacy item`);
        }
        if (report.pendingNotes.length > 0 && !report.pendingNotes.every((n) => n.includes('run npm run db:upgrade')))
            failures.push('a pending NOTE does not name npm run db:upgrade');
        const secretValues = Object.entries(rails.readSentinels())
            .filter(([k, val]) => isSecretSettingName(k) && val.length >= 8)
            .map(([, val]) => val);
        report.secretValuesSeen = secretValues.filter((val) => out.includes(val)).length;
        if (report.secretValuesSeen > 0) failures.push(`${report.secretValuesSeen} sentinel value(s) of secret-named keys appeared in the preflight output`);

        const versionAfter = held.pragma('data_version', { simple: true });
        report.copyUnchanged = versionAfter === versionBefore && mainPlusWal() === hashBefore;
        if (!report.copyUnchanged) failures.push('the preflight run changed the copy (its data_version or main-plus-WAL bytes): it applied something (AC-74)');
        log(
            `rehearsal: copy at schema ${userVersion}, preflight exit ${String(run.status)}, ${report.pendingNotes.length} pending note(s), copy unchanged ${String(report.copyUnchanged)}`,
        );
    } catch (e) {
        failures.push(`the rehearsal stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
        try {
            held?.close();
        } catch {
            /* already closed */
        }
        fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        report.work_folder_removed = !fs.existsSync(work);
        if (!report.work_folder_removed) failures.push(`the work folder ${work} could not be removed (AC-58)`);
    }
    return finish();
}

function defaultBackup(): string {
    const abs = path.join(REPO_ROOT, ...BASELINE_REL.split('/'));
    if (!fs.existsSync(abs)) throw new UsageError(`${BASELINE_REL} is missing; give --backup <folder> (plan 24-02 Task 11 writes the baseline)`);
    const m = (JSON.parse(fs.readFileSync(abs, 'utf8')) as { manifest?: unknown }).manifest;
    if (typeof m !== 'string' || !m) throw new UsageError(`${BASELINE_REL} has no manifest`);
    return path.dirname(m);
}

async function cli(argv: string[]): Promise<number> {
    const usage =
        'usage: check-real-db-migration.ts [--backup <folder>] --expect-version <N> [--out <file>] | --preflight-rehearsal [--backup <folder>] [--out <file>] | --self-test';
    if (argv.length === 1 && argv[0] === '--self-test') return selfTest();
    if (argv.includes('--preflight-rehearsal')) {
        const g: Record<string, string> = {};
        const rest = argv.filter((a) => a !== '--preflight-rehearsal');
        for (let i = 0; i < rest.length; i++) {
            const a = must(rest[i], `argument ${i}`);
            if (!['--backup', '--out'].includes(a)) throw new UsageError(`unknown argument ${a} with --preflight-rehearsal (${usage})`);
            const val = rest[++i];
            if (val === undefined) throw new UsageError(`${a} needs a value`);
            g[a.slice(2)] = val;
        }
        const r = await runPreflightRehearsal(path.resolve(g.backup ?? defaultBackup()));
        for (const x of r.failures) console.log(`REHEARSAL FAIL: ${x}`);
        console.log(
            `REHEARSAL ${r.result.toUpperCase()} copy at schema ${String(r.userVersion)} (this build ${CURRENT_SCHEMA_VERSION}); 'mainnet' rows ${String(r.legacy_mainnet_rows)}; preflight exit ${String(r.preflightExit)}; pending notes ${r.pendingNotes.length}; copy unchanged ${String(r.copyUnchanged)}; secret values seen ${r.secretValuesSeen}; work folder removed ${String(r.work_folder_removed)}`,
        );
        for (const note of r.pendingNotes) console.log(`  NOTE ${note}`);
        if (g.out) {
            fs.mkdirSync(path.dirname(path.resolve(g.out)), { recursive: true });
            fs.writeFileSync(g.out, JSON.stringify({ ...r, backup_folder: path.basename(r.backup_folder) }, null, 2) + '\n');
        }
        return r.result === 'pass' ? 0 : 1;
    }
    const f: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
        const a = must(argv[i], `argument ${i}`);
        if (!['--backup', '--expect-version', '--out'].includes(a)) throw new UsageError(`unknown argument ${a} (${usage})`);
        const val = argv[++i];
        if (val === undefined) throw new UsageError(`${a} needs a value`);
        f[a.slice(2)] = val;
    }
    if (!f['expect-version'] || !/^\d+$/.test(f['expect-version'])) throw new UsageError(`--expect-version <N> is required (${usage})`);
    const N = Number(f['expect-version']);
    if (N !== CURRENT_SCHEMA_VERSION) throw new UsageError(`--expect-version ${N} is not this build's CURRENT_SCHEMA_VERSION ${CURRENT_SCHEMA_VERSION}`);
    const backup = path.resolve(f.backup ?? defaultBackup());
    const r = runR9(backup, N);
    for (const x of r.failures) console.log(`R9 FAIL: ${x}`);
    console.log(
        `R9 ${r.result.toUpperCase()} schema ${String(r.pre_user_version)} -> ${String(r.user_version)} (expect ${N}); tables ${Object.keys(r.tables).length}, rows equal ${String(r.row_counts_equal)}, risk facts equal ${String(r.risk_facts.equal)}, kill switch unchanged ${String(r.kill_switch_unchanged)}, second migration unchanged ${String(r.second_migration_unchanged)}, older build ${r.older_build_check ?? (r.older_build_refused ? 'refused' : 'NOT refused')}; trades rows with no dex_name ${String(r.missing_dex_name)} (${String(r.missing_dex_name_held)} still held); open positions ${String(r.open_positions)}; work folder removed ${String(r.work_folder_removed)}`,
    );
    if (f.out) {
        fs.mkdirSync(path.dirname(path.resolve(f.out)), { recursive: true });
        fs.writeFileSync(f.out, JSON.stringify({ ...r, backup_folder: path.basename(r.backup_folder) }, null, 2) + '\n');
    }
    return r.result === 'pass' ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Self-test: a synthetic database built with the real migrations in a fake backup folder
// ---------------------------------------------------------------------------

async function selfTest(): Promise<number> {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-r9-selftest-'));
    const results: [string, boolean, string][] = [];
    const rec = (l: string, ok: boolean, d: string) => results.push([l, ok, d]);
    const quiet = () => undefined;
    let n = 0;
    /** A fake backup root holding one dated folder with a synthetic schema-7 bot.db (real migrations). */
    const fakeBackup = (userVersion = CURRENT_SCHEMA_VERSION) => {
        const root = path.join(tmp, `backups-${++n}`);
        const folder = path.join(root, '2026-01-01');
        fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
        const file = path.join(folder, 'data', 'bot.db');
        const db = new Database(file);
        try {
            migrateSchema(db);
            // A buy's amount_in is native text before schema 10 and wei from 10 (D-21); a sell's
            // amount_out is wei in every version.
            const native = (eth: string) => (userVersion >= 10 ? ethers.parseEther(eth).toString() : eth);
            db.prepare(
                "INSERT INTO trades (token, chain, action, amount_in, amount_out, tx_hash, status, timestamp, dex_name) VALUES ('0xToken1', 'eth', 'buy', ?, '1000', '0xaa', 'pending', 1000, NULL)",
            ).run(native('0.01'));
            db.prepare(
                "INSERT INTO trades (token, chain, action, amount_in, amount_out, tx_hash, status, timestamp, dex_name) VALUES ('0xToken2', 'eth', 'buy', ?, '2000', '0xbb', 'sold', 1000, 'uniswap-v2')",
            ).run(native('0.02'));
            db.prepare(
                "INSERT INTO trades (token, chain, action, amount_in, amount_out, tx_hash, status, timestamp, dex_name) VALUES ('0xToken2', 'eth', 'sell', '2000', '15000000000000000', '0xcc', 'sold', 2000, 'uniswap-v2')",
            ).run();
            if (userVersion !== CURRENT_SCHEMA_VERSION) db.pragma(`user_version = ${userVersion}`);
        } finally {
            db.close();
        }
        return { root, folder };
    };
    const ok = () => ({ ok: true, detail: 'fixture: verified' });
    const leftovers = (root: string) => fs.readdirSync(root).filter((x) => x.startsWith(WORK_PREFIX));
    try {
        {
            const b = fakeBackup();
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'a synthetic schema-7 copy passes: rows, risk facts and kill switch unchanged, second migration a no-op, dex_name counts reported, older-build check skipped (no step ran)',
                r.result === 'pass' &&
                    r.row_counts_equal &&
                    r.risk_facts.equal === true &&
                    r.kill_switch_unchanged === true &&
                    r.second_migration_unchanged === true &&
                    r.missing_dex_name === 1 &&
                    r.missing_dex_name_held === 1 &&
                    r.open_positions === 1 &&
                    r.older_build_check === 'skipped-no-step' &&
                    r.work_folder_removed &&
                    !leftovers(b.root).length,
                JSON.stringify(r),
            );
        }
        {
            const b = fakeBackup();
            const r = runR9(
                b.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    afterCopy: () => {
                        throw new Error('fixture: forced throw after the copy');
                    },
                },
                quiet,
            );
            rec(
                'a forced throw still deletes the work folder (AC-58)',
                r.result === 'fail' && r.failures.some((x) => x.includes('forced throw')) && r.work_folder_removed && !leftovers(b.root).length,
                JSON.stringify(r.failures),
            );
        }
        {
            const b = fakeBackup();
            let calls = 0;
            const r = runR9(
                b.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        if (++calls === 2) db.exec('CREATE TABLE IF NOT EXISTS fixture_extra (x INTEGER)');
                    },
                },
                quiet,
            );
            rec(
                'a non-idempotent fake step fails the second-migration check (AC-57)',
                r.result === 'fail' && r.second_migration_unchanged === false && r.failures.some((x) => x.includes('second migration')),
                JSON.stringify(r.failures),
            );
        }
        {
            const b = fakeBackup();
            const r = runR9(
                b.folder,
                CURRENT_SCHEMA_VERSION,
                { allowTempRoot: true, verifyBackup: () => ({ ok: false, detail: 'fixture: VERIFY FAILED' }) },
                quiet,
            );
            rec(
                'an unverified backup is refused, and nothing is copied (R9 empty edge, AC-56)',
                r.result === 'fail' &&
                    must(r.failures[0], 'the first failure').includes('the backup is not verified') &&
                    !leftovers(b.root).length &&
                    r.pre_user_version === null,
                JSON.stringify(r.failures),
            );
        }
        {
            const b = fakeBackup(CURRENT_SCHEMA_VERSION - 1);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                `an older-version copy (user_version ${CURRENT_SCHEMA_VERSION - 1}) runs a step, and the older build refuses the migrated copy with DB_REFUSED_NEWER_SCHEMA (AC-57)`,
                r.result === 'pass' &&
                    r.pre_user_version === CURRENT_SCHEMA_VERSION - 1 &&
                    r.user_version === CURRENT_SCHEMA_VERSION &&
                    r.older_build_refused === true &&
                    r.older_build_refusal_code === 'DB_REFUSED_NEWER_SCHEMA' &&
                    r.work_folder_removed,
                JSON.stringify(r),
            );
        }
        {
            const b = fakeBackup(CURRENT_SCHEMA_VERSION - 1);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok, assertOpenable: () => undefined }, quiet);
            rec(
                'a stand-in guard that does not refuse makes R9 fail naming AC-57',
                r.result === 'fail' && r.older_build_refused === false && r.failures.some((x) => x.includes('AC-57') && x.includes('did not refuse')),
                JSON.stringify(r.failures),
            );
        }
        {
            // Schema 8 (D-08): a version 7 copy whose db_meta already names an owner keeps it through
            // the step (INSERT OR IGNORE), so R9_ASSERTIONS[8] must fail naming db_meta: the entry is live.
            const b = fakeBackup(7);
            const db = new Database(path.join(b.folder, 'data', 'bot.db'));
            try {
                db.prepare("UPDATE db_meta SET owner_wallet = '0x4444444444444444444444444444444444444444' WHERE id = 1").run();
            } finally {
                db.close();
            }
            const r = runR9(b.folder, 8, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'R9_ASSERTIONS[8] fails a version 8 step that leaves db_meta claimed (the entry runs)',
                r.result === 'fail' && r.versions_asserted.includes(8) && r.failures.some((x) => x.startsWith('R9_ASSERTIONS[8]: db_meta holds')),
                JSON.stringify(r.failures),
            );
        }
        {
            // Schema 9 (D-23): a version 8 copy holding a landed failed buy (with an exit_state row) and a
            // never-landed failed buy (none). The step moves only the landed one to 'pending', so it counts
            // open and its exposure is added; R9_ASSERTIONS[9] states those values and passes.
            const seed9 = (folder: string) => {
                const db = new Database(path.join(folder, 'data', 'bot.db'));
                try {
                    db.pragma('user_version = 8');
                    const landed = db
                        .prepare(
                            "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xToken3', 'eth', 'buy', '0.03', '0xdd', 'failed', 3000, 'uniswap-v2')",
                        )
                        .run().lastInsertRowid;
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xToken4', 'eth', 'buy', '0.04', '0xee', 'failed', 3000, 'uniswap-v2')",
                    ).run();
                    db.prepare(
                        "INSERT INTO exit_state (trade_id, entry_price, high_water_mark, original_token_amount, urgency_start_ts, exit_failure_count, exit_status) VALUES (?, 1, 1, '1000', 3000000, 1, 'exit_failed_held')",
                    ).run(landed);
                } finally {
                    db.close();
                }
            };
            const b = fakeBackup(8);
            seed9(b.folder);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'R9_ASSERTIONS[9] and [10] pass a run from version 8 that moves the landed failed buy to pending and converts every buy amount to wei (exposure in wei = the old values converted by hand + the landed buy 0.03 ETH)',
                r.result === 'pass' &&
                    r.versions_asserted.includes(9) &&
                    r.versions_asserted.includes(10) &&
                    r.risk_facts.changed_on_purpose_by.includes(9) &&
                    r.risk_facts.equal === false,
                JSON.stringify(r.failures),
            );
            // The entry is live: a step that leaves the landed row 'failed' fails it, naming the row.
            const b2 = fakeBackup(8);
            seed9(b2.folder);
            const r2 = runR9(
                b2.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec("UPDATE trades SET status = 'failed' WHERE token = '0xToken3'");
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[9] fails a version 9 step that leaves a landed buy failed (the entry runs)',
                r2.result === 'fail' && r2.failures.some((x) => x.startsWith('R9_ASSERTIONS[9]: landed buy row(s)')),
                JSON.stringify(r2.failures),
            );
        }
        {
            // Schema 10 (D-21): a version 9 copy with an integer native buy amount ("1" = one ETH), a
            // decimal one, a sell of a 6-decimal token and a partial_sell of an 18-decimal token. The
            // step converts both buys with parseEther and leaves the sell-side rows byte-identical;
            // R9_ASSERTIONS[10] states the wei values and passes.
            const seed10 = (folder: string) => {
                const db = new Database(path.join(folder, 'data', 'bot.db'));
                try {
                    db.pragma('user_version = 9');
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xToken5', 'eth', 'buy', '1', '0xf1', 'pending', 4000, 'uniswap-v2')",
                    ).run();
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES ('0xToken5', 'eth', 'partial_sell', '250000000000000000000', '300000000000000000', '1000000000000000', '0xf2', 'sold', 4100, 'uniswap-v2')",
                    ).run();
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xToken6', 'eth', 'buy', '0.01', '0xf3', 'sold', 4000, 'uniswap-v2')",
                    ).run();
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES ('0xToken6', 'eth', 'sell', '5000000', '4000000000000000', '2000000000000000', '0xf4', 'sold', 4200, 'uniswap-v2')",
                    ).run();
                } finally {
                    db.close();
                }
            };
            const b = fakeBackup(9);
            seed10(b.folder);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'R9_ASSERTIONS[10] passes a version 10 step that converts integer and decimal native buy amounts to wei and leaves 6- and 18-decimal sell-side rows byte-identical',
                r.result === 'pass' && r.versions_asserted.includes(10) && r.risk_facts.changed_on_purpose_by.includes(10),
                JSON.stringify(r.failures),
            );
            // The entry is live: a step that reads "1" as one wei (decided by the text's shape) fails it.
            const b2 = fakeBackup(9);
            seed10(b2.folder);
            const r2 = runR9(
                b2.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec("UPDATE trades SET amount_in = '1' WHERE token = '0xToken5' AND action = 'buy'");
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[10] fails a step that stores a one-ETH buy as one wei (the entry runs)',
                r2.result === 'fail' && r2.failures.some((x) => x.startsWith('R9_ASSERTIONS[10]: wei exposure')),
                JSON.stringify(r2.failures),
            );
            // A sell-side amount changed by the step fails it too.
            const b3 = fakeBackup(9);
            seed10(b3.folder);
            const r3 = runR9(
                b3.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec("UPDATE trades SET amount_in = '5000000000000000000000000' WHERE token = '0xToken6' AND action = 'sell'");
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[10] fails a step that converts a sell-side token amount (the entry runs)',
                r3.result === 'fail' && r3.failures.some((x) => x.startsWith('R9_ASSERTIONS[10]: a sell-side row amount')),
                JSON.stringify(r3.failures),
            );
        }
        {
            // Schema 11 (D-21, AUD-DB-013): a version 10 copy with a failed buy between a buy and its
            // sell (token 0xToken7: landed buy at 5000, a never-landed 'failed' buy at 5000 with a higher
            // id, the sell at 5005) and a same-second re-buy (0xToken8: buy at 5100, its sell at 5110,
            // a re-buy at 5110 inserted after that sell). The step links each sell to its own landed buy;
            // R9_ASSERTIONS[11] recomputes that and passes.
            const seed11 = (folder: string) => {
                const db = new Database(path.join(folder, 'data', 'bot.db'));
                try {
                    db.pragma('user_version = 10');
                    const ins = db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES (?, 'eth', ?, ?, ?, ?, ?, ?, ?, 'uniswap-v2')",
                    );
                    ins.run('0xToken7', 'buy', '10000000000000000', null, null, '0xa7', 'sold', 5000);
                    ins.run('0xToken7', 'buy', '10000000000000000', null, null, '0xb7', 'failed', 5000);
                    ins.run('0xToken7', 'sell', '700', '9000000000000000', '1000000000000000', '0xc7', 'sold', 5005);
                    ins.run('0xToken8', 'buy', '10000000000000000', null, null, '0xa8', 'sold', 5100);
                    ins.run('0xToken8', 'sell', '800', '9000000000000000', '1000000000000000', '0xb8', 'sold', 5110);
                    ins.run('0xToken8', 'buy', '10000000000000000', null, null, '0xc8', 'pending', 5110);
                } finally {
                    db.close();
                }
            };
            const b = fakeBackup(10);
            seed11(b.folder);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'R9_ASSERTIONS[11] passes a version 11 step that links each sell to its own landed buy (never a failed one, never a same-second re-buy) and totals the closed positions from their sells',
                r.result === 'pass' && r.versions_asserted.includes(11) && r.risk_facts.changed_on_purpose_by.includes(11),
                JSON.stringify(r.failures),
            );
            // The entry is live: a step that links the failed-between sell to the failed buy fails it,
            // naming the row.
            const b2 = fakeBackup(10);
            seed11(b2.folder);
            const r2 = runR9(
                b2.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec("UPDATE trades SET buy_trade_id = (SELECT id FROM trades WHERE tx_hash = '0xb7') WHERE tx_hash = '0xc7'");
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[11] fails a step that links a sell to a failed buy (the entry runs)',
                r2.result === 'fail' && r2.failures.some((x) => x.startsWith('R9_ASSERTIONS[11]: sell-side row') && x.includes('linked to failed buy')),
                JSON.stringify(r2.failures),
            );
        }
        {
            // Schema 12 (D-12): a version 11 copy without the buy_intents table. The step adds it empty and
            // changes no other table; R9_ASSERTIONS[12] passes.
            const dropIntents = (folder: string) => {
                const db = new Database(path.join(folder, 'data', 'bot.db'));
                try {
                    db.exec('DROP TABLE IF EXISTS buy_intents');
                    db.pragma('user_version = 11');
                } finally {
                    db.close();
                }
            };
            const b = fakeBackup(11);
            dropIntents(b.folder);
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'R9_ASSERTIONS[12] passes a version 12 step that adds an empty buy_intents table and changes no other table',
                r.result === 'pass' && r.versions_asserted.includes(12) && r.tables.buy_intents?.post_rows === 0 && r.tables.buy_intents.pre_rows === -1,
                JSON.stringify(r.failures),
            );
            // The entry is live: a step that writes an intent row, or that changes another table, fails it.
            const b2 = fakeBackup(11);
            dropIntents(b2.folder);
            const r2 = runR9(
                b2.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec(
                            "INSERT OR IGNORE INTO buy_intents (chain, token, wallet, amount_in_wei, state, created_block, created_ts) VALUES ('eth', '0x01', '0x02', '1', 'claimed', 1, 1)",
                        );
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[12] fails a step that writes a buy intent row (the entry runs)',
                r2.result === 'fail' && r2.failures.some((x) => x.startsWith('R9_ASSERTIONS[12]: buy_intents holds')),
                JSON.stringify(r2.failures),
            );
            const b3 = fakeBackup(11);
            dropIntents(b3.folder);
            const r3 = runR9(
                b3.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (db) => {
                        migrateSchema(db);
                        db.exec('UPDATE chain_state SET last_updated_ts = last_updated_ts + 1');
                        db.exec("INSERT OR REPLACE INTO chain_state (chain, last_seen_block, last_updated_ts) VALUES ('r9-selftest', 1, 1)");
                        db.exec("DELETE FROM chain_state WHERE chain = 'r9-selftest'");
                        db.exec('UPDATE db_meta SET owner_wallet = owner_wallet WHERE id = 1');
                        db.exec("UPDATE pause_state SET reason = 'r9 self-test' WHERE id = 1");
                    },
                },
                quiet,
            );
            rec(
                'R9_ASSERTIONS[12] fails a version 12 step that changes another table (the entry runs)',
                r3.result === 'fail' && r3.failures.some((x) => x.startsWith('R9_ASSERTIONS[12]: table pause_state changed across the version 12 step')),
                JSON.stringify(r3.failures),
            );
        }
        {
            // 2147483646 is never a process: a Windows pid is a multiple of 4, and it is far above any POSIX pid_max.
            const b = fakeBackup();
            fs.mkdirSync(path.join(b.root, `${WORK_PREFIX}2147483646-deadbeef`));
            fs.writeFileSync(path.join(b.root, `${WORK_PREFIX}2147483646-deadbeef`, 'bot.db'), 'leftover');
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'a leftover r9-work folder from an earlier run (its pid no longer a process) is swept before the copy',
                r.result === 'pass' && !leftovers(b.root).length,
                JSON.stringify(r.failures),
            );
        }
        {
            // IN-58 (AUD-SCRIPTS-019): a folder named for a live pid (this process) is a run still in progress, and one
            // with no pid in its name cannot be judged: both are kept.
            const b = fakeBackup();
            const live = `${WORK_PREFIX}${process.pid}-abcd`;
            fs.mkdirSync(path.join(b.root, live));
            fs.mkdirSync(path.join(b.root, `${WORK_PREFIX}nopid`));
            const r = runR9(b.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            const kept = leftovers(b.root).sort();
            rec(
                'IN-58: the sweep keeps a work folder whose pid is live and one whose name carries no pid',
                r.result === 'pass' && JSON.stringify(kept) === JSON.stringify([live, `${WORK_PREFIX}nopid`].sort()),
                JSON.stringify({ kept, failures: r.failures }),
            );
            for (const n of kept) fs.rmSync(path.join(b.root, n), { recursive: true, force: true });
        }
        {
            // WR-55 (AUD-SCRIPTS-013): on the multi-version range 7 -> current, a step that rewrites a table
            // no version in the range declares (lp_baseline) fails the content-hash rule, and a step that
            // flips a zero-amount open buy's status fails entry 9's counts (9 is not the last step).
            const seed55 = (folder: string) => {
                const db = new Database(path.join(folder, 'data', 'bot.db'));
                try {
                    db.prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xTokenZ', 'eth', 'buy', '0', '0xz1', 'pending', 7000, 'uniswap-v2')",
                    ).run();
                    db.prepare(
                        "INSERT INTO lp_baseline (trade_id, pool_type, pair_or_pool_address, v2_token0_reserve, v2_token1_reserve, v2_lp_total_supply, snapshot_block, snapshot_ts) VALUES (1, 'v2', '0x3333333333333333333333333333333333333333', '1000', '5', '70', 18000001, 1700000012)",
                    ).run();
                } finally {
                    db.close();
                }
            };
            const bad = (sql: string) => (d: Database.Database) => {
                const before = Number(d.pragma('user_version', { simple: true }));
                migrateSchema(d);
                if (before < CURRENT_SCHEMA_VERSION) d.exec(sql);
            };
            const b0 = fakeBackup(7);
            seed55(b0.folder);
            const r0 = runR9(b0.folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: ok }, quiet);
            rec(
                'WR-55: a clean 7 -> current run of a copy with an lp_baseline row and a zero-amount open buy passes the content-hash rule and entry 9',
                r0.result === 'pass',
                JSON.stringify(r0.failures),
            );
            const b1 = fakeBackup(7);
            seed55(b1.folder);
            const r1 = runR9(
                b1.folder,
                CURRENT_SCHEMA_VERSION,
                { allowTempRoot: true, verifyBackup: ok, migrate: bad('UPDATE lp_baseline SET snapshot_block = snapshot_block + 1') },
                quiet,
            );
            rec(
                'WR-55: a 7 -> current step that rewrites lp_baseline fails (R9_TABLES_CHANGED_BY declares no change to it)',
                r1.result === 'fail' && r1.failures.some((x) => x.startsWith('table lp_baseline changed across the upgrade')),
                JSON.stringify(r1.failures),
            );
            const b2 = fakeBackup(7);
            seed55(b2.folder);
            const r2 = runR9(
                b2.folder,
                CURRENT_SCHEMA_VERSION,
                { allowTempRoot: true, verifyBackup: ok, migrate: bad("UPDATE trades SET status = 'sold' WHERE token = '0xTokenZ'") },
                quiet,
            );
            rec(
                "WR-55: a 7 -> current step that flips a zero-amount open buy's status fails entry 9's open-position count",
                r2.result === 'fail' && r2.failures.some((x) => x.startsWith('R9_ASSERTIONS[9]: open positions')),
                JSON.stringify(r2.failures),
            );
        }
        {
            // WR-56 (AUD-SCRIPTS-014): db:upgrade's own sequence on a version 9 copy holding a 'mainnet' buy
            // and its 'mainnet' partial_sell beside an 'eth' position. The schema steps run inside the
            // upgrade's exclusive transaction, the legacy rewrite moves both rows to 'eth' (one chain key
            // with both positions' exposure), and the pre-facts read with the fold give exactly those values.
            const b = fakeBackup(9);
            const db = new Database(path.join(b.folder, 'data', 'bot.db'));
            try {
                db.prepare(
                    "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES ('0xToken9', 'mainnet', 'buy', '1', '0x91', 'pending', 6000, 'uniswap-v2')",
                ).run();
                db.prepare(
                    "INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES ('0xToken9', 'mainnet', 'partial_sell', '500', '400000000000000000', '1000', '0x92', 'sold', 6100, 'uniswap-v2')",
                ).run();
            } finally {
                db.close();
            }
            let inTx: boolean | null = null;
            const r = runR9(
                b.folder,
                CURRENT_SCHEMA_VERSION,
                {
                    allowTempRoot: true,
                    verifyBackup: ok,
                    migrate: (d) => {
                        inTx ??= d.inTransaction;
                        migrateSchema(d);
                    },
                },
                quiet,
            );
            rec(
                "WR-56: R9 runs db:upgrade's sequence (the steps inside the exclusive transaction, then the 'mainnet' rewrite) and judges the risk facts with the rewrite folded in",
                r.result === 'pass' &&
                    readNow(() => inTx) === true &&
                    r.legacy_mainnet_rows === 2 &&
                    r.legacy_upgrade?.mainnet_normalized === 2 &&
                    r.second_migration_unchanged === true,
                JSON.stringify({ inTx, failures: r.failures, legacy: r.legacy_upgrade }),
            );
        }
        {
            // Plan 24-14 Task 6: the R10 preflight rehearsal on an unmigrated synthetic schema-7 copy
            // holding a legacy 'mainnet' row; the real preflight CLI runs in a railed child.
            const b = fakeBackup(7);
            const legacy = new Database(path.join(b.folder, 'data', 'bot.db'));
            try {
                legacy
                    .prepare(
                        "INSERT INTO trades (token, chain, action, amount_in, status, timestamp) VALUES ('0xToken3', 'mainnet', 'buy', '0.01', 'sold', 1000)",
                    )
                    .run();
            } finally {
                legacy.close();
            }
            const before = createHash('sha256')
                .update(fs.readFileSync(path.join(b.folder, 'data', 'bot.db')))
                .digest('hex');
            const r = await runPreflightRehearsal(b.folder, { allowTempRoot: true, verifyBackup: ok }, quiet);
            const after = createHash('sha256')
                .update(fs.readFileSync(path.join(b.folder, 'data', 'bot.db')))
                .digest('hex');
            rec(
                `--preflight-rehearsal: an unmigrated schema-7 copy gets the pending NOTE (7 \u2192 ${CURRENT_SCHEMA_VERSION} and the legacy row), is left unchanged, no secret value is printed, the work folder is removed, the backup's own file untouched`,
                r.result === 'pass' &&
                    r.userVersion === 7 &&
                    r.legacy_mainnet_rows === 1 &&
                    r.pendingNotes.length === 1 &&
                    must(r.pendingNotes[0], 'the one pending note').includes(`schema upgrade pending: 7 \u2192 ${CURRENT_SCHEMA_VERSION}`) &&
                    must(r.pendingNotes[0], 'the one pending note').includes("legacy data pending: 1 trades row(s) stamped chain 'mainnet'") &&
                    r.copyUnchanged === true &&
                    r.secretValuesSeen === 0 &&
                    (r.preflightExit === 0 || r.preflightExit === 1) &&
                    r.work_folder_removed &&
                    !leftovers(b.root).length &&
                    before === after,
                JSON.stringify(r),
            );
            const unverified = await runPreflightRehearsal(
                b.folder,
                { allowTempRoot: true, verifyBackup: () => ({ ok: false, detail: 'fixture: not verified' }) },
                quiet,
            );
            rec(
                '--preflight-rehearsal refuses an unverified backup (AC-56)',
                unverified.result === 'fail' && unverified.failures.some((x) => x.includes('not verified')) && unverified.preflightExit === null,
                JSON.stringify(unverified.failures),
            );
        }
    } catch (e) {
        rec('self-test crashed', false, e instanceof Error ? (e.stack ?? e.message) : String(e));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
    for (const [l, okk, d] of results) console.log(`check-real-db-migration self-test: ${okk ? 'PASS' : 'FAIL'} — ${l}${okk ? '' : ` (${d})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`check-real-db-migration self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (import.meta.main) {
    // Plan 27-18 (D-15): the entry initializes the logger (migrateSchema logs each step), at the level the logger
    // read from LOG_LEVEL when it loaded before.
    initLogger({ level: readEnvText('LOG_LEVEL') });
    cli(process.argv.slice(2)).then(
        (code) => {
            process.exitCode = code;
        },
        (e: unknown) => {
            console.error(
                `check-real-db-migration: ${e instanceof UsageError ? '' : 'crash: '}${e instanceof Error ? (e instanceof UsageError ? e.message : (e.stack ?? e.message)) : String(e)}`,
            );
            process.exitCode = 2;
        },
    );
}
