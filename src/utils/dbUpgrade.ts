// src/utils/dbUpgrade.ts
//
// Phase 24 plan 24-22 Task 5 (AUD-SCRIPTS-014, 24-REVIEW.md WR-56): the body of `npm run db:upgrade`
// as one function, so the script (scripts/db-upgrade.ts) and R9, the real-database-copy migration
// check (scripts/check-real-db-migration.ts), run exactly the same sequence:
//   BEGIN EXCLUSIVE, inHold (the caller's checks inside the hold), migrateSchema (every step's
//   db.transaction() then runs as a SAVEPOINT inside this one transaction), runLegacyDataUpgrade
//   (the .bot-state.json import and the 'mainnet' -> 'eth' rewrite), the owner claim (when the caller
//   names its wallet), a user_version check, COMMIT.
// Since plan 24-23 (AUD-DB-040) the stored rows' 'mainnet' -> 'eth' rewrite also runs right before
// migrateSchema, so step 11's chain-keyed backfill sees one chain name.
// Any error after BEGIN rolls the whole transaction back and is rethrown. A legacy JSON file imported
// here is NOT renamed: runLegacyDataUpgrade sees the open transaction and returns it as
// jsonRenamePending, and the caller renames it with finishLegacyJsonRename after this returns (the
// rows are committed by then), so a rolled-back upgrade never loses the file.
//
// This module opens no database: the caller hands its own connection in. It never loads
// src/utils/db.ts (which opens DB_PATH at load).

import type Database from 'better-sqlite3';
import { CURRENT_SCHEMA_VERSION, migrateSchema, normalizeLegacyMainnetRowsOn, runLegacyDataUpgrade, type LegacyUpgradeResult } from './dbSchema';

/** Thrown when BEGIN EXCLUSIVE itself fails (no transaction was opened); `cause` is SQLite's error. */
export class UpgradeBeginError extends Error {
    constructor(cause: unknown) {
        super(`BEGIN EXCLUSIVE failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
        this.name = 'UpgradeBeginError';
    }
}

export interface UpgradeTransactionOptions {
    /** Runs right after BEGIN EXCLUSIVE, before any write (db:upgrade: the database still equals its backup). Throw to refuse. */
    inHold?: (db: Database.Database) => void;
    /** The schema steps; migrateSchema unless a self-test passes a stand-in. */
    migrate?: (db: Database.Database) => void;
    /** The schema version the database must report before COMMIT (default CURRENT_SCHEMA_VERSION). */
    current?: number;
    /**
     * The configured wallet (a 0x address): claimed as the database's owner inside the transaction when
     * db_meta.owner_wallet is still NULL (D-08, AUD-DB-034). db:upgrade passes its wallet; R9 passes none.
     */
    ownerWallet?: string;
}

export interface UpgradeTransactionResult {
    from: number;
    to: number;
    legacy: LegacyUpgradeResult;
}

/**
 * Runs db:upgrade's sequence on `db` in one exclusive transaction and commits it; `cwd` is the folder
 * the legacy .bot-state.json is looked for in. Throws UpgradeBeginError when the exclusive lock cannot
 * be taken; any later error rolls back and is rethrown unchanged.
 */
export function runUpgradeTransaction(db: Database.Database, cwd: string, opts: UpgradeTransactionOptions = {}): UpgradeTransactionResult {
    const current = opts.current ?? CURRENT_SCHEMA_VERSION;
    if (db.inTransaction) throw new Error('runUpgradeTransaction needs a connection with no open transaction');
    try {
        db.exec('BEGIN EXCLUSIVE');
    } catch (err) {
        throw new UpgradeBeginError(err);
    }
    try {
        opts.inHold?.(db);
        const from = Number(db.pragma('user_version', { simple: true }));
        // Plan 24-23 (AUD-DB-040): the 'mainnet' -> 'eth' rewrite of the rows already stored runs BEFORE
        // the schema steps, because step 11's sell-to-buy link backfill matches on chain: run after it,
        // a buy still stamped 'mainnet' would never be linked to its sell stamped 'eth'. The legacy step
        // below still runs after them, for the JSON import (its rows are stamped 'mainnet' and rewritten
        // there); its count is added to this one, so legacy.mainnetNormalized is every row rewritten.
        const hasTrades = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trades'`).get() !== undefined;
        const normalizedBeforeSteps = hasTrades ? normalizeLegacyMainnetRowsOn(db) : 0;
        (opts.migrate ?? migrateSchema)(db);
        const afterSteps = runLegacyDataUpgrade(db, cwd);
        const legacy: LegacyUpgradeResult = { ...afterSteps, mainnetNormalized: normalizedBeforeSteps + afterSteps.mainnetNormalized };
        // Plan 24-23 Task 2 (AUD-DB-034, 24-REVIEW.md IN-26): D-08 has the database take the configured wallet
        // as its owner at migration. Only an unclaimed owner is written, lower-cased as claimOrCheckDbOwner
        // stores it; a database another wallet already owns is left as it is, and the bot's start refuses
        // it (DB_REFUSED_OTHER_WALLET).
        if (opts.ownerWallet !== undefined) {
            const owner = opts.ownerWallet.toLowerCase();
            if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new Error(`runUpgradeTransaction: ownerWallet ${JSON.stringify(opts.ownerWallet)} is not a wallet address`);
            db.prepare('UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL').run(owner);
        }
        const to = Number(db.pragma('user_version', { simple: true }));
        if (to !== current) throw new Error(`after the migration the database reports schema ${to}, expected ${current}`);
        db.exec('COMMIT');
        return { from, to, legacy };
    } catch (err) {
        if (db.inTransaction) {
            try {
                db.exec('ROLLBACK');
            } catch {
                // SQLite discards an uncommitted transaction when its handle goes; the original error is what matters
            }
        }
        throw err;
    }
}
