// test/unit/rails/verifyProdRedact.test.ts
// Phase 24 plan 24-04 Task 2 (Pitfall 9, review L108@0b6e6a0, plan check rounds 1 and 2):
// verify-prod-untouched --redact-fork-url.
//
// The real runWrappedRedacted runs in a railed child (test/unit/rails/fixtures/verifyProdRedactChild.ts,
// started through spawnRailedChild) on a temporary data folder passed as a parameter, so the live
// <repo>/data the rails protect is never read. The wrapped grandchild writes the sentinel URL in every
// form (split across writes, the key alone, percent-encoded, inside an ethers error) and about 2.4 MiB
// of numbered filler to each stream, then exits 3. The cases assert: no SENTINEL reaches either sink;
// the exit code is passed through; every filler line arrives, in order (nothing truncated, no spawnSync
// buffer); and a grandchild that appends to the temp data folder is still reported touched (exit 1).
// mainRedacted is called in process with a rejecting and a data-change `run`.

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as path from 'path';
import { spawnRailedChild, REPO_ROOT } from '../../rails/spawnRailedChild';
import { mainRedacted, type WrapResult } from '../../../scripts/verify-prod-untouched';

const FIXTURE = path.join(REPO_ROOT, 'test', 'unit', 'rails', 'fixtures', 'verifyProdRedactChild.ts');
const TS_NODE = ['-r', 'ts-node/register/transpile-only'];
const SENTINEL_URL = 'https://user:SENTINELPASS@rpc.example.test/v2/SENTINELKEY0123456789?apikey=SENTINELQ&x=1';

interface FixtureOut {
    exitCode: number;
    childStatus: number | null;
    untouched: boolean;
    sentinelCount: number;
    sentinelCountOut: number;
    sentinelCountErr: number;
    stdoutLines: number;
    stderrLines: number;
    lastFillerOut: number;
    lastFillerErr: number;
    fillerInOrderOut: boolean;
    fillerInOrderErr: boolean;
}

function runFixture(mode: 'stream' | 'append'): FixtureOut {
    const r = spawnRailedChild(process.execPath, [...TS_NODE, FIXTURE, mode], { timeoutMs: 110_000 });
    const last = r.stdout.trim().split('\n').pop() ?? '';
    let parsed: unknown;
    try {
        parsed = JSON.parse(last);
    } catch {
        throw new Error(`fixture printed no JSON (status ${String(r.status)}); stderr: ${r.stderr.replace(/SENTINEL/g, '<s>').slice(0, 2000)}`);
    }
    if ((parsed as { fixtureError?: string }).fixtureError) throw new Error(`fixture error: ${(parsed as { fixtureError: string }).fixtureError}`);
    expect(r.status, 'the fixture itself exits 0').toBe(0);
    return parsed as FixtureOut;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('verify-prod-untouched --redact-fork-url (runWrappedRedacted)', () => {
    // Measured 2026-11-14: this case 1.6 s alone and 7.0 s in the full railed run, the append case 0.7 s
    // alone and 3.2 s in the full run; each starts a ts-node
    // child and a grandchild, so the limit leaves room for a loaded full run (unit testTimeout is 5 s).
    it('streams every line of both streams through the redactor, unbuffered, and passes the exit code through', { timeout: 120_000 }, () => {
        const o = runFixture('stream');
        expect(o.sentinelCountOut, 'no SENTINEL on the stdout sink').toBe(0);
        expect(o.sentinelCountErr, 'no SENTINEL on the stderr sink').toBe(0);
        expect(o.sentinelCount).toBe(0);
        expect(o.childStatus, 'the grandchild exit status').toBe(3);
        expect(o.exitCode, 'the wrapper passes the child exit code through').toBe(3);
        expect(o.untouched, 'the temp data folder is untouched').toBe(true);
        expect(o.lastFillerOut).toBe(30000);
        expect(o.lastFillerErr).toBe(30000);
        expect(o.fillerInOrderOut).toBe(true);
        expect(o.fillerInOrderErr).toBe(true);
        expect(o.stdoutLines, 'four marker lines and 30000 filler lines on stdout').toBe(30004);
        expect(o.stderrLines, 'four marker lines and 30000 filler lines on stderr').toBe(30004);
    });

    it('still reports a data folder change on the streamed path (exit 1)', { timeout: 120_000 }, () => {
        const o = runFixture('append');
        expect(o.untouched).toBe(false);
        expect(o.exitCode).toBe(1);
        expect(o.childStatus).toBe(0);
    });
});

describe('mainRedacted (the --redact-fork-url CLI branch)', () => {
    const options = {
        dataDir: path.join(REPO_ROOT, 'no-such-data-folder-for-this-case'),
        command: ['node', '-e', '0'],
        runId: 'vpu-20261114T000000-1-aaaaaa',
        redactUrl: SENTINEL_URL,
    };

    it('resolves 2 and logs the crash line, redacted, when the run rejects', async () => {
        const lines: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
            lines.push(a.map(String).join(' '));
        });
        const code = await mainRedacted(options, async () => {
            throw new Error(`boom while running against ${SENTINEL_URL}`);
        });
        expect(code).toBe(2);
        expect(lines.some((l) => l.startsWith('verify-prod-untouched: crashed:'))).toBe(true);
        expect(lines.join('\n')).not.toContain('SENTINEL');
    });

    it('resolves the run exit code (1, a data change) unchanged', async () => {
        const code = await mainRedacted(options, async () => ({ exitCode: 1 }) as unknown as WrapResult);
        expect(code).toBe(1);
    });
});
