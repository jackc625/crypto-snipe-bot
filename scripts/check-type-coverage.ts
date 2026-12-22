// scripts/check-type-coverage.ts
//
// Phase 28 plan 28-44 (QUAL-06; AC-14, AC-15, AC-38): the per-folder type-coverage gate. It runs
// type-coverage in --strict mode (an `any` inside another type counts too) once per folder and judges
// each of src/, test/, scripts/ and dashboard/src/ on its own, from correctCount / totalCount, unrounded
// (the tool's own `percent` field is rounded to two places, so it is never read).
//
// How each folder is measured (cwd is the repository root):
//   src, test, scripts  the root program (-p tsconfig.json) with vitest.config.ts, .planning/** and
//                       dashboard/** always ignored, plus the other two root folders. Without the
//                       dashboard and .planning ignores, the dashboard files a test imports and the audit
//                       tools would leak into the folder measured, and "nothing measured" could never fire.
//   test (also)         the dashboard render tests that the root tsconfig.json excludes are checked by
//                       test/unit/dashboard/tsconfig.json; they are measured there, by file name (the
//                       tsconfig's include list), and added to test/'s counts.
//   dashboard/src       the dashboard program (-p dashboard/tsconfig.json, include ["src"]).
//
// What fails it:
//   - a folder below 99%, compared unrounded (exactly 99% passes; AC-14);
//   - a folder below its floor in scripts/type-coverage-floors.json (AC-15, D-18), a floors file that is
//     missing or unreadable, a floor missing for a folder, below 99, above 100 or not a tenth;
//   - a folder with nothing measured (totalCount 0; AC-14 empty edge, AC-38);
//   - type-coverage not running, ended by a signal or the time limit, writing no readable JSON, reporting
//     an error, or leaving out correctCount or totalCount.
// A floor is lowered only by an operator decision named in the commit that lowers it.
//
// Usage (Node 26 or newer by absolute path, .nvmrc):
//   node scripts/check-type-coverage.ts          (npm run check:type-coverage)
//
// Exit codes:
//   0  every folder measured and at or above 99% and its stored floor.
//   1  the measurement was sound but a folder is below 99%, below its floor, or measured nothing.
//   2  the measurement did not happen properly: the tool failed (see above) or the floors file is
//      missing or malformed.

import './lib/requireNodeFloor.ts';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const TYPE_COVERAGE = path.join(REPO_ROOT, 'node_modules', 'type-coverage', 'bin', 'type-coverage');
const FLOORS_FILE = path.join(REPO_ROOT, 'scripts', 'type-coverage-floors.json');
const DASHBOARD_TESTS_TSCONFIG = path.join('test', 'unit', 'dashboard', 'tsconfig.json');
/** The measured folders (SPEC R5, AC-14). */
export const FOLDERS = ['src', 'test', 'scripts', 'dashboard/src'] as const;
export type Folder = (typeof FOLDERS)[number];
/** The minimum for every folder, in percent (QUAL-06). */
export const MIN_PERCENT = 99;
const ROOT_FOLDERS = ['src', 'test', 'scripts'] as const;
const ALWAYS_IGNORED = ['vitest.config.ts', '.planning/**', 'dashboard/**'];
const TIMEOUT_MS = 20 * 60_000;

export interface Measure {
    correct: number;
    total: number;
}

/** A measurement that did not happen properly (exit 2). */
class ToolError extends Error {}

/** The percent, unrounded, for display only; the judging below compares in whole numbers. */
export function percentOf(m: Measure): number {
    return (m.correct / m.total) * 100;
}

/**
 * Why a folder fails (empty when it passes). Compared in whole numbers, so nothing is rounded:
 * correct / total >= 99 / 100 is correct * 100 >= 99 * total, and a floor of f tenths of a percent
 * is correct * 1000 >= f * total.
 */
export function judge(folder: string, m: Measure, floor: number | undefined): string[] {
    if (m.total === 0) return [`${folder}: nothing measured (totalCount 0)`];
    const out: string[] = [];
    const shown = `${percentOf(m).toFixed(4)}% (${String(m.correct)} / ${String(m.total)})`;
    if (m.correct * 100 < MIN_PERCENT * m.total) out.push(`${folder}: ${shown} is below ${String(MIN_PERCENT)}%`);
    if (floor !== undefined && m.correct * 1000 < Math.round(floor * 10) * m.total) {
        out.push(`${folder}: ${shown} is below its stored floor ${String(floor)}%`);
    }
    return out;
}

/** The stored floors, checked: one per folder, a tenth of a percent, from 99 to 100. */
export function readFloors(file: string): Record<Folder, number> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        throw new ToolError(`the floors file ${path.basename(file)} could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    const floors = typeof parsed === 'object' && parsed !== null && 'floors' in parsed ? parsed.floors : undefined;
    if (typeof floors !== 'object' || floors === null) throw new ToolError(`${path.basename(file)} has no "floors" object`);
    const got = new Map<string, unknown>(Object.entries(floors));
    const out: Partial<Record<Folder, number>> = {};
    for (const f of FOLDERS) {
        const v = got.get(f);
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`${path.basename(file)}: no numeric floor for ${f}`);
        if (v < MIN_PERCENT || v > 100) throw new ToolError(`${path.basename(file)}: the floor for ${f} (${String(v)}) is outside 99..100`);
        if (Math.abs(v * 10 - Math.round(v * 10)) > 1e-9) throw new ToolError(`${path.basename(file)}: the floor for ${f} (${String(v)}) is not a tenth`);
        out[f] = v;
        got.delete(f);
    }
    if (got.size > 0) throw new ToolError(`${path.basename(file)}: unknown folders ${[...got.keys()].join(', ')}`);
    return out as Record<Folder, number>;
}

/** One type-coverage run, parsed. A run with nothing measured returns total 0, for judge() to fail. */
function measure(label: string, args: string[]): Measure {
    const r = cp.spawnSync(process.execPath, [TYPE_COVERAGE, '--strict', '--json-output', ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
    });
    const said = `${r.stdout}\n${r.stderr}`.trim();
    if (r.error) throw new ToolError(`${label}: type-coverage did not run: ${r.error.message}\n${said}`);
    if (r.status === null) throw new ToolError(`${label}: type-coverage was ended by ${r.signal ?? 'a signal'} (limit ${String(TIMEOUT_MS / 60_000)} min)`);
    let parsed: unknown;
    try {
        parsed = JSON.parse(r.stdout);
    } catch {
        throw new ToolError(`${label}: type-coverage exited ${String(r.status)} with no readable JSON:\n${said}`);
    }
    if (typeof parsed !== 'object' || parsed === null) throw new ToolError(`${label}: type-coverage JSON is not an object`);
    const fields = new Map<string, unknown>(Object.entries(parsed));
    const correct = fields.get('correctCount');
    const total = fields.get('totalCount');
    const error = fields.get('error');
    if (!Number.isSafeInteger(correct) || !Number.isSafeInteger(total)) {
        throw new ToolError(`${label}: type-coverage JSON lacks a whole correctCount or totalCount:\n${said}`);
    }
    const m = { correct: correct as number, total: total as number };
    if (m.correct < 0 || m.correct > m.total) throw new ToolError(`${label}: correctCount ${String(m.correct)} is outside 0..${String(m.total)}`);
    // type-coverage reports "No files were measured" as an error with totalCount 0; any other error fails the run.
    if (error !== undefined && m.total !== 0) throw new ToolError(`${label}: type-coverage reported an error: ${JSON.stringify(error)}`);
    if (error === undefined && r.status !== 0) throw new ToolError(`${label}: type-coverage exited ${String(r.status)}:\n${said}`);
    return m;
}

/** The files test/unit/dashboard/tsconfig.json includes, as type-coverage names them (relative, native separators). */
function dashboardTestFiles(): string[] {
    const abs = path.join(REPO_ROOT, DASHBOARD_TESTS_TSCONFIG);
    const read = ts.readConfigFile(abs, (p) => ts.sys.readFile(p));
    if (read.error) throw new ToolError(`${DASHBOARD_TESTS_TSCONFIG} could not be read: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`);
    const config: unknown = read.config;
    const include = typeof config === 'object' && config !== null && 'include' in config ? config.include : undefined;
    if (!Array.isArray(include) || include.length === 0) throw new ToolError(`${DASHBOARD_TESTS_TSCONFIG} has no include list`);
    return include.map((entry: unknown) => {
        // A glob here would be passed through as a name and match nothing; refuse it so test/ is never short.
        if (typeof entry !== 'string' || !fs.existsSync(path.join(path.dirname(abs), entry))) {
            throw new ToolError(`${DASHBOARD_TESTS_TSCONFIG}: include entry ${String(entry)} is not an existing file`);
        }
        return path.join(path.dirname(DASHBOARD_TESTS_TSCONFIG), entry);
    });
}

function measureFolder(folder: Folder): Measure {
    if (folder === 'dashboard/src') return measure(folder, ['-p', 'dashboard/tsconfig.json']);
    const ignores = [...ALWAYS_IGNORED, ...ROOT_FOLDERS.filter((f) => f !== folder).map((f) => `${f}/**`)];
    const root = measure(folder, ['-p', 'tsconfig.json', ...ignores.flatMap((g) => ['--ignore-files', g])]);
    if (folder !== 'test') return root;
    const files = dashboardTestFiles();
    const extra = measure(`${folder} (dashboard render tests)`, ['-p', DASHBOARD_TESTS_TSCONFIG, '--', ...files]);
    // Every listed file must be measured; nothing measured here would leave them out of test/ unseen.
    if (extra.total === 0) throw new ToolError(`${folder}: the dashboard render tests (${files.join(', ')}) measured nothing`);
    return { correct: root.correct + extra.correct, total: root.total + extra.total };
}

function main(): number {
    const say = (line: string): void => void process.stdout.write(`check-type-coverage: ${line}\n`);
    const failures: string[] = [];
    try {
        const floors = fs.existsSync(FLOORS_FILE) ? readFloors(FLOORS_FILE) : undefined;
        if (floors === undefined) say('no stored floors yet (scripts/type-coverage-floors.json is absent)');
        for (const folder of FOLDERS) {
            const m = measureFolder(folder);
            const floor = floors?.[folder];
            const pct = m.total === 0 ? 'n/a' : `${percentOf(m).toFixed(4)}%`;
            say(
                `${folder.padEnd(14)} ${String(m.correct).padStart(7)} / ${String(m.total).padEnd(7)} ${pct}  floor ${floor === undefined ? 'none' : `${String(floor)}%`}`,
            );
            failures.push(...judge(folder, m, floor));
        }
    } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        process.stderr.write(`check-type-coverage: FAIL ${e.message}\n`);
        return 2;
    }
    if (failures.length > 0) {
        for (const f of failures) process.stderr.write(`check-type-coverage: FAIL ${f}\n`);
        return 1;
    }
    say(`PASS every folder at or above ${String(MIN_PERCENT)}% and its floor (--strict, unrounded)`);
    return 0;
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    process.exitCode = main();
}

if (import.meta.main) runCli();
