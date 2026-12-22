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
// env) and can start from any working directory. Every child's identity is set from the
// outside: HOME and USERPROFILE through the spawner's homeOverride (both together, a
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
//
// Fixed by Phase 24 plan 24-06 (OD-71, D-07): defaultLockDir() is one machine-wide folder per
// platform, from constants only (Windows C:\ProgramData\crypto-snipe-bot\locks, Linux
// /run/lock/crypto-snipe-bot, macOS /Users/Shared/crypto-snipe-bot/locks), and a lock file or folder
// the process cannot write is refused PROCESS_LOCK_MECHANISM with "belongs to another OS user". Both
// claims above are fixedBug calls (correct unchanged), and the fix commit adds:
//   killed-holder-lock-reacquired (claim, AC-26)  child A acquires the default lock and prints the
//                                file it holds; A is force-killed while holding it; child C (another
//                                home, USERPROFILE and working directory) acquires the same wallet;
//                                correct: C holds the very file A held, in the machine-wide folder.
//                                Reversed, C acquires a different file under its own home, so the
//                                claim fails on lockPath and sameFileAsKilledHolder, not on acquired.
//   Two cross-account cases (plain, review L151@0b6e6a0; a second account matters in exactly two
//   ways, both proven without its password):
//     no identity input     the TypeScript compiler reads the process lock module (found by its
//                           defaultLockDir export through a walk of src/, AC-37) and finds no
//                           os.homedir, os.userInfo, os.tmpdir or process.env inside defaultLockDir
//                           or any function of the file it calls (comments are not code);
//     another user's file   the per-run wallet's lock file is made unwritable for this account
//                           (fs.chmodSync 0o444: the read-only attribute on Windows, the mode bits
//                           elsewhere), which is what another account's file is (the creator's file
//                           is read-only to the others); a child for that wallet is refused
//                           PROCESS_LOCK_MECHANISM naming the file and "belongs to another OS user",
//                           and does not acquire; once the permission is restored a holder probe
//                           acquires. (icacls /deny would need a process spawn, which the 22-11 spawn
//                           gate allows only through the railed spawner, for Node children.)
//   A6 (plain): the platform's machine-wide folder exists after a child acquired there and this
//   account can write it, checked with a failure that names the folder (CI runs Linux), never a skip.

import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import * as ts from 'typescript';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { killProcessTree, REPO_ROOT, spawnRailedChild, spawnRailedChildAsync, type CliResult, type SpawnRailedOptions } from '../../rails/spawnRailedChild.ts';
import { loadRepoModules, moduleExporting } from '../../helpers/sourceGraph.ts';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { newCaseId } from './fixtures/crashRun.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'processLockChild.ts');
const CHILD_TIMEOUT_MS = 60_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
/** The machine-wide lock folder D-07 rules (24-FIX-PROTOCOL.md section 11), per platform. */
const MACHINE_LOCK_DIR: string | undefined = (
    { win32: 'C:\\ProgramData\\crypto-snipe-bot\\locks', linux: '/run/lock/crypto-snipe-bot', darwin: '/Users/Shared/crypto-snipe-bot/locks' } as Record<
        string,
        string
    >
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
    // The per-run wallet's lock file in the machine-wide folder (temp homes go with their folders),
    // made writable again first in case the unwritable-file case stopped before it restored it.
    if (MACHINE_LOCK_DIR === undefined || ADDRESS === '') return;
    for (const f of [`${ADDRESS}.lock`, `${ADDRESS}.lock-journal`]) {
        const file = path.join(MACHINE_LOCK_DIR, f);
        try {
            fs.chmodSync(file, 0o644);
        } catch {
            /* absent */
        }
        fs.rmSync(file, { force: true });
    }
});

interface Identity {
    home: string;
    cwd: string;
    env: { USERNAME: string; USER: string; LOGNAME: string };
}

function tempDir(prefix: string): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    harnessState().disposers.push(async () => {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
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
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
            if (line.trim() !== '') kinds.push((JSON.parse(line) as { kind: string }).kind);
    }
    expect(kinds, 'the child ran with the rails').toContain('worker-start');
    expect(kinds.filter((k) => /deny|blocked|tripwire/.test(k))).toEqual([]);
}

function runChild(id: Identity, args: string[], label: string): CliResult {
    const runId = newCaseId('tx-026', label);
    const r = spawnRailedChild(process.execPath, [FIXTURE, ...args], childOpts(id, runId));
    onTestFailed(() => {
        console.error(`[AUD-TX-026 ${label}] status ${String(r.status)}\n${r.stdout}\n--- stderr ---\n${r.stderr.slice(-4000)}`);
    });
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
    const child = spawnRailedChildAsync(process.execPath, [FIXTURE, 'hold', address], childOpts(id, runId));
    let stdout = '';
    let stderr = '';
    let running = true;
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    const ended = new Promise<void>((resolve) =>
        child.once('close', () => {
            resolve();
        }),
    );
    void ended.then(() => {
        running = false;
    });
    const kill = async (): Promise<void> => {
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended;
    };
    harnessState().disposers.push(kill);
    const out = (): string => `${stdout}\n--- stderr ---\n${stderr}`;
    onTestFailed(() => {
        console.error(`[AUD-TX-026 ${label}] ${out().slice(-4000)}`);
    });
    const deadline = REAL_DATE_NOW() + CHILD_TIMEOUT_MS;
    while (lineAfter(stdout, 'ACQUIRED') === undefined) {
        if (!readNow(() => running)) throw new Error(`holder ${label} ended before ACQUIRED:\n${out()}`);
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
            // closes-finding: AUD-TX-026
            fixedBug(ctx, 'AUD-TX-026', {
                claim: 'lock-dir-follows-user-env',
                correct: { changedBy: [] as string[] },
                actual: { changedBy: printed.filter(([, dir]) => dir !== baseDir).map(([input]) => input) },
            });
            // Every child names the platform's machine-wide folder.
            expect(baseDir).toBe(MACHINE_LOCK_DIR);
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
            expect(
                lineAfter(second.stdout, 'ACQUIRED') !== undefined || lineAfter(second.stdout, 'REFUSED') !== undefined,
                'child B reached acquireProcessLock',
            ).toBe(true);
            const refused = lineAfter(second.stdout, 'REFUSED');
            // closes-finding: AUD-TX-026
            fixedBug(ctx, 'AUD-TX-026', {
                claim: 'second-process-not-refused',
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                correct: { bAcquired: false, bRefusedWith: 'PROCESS_LOCK_HELD' as string | null },
                actual: { bAcquired: lineAfter(second.stdout, 'ACQUIRED') !== undefined, bRefusedWith: refused === undefined ? null : refused.split(' ')[0] },
            });
            // The holder holds the machine-wide file, and B exited 1 on the refusal.
            expect(lineAfter(holder.out(), 'ACQUIRED')).toBe(path.join(must(MACHINE_LOCK_DIR, 'the machine-wide lock folder'), `${ADDRESS}.lock`));
            expect(second.status).toBe(1);
            await holder.kill();
        },
    );

    it(
        'killed-holder-lock-reacquired: after the holder is force-killed, a process under another home and working directory acquires the same lock file (AC-26)',
        { timeout: 120_000 },
        async (ctx) => {
            const a = identity('killed');
            const c = identity('next');
            const holder = await startHolder(a, ADDRESS, 'hold-killed');
            const heldPath = lineAfter(holder.out(), 'ACQUIRED');
            await holder.kill();
            // The path check: the holder had acquired and is gone; its lock file is still on disk.
            expect(holder.alive(), 'the holder was force-killed').toBe(false);
            expect(heldPath !== undefined && fs.existsSync(heldPath), 'the killed holder left its lock file').toBe(true);
            const next = runChild(c, ['try', ADDRESS], 'try-next');
            const lockPath = lineAfter(next.stdout, 'ACQUIRED') ?? null;
            // closes-finding: AUD-TX-026
            fixedBug(ctx, 'AUD-TX-026', {
                claim: 'killed-holder-lock-reacquired',
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                correct: { acquired: true, lockPath: path.join(MACHINE_LOCK_DIR as string, `${ADDRESS}.lock`) as string | null, sameFileAsKilledHolder: true },
                actual: { acquired: lockPath !== null, lockPath, sameFileAsKilledHolder: lockPath !== null && lockPath === heldPath },
            });
            expect(next.status).toBe(0);
        },
    );

    // ts.createProgram over the walk of src/ (as processLock.test.ts AC-23d's import check): its own limit.
    it(
        'cross-account (1): defaultLockDir and every function of processLock.ts it calls read no environment variable, home folder, user name or temp folder',
        { timeout: 60_000 },
        () => {
            // An identity read is a member access named homedir, userInfo or tmpdir, or anything read
            // through process.env. Comments are trivia to the parser, so a comment never counts.
            const identityReads = (sf: ts.SourceFile, rootName: string, declared: Map<string, ts.Node>): { hits: string[]; visited: Set<string> } => {
                const hits: string[] = [];
                const visited = new Set<string>();
                const queue: Array<[string, ts.Node]> = [[rootName, declared.get(rootName) as ts.Node]];
                while (queue.length > 0) {
                    const [name, node] = queue.shift() as [string, ts.Node];
                    if (visited.has(name)) continue;
                    visited.add(name);
                    const walk = (n: ts.Node): void => {
                        const read =
                            ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && /^process\s*\.\s*env\b/.test(n.getText(sf))) ||
                            (ts.isPropertyAccessExpression(n) && /^(homedir|userInfo|tmpdir)$/.test(n.name.text));
                        if (read) {
                            hits.push(`${name}: ${n.getText(sf)}`);
                            return;
                        }
                        if (ts.isIdentifier(n) && declared.has(n.text) && !visited.has(n.text)) queue.push([n.text, declared.get(n.text) as ts.Node]);
                        ts.forEachChild(n, walk);
                    };
                    walk(node);
                }
                return { hits, visited };
            };
            const declarations = (sf: ts.SourceFile): Map<string, ts.Node> => {
                const m = new Map<string, ts.Node>();
                const visit = (n: ts.Node): void => {
                    if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name) m.set(n.name.text, n);
                    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) m.set(n.name.text, n);
                    ts.forEachChild(n, visit);
                };
                visit(sf);
                return m;
            };
            // The module is found by the symbol it exports, through a walk of src/ (no file named, AC-37).
            const lockModule = moduleExporting(loadRepoModules(['src']), 'defaultLockDir');
            expect(lockModule.exports.has('acquireProcessLock'), `${lockModule.file} is the process lock module`).toBe(true);
            const sf = lockModule.sf;
            const declared = declarations(sf);
            expect(declared.has('defaultLockDir'), 'processLock.ts declares defaultLockDir').toBe(true);
            const real = identityReads(sf, 'defaultLockDir', declared);
            expect(real.hits).toEqual([]);
            expect(real.visited.has('ProcessLockError'), 'the walk followed defaultLockDir into what it calls').toBe(true);
            // The same walk sees an identity read, direct or one call away (so an empty list means none).
            const plantedSrc = 'function helper() { return process.env.HOME; }\nfunction defaultLockDir() { return require("os").homedir() + helper(); }\n';
            const planted = ts.createSourceFile('planted.ts', plantedSrc, ts.ScriptTarget.Latest, true);
            const plantedDecl = declarations(planted);
            expect(identityReads(planted, 'defaultLockDir', plantedDecl).hits).toEqual(['defaultLockDir: require("os").homedir', 'helper: process.env.HOME']);
        },
    );

    it(
        "cross-account (2): a lock file this account cannot write (another OS user's file) refuses PROCESS_LOCK_MECHANISM and never acquires",
        { timeout: 120_000 },
        () => {
            const id = identity('unwritable');
            const lockFile = path.join(must(MACHINE_LOCK_DIR, 'the machine-wide lock folder'), `${ADDRESS}.lock`);
            // The lock file exists (a child took the lock and exited), then it is made read-only.
            const first = runChild(id, ['try', ADDRESS], 'try-create');
            expect(lineAfter(first.stdout, 'ACQUIRED')).toBe(lockFile);
            fs.chmodSync(lockFile, 0o444);
            let restored = false;
            const restore = (): void => {
                if (restored) return;
                restored = true;
                fs.chmodSync(lockFile, 0o644);
            };
            harnessState().disposers.push(async () => {
                restore();
            });
            const refusedRun = runChild(id, ['try', ADDRESS], 'try-unwritable');
            const line = lineAfter(refusedRun.stdout, 'REFUSED') ?? '';
            expect(refusedRun.status, 'the start is refused').toBe(1);
            expect(lineAfter(refusedRun.stdout, 'ACQUIRED'), 'the lock was not acquired').toBeUndefined();
            expect(line.split(' ')[0]).toBe('PROCESS_LOCK_MECHANISM');
            const message = JSON.parse(line.slice(line.indexOf(' ') + 1)) as string;
            expect(message).toContain(lockFile);
            expect(message).toContain('belongs to another OS user');
            restore();
            const probe = runChild(id, ['try', ADDRESS], 'try-restored');
            expect(lineAfter(probe.stdout, 'ACQUIRED'), 'a holder probe acquires once the permission is restored').toBe(lockFile);
        },
    );

    it('A6: the machine-wide lock folder exists and this account can write it on this platform', { timeout: 60_000 }, () => {
        expect(MACHINE_LOCK_DIR, `D-07 defines a machine-wide lock folder for platform ${process.platform}`).toBeDefined();
        const dir = must(MACHINE_LOCK_DIR, 'the machine-wide lock folder');
        const r = runChild(identity('a6'), ['try', ADDRESS], 'try-a6');
        expect(lineAfter(r.stdout, 'ACQUIRED'), `assumption A6: a child can take a lock in ${dir}: ${r.stdout}`).toBe(path.join(dir, `${ADDRESS}.lock`));
        expect(fs.existsSync(dir), `assumption A6: the machine-wide lock folder ${dir} exists after a child acquired there`).toBe(true);
        let writable = true;
        try {
            fs.accessSync(dir, fs.constants.W_OK);
        } catch {
            writable = false;
        }
        expect(writable, `assumption A6: this account can create lock files in ${dir}`).toBe(true);
    });
});
