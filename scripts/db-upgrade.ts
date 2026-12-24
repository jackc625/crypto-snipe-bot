// scripts/db-upgrade.ts
//
// Phase 24 plan 24-14 Task 6 (OD-74, D-54; AUD-DB-006, AUD-DB-026): the one deliberate way to
// upgrade the bot's database. From 24-14 on the bot never changes its database by surprise: a start
// refuses a database below this build's schema (DB_REFUSED_OLDER_SCHEMA) or one still holding legacy
// data (DB_REFUSED_PENDING_UPGRADE), and `npm run preflight` only reports a pending upgrade. This
// script is the step the refusal names. It is never part of boot and no bot flag or env var runs it.
//
// Order (each step only after the one before it succeeded):
//   1. Node 26 or newer (scripts/lib/nodeFloor.ts, .nvmrc); --backup-root <folder> is required, must exist, and must be outside
//      the repo and outside OneDrive (backup-state.ts enforces the same, D-09).
//   2. The database path is resolved with the same function db.ts uses (DB_PATH, else
//      <repo>/data/bot.db) and printed. The script runs from the folder that holds data/bot.db (the
//      repo root): that folder is what the backup copies, so a database elsewhere is refused.
//   3. The file is probed read-only (the boot's own probe) and refused if missing, empty,
//      uninitialised or newer than this build (the bot's own refusal texts).
//   4. No bot may be using it (D-07, D-636). In this order, each before any backup or write:
//      - the machine-wide process lock for the configured wallet (acquireProcessLock(defaultLockDir(),
//        wallet), the lock the bot takes at start, D-07), held for the whole run;
//      - the per-user lock of a bot of an older build (the schema-7 build locked under its own home
//        folder): refuseIfLegacyPerUserLockHeld(legacyPerUserLockDirs(), wallet) reads, never creates,
//        that lock file in the two home folders the code can work out (src/utils/processLock.ts);
//      - the database itself: openDatabaseExclusively(dbPath) opens this script's one connection in
//        SQLite exclusive locking mode, and its first read is refused while any other process has the
//        database open (a bot of any build, user or home folder, or a program such as a database viewer).
//      A held lock or an open database stops the script with DB_UPGRADE_BOT_RUNNING: the database is not
//      touched and no backup is taken. Then one line names the one case these checks cannot see, a bot
//      of an older build started from another copy of the repo, on its own database, for this wallet
//      (before db:upgrade the operator confirms that no bot of any version is running, D-636). From that
//      first read until the close after the commit the connection holds the database's exclusive file
//      lock (exclusive locking mode keeps it when a transaction ends), so no other process can open and
//      read the database in between: a bot started during the backup fails its first read (SQLITE_BUSY)
//      and never runs. BEGIN EXCLUSIVE is then taken, and the version and the pending legacy items are
//      read inside that hold. BEGIN EXCLUSIVE alone would not do: in WAL mode it refuses only a writer
//      caught mid-transaction, never an idle connection, which is why the connection is opened in
//      exclusive locking mode first (D-636): that open refuses an idle connection and keeps every other
//      process out until the close after the commit.
//   5. Nothing pending (current schema, no legacy data): "nothing to upgrade", exit 0, no backup.
//   6. A fresh backup: scripts/backup-state.ts --source <repo> --dest <backup root>, then --verify
//      <the new dated folder>. A failed backup or verify stops the script with the database
//      untouched (DB_UPGRADE_BACKUP_FAILED). The transaction's hold is released while it copies and
//      taken again afterwards; in exclusive locking mode that ROLLBACK ends only the transaction, and the
//      connection keeps the database's file lock through the backup (step 4). The backup still reads
//      the files: backup-state.ts copies the raw bytes with plain fs reads and never opens them through
//      SQLite, SQLite's Windows lock bytes sit at the 1 GiB offset, outside the bytes a copy reads, and
//      in exclusive locking mode the WAL index lives in this process's memory, so the -shm byte-range
//      lock that once made the release necessary is never taken. The database's main file and -wal
//      must then still equal the backup's manifest (DB_UPGRADE_CHANGED_SINCE_BACKUP otherwise), the
//      second proof. Their sha256 values are computed in a child process, so no descriptor of the
//      database file is opened or closed in this process while the connection holds its lock (on Linux
//      and macOS SQLite's locks are per-process fcntl locks, which any close() of any descriptor of the
//      file drops).
//   7. Inside that exclusive hold, in this order (src/utils/dbSchema.ts): the stored rows' 'mainnet' ->
//      'eth' rewrite (normalizeLegacyMainnetRowsOn, before the steps so that step 11's chain-keyed
//      backfill sees one chain name, AUD-DB-040), then the schema steps (migrateSchema), then the
//      legacy JSON import (runLegacyDataUpgrade; the rows it imports are rewritten from 'mainnet' to
//      'eth' in the same step), then the database owner claim for the configured wallet (D-08: written
//      only while db_meta.owner_wallet is NULL) and its read-back (AUD-DB-043: a database another wallet
//      owns refuses DB_REFUSED_OTHER_WALLET naming both wallets, one with no db_meta row refuses
//      DB_REFUSED_NO_OWNER_RECORD, both rolled back), on this script's own connection, then COMMIT, all through
//      runUpgradeTransaction (src/utils/dbUpgrade.ts), the same function R9 runs on its copy; a legacy JSON file is
//      renamed to .bak only after that commit. Any failure rolls the whole upgrade back
//      (DB_UPGRADE_FAILED) and names the backup folder. The connection is closed only after the
//      commit (closing the last connection of a WAL database checkpoints it, a write), so a refusal
//      leaves the main file and its -wal exactly as they were.
//   8. Prints: upgraded <from> → <to>; legacy: <items or none>; backup: <folder>; owner: <wallet> (claimed | already)
//      If the post-commit rename of an imported .bot-state.json fails, a second line
//      "WARNING: .bot-state.json was imported but could not be renamed (<reason>); rename it by hand"
//      follows and the exit is still 0: the upgrade has committed (IN-54).
// It never loads src/utils/db.ts: that module opens DB_PATH at load and refuses exactly the older or
// legacy-pending database this script exists to upgrade (plan check round 1).
//
// Exit codes: 0 upgraded or nothing to upgrade, 1 refused or failed, 2 uncaught error.
//
// Usage (one line, from the repo root, with the bot stopped):
//   npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups

import { initConfig } from '../src/config/loadEnv.ts';
// Phase 25 plan 25-16 (CLEAN-04, D-03, D-11) and Phase 27 plan 27-19 (D-08, AC-30): runCli() calls the
// config init first (src/config/loadEnv.ts initConfig), which loads .env once, before anything reads a
// setting; every module imported here is inert when it loads. It holds LOG_LEVEL back: before the loader
// this script's logger read LOG_LEVEL before .env was loaded, so a LOG_LEVEL set only in .env stays ignored
// (Phase 29, OD-10). Under Vitest the file is skipped (the loader's VITEST gate).
// The Node-floor refusal right below
// (plan 25-24, scripts/lib/nodeFloor.ts) runs at import, before the config init, as app/main.ts's does; it
// reads no env, so nothing it does changes.
import './lib/requireNodeFloor.ts';
import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { must } from './lib/must.ts';
import { computeAddress } from 'ethers';
import { findRepoRoot } from '../src/infra/repoRoot.ts';
import { assertDbOpenable, canonicalDbPath, probeExistingDb, resolveDbPath } from '../src/infra/db/dbPath.ts';
import { CURRENT_SCHEMA_VERSION, finishLegacyJsonRename, pendingLegacyItems, type LegacyUpgradeResult } from '../src/infra/db/dbSchema.ts';
import { runUpgradeTransaction, UpgradeBeginError, UpgradeOwnerError } from '../src/infra/db/dbUpgrade.ts';
import {
    acquireProcessLock,
    defaultLockDir,
    legacyPerUserLockDirs,
    openDatabaseExclusively,
    ProcessLockError,
    refuseIfLegacyPerUserLockHeld,
} from '../src/infra/processLock.ts';
import { readEnvText } from '../src/config/envNumber.ts';
import { initLogger } from '../src/infra/logger.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

/** The database no longer equals the backup just taken (thrown inside the upgrade's hold, so it rolls back). */
class ChangedSinceBackupError extends Error {
    readonly changed: string[];
    constructor(changed: string[]) {
        super(changed.join('; '));
        this.changed = changed;
        this.name = 'ChangedSinceBackupError';
    }
}

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function refuse(code: string, message: string): never {
    fs.writeSync(2, `db-upgrade: refused: ${code}: ${message}\n`);
    process.exit(1);
}

function argValue(args: string[], name: string): string | undefined {
    for (const [i, arg] of args.entries()) {
        if (arg === name) return args[i + 1];
        if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
    }
    return undefined;
}

/** Accepts exactly what `new ethers.Wallet(key)` accepts (src/main.ts's rule), so the lock key is the bot's wallet. */
function walletAddress(): string {
    const raw = readEnvText('PRIVATE_KEY');
    const key = typeof raw === 'string' ? (raw.startsWith('0x') ? raw : `0x${raw}`) : '';
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
        refuse(
            'DB_UPGRADE_NO_WALLET',
            'PRIVATE_KEY is not a valid key, so the process lock for the bot wallet cannot be taken (the script must hold it to prove no bot is running)',
        );
    }
    return computeAddress(key).toLowerCase();
}

function isBusy(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || /database is locked|SQLITE_BUSY/i.test(err instanceof Error ? err.message : String(err));
}

/** Run backup-state.ts with the same Node; returns its stdout (throws on a non-zero exit). */
function runBackupState(repoRoot: string, args: string[]): string {
    const script = path.join(repoRoot, 'scripts', 'backup-state.ts');
    const r = cp.spawnSync(process.execPath, [script, ...args], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: process.env,
        maxBuffer: 64 * 1024 * 1024,
    });
    const out = `${mayBeMissing(r.stdout) ?? ''}${mayBeMissing(r.stderr) ?? ''}`;
    if (r.error) throw new Error(`backup-state.ts could not run: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`backup-state.ts ${String(args[0])} exited ${String(r.status)}:\n${out.trim()}`);
    return mayBeMissing(r.stdout) ?? '';
}

// Prints a JSON array: per file argument, the sha256 of its bytes, or null when it is absent or empty.
const SHA_CHILD_SCRIPT =
    "const fs=require('fs'),c=require('crypto');" +
    "process.stdout.write(JSON.stringify(process.argv.slice(1).map((f)=>{if(!fs.existsSync(f))return null;const b=fs.readFileSync(f);return b.length===0?null:c.createHash('sha256').update(b).digest('hex');})));";

/**
 * sha256 of each file's bytes, or null when it is absent or empty (backup-state lists an absent -wal as
 * ABSENT), computed in a child process (process.execPath, as runBackupState runs its child): this
 * process holds the database's exclusive lock on its one connection, and on Linux and macOS a close() of
 * any other descriptor of the file in this process would drop SQLite's lock (D-636).
 */
function shaOrNullInChild(files: string[]): (string | null)[] {
    const r = cp.spawnSync(process.execPath, ['-e', SHA_CHILD_SCRIPT, ...files], {
        encoding: 'utf8',
        env: process.env,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
    });
    if (r.error) throw new Error(`the hash child could not run: ${r.error.message}`);
    if (r.status !== 0)
        throw new Error(`the hash child exited ${String(r.status)}: ${`${mayBeMissing(r.stdout) ?? ''}${mayBeMissing(r.stderr) ?? ''}`.trim()}`);
    const out = JSON.parse(r.stdout) as unknown;
    if (!Array.isArray(out) || out.length !== files.length || !out.every((x) => x === null || (typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)))) {
        throw new Error(`the hash child printed ${JSON.stringify(r.stdout)}, not one sha256 or null per file`);
    }
    return out as (string | null)[];
}

/** The data/bot.db and data/bot.db-wal entries of the backup's manifest that no longer match the live files. */
function changedSinceBackup(folder: string, dbPath: string): string[] {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'MANIFEST.json'), 'utf8')) as {
        entries: Array<{ path: string; status: string; sha256: string | null }>;
    };
    const out: string[] = [];
    const pairs = [
        ['data/bot.db', dbPath],
        ['data/bot.db-wal', `${dbPath}-wal`],
    ] as const;
    const hashes = shaOrNullInChild(pairs.map(([, file]) => file));
    for (const [i, [rel]] of pairs.entries()) {
        const entry = manifest.entries.find((e) => e.path === rel);
        if (!entry) {
            out.push(`${rel} is not in the backup manifest`);
            continue;
        }
        const recorded = entry.status === 'PRESENT' ? entry.sha256 : null;
        const now = hashes[i];
        // An empty -wal holds no frame: the same as an absent one.
        const recordedEffective = rel === 'data/bot.db-wal' && entry.status === 'PRESENT' && recorded === EMPTY_SHA256 ? null : recorded;
        if (now !== recordedEffective) out.push(`${rel} differs from the backup (backup ${recordedEffective ?? 'absent'}, now ${now ?? 'absent'})`);
    }
    return out;
}

const EMPTY_SHA256 = crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');

function main(): void {
    const args = process.argv.slice(2);
    const backupRootArg = argValue(args, '--backup-root');
    if (!backupRootArg)
        refuse(
            'DB_UPGRADE_NO_BACKUP_ROOT',
            'pass --backup-root <folder outside the repo and outside OneDrive>; the upgrade always takes a fresh backup there first',
        );
    const backupRoot = path.resolve(backupRootArg);
    if (!fs.existsSync(backupRoot) || !fs.statSync(backupRoot).isDirectory())
        refuse('DB_UPGRADE_NO_BACKUP_ROOT', `the backup root ${backupRoot} does not exist; create it first`);

    const repoRoot = findRepoRoot(import.meta.filename);
    const dbPath = resolveDbPath(readEnvText('DB_PATH'), repoRoot, { vitest: false });
    say(`Database: ${dbPath}`);
    if (dbPath === ':memory:') refuse('DB_UPGRADE_BAD_SOURCE', 'DB_PATH is the in-memory database, which cannot be upgraded');
    const source = fs.realpathSync.native(process.cwd());
    const same = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
    if (!same(canonicalDbPath(dbPath), canonicalDbPath(path.join(source, 'data', 'bot.db')))) {
        refuse(
            'DB_UPGRADE_BAD_SOURCE',
            `run this from the folder that holds data/bot.db (the backup copies that folder); the database is ${dbPath}, the working folder is ${source}`,
        );
    }

    // 3. Read-only probe: the boot's own refusals for a missing, empty, uninitialised or newer file.
    const probe = probeExistingDb(dbPath);
    try {
        assertDbOpenable(dbPath, probe, { vitest: false, current: CURRENT_SCHEMA_VERSION });
    } catch (err) {
        const code = (err as { code?: unknown }).code;
        refuse(typeof code === 'string' || typeof code === 'number' ? String(code) : 'DB_UPGRADE_REFUSED', (err as Error).message);
    }

    // 4. No bot may be using the database: the bot's own process lock, held for the whole run ...
    const wallet = walletAddress();
    try {
        acquireProcessLock(defaultLockDir(), wallet);
    } catch (err) {
        if (err instanceof ProcessLockError && err.code === 'PROCESS_LOCK_HELD') {
            refuse(
                'DB_UPGRADE_BOT_RUNNING',
                `a bot holds the process lock for wallet ${wallet}; stop it first. The database was not touched and no backup was taken. (${err.message})`,
            );
        }
        throw err;
    }
    // ... no bot of an older build holding its per-user lock in either home folder the code can work
    // out, and no other process with the database open (D-636): this script's one connection is opened
    // in exclusive locking mode, and from its first read it keeps every other process out of the
    // database until the close after the commit. It is never closed before the upgrade commits: closing
    // the last connection of a WAL database checkpoints it (a write), so every refusal below ends the
    // process with the connection still open (the OS releases it, and SQLite discards an uncommitted
    // transaction), which leaves the main file and its -wal as they were.
    let db: ReturnType<typeof openDatabaseExclusively>;
    try {
        refuseIfLegacyPerUserLockHeld(legacyPerUserLockDirs(), wallet);
        db = openDatabaseExclusively(dbPath);
    } catch (err) {
        if (err instanceof ProcessLockError && (err.code === 'PROCESS_LOCK_HELD' || err.code === 'DB_OPEN_ELSEWHERE')) {
            refuse('DB_UPGRADE_BOT_RUNNING', `${err.message} The database was not touched and no backup was taken.`);
        }
        throw err;
    }
    say('Not checked: a bot of an older build started from another copy of the repo, on its own database, for this wallet; make sure none is running.');
    const rollBack = (): void => {
        if (!db.inTransaction) return;
        try {
            db.exec('ROLLBACK');
        } catch {
            // the process ends next; SQLite discards an uncommitted transaction when its handle goes
        }
    };
    // While the exclusive-mode connection holds its file lock no other process can even read the
    // database, so this busy refusal (and the UpgradeBeginError one after the backup) has no route from
    // another process; both stay as fail-closed code (a busy BEGIN still refuses, never fails open).
    const takeExclusive = (when: string): void => {
        try {
            db.exec('BEGIN EXCLUSIVE');
        } catch (err) {
            if (isBusy(err)) {
                refuse(
                    'DB_UPGRADE_BOT_RUNNING',
                    `another connection is writing to ${dbPath} (the exclusive lock was refused ${when}); stop whatever is using it first. The database was not touched${when === 'before the backup' ? ' and no backup was taken' : ''}.`,
                );
            }
            throw err;
        }
    };

    // 4b. Read what is pending inside the exclusive hold.
    takeExclusive('before the backup');
    const from = db.pragma('user_version', { simple: true }) as number;
    const pending = pendingLegacyItems(db, source);
    // The transaction ends while backup-state.ts copies the raw files and is taken again before any
    // write; in exclusive locking mode the connection keeps the database's file lock throughout, so no
    // other process reads or writes in between (step 6 re-checks the bytes as a second proof).
    rollBack();
    if (from === CURRENT_SCHEMA_VERSION && pending.length === 0) {
        say(`nothing to upgrade: ${dbPath} is at schema ${from} with no legacy data`);
        return;
    }

    // 5. A fresh, verified backup before any write.
    let folder = '';
    try {
        const out = runBackupState(repoRoot, ['--source', source, '--dest', backupRoot]);
        const m = /^dated folder:\s+(.+)$/m.exec(out);
        if (!m || !/^BACKUP OK$/m.test(out)) throw new Error(`backup-state.ts did not report BACKUP OK and its folder:\n${out.trim()}`);
        folder = must(m[1], 'the dated folder in the backup-state.ts output').trim();
        const verified = runBackupState(repoRoot, ['--verify', folder]);
        if (!/^VERIFY OK folder /m.test(verified)) throw new Error(`backup-state.ts --verify did not report VERIFY OK:\n${verified.trim()}`);
    } catch (err) {
        refuse('DB_UPGRADE_BACKUP_FAILED', `${(err as Error).message}\nThe database was not touched.`);
    }
    say(`backup: ${folder} (verified)`);

    // 6-7. runUpgradeTransaction (src/utils/dbUpgrade.ts, the sequence R9 also runs on its copy, WR-56):
    // the exclusive hold again; inside it, proof that the database is byte for byte what the backup
    // holds (its manifest's data/bot.db and data/bot.db-wal), so no write slipped in while the hold was
    // released; then migrateSchema, runLegacyDataUpgrade, the owner claim for this wallet (D-08: an unclaimed
    // db_meta.owner_wallet is set to it, AUD-DB-034), the user_version check and COMMIT. Every
    // failure after BEGIN is rolled back before the refusal below.
    let legacy: LegacyUpgradeResult;
    let owner: { wallet: string; claimed: boolean } | undefined;
    try {
        ({ legacy, owner } = runUpgradeTransaction(db, source, {
            ownerWallet: wallet,
            inHold: () => {
                const changed = changedSinceBackup(folder, dbPath);
                if (changed.length > 0) throw new ChangedSinceBackupError(changed);
            },
        }));
    } catch (err) {
        if (err instanceof UpgradeBeginError) {
            if (isBusy(err.cause)) {
                refuse(
                    'DB_UPGRADE_BOT_RUNNING',
                    `another connection is writing to ${dbPath} (the exclusive lock was refused after the backup); stop whatever is using it first. The database was not touched.`,
                );
            }
            throw err.cause;
        }
        if (err instanceof UpgradeOwnerError) {
            refuse(err.code, `${err.message}\nThe upgrade was rolled back; the backup taken first is ${folder}.`);
        }
        if (err instanceof ChangedSinceBackupError) {
            refuse(
                'DB_UPGRADE_CHANGED_SINCE_BACKUP',
                `${err.changed.join('; ')}: something wrote to the database after the backup; nothing was upgraded. Stop whatever is using it and run the upgrade again.`,
            );
        }
        refuse('DB_UPGRADE_FAILED', `${(err as Error).message}\nThe upgrade was rolled back; the backup taken first is ${folder}.`);
    }
    // 8. The upgrade has committed. A failed rename of the imported JSON file (locked, a OneDrive sync
    // conflict) is reported as a warning, never as a failure: the database is upgraded, and an exit 2
    // here would tell the operator to restore the backup (IN-54, AUD-SCRIPTS-016).
    let renameFailure: string | null = null;
    if (legacy.jsonRenamePending) {
        try {
            finishLegacyJsonRename(legacy.jsonRenamePending);
        } catch (err) {
            renameFailure = err instanceof Error ? err.message : String(err);
        }
    }
    db.close();
    const items = [
        ...(legacy.jsonImported > 0
            ? [
                  `imported ${legacy.jsonImported} row(s) from .bot-state.json (${renameFailure === null ? 'renamed to .bot-state.json.bak' : 'NOT renamed, see the warning'})`,
              ]
            : []),
        ...(legacy.mainnetNormalized > 0 ? [`rewrote ${legacy.mainnetNormalized} trades row(s) from chain 'mainnet' to 'eth'`] : []),
    ];
    // Plan 24-31 (AUD-DB-043): the owner the upgrade left, claimed now or already this wallet's.
    const ownerText = owner === undefined ? 'not read' : `${owner.wallet} (${owner.claimed ? 'claimed' : 'already'})`;
    say(`upgraded ${from} → ${CURRENT_SCHEMA_VERSION}; legacy: ${items.length > 0 ? items.join('; ') : 'none'}; backup: ${folder}; owner: ${ownerText}`);
    if (renameFailure !== null) say(`WARNING: .bot-state.json was imported but could not be renamed (${renameFailure}); rename it by hand`);
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    // Plan 27-19 (D-08, AC-30): the config init first: .env into process.env once, before anything reads a setting.
    initConfig({ holdBack: ['LOG_LEVEL'] });
    // Plan 27-18 (D-15): the entry initializes the logger before the first line can be logged, at the level
    // the logger read from LOG_LEVEL when it loaded before.
    initLogger({ level: readEnvText('LOG_LEVEL') });
    try {
        main();
        process.exit(0);
    } catch (err) {
        fs.writeSync(2, `db-upgrade: uncaught error: ${mayBeMissing(mayBeMissing(err as Error)?.message) ?? String(err)}\n`);
        process.exit(2);
    }
}

if (import.meta.main) runCli();
