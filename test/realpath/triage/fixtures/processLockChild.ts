// test/realpath/triage/fixtures/processLockChild.ts
// Phase 24 plan 24-06 Task 8 (AUD-TX-026, CAP-18, AC-25, AC-26): a real process that asks the real
// src/utils/processLock where the default lock lives, or takes the real default lock. Not a test
// file. Started only through the railed spawner (test/rails/spawnRailedChild.ts) as
// `node <this file> <mode> [address]`, so the rails preload is in place
// before any import, and so it can run from any working directory. It never loads src/bot.ts or
// src/main.ts.
//
// Modes:
//   dir             print `LOCK_DIR <defaultLockDir()>` and exit 0.
//   hold <address>  take the default lock for <address>, print `ACQUIRED <lock file>` and stay alive
//                   until killed (the OS releases the lock when the process dies).
//   try <address>   take the default lock for <address>, print `ACQUIRED <lock file>` and exit 0.
// A refusal prints `REFUSED <code> <message as JSON>` and exits 1; anything else prints
// `ERROR <message as JSON>` and exits 2.
//
// Output goes straight to fd 1 because process.stdout on a Windows pipe is asynchronous and would
// not flush before process.exit.

import * as fs from 'fs';
import { acquireProcessLock, defaultLockDir, ProcessLockError } from '../../../../src/infra/processLock.ts';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

// .at() reads an argument as string | undefined, as it is (an index read would narrow it to string).
const args = process.argv.slice(2);
const mode = args.at(0);
const address = args.at(1);

try {
    if (mode === 'dir') {
        say(`LOCK_DIR ${defaultLockDir()}`);
        process.exit(0);
    }
    if (mode !== 'hold' && mode !== 'try') {
        say(`ERROR ${JSON.stringify(`unknown mode ${String(mode)}`)}`);
        process.exit(2);
    }
    const { lockFile } = acquireProcessLock(defaultLockDir(), String(address));
    say(`ACQUIRED ${lockFile}`);
    if (mode === 'try') process.exit(0);
    setInterval(() => undefined, 1000);
} catch (err) {
    if (err instanceof ProcessLockError) {
        say(`REFUSED ${err.code} ${JSON.stringify(err.message)}`);
        process.exit(1);
    }
    say(`ERROR ${JSON.stringify(err instanceof Error ? err.message : String(err))}`);
    process.exit(2);
}
