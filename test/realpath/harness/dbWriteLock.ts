// test/realpath/harness/dbWriteLock.ts
// Phase 24 plan 24-31 Task 1 (AUD-EXIT-049): a real write lock on a scenario's temp database file, held by a
// second SQLite connection, so the bot's own writes fail with SQLITE_BUSY the way they do when another process
// (a second bot, a db:upgrade, an operator's sqlite3 shell) holds the database's write lock.
//
// holdDbWriteLock(file) opens a second better-sqlite3 connection to `file` (a createTempDbFile database a
// scenario runs on; assertTempDbFile refuses any other path, so it can never reach the live database) and runs
// BEGIN IMMEDIATE on it: the database's one write lock (WAL mode: the WAL write lock) is this connection's until
// release(). The bot's connection (src/utils/db.ts, busy_timeout 5000) keeps reading, and every write it starts
// waits its busy timeout (5 s of real time, the event loop blocked as in production) and then throws
// SqliteError SQLITE_BUSY ("database is locked"). Nothing of the bot is mocked or changed: the failure is the
// database's own.
//
// release() rolls the empty transaction back and closes the connection (idempotent). A lock still held when the
// test ends is released by the disposer it registers (before the scenario's database is closed: disposers run
// in reverse order). The connection takes the lock with busy timeout 0: if the bot's connection is writing at
// that moment, the call throws at once rather than waiting.
//
// Self-test: test/realpath/harnessDbWriteLock.test.ts.
//
// The better-sqlite3 handle is named `db` because test/unit/rails/spawnSites.test.ts accepts `.exec()` only on
// named receivers.

import Database from 'better-sqlite3';
import { harnessState } from './chain.ts';
import { assertTempDbFile } from './world.ts';

export interface DbWriteLock {
    /** True from holdDbWriteLock until release(). */
    readonly held: boolean;
    /** Roll back and close the holding connection; the bot's next write succeeds. Idempotent. */
    release(): void;
}

/** Take the write lock of the temp database `file` on a second connection (see the file header). */
export function holdDbWriteLock(file: string): DbWriteLock {
    const target = assertTempDbFile(file);
    const db = new Database(target, { timeout: 0, fileMustExist: true });
    try {
        db.exec('BEGIN IMMEDIATE');
    } catch (err) {
        db.close();
        throw err;
    }
    let held = true;
    const lock: DbWriteLock = {
        get held(): boolean {
            return held;
        },
        release(): void {
            if (!held) return;
            held = false;
            try {
                db.exec('ROLLBACK');
            } finally {
                db.close();
            }
        },
    };
    harnessState().disposers.push(async () => {
        lock.release();
    });
    return lock;
}

/** True when `err` is SQLite's busy refusal (the code better-sqlite3 gives, or its message). */
export function isSqliteBusy(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return code === 'SQLITE_BUSY' || /database is locked/i.test(err instanceof Error ? err.message : String(err));
}
