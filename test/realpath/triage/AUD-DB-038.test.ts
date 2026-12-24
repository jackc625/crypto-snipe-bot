// test/realpath/triage/AUD-DB-038.test.ts
// Phase 24 plan 24-23 Task 3 (card OD-73, D-120): AUD-DB-038 (24-REVIEW.md IN-30, S3).
//
// The finding: src/utils/dbPath.ts readSchemaFactsNoTouch probes a WAL-mode database through a copy
// in a probe folder beside it, but when that copy fails and the live file's -wal and -shm both
// exist, it falls back to a read-only open of the live file itself. A read-only WAL connection still
// writes read marks to the -shm and can run wal-index recovery, which breaks D-51 ("the live
// bot.db, -wal and -shm are still only read").
//
// How: the reviewer's case on the real probeExistingDb, in the AUD-DB-025 child
// (fixtures/dbProbeChild.ts, mode copy-fails; railed). The child's first copy of the main database
// file throws EBUSY, injected through the fs module object dbPath.ts calls (the fixture's only seam);
// every later copy is real. The database is a WAL-mode file made by the child's create mode, and
// this test holds a connection open on it while the child probes, so its -wal and -shm both exist,
// as they do beside a running bot. The child counts the SQLite connections opened on the live file
// itself (live-opens).
//   Correct:  the probe retries the copy and reads user_version 7 from it: PROBE_OK 7, live-opens 0.
//   Observed before the 24-23 fix: PROBE_OK 7, live-opens 1 (the fallback read the live file).
// Since the fix, the probe copies once more into a fresh probe folder and otherwise throws; the
// live-file branch is gone. The claim below is a fixedBug.
//
// No path here opens data/. Only the harness mocks are in use (harness/setup.ts); the child mocks
// nothing in src/.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { newCaseId } from './fixtures/crashRun.ts';
import { must } from '../../helpers/must.ts';

const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'dbProbeChild.ts');
const CHILD_TIMEOUT_MS = 60_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

function tempDir(prefix: string): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    harnessState().disposers.push(async () => {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    return d;
}

function lineAfter(out: string, prefix: string): string | undefined {
    const l = out.split(/\r?\n/).find((x) => x.startsWith(`${prefix} `) || x === prefix);
    return l === undefined ? undefined : l.slice(prefix.length + 1);
}

/** The rails ran in the child and denied or tripped nothing (the probe children use no network). */
function expectRailed(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const kinds: string[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
            if (line.trim() !== '') kinds.push((JSON.parse(line) as { kind: string }).kind);
    }
    expect(kinds, 'the child ran with the rails').toContain('worker-start');
    expect(kinds.filter((k) => /deny|blocked|tripwire/.test(k))).toEqual([]);
}

function runChild(args: string[], label: string): CliResult {
    const runId = newCaseId('db-038', label);
    const r = spawnRailedChild(process.execPath, [FIXTURE, ...args], { ledgerRunId: runId, timeoutMs: CHILD_TIMEOUT_MS });
    onTestFailed(() => {
        console.error(`[AUD-DB-038 ${label}] status ${String(r.status)}\n${r.stdout}\n--- stderr ---\n${r.stderr.slice(-4000)}`);
    });
    expect(r.status, `${label}: the child finished cleanly`).toBe(0);
    expectRailed(runId);
    return r;
}

describe('AUD-DB-038: a failed probe copy falls back to opening the live database', () => {
    it('one failed copy is retried in a fresh probe folder, and the live file is never opened', { timeout: 120_000 }, (ctx) => {
        const dir = tempDir('csb-db038-db-');
        const db = path.join(dir, 'bot.db');
        expect(lineAfter(runChild(['create', db], 'create').stdout, 'CREATED')).toBeDefined();

        // A connection held open on the live file, as a running bot holds one: its -wal and -shm exist.
        const held = new Database(db, { fileMustExist: true });
        let result: string | undefined;
        try {
            expect((held.prepare('SELECT COUNT(*) AS c FROM trades').get() as { c: number }).c).toBe(1);
            expect(fs.existsSync(`${db}-wal`) && fs.existsSync(`${db}-shm`), 'the live file has a -wal and a -shm').toBe(true);
            const tmp = tempDir('csb-db038-tmp-');
            result = lineAfter(runChild(['copy-fails', db, tmp], 'copy-fails').stdout, 'PROBE_OK');
            expect(fs.readdirSync(tmp), 'nothing in the child OS temp folder').toEqual([]);
        } finally {
            held.close();
        }
        // The path check: the probe returned and read the database's user_version.
        expect(result, 'the probe returned').toBeDefined();
        const m = /^(\d+) live-opens=(\d+)$/.exec(must(result, 'result'));
        expect(m, `PROBE_OK line shape: ${String(result)}`).not.toBeNull();
        expect(Number(must(m, 'm')[1])).toBe(7);
        // closes-finding: AUD-DB-038
        fixedBug(ctx, 'AUD-DB-038', {
            claim: 'failed-copy-opens-live-file',
            correct: { userVersion: 7, liveOpens: 0 },
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
            actual: { userVersion: Number(m![1]), liveOpens: Number(m![2]) },
        });
        expect(
            fs.readdirSync(dir).filter((n) => n.startsWith('.csb-db-probe-')),
            'no probe folder left beside the database',
        ).toEqual([]);
    });
});
