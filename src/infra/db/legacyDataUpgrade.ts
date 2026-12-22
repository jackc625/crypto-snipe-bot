import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { logger } from '../logger.ts';

// ---------------------------------------------------------------------------
// The legacy data upgrade (plan 24-14 Task 5: AUD-DB-006, OD-74, D-54)
// ---------------------------------------------------------------------------
//
// Two data-changing steps used to run on EVERY import of src/utils/db.ts: the import of a
// pre-Phase-4 .bot-state.json into an empty trades table (rows inserted, the file renamed to .bak)
// and the rewrite of legacy chain 'mainnet' rows to 'eth' (Phase 15, CHAIN-02, D-A1: a WHERE
// chain = 'eth' lookup would miss a 'mainnet' row and re-snipe an already-sniped token). They now
// run only in the deliberate upgrade (npm run db:upgrade, after its verified backup) and in the
// Vitest creation path of a fresh test database. A bot start on a database that still holds
// either is refused (DB_REFUSED_PENDING_UPGRADE, src/utils/dbPath.ts), read-only.
// This module opens no database: the caller hands its own connection in.

/** The legacy JSON state file's name, looked for in the working folder (as db.ts always did). */
const LEGACY_JSON_STATE_FILE = '.bot-state.json';

/**
 * What the legacy upgrade would change on this database, read-only: each item in plain words, an
 * empty list when nothing is pending. A trades row stamped chain 'mainnet', or a .bot-state.json in
 * `cwd` while the trades table is empty (the two conditions under which the import-time steps
 * wrote).
 */
export function pendingLegacyItems(database: Database.Database, cwd: string): string[] {
    const items: string[] = [];
    const hasTrades = database.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trades'`).get() !== undefined;
    const mainnet = hasTrades ? (database.prepare(`SELECT COUNT(*) AS c FROM trades WHERE chain = 'mainnet'`).get() as { c: number }).c : 0;
    if (mainnet > 0) items.push(`${mainnet} trades row(s) stamped chain 'mainnet' to rewrite to 'eth'`);
    const tradeCount = hasTrades ? (database.prepare('SELECT COUNT(*) AS c FROM trades').get() as { c: number }).c : 0;
    if (tradeCount === 0 && fs.existsSync(path.join(cwd, LEGACY_JSON_STATE_FILE)))
        items.push(`${LEGACY_JSON_STATE_FILE} to import into the empty trades table`);
    return items;
}

export interface LegacyUpgradeResult {
    /** Rows the JSON import inserted. */
    jsonImported: number;
    /** trades rows rewritten from chain 'mainnet' to 'eth'. */
    mainnetNormalized: number;
    /** Where the imported JSON file went (<name>.bak), or null when nothing was imported or the rename waits. */
    jsonRenamedTo: string | null;
    /**
     * The imported JSON file still to rename, when the connection was inside the caller's own
     * transaction (npm run db:upgrade holds one): the caller renames it with finishLegacyJsonRename
     * after its COMMIT, so a rolled-back upgrade never loses the file. Null otherwise.
     */
    jsonRenamePending: string | null;
}

/** Thrown when a legacy JSON file waits for an empty trades table but cannot be read as JSON. */
class LegacyJsonUnreadableError extends Error {
    readonly code = 'DB_UPGRADE_LEGACY_JSON_UNREADABLE' as const;
    constructor(file: string, why: string) {
        super(
            `DB_UPGRADE_LEGACY_JSON_UNREADABLE: ${file} cannot be read as JSON (${why}); nothing was imported or changed by the legacy upgrade. Move the file out of the working folder (or repair it) and run the upgrade again.`,
        );
        this.name = 'LegacyJsonUnreadableError';
    }
}

/**
 * The legacy data upgrade on the connection it is given: the .bot-state.json import (only into an
 * empty trades table, as before) and then the 'mainnet' -> 'eth' rewrite, in ONE transaction; the
 * JSON file is renamed to .bak only after that transaction committed. Idempotent: on a database with
 * nothing pending it changes nothing. A JSON file that cannot be parsed throws
 * LegacyJsonUnreadableError before any write (fail closed: the bot keeps refusing until the
 * operator moves it; before Phase 24 the import logged a warning and the next start retried).
 */
export function runLegacyDataUpgrade(database: Database.Database, cwd: string): LegacyUpgradeResult {
    const jsonPath = path.join(cwd, LEGACY_JSON_STATE_FILE);
    let sniped: Record<string, { txHash?: string; timestamp?: number; status?: string }> | null = null;
    if (fs.existsSync(jsonPath)) {
        const count = (database.prepare('SELECT COUNT(*) AS c FROM trades').get() as { c: number }).c;
        if (count === 0) {
            try {
                const state = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as {
                    sniped?: Record<string, { txHash?: string; timestamp?: number; status?: string }>;
                };
                sniped = state.sniped || {};
            } catch (e) {
                throw new LegacyJsonUnreadableError(jsonPath, (e as Error).message);
            }
        }
    }

    // Historical: the pre-Phase-4 JSON state file had no chain field because the bot was single-chain
    // ETH. Rows imported here are stamped 'mainnet' for historical fidelity and rewritten to 'eth'
    // (the canonical runtime identifier from chainRegistry.ts) by the normalization in the same
    // transaction. Only the exact literal 'mainnet' is rewritten; 'bsc', 'base', 'arb' are untouched.
    const validStatuses = new Set(['pending', 'sold', 'failed']);
    const upgrade = database.transaction(() => {
        let imported = 0;
        if (sniped !== null) {
            const insert = database.prepare(`
                INSERT INTO trades (token, chain, action, tx_hash, timestamp, status)
                VALUES (?, 'mainnet', 'buy', ?, ?, ?)
            `);
            for (const [token, info] of Object.entries(sniped)) {
                const status = info.status && validStatuses.has(info.status) ? info.status : 'pending';
                insert.run(
                    token.toLowerCase(),
                    info.txHash || null,
                    info.timestamp ? Math.floor(info.timestamp / 1000) : Math.floor(Date.now() / 1000),
                    status,
                );
                imported += 1;
            }
        }
        const normalized = normalizeLegacyMainnetRowsOn(database);
        return { imported, normalized };
    });
    const { imported, normalized } = upgrade();

    let renamedTo: string | null = null;
    let renamePending: string | null = null;
    if (sniped !== null) {
        // Inside the caller's transaction the rows are not committed yet: the rename waits for it.
        if (database.inTransaction) renamePending = jsonPath;
        else renamedTo = finishLegacyJsonRename(jsonPath);
        logger.info({ migrated: imported }, 'Migrated .bot-state.json to SQLite');
    }
    if (normalized > 0) logger.info({ rowsNormalized: normalized }, 'Normalized legacy mainnet → eth chain identifiers in trades table');
    return { jsonImported: imported, mainnetNormalized: normalized, jsonRenamedTo: renamedTo, jsonRenamePending: renamePending };
}

/** Rename an imported legacy JSON file to <name>.bak (after the rows it held are committed). Returns the new path. */
export function finishLegacyJsonRename(jsonPath: string): string {
    const to = `${jsonPath}.bak`;
    fs.renameSync(jsonPath, to);
    return to;
}

/** The 'mainnet' -> 'eth' rewrite on the given connection; returns the rows changed. */
export function normalizeLegacyMainnetRowsOn(database: Database.Database): number {
    return database.prepare(`UPDATE trades SET chain = 'eth' WHERE chain = 'mainnet'`).run().changes;
}
