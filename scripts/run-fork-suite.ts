// scripts/run-fork-suite.ts
//
// Phase 25 plan 25-06 — R10 (AC-28; AUD-TESTI-021): `npm run test:fork`. A fork pass means the
// fork tests ran.
//
// Vitest has no "every test skipped fails" option (passWithNoTests covers zero test FILES only),
// and a reporter cannot be relied on to set the exit code (25-RESEARCH.md assumption A6). So this
// wrapper runs the fork project once with a JSON report beside the verbose one and judges it:
//   - a non-zero Vitest exit is passed through unchanged (a failed test, a failed hook, or a
//     globalSetup failure such as a missing ETH_FORK_RPC_URL, which test/fork/setup.ts throws
//     before any Hardhat process starts);
//   - otherwise the run fails with "FORK RUN EXECUTED ZERO TESTS" when no test executed (passed or
//     failed) in the files that talk to the fork node. The node-free files (NODE_FREE_FORK_FILES)
//     pass without a node, so they never count: a run in which only they passed still fails.
// It prints "fork run: executed <n> node-talking tests" and names each node-talking file that
// executed nothing (visible, not failing: a reasoned skip is allowed), then removes the temp report.
//
// Node built-ins plus the shared floor helper (scripts/lib/nodeFloor.ts) only: no dotenv (the fork rails give workers their env; nothing here reads .env),
// no src/ import. test/unit/forkHarnessGuards.test.ts checks judgeForkReport and that
// NODE_FREE_FORK_FILES matches its static node-free list.
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   ETH_FORK_RPC_URL=<archive RPC url> npm run test:fork
//
// Exit codes: Vitest's own non-zero status, else 1 for zero executed node-talking tests or an
// unreadable report, else 0.

import { assertNodeFloor } from './lib/nodeFloor';
// 25-REVIEW IN-31: the same floor every other gate script checks first.
assertNodeFloor('run-fork-suite');
import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO_ROOT = path.resolve(__dirname, '..');

/** Fork test files that talk to no fork node (repo-relative POSIX paths), each with its reason. */
export const NODE_FREE_FORK_FILES: Readonly<Record<string, string>> = Object.freeze({
    'test/fork/rails/forkRails.fork.test.ts': 'SAFE-02 rails checks: imports no Hardhat module and opens no connection to the fork node',
    'test/fork/realMainnetGate.fork.test.ts': 'the gate meta-test: drives requireRealMainnetGate through stub providers only',
});

export const ZERO_EXECUTED = 'FORK RUN EXECUTED ZERO TESTS';

export interface ForkJudgement {
    ok: boolean;
    /** passed + failed tests over the node-talking files only. */
    executed: number;
    /** Each node-talking file's executed count (0 included). */
    perFile: Record<string, number>;
    reason?: string;
}

function repoRelative(name: string): string {
    const abs = path.isAbsolute(name) ? name : path.resolve(REPO_ROOT, name);
    return path.relative(REPO_ROOT, abs).split(path.sep).join('/');
}

/** Judges a Vitest JSON report: ok only when a node-talking fork file executed at least one test. */
export function judgeForkReport(report: unknown): ForkJudgement {
    const files = (report as { testResults?: unknown } | null)?.testResults;
    if (!Array.isArray(files)) throw new Error('not a Vitest JSON report (no testResults array)');
    const perFile: Record<string, number> = {};
    let executed = 0;
    for (const f of files as Array<{ name?: unknown; assertionResults?: unknown }>) {
        const file = repoRelative(typeof f?.name === 'string' ? f.name : '');
        if (Object.prototype.hasOwnProperty.call(NODE_FREE_FORK_FILES, file)) continue;
        const results = Array.isArray(f?.assertionResults) ? (f.assertionResults as Array<{ status?: unknown }>) : [];
        const n = results.filter((a) => a?.status === 'passed' || a?.status === 'failed').length;
        perFile[file] = (perFile[file] ?? 0) + n;
        executed += n;
    }
    return executed === 0 ? { ok: false, executed, perFile, reason: ZERO_EXECUTED } : { ok: true, executed, perFile };
}

function main(): number {
    // 25-REVIEW IN-31: a random suffix, and no file there before Vitest runs, so a report left by an
    // earlier killed run (whose pid Windows may reuse) can never be judged as this run's.
    const reportPath = path.join(os.tmpdir(), `csb-fork-report-${process.pid}-${crypto.randomUUID()}.json`);
    fs.rmSync(reportPath, { force: true });
    const args = [
        path.join(REPO_ROOT, 'node_modules', 'vitest', 'vitest.mjs'),
        'run',
        '--project',
        'fork',
        '--reporter=verbose',
        '--reporter=json',
        `--outputFile.json=${reportPath}`,
    ];
    try {
        const r = cp.spawnSync(process.execPath, args, { cwd: REPO_ROOT, stdio: 'inherit', windowsHide: true });
        if (r.error) {
            console.error(`fork run: could not start Vitest: ${r.error.message}`);
            return 1;
        }
        if (r.status !== 0) {
            console.error(`fork run: Vitest exited ${r.status === null ? `on signal ${String(r.signal)}` : r.status}`);
            return r.status === null || r.status === 0 ? 1 : r.status;
        }
        let report: unknown;
        try {
            report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        } catch (e) {
            console.error(`fork run: no readable Vitest JSON report at ${reportPath}: ${(e as Error).message}`);
            return 1;
        }
        const j = judgeForkReport(report);
        console.log(`fork run: executed ${j.executed} node-talking tests`);
        for (const [file, n] of Object.entries(j.perFile)) {
            if (n === 0) console.log(`fork run: ${file} executed no test (every test in it skipped)`);
        }
        if (!j.ok) {
            console.error(j.reason);
            return 1;
        }
        return 0;
    } finally {
        fs.rmSync(reportPath, { force: true });
    }
}

if (require.main === module) {
    process.exit(main());
}
