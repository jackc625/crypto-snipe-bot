// test/realpath/triage/fixtures/dbProbeChild.ts
// Phase 24 plan 24-06 Task 9 (AUD-DB-025, D-51, AC-65): a real process that runs the real startup
// database probe (src/utils/dbPath.ts probeExistingDb, which reaches readSchemaFactsNoTouch for a
// WAL-mode file) with its own OS temp folder. Not a test file. Started only through the railed
// spawner (test/rails/spawnRailedChild.ts) as `node <this file> ...`,
// so the rails preload is in place before any import. It never loads src/bot.ts or src/main.ts.
//
// Modes:
//   create <db>           make a WAL-mode database at <db> with one table and one row, then close it
//                         (the file header keeps WAL mode, so the probe takes its copy path).
//   create-corrupt <db>   write a file whose header says WAL mode but whose page size is invalid,
//                         so the probe's copy is made and then its read throws (a real read fault,
//                         before and after every fix; no seam in src/).
//   return <db> <tmp>     with the OS temp folder set to <tmp>, probe <db>; print
//                         `PROBE_OK <user_version>` and exit 0.
//   throw <db> <tmp>      the same, expecting the probe to throw; print `PROBE_THREW <code>` and exit 0.
//   hang <db> <tmp>       the same, but the moment the probe has copied the main database file it
//                         prints `PROBE_COPIED <folder of the copy>` and blocks until it is killed
//                         (the force-kill point AC-65 names: after the copy, before the cleanup).
//                         The copy itself is the real fs.copyFileSync; only the block is added,
//                         through the fs module object dbPath.ts calls, in this child only.
//   copy-fails <db> <tmp> (plan 24-23 Task 3, AUD-DB-038) the same as return, but the probe's first
//                         copy of the main database file throws EBUSY (as a copy racing a live
//                         writer can), injected through the same fs module object; later copies are
//                         the real fs.copyFileSync. Every better-sqlite3 connection that reads a
//                         pragma is recorded by its file name (a recorder on the shared
//                         Database.prototype.pragma; it changes nothing), and the child prints
//                         `PROBE_OK <user_version> live-opens=<n>` (n: connections on <db> itself)
//                         or, when the probe throws, `PROBE_THREW <code> live-opens=<n>`.
// The OS temp folder is set by TEMP, TMP and TMPDIR inside this process, before the probe runs (the
// spawner keeps those OS keys for itself, and os.tmpdir() reads them at each call).
// Anything unexpected prints `ERROR <message as JSON>` and exits 2.
//
// Output goes straight to fd 1 because process.stdout on a Windows pipe is asynchronous and would
// not flush before process.exit or the block.

import * as fs from 'fs';
import fsModule from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { probeExistingDb } from '../../../../src/infra/db/dbPath.ts';
import { must } from '../../../helpers/must.ts';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

// .at() reads an argument as string | undefined, as it is (an index read would narrow it to string).
const args = process.argv.slice(2);
const mode = args.at(0);
const db = args.at(1);
const tmp = args.at(2);

function useTemp(dir: string): void {
    for (const k of ['TEMP', 'TMP', 'TMPDIR']) process.env[k] = dir;
}

try {
    if (mode === 'create') {
        const w = new Database(db);
        w.pragma('journal_mode = WAL');
        w.exec('CREATE TABLE trades (id INTEGER PRIMARY KEY, token TEXT); PRAGMA user_version = 7');
        w.prepare('INSERT INTO trades (token) VALUES (?)').run('0xprobe');
        w.close();
        say('CREATED');
        process.exit(0);
    }
    if (mode === 'create-corrupt') {
        const header = Buffer.alloc(4096);
        header.write('SQLite format 3\0', 0, 'latin1');
        header.writeUInt16BE(7, 16); // page size 7: invalid, so every open of the copy fails
        header[18] = 2; // write version: WAL
        header[19] = 2; // read version: WAL
        fs.writeFileSync(must(db, 'the database path argument'), header);
        say('CREATED');
        process.exit(0);
    }
    if (mode !== 'return' && mode !== 'throw' && mode !== 'hang' && mode !== 'copy-fails') {
        say(`ERROR ${JSON.stringify(`unknown mode ${String(mode)}`)}`);
        process.exit(2);
    }
    useTemp(must(tmp, 'the temp folder argument'));
    const dbFile = must(db, 'the database path argument');
    if (mode === 'hang') {
        // The default import is the fs module object itself (the one dbPath.ts's `import fs from 'fs'`
        // calls into); a namespace import would be a copy.
        const realCopy = fsModule.copyFileSync;
        (fsModule as { copyFileSync: typeof fs.copyFileSync }).copyFileSync = (src, dest, flags) => {
            realCopy(src, dest, flags);
            if (String(src) === db) {
                say(`PROBE_COPIED ${path.dirname(String(dest))}`);
                for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
            }
        };
    }
    if (mode === 'copy-fails') {
        const realCopy = fsModule.copyFileSync;
        let failed = false;
        (fsModule as { copyFileSync: typeof fs.copyFileSync }).copyFileSync = (src, dest, flags) => {
            if (!failed && String(src) === db) {
                failed = true;
                throw Object.assign(new Error(`EBUSY: resource busy or locked, copyfile '${String(src)}' -> '${String(dest)}'`), {
                    code: 'EBUSY',
                    errno: -4082,
                    syscall: 'copyfile',
                });
            }
            realCopy(src, dest, flags);
        };
        const opened = new Set<{ name: string }>();
        const proto = Database.prototype as unknown as { pragma: (this: { name: string }, ...args: unknown[]) => unknown };
        const realPragma = proto.pragma;
        proto.pragma = function (this: { name: string }, ...args: unknown[]) {
            opened.add(this);
            return realPragma.apply(this, args);
        };
        const liveOpens = (): number => [...opened].filter((c) => path.resolve(c.name).toLowerCase() === path.resolve(dbFile).toLowerCase()).length;
        let probe;
        try {
            probe = probeExistingDb(dbFile);
        } catch (err) {
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- an error code of any type: String() prints it on the child's protocol line
            say(`PROBE_THREW ${String((err as { code?: unknown }).code ?? 'no-code')} live-opens=${liveOpens()}`);
            process.exit(0);
        }
        say(`PROBE_OK ${String(probe.userVersion)} live-opens=${liveOpens()}`);
        process.exit(0);
    }
    if (mode === 'throw') {
        try {
            probeExistingDb(dbFile);
        } catch (err) {
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- an error code of any type: String() prints it on the child's protocol line
            say(`PROBE_THREW ${String((err as { code?: unknown }).code ?? 'no-code')}`);
            process.exit(0);
        }
        say('ERROR "the probe of the corrupt file did not throw"');
        process.exit(2);
    }
    const probe = probeExistingDb(dbFile);
    say(`PROBE_OK ${String(probe.userVersion)}`);
    process.exit(0);
} catch (err) {
    say(`ERROR ${JSON.stringify(err instanceof Error ? err.message : String(err))}`);
    process.exit(2);
}
