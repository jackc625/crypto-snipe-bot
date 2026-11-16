// test/realpath/triage/AUD-TX-026.test.ts
// Phase 24 plan 24-06 Task 8 (AUDIT-02 form, AC-25, AC-09): AUD-TX-026, the single-instance process
// lock follows the OS user's home folder, so a second bot for the same wallet started with another
// HOME / USERPROFILE (another OS account, or a changed environment) takes its own lock file and is
// not refused.
//
// The finding: src/utils/processLock.ts defaultLockDir() builds the lock folder from os.homedir()
// (USERPROFILE on Windows, HOME elsewhere). The lock file is <folder>/<wallet>.lock, so the
// exclusion holds only between processes that resolve the same home folder.
//
// How: fixtures/processLockChild.ts runs as a railed child (the rails preload, the inert sentinel
// env) through the ts-node bin, so it can start from any working directory. Every child's identity
// is set from the outside: HOME and USERPROFILE through the spawner's homeOverride (both together, a
// fresh folder under the OS temp folder), USERNAME, USER and LOGNAME through inheritedEnv, and the
// working directory through cwd (another fresh temp folder). The children print where the default
// lock lives, or take the real default lock for one per-run random test wallet (`0x` + 40 random
// hex, generated in beforeAll; never the sentinel wallet), and afterAll deletes that wallet's lock
// file wherever a child may have put it.
//
// Claims (one per test):
//   lock-dir-follows-user-env    a base child and one child per identity input, each changing only
//                                that input, print defaultLockDir(); correct: no input changes it.
//   second-process-not-refused   child A holds the default lock under one home and working
//                                directory; child B with another home and working directory tries
//                                the same wallet; correct: B is refused PROCESS_LOCK_HELD.
//
// The child mocks nothing; only the harness setup runs in this process (no scenario, real timers).

import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { killProcessTree, REPO_ROOT, spawnRailedChild, spawnRailedChildAsync, type CliResult, type SpawnRailedOptions } from '../../rails/spawnRailedChild';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { newCaseId } from './fixtures/crashRun';

const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'processLockChild.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const CHILD_TIMEOUT_MS = 60_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
/** The machine-wide lock folder D-07 rules (24-FIX-PROTOCOL.md section 11), per platform. */
const MACHINE_LOCK_DIR: string | undefined = (
    { win32: 'C:\\ProgramData\\crypto-snipe-bot\\locks', linux: '/run/lock/crypto-snipe-bot', darwin: '/Users/Shared/crypto-snipe-bot/locks' } as Record<string, string>
)[process.platform];

// Real timers, captured when this module loads: the children run on real time.
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
const REAL_DATE_NOW: () => number = Date.now;

let ADDRESS = '';

beforeAll(() => {
    ADDRESS = `0x${randomBytes(20).toString('hex')}`;
});

afterAll(() => {
    // The per-run wallet's lock file in the machine-wide folder (temp homes go with their folders).
    if (MACHINE_LOCK_DIR === undefined || ADDRESS === '') return;
    for (const f of [`${ADDRESS}.lock`, `${ADDRESS}.lock-journal`]) fs.rmSync(path.join(MACHINE_LOCK_DIR, f), { force: true });
});

interface Identity {
    home: string;
    cwd: string;
    env: { USERNAME: string; USER: string; LOGNAME: string };
}

function tempDir(prefix: string): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    harnessState().disposers.push(async () => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    return d;
}

function identity(label: string): Identity {
    const user = `csb-tx026-${label}`;
    return { home: tempDir(`csb-tx026-home-${label}-`), cwd: tempDir(`csb-tx026-cwd-${label}-`), env: { USERNAME: user, USER: user, LOGNAME: user } };
}

function childOpts(id: Identity, ledgerRunId: string): SpawnRailedOptions {
    return { cwd: id.cwd, homeOverride: id.home, inheritedEnv: { ...id.env }, ledgerRunId, timeoutMs: CHILD_TIMEOUT_MS };
}

function lines(out: string): string[] {
    return out.split(/\r?\n/).filter((l) => l !== '');
}

function lineAfter(out: string, prefix: string): string | undefined {
    const l = lines(out).find((x) => x.startsWith(`${prefix} `));
    return l === undefined ? undefined : l.slice(prefix.length + 1);
}

/** The rails ran in the child and denied or tripped nothing (the lock children use no network). */
function expectRailed(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const kinds: string[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') kinds.push((JSON.parse(line) as { kind: string }).kind);
    }
    expect(kinds, 'the child ran with the rails').toContain('worker-start');
    expect(kinds.filter((k) => /deny|blocked|tripwire/.test(k))).toEqual([]);
}

function runChild(id: Identity, args: string[], label: string): CliResult {
    const runId = newCaseId('tx-026', label);
    const r = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, ...args], childOpts(id, runId));
    onTestFailed(() => console.error(`[AUD-TX-026 ${label}] status ${String(r.status)}\n${r.stdout}\n--- stderr ---\n${r.stderr.slice(-4000)}`));
    expectRailed(runId);
    return r;
}

interface Holder {
    out: () => string;
    alive: () => boolean;
    kill: () => Promise<void>;
}

/** Start a child that takes the default lock and stays alive; resolves once it printed ACQUIRED. */
async function startHolder(id: Identity, address: string, label: string): Promise<Holder> {
    const runId = newCaseId('tx-026', label);
    const child = spawnRailedChildAsync(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, 'hold', address], childOpts(id, runId));
    let stdout = '';
    let stderr = '';
    let running = true;
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    const ended = new Promise<void>((resolve) => child.once('close', () => resolve()));
    void ended.then(() => {
        running = false;
    });
    const kill = async (): Promise<void> => {
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended;
    };
    harnessState().disposers.push(kill);
    const out = (): string => `${stdout}\n--- stderr ---\n${stderr}`;
    onTestFailed(() => console.error(`[AUD-TX-026 ${label}] ${out().slice(-4000)}`));
    const deadline = REAL_DATE_NOW() + CHILD_TIMEOUT_MS;
    while (lineAfter(stdout, 'ACQUIRED') === undefined) {
        if (!running) throw new Error(`holder ${label} ended before ACQUIRED:\n${out()}`);
        if (REAL_DATE_NOW() > deadline) throw new Error(`holder ${label} printed no ACQUIRED within ${CHILD_TIMEOUT_MS} ms:\n${out()}`);
        await realSleep(20);
    }
    return { out, alive: () => running, kill };
}

describe('AUD-TX-026: the process lock follows the OS user home folder', () => {
    it(
        'lock-dir-follows-user-env: no identity input (HOME/USERPROFILE, USERNAME, USER, LOGNAME, working directory) moves the default lock folder',
        { timeout: 120_000 },
        (ctx) => {
            const base = identity('base');
            const variants: Array<[string, Identity]> = [
                ['home', { ...base, home: tempDir('csb-tx026-home-other-') }],
                ['USERNAME', { ...base, env: { ...base.env, USERNAME: 'csb-tx026-other-username' } }],
                ['USER', { ...base, env: { ...base.env, USER: 'csb-tx026-other-user' } }],
                ['LOGNAME', { ...base, env: { ...base.env, LOGNAME: 'csb-tx026-other-logname' } }],
                ['cwd', { ...base, cwd: tempDir('csb-tx026-cwd-other-') }],
            ];
            const dirOf = (id: Identity, label: string): string | undefined => lineAfter(runChild(id, ['dir'], label).stdout, 'LOCK_DIR');
            const baseDir = dirOf(base, 'dir-base');
            const printed = variants.map(([input, id]) => [input, dirOf(id, `dir-${input.toLowerCase()}`)] as const);
            // The path check: every child reached defaultLockDir() and printed a folder.
            expect(baseDir, 'the base child printed its lock folder').toBeTruthy();
            for (const [input, dir] of printed) expect(dir, `the ${input} child printed its lock folder`).toBeTruthy();
            knownBug(ctx, 'AUD-TX-026', {
                claim: 'lock-dir-follows-user-env',
                correct: { changedBy: [] as string[] },
                observed: { changedBy: ['home'] },
                actual: { changedBy: printed.filter(([, dir]) => dir !== baseDir).map(([input]) => input) },
                expectedPlain: 'The default lock folder is the same whatever HOME, USERPROFILE, user name or working directory the process starts with.',
                actualPlain: 'A different HOME/USERPROFILE gives a different lock folder, so the lock file for the same wallet is a different file.',
            });
        },
    );

    it(
        'second-process-not-refused: a second process for the same wallet under another home and working directory is refused while the first holds the lock',
        { timeout: 120_000 },
        async (ctx) => {
            const a = identity('a');
            const b = identity('b');
            const holder = await startHolder(a, ADDRESS, 'hold-a');
            const second = runChild(b, ['try', ADDRESS], 'try-b');
            // The path check: the holder still holds, and the second child reached acquireProcessLock.
            expect(holder.alive(), 'holder A is still running').toBe(true);
            expect(lineAfter(second.stdout, 'ACQUIRED') !== undefined || lineAfter(second.stdout, 'REFUSED') !== undefined, 'child B reached acquireProcessLock').toBe(true);
            const refused = lineAfter(second.stdout, 'REFUSED');
            knownBug(ctx, 'AUD-TX-026', {
                claim: 'second-process-not-refused',
                correct: { bAcquired: false, bRefusedWith: 'PROCESS_LOCK_HELD' as string | null },
                observed: { bAcquired: true, bRefusedWith: null },
                actual: { bAcquired: lineAfter(second.stdout, 'ACQUIRED') !== undefined, bRefusedWith: refused === undefined ? null : refused.split(' ')[0] },
                expectedPlain: 'A second bot process for the same wallet is refused PROCESS_LOCK_HELD while the first one holds the lock, whatever its home folder.',
                actualPlain: 'The second process, started with another home folder, takes its own lock file and starts.',
            });
            await holder.kill();
        },
    );
});
