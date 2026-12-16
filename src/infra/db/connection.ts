import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { logger } from '../logger.ts';
import { findRepoRoot } from '../repoRoot.ts';
import { assertNotProdDbUnderVitest, openGuardedDb, resolveDbPath } from './dbPath.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema, normalizeLegacyMainnetRowsOn, runLegacyDataUpgrade } from './dbSchema.ts';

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
export const db = openGuardedDb(DB_PATH, { vitest, current: CURRENT_SCHEMA_VERSION, legacyCwd: process.cwd() });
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

/**
 * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): run `fn`'s writes in one SQLite transaction (all of them
 * or none; a throw rolls every write back). src/exitEngine.ts runs a genuine close's writes through it.
 */
export function runInTransaction<T>(fn: () => T): T {
    return db.transaction(fn)();
}
