// scripts/fork-results-extract.ts
//
// Phase 24 / Plan 24-04 (R8, AC-53, Pitfall 9) — turn the Vitest JSON reports of the operator's fork
// runs into the sanitized results file .planning/phases/24-capital-safety-fixes/24-FORK-RESULTS.json.
//
// Every Phase 24 fork check records its answer with recordForkResult (test/fork/phase24/forkResults.ts)
// on ctx.task.meta.forkResults; the JSON reporter carries that to the report. This script reads every
// test's meta.forkResults and writes
//
//   { runs: [{ report_sha256, startedAt }], results: [{ id, forkBlock, result, detail, test, run }] }
//
// where `run` is the 0-based index of the --report the row came from, so two runs of one check can be
// compared row by row (AC-53), and `test` is "<file relative to the repo> > <full test name>".
//
// It REFUSES (exit 1, nothing written) if any string in the output holds `http`, `://`, `wss`,
// `alchemy`, `infura`, `quiknode`, `key` followed by `=`, or a run of 32 or more hex or base64
// characters that is not a 0x address, a 0x 32-byte hash, a decimal number or a hyphen-joined run of
// the scripts' own lower-case vocabulary words (e.g. the V3 fixture bugPattern
// 'v3-decrease-liquidity-then-collect'; plan 24-04 Task 7). When ETH_FORK_RPC_URL is set (only ever
// in the operator's shell) it also refuses any string holding that URL or a part the fork redactor
// derives from it (the path key, query values, userinfo, their percent-encoded forms) at ANY length:
// the 32+ rule is only a backstop, and the operator's key part is 21 characters. The refusal names the
// JSON path of the offending string, never the string (the archive URL holds an API key).
//
// --check-secrets <file> [<file> ...] is the operator-shell check of raw fork output files (the
// Vitest JSON reports of a fork run, the capture output) before the agent reads or commits anything
// from them: it needs ETH_FORK_RPC_URL, checks each file's raw text and every JSON string for the URL
// and its derived parts, prints `clean`, `MISSING` or `REFUSED` (with JSON paths, never the value) per
// file, and exits 0 only when every file is present and clean.
//
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   N26=/c/Users/jackc/AppData/Local/nvm/v$(cat .nvmrc)
//   PATH="$N26:$PATH" node scripts/fork-results-extract.ts --report <vitest json> [--report <json> ...] --out <file>
//   PATH="$N26:$PATH" node scripts/fork-results-extract.ts --check-secrets <file> [<file> ...]
//   PATH="$N26:$PATH" node scripts/fork-results-extract.ts --self-test
//
// Node built-ins plus the two fork helpers (test/fork/helpers/forkRpcUrl.ts, redactForkUrl.ts, both
// free of runtime imports); nothing from src/ is imported.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { must } from './lib/must.ts';
import { hasForkRpcUrl, resolveForkRpcUrl } from '../test/fork/helpers/forkRpcUrl.ts';
import { containsForkSecret, forkUrlSecrets } from '../test/fork/helpers/redactForkUrl.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

class UsageError extends Error {}

export interface ExtractedRow {
    id: string;
    forkBlock: number;
    result: unknown;
    detail: string | null;
    test: string;
    run: number;
}

export interface Extracted {
    runs: { report_sha256: string; startedAt: string | null }[];
    results: ExtractedRow[];
}

const BANNED: { name: string; re: RegExp }[] = [
    { name: 'http', re: /http/i },
    { name: '://', re: /:\/\// },
    { name: 'wss', re: /wss/i },
    { name: 'alchemy', re: /alchemy/i },
    { name: 'infura', re: /infura/i },
    { name: 'quiknode', re: /quiknode/i },
    { name: 'key=', re: /key\s*=/i },
];

/**
 * A hyphen-joined run of lower-case words bounded by non-key characters, e.g. the V3 fixture field
 * bugPattern 'v3-decrease-liquidity-then-collect' (plan 24-04 Task 7: the capture's first real run was
 * refused on that constant). Only removed when EVERY word passes isVocabularyWord.
 */
const VOCAB_RUN_RE = /(?<![A-Za-z0-9_+/=-])[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)+(?![A-Za-z0-9_+/=-])/g;

/**
 * One word of the scripts' own fixed vocabulary: 1-10 lower-case letters, then at most 2 digits, and at
 * least one letter outside a-f. The last rule means a group of hex characters (a UUID group, a hash
 * slice) is never a word, so a UUID-shaped key and hyphen-joined hex stay refused; mixed case, `_`,
 * a 3+ digit run or an 11+ letter run anywhere in the run keep it refused too.
 */
function isVocabularyWord(w: string): boolean {
    return /^[a-z]{1,10}[0-9]{0,2}$/.test(w) && /[g-z]/.test(w);
}

/** Why `s` must not be committed, or null. Never returns any part of `s`. */
export function refusalReason(s: string, url?: string): string | null {
    // The exact fork URL and every part the redactor derives from it, at ANY length (the 32+ rule
    // below is only a backstop: the operator's key part is 21 characters).
    if (containsForkSecret(s, url)) return 'holds the fork URL or a part of it';
    for (const b of BANNED) if (b.re.test(s)) return `holds "${b.name}"`;
    // Remove what can be classified: 0x addresses, 0x 32-byte hashes, decimal numbers, vocabulary words.
    const rest = s
        .replace(/0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/g, ' ')
        .replace(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g, ' ')
        .replace(/(?<![A-Za-z0-9+/_-])-?\d+(?![A-Za-z0-9+/_-])/g, ' ')
        .replace(VOCAB_RUN_RE, (run) => (run.split('-').every(isVocabularyWord) ? ' ' : run));
    if (/[0-9a-fA-F]{32,}/.test(rest)) return 'holds a run of 32+ hex characters it cannot classify';
    if (/[A-Za-z0-9+/]{32,}={0,2}/.test(rest) || /[A-Za-z0-9_-]{32,}/.test(rest)) return 'holds a run of 32+ base64 characters it cannot classify';
    return null;
}

/** Every string (keys included) in `v` with its JSON path. */
function* strings(v: unknown, p: string): Generator<[string, string]> {
    if (typeof v === 'string') yield [p, v];
    else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${p}[${i}]`);
    else if (v !== null && typeof v === 'object') {
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
            yield [`${p} (key)`, k];
            yield* strings(x, `${p}.${k}`);
        }
    }
}

/**
 * The JSON path of each string that must not be committed, with the reason. With `opts.url` (the
 * operator's ETH_FORK_RPC_URL, known only in the operator's shell) a string holding that URL or any
 * part the redactor derives from it is refused at any length.
 */
export function scanForSecrets(v: unknown, opts: { url?: string } = {}): string[] {
    const out: string[] = [];
    for (const [p, s] of strings(v, '$')) {
        // The one classified field that is a bare hex run: the sha256 this script computes over a report.
        if (/^\$\.runs\[\d+\]\.report_sha256$/.test(p) && /^[0-9a-f]{64}$/.test(s) && !containsForkSecret(s, opts.url)) continue;
        const why = refusalReason(s, opts.url);
        if (why) out.push(`${p} ${why}`);
    }
    return out;
}

/**
 * The operator-shell check of raw fork output files (Vitest JSON reports, the capture output) before
 * the agent reads or commits anything from them: each file is checked as raw text and, when it parses
 * as JSON, string by string (so a JSON-escaped form is found too) for the fork URL and every part the
 * redactor derives from it. Prints one line per file, `clean`, `MISSING` or `REFUSED` with the JSON
 * paths (never the value), and returns 0 only when every file is present and clean.
 */
export function checkFilesForForkSecret(files: string[], url: string, log: (s: string) => void = console.log): number {
    if (forkUrlSecrets(url).length === 0) throw new UsageError('--check-secrets needs the fork URL (ETH_FORK_RPC_URL)');
    let bad = 0;
    for (const f of files) {
        const name = path.basename(f);
        if (!fs.existsSync(f)) {
            log(`fork-results-extract: secret check ${name}: MISSING`);
            bad++;
            continue;
        }
        const text = fs.readFileSync(f, 'utf8');
        const paths: string[] = [];
        let parsed: unknown;
        let isJson = false;
        try {
            parsed = JSON.parse(text);
            isJson = true;
        } catch {
            /* not JSON: the raw-text check below covers it */
        }
        if (isJson) for (const [p, s] of strings(parsed, '$')) if (containsForkSecret(s, url)) paths.push(p);
        const rawHit = containsForkSecret(text, url);
        if (paths.length === 0 && !rawHit) {
            log(`fork-results-extract: secret check ${name}: clean`);
            continue;
        }
        bad++;
        const where = paths.length ? `${paths.length} string(s), first at ${paths.slice(0, 3).join(', ')}` : 'in its raw text';
        log(`fork-results-extract: secret check ${name}: REFUSED, holds the fork URL or a part of it (${where})`);
    }
    return bad === 0 ? 0 : 1;
}

function relTestFile(name: unknown): string {
    if (typeof name !== 'string' || name === '') return '(unknown file)';
    const abs = path.resolve(name);
    const rel = path.relative(REPO_ROOT, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return path.basename(abs);
    return rel.split(path.sep).join('/');
}

/** A parsed JSON node read as an object (arrays included, as a property read on them gives undefined too). */
const isNode = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';

/** The elements of a parsed JSON array, or none for anything else. */
const elements = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Extract the rows of the given reports (already parsed, with their raw bytes for the hash). */
export function extract(reports: { raw: Buffer; data: unknown }[]): Extracted {
    const out: Extracted = { runs: [], results: [] };
    reports.forEach(({ raw, data }, run) => {
        if (!isNode(data) || !Array.isArray(data.testResults)) throw new UsageError(`report ${run} is not a Vitest JSON report (no testResults array)`);
        const started = typeof data.startTime === 'number' ? new Date(data.startTime).toISOString() : null;
        out.runs.push({ report_sha256: crypto.createHash('sha256').update(raw).digest('hex'), startedAt: started });
        for (const f of elements(data.testResults)) {
            const file = relTestFile(isNode(f) ? f.name : undefined);
            for (const a of elements(isNode(f) ? f.assertionResults : undefined)) {
                const case_ = isNode(a) ? a : undefined;
                const meta = case_?.meta;
                const recs = isNode(meta) ? meta.forkResults : undefined;
                if (recs === undefined) continue;
                if (!Array.isArray(recs)) throw new UsageError(`report ${run}: ${file} > ${String(case_?.fullName)}: meta.forkResults is not an array`);
                for (const r of elements(recs)) {
                    const forkBlock = isNode(r) ? r.forkBlock : undefined;
                    if (!isNode(r) || typeof r.id !== 'string' || typeof forkBlock !== 'number' || !Number.isSafeInteger(forkBlock))
                        throw new UsageError(`report ${run}: ${file} > ${String(case_?.fullName)}: a forkResults record lacks id or an integer forkBlock`);
                    out.results.push({
                        id: r.id,
                        forkBlock,
                        result: r.result ?? null,
                        detail: typeof r.detail === 'string' ? r.detail : null,
                        test: `${file} > ${String(case_?.fullName ?? case_?.title)}`,
                        run,
                    });
                }
            }
        }
    });
    return out;
}

export function parseArgs(argv: string[]): { reports: string[]; out: string | null; selfTest: boolean; checkSecrets: string[] | null } {
    const reports: string[] = [];
    let out: string | null = null;
    let selfTest = false;
    if (argv[0] === '--check-secrets') {
        const files = argv.slice(1);
        if (files.length === 0 || files.some((f) => f.startsWith('--'))) throw new UsageError('usage: --check-secrets <file> [<file> ...]');
        return { reports, out, selfTest, checkSecrets: files };
    }
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--report') {
            const v = argv[++i];
            if (!v) throw new UsageError('--report needs a file');
            reports.push(v);
        } else if (a === '--out') {
            const v = argv[++i];
            if (!v) throw new UsageError('--out needs a file');
            out = v;
        } else if (a === '--self-test') selfTest = true;
        else throw new UsageError(`unknown argument ${JSON.stringify(a)}`);
    }
    if (!selfTest && (reports.length === 0 || !out))
        throw new UsageError('usage: --report <vitest json> [--report <json> ...] --out <file> | --check-secrets <file> [<file> ...] | --self-test');
    return { reports, out, selfTest, checkSecrets: null };
}

/**
 * Run one extraction; returns the exit code and prints only paths and counts. `url` (the operator's
 * ETH_FORK_RPC_URL, when the extraction runs in the operator's shell) adds the exact-URL refusal.
 */
export function runExtract(
    reportFiles: string[],
    outFile: string,
    log: (s: string) => void = console.log,
    err: (s: string) => void = console.error,
    url?: string,
): number {
    const reports = reportFiles.map((f) => {
        const raw = fs.readFileSync(f);
        const data: unknown = JSON.parse(raw.toString('utf8'));
        return { raw, data };
    });
    const ex = extract(reports);
    const bad = scanForSecrets(ex, { url });
    if (bad.length) {
        for (const b of bad) err(`fork-results-extract: REFUSED ${b}`);
        err(`fork-results-extract: REFUSED ${bad.length} string(s); nothing written`);
        return 1;
    }
    fs.writeFileSync(outFile, JSON.stringify(ex, null, 2) + '\n');
    log(`fork-results-extract: wrote ${ex.results.length} row(s) from ${ex.runs.length} report(s) to ${outFile}`);
    return 0;
}

function selfTest(): number {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-fork-extract-'));
    const planted = 'https://user:SELFTESTPASS@rpc.example.test/v2/SELFTESTKEY0123456789abcdef0123456789?apikey=SELFTESTQ';
    const report = (detail: string) => ({
        startTime: 1763150000000,
        testResults: [
            {
                name: path.join(REPO_ROOT, 'test', 'fork', 'phase24', 'ufv07-v3-thin-quote.fork.test.ts'),
                assertionResults: [
                    {
                        fullName: 'UFV-07 thin-pool',
                        title: 'thin-pool',
                        status: 'passed',
                        meta: {
                            forkResults: [
                                {
                                    id: 'UFV-07',
                                    forkBlock: 17065792,
                                    result: {
                                        reverted: false,
                                        amountOut: '98765432109876543210987654321098765',
                                        pool: '0x' + 'ab'.repeat(20),
                                        tx: '0x' + 'cd'.repeat(32),
                                    },
                                    detail,
                                },
                            ],
                        },
                    },
                ],
            },
        ],
    });
    let failed = 0;
    const lines: string[] = [];
    const sink = (s: string) => lines.push(s);
    try {
        const clean = path.join(dir, 'clean.json');
        fs.writeFileSync(clean, JSON.stringify(report('a plain detail')));
        const outClean = path.join(dir, 'out-clean.json');
        const code = runExtract([clean, clean], outClean, sink, sink);
        const parsed = code === 0 ? (JSON.parse(fs.readFileSync(outClean, 'utf8')) as Extracted) : null;
        const ok =
            code === 0 && parsed && parsed.results.length === 2 && must(parsed.results[1], 'the second extracted row').run === 1 && parsed.runs.length === 2;
        console.log(`${ok ? 'PASS' : 'FAIL'} clean report extracted (two reports, run index kept)`);
        if (!ok) failed++;

        lines.length = 0;
        const dirty = path.join(dir, 'dirty.json');
        fs.writeFileSync(dirty, JSON.stringify(report(`reset failed: ${planted}`)));
        const outDirty = path.join(dir, 'out-dirty.json');
        const code2 = runExtract([dirty], outDirty, sink, sink);
        const echoed = lines.some((l) => l.includes('SELFTEST') || l.includes('example.test'));
        const ok2 = code2 === 1 && !fs.existsSync(outDirty) && !echoed && lines.some((l) => l.includes('$.results[0].detail'));
        console.log(`${ok2 ? 'PASS' : 'FAIL'} planted URL refused by JSON path without echoing it`);
        if (!ok2) failed++;

        lines.length = 0;
        const keyOnly = path.join(dir, 'key.json');
        fs.writeFileSync(keyOnly, JSON.stringify(report('SELFTESTKEY0123456789abcdef0123456789zz')));
        const code3 = runExtract([keyOnly], path.join(dir, 'out-key.json'), sink, sink);
        const ok3 = code3 === 1 && !lines.some((l) => l.includes('SELFTEST'));
        console.log(`${ok3 ? 'PASS' : 'FAIL'} a bare 32+ character key run is refused without echoing it`);
        if (!ok3) failed++;

        lines.length = 0;
        const vocab = path.join(dir, 'vocab.json');
        fs.writeFileSync(vocab, JSON.stringify(report('bugPattern v3-decrease-liquidity-then-collect')));
        const code4 = runExtract([vocab], path.join(dir, 'out-vocab.json'), sink, sink);
        const ok4 = code4 === 0;
        console.log(`${ok4 ? 'PASS' : 'FAIL'} the scripts' own hyphenated vocabulary (32+ characters) is not refused`);
        if (!ok4) failed++;

        lines.length = 0;
        const key21 = 'SelfTestK3y21charsXyZ';
        const short = path.join(dir, 'short.json');
        fs.writeFileSync(short, JSON.stringify(report(`401 for ${key21}`)));
        const code5 = runExtract([short], path.join(dir, 'out-short.json'), sink, sink, `https://rpc.example.test/v2/${key21}`);
        const ok5 =
            code5 === 1 && !lines.some((l) => l.includes(key21)) && lines.some((l) => l.includes('$.results[0].detail holds the fork URL or a part of it'));
        console.log(`${ok5 ? 'PASS' : 'FAIL'} a 21-character key is refused when the fork URL is known, without echoing it`);
        if (!ok5) failed++;
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    console.log(failed === 0 ? 'SELF-TEST PASS' : `SELF-TEST FAIL (${failed})`);
    return failed === 0 ? 0 : 1;
}

function main(): number {
    const args = parseArgs(process.argv.slice(2));
    if (args.selfTest) return selfTest();
    // The exact-URL check needs the URL, which only the operator's shell holds: --check-secrets
    // refuses to run without it (a named error from the one resolver, which never prints a value).
    if (args.checkSecrets) {
        if (!hasForkRpcUrl())
            throw new UsageError("--check-secrets needs ETH_FORK_RPC_URL set in the shell (the operator's archive URL; never read from .env)");
        return checkFilesForForkSecret(args.checkSecrets, resolveForkRpcUrl());
    }
    return runExtract(args.reports, args.out as string, console.log, console.error, hasForkRpcUrl() ? resolveForkRpcUrl() : undefined);
}

if (import.meta.main) {
    try {
        process.exit(main());
    } catch (e) {
        // Never print a report's content: only the error class and a usage message we wrote.
        if (e instanceof UsageError) console.error(`fork-results-extract: ${e.message}`);
        else console.error(`fork-results-extract: crashed (${mayBeMissing(mayBeMissing(e as Error)?.name) ?? 'error'}); no output written`);
        process.exit(2);
    }
}
