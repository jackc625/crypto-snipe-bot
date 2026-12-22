// scripts/lint-report.ts
//
// Phase 26 plan 26-15 (TOOL-02, SPEC R2; AC-08, AC-09, AC-12, AC-13): the lint report. It runs ESLint
// (eslint.config.mjs: strictTypeChecked with the recorded exceptions) over the four lint folders with
// JSON output, and prints the file count per folder and the totals by rule. It never fixes anything:
// ESLint runs without --fix, and nothing here writes a source file.
// Phase 28 plan 28-43 (QUAL-01, AC-1, AC-38): lint is at zero, so the report blocks. Any error or any
// warning fails it, and CI runs it as a blocking step. It is no longer a report only.
//
// Usage (Node 26 or newer by absolute path, .nvmrc):
//   node scripts/lint-report.ts [--out <file>]          (npm run lint)
// With --out it also writes the counts by rule and by file as JSON, only when the run is sound (exit
// 0 or 1 below). The Phase 26 baseline is .planning/phases/26-toolchain-esm/26-LINT-BASELINE.json.
//
// Exit codes:
//   0  ESLint ran over every folder with no fatal message, every folder had at least one file
//      linted, and it reported no error and no warning.
//   1  The run was sound (as for 0) but ESLint reported at least one error or warning. The files
//      with problems are listed with their counts by rule.
//   2  The lint run did not happen properly: ESLint exited 2 (a crash, a config error, a missing
//      folder) or with any other status, or was ended by a signal or the time limit, or wrote no
//      readable report; any fatal message (a parse error, a file the TypeScript project service does
//      not know); a folder with zero files linted; a linted file outside the four folders.
// ESLint's own exit code alone cannot tell these apart: it exits 1 on a parse error, as on any
// violation, and 0 when no config block matches a folder's files. So the report reads the JSON.

import './lib/requireNodeFloor.ts';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ESLINT = path.join(REPO_ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js');
/** The lint scope (SPEC R2, D-04 item 1). */
export const LINT_FOLDERS = ['src', 'test', 'scripts', 'dashboard/src'] as const;
type LintFolder = (typeof LINT_FOLDERS)[number];
const TIMEOUT_MS = 20 * 60_000;

interface EslintMessage {
    ruleId: string | null;
    severity: number;
    fatal?: boolean;
    message: string;
    line?: number;
}

interface EslintResult {
    filePath: string;
    messages: EslintMessage[];
}

interface Counts {
    errors: number;
    warnings: number;
}

export interface LintReport {
    folders: Record<LintFolder, number>;
    total: Counts & { files: number; filesWithProblems: number };
    rules: Record<string, Counts>;
    files: Record<string, Counts & { rules: Record<string, number> }>;
    fatal: { file: string; line: number; message: string }[];
    outside: string[];
}

/**
 * The bucket a message is counted under: its rule, or for a message ESLint gives no rule a name
 * that says what it is (a fatal parse error, an unused disable directive, an inline comment that
 * noInlineConfig ignores).
 */
function bucket(m: EslintMessage): string {
    if (m.fatal) return '(fatal)';
    if (m.ruleId) return m.ruleId;
    if (m.message.startsWith('Unused eslint-disable directive') || m.message.startsWith('Unused eslint-enable directive')) {
        return '(unused-disable-directive)';
    }
    if (m.message.includes('noInlineConfig')) return '(inline-config-ignored)';
    return '(no-rule-id)';
}

function folderOf(rel: string): LintFolder | undefined {
    // dashboard/src is checked before src so the longer prefix wins; 'src/' cannot match 'dashboard/src/'.
    return [...LINT_FOLDERS].sort((a, b) => b.length - a.length).find((f) => rel.startsWith(`${f}/`));
}

/** Counts by folder, rule and file from ESLint's JSON results; paths repo-relative with forward slashes. */
export function summarize(results: EslintResult[], root: string): LintReport {
    const report: LintReport = {
        // One zero per LINT_FOLDERS entry; the Record<LintFolder, number> type refuses a missing or extra folder.
        folders: { src: 0, test: 0, scripts: 0, 'dashboard/src': 0 },
        total: { files: 0, filesWithProblems: 0, errors: 0, warnings: 0 },
        rules: {},
        files: {},
        fatal: [],
        outside: [],
    };
    for (const r of results) {
        const rel = path.relative(root, r.filePath).split(path.sep).join('/');
        const folder = folderOf(rel);
        if (folder === undefined) report.outside.push(rel);
        else report.folders[folder] += 1;
        report.total.files += 1;
        if (r.messages.length === 0) continue;
        report.total.filesWithProblems += 1;
        const file = { errors: 0, warnings: 0, rules: {} as Record<string, number> };
        for (const m of r.messages) {
            const name = bucket(m);
            const rule = (report.rules[name] ??= { errors: 0, warnings: 0 });
            if (m.severity === 2) {
                rule.errors += 1;
                file.errors += 1;
            } else {
                rule.warnings += 1;
                file.warnings += 1;
            }
            file.rules[name] = (file.rules[name] ?? 0) + 1;
            if (m.fatal) report.fatal.push({ file: rel, line: m.line ?? 0, message: m.message });
        }
        report.files[rel] = file;
        report.total.errors += file.errors;
        report.total.warnings += file.warnings;
    }
    return report;
}

/** Why the lint run is unsound, exit 2 (empty when it is sound; violations are judged after, exit 1). */
export function reportFailures(report: LintReport): string[] {
    const out: string[] = [];
    for (const f of LINT_FOLDERS) if (report.folders[f] === 0) out.push(`no file linted in ${f}/`);
    for (const x of report.fatal) out.push(`fatal: ${x.file}:${x.line}: ${x.message}`);
    for (const x of report.outside) out.push(`linted file outside the four folders: ${x}`);
    return out;
}

const byTotalThenName = (a: [string, Counts], b: [string, Counts]): number =>
    b[1].errors + b[1].warnings - (a[1].errors + a[1].warnings) || a[0].localeCompare(b[0]);

function print(report: LintReport): void {
    const say = (line: string): void => void process.stdout.write(`lint-report: ${line}\n`);
    say('files per folder:');
    for (const f of LINT_FOLDERS) say(`  ${f.padEnd(14)} ${report.folders[f]}`);
    say(
        `total: ${report.total.files} files, ${report.total.filesWithProblems} with problems, ` +
            `${report.total.errors} errors, ${report.total.warnings} warnings`,
    );
    say('by rule (errors / warnings):');
    for (const [rule, c] of Object.entries(report.rules).sort(byTotalThenName)) {
        say(`  ${String(c.errors).padStart(6)} / ${String(c.warnings).padEnd(5)} ${rule}`);
    }
}

/** The JSON the --out file holds: keys sorted, so two baselines diff line by line. */
function baselineJson(report: LintReport): string {
    const sortedRules = Object.fromEntries(Object.entries(report.rules).sort(([a], [b]) => a.localeCompare(b)));
    const sortedFiles = Object.fromEntries(
        Object.entries(report.files)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([f, c]) => [
                f,
                { errors: c.errors, warnings: c.warnings, rules: Object.fromEntries(Object.entries(c.rules).sort(([a], [b]) => a.localeCompare(b))) },
            ]),
    );
    const pkg = (name: string): string =>
        (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'node_modules', name, 'package.json'), 'utf8')) as { version: string }).version;
    const body = {
        what: 'ESLint counts by rule and by file over src/, test/, scripts/ and dashboard/src (scripts/lint-report.ts --out)',
        config: 'eslint.config.mjs: typescript-eslint strictTypeChecked with the OD-4 (D-09), OD-5 and D-10 exceptions',
        versions: { eslint: pkg('eslint'), 'typescript-eslint': pkg('typescript-eslint'), typescript: pkg('typescript') },
        folders: report.folders,
        total: report.total,
        rules: sortedRules,
        files: sortedFiles,
    };
    return `${JSON.stringify(body, null, 2)}\n`;
}

/** An unsound lint run (exit 2): the lint did not happen properly, whatever it found. */
function fail(why: string[]): number {
    for (const w of why) process.stderr.write(`lint-report: FAIL ${w}\n`);
    return 2;
}

/** Each file with a problem and its counts by rule, for a run that found violations. */
function printProblems(report: LintReport): void {
    for (const [file, c] of Object.entries(report.files).sort(([a], [b]) => a.localeCompare(b))) {
        const rules = Object.entries(c.rules)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([rule, n]) => `${rule} x${String(n)}`)
            .join(', ');
        process.stderr.write(`lint-report:   ${file}: ${rules}\n`);
    }
}

function main(argv: string[]): number {
    const at = argv.indexOf('--out');
    const outName = at >= 0 ? argv[at + 1] : undefined;
    if (at >= 0 && !outName) return fail(['--out needs a file name']);
    const outFile = outName === undefined ? undefined : path.resolve(outName);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-report-'));
    try {
        const json = path.join(tmp, 'eslint.json');
        const r = cp.spawnSync(process.execPath, [ESLINT, '--format', 'json', '--output-file', json, ...LINT_FOLDERS], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
            windowsHide: true,
            timeout: TIMEOUT_MS,
            maxBuffer: 64 * 1024 * 1024,
        });
        const said = `${r.stdout}\n${r.stderr}`.trim();
        if (r.error) return fail([`ESLint did not run: ${r.error.message}`, said]);
        if (r.status === null) return fail([`ESLint was ended by ${r.signal ?? 'a signal'} (limit ${TIMEOUT_MS / 60_000} min)`, said]);
        // ESLint: 0 no violations, 1 violations or a parse error, 2 a crash or a config error.
        if (r.status !== 0 && r.status !== 1) return fail([`ESLint exited ${r.status} (a crash or a config error)`, said]);
        if (said) process.stdout.write(`${said}\n`);
        let results: EslintResult[];
        try {
            results = JSON.parse(fs.readFileSync(json, 'utf8')) as EslintResult[];
        } catch (e) {
            return fail([`ESLint exited ${r.status} but its JSON report could not be read: ${e instanceof Error ? e.message : String(e)}`]);
        }
        const report = summarize(results, fs.realpathSync.native(REPO_ROOT));
        print(report);
        const failures = reportFailures(report);
        // An unsound run writes no --out file, so it can never become a baseline.
        if (failures.length > 0) return fail(failures);
        if (outFile) {
            fs.writeFileSync(outFile, baselineJson(report));
            const rel = path.relative(REPO_ROOT, outFile);
            const shown = rel.startsWith('..') || path.isAbsolute(rel) ? outFile : rel.split(path.sep).join('/');
            process.stdout.write(`lint-report: wrote ${shown}\n`);
        }
        const { errors, warnings, filesWithProblems } = report.total;
        if (errors > 0 || warnings > 0) {
            process.stderr.write(
                `lint-report: FAIL ${String(errors)} errors and ${String(warnings)} warnings in ${String(filesWithProblems)} files (QUAL-01: lint must stay at zero)\n`,
            );
            printProblems(report);
            return 1;
        }
        process.stdout.write(`lint-report: PASS 0 errors, 0 warnings over ${String(report.total.files)} files in the four folders\n`);
        return 0;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    process.exitCode = main(process.argv.slice(2));
}

if (import.meta.main) runCli();
