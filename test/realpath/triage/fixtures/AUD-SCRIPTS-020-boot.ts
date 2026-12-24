// test/realpath/triage/fixtures/AUD-SCRIPTS-020-boot.ts
// Phase 24 plan 24-31 Task 2 (AUD-SCRIPTS-020, 24-REVIEW.md CR-27, D-636): the boot entry's real
// runMain (src/main.ts) in its own process, with a bot start that only prints. Not a test file.
// Started only through the railed spawner as `node <this file> <mode>
// ...`; it loads no child_process and starts no process (test/unit/rails/spawnSites.test.ts). It never
// loads src/bot.ts.
//
// Modes:
//   boot <lockDir> <legacyDir1> <legacyDir2> <dbPath>
//       runMain with the machine-wide lock in <lockDir> (a temp folder: the test's, never the
//       machine-wide folder), the two legacy per-user lock folders and the database to probe, for the
//       rails' sentinel wallet (PRIVATE_KEY, which the rails set in every railed child). Its startBot
//       prints `STARTED` and returns, and the process then exits 0. A refusal prints
//       `REFUSED <code> <message as JSON>` and exits 1; anything else prints `ERROR <message as JSON>`
//       and exits 2.
//   dirs
//       prints `LEGACY_DIRS <legacyPerUserLockDirs() as JSON>` and exits 0 (the folders this process's
//       home and OS user give), or `ERROR <message as JSON>` and exits 2.
//
// runMain's options are cast to its parameter type, so the file runs against any version of
// RunMainOptions (transpile-only).
//
// Output goes straight to fd 1 because process.stdout on a Windows pipe is asynchronous and would
// not flush before process.exit.

import * as fs from 'fs';
import { runMain } from '../../../../src/app/main.ts';
import { legacyPerUserLockDirs } from '../../../../src/infra/processLock.ts';
import { must } from '../../../helpers/must.ts';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function fail(err: unknown): never {
    const code = (err as { code?: unknown } | null)?.code;
    const message = err instanceof Error ? err.message : String(err);
    if (typeof code === 'string' && code !== '') {
        say(`REFUSED ${code} ${JSON.stringify(message)}`);
        process.exit(1);
    }
    say(`ERROR ${JSON.stringify(message)}`);
    process.exit(2);
}

const [mode, ...rest] = process.argv.slice(2);

if (mode === 'dirs') {
    try {
        say(`LEGACY_DIRS ${JSON.stringify(legacyPerUserLockDirs())}`);
    } catch (err) {
        say(`ERROR ${JSON.stringify(err instanceof Error ? err.message : String(err))}`);
        process.exit(2);
    }
    process.exit(0);
}

if (mode !== 'boot' || rest.length !== 4 || rest.some((a) => !a)) {
    say(`ERROR ${JSON.stringify(`bad arguments ${JSON.stringify(process.argv.slice(2))}`)}`);
    process.exit(2);
}
// Four non-empty arguments (checked above).
const lockDir = must(rest[0], 'the lock folder argument');
const legacyDir1 = must(rest[1], 'the first legacy lock folder argument');
const legacyDir2 = must(rest[2], 'the second legacy lock folder argument');
const dbPath = must(rest[3], 'the database path argument');
try {
    const opts = {
        env: { PRIVATE_KEY: process.env.PRIVATE_KEY },
        lockDir,
        legacyLockDirs: [legacyDir1, legacyDir2],
        dbPath,
        startBot: () => {
            say('STARTED');
        },
        onStartupFailure: (err: unknown) => fail(err),
    };
    runMain(opts);
} catch (err) {
    fail(err);
}
