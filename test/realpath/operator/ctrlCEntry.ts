// test/realpath/operator/ctrlCEntry.ts
//
// Phase 26 plan 26-13 (R9, TOOL-06; AC-45, AC-46, D-06): the operator's Ctrl+C proof entry. A TEST
// ENTRY: it starts no bot, loads no wallet, opens no database, reads no config or .env and trades
// nothing. It installs the real two-stage SIGINT/SIGTERM handler from src/twoStageShutdown.ts,
// unchanged (NAC-13), and waits for Ctrl+C.
//
// Started the way `npm start` starts the bot: `npm run ctrlc:proof`, which is
// `node test/realpath/operator/ctrlCEntry.ts` (the same form as `start`). Under D-07 it is started by
// Node 26's node.exe by full path instead.
//
// What it does when run:
//   - prints that it is a test entry, its PID, and two leftover-process check lines (Git Bash and
//     PowerShell), each one line with the PID filled in, ready to copy;
//   - installs the real handler with graceMs 8000, a logger that writes each line straight to fd 1
//     (a Windows pipe would not flush process.stdout before process.exit), and a cleanup that waits
//     5 s, prints EXITING and calls process.exit(0). The 5 s wait makes a prompt that comes back
//     before the process has exited easy to see;
//   - keeps the process alive with a timer until then.
// The first Ctrl+C prints one "Graceful shutdown begun (two-stage SIGINT)" line. A second signal
// prints "Second signal — forcing immediate exit" and exits 130; the proof fails if that line shows
// after a single Ctrl+C.
//
// Imports: src/twoStageShutdown.ts (which imports nothing) and Node built-ins only. Everything runs
// under `if (import.meta.main)`, so importing this file (npm run check:smoke) does nothing.

import * as fs from 'node:fs';
import { createTwoStageShutdown } from '../../../src/infra/twoStageShutdown.ts';

const GRACE_MS = 8_000;
const CLEANUP_WAIT_MS = 5_000;
const KEEP_ALIVE_MS = 60 * 60 * 1000;
const TAG = '[ctrlc-proof TEST ENTRY, no bot, no trading]';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function logLine(level: string, obj: Record<string, unknown> | string, msg?: string): void {
    const fields = typeof obj === 'string' ? obj : JSON.stringify(obj);
    say(`${TAG} ${level} ${msg ?? ''} ${fields}`.replace(/ +/g, ' ').trimEnd());
}

function runEntry(): void {
    const pid = process.pid;
    say(`${TAG} This is a test entry for the Ctrl+C proof. It starts no bot, no wallet, no database and makes no trade.`);
    say(`${TAG} PID ${pid}`);
    say(`tasklist //FI "PID eq ${pid}"   # Git Bash leftover check: should report no tasks running`);
    say(`Get-Process -Id ${pid} -ErrorAction SilentlyContinue   # PowerShell leftover check: should print nothing`);
    say(`${TAG} Waiting. Press Ctrl+C once. The stop takes 5 s and ends with the word EXITING.`);

    const keepAlive = setInterval(() => undefined, KEEP_ALIVE_MS);

    const shutdown = createTwoStageShutdown({
        log: {
            info: (obj, msg) => {
                logLine('INFO', obj, msg);
            },
            warn: (obj, msg) => {
                logLine('WARN', obj, msg);
            },
            error: (obj, msg) => {
                logLine('ERROR', obj, msg);
            },
        },
        graceMs: GRACE_MS,
        cleanup: async (begin) => {
            say(`${TAG} cleanup started (${begin.kind} ${begin.reason}); waiting ${CLEANUP_WAIT_MS / 1000} s before exit`);
            await new Promise<void>((resolve) => setTimeout(resolve, CLEANUP_WAIT_MS));
            clearInterval(keepAlive);
            say(`${TAG} EXITING`);
            process.exit(0);
        },
    });
    shutdown.install();
}

if (import.meta.main) runEntry();
