// scripts/import-smoke.ts
//
// Phase 26 plan 26-11 (R6; AC-31 to AC-34): the real-Node import smoke. It imports every entry point
// under plain Node, each in its own railed child process, and checks that the import does nothing:
// no listening server, no outgoing connection, no database outside the child's temp folder, no
// process lock, and the process ends by itself.
//
// Usage (Node 26 or newer by absolute path, .nvmrc):
//   node scripts/import-smoke.ts        (npm run check:smoke)
// Exit 0 when every entry passes, 1 otherwise. Output: one line per entry, then a summary line.
//
// The entries (computeSmokeEntries in test/rails/probes/importProbe.ts): src/main.ts, src/bot.ts,
// every `node <file>.ts` target of a package.json script and every top-level scripts/*.ts, this file
// included. The smoke fails when that list is empty, or when the entries it ran differ from it.
//
// For each entry it starts test/rails/probes/importProbe.ts <entry> through spawnRailedChild with:
//   - the inert test env (test/.env.test, VITEST=true) and the SAFE-02 rails preloaded, so the child
//     cannot read the real .env or data/ and cannot reach a non-loopback host or Telegram;
//   - its own temp folder as the working folder, and DB_PATH set to a copy of one seed database that
//     scripts/db-init.ts creates in a temp folder at the start (importing src/bot.ts opens the
//     database and refuses a missing one);
//   - a 30 s limit. The probe never calls process.exit, so an entry that leaves a handle open runs
//     into the limit.
// An entry fails on: no exit within the limit, a non-zero exit, not exactly one result line (a child
// that exits 0 and prints nothing fails), an import error, rails missing in the child, any listen or
// connect call, a database opened outside its temp folder, or a change in the machine-wide process
// lock folder (src/utils/processLock.ts defaultLockDir) across the child's run.
//
// All children share one rail ledger run (case-import-smoke-*). After the last child the smoke reads
// that ledger: any entry other than a child start or the DB_PATH override (a blocked .env or data/
// read, a blocked database open, any network attempt, allowed or denied) fails the smoke.
//
// The smoke never boots the bot: importing src/main.ts and src/bot.ts runs their module scope only,
// and each refuses to start unless it is the program Node started. Every script's command runs only
// under `if (import.meta.main)`, which is true only for the probe. scripts/recover-sell-ladys.ts,
// which signs a real mainnet sell when run, is imported here and nowhere else in the test tooling.

import './lib/requireNodeFloor.ts';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { must } from './lib/must.ts';
import { defaultLockDir } from '../src/infra/processLock.ts';
import { computeSmokeEntries, RESULT_PREFIX, type ProbeResult } from '../test/rails/probes/importProbe.ts';
import { REPO_ROOT, spawnRailedChild } from '../test/rails/spawnRailedChild.ts';

const LIMIT_MS = 30_000;
const SEED_LIMIT_MS = 60_000;
const PROBE = path.join(REPO_ROOT, 'test', 'rails', 'probes', 'importProbe.ts');
const LEDGER_KINDS_ALLOWED = new Set(['worker-start', 'env-override']);
const SQLITE_SIDE_FILES = ['', '-wal', '-shm'];

function say(line: string): void {
    process.stdout.write(`import-smoke: ${line}\n`);
}

/** Names, sizes and modification times in the lock folder; 'absent' when it does not exist. */
function lockSnapshot(dir: string): string {
    if (!fs.existsSync(dir)) return 'absent';
    return JSON.stringify(
        fs
            .readdirSync(dir)
            .sort()
            .map((name) => {
                const st = fs.statSync(path.join(dir, name));
                return [name, st.size, st.mtimeMs];
            }),
    );
}

function canon(p: string): string {
    const real = fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p);
    return process.platform === 'win32' ? real.toLowerCase() : real;
}

function insideDir(file: string, dir: string): boolean {
    const rel = path.relative(canon(dir), canon(file));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function lastLines(text: string, n: number): string {
    return text.trim().split(/\r?\n/).slice(-n).join(' | ');
}

/** The problems with one child's run; empty when the entry passed. */
function judge(
    entry: string,
    dir: string,
    status: number | null,
    stdout: string,
    stderr: string,
    lockChanged: boolean,
): { problems: string[]; result: ProbeResult | null } {
    const problems: string[] = [];
    if (status === null) problems.push(`no exit within ${LIMIT_MS / 1000} s (an open handle, or a hang)`);
    else if (status !== 0) problems.push(`exit ${status}`);
    const lines = stdout.split(/\r?\n/).filter((l) => l.startsWith(RESULT_PREFIX));
    let result: ProbeResult | null = null;
    if (lines.length !== 1) {
        problems.push(`${lines.length} result lines, expected 1`);
    } else {
        try {
            result = JSON.parse(must(lines[0], 'the one result line').slice(RESULT_PREFIX.length)) as ProbeResult;
        } catch (e) {
            problems.push(`unreadable result line: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    if (result) {
        if (result.entry !== entry) problems.push(`the probe reported entry ${JSON.stringify(result.entry)}`);
        if (result.rails !== 'full') problems.push(`rails ${JSON.stringify(result.rails)}, expected "full"`);
        if (result.error !== null) problems.push(`import error: ${result.error}`);
        if (!result.imported) problems.push('the import did not complete');
        if (result.listen !== 0) problems.push(`${result.listen} listen call(s)`);
        if (result.connect !== 0) problems.push(`${result.connect} connect call(s)`);
        for (const db of result.databases) {
            if (db === ':memory:' || db === '' || db === '<anonymous>') continue;
            if (!insideDir(path.resolve(dir, db), dir)) problems.push(`a database opened outside the temp folder: ${db}`);
        }
    }
    if (lockChanged) problems.push('the process lock folder changed');
    if (problems.length > 0 && stderr.trim()) problems.push(`stderr: ${lastLines(stderr, 4)}`);
    return { problems, result };
}

/** Every ledger entry of the run, by kind; the entries of a kind the smoke does not allow, as text. */
function readLedger(runId: string): { byKind: Map<string, number>; bad: string[]; files: number } {
    const dir = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger', runId);
    const byKind = new Map<string, number>();
    const bad: string[] = [];
    if (!fs.existsSync(dir)) return { byKind, bad: [`no ledger folder at ${dir}`], files: 0 };
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
    for (const f of files) {
        for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
            if (!line.trim()) continue;
            let kind = 'unparseable-line';
            let target: unknown = line;
            try {
                const rec = JSON.parse(line) as { kind?: unknown; target?: unknown };
                kind = typeof rec.kind === 'string' ? rec.kind : 'no-kind';
                target = rec.target;
            } catch {
                /* counted as unparseable-line */
            }
            byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
            if (!LEDGER_KINDS_ALLOWED.has(kind)) bad.push(`${kind} ${JSON.stringify(target)} (${f})`);
        }
    }
    return { byKind, bad, files: files.length };
}

function runSmoke(): number {
    const entries = computeSmokeEntries(REPO_ROOT);
    if (entries.length === 0) {
        say('FAIL the entry list is empty');
        return 1;
    }
    const runId = `case-import-smoke-${process.pid}-${randomBytes(4).toString('hex')}`;
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-import-smoke-'));
    let failed = 0;
    let passed = 0;
    try {
        const seedDir = path.join(base, 'seed');
        fs.mkdirSync(seedDir);
        const seed = path.join(seedDir, 'bot.db');
        const init = spawnRailedChild(process.execPath, [path.join(REPO_ROOT, 'scripts', 'db-init.ts')], {
            cwd: seedDir,
            envOverrides: { DB_PATH: seed },
            timeoutMs: SEED_LIMIT_MS,
            ledgerRunId: runId,
        });
        if (init.status !== 0 || !fs.existsSync(seed)) {
            say(`FAIL the seed database was not created (db-init exit ${String(init.status)}): ${lastLines(`${init.stdout}\n${init.stderr}`, 6)}`);
            return 1;
        }
        say(`${entries.length} entries; seed database ${seed}; ledger run ${runId}`);

        const lockDir = defaultLockDir();
        const ran: string[] = [];
        entries.forEach((entry, i) => {
            const dir = path.join(base, `entry-${String(i).padStart(2, '0')}`);
            fs.mkdirSync(dir);
            const dbPath = path.join(dir, 'bot.db');
            for (const side of SQLITE_SIDE_FILES) if (fs.existsSync(seed + side)) fs.copyFileSync(seed + side, dbPath + side);
            const lockBefore = lockSnapshot(lockDir);
            const started = Date.now();
            const r = spawnRailedChild(process.execPath, [PROBE, entry], {
                cwd: dir,
                envOverrides: { DB_PATH: dbPath },
                timeoutMs: LIMIT_MS,
                ledgerRunId: runId,
            });
            const ms = Date.now() - started;
            const lockChanged = lockSnapshot(lockDir) !== lockBefore;
            ran.push(entry);
            const { problems, result } = judge(entry, dir, r.status, r.stdout, r.stderr, lockChanged);
            if (problems.length === 0 && result) {
                passed++;
                const dbs = result.databases.map((d) => (d === ':memory:' || d === '' ? d : path.relative(dir, path.resolve(dir, d)).replace(/\\/g, '/')));
                say(
                    `PASS ${entry} ${ms} ms listen=0 connect=0 databases=${dbs.length}${dbs.length ? ` (${dbs.join(', ')} in its temp folder)` : ''} rails=${String(result.rails)}`,
                );
            } else {
                failed++;
                say(`FAIL ${entry} ${ms} ms: ${problems.join('; ')}`);
            }
        });

        if (JSON.stringify(ran) !== JSON.stringify(entries)) {
            failed++;
            say(`FAIL the entries run (${ran.length}) differ from the computed list (${entries.length})`);
        }

        const ledger = readLedger(runId);
        const kinds = [...ledger.byKind.entries()].map(([k, n]) => `${k}=${n}`).join(' ');
        if (ledger.bad.length > 0) {
            failed++;
            say(`FAIL the rail ledger holds ${ledger.bad.length} entr${ledger.bad.length === 1 ? 'y' : 'ies'} beyond child starts and DB_PATH overrides:`);
            for (const b of ledger.bad.slice(0, 20)) say(`  ${b}`);
        }
        say(`ledger ${ledger.files} file(s): ${kinds || 'empty'}`);
        say(`${failed === 0 ? 'PASS' : 'FAIL'} ${passed} of ${entries.length} entries passed${failed === 0 ? '' : `; ${failed} failure(s)`}`);
        return failed === 0 ? 0 : 1;
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
}

if (import.meta.main) process.exitCode = runSmoke();
