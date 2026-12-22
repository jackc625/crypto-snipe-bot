// test/realpath/triage/fixtures/AUD-SCRIPTS-020-midbackup.ts
// Phase 24 plan 24-31 Task 2 (AUD-SCRIPTS-020, 24-REVIEW.md CR-27, D-636, claim (d)): db:upgrade run
// as test/integration/fixtures/dbUpgradeChild.ts runs it (the VITEST refusal, then a load of
// scripts/db-upgrade.ts and its runCli(), which ends the process with the script's own exit code),
// paused right after its backup so a test can start another process while the upgrade is between the
// backup and its upgrade transaction. Not a test file. Started only through the railed spawner as
// `node <this file> <pauseFile> <resumeFile> <script arguments...>`; it
// loads no child_process and starts no process (test/unit/rails/spawnSites.test.ts): the test starts
// every process.
//
// <pauseFile> and <resumeFile> are this fixture's own arguments and are removed from process.argv
// before the load, so the script sees only its own arguments. fs.writeSync is wrapped with a
// pass-through: when the script writes its `backup: <folder> (verified)` line to fd 1 (written after
// the backup's build and verify runs and before runUpgradeTransaction), the wrapper writes the line,
// creates <pauseFile> and blocks (Atomics.wait polling, at most 120 s, else FIXTURE_SETUP_ERROR and exit
// 3) until <resumeFile> exists. Every other write passes through untouched. The wrapper changes no
// argument, output or result of the script (its backup, its locks and the database are real), so it
// mocks nothing; it only chooses when the script continues.

// The default import is the fs module object itself. The script's own `import * as fs` sees the wrapper
// set on it only after syncBuiltinESMExports().
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const realWriteSync = fs.writeSync;
const PAUSE_LIMIT_MS = 120_000;

if (process.env.VITEST) {
    realWriteSync(1, 'FIXTURE_SETUP_ERROR VITEST is set: this child runs the script as the operator would\n');
    process.exit(3);
}

const [pauseArg, resumeArg] = process.argv.slice(2, 4);
if (!pauseArg || !resumeArg) {
    realWriteSync(1, 'FIXTURE_SETUP_ERROR usage: AUD-SCRIPTS-020-midbackup.ts <pauseFile> <resumeFile> <script arguments...>\n');
    process.exit(3);
}
// Both set (the check above exits otherwise); typed here for pauseUntilResumed below.
const pauseFile: string = pauseArg;
const resumeFile: string = resumeArg;
process.argv.splice(2, 2);

const BACKUP_LINE = /^backup: .+ \(verified\)\r?\n?$/;
let paused = false;

function pauseUntilResumed(): void {
    fs.writeFileSync(pauseFile, `paused ${process.pid}\n`);
    const cell = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + PAUSE_LIMIT_MS;
    while (!fs.existsSync(resumeFile)) {
        if (Date.now() > deadline) {
            realWriteSync(1, `FIXTURE_SETUP_ERROR ${resumeFile} did not appear within ${PAUSE_LIMIT_MS} ms\n`);
            process.exit(3);
        }
        Atomics.wait(cell, 0, 0, 20);
    }
}

(fs as unknown as { writeSync: (...args: unknown[]) => number }).writeSync = function writeSync(...args: unknown[]): number {
    const written = (realWriteSync as unknown as (...a: unknown[]) => number).apply(fs, args);
    if (!paused && args[0] === 1 && typeof args[1] === 'string' && BACKUP_LINE.test(args[1])) {
        paused = true;
        pauseUntilResumed();
    }
    return written;
};
syncBuiltinESMExports();

async function run(): Promise<void> {
    const { runCli } = await import('../../../../scripts/db-upgrade.ts');
    runCli();
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
