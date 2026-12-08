// src/utils/processLock.ts
//
// Phase 22 plan 22-13: SAFE-04 single-instance process lock (D-06, research candidate RC-18).
// One bot process per wallet: a second process for the same wallet could sign around the
// in-process nonce lock, so it is refused at boot.
//
// Mechanism (D-06): a SQLite exclusive file lock through the installed better-sqlite3
// (timeout 0, locking_mode=EXCLUSIVE, BEGIN EXCLUSIVE ... COMMIT; exclusive mode keeps the OS
// lock after COMMIT). The OS releases it when the process dies, however it dies, so a lock
// file left on disk after a crash or a force-kill never blocks the next start and needs no
// cleanup. A leftover -journal file is harmless. Any error that is not "held" refuses too
// (NAC-07): the lock never fails open.
//
// Two processes colliding in SQLite's lock upgrade (both reach SHARED, then neither can reach
// EXCLUSIVE) both get SQLITE_BUSY with timeout 0, so a raw attempt can give ZERO winners
// (measured in the AC-23c race). That is safe but wrong for a simultaneous start, so the whole
// attempt is retried for BUSY_RETRY_BUDGET_MS: a genuine holder still refuses, about a second
// later, and a collision resolves to exactly one winner.
//
// Rules for this module:
//   - STL-5, the pin: the handle lives on globalThis[Symbol.for('crypto-snipe-bot.processLock')]
//     for the whole process lifetime. An unreferenced better-sqlite3 handle is closed by the
//     next garbage collection, which silently releases the OS lock. Never remove the pin.
//   - The process holds exactly one handle to the lock file. On Linux, POSIX fcntl locks are
//     per process and ANY close() of ANY descriptor for the file in this process drops them,
//     so nothing else in the bot process may open the lock file (no status probe, hash or
//     fs read).
//   - The folder is a function parameter set only by tests; the bot passes defaultLockDir().
//     No environment variable or flag skips or relocates the lock (P5 / NAC-05).
//   - The lock is machine-wide (Phase 24 plan 24-06, D-07, AUD-TX-026): defaultLockDir() is one
//     fixed folder per platform, read from constants only. It reads no environment variable, home
//     folder, user name or working directory, so every OS account and every environment on the
//     machine resolves the same lock file for a wallet. Nothing relocates it.
//   - A lock file or folder this process cannot write is another OS account's (the creator's file
//     is read-only to other users): that start is refused PROCESS_LOCK_MECHANISM with a message
//     saying so, never acquired (fail closed, NAC-07).
//
// tryAcquireThenRelease is the D-06 query API, and it is a point-in-time status query ONLY.
// Between its release and any later action the bot can take the lock, so it can never be used
// as a guard before signing. A script that must not sign while the bot runs has to call
// acquireProcessLock and hold the lock for its whole operation. It must never be called inside
// the bot process (see the Linux rule above); it refuses if this process holds the lock.
//
// Phase 24 plan 24-31 Task 2 (AUD-SCRIPTS-020, 24-REVIEW.md CR-27; operator ruling D-636): a bot of
// an older build. The build that wrote the schema-7 database (3b7f30c1) locked in a per-user folder
// under its own process's home, which follows USERPROFILE or HOME, so no fixed list of folders finds
// every such bot. Three checks, used by the boot (src/main.ts runMain) and by npm run db:upgrade
// (scripts/db-upgrade.ts); none takes a lock or pins anything, so the one-pin rule above holds:
//   - legacyPerUserLockDirs(): the 3b7f30c1 folder under os.homedir() and under the OS user's own
//     profile (os.userInfo().homedir), the two the code can work out. It only computes paths.
//   - refuseIfLegacyPerUserLockHeld(dirs, address): reads, never creates, `<dir>/<address>.lock` in
//     each folder (a read-only open and one read: refused SQLITE_BUSY while the old build holds it).
//     Holding that lock is unnecessary: the schema-7 build refuses a newer database
//     (3b7f30c1:src/utils/dbPath.ts, DB_REFUSED_NEWER_SCHEMA), so once the upgrade commits no bot of
//     that build can start on it, and before that the new build refuses the older database.
//   - openDatabaseExclusively(dbPath) and refuseIfDatabaseOpenElsewhere(dbPath): a connection in
//     SQLite exclusive locking mode, whose first read is refused SQLITE_BUSY while any other process
//     has the database open (the bot's database is always in WAL mode, src/utils/db.ts, where every
//     open connection holds a lock on the file), whatever its build, user or home, and which once it
//     has read keeps every other process from reading the database until it is closed.
// Their one blind spot is a bot of an older build started from another copy of the repo, on its own
// database, for this wallet; db:upgrade names it, and the operator confirms none runs (D-636). No
// environment variable or flag skips or relocates any of these checks (P5 / NAC-05).

import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PIN = Symbol.for('crypto-snipe-bot.processLock');
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
// How long to keep retrying while the lock file is busy. See the header.
const BUSY_RETRY_BUDGET_MS = 1000;

/**
 * PROCESS_LOCK_HELD: another process holds the wallet's lock (machine-wide, or an older build's
 * per-user one). PROCESS_LOCK_MECHANISM: the check could not be made (never fails open, NAC-07).
 * DB_OPEN_ELSEWHERE (D-636): another process has the database open.
 */
export type ProcessLockErrorCode = 'PROCESS_LOCK_HELD' | 'PROCESS_LOCK_MECHANISM' | 'DB_OPEN_ELSEWHERE';

export class ProcessLockError extends Error {
    readonly code: ProcessLockErrorCode;

    constructor(code: ProcessLockErrorCode, message: string, cause?: unknown) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'ProcessLockError';
        this.code = code;
    }
}

export interface ProcessLockInfo {
    lockFile: string;
    address: string;
    acquiredAt: number;
}

interface ProcessLockPin extends ProcessLockInfo {
    db: Database.Database;
    pid: number;
}

type PinnedGlobal = Record<symbol, ProcessLockPin | undefined>;

function currentPin(): ProcessLockPin | undefined {
    return (globalThis as unknown as PinnedGlobal)[PIN];
}

/**
 * The machine-wide lock folder per platform (D-07). Windows: under ProgramData, where every user
 * may create folders and files and a file created by one user is read-only to the others. Linux:
 * under /run/lock, a world-writable sticky folder that cleaners leave alone (not /tmp, whose
 * cleaners could delete a held lock file). macOS: under /Users/Shared, the shared sticky folder.
 */
const MACHINE_LOCK_DIRS: Readonly<Record<string, string>> = Object.freeze({
    win32: 'C:\\ProgramData\\crypto-snipe-bot\\locks',
    linux: '/run/lock/crypto-snipe-bot',
    darwin: '/Users/Shared/crypto-snipe-bot/locks',
});

/**
 * The one machine-wide lock folder, the same for every OS user, home folder, environment and
 * working directory (D-07), so a second bot for the same wallet is refused whoever starts it.
 * Constants only: it reads no environment variable, home folder or user name. On a platform with no
 * folder defined it refuses (PROCESS_LOCK_MECHANISM) rather than guess one.
 */
export function defaultLockDir(): string {
    const dir = Object.prototype.hasOwnProperty.call(MACHINE_LOCK_DIRS, process.platform) ? MACHINE_LOCK_DIRS[process.platform] : undefined;
    if (dir === undefined) {
        throw new ProcessLockError(
            'PROCESS_LOCK_MECHANISM',
            `Single-instance lock refused: no machine-wide lock folder is defined for platform ${JSON.stringify(process.platform)}, ` +
                'so the bot cannot prove it is the only process for this wallet.',
        );
    }
    return dir;
}

/**
 * Creates the lock folder when it is missing. On Linux and macOS the folders this call creates are
 * made world-writable with the sticky bit (like /run/lock and /tmp themselves), so another OS user
 * can lock its own wallet there but can neither write nor remove this user's lock file; the umask
 * would otherwise leave them writable only by their creator. On Windows the ProgramData ACL that
 * new folders inherit already gives that split.
 */
function ensureLockDir(lockDir: string): void {
    const firstCreated = fs.mkdirSync(lockDir, { recursive: true });
    if (firstCreated === undefined || process.platform === 'win32') return;
    const created: string[] = [];
    for (let d = path.resolve(lockDir); ; d = path.dirname(d)) {
        created.push(d);
        if (d === path.resolve(firstCreated) || path.dirname(d) === d) break;
    }
    for (const d of created) fs.chmodSync(d, 0o1777);
}

function errorText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function isBusy(err: unknown): boolean {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    return typeof code === 'string' && /^SQLITE_(BUSY|LOCKED)(_|$)/.test(code);
}

function validatedAddress(address: string): string {
    if (typeof address !== 'string' || !ADDRESS_RE.test(address)) {
        throw new ProcessLockError(
            'PROCESS_LOCK_MECHANISM',
            `Single-instance lock refused: ${JSON.stringify(address)} is not a wallet address.`,
        );
    }
    return address.toLowerCase();
}

function refuseIfPinned(): void {
    const pin = currentPin();
    if (pin) {
        throw new ProcessLockError(
            'PROCESS_LOCK_MECHANISM',
            `This process already holds the single-instance lock for wallet ${pin.address} (${pin.lockFile}); ` +
                'a process may open the lock file only once.',
        );
    }
}

function heldError(address: string, lockFile: string, cause: unknown): ProcessLockError {
    return new ProcessLockError(
        'PROCESS_LOCK_HELD',
        `Another bot process for wallet ${address} is running: the single-instance lock is held (${lockFile}). ` +
            'Stop that process, then start again. If it has already been killed, just start again: ' +
            'the operating system releases the lock when a process dies, and the file needs no cleanup.',
        cause,
    );
}

/**
 * A write refused by the OS or by SQLite because this process may not write the lock file or its
 * folder. On the machine-wide folder that is another OS user's lock file (D-07): the creator's file is
 * read-only to the others, so SQLite opens it read-only and its first write fails.
 */
function isPermissionError(err: unknown): boolean {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    return typeof code === 'string' && (code === 'EACCES' || code === 'EPERM' || /^SQLITE_(READONLY|CANTOPEN)(_|$)/.test(code));
}

function mechanismError(address: string, lockFile: string, cause: unknown): ProcessLockError {
    if (isPermissionError(cause)) {
        return new ProcessLockError(
            'PROCESS_LOCK_MECHANISM',
            `The single-instance lock for wallet ${address} could not be taken (${lockFile}): ${errorText(cause)}. ` +
                'The lock folder or file belongs to another OS user; run the bot as that user, or have an administrator ' +
                `remove ${lockFile}. Refusing to start, because the bot cannot prove it is the only process for this wallet.`,
            cause,
        );
    }
    return new ProcessLockError(
        'PROCESS_LOCK_MECHANISM',
        `The single-instance lock for wallet ${address} could not be taken (${lockFile}): ${errorText(cause)}. ` +
            'Refusing to start, because the bot cannot prove it is the only process for this wallet. ' +
            'Fix the cause, then start again.',
        cause,
    );
}

/** One attempt at the exclusive lock. On failure the handle is closed and the raw error is thrown. */
function openExclusiveOnce(lockDir: string, lockFile: string): Database.Database {
    ensureLockDir(lockDir);
    const db = new Database(lockFile, { timeout: 0 });
    try {
        db.pragma('locking_mode = EXCLUSIVE');
        db.exec('BEGIN EXCLUSIVE');
        db.exec('CREATE TABLE IF NOT EXISTS holder (pid INTEGER, ts INTEGER)');
        db.prepare('INSERT INTO holder VALUES (?, ?)').run(process.pid, Date.now());
        db.exec('COMMIT');
        return db;
    } catch (err) {
        try {
            db.close();
        } catch {
            /* the error being reported is the one that matters */
        }
        throw err;
    }
}

/**
 * Retries while the lock file is busy, within a fixed budget. Each attempt closes its own
 * handle first, so no attempt ever holds a lock while another opens the file.
 */
function openExclusive(lockDir: string, lockFile: string): Database.Database {
    const deadline = Date.now() + BUSY_RETRY_BUDGET_MS;
    for (;;) {
        try {
            return openExclusiveOnce(lockDir, lockFile);
        } catch (err) {
            if (!isBusy(err) || Date.now() >= deadline) throw err;
            const pauseMs = 5 + Math.floor(Math.random() * 20);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs);
        }
    }
}

/**
 * Takes the single-instance lock for this wallet and keeps it until the process dies.
 * Throws ProcessLockError: PROCESS_LOCK_HELD when another process has it,
 * PROCESS_LOCK_MECHANISM on any other failure. Both must refuse boot.
 */
export function acquireProcessLock(lockDir: string, address: string): ProcessLockInfo {
    const normalized = validatedAddress(address);
    refuseIfPinned();
    const lockFile = path.join(lockDir, `${normalized}.lock`);
    let db: Database.Database;
    try {
        db = openExclusive(lockDir, lockFile);
    } catch (err) {
        if (isBusy(err)) throw heldError(normalized, lockFile, err);
        throw mechanismError(normalized, lockFile, err);
    }
    const info: ProcessLockInfo = { lockFile, address: normalized, acquiredAt: Date.now() };
    // STL-5: the strong reference that keeps the OS lock alive across garbage collections.
    (globalThis as unknown as PinnedGlobal)[PIN] = { ...info, db, pid: process.pid };
    return info;
}

/**
 * D-06 query API: is the lock held right now? A status query only, never a guard before
 * signing (see the file header). Errors other than "held" throw PROCESS_LOCK_MECHANISM; it
 * never reports "not held" when it could not find out.
 */
export function tryAcquireThenRelease(lockDir: string, address: string): { held: boolean } {
    const normalized = validatedAddress(address);
    refuseIfPinned();
    const lockFile = path.join(lockDir, `${normalized}.lock`);
    let db: Database.Database;
    try {
        db = openExclusive(lockDir, lockFile);
    } catch (err) {
        if (isBusy(err)) return { held: true };
        throw mechanismError(normalized, lockFile, err);
    }
    db.close();
    return { held: false };
}

/** A short pause between busy retries (the same as openExclusive's). */
function busyPause(): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.floor(Math.random() * 20));
}

/** The 3b7f30c1 build's per-user lock folder under one home folder (3b7f30c1:src/utils/processLock.ts:81-87). */
function legacyPerUserLockDir(home: string): string {
    if (process.platform === 'win32') return path.join(home, 'AppData', 'Local', 'crypto-snipe-bot', 'locks');
    return path.join(home, '.local', 'state', 'crypto-snipe-bot', 'locks');
}

/**
 * D-636: the folders where a bot of the build that wrote the schema-7 database (3b7f30c1) kept its
 * per-user lock, as far as the code can work them out: that build's folder under os.homedir() (the
 * USERPROFILE / HOME-derived home its own rule used) and, when it differs (compared resolved,
 * case-insensitively on Windows), under os.userInfo().homedir (the OS user's profile, which Node reads
 * from the operating system, not the environment). It only computes paths: no folder is created or
 * read. A home that cannot be worked out refuses PROCESS_LOCK_MECHANISM (never fails open, NAC-07).
 */
export function legacyPerUserLockDirs(): string[] {
    const homeOf = (what: string, read: () => string): string => {
        let home: unknown;
        try {
            home = read();
        } catch (err) {
            throw new ProcessLockError(
                'PROCESS_LOCK_MECHANISM',
                `The ${what} could not be read (${errorText(err)}), so the per-user lock folder of an older build of the bot cannot be worked out. ` +
                    'Refusing, because it cannot be shown that no bot of an older build is running for this wallet.',
                err,
            );
        }
        if (typeof home !== 'string' || home === '') {
            throw new ProcessLockError(
                'PROCESS_LOCK_MECHANISM',
                `The ${what} is empty, so the per-user lock folder of an older build of the bot cannot be worked out. ` +
                    'Refusing, because it cannot be shown that no bot of an older build is running for this wallet.',
            );
        }
        return home;
    };
    const first = legacyPerUserLockDir(homeOf('home folder (os.homedir())', () => os.homedir()));
    const second = legacyPerUserLockDir(homeOf("OS user's profile folder (os.userInfo().homedir)", () => os.userInfo().homedir));
    const key = (p: string): string => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    return key(first) === key(second) ? [first] : [first, second];
}

/** One read of an older build's lock file, read-only; the handle is closed whatever happens. */
function readLegacyLockOnce(lockFile: string): void {
    const db = new Database(lockFile, { readonly: true, fileMustExist: true, timeout: 0 });
    try {
        db.prepare('SELECT count(*) AS c FROM sqlite_master').get();
    } finally {
        db.close();
    }
}

/**
 * D-636: refuses while a bot of an older build holds its per-user lock for this wallet in one of
 * `legacyDirs` (legacyPerUserLockDirs()). Reads, never creates: for each folder, a missing
 * `<dir>/<address>.lock` means no holder there and nothing is opened; otherwise the file is opened
 * read-only and read once, and the handle closed. A read refused busy (after BUSY_RETRY_BUDGET_MS of
 * retries) throws PROCESS_LOCK_HELD naming the file; any other failure throws PROCESS_LOCK_MECHANISM
 * naming it (never fails open, NAC-07). A point-in-time check, like tryAcquireThenRelease: it takes
 * no lock and pins nothing, and the machine-wide lock stays the guard. The file is never the
 * machine-wide lock file, so the one-handle-per-lock-file rule holds.
 */
export function refuseIfLegacyPerUserLockHeld(legacyDirs: readonly string[], address: string): void {
    const normalized = validatedAddress(address);
    for (const dir of legacyDirs) {
        const lockFile = path.join(dir, `${normalized}.lock`);
        if (!fs.existsSync(lockFile)) continue;
        const deadline = Date.now() + BUSY_RETRY_BUDGET_MS;
        for (;;) {
            try {
                readLegacyLockOnce(lockFile);
                break;
            } catch (err) {
                if (isBusy(err) && Date.now() < deadline) {
                    busyPause();
                    continue;
                }
                if (isBusy(err)) {
                    throw new ProcessLockError(
                        'PROCESS_LOCK_HELD',
                        `A bot of an older build (from before the machine-wide lock of D-07) is running for wallet ${normalized}: ` +
                            `it holds its per-user lock ${lockFile}. Stop that process, then start again. If it has already been killed, ` +
                            'just start again: the operating system releases the lock when a process dies, and the file needs no cleanup.',
                        err,
                    );
                }
                throw new ProcessLockError(
                    'PROCESS_LOCK_MECHANISM',
                    `The per-user lock file of an older build of the bot for wallet ${normalized} could not be read (${lockFile}): ${errorText(err)}. ` +
                        'Refusing, because it cannot be shown that no bot of an older build is running for this wallet. Fix the cause ' +
                        '(once you are sure no bot of an older build runs for this wallet, that file is a leftover and may be removed), then start again.',
                    err,
                );
            }
        }
    }
}

/**
 * D-636: opens the database at `dbPath` in SQLite exclusive locking mode and returns the open handle.
 * Its own connection ({ fileMustExist, timeout 0 }) sets `locking_mode = EXCLUSIVE` before anything
 * reads the database, then reads once, which takes the database's exclusive file lock; exclusive
 * locking mode keeps that lock after every transaction ends, until the handle is closed. While it is
 * held, another process can neither open and read the database nor read on a connection it opened
 * earlier (SQLITE_BUSY); in exclusive locking mode SQLite keeps the WAL index in this process's memory,
 * so no -shm byte-range lock is taken. Busy (another process has the database open: a bot of any build,
 * user or home, or a program such as a database viewer; after BUSY_RETRY_BUDGET_MS of retries, each
 * attempt closing its own handle first) throws DB_OPEN_ELSEWHERE; any other failure closes the handle
 * and throws PROCESS_LOCK_MECHANISM. The handle is read-write (a read-only one cannot take the lock on
 * Windows: SQLITE_IOERR_LOCK), and this function writes nothing itself. Closing the handle checkpoints
 * the -wal into the main file, as any last clean close of a WAL database does (the content is
 * unchanged).
 */
export function openDatabaseExclusively(dbPath: string): Database.Database {
    const deadline = Date.now() + BUSY_RETRY_BUDGET_MS;
    for (;;) {
        let db: Database.Database | undefined;
        try {
            db = new Database(dbPath, { fileMustExist: true, timeout: 0 });
            db.pragma('locking_mode = EXCLUSIVE');
            db.prepare('SELECT count(*) AS c FROM sqlite_master').get();
            return db;
        } catch (err) {
            if (db !== undefined) {
                try {
                    db.close();
                } catch {
                    /* the error being reported is the one that matters */
                }
            }
            if (isBusy(err) && Date.now() < deadline) {
                busyPause();
                continue;
            }
            if (isBusy(err)) {
                throw new ProcessLockError(
                    'DB_OPEN_ELSEWHERE',
                    `Another process has the database ${dbPath} open (a bot of any build, user or home folder, or a program such as a database viewer). ` +
                        'Stop it, then start again.',
                    err,
                );
            }
            throw new ProcessLockError(
                'PROCESS_LOCK_MECHANISM',
                `The database ${dbPath} could not be opened exclusively to show that no other process has it open: ${errorText(err)}. ` +
                    'Refusing; fix the cause, then start again.',
                err,
            );
        }
    }
}

/**
 * D-636, the boot's probe: refuses DB_OPEN_ELSEWHERE while another process has the database open
 * (openDatabaseExclusively), then closes its handle before it returns, so no lock of the probe exists
 * once the bot opens its own connection. ':memory:' or a missing file returns at once (nothing to
 * probe; the bot's guarded open refuses a missing database). A point-in-time check, like
 * tryAcquireThenRelease, never a guard on its own: the machine-wide lock stays the boot's guard. The
 * close checkpoints a killed process's -wal frames into the main file (the content is unchanged).
 */
export function refuseIfDatabaseOpenElsewhere(dbPath: string): void {
    if (dbPath === ':memory:' || !fs.existsSync(dbPath)) return;
    const db = openDatabaseExclusively(dbPath);
    db.close();
}
