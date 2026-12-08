// test/realpath/triage/fixtures/dbOpenHolder.ts
// Phase 24 plan 24-31 Task 2 (AUD-SCRIPTS-020, 24-REVIEW.md CR-27, D-636): a real process that keeps a
// database open and idle, as a running bot of any build keeps its long-lived connection. Not a test
// file. Started only through the railed spawner (test/rails/spawnRailedChild.ts) as
// `node <ts-node bin> --transpile-only <this file> <dbPath>`; it loads no child_process and starts no
// process (test/unit/rails/spawnSites.test.ts). It never loads a repo module.
//
// It opens <dbPath> (fileMustExist, busy timeout 0), runs one read, prints `READY <pid>` and stays
// idle, the connection open, until it is killed (the OS releases its handles when it dies). A read
// refused SQLITE_BUSY or SQLITE_LOCKED prints `BUSY <code>` and exits 1 (another process holds the
// database exclusively); anything else prints `ERROR <message as JSON>` and exits 2.
//
// Output goes straight to fd 1 because process.stdout on a Windows pipe is asynchronous and would
// not flush before process.exit.

import * as fs from 'fs';
import Database from 'better-sqlite3';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

const [dbPath] = process.argv.slice(2);
if (!dbPath) {
    say('ERROR "usage: dbOpenHolder.ts <dbPath>"');
    process.exit(2);
}

let db: Database.Database | undefined;
try {
    db = new Database(dbPath, { fileMustExist: true, timeout: 0 });
    db.prepare('SELECT count(*) AS c FROM sqlite_master').get();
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
(globalThis as unknown as Record<string, unknown>).__csbDbOpenHolder = db;
say(`READY ${process.pid}`);
setInterval(() => undefined, 1000);
