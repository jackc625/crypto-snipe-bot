// test/integration/fixtures/dbWriteHolder.ts
// A real process that holds a database's write transaction, as a bot of any build does while it writes.
// Not a test file. Started only through the railed spawner (test/rails/spawnRailedChild.ts) as
// `node -r ts-node/register/transpile-only <this file> <dbPath>`; it loads no child_process and starts
// no process (test/unit/rails/spawnSites.test.ts). It never loads a repo module.
//
// Why a separate process (CI run 48129323825, Linux): a test that held the transaction on its own
// connection and then read the database file in the same process (fs.readFileSync, to hash it) dropped
// its own lock. On Linux and macOS SQLite's locks are POSIX fcntl locks, owned by the process, and any
// close() of any descriptor of the file releases all of them; db:upgrade's exclusive open then saw no
// other process and upgraded. On Windows a lock belongs to its handle, so the same test passed there.
// Here the test process holds no SQLite connection, so its hash reads drop nothing; db-upgrade.ts
// hashes in a child process for the same reason (its header, step 6).
//
// It opens <dbPath> (fileMustExist, busy timeout 0), runs BEGIN IMMEDIATE (in WAL mode: a read lock on
// the database file plus the WAL write lock), prints `READY <pid>` and stays, the transaction open,
// until it is killed (the OS releases its locks when it dies; the transaction wrote nothing). A refusal
// SQLITE_BUSY or SQLITE_LOCKED prints `BUSY <code>` and exits 1; anything else prints
// `ERROR <message as JSON>` and exits 2.
//
// Output goes straight to fd 1 because process.stdout on a Windows pipe is asynchronous and would not
// flush before process.exit.

import * as fs from 'fs';
import Database from 'better-sqlite3';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

const [dbPath] = process.argv.slice(2);
if (!dbPath) {
    say('ERROR "usage: dbWriteHolder.ts <dbPath>"');
    process.exit(2);
}

let db: Database.Database | undefined;
try {
    db = new Database(dbPath, { fileMustExist: true, timeout: 0 });
    db.exec('BEGIN IMMEDIATE');
} catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && /^SQLITE_(BUSY|LOCKED)(_|$)/.test(code)) {
        say(`BUSY ${code}`);
        process.exit(1);
    }
    say(`ERROR ${JSON.stringify(err instanceof Error ? err.message : String(err))}`);
    process.exit(2);
}
// A strong reference for the life of the process: an unreferenced better-sqlite3 handle is closed by
// the next garbage collection, which would end the hold this fixture exists to keep.
(globalThis as unknown as Record<string, unknown>).__csbDbWriteHolder = db;
say(`READY ${process.pid}`);
setInterval(() => undefined, 1000);
