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
// Since plan 24-31 Task 2 (AUD-DB-043, 24-REVIEW.md IN-76) the owner claim is read back inside the
// transaction: a database another wallet owns refuses (DB_REFUSED_OTHER_WALLET, both wallets named)
// and one with no db_meta row refuses (DB_REFUSED_NO_OWNER_RECORD), both rolled back, the bot's own
// refusals at start (src/utils/db.ts claimOrCheckDbOwner); the result says whether this run claimed
// the owner or found it already this wallet's.
// Any error after BEGIN rolls the whole transaction back and is rethrown. A legacy JSON file imported
// here is NOT renamed: runLegacyDataUpgrade sees the open transaction and returns it as
// jsonRenamePending, and the caller renames it with finishLegacyJsonRename after this returns (the
// rows are committed by then), so a rolled-back upgrade never loses the file.
//
// This module opens no database: the caller hands its own connection in. It never loads
// src/utils/db.ts (which opens DB_PATH at load).

import type Database from 'better-sqlite3';
import { readNow } from '../guardReads.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema, normalizeLegacyMainnetRowsOn, runLegacyDataUpgrade, type LegacyUpgradeResult } from './dbSchema.ts';

/** Thrown when BEGIN EXCLUSIVE itself fails (no transaction was opened); `cause` is SQLite's error. */
export class UpgradeBeginError extends Error {
    constructor(cause: unknown) {
        super(`BEGIN EXCLUSIVE failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
        this.name = 'UpgradeBeginError';
    }
}

/**
 * The owner claim refused inside the upgrade (plan 24-31, AUD-DB-043): `code` is the bot's own refusal
 * code at start (src/utils/db.ts claimOrCheckDbOwner). Thrown after BEGIN, so the upgrade rolls back.
 */
export class UpgradeOwnerError extends Error {
    readonly code: 'DB_REFUSED_OTHER_WALLET' | 'DB_REFUSED_NO_OWNER_RECORD';

    constructor(code: 'DB_REFUSED_OTHER_WALLET' | 'DB_REFUSED_NO_OWNER_RECORD', message: string) {
        super(message);
        this.name = 'UpgradeOwnerError';
        this.code = code;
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
     * db_meta.owner_wallet is still NULL (D-08, AUD-DB-034), then read back: another wallet's database or a
     * missing db_meta row throws UpgradeOwnerError and rolls back (AUD-DB-043). db:upgrade passes its
     * wallet; R9 passes a fixture wallet (AUD-SCRIPTS-025).
     */
    ownerWallet?: string;
}

export interface UpgradeTransactionResult {
    from: number;
    to: number;
    legacy: LegacyUpgradeResult;
    /** The owner after the claim, lower-cased, and whether this run claimed it (true) or found it already this wallet's (false); absent without ownerWallet. */
    owner?: { wallet: string; claimed: boolean };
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
        // Plan 24-31 (AUD-DB-043): the claim's outcome is read back in the same transaction, so a database
        // another wallet owns, or one with no db_meta row, is refused here and never reported upgraded.
        let ownerResult: UpgradeTransactionResult['owner'];
        if (opts.ownerWallet !== undefined) {
            const owner = opts.ownerWallet.toLowerCase();
            if (!/^0x[0-9a-f]{40}$/.test(owner))
                throw new Error(`runUpgradeTransaction: ownerWallet ${JSON.stringify(opts.ownerWallet)} is not a wallet address`);
            const claimed = db.prepare('UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL').run(owner).changes === 1;
            const row = db.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null } | undefined;
            if (row === undefined) {
                throw new UpgradeOwnerError(
                    'DB_REFUSED_NO_OWNER_RECORD',
                    'DB_REFUSED_NO_OWNER_RECORD: the database has no db_meta owner row after the migration, so it cannot be tied to a wallet; the upgrade is refused rather than leave a database the bot would refuse to start on',
                );
            }
            const stored = row.owner_wallet === null ? null : row.owner_wallet.toLowerCase();
            if (stored !== owner) {
                throw new UpgradeOwnerError(
                    'DB_REFUSED_OTHER_WALLET',
                    `DB_REFUSED_OTHER_WALLET: the database belongs to wallet ${stored ?? '(none)'}; this upgrade's wallet is ${owner}. ` +
                        'The bot would refuse to start on it, so the upgrade is refused. Give each wallet its own database (DB_PATH), or run the upgrade with the owning wallet.',
                );
            }
            ownerResult = { wallet: owner, claimed };
        }
        const to = Number(db.pragma('user_version', { simple: true }));
        if (to !== current) throw new Error(`after the migration the database reports schema ${to}, expected ${current}`);
        db.exec('COMMIT');
        return { from, to, legacy, ...(ownerResult === undefined ? {} : { owner: ownerResult }) };
    } catch (err) {
        if (readNow(() => db.inTransaction)) {
            try {
                db.exec('ROLLBACK');
            } catch {
                // SQLite discards an uncommitted transaction when its handle goes; the original error is what matters
            }
        }
        throw err;
    }
}
