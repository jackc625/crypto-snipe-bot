// test/integration/fixtures/startupFailureChild.ts
//
// Phase 24 plan 24-06 Task 7 (D-01, OD-6; review L152@0b6e6a0): a real process that calls the real
// runMain (src/main.ts) with a bot start that fails, and installs NO unhandledRejection listener.
// It never loads src/bot.ts. Started only by test/integration/mainStartup.test.ts through
// spawnRailedChild with `-r ts-node/register/transpile-only` and withVitestEnv false (runMain
// refuses a start whose env carries VITEST; the env passed here is its own object anyway).
//
// Args: <lockDir> <mode> <legacyLockDir> <dbPath>
//   <legacyLockDir> and <dbPath> are runMain's older-build lock folder and the database it probes
//   (plan 24-31, D-636): the test passes an empty temp folder and a file name in a temp folder that
//   does not exist, so neither check refuses.
//   async-reject   startBot returns a promise that rejects (as startMultiChainBot can);
//   sync-throw     startBot throws synchronously;
//   default-async  async-reject with no onStartupFailure, so runMain's default escalation runs.
// In the first two modes runMain gets an injected onStartupFailure (a function parameter, never
// env) that writes "The bot could not start: <reason>" to stderr and exits 7, a test-only code, so
// the parent can tell it from Node's own unhandled-rejection crash (exit 1 with Node's stack).
//
// Lines on stdout: UNHANDLED_LISTENERS <n> (process 'unhandledRejection' listeners, before the
// start), LOCKED <lock file> once runMain returned, NO_ESCALATION if nothing ended the process
// within ESCALATION_WINDOW_MS (exit 0). Output goes straight to fd 1 (a Windows pipe would not
// flush process.stdout before process.exit).

import * as fs from 'fs';
import { ethers } from 'ethers';
import { runMain } from '../../../src/main';

const ESCALATION_WINDOW_MS = 3_000;
/** A fixed test key (never a real wallet). */
const KEY = ethers.id('integration.24-06.startup-failure-child');

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

const [lockDir, mode, legacyLockDir, dbPath] = process.argv.slice(2);
if (!lockDir || !['async-reject', 'sync-throw', 'default-async'].includes(mode ?? '') || !legacyLockDir || !dbPath) {
    say(`ERROR bad arguments ${JSON.stringify(process.argv.slice(2))}`);
    process.exit(2);
}

say(`UNHANDLED_LISTENERS ${process.listenerCount('unhandledRejection')}`);

const startBot =
    mode === 'sync-throw'
        ? (): never => {
              throw new Error('startup-probe sync throw');
          }
        : (): Promise<never> => Promise.reject(new Error('startup-probe async rejection'));

const injected = (err: unknown): void => {
    process.stderr.write(`The bot could not start: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(7);
};

const opts = {
    env: { PRIVATE_KEY: KEY },
    lockDir,
    legacyLockDirs: [legacyLockDir],
    dbPath,
    startBot,
    ...(mode === 'default-async' ? {} : { onStartupFailure: injected }),
};
const r = runMain(opts as Parameters<typeof runMain>[0]);
say(`LOCKED ${r.lockFile}`);
setTimeout(() => {
    say('NO_ESCALATION');
    process.exit(0);
}, ESCALATION_WINDOW_MS);
