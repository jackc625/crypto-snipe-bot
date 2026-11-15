// test/unit/rails/forkLedgerProject.test.ts
// Phase 24 plan 24-04 Task 9 (review L106@0b6e6a0) — the fork project loads the rail-ledger run
// record, so the operator's fork commands under
//   verify-prod-untouched --require-ledger --expect-projects fork
// find a run summary (scripts/verify-prod-untouched.ts checkLedger reads <ledger root>/<run id>/
// summary.json and needs `fork` in summary.projects and at least one worker labelled `fork`).
//
// Three facts, each pinned:
//   1. vitest.config.ts's fork project lists test/rails/ledgerRun.ts FIRST in its globalSetup, then
//      test/fork/setup.ts (the ledger's project record exists before Hardhat starts);
//   2. its env labels every fork worker CSB_RAIL_PROJECT=fork (the label workersByProject groups by);
//   3. ledgerRun.ts's own project-name resolution yields `fork` for that project: its real setup()
//      and teardown run in a railed child on a case run id of its own (spawnRailedChild ledgerRunId,
//      so the live run's ledger is never touched), given the project object Vitest passes (name from
//      the fork project's config), and the run record and summary name the project `fork`.

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import mainConfig from '../../../vitest.config';
import { spawnRailedChild } from '../../rails/spawnRailedChild';

interface ProjectTest {
    name?: string;
    globalSetup?: string[];
    env?: Record<string, string>;
}
type Cfg = { test?: { projects?: Array<{ test?: ProjectTest }> } };

const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const TS_NODE = ['-r', 'ts-node/register/transpile-only'];

function forkProject(): ProjectTest {
    const p = ((mainConfig as Cfg).test?.projects ?? []).find((x) => x.test?.name === 'fork');
    if (!p || !p.test) throw new Error('project fork not found in vitest.config.ts');
    return p.test;
}

describe('the fork project loads the rail ledger (verify-prod-untouched --require-ledger --expect-projects fork)', () => {
    it('lists test/rails/ledgerRun.ts first in its globalSetup, then test/fork/setup.ts', () => {
        const fork = forkProject();
        expect(fork.globalSetup?.[0]).toBe('test/rails/ledgerRun.ts');
        expect(fork.globalSetup).toEqual(['test/rails/ledgerRun.ts', 'test/fork/setup.ts']);
    });

    it('labels its workers CSB_RAIL_PROJECT=fork', () => {
        expect(forkProject().env?.CSB_RAIL_PROJECT).toBe('fork');
    });

    // A ts-node child (about 2 s alone); the limit leaves room for a loaded full run.
    it("ledgerRun.ts's project-name resolution yields fork for the fork project", { timeout: 60_000 }, () => {
        const name = forkProject().name;
        expect(name).toBe('fork');
        const runId = `case-fork-ledger-project-${process.pid}-${Date.now()}`;
        const runDir = path.join(LEDGER_ROOT, runId);
        // The project object Vitest passes to a globalSetup carries the project's name; ledgerRun
        // also accepts it under config.name. Both are given, as Vitest's TestProject has both.
        const script =
            `const l = require(${JSON.stringify(path.join(__dirname, '..', '..', 'rails', 'ledgerRun.ts'))});` +
            `const teardown = l.setup({ name: ${JSON.stringify(name)}, config: { name: ${JSON.stringify(name)} } });` +
            `teardown();`;
        try {
            const r = spawnRailedChild(process.execPath, [...TS_NODE, '-e', script], { ledgerRunId: runId, timeoutMs: 50_000 });
            expect(r.status, r.stderr).toBe(0);
            const record = JSON.parse(fs.readFileSync(path.join(runDir, 'projects', 'fork.json'), 'utf8')) as { project: string; finishedAt?: string };
            expect(record.project).toBe('fork');
            expect(typeof record.finishedAt).toBe('string');
            const summary = JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8')) as { runId: string; projects: Array<{ project: string }> };
            expect(summary.runId).toBe(runId);
            expect(summary.projects.map((p) => p.project)).toEqual(['fork']);
        } finally {
            fs.rmSync(runDir, { recursive: true, force: true });
        }
    });
});
