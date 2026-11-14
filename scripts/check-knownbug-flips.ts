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
// never re-declared). Every other failed test, or a file that failed to load, is a plain failure.
//
// Modes:
//   --head
//       Runs the realpath project once, wrapped by the prod-untouched rails:
//         scripts/verify-prod-untouched.ts --require-ledger --expect-projects realpath --
//           node node_modules/vitest/vitest.mjs run --project realpath --reporter=json --outputFile=<temp>
//       (spawned with process.execPath, no shell; the wrapper proves data/ untouched and the rails
//       ledger clean), then judges the report against the HEAD commit's Fixes: trailers.
//   --report <vitest json>
//       Judges an existing report instead of running the suite.
//   --self-test
//       Runs the classification on fixture reports in a temp folder: a named flip passes; an
//       unnamed flip fails; a plain failure fails; an empty report fails; an unnamed flip of an
//       out-of-scope pin (AUD-BUY-037) fails. One PASS/FAIL line per case.
//
// Usage (Node 22.16.0 only, D-21):
//   N22=/c/Users/jackc/AppData/Local/nvm/v22.16.0
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/check-knownbug-flips.ts --head
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/check-knownbug-flips.ts --report <file>
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/check-knownbug-flips.ts --self-test
//
// Output: one line per unnamed flip ("UNNAMED FLIP <ID> in <file> > <test>") and per plain failure
// ("FAILED <file> > <test>: <first message line>"), then "FLIPS OK named=<ids> flipped=<ids>" or
// "FLIPS FAIL ...".
//
// Exit codes:
//   0  no unnamed flip and no plain failure (FLIPS OK)
//   1  an unnamed flip, a plain failure, a report with zero realpath tests, or a wrapper verdict
//      that is not clean (data/ touched, ledger gate failed)
//   2  usage error, wrong Node, unreadable report, or a git failure
//
// It never reads .env and never opens data/ (the wrapper only hashes it as raw bytes).

if (process.versions.modules !== '127') {
    console.error(`check-knownbug-flips requires Node 22.16.0 (ABI 127); this is ${process.version} (ABI ${process.versions.modules}).`);
    process.exit(2);
}

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { randomBytes } from 'crypto';
import { CITED_ID_RE } from './check-commit-taxonomy';

class UsageError extends Error {}

const REPO_ROOT = path.resolve(__dirname, '..');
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

/** Classifies a Vitest JSON report (`--reporter=json`): flips, plain failures and the realpath test count. */
export function classifyReport(report: any, repoRoot: string): Classified {
    if (!report || typeof report !== 'object' || !Array.isArray(report.testResults)) throw new UsageError('the report is not a Vitest JSON report (no testResults array)');
    const rel = (abs: string) => {
        const r = path.isAbsolute(abs) ? path.relative(repoRoot, abs) : abs;
        return r.split(path.sep).join('/');
    };
    const out: Classified = { total: 0, flips: [], failures: [] };
    for (const f of report.testResults) {
        const file = rel(String(f?.name ?? '(unnamed file)'));
        const inRealpath = file.startsWith('test/realpath/');
        const results: any[] = Array.isArray(f?.assertionResults) ? f.assertionResults : [];
        if (inRealpath) out.total += results.length;
        for (const a of results) {
            if (a?.status !== 'failed') continue;
            const title = String(a.fullName ?? [...(a.ancestorTitles ?? []), a.title].join(' '));
            const msg = (Array.isArray(a.failureMessages) ? a.failureMessages : []).join('\n');
            const ids = flipIdsOf(msg);
            if (ids.length) for (const id of ids) out.flips.push({ id, file, test: title });
            else out.failures.push({ file, test: title, message: msg.split(/\r?\n/)[0] ?? '' });
        }
        // A file that failed to load (collection, import or setup error) has no failed assertion to carry it.
        if (f?.status === 'failed' && !results.some((a) => a?.status === 'failed'))
            out.failures.push({ file, test: '(file)', message: String(f?.message ?? 'the file failed').split(/\r?\n/)[0] });
    }
    return out;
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

function headBody(repoRoot: string): string {
    const r = cp.spawnSync('git', ['-C', repoRoot, 'log', '-1', '--format=%B', 'HEAD'], { encoding: 'utf8', windowsHide: true });
    if (r.error || r.status !== 0) throw new UsageError(`git log -1 failed: ${r.error?.message ?? r.stderr}`);
    return r.stdout;
}

function readReport(file: string): any {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        throw new UsageError(`cannot read the report ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
}

/** Runs the realpath project once under the rails wrapper; returns the report path and whether the wrapper verdict was clean. */
function runRealpath(repoRoot: string): { report: string; wrapperOk: boolean; wrapperLines: string[] } {
    const report = path.join(os.tmpdir(), `csb-flips-${process.pid}-${randomBytes(6).toString('hex')}.json`);
    const args = [
        path.join(repoRoot, 'node_modules', 'ts-node', 'dist', 'bin.js'),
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
        `--outputFile=${report}`,
    ];
    const r = cp.spawnSync(process.execPath, args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true, maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
    if (r.error) throw new UsageError(`the wrapped realpath run could not start: ${r.error.message}`);
    const wrapperLines = String(r.stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith('verify-prod-untouched:'));
    for (const l of String(r.stdout ?? '').split(/\r?\n/)) if (l.trim()) console.log(l);
    const verdict = wrapperLines.find((l) => l.includes('verdict: ')) ?? '';
    const wrapperOk = verdict.includes('verdict: untouched') && verdict.includes('ledger: ok');
    return { report, wrapperOk, wrapperLines };
}

function gate(argv: string[]): number {
    const usage = 'usage: check-knownbug-flips.ts --head | --report <vitest json> | --self-test';
    if (argv.length === 1 && argv[0] === '--self-test') return selfTest();
    let report: string | undefined;
    let wrapperOk = true;
    let temp: string | undefined;
    if (argv.length === 1 && argv[0] === '--head') {
        const run = runRealpath(REPO_ROOT);
        report = temp = run.report;
        wrapperOk = run.wrapperOk;
        if (!wrapperOk) console.log('WRAPPER NOT CLEAN: the prod-untouched verdict is not "untouched" with "ledger: ok" (see the verify-prod-untouched lines above)');
    } else if (argv.length === 2 && argv[0] === '--report') report = argv[1];
    else throw new UsageError(`${usage} (got ${JSON.stringify(argv)})`);
    try {
        if (!fs.existsSync(report)) throw new UsageError(`the report ${report} was not written`);
        const c = classifyReport(readReport(report), REPO_ROOT);
        const named = fixesOf(headBody(REPO_ROOT));
        const v = judgeFlips(c, named);
        for (const l of v.lines) console.log(l);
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
    const t = (title: string, status: string, msg = '') => ({ ancestorTitles: ['fixture'], title, fullName: `fixture ${title}`, status, failureMessages: msg ? [msg] : [] });
    const rep = (name: string, files: { rel: string; tests: any[]; status?: string; message?: string }[]) => {
        const p = path.join(tmp, `${name}.json`);
        fs.writeFileSync(p, JSON.stringify({ numTotalTests: files.reduce((n, f) => n + f.tests.length, 0), testResults: files.map((f) => ({ name: file(f.rel), status: f.status ?? (f.tests.some((x) => x.status === 'failed') ? 'failed' : 'passed'), message: f.message ?? '', assertionResults: f.tests })) }));
        return classifyReport(readReport(p), tmp);
    };
    const kbFlip = 'Error: AUD-TX-001 now behaves correctly: remove this marker (it looks fixed)';
    const pinFlip = 'AssertionError: AUD-BUY-037 looks fixed: the fail-clean line of an affordability refusal now reads {...}';
    try {
        const named = rep('named', [{ rel: 'test/realpath/triage/AUD-TX-001.test.ts', tests: [t('flips', 'failed', kbFlip), t('control', 'passed')] }]);
        const a = judgeFlips(named, ['AUD-TX-001']);
        results.push(['a named flip passes (FLIPS OK flipped=AUD-TX-001)', a.code === 0 && a.lines.some((l) => l === 'FLIPS OK named=AUD-TX-001 flipped=AUD-TX-001'), a.lines.join(' | ')]);
        const b = judgeFlips(named, ['AUD-TX-003']);
        results.push(['an unnamed flip fails (UNNAMED FLIP AUD-TX-001)', b.code === 1 && b.lines.some((l) => l.startsWith('UNNAMED FLIP AUD-TX-001 in test/realpath/triage/AUD-TX-001.test.ts > fixture flips')), b.lines.join(' | ')]);
        const plain = rep('plain', [{ rel: 'test/realpath/scenarios/x.test.ts', tests: [t('breaks', 'failed', 'AssertionError: expected 1 to be 2'), t('ok', 'passed')] }, { rel: 'test/realpath/y.test.ts', tests: [], status: 'failed', message: 'Error: Failed to load url ./missing' }]);
        const c = judgeFlips(plain, ['AUD-TX-001']);
        results.push(['a non-flip failure (and a file that failed to load) fails', c.code === 1 && c.lines.some((l) => l.startsWith('FAILED test/realpath/scenarios/x.test.ts > fixture breaks')) && c.lines.some((l) => l.startsWith('FAILED test/realpath/y.test.ts > (file)')), c.lines.join(' | ')]);
        const empty = rep('empty', []);
        const d = judgeFlips(empty, []);
        results.push(['an empty report (zero realpath tests) fails', d.code === 1 && d.lines.some((l) => l.includes('zero realpath tests')), d.lines.join(' | ')]);
        const oos = rep('oos', [{ rel: 'test/realpath/scenarios/riskAndFees.test.ts', tests: [t('affordability refusal', 'failed', pinFlip)] }]);
        const e = judgeFlips(oos, ['AUD-TX-030']);
        results.push(['an unnamed flip of an out-of-scope pin (AUD-BUY-037) fails', e.code === 1 && e.lines.some((l) => l.startsWith('UNNAMED FLIP AUD-BUY-037')), e.lines.join(' | ')]);
        const trailers = fixesOf('behavior(24-05): x\n\nFixes AUD-TX-009 in prose\nFixes: AUD-TX-001\nFixes: AUD-TX-003\nFixes: XAUD-TX-004\n');
        results.push(['Fixes: trailers are read from whole lines only, with the strict ID', JSON.stringify(trailers) === '["AUD-TX-001","AUD-TX-003"]', JSON.stringify(trailers)]);
    } catch (err) {
        results.push(['self-test crashed', false, err instanceof Error ? err.stack ?? err.message : String(err)]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const [label, ok, detail] of results) console.log(`check-knownbug-flips self-test: ${ok ? 'PASS' : 'FAIL'} — ${label}${ok ? '' : ` (${detail})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`check-knownbug-flips self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (require.main === module) {
    try {
        process.exitCode = gate(process.argv.slice(2));
    } catch (e) {
        console.error(`check-knownbug-flips: ${e instanceof UsageError ? '' : 'crash: '}${e instanceof Error ? (e instanceof UsageError ? e.message : e.stack ?? e.message) : String(e)}`);
        process.exitCode = 2;
    }
}
