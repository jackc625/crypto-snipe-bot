// test/realpath/triage/AUD-DB-025.test.ts
// Phase 24 plan 24-06 Task 9 (AUDIT-02 form, AC-65, AC-09): AUD-DB-025, the startup database probe
// copies a WAL-mode database (the trade history, no keys) into the OS temp folder, and a force-kill
// during the probe leaves that copy behind for good.
//
// The finding: src/utils/dbPath.ts readSchemaFactsNoTouch (reached from probeExistingDb, which
// openGuardedDb runs at every boot and scripts/db-init.ts runs too) copies a WAL-mode file and its
// -wal into fs.mkdtempSync(path.join(os.tmpdir(), 'csb-db-probe-')) and removes that folder only in a
// finally block. A process killed between the copy and the finally leaves the copy in the shared OS
// temp folder, and nothing removes it later.
//
// How: fixtures/dbProbeChild.ts runs as a railed child (the rails preload, the inert sentinel env)
// and runs the real probeExistingDb on a WAL-mode database in a fresh temp database folder, with its
// OS temp folder (TEMP, TMP and TMPDIR, set inside the child before the probe) pointed at another
// fresh folder this test snapshots. Modes: return (a good probe), throw (a file whose header says WAL
// mode with an invalid page size: the copy is made, then its read throws), and hang (the child blocks
// right after the probe copied the main file and is force-killed there), followed by a restart run
// (a good probe with the same OS temp folder).
//
// Claim (one per test):
//   probe-copy-in-os-temp   entries left in the child's OS temp folder after return, after throw,
//                           and after the kill in hang mode followed by a restart run; correct: none
//                           in any case.
//
// The child mocks nothing in src/: its hang mode adds a block after the real copy. Only the harness
// setup runs in this process (no scenario, real timers).
//
// Fixed by Phase 24 plan 24-06 (OD-73, D-51): readSchemaFactsNoTouch copies into
// fs.mkdtempSync(path.join(<the database's folder>, '.csb-db-probe-<pid>-')) and, before every probe,
// sweeps the probe folders beside the database whose owning process is gone or that are older than
// 10 minutes. probe-copy-in-os-temp is a fixedBug call (correct unchanged), and the fix commit adds:
//   probe-copy-beside-database (claim)     at the hang marker: is a probe folder in the child's OS
//                                          temp folder, and is one beside the database; correct
//                                          { copyInOsTemp: false, copyBesideDatabase: true }
//                                          (reversed: true / false).
//   restart-sweeps-leftover-probe (claim)  after the kill and the restart run: probe entries in the
//                                          OS temp folder and probe folders beside the database;
//                                          correct 0 / 0 (reversed: the copy stays in the OS temp
//                                          folder, 1, and nothing is beside the database).
//   a live probe survives another process's sweep (plain, review L153@0b6e6a0)  a hang-mode child
//                                          holds its probe folder; a second child probes the same
//                                          database folder and the first child's folder is still
//                                          there; once the first child is killed, a third probe
//                                          removes it. RED under a named mutation of the sweep (the
//                                          owner check dropped), recorded in 24-06-SUMMARY.md.
// resolveDbPath's Vitest default database folder under os.tmpdir() (edge E10) is unchanged: it is
// where test databases live, not a probe copy.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { killProcessTree, REPO_ROOT, spawnRailedChild, spawnRailedChildAsync, type CliResult } from '../../rails/spawnRailedChild';
import { harnessState } from '../harness/chain';
import { fixedBug } from '../harness/fixedBug';
import { newCaseId } from './fixtures/crashRun';

const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'dbProbeChild.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const CHILD_TIMEOUT_MS = 60_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

// Real timers, captured when this module loads: the children run on real time.
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
const REAL_DATE_NOW: () => number = Date.now;

function tempDir(prefix: string): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    harnessState().disposers.push(async () => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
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
    const runId = newCaseId('db-025', label);
    const r = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, ...args], { ledgerRunId: runId, timeoutMs: CHILD_TIMEOUT_MS });
    onTestFailed(() => console.error(`[AUD-DB-025 ${label}] status ${String(r.status)}\n${r.stdout}\n--- stderr ---\n${r.stderr.slice(-4000)}`));
    expect(r.status, `${label}: the child finished cleanly`).toBe(0);
    expectRailed(runId);
    return r;
}

/** A WAL-mode database (or, with corrupt, a WAL-headed file the probe cannot read) in a fresh folder. */
function walDb(label: string, corrupt = false): { dir: string; db: string } {
    const dir = tempDir(`csb-db025-db-${label}-`);
    const db = path.join(dir, 'bot.db');
    expect(lineAfter(runChild([corrupt ? 'create-corrupt' : 'create', db], `create-${label}`).stdout, 'CREATED')).toBeDefined();
    return { dir, db };
}

/** Everything in a folder, recursively, as relative paths (a fresh OS temp folder starts empty). */
function entries(dir: string): string[] {
    return (fs.readdirSync(dir, { recursive: true }) as string[]).map((e) => e.split(path.sep).join('/')).sort();
}

/** The probe folders beside a database (top level of its folder). */
function probeFolders(dbDir: string): string[] {
    return fs
        .readdirSync(dbDir)
        .filter((n) => n.startsWith('.csb-db-probe-') || n.startsWith('csb-db-probe-'))
        .sort();
}

interface Hung {
    copyDir: string;
    kill: () => Promise<void>;
}

/** Start a hang-mode child; resolves once it printed PROBE_COPIED (the copy exists, no cleanup ran). */
async function startHung(db: string, tmp: string, label: string): Promise<Hung> {
    const runId = newCaseId('db-025', label);
    const child = spawnRailedChildAsync(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, 'hang', db, tmp], {
        ledgerRunId: runId,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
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
    onTestFailed(() => console.error(`[AUD-DB-025 ${label}] ${out().slice(-4000)}`));
    const deadline = REAL_DATE_NOW() + CHILD_TIMEOUT_MS;
    while (lineAfter(stdout, 'PROBE_COPIED') === undefined) {
        if (!running) throw new Error(`hang child ${label} ended before PROBE_COPIED:\n${out()}`);
        if (REAL_DATE_NOW() > deadline) throw new Error(`hang child ${label} printed no PROBE_COPIED within ${CHILD_TIMEOUT_MS} ms:\n${out()}`);
        await realSleep(20);
    }
    return { copyDir: lineAfter(stdout, 'PROBE_COPIED') as string, kill };
}

describe('AUD-DB-025: the startup database probe leaves a copy of the database in the OS temp folder', () => {
    it(
        'probe-copy-in-os-temp: after return, after throw, and after a force-kill during the probe followed by a restart, the OS temp folder holds no probe file',
        { timeout: 120_000 },
        async (ctx) => {
            const good = walDb('good');
            const tmpReturn = tempDir('csb-db025-tmp-return-');
            const returned = runChild(['return', good.db, tmpReturn], 'return');
            const afterReturn = entries(tmpReturn);

            const corrupt = walDb('corrupt', true);
            const tmpThrow = tempDir('csb-db025-tmp-throw-');
            const threw = runChild(['throw', corrupt.db, tmpThrow], 'throw');
            const afterThrow = entries(tmpThrow);

            const tmpHang = tempDir('csb-db025-tmp-hang-');
            const hung = await startHung(good.db, tmpHang, 'hang');
            await hung.kill();
            const restart = runChild(['return', good.db, tmpHang], 'restart');
            const afterKillAndRestart = entries(tmpHang);

            // The path check: each probe ran (a good probe read user_version 7, the corrupt one threw
            // after its copy, the hung one had copied the database when it was killed).
            expect(lineAfter(returned.stdout, 'PROBE_OK')).toBe('7');
            expect(lineAfter(threw.stdout, 'PROBE_THREW')).toBeDefined();
            expect(lineAfter(restart.stdout, 'PROBE_OK')).toBe('7');
            expect(hung.copyDir).toBeTruthy();
            onTestFailed(() =>
                console.error(
                    `[AUD-DB-025] left: return ${JSON.stringify(afterReturn)} throw ${JSON.stringify(afterThrow)} kill+restart ${JSON.stringify(afterKillAndRestart)}`,
                ),
            );
            // closes-finding: AUD-DB-025
            fixedBug(ctx, 'AUD-DB-025', {
                claim: 'probe-copy-in-os-temp',
                correct: { afterReturn: 0, afterThrow: 0, afterKillAndRestart: 0 },
                actual: {
                    afterReturn: afterReturn.filter((e) => !e.includes('/')).length,
                    afterThrow: afterThrow.filter((e) => !e.includes('/')).length,
                    afterKillAndRestart: afterKillAndRestart.filter((e) => !e.includes('/')).length,
                },
            });
            // Nothing is left beside either database either: the good probe and the throwing one
            // removed their folders, and the restart's sweep removed the killed probe's.
            expect(probeFolders(good.dir)).toEqual([]);
            expect(probeFolders(corrupt.dir)).toEqual([]);
        },
    );

    it(
        'probe-copy-beside-database: while the probe holds its copy, the copy is beside the database, not in the OS temp folder',
        { timeout: 120_000 },
        async (ctx) => {
            const good = walDb('beside');
            const tmp = tempDir('csb-db025-tmp-beside-');
            const hung = await startHung(good.db, tmp, 'hang-beside');
            const copyInOsTemp = entries(tmp).length > 0;
            const copyBesideDatabase = probeFolders(good.dir).length > 0;
            onTestFailed(() =>
                console.error(
                    `[AUD-DB-025] copy folder ${hung.copyDir}; OS temp ${JSON.stringify(entries(tmp))}; beside ${JSON.stringify(probeFolders(good.dir))}`,
                ),
            );
            // closes-finding: AUD-DB-025
            fixedBug(ctx, 'AUD-DB-025', {
                claim: 'probe-copy-beside-database',
                correct: { copyInOsTemp: false, copyBesideDatabase: true },
                actual: { copyInOsTemp, copyBesideDatabase },
            });
            // The copy the child reported is that folder, named for its owner's pid.
            expect(path.dirname(hung.copyDir)).toBe(good.dir);
            expect(path.basename(hung.copyDir)).toMatch(/^\.csb-db-probe-\d+-/);
            await hung.kill();
        },
    );

    it(
        'restart-sweeps-leftover-probe: after a force-kill during the probe, the next start removes the leftover and the OS temp folder holds nothing',
        { timeout: 120_000 },
        async (ctx) => {
            const good = walDb('sweep');
            const tmp = tempDir('csb-db025-tmp-sweep-');
            const hung = await startHung(good.db, tmp, 'hang-sweep');
            await hung.kill();
            const leftBehind = [...entries(tmp), ...probeFolders(good.dir)];
            const restart = runChild(['return', good.db, tmp], 'restart-sweep');
            // The path check: the kill left the copy behind somewhere, and the restart probed.
            expect(leftBehind.length, 'the killed probe left its copy').toBeGreaterThan(0);
            expect(lineAfter(restart.stdout, 'PROBE_OK')).toBe('7');
            // closes-finding: AUD-DB-025
            fixedBug(ctx, 'AUD-DB-025', {
                claim: 'restart-sweeps-leftover-probe',
                correct: { probeFilesInOsTemp: 0, probeFoldersBesideDatabase: 0 },
                actual: { probeFilesInOsTemp: entries(tmp).filter((e) => !e.includes('/')).length, probeFoldersBesideDatabase: probeFolders(good.dir).length },
            });
        },
    );

    it("a live probe survives another process's sweep, and is removed once its owner is gone (review L153@0b6e6a0)", { timeout: 120_000 }, async () => {
        const good = walDb('live');
        const tmp = tempDir('csb-db025-tmp-live-');
        const first = await startHung(good.db, tmp, 'hang-live');
        const held = path.basename(first.copyDir);
        expect(probeFolders(good.dir)).toEqual([held]);
        // A second process probes the same database folder while the first still holds its copy.
        const second = runChild(['return', good.db, tmp], 'probe-while-live');
        expect(lineAfter(second.stdout, 'PROBE_OK')).toBe('7');
        expect(probeFolders(good.dir), "the first process's active probe folder survives the second's sweep").toEqual([held]);
        expect(fs.existsSync(path.join(first.copyDir, 'probe.db')), 'and its copy is intact').toBe(true);
        // Once its owner is gone, the next probe removes it.
        await first.kill();
        const third = runChild(['return', good.db, tmp], 'probe-after-owner-gone');
        expect(lineAfter(third.stdout, 'PROBE_OK')).toBe('7');
        expect(probeFolders(good.dir)).toEqual([]);
        expect(entries(tmp)).toEqual([]);
    });
});
