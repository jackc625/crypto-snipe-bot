import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { logger } from '../logger.ts';
import { AlreadyInitializedError, NotInitializedError } from '../../config/initErrors.ts';
import { findRepoRoot } from '../repoRoot.ts';
import { assertNotProdDbUnderVitest, openGuardedDb, refusal, resolveDbPath } from './dbPath.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema, normalizeLegacyMainnetRowsOn, runLegacyDataUpgrade } from './dbSchema.ts';

// Phase 27 plan 27-18 (STRUCT-04, AC-21 to AC-24; CONTEXT D-08, D-16; RESEARCH Patterns 5a, 5b): an explicit-init
// module. Loading it opens nothing: the connection stays unset until initDb() runs, which opens the guarded
// database in the order the module-level code used (the Vitest checks, openGuardedDb's refusals first, the
// pragmas, the fresh-test-database migration) and then prepares every statement on that connection. requireDb()
// is the raw connection (the former `db` export); each exported statement is a stand-in with the statement's
// method surface, so its callers do not change. Anything that reaches the connection before initDb() throws
// NotInitializedError and opens nothing by itself (no lazy auto-init, D-ROLLBACK); a second initDb() throws
// AlreadyInitializedError.

const MODULE_NAME = 'database';

let conn: Database.Database | null = null;
let dbFilePath: string | null = null;

/** One statement prepared by initDb (or at once, when it is defined after initDb). */
interface StatementSlot {
    readonly prepare: (connection: Database.Database) => Database.Statement;
    statement: Database.Statement | null;
}

const slots: StatementSlot[] = [];

function preparedOf(slot: StatementSlot): Database.Statement {
    if (slot.statement === null) throw new NotInitializedError(MODULE_NAME, 'a prepared statement was used');
    return slot.statement;
}

/**
 * The stand-in for a statement initDb prepares: every member forwards to the real better-sqlite3 statement
 * (the same objects and errors), and throws NotInitializedError before initDb. The methods that set a mode
 * (pluck, expand, raw, safeIntegers, bind) return the real statement, as the statement's own methods do.
 */
class StatementStandIn {
    readonly #slot: StatementSlot;

    constructor(slot: StatementSlot) {
        this.#slot = slot;
    }

    run(...params: unknown[]): Database.RunResult {
        return preparedOf(this.#slot).run(...params);
    }
    get(...params: unknown[]): unknown {
        return preparedOf(this.#slot).get(...params);
    }
    all(...params: unknown[]): unknown[] {
        return preparedOf(this.#slot).all(...params);
    }
    iterate(...params: unknown[]): IterableIterator<unknown> {
        return preparedOf(this.#slot).iterate(...params);
    }
    pluck(toggle?: boolean): Database.Statement {
        return preparedOf(this.#slot).pluck(toggle);
    }
    expand(toggle?: boolean): Database.Statement {
        return preparedOf(this.#slot).expand(toggle);
    }
    raw(toggle?: boolean): Database.Statement {
        return preparedOf(this.#slot).raw(toggle);
    }
    safeIntegers(toggle?: boolean): Database.Statement {
        return preparedOf(this.#slot).safeIntegers(toggle);
    }
    bind(...params: unknown[]): Database.Statement {
        return preparedOf(this.#slot).bind(...params);
    }
    columns(): Database.ColumnDefinition[] {
        return preparedOf(this.#slot).columns();
    }
    get database(): Database.Database {
        return preparedOf(this.#slot).database;
    }
    get source(): string {
        return preparedOf(this.#slot).source;
    }
    get reader(): boolean {
        return preparedOf(this.#slot).reader;
    }
    get readonly(): boolean {
        return preparedOf(this.#slot).readonly;
    }
    get busy(): boolean {
        return preparedOf(this.#slot).busy;
    }
}

/**
 * A module-level prepared statement (D-16): the SQL text, or a function that prepares the statement on a
 * connection. initDb prepares it on its connection; a statement defined after initDb is prepared at once.
 */
export function preparedStatement(sql: string | ((connection: Database.Database) => Database.Statement)): Database.Statement {
    const slot: StatementSlot = { prepare: typeof sql === 'string' ? (c) => c.prepare(sql) : sql, statement: null };
    slots.push(slot);
    if (conn !== null) slot.statement = slot.prepare(conn);
    return new StatementStandIn(slot) as unknown as Database.Statement;
}

/** What initDb needs: the DB_PATH setting (unset or empty: the mode's default) and whether this is a Vitest run. */
interface InitDbOptions {
    path: string | undefined;
    vitest: boolean;
}

/**
 * Open the database and prepare the statements, once per process. The path is anchored to the repository root,
 * never the directory the process started in (SAFE-05).
 */
export function initDb(opts: InitDbOptions): void {
    if (conn !== null) throw new AlreadyInitializedError(MODULE_NAME);
    const vitest = opts.vitest;
    const repoRoot = findRepoRoot(import.meta.filename);
    const dbPath = resolveDbPath(opts.path, repoRoot, { vitest });

    if (vitest) {
        // Src-layer tripwire (SAFE-02): under Vitest the live data folder can never be opened from
        // here, independently of the setup-layer rails.
        assertNotProdDbUnderVitest(dbPath, repoRoot);
        // Tests create fresh DBs; a temp folder may not exist yet.
        const dbDir = path.dirname(dbPath);
        if (!fs.existsSync(dbDir)) {
            fs.mkdirSync(dbDir, { recursive: true });
        }
    }

    // Plan 24-14 Task 5 (AUD-DB-006, OD-74, D-54) and plan 24-23 Task 3 (AUD-DB-030): initializing this
    // module never changes the database. openGuardedDb reads the schema facts from a probe copy and
    // makes every refusal before its read-write open, so no pragma or write happens first (SAFE-05): a
    // newer schema, (outside Vitest) a missing or uninitialised file, a database below this build's
    // schema (DB_REFUSED_OLDER_SCHEMA), and one at the current schema that still holds legacy data (a
    // trades row stamped 'mainnet', or a .bot-state.json in this working folder waiting for an empty
    // trades table: DB_REFUSED_PENDING_UPGRADE), the last two naming npm run db:upgrade, which upgrades
    // after a verified backup. A refusal never closes a read-write connection (closing the last
    // connection of a WAL database checkpoints it, a write). The one exception is today's: under Vitest
    // a missing, empty or version-0 file is a fresh test database, created and migrated below.
    const opened = openGuardedDb(dbPath, { vitest, current: CURRENT_SCHEMA_VERSION, legacyCwd: process.cwd() });
    const creatingTestDb = vitest && (opened.pragma('user_version', { simple: true }) as number) === 0;

    // Enable WAL mode for concurrent reads during monitoring loops
    opened.pragma('journal_mode = WAL');
    // synchronous = FULL (AUD-DB-021, D-12): every commit syncs the WAL before it returns, so a
    // just-written position record survives a power loss or OS crash. Under NORMAL a WAL database
    // keeps committed frames across a process crash but can roll back its last commits on a power
    // loss or OS crash.
    opened.pragma('synchronous = FULL');
    // Wait 5s for locks instead of failing immediately
    opened.pragma('busy_timeout = 5000');

    // --- Schema Migration ---
    // The schema and its migrations live in ./dbSchema.ts, shared with scripts/db-init.ts and
    // scripts/db-upgrade.ts. Plan 24-14 Task 5 (AUD-DB-006, D-54): they run here only for the fresh
    // Vitest test database; an existing database is upgraded only by npm run db:upgrade.

    if (creatingTestDb) {
        migrateSchema(opened);
        runLegacyDataUpgrade(opened, process.cwd());
    }

    // The statements, on this connection, in the order their modules defined them.
    for (const slot of slots) slot.statement = slot.prepare(opened);
    conn = opened;
    dbFilePath = dbPath;
}

/** Whether initDb has run in this module instance. */
export function isDbInitialized(): boolean {
    return conn !== null;
}

/** The open connection (D-16: the former `db` export). Throws NotInitializedError before initDb. */
export function requireDb(): Database.Database {
    if (conn === null) throw new NotInitializedError(MODULE_NAME, 'the connection was used');
    return conn;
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
export function normalizeLegacyMainnetRows(database: Database.Database = requireDb()): void {
    // Plan 24-14 Task 5: the same UPDATE, from dbSchema.ts (where db:upgrade reaches it without
    // loading this module). No longer called at module load (AUD-DB-006, D-54).
    const changes = normalizeLegacyMainnetRowsOn(database);
    if (changes > 0) {
        logger.info({ rowsNormalized: changes }, 'Normalized legacy mainnet → eth chain identifiers in trades table');
    }
}

// --- Exports ---

export function closeDb(): void {
    requireDb().close();
    logger.info('Database connection closed');
}

/** The resolved absolute path of the database this process opened. */
export function getDbFilePath(): string {
    if (dbFilePath === null) throw new NotInitializedError(MODULE_NAME, 'the database path was read');
    return dbFilePath;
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
    requireDb().pragma('wal_checkpoint(FULL)');
}

/** What claimOrCheckDbOwner found: the database's owner wallet (lowercase) and whether this call claimed it. */
export interface DbOwnerResult {
    owner: string;
    claimed: boolean;
}

const WALLET_ADDRESS_RE = /^0x[0-9a-f]{40}$/;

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
        throw refusal(
            'DB_REFUSED_BAD_WALLET',
            `DB_REFUSED_BAD_WALLET: ${JSON.stringify(walletAddress)} is not a wallet address; the database owner cannot be checked`,
        );
    }
    const db = requireDb();
    const result = db
        .transaction((): DbOwnerResult => {
            const row = db.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null } | undefined;
            if (row === undefined) {
                throw refusal(
                    'DB_REFUSED_NO_OWNER_RECORD',
                    `DB_REFUSED_NO_OWNER_RECORD: database at ${getDbFilePath()} has no db_meta owner row; refusing to start rather than run without knowing which wallet owns it`,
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
        throw refusal(
            'DB_REFUSED_OTHER_WALLET',
            `DB_REFUSED_OTHER_WALLET: database at ${getDbFilePath()} belongs to wallet ${result.owner}; this bot's wallet is ${wallet}. ` +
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
    return requireDb().transaction(fn)();
}
