// test/realpath/triage/AUD-BUY-051.test.ts
// Phase 24 plan 24-25 Task 5 (D-120): AUD-BUY-051 (24-REVIEW.md WR-07).
//
// The finding: the V2 lock gate (src/utils/tokenSafety.ts isLiquidityLockedForChain) asks GoPlus on
// every chain, and src/utils/safetyProviders/goplus.ts (like mudra.ts) bounds its request only by
// axios's `timeout: 10000`, a socket idle timeout, inside `retry` (4 attempts, 1 + 2 + 4 s backoff).
// The gate and the V2 safety bank are Promise.alls, so one GoPlus answer that never comes holds every
// ETH V2 snipe for about 47 s, far past RPC_TIMEOUT_MS, the bound the unicrypt adapter already has.
//
// Real path, in a railed child process (fixtures/goplusHeldAnswer.ts): the real goplusLocks and the
// real axios, its GoPlus request moved by an axios interceptor to a loopback server that accepts it and
// never answers. RPC_TIMEOUT_MS is 1000 in the child.
//   - goplus-lock-read-unbounded: correct: goplusLocks settles within 2 x RPC_TIMEOUT_MS (one attempt,
//     bounded by RPC_TIMEOUT_MS). Observed: it has not settled when that bound passes.
//
// Fixed by plan 24-25 Task 5: the GoPlus and Mudra reads (and their sibling, the Unicrypt read) make one
// attempt bounded by RPC_TIMEOUT_MS (withTimeout plus axios' timeout). The claim is a fixedBug call
// (correct unchanged).
//
// Nothing here mocks anything: the child loads no harness mock, and the network is the loopback server.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { harnessState } from '../harness/chain';
import { fixedBug } from '../harness/fixedBug';

const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const RPC_TIMEOUT_MS = '1000';
const MUDRA_FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'mudraHeldAnswer.ts');
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'goplusHeldAnswer.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

function tempFolder(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-aud-buy-051-${label}-`)));
    harnessState().disposers.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    return dir;
}

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-buy051-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

/** The child's own rail ledger: the rails started, every connection was loopback, nothing was denied. */
function expectRailedLoopbackOnly(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: Array<{ kind: string; target?: { class?: string } }> = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
            if (line.trim() !== '') entries.push(JSON.parse(line) as { kind: string });
    }
    expect(
        entries.some((e) => e.kind === 'worker-start'),
        'the child ran with the rails',
    ).toBe(true);
    expect(
        entries.filter((e) => e.kind === 'net-allow' && e.target?.class !== 'loopback'),
        'only loopback connections',
    ).toEqual([]);
    expect(
        entries.filter((e) => /deny|blocked|tripwire/.test(e.kind)),
        'nothing denied',
    ).toEqual([]);
}

function describeRun(r: CliResult): string {
    return `status ${r.status}\nstdout (tail):\n${r.stdout.slice(-3000)}\nstderr (tail):\n${r.stderr.slice(-2000)}`;
}

describe('AUD-BUY-051: the GoPlus lock read has no wall-clock bound', () => {
    it('goplus-lock-read-unbounded: a GoPlus answer held open keeps goplusLocks unsettled past 2 x RPC_TIMEOUT_MS', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const cwd = tempFolder('cwd');
        const ledgerRunId = newCaseId('held');
        const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE], {
            cwd,
            envOverrides: { RPC_TIMEOUT_MS },
            ledgerRunId,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        onTestFailed(() => {
            console.error(`[AUD-BUY-051] ${describeRun(run)}`);
        });
        expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
        expect(run.status, 'the child exited 0').toBe(0);
        const done = run.stdout.split(/\r?\n/).find((l) => l.startsWith('GOPLUS_DONE '));
        expect(done, 'the child printed GOPLUS_DONE').toBeDefined();
        const out = JSON.parse(done!.slice('GOPLUS_DONE '.length)) as {
            boundMs: number;
            settled: boolean;
            elapsedMs: number | null;
            records: unknown;
            requests: number;
        };
        // Setup facts: the bound is 2 x RPC_TIMEOUT_MS and the request reached the held server.
        expect(out.boundMs).toBe(2 * Number(RPC_TIMEOUT_MS));
        expect(out.requests).toBeGreaterThanOrEqual(1);
        expectRailedLoopbackOnly(ledgerRunId);

        // closes-finding: AUD-BUY-051
        fixedBug(ctx, 'AUD-BUY-051', {
            claim: 'goplus-lock-read-unbounded',
            correct: { settledWithinBound: true },
            actual: { settledWithinBound: out.settled },
        });
        // The one bounded attempt counts no GoPlus lock.
        expect(out.records).toEqual([]);
        expect(out.requests).toBe(1);
    });

    // Plain case (no fixedBug claim): the sibling Mudra read has the same bound.
    it(
        'mudra-lock-read-bounded: a Mudra answer held open leaves mudraLocks settled within 2 x RPC_TIMEOUT_MS with no lock counted',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const cwd = tempFolder('cwd-mudra');
            const ledgerRunId = newCaseId('mudra-held');
            const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', MUDRA_FIXTURE], {
                cwd,
                envOverrides: { RPC_TIMEOUT_MS },
                ledgerRunId,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            onTestFailed(() => {
                console.error(`[AUD-BUY-051 mudra] ${describeRun(run)}`);
            });
            expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
            expect(run.status, 'the child exited 0').toBe(0);
            const done = run.stdout.split(/\r?\n/).find((l) => l.startsWith('MUDRA_DONE '));
            expect(done, 'the child printed MUDRA_DONE').toBeDefined();
            const out = JSON.parse(done!.slice('MUDRA_DONE '.length)) as {
                boundMs: number;
                settled: boolean;
                elapsedMs: number | null;
                records: unknown;
                requests: number;
            };
            // Setup facts: the bound is 2 x RPC_TIMEOUT_MS and the request reached the held server.
            expect(out.boundMs).toBe(2 * Number(RPC_TIMEOUT_MS));
            expect(out.requests).toBeGreaterThanOrEqual(1);
            expectRailedLoopbackOnly(ledgerRunId);

            expect(out.settled, 'mudraLocks settled within the bound').toBe(true);
            expect(out.records).toEqual([]);
            expect(out.requests).toBe(1);
        },
    );
});
