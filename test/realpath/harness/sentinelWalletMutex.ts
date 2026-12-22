// test/realpath/harness/sentinelWalletMutex.ts
// Phase 24 plan 24-13 Task 1 (D-07, D-24; AUD-BUY-001): one test child at a time takes the sentinel
// wallet's machine-wide lock.
//
// The rails replace PRIVATE_KEY with the one sentinel key in every railed child (test/rails/core.cjs),
// so every child that starts the real main bot (src/main.ts, through scripts/deliberate-buy.ts) takes
// the machine-wide single-instance lock (src/utils/processLock.ts defaultLockDir, D-07) for the SAME
// wallet. Two test files running such children in parallel would refuse each other's bot
// (PROCESS_LOCK_HELD). withSentinelWalletMutex(fn) serializes them across every Vitest worker and
// process on the machine.
//
// Mechanism: the same SQLite exclusive lock src/utils/processLock.ts uses (locking_mode EXCLUSIVE,
// BEGIN EXCLUSIVE, busy timeout 0) on `<os.tmpdir()>/csb-test-sentinel-mutex/<sentinel address>.lock`,
// so a test process that is killed releases it with its file handle. It is NOT taken through
// acquireProcessLock: that function pins its lock for the life of the process (a second call in the
// same process refuses) and has no release, while this mutex must be released when `fn` ends and
// taken again by the next test in the same worker. Busy: retried every 500 ms of real time (timers
// captured when this module loads, before any scenario installs the fake clock) for up to 10 minutes,
// then it throws naming the file. Released (the handle closed) when `fn` settles, whatever it did.
//
// Only test files use it; nothing in src/ reads it.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { Wallet } from 'ethers';
import { readSentinels } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;

/** The retry step and the longest wait for the mutex (real time). */
const SENTINEL_MUTEX_RETRY_MS = 500;
const SENTINEL_MUTEX_MAX_WAIT_MS = 10 * 60_000;

/** The folder of the mutex's lock file (inside the OS temp folder, never the live lock folder). */
const SENTINEL_MUTEX_DIR = path.join(os.tmpdir(), 'csb-test-sentinel-mutex');

function realSleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
}

function isBusy(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || /database is locked|SQLITE_BUSY/i.test(err instanceof Error ? err.message : String(err));
}

/** One attempt: the exclusive handle, or null when another holder has it. Any other error throws. */
function tryTake(file: string): Database.Database | null {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new Database(file, { timeout: 0 });
    try {
        db.pragma('locking_mode = EXCLUSIVE');
        db.exec('BEGIN EXCLUSIVE');
        db.exec('CREATE TABLE IF NOT EXISTS holder (pid INTEGER, ts INTEGER)');
        db.prepare('INSERT INTO holder VALUES (?, ?)').run(process.pid, REAL_DATE_NOW());
        db.exec('COMMIT');
        return db;
    } catch (err) {
        try {
            db.close();
        } catch {
            /* the error that matters is the one below */
        }
        if (isBusy(err)) return null;
        throw err;
    }
}

/** The sentinel wallet's address (the one every railed child signs with). */
export function sentinelWalletAddress(): string {
    return new Wallet(must(readSentinels().PRIVATE_KEY, 'readSentinels().PRIVATE_KEY')).address.toLowerCase();
}

/** The mutex lock file for the sentinel wallet. */
function sentinelMutexFile(): string {
    return path.join(SENTINEL_MUTEX_DIR, `${sentinelWalletAddress()}.lock`);
}

/**
 * Run `fn` while holding the sentinel wallet's test mutex: every test child that takes the sentinel
 * wallet's machine-wide process lock runs inside it, so parallel test files never contend for that lock.
 */
export async function withSentinelWalletMutex<T>(fn: () => Promise<T>): Promise<T> {
    const file = sentinelMutexFile();
    const deadline = REAL_DATE_NOW() + SENTINEL_MUTEX_MAX_WAIT_MS;
    let db: Database.Database | null = tryTake(file);
    while (db === null) {
        if (REAL_DATE_NOW() >= deadline) throw new Error(`withSentinelWalletMutex: ${file} stayed held for ${SENTINEL_MUTEX_MAX_WAIT_MS} ms of real time`);
        await realSleep(SENTINEL_MUTEX_RETRY_MS);
        db = tryTake(file);
    }
    try {
        return await fn();
    } finally {
        db.close();
    }
}
