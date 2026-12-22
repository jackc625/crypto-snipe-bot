// test/unit/rails/ledgerPidReuse.test.ts
// Phase 24 (orchestrator fix between 24-01 and 24-02) — AUD-TESTI-030: the SAFE-02 rail ledger
// must give each process its own file, so a process's readLedger() never returns the lines of
// another process that had the same pid. Windows reuses pids: before this fix the ledger file
// was <run>/<pid>.jsonl, a later process with a dead process's pid appended to and read that
// file, and childRails.test.ts saw a crashed child's env-override entry (DB_PATH) in its own
// ledger (full railed suite at 337aa0b, run-20261114T163224-11952-a213e3/10284.jsonl).
//
// One railed child (test/rails/probes/ledgerPidReuseProbe.cjs) runs in its own ledger run
// (ledgerRunId), plays the dead process by planting foreign entries in <run>/<pid>.jsonl and in
// a sibling <run>/<pid>-<other nonce>.jsonl, appends its own entry, re-installs the rails and
// reports what readLedger() returns. The run folder is removed afterwards; nothing planted
// reaches the real run's summary.
//
// closes-finding: AUD-TESTI-030 (regression test: planted foreign same-pid entries never reach readLedger)

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnRailedChild } from '../../rails/spawnRailedChild.ts';

const PROBE = 'test/rails/probes/ledgerPidReuseProbe.cjs';
const CHILD_MS = 30_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

interface ReuseProbeOut {
    pid: number;
    ledgerName: string;
    ledgerPathAfterReinstall: 'unchanged' | 'moved';
    plantedFiles: string[];
    kinds: string[];
    plantedSeen: string[];
    ownSeen: boolean;
    explicitRunIdKinds: string[];
    ownPidKinds: string[];
    foreignPid: string;
}

const runId = `case-ledger-pid-reuse-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
let out: ReuseProbeOut;

beforeAll(() => {
    const r = spawnRailedChild(process.execPath, [PROBE], { timeoutMs: CHILD_MS, ledgerRunId: runId });
    const line = r.stdout
        .trim()
        .split(/\r?\n/)
        .filter((l) => l.startsWith('{'))
        .pop();
    if (r.status !== 0 || !line) throw new Error(`ledgerPidReuseProbe failed (status ${String(r.status)}): ${r.stderr.slice(0, 2000)}`);
    out = JSON.parse(line) as ReuseProbeOut;
}, CHILD_MS);

afterAll(() => {
    fs.rmSync(path.join(LEDGER_ROOT, runId), { recursive: true, force: true });
});

describe('rail ledger: one file per process, even when a pid is reused (AUD-TESTI-030)', () => {
    it("readLedger() never returns another same-pid process's lines (old <pid>.jsonl name or a sibling nonce)", () => {
        expect(out.plantedSeen).toEqual([]);
        expect(out.ownSeen).toBe(true);
        expect(out.kinds).toContain('worker-start');
    });

    it('the ledger file is <pid>-<16 hex nonce>.jsonl and a re-install keeps it', () => {
        expect(out.ledgerName).toMatch(new RegExp(`^${out.pid}-[0-9a-f]{16}\\.jsonl$`));
        expect(out.plantedFiles).not.toContain(out.ledgerName);
        expect(out.ledgerPathAfterReinstall).toBe('unchanged');
    });

    it('readLedger({ runId }) and readLedger({ pid: own pid }) read the same own file', () => {
        expect(out.explicitRunIdKinds).toEqual(out.kinds);
        expect(out.ownPidKinds).toEqual(out.kinds);
    });

    it("readLedger({ pid: another pid }) is refused, never read (another process's nonce is unknowable)", () => {
        expect(out.foreignPid).toMatch(/^TypeError: readLedger: /);
    });

    it('the run folder still holds the planted files, so the run summary (every *.jsonl) would see them', () => {
        const names = fs.readdirSync(path.join(LEDGER_ROOT, runId));
        for (const f of out.plantedFiles) expect(names).toContain(f);
        expect(names).toContain(out.ledgerName);
    });
});
