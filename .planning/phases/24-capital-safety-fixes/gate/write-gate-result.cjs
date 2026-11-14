#!/usr/bin/env node
// .planning/phases/24-capital-safety-fixes/gate/write-gate-result.cjs
//
// Phase 24 / Plan 24-02 Task 8 (review L197@0b6e6a0): writes <outdir>/GATE-RESULT.json, the record a
// wave gate commits as proofs/wave-<W>/GATE-RESULT.json and check.ts --stage phase24 rule 13 reads:
//   { wave, head, startedAt, finishedAt,
//     steps: [{ name, command, exitCode }],
//     suite: { report: "vitest.json", reportSha256, counts: { total, passed, failed, skipped, byProject } },
//     ledger: { runId, summaryPath, summarySha256, nonLoopbackAllowed, telegramAllowed },
//     verdict: "pass" | "fail" }
// `verdict` is pass only when every step exited 0 (and there is at least one step). The counts come
// from the Vitest JSON report; byProject groups each test by its file under test/<project>/ (the
// include globs of vitest.config.ts: unit, integration, realpath, fork). The ledger fields come from
// the run summary verify-prod-untouched checked (the summary path its verdict line names).
//
// Usage (Node 22.16.0, D-21):
//   node write-gate-result.cjs --wave <0|A|B|C|D> --outdir <dir> --steps <steps.tsv> --report <vitest.json> --summary <summary.json> [--started <ISO>]
//   node write-gate-result.cjs --self-test
// steps.tsv: one "name<TAB>command<TAB>exitCode" line per step, appended by wave-gate.sh as it runs.
// Exit codes: 0 written (whatever the verdict), 1 an input is missing or unreadable (nothing written),
// 2 usage. --self-test: 0 when every case passes.

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const PROJECT_DIRS = [
    ['unit', 'test/unit/'],
    ['integration', 'test/integration/'],
    ['realpath', 'test/realpath/'],
    ['fork', 'test/fork/'],
];

class InputError extends Error {}

function parseArgs(argv) {
    const o = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--self-test') o.selfTest = true;
        else if (['--wave', '--outdir', '--steps', '--report', '--summary', '--started', '--repo'].includes(a)) {
            const v = argv[++i];
            if (v === undefined) throw new Error(`${a} needs a value`);
            o[a.slice(2)] = v;
        } else throw new Error(`unknown argument ${a}`);
    }
    return o;
}

function readSteps(file) {
    if (!fs.existsSync(file)) throw new InputError(`steps file ${file} is missing`);
    const steps = [];
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        if (parts.length < 3) throw new InputError(`steps file line is not name<TAB>command<TAB>exitCode: ${JSON.stringify(line)}`);
        const exitCode = Number(parts[parts.length - 1]);
        if (!Number.isInteger(exitCode)) throw new InputError(`steps file exit code is not an integer: ${JSON.stringify(line)}`);
        steps.push({ name: parts[0], command: parts.slice(1, -1).join('\t'), exitCode });
    }
    return steps;
}

function projectOf(file, repo) {
    const rel = (path.isAbsolute(file) ? path.relative(repo, file) : file).split(path.sep).join('/');
    for (const [name, dir] of PROJECT_DIRS) if (rel.startsWith(dir)) return name;
    return 'other';
}

function counts(report, repo) {
    const byProject = {};
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    for (const f of report.testResults) {
        const proj = projectOf(String(f.name || ''), repo);
        const c = (byProject[proj] = byProject[proj] || { total: 0, passed: 0, failed: 0, skipped: 0 });
        for (const a of Array.isArray(f.assertionResults) ? f.assertionResults : []) {
            total++;
            c.total++;
            if (a.status === 'passed') {
                passed++;
                c.passed++;
            } else if (a.status === 'failed') {
                failed++;
                c.failed++;
            } else {
                skipped++;
                c.skipped++;
            }
        }
    }
    const ordered = {};
    for (const k of Object.keys(byProject).sort()) ordered[k] = byProject[k];
    return { total, passed, failed, skipped, byProject: ordered };
}

/** Builds and writes GATE-RESULT.json; returns the record. Throws InputError (nothing written) on a missing input. */
function writeGateResult(o) {
    if (!/^[0ABCD]$/.test(String(o.wave))) throw new InputError(`--wave must be 0, A, B, C or D (got ${o.wave})`);
    for (const k of ['outdir', 'steps', 'report', 'summary']) if (!o[k]) throw new InputError(`--${k} is required`);
    const repo = o.repo || path.resolve(__dirname, '..', '..', '..', '..');
    const steps = readSteps(o.steps);
    if (!fs.existsSync(o.report)) throw new InputError(`the Vitest JSON report ${o.report} is missing`);
    const reportBytes = fs.readFileSync(o.report);
    let report;
    try {
        report = JSON.parse(reportBytes.toString('utf8'));
    } catch (e) {
        throw new InputError(`the Vitest JSON report ${o.report} is not JSON: ${e.message}`);
    }
    if (!report || !Array.isArray(report.testResults)) throw new InputError(`the report ${o.report} has no testResults array`);
    if (!fs.existsSync(o.summary)) throw new InputError(`the rails run summary ${o.summary} is missing`);
    const summaryBytes = fs.readFileSync(o.summary);
    let summary;
    try {
        summary = JSON.parse(summaryBytes.toString('utf8'));
    } catch (e) {
        throw new InputError(`the run summary ${o.summary} is not JSON: ${e.message}`);
    }
    const head = cp.execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    if (!/^[0-9a-f]{40}$/.test(head)) throw new InputError(`git rev-parse HEAD gave ${JSON.stringify(head)}`);
    const record = {
        wave: String(o.wave),
        head,
        startedAt: o.started || null,
        finishedAt: new Date().toISOString(),
        steps,
        suite: { report: path.basename(o.report), reportSha256: sha256(reportBytes), counts: counts(report, repo) },
        ledger: {
            runId: typeof summary.runId === 'string' ? summary.runId : null,
            summaryPath: o.summary,
            summarySha256: sha256(summaryBytes),
            nonLoopbackAllowed: typeof summary.nonLoopbackAllowed === 'number' ? summary.nonLoopbackAllowed : null,
            telegramAllowed: typeof summary.telegramAllowed === 'number' ? summary.telegramAllowed : null,
        },
        verdict: steps.length > 0 && steps.every((s) => s.exitCode === 0) ? 'pass' : 'fail',
    };
    fs.mkdirSync(o.outdir, { recursive: true });
    fs.writeFileSync(path.join(o.outdir, 'GATE-RESULT.json'), JSON.stringify(record, null, 2) + '\n');
    return record;
}

function selfTest() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-gate-result-selftest-'));
    const results = [];
    const repo = path.resolve(__dirname, '..', '..', '..', '..');
    try {
        const report = {
            numTotalTests: 5,
            testResults: [
                { name: path.join(repo, 'test', 'unit', 'a.test.ts'), assertionResults: [{ status: 'passed' }, { status: 'passed' }] },
                { name: path.join(repo, 'test', 'integration', 'b.test.ts'), assertionResults: [{ status: 'passed' }] },
                { name: path.join(repo, 'test', 'realpath', 'c.test.ts'), assertionResults: [{ status: 'passed' }, { status: 'skipped' }] },
            ],
        };
        const rp = path.join(tmp, 'vitest.json');
        fs.writeFileSync(rp, JSON.stringify(report));
        const sp = path.join(tmp, 'summary.json');
        fs.writeFileSync(sp, JSON.stringify({ runId: 'run-fixture-1', nonLoopbackAllowed: 0, telegramAllowed: 0 }));
        const steps = path.join(tmp, 'steps.tsv');
        fs.writeFileSync(steps, 'tsc tsconfig.json\tnode tsc -p tsconfig.json\t0\nfull suite\tnode vitest run\t0\n');
        const out1 = path.join(tmp, 'out1');
        writeGateResult({ wave: 'A', outdir: out1, steps, report: rp, summary: sp, started: '2026-11-14T00:00:00.000Z', repo });
        const g = JSON.parse(fs.readFileSync(path.join(out1, 'GATE-RESULT.json'), 'utf8'));
        const want = { unit: { total: 2, passed: 2, failed: 0, skipped: 0 }, integration: { total: 1, passed: 1, failed: 0, skipped: 0 }, realpath: { total: 2, passed: 1, failed: 0, skipped: 1 } };
        const okPass =
            g.wave === 'A' && /^[0-9a-f]{40}$/.test(g.head) && g.verdict === 'pass' && g.startedAt === '2026-11-14T00:00:00.000Z' && typeof g.finishedAt === 'string' &&
            g.steps.length === 2 && g.steps[1].name === 'full suite' && g.steps[1].command === 'node vitest run' && g.steps.every((s) => s.exitCode === 0) &&
            g.suite.report === 'vitest.json' && g.suite.reportSha256 === sha256(fs.readFileSync(rp)) &&
            g.suite.counts.total === 5 && g.suite.counts.passed === 4 && g.suite.counts.failed === 0 && g.suite.counts.skipped === 1 && JSON.stringify(g.suite.counts.byProject) === JSON.stringify({ integration: want.integration, realpath: want.realpath, unit: want.unit }) &&
            g.ledger.runId === 'run-fixture-1' && g.ledger.summarySha256 === sha256(fs.readFileSync(sp)) && g.ledger.nonLoopbackAllowed === 0 && g.ledger.telegramAllowed === 0 && g.ledger.summaryPath === sp;
        results.push(['every field of a passing record (counts and byProject, both sha256, head, steps, ledger, verdict pass)', okPass, JSON.stringify(g)]);
        const steps2 = path.join(tmp, 'steps2.tsv');
        fs.writeFileSync(steps2, 'tsc\tnode tsc\t0\ncheck.ts phase24\tnode check.ts --stage phase24 --through-wave A\t1\n');
        const out2 = path.join(tmp, 'out2');
        writeGateResult({ wave: 'A', outdir: out2, steps: steps2, report: rp, summary: sp, repo });
        const g2 = JSON.parse(fs.readFileSync(path.join(out2, 'GATE-RESULT.json'), 'utf8'));
        results.push(['one step exiting 1 gives verdict fail', g2.verdict === 'fail' && g2.steps[1].exitCode === 1, JSON.stringify(g2.steps)]);
        const out3 = path.join(tmp, 'out3');
        let threw = false;
        try {
            writeGateResult({ wave: 'A', outdir: out3, steps, report: path.join(tmp, 'missing.json'), summary: sp, repo });
        } catch (e) {
            threw = e instanceof InputError;
        }
        results.push(['a missing report exits non-zero and writes no file', threw && !fs.existsSync(path.join(out3, 'GATE-RESULT.json')), `threw=${threw}`]);
        const cli = cp.spawnSync(process.execPath, [__filename, '--wave', 'A', '--outdir', out3, '--steps', steps, '--report', path.join(tmp, 'missing.json'), '--summary', sp], { encoding: 'utf8' });
        results.push(['the CLI exits 1 on a missing report and writes nothing', cli.status === 1 && !fs.existsSync(path.join(out3, 'GATE-RESULT.json')), `status=${cli.status} ${cli.stderr}`]);
    } catch (e) {
        results.push(['self-test crashed', false, e && e.stack ? e.stack : String(e)]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const [label, ok, detail] of results) console.log(`write-gate-result self-test: ${ok ? 'PASS' : 'FAIL'} — ${label}${ok ? '' : ` (${detail})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`write-gate-result self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (require.main === module) {
    let o;
    try {
        o = parseArgs(process.argv.slice(2));
    } catch (e) {
        console.error(`write-gate-result: ${e.message}`);
        process.exit(2);
    }
    if (o.selfTest) process.exit(selfTest());
    try {
        const r = writeGateResult(o);
        console.log(`write-gate-result: wrote ${path.join(o.outdir, 'GATE-RESULT.json')} wave ${r.wave} head ${r.head.slice(0, 7)} verdict ${r.verdict} tests ${r.suite.counts.passed}/${r.suite.counts.total} ledger ${r.ledger.runId}`);
        process.exit(0);
    } catch (e) {
        console.error(`write-gate-result: ${e instanceof InputError ? '' : 'crash: '}${e.message}`);
        process.exit(1);
    }
}

module.exports = { writeGateResult, InputError };
