// scripts/check-knownbug-flips.ts
//
// Phase 24 / Plan 24-02 Task 5 — the AC-06 flip gate (24-SPEC R1 ordering edge; 24-FIX-PROTOCOL.md
// section 3 step 6). After every fix commit the whole realpath project runs, and any known bug that
// now reads "looks fixed" must belong to a finding the HEAD commit names in a `Fixes: <ID>` trailer
// line. An unnamed flip means the commit also fixed (or broke the pin of) another finding.
//
// A flip is a failed test whose failure message carries a fix signal for a cited finding ID:
//   - the knownBug fix signal  "<ID> now behaves correctly: remove this marker (it looks fixed)"
//     (test/realpath/harness/knownBug.ts), and
//   - a "looks fixed" pin naming an ID: "<ID> looks fixed ..." (the pins outside the triage folder:
//     test/realpath/ordering/boot.test.ts for AUD-EXIT-019 and AUD-BUY-038,
//     test/realpath/scenarios/otherRoutes.test.ts and test/realpath/harness.test.ts for AUD-BUY-016,
//     test/realpath/scenarios/riskAndFees.test.ts for AUD-TX-030 and the out-of-scope AUD-BUY-037),
// with the ID matched by the strict cited-ID regex of scripts/check-commit-taxonomy.ts (imported,
// never re-declared). Every other failed test, or a file that failed to load, is a plain failure;
// so is a report Vitest marks failed (success false, or a failed suite) that no failed test or file
// accounts for, and in --head mode a non-zero exit status of the wrapped run that Vitest's
// unhandled-errors banner names, or that no failed test or file accounts for (24-REVIEW.md WR-54).
//
// Modes:
//   --head [--since <sha>]
//       Runs the realpath project once, wrapped by the prod-untouched rails:
//         scripts/verify-prod-untouched.ts --require-ledger --expect-projects realpath --
//           node node_modules/vitest/vitest.mjs run --project realpath --reporter=json --reporter=dot --outputFile=<temp>
//       (spawned with process.execPath, no shell; the wrapper proves data/ untouched and the rails
//       ledger clean), then judges the report against the HEAD commit's Fixes: trailers.
//   --report <vitest json> [--since <sha>]
//       Judges an existing report instead of running the suite.
//   --since <sha> (with --head or --report; D-61, 24-FIX-PROTOCOL.md section 3 step 6: the flip
//       gate runs once per task, after the task's last fix commit, with --since <task base sha>)
//       The named set becomes the union of the Fixes: trailer IDs (the same strict fixesOf parsing)
//       of every non-merge commit in <sha>..HEAD, instead of the HEAD commit's alone. <sha> must be
//       a commit that is an ancestor of HEAD (or HEAD itself, an empty range that names nothing),
//       else a usage error (exit 2), checked before any suite run. It prints one extra line
//       "FIXES SINCE <sha> (<n> non-merge commits in <short>..HEAD): <ids>" before the verdict.
//       Without --since the behavior and output are exactly the HEAD-only rule.
//   --self-test
//       Runs the classification on fixture reports in a temp folder: a named flip passes; an
//       unnamed flip fails; a plain failure fails; an empty report fails; an unnamed flip of an
//       out-of-scope pin (AUD-BUY-037) fails; a report Vitest marks failed with no failed test fails
//       while a named flip in such a report passes; the exit-status rule (WR-54). Then, on a
//       throwaway git repository under the OS temp folder: the --since union over several bodies (merge bodies, prose and commits before
//       <sha> excluded); --report without --since keeps the HEAD-only rule; --report with --since
//       passes a flip an earlier commit of the range names; a --since that is not an ancestor of
//       HEAD, or names no commit, exits 2 before any run. One PASS/FAIL line per case.
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   N26=/c/Users/jackc/AppData/Local/nvm/v$(cat .nvmrc)
//   PATH="$N26:$PATH" node scripts/check-knownbug-flips.ts --head
//   PATH="$N26:$PATH" node scripts/check-knownbug-flips.ts --head --since <task base sha>
//   PATH="$N26:$PATH" node scripts/check-knownbug-flips.ts --report <file> [--since <sha>]
//   PATH="$N26:$PATH" node scripts/check-knownbug-flips.ts --self-test
//
// Output: one line per unnamed flip ("UNNAMED FLIP <ID> in <file> > <test>") and per plain failure
// ("FAILED <file> > <test>: <first message line>"), then "FLIPS OK named=<ids> flipped=<ids>" or
// "FLIPS FAIL ...".
//
// Exit codes:
//   0  no unnamed flip and no plain failure (FLIPS OK)
//   1  an unnamed flip, a plain failure (including the WR-54 report and exit-status failures), a
//      report with zero realpath tests, or a wrapper verdict that is not clean (data/ touched,
//      ledger gate failed)
//   2  usage error, wrong Node, unreadable report, a --since that is not an ancestor of HEAD, or a
//      git failure
//
// It never reads .env and never opens data/ (the wrapper only hashes it as raw bytes).

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { randomBytes } from 'crypto';
import { CITED_ID_RE } from './check-commit-taxonomy.ts';
import { must } from './lib/must.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

class UsageError extends Error {}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
/** `Fixes: <ID>` trailer lines, exactly (24-FIX-PROTOCOL.md section 2). */
const FIXES_LINE_RE = /^Fixes: (\S+)\s*$/;
/** A non-global copy of the shared strict ID regex (the shared one carries the g flag; its lastIndex is stateful). */
const ID_ONLY = new RegExp(CITED_ID_RE.source);

/** Every finding ID in `message` directly followed by a fix signal: "now behaves correctly" (knownBug) or "looks fixed" (a pin). */
export function flipIdsOf(message: string): string[] {
    const out = new Set<string>();
    const re = new RegExp(`${CITED_ID_RE.source} (?:now behaves correctly|looks fixed)`, 'g');
    for (const m of message.matchAll(re)) {
        const id = ID_ONLY.exec(m[0])?.[1];
        if (id && id.startsWith('AUD-')) out.add(id);
    }
    return [...out].sort();
}

export function fixesOf(body: string): string[] {
    return body
        .split(/\r?\n/)
        .map((l) => FIXES_LINE_RE.exec(l)?.[1])
        .filter((x): x is string => !!x && ID_ONLY.test(x) && x.startsWith('AUD-'))
        .sort();
}

export interface Classified {
    /** Number of test results under test/realpath/ in the report. */
    total: number;
    flips: { id: string; file: string; test: string }[];
    failures: { file: string; test: string; message: string }[];
}

/** A field of a parsed report value; undefined when the value is not an object (the report is untrusted JSON). */
function field(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/** A report field that is an array, else undefined. */
function arrayField(value: unknown, key: string): unknown[] | undefined {
    const v = field(value, key);
    return Array.isArray(v) ? (v as unknown[]) : undefined;
}

/** String() of a report value (an object prints its default text, as before). */
function reportText(value: unknown): string {
    return String(value);
}

/** Classifies a Vitest JSON report (`--reporter=json`): flips, plain failures and the realpath test count. */
export function classifyReport(report: unknown, repoRoot: string): Classified {
    const testResults = arrayField(report, 'testResults');
    if (testResults === undefined) throw new UsageError('the report is not a Vitest JSON report (no testResults array)');
    const rel = (abs: string) => {
        const r = path.isAbsolute(abs) ? path.relative(repoRoot, abs) : abs;
        return r.split(path.sep).join('/');
    };
    const out: Classified = { total: 0, flips: [], failures: [] };
    /** Failed assertions plus files that failed with no failed assertion, in every file of the report. */
    let failedItems = 0;
    for (const f of testResults) {
        const file = rel(reportText(field(f, 'name') ?? '(unnamed file)'));
        const inRealpath = file.startsWith('test/realpath/');
        const results = arrayField(f, 'assertionResults') ?? [];
        if (inRealpath) out.total += results.length;
        for (const a of results) {
            if (field(a, 'status') !== 'failed') continue;
            failedItems += 1;
            const title = reportText(field(a, 'fullName') ?? titleFromParts(a, file));
            const msg = (arrayField(a, 'failureMessages') ?? []).join('\n');
            const ids = flipIdsOf(msg);
            if (ids.length) for (const id of ids) out.flips.push({ id, file, test: title });
            else out.failures.push({ file, test: title, message: msg.split(/\r?\n/)[0] ?? '' });
        }
        // A file that failed to load (collection, import or setup error) has no failed assertion to carry it.
        if (field(f, 'status') === 'failed' && !results.some((a) => field(a, 'status') === 'failed')) {
            failedItems += 1;
            out.failures.push({
                file,
                test: '(file)',
                message: must(reportText(field(f, 'message') ?? 'the file failed').split(/\r?\n/)[0], 'the first line of the file message'),
            });
        }
    }
    // WR-54: Vitest's own verdict on the report. A run it marks failed (success false, or a failed
    // suite) that no failed assertion or failed file above accounts for is a plain failure, never
    // FLIPS OK. A report whose failures are all accounted for (a named flip makes success false too)
    // is judged by those failures alone.
    const failedSuites = Number(field(report, 'numFailedTestSuites') ?? 0);
    if ((field(report, 'success') === false || failedSuites > 0) && failedItems === 0)
        out.failures.push({
            file: '(report)',
            test: '(summary)',
            message: `Vitest marks the run failed (success: ${reportText(field(report, 'success'))}, numFailedTestSuites: ${reportText(field(report, 'numFailedTestSuites'))}) but no failed test or file in the report accounts for it`,
        });
    return out;
}

/** A failed test's title from its ancestor titles and title, when the report gives no fullName. */
function titleFromParts(a: unknown, file: string): string {
    const ancestors = field(a, 'ancestorTitles') ?? [];
    if (!Array.isArray(ancestors)) throw new UsageError(`a test in ${file} has ancestorTitles that is not an array`);
    return [...(ancestors as unknown[]), field(a, 'title')].join(' ');
}

/** The verdict lines and exit code for a classification against the HEAD commit's Fixes: trailers. */
export function judgeFlips(c: Classified, named: string[]): { code: number; lines: string[] } {
    const lines: string[] = [];
    const nameSet = new Set(named);
    const unnamed = c.flips.filter((f) => !nameSet.has(f.id));
    for (const f of unnamed) lines.push(`UNNAMED FLIP ${f.id} in ${f.file} > ${f.test}`);
    for (const f of c.failures) lines.push(`FAILED ${f.file} > ${f.test}: ${f.message}`);
    const flipped = [...new Set(c.flips.map((f) => f.id))].sort();
    const summary = `named=${named.join(',')} flipped=${flipped.join(',')}`;
    if (c.total === 0) {
        lines.push(`FLIPS FAIL the report holds zero realpath tests (${summary})`);
        return { code: 1, lines };
    }
    if (unnamed.length || c.failures.length) {
        lines.push(`FLIPS FAIL unnamed=${unnamed.length} failed=${c.failures.length} ${summary}`);
        return { code: 1, lines };
    }
    lines.push(`FLIPS OK ${summary}`);
    return { code: 0, lines };
}

/** The HEAD commit message, read with the GIT_*-free environment (a caller's GIT_DIR must never redirect it; IN-55). */
function headBody(repoRoot: string): string {
    const r = gitRun(repoRoot, ['log', '-1', '--format=%B', 'HEAD']);
    if (r.status !== 0) throw new UsageError(`git log -1 failed (exit ${r.status}): ${r.stderr}`);
    return r.stdout;
}

/** The caller's environment without GIT_* variables (a hook's GIT_DIR must never redirect the HEAD or --since reads). */
function gitEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_OPTIONAL_LOCKS = '0';
    return env;
}

function gitRun(repoRoot: string, args: string[]): { status: number; stdout: string; stderr: string } {
    const r = cp.spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true, env: gitEnv(), maxBuffer: 256 * 1024 * 1024 });
    if (r.error) throw new UsageError(`git ${String(args[0])} could not run: ${r.error.message}`);
    return { status: r.status ?? -1, stdout: mayBeMissing(r.stdout) ?? '', stderr: (mayBeMissing(r.stderr) ?? '').trim() };
}

/** The full SHA of the --since commit; a usage error unless it is a commit that is an ancestor of HEAD (or HEAD). */
export function resolveSince(repoRoot: string, arg: string): string {
    const v = gitRun(repoRoot, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${arg}^{commit}`]);
    const full = v.stdout.trim();
    if (v.status !== 0 || !/^[0-9a-f]{40}$/.test(full)) throw new UsageError(`--since ${JSON.stringify(arg)} names no commit`);
    const anc = gitRun(repoRoot, ['merge-base', '--is-ancestor', full, 'HEAD']);
    if (anc.status === 1) throw new UsageError(`--since ${JSON.stringify(arg)} (${full}) is not an ancestor of HEAD`);
    if (anc.status !== 0) throw new UsageError(`git merge-base --is-ancestor failed (exit ${anc.status}): ${anc.stderr}`);
    return full;
}

/** The union of the Fixes: trailer IDs over several commit bodies (the same strict fixesOf), sorted. */
export function namedSince(bodies: string[]): string[] {
    return [...new Set(bodies.flatMap((b) => fixesOf(b)))].sort();
}

/** The --since named set: the union over every non-merge commit of <since>..HEAD (since: a resolved full SHA). */
export function fixesSince(repoRoot: string, since: string): { named: string[]; commits: number } {
    const list = gitRun(repoRoot, ['rev-list', '--no-merges', `${since}..HEAD`]);
    if (list.status !== 0) throw new UsageError(`git rev-list ${since.slice(0, 7)}..HEAD failed (exit ${list.status}): ${list.stderr}`);
    const shas = list.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    const bodies = shas.map((sha) => {
        const b = gitRun(repoRoot, ['log', '-1', '--format=%B', sha]);
        if (b.status !== 0) throw new UsageError(`git log -1 ${sha.slice(0, 7)} failed (exit ${b.status}): ${b.stderr}`);
        return b.stdout;
    });
    return { named: namedSince(bodies), commits: shas.length };
}

function readReport(file: string): unknown {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        throw new UsageError(`cannot read the report ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
}

/** Vitest's banner when a run caught unhandled errors (printed by its base reporters, here `dot`). */
const UNHANDLED_RE = /Vitest caught \d+ unhandled errors? during the test run/;

/**
 * WR-54: the wrapped run's exit status against the classified report (head mode). The wrapper
 * passes Vitest's exit status through, and Vitest exits 1 on unhandled errors, a teardown or a
 * globalSetup failure even when every assertion passed. A failed test (a named flip too) also
 * exits 1, so a non-zero status is a plain failure when Vitest printed its unhandled-errors
 * banner, when the run did not exit normally, or when no failed test or file in the report
 * accounts for it. Returns the failure message, or null when the status is accounted for.
 */
export function runExitFailure(status: number | null, output: string, c: Classified): string | null {
    if (status === 0) return null;
    if (status === null) return 'the wrapped realpath run did not exit normally (killed or timed out)';
    const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
    const banner = UNHANDLED_RE.exec(plain);
    if (banner) return `the wrapped realpath run exited ${status} and ${banner[0]}`;
    if (c.flips.length === 0 && c.failures.length === 0)
        return `the wrapped realpath run exited ${status} but no failed test or file in the report accounts for it (an unhandled error, a teardown or a globalSetup failure)`;
    return null;
}

/** Runs the realpath project once under the rails wrapper; returns the report path, the exit status, the output and whether the wrapper verdict was clean. */
function runRealpath(repoRoot: string): { report: string; status: number | null; output: string; wrapperOk: boolean; wrapperLines: string[] } {
    const report = path.join(os.tmpdir(), `csb-flips-${process.pid}-${randomBytes(6).toString('hex')}.json`);
    const args = [
        path.join(repoRoot, 'scripts', 'verify-prod-untouched.ts'),
        '--require-ledger',
        '--expect-projects',
        'realpath',
        '--',
        'node',
        'node_modules/vitest/vitest.mjs',
        'run',
        '--project',
        'realpath',
        '--reporter=json',
        // The dot reporter prints Vitest's unhandled-errors banner, which the JSON report never carries (WR-54).
        '--reporter=dot',
        `--outputFile=${report}`,
    ];
    const r = cp.spawnSync(process.execPath, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 512 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (r.error) throw new UsageError(`the wrapped realpath run could not start: ${r.error.message}`);
    const stdout = mayBeMissing(r.stdout) ?? '';
    const stderr = mayBeMissing(r.stderr) ?? '';
    if (stderr) process.stderr.write(stderr.endsWith('\n') ? stderr : `${stderr}\n`);
    const wrapperLines = stdout.split(/\r?\n/).filter((l) => l.startsWith('verify-prod-untouched:'));
    for (const l of stdout.split(/\r?\n/)) if (l.trim()) console.log(l);
    const verdict = wrapperLines.find((l) => l.includes('verdict: ')) ?? '';
    const wrapperOk = verdict.includes('verdict: untouched') && verdict.includes('ledger: ok');
    return { report, status: r.status, output: `${stdout}\n${stderr}`, wrapperOk, wrapperLines };
}

/** `repoRoot` and `log` are self-test seams (function parameters only); the CLI passes the defaults. */
function gate(
    argv: string[],
    repoRoot: string = REPO_ROOT,
    log: (line: string) => void = (l) => {
        console.log(l);
    },
): number {
    const usage = 'usage: check-knownbug-flips.ts --head [--since <sha>] | --report <vitest json> [--since <sha>] | --self-test';
    if (argv.length === 1 && argv[0] === '--self-test') return selfTest();
    let mode: 'head' | 'report' | null = null;
    let report: string | undefined;
    let since: string | null = null;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--head' && mode === null) mode = 'head';
        else if (a === '--report' && mode === null && i + 1 < argv.length) {
            mode = 'report';
            report = argv[++i];
        } else if (a === '--since' && since === null && i + 1 < argv.length && !must(argv[i + 1], `argument #${i + 1}`).startsWith('-'))
            since = must(argv[++i], `argument #${i}`);
        else throw new UsageError(`${usage} (got ${JSON.stringify(argv)})`);
    }
    if (mode === null) throw new UsageError(`${usage} (got ${JSON.stringify(argv)})`);
    // D-61: a bad --since is refused before the suite runs.
    const sinceSha = since === null ? null : resolveSince(repoRoot, since);
    let wrapperOk = true;
    let temp: string | undefined;
    let run: ReturnType<typeof runRealpath> | null = null;
    if (mode === 'head') {
        run = runRealpath(repoRoot);
        report = temp = run.report;
        wrapperOk = run.wrapperOk;
        if (!wrapperOk) log('WRAPPER NOT CLEAN: the prod-untouched verdict is not "untouched" with "ledger: ok" (see the verify-prod-untouched lines above)');
    }
    try {
        if (!report || !fs.existsSync(report)) throw new UsageError(`the report ${String(report)} was not written`);
        const c = classifyReport(readReport(report), repoRoot);
        if (run) {
            const exitProblem = runExitFailure(run.status, run.output, c);
            if (exitProblem) c.failures.push({ file: '(run)', test: '(exit status)', message: exitProblem });
        }
        let named: string[];
        if (sinceSha === null) named = fixesOf(headBody(repoRoot));
        else {
            const s = fixesSince(repoRoot, sinceSha);
            named = s.named;
            log(`FIXES SINCE ${sinceSha} (${s.commits} non-merge commits in ${sinceSha.slice(0, 7)}..HEAD): ${named.length ? named.join(',') : '(none)'}`);
        }
        const v = judgeFlips(c, named);
        for (const l of v.lines) log(l);
        return wrapperOk ? v.code : 1;
    } finally {
        if (temp) fs.rmSync(temp, { force: true });
    }
}

// ---------------------------------------------------------------------------
// Self-test: fixture reports in a temp folder (the real suite and history are never touched)
// ---------------------------------------------------------------------------

function selfTest(): number {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-flips-selftest-'));
    const results: [string, boolean, string][] = [];
    const file = (rel: string) => path.join(tmp, ...rel.split('/'));
    const t = (title: string, status: string, msg = '') => ({
        ancestorTitles: ['fixture'],
        title,
        fullName: `fixture ${title}`,
        status,
        failureMessages: msg ? [msg] : [],
    });
    const rep = (name: string, files: { rel: string; tests: ReturnType<typeof t>[]; status?: string; message?: string }[]) => {
        const p = path.join(tmp, `${name}.json`);
        fs.writeFileSync(
            p,
            JSON.stringify({
                numTotalTests: files.reduce((n, f) => n + f.tests.length, 0),
                testResults: files.map((f) => ({
                    name: file(f.rel),
                    status: f.status ?? (f.tests.some((x) => x.status === 'failed') ? 'failed' : 'passed'),
                    message: f.message ?? '',
                    assertionResults: f.tests,
                })),
            }),
        );
        return classifyReport(readReport(p), tmp);
    };
    const kbFlip = 'Error: AUD-TX-001 now behaves correctly: remove this marker (it looks fixed)';
    const pinFlip = 'AssertionError: AUD-BUY-037 looks fixed: the fail-clean line of an affordability refusal now reads {...}';
    try {
        const named = rep('named', [{ rel: 'test/realpath/triage/AUD-TX-001.test.ts', tests: [t('flips', 'failed', kbFlip), t('control', 'passed')] }]);
        const a = judgeFlips(named, ['AUD-TX-001']);
        results.push([
            'a named flip passes (FLIPS OK flipped=AUD-TX-001)',
            a.code === 0 && a.lines.some((l) => l === 'FLIPS OK named=AUD-TX-001 flipped=AUD-TX-001'),
            a.lines.join(' | '),
        ]);
        const b = judgeFlips(named, ['AUD-TX-003']);
        results.push([
            'an unnamed flip fails (UNNAMED FLIP AUD-TX-001)',
            b.code === 1 && b.lines.some((l) => l.startsWith('UNNAMED FLIP AUD-TX-001 in test/realpath/triage/AUD-TX-001.test.ts > fixture flips')),
            b.lines.join(' | '),
        ]);
        const plain = rep('plain', [
            { rel: 'test/realpath/scenarios/x.test.ts', tests: [t('breaks', 'failed', 'AssertionError: expected 1 to be 2'), t('ok', 'passed')] },
            { rel: 'test/realpath/y.test.ts', tests: [], status: 'failed', message: 'Error: Failed to load url ./missing' },
        ]);
        const c = judgeFlips(plain, ['AUD-TX-001']);
        results.push([
            'a non-flip failure (and a file that failed to load) fails',
            c.code === 1 &&
                c.lines.some((l) => l.startsWith('FAILED test/realpath/scenarios/x.test.ts > fixture breaks')) &&
                c.lines.some((l) => l.startsWith('FAILED test/realpath/y.test.ts > (file)')),
            c.lines.join(' | '),
        ]);
        const empty = rep('empty', []);
        const d = judgeFlips(empty, []);
        results.push([
            'an empty report (zero realpath tests) fails',
            d.code === 1 && d.lines.some((l) => l.includes('zero realpath tests')),
            d.lines.join(' | '),
        ]);
        const oos = rep('oos', [{ rel: 'test/realpath/scenarios/riskAndFees.test.ts', tests: [t('affordability refusal', 'failed', pinFlip)] }]);
        const e = judgeFlips(oos, ['AUD-TX-030']);
        results.push([
            'an unnamed flip of an out-of-scope pin (AUD-BUY-037) fails',
            e.code === 1 && e.lines.some((l) => l.startsWith('UNNAMED FLIP AUD-BUY-037')),
            e.lines.join(' | '),
        ]);
        // WR-54: Vitest's own verdict on the report and the wrapped run's exit status.
        const repWith = (name: string, extra: Record<string, unknown>, tests: ReturnType<typeof t>[]) => {
            const p = path.join(tmp, `${name}.json`);
            fs.writeFileSync(
                p,
                JSON.stringify({
                    ...extra,
                    testResults: [
                        {
                            name: file('test/realpath/triage/AUD-TX-001.test.ts'),
                            status: tests.some((x) => x.status === 'failed') ? 'failed' : 'passed',
                            message: '',
                            assertionResults: tests,
                        },
                    ],
                }),
            );
            return classifyReport(readReport(p), tmp);
        };
        const unaccounted = repWith('unaccounted', { success: false, numFailedTestSuites: 0 }, [t('a', 'passed'), t('b', 'passed')]);
        const g = judgeFlips(unaccounted, []);
        const failedSuite = judgeFlips(repWith('failed-suite', { success: true, numFailedTestSuites: 1 }, [t('a', 'passed')]), []);
        results.push([
            'WR-54: a report Vitest marks failed (success false, or a failed suite) with no failed test or file fails (FAILED (report))',
            g.code === 1 &&
                g.lines.some((l) => l.startsWith('FAILED (report) > (summary): Vitest marks the run failed (success: false, numFailedTestSuites: 0)')) &&
                failedSuite.code === 1 &&
                failedSuite.lines.some((l) => l.startsWith('FAILED (report) > (summary)')),
            JSON.stringify([g, failedSuite]),
        ]);
        const namedFailed = repWith('named-failed', { success: false, numFailedTestSuites: 2 }, [t('flips', 'failed', kbFlip), t('control', 'passed')]);
        const h = judgeFlips(namedFailed, ['AUD-TX-001']);
        results.push([
            'WR-54: a named flip in a report Vitest marks failed still passes (the flip accounts for success false)',
            h.code === 0 && h.lines.length === 1 && h.lines[0] === 'FLIPS OK named=AUD-TX-001 flipped=AUD-TX-001',
            h.lines.join(' | '),
        ]);
        const clean = repWith('clean', { success: true, numFailedTestSuites: 0 }, [t('a', 'passed')]);
        const banner = '\x1b[31m\x1b[1m\nVitest caught 2 unhandled errors during the test run.\x1b[22m\x1b[39m';
        const exitCases: [string, string | null, boolean][] = [
            ['exit 0', runExitFailure(0, '', clean), false],
            ['exit 1 with a named flip', runExitFailure(1, 'dots', namedFailed), false],
            ['exit 1 with no failed test', runExitFailure(1, 'dots', clean), true],
            ['exit 1 with a named flip and the unhandled-errors banner', runExitFailure(1, banner, namedFailed), true],
            ['no exit status', runExitFailure(null, '', namedFailed), true],
        ];
        results.push([
            'WR-54: a non-zero exit of the wrapped run fails unless a failed test accounts for it, and always with the unhandled-errors banner or no exit status',
            exitCases.every(([, msg, fail]) => (msg !== null) === fail) &&
                (must(exitCases[3], 'exit case #3')[1] ?? '').includes('Vitest caught 2 unhandled errors during the test run'),
            JSON.stringify(exitCases),
        ]);
        const trailers = fixesOf('behavior(24-05): x\n\nFixes AUD-TX-009 in prose\nFixes: AUD-TX-001\nFixes: AUD-TX-003\nFixes: XAUD-TX-004\n');
        results.push([
            'Fixes: trailers are read from whole lines only, with the strict ID',
            JSON.stringify(trailers) === '["AUD-TX-001","AUD-TX-003"]',
            JSON.stringify(trailers),
        ]);

        // D-61 --since: a throwaway git repository (the real history is never read here).
        const repo = path.join(tmp, 'repo');
        const hooks = path.join(tmp, 'nohooks');
        fs.mkdirSync(repo);
        fs.mkdirSync(hooks);
        const sh = (args: string[]) => {
            const r = cp.spawnSync(
                'git',
                [
                    '-C',
                    repo,
                    '-c',
                    `core.hooksPath=${hooks}`,
                    '-c',
                    'commit.gpgsign=false',
                    '-c',
                    'user.name=fixture',
                    '-c',
                    'user.email=fixture@invalid',
                    ...args,
                ],
                { encoding: 'utf8', windowsHide: true, env: gitEnv() },
            );
            if (r.status !== 0) throw new Error(`fixture git ${args.join(' ')} failed: ${r.stderr}`);
            return r.stdout.trim();
        };
        const commitFx = (name: string, msg: string) => {
            fs.writeFileSync(path.join(repo, name), `${msg}\n`);
            sh(['add', '--', name]);
            sh(['commit', '-q', '-m', msg]);
            return sh(['rev-parse', 'HEAD']);
        };
        sh(['init', '-q', '-b', 'main']);
        sh(['config', 'core.autocrlf', 'false']);
        commitFx('a.txt', 'behavior(24-05): before the task base\n\nFixes: AUD-TX-030');
        const base = commitFx('b.txt', 'docs(24-07): the task base');
        commitFx('c.txt', 'behavior(24-07): first fix\n\nFixes: AUD-TX-001');
        sh(['checkout', '-q', '-b', 'side']);
        commitFx('s.txt', 'behavior(24-07): a fix on a merged side line\n\nFixes: AUD-TX-020');
        sh(['checkout', '-q', 'main']);
        commitFx('d.txt', 'behavior(24-07): second fix\n\nFixes: AUD-TX-003\nFixes: AUD-TX-008');
        sh(['merge', '-q', '--no-ff', '-m', 'chore(24-07): merge the side line\n\nFixes: AUD-TX-029', 'side']);
        commitFx('e.txt', 'behavior(24-07): last fix\n\nFixes AUD-TX-009 in prose\nFixes: AUD-EXIT-014\nFixes: XAUD-TX-004');
        sh(['checkout', '-q', '-b', 'unmerged', base]);
        const unmerged = commitFx('u.txt', 'behavior(24-07): never merged\n\nFixes: AUD-TX-011');
        sh(['checkout', '-q', 'main']);
        const union = fixesSince(repo, resolveSince(repo, base));
        const wantUnion = '["AUD-EXIT-014","AUD-TX-001","AUD-TX-003","AUD-TX-008","AUD-TX-020"]';
        results.push([
            '--since: the named set is the union of the Fixes: trailers of every non-merge commit in <sha>..HEAD (several bodies; a merge body, prose, a non-strict ID and a commit before <sha> excluded)',
            JSON.stringify(union.named) === wantUnion &&
                union.commits === 4 &&
                JSON.stringify(namedSince(['Fixes: AUD-TX-003\n', 'x\n\nFixes: AUD-TX-001\nFixes: AUD-TX-003\n', 'no trailer\n'])) ===
                    '["AUD-TX-001","AUD-TX-003"]',
            JSON.stringify(union),
        ]);
        // A report whose one flip (AUD-TX-001) only an earlier commit of the task names.
        const reportPath = path.join(tmp, 'since-report.json');
        fs.writeFileSync(
            reportPath,
            JSON.stringify({
                testResults: [
                    {
                        name: path.join(repo, 'test', 'realpath', 'triage', 'AUD-TX-001.test.ts'),
                        status: 'failed',
                        message: '',
                        assertionResults: [t('flips', 'failed', kbFlip), t('control', 'passed')],
                    },
                ],
            }),
        );
        const runGate = (argv: string[]) => {
            const lines: string[] = [];
            try {
                return { code: gate(argv, repo, (l) => lines.push(l)), lines };
            } catch (e) {
                return { code: e instanceof UsageError ? 2 : -1, lines: [...lines, e instanceof Error ? e.message : String(e)] };
            }
        };
        const headOnly = runGate(['--report', reportPath]);
        const wantHeadOnly = [
            'UNNAMED FLIP AUD-TX-001 in test/realpath/triage/AUD-TX-001.test.ts > fixture flips',
            'FLIPS FAIL unnamed=1 failed=0 named=AUD-EXIT-014 flipped=AUD-TX-001',
        ];
        results.push([
            "--report without --since is today's HEAD-only rule: named is the HEAD commit's Fixes: trailers, a flip named only by an earlier commit fails, and no extra line is printed",
            headOnly.code === 1 &&
                JSON.stringify(headOnly.lines) === JSON.stringify(wantHeadOnly) &&
                JSON.stringify(fixesOf(sh(['log', '-1', '--format=%B', 'HEAD']))) === '["AUD-EXIT-014"]',
            JSON.stringify(headOnly),
        ]);
        const withSince = runGate(['--report', reportPath, '--since', base.slice(0, 10)]);
        results.push([
            '--report with --since <task base> passes the same flip (FIXES SINCE line, then FLIPS OK named=<union>)',
            withSince.code === 0 &&
                withSince.lines.length === 2 &&
                withSince.lines[0] ===
                    `FIXES SINCE ${base} (4 non-merge commits in ${base.slice(0, 7)}..HEAD): AUD-EXIT-014,AUD-TX-001,AUD-TX-003,AUD-TX-008,AUD-TX-020` &&
                withSince.lines[1] === 'FLIPS OK named=AUD-EXIT-014,AUD-TX-001,AUD-TX-003,AUD-TX-008,AUD-TX-020 flipped=AUD-TX-001',
            JSON.stringify(withSince),
        ]);
        const notAnc = runGate(['--report', reportPath, '--since', unmerged]);
        const notAncHead = runGate(['--head', '--since', unmerged]);
        results.push([
            '--since naming a commit that is not an ancestor of HEAD exits 2, with --report and with --head (refused before any suite run)',
            notAnc.code === 2 &&
                notAnc.lines.some((l) => l.includes('is not an ancestor of HEAD')) &&
                notAncHead.code === 2 &&
                notAncHead.lines.length === 1 &&
                must(notAncHead.lines[0], 'the --head --since refusal line').includes('is not an ancestor of HEAD'),
            JSON.stringify([notAnc, notAncHead]),
        ]);
        const noCommit = runGate(['--report', reportPath, '--since', '0'.repeat(40)]);
        const noValue = runGate(['--head', '--since']);
        results.push([
            '--since naming no commit, or with no value, exits 2',
            noCommit.code === 2 &&
                noCommit.lines.some((l) => l.includes('names no commit')) &&
                noValue.code === 2 &&
                noValue.lines.some((l) => l.startsWith('usage: ')),
            JSON.stringify([noCommit, noValue]),
        ]);
    } catch (err) {
        results.push(['self-test crashed', false, err instanceof Error ? (err.stack ?? err.message) : String(err)]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const [label, ok, detail] of results) console.log(`check-knownbug-flips self-test: ${ok ? 'PASS' : 'FAIL'} — ${label}${ok ? '' : ` (${detail})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`check-knownbug-flips self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (import.meta.main) {
    try {
        process.exitCode = gate(process.argv.slice(2));
    } catch (e) {
        console.error(
            `check-knownbug-flips: ${e instanceof UsageError ? '' : 'crash: '}${e instanceof Error ? (e instanceof UsageError ? e.message : (e.stack ?? e.message)) : String(e)}`,
        );
        process.exitCode = 2;
    }
}
