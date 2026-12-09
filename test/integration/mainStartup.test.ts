// test/integration/mainStartup.test.ts
//
// Phase 24 plan 24-06 Task 7 (D-01, OD-6; review L152@0b6e6a0): runMain (src/main.ts) owns the
// asynchronous start. It calls startBot synchronously right after the lock (the Phase 23
// lock-before-start pin, test/unit/mainEntry.test.ts (1), keeps its meaning), turns a synchronous
// throw or an asynchronous rejection of the start into one call of its startup-failure escalation,
// and returns that observed promise as `started`, so no caller of runMain can drop a failed start.
//
// Each case runs fixtures/startupFailureChild.ts as a real railed child with no unhandledRejection
// listener (UNHANDLED_LISTENERS 0) and a temp lock folder:
//   - async-reject / sync-throw with an injected onStartupFailure: the child exits 7 (the injected
//     test-only code) with "The bot could not start: <reason>" on stderr;
//   - default-async with no injection: runMain's default escalateStartupFailure writes the same
//     line (with the stack) and exits 1.
// An unobserved rejection would instead crash the child with Node's own unhandled-rejection report
// (exit 1, Node's internal promise frames on stderr, none of our line), so the outcomes are told
// apart by the exit code, our line and the absence of Node's report. RED (plan 24-06 SUMMARY):
// before runMain observed the start, all three cases end in Node's crash.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { spawnRailedChild, type CliResult } from '../rails/spawnRailedChild';

const FIXTURE = 'test/integration/fixtures/startupFailureChild.ts';
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
/** What Node prints when a rejection nobody observed ends the process. */
const NODE_UNHANDLED = /UnhandledPromiseRejection|unhandledRejection|node:internal\/process\/promises|triggerUncaughtException|^Node\.js v\d+/m;

const lockDirs: string[] = [];
afterAll(() => {
    for (const d of lockDirs) fs.rmSync(d, { recursive: true, force: true });
});

function run(mode: 'async-reject' | 'sync-throw' | 'default-async'): CliResult {
    const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-main-startup-'));
    lockDirs.push(lockDir);
    // Plan 24-31 (D-636): runMain's older-build lock folder and the database it probes (a file name that does not exist).
    const checksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-main-startup-checks-'));
    lockDirs.push(checksDir);
    return spawnRailedChild(process.execPath, ['-r', 'ts-node/register/transpile-only', FIXTURE, lockDir, mode, checksDir, path.join(checksDir, 'absent.db')], {
        timeoutMs: CHILD_TIMEOUT_MS,
        withVitestEnv: false,
    });
}

function describeRun(r: CliResult): string {
    return `status ${r.status}\nstdout:\n${r.stdout.slice(-2000)}\nstderr:\n${r.stderr.slice(-3000)}`;
}

function expectEscalated(r: CliResult, code: number, reason: string): void {
    expect(r.stdout, describeRun(r)).toContain('UNHANDLED_LISTENERS 0');
    expect(r.stdout, describeRun(r)).toMatch(/^LOCKED .+\.lock$/m);
    expect(r.status, describeRun(r)).toBe(code);
    expect(r.stderr, describeRun(r)).toContain('The bot could not start:');
    expect(r.stderr, describeRun(r)).toContain(reason);
    expect(r.stderr, describeRun(r)).not.toMatch(NODE_UNHANDLED);
    expect(r.stdout).not.toContain('NO_ESCALATION');
}

describe('runMain owns the asynchronous start (D-01)', () => {
    it(
        "an asynchronous rejection of the start reaches the injected startup-failure escalation (exit 7), never Node's unhandled-rejection crash",
        { timeout: TEST_TIMEOUT_MS },
        () => {
            expectEscalated(run('async-reject'), 7, 'startup-probe async rejection');
        },
    );

    it('a synchronous throw of the start reaches the same escalation (exit 7)', { timeout: TEST_TIMEOUT_MS }, () => {
        expectEscalated(run('sync-throw'), 7, 'startup-probe sync throw');
    });

    it('with no injection the default escalateStartupFailure writes the line with the stack and exits 1', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = run('default-async');
        expectEscalated(r, 1, 'startup-probe async rejection');
        // The default prints the stack: the error's own frame names this fixture.
        expect(r.stderr, describeRun(r)).toContain('startupFailureChild');
    });
});
