// scripts/revert-proof.ts
//
// Phase 24 / Plan 24-02 Task 6 — the R2 proof at each finding's own last fix commit (D-56;
// 24-SPEC R2, AC-09..AC-15 as amended; 24-FIX-PROTOCOL.md section 3 "How the proof works").
//
// A finding's fix commits are found ONLY through `Fixes: <ID>` trailer lines, in the non-merge
// commits of <frozen_at_sha>..HEAD (frozen_at_sha from .planning/audit/inputs/phase24-population.json,
// the one anchor every Phase 24 tool uses; never a merge-base, which moves with branch topology).
// The proof runs at the LAST of them, L, in a fresh detached worktree of L (a clean checkout; the
// main working tree and index are never touched): the combined diff of the finding's fix commits,
// restricted to src/, scripts/ and dashboard/, is reversed there (git diff F^ L, F the first fix
// commit; the fix commits must be consecutive), and the finding's fixedBug tests run as committed at
// L. RED twice (every claim fails on its own label "<ID> <claim>: correct behavior"), then, with the
// reversal undone, GREEN twice. Later commits never affect the proof.
//
// Modes:
//   revert-proof.ts <ID> [--out <file>] [--in-place]
//       The proof. --in-place is the documented fallback for a checkout where a worktree cannot run
//       the rails: it needs a fully clean main tree, detaches the main checkout at L, reverses,
//       runs RED, restores (git checkout -- . and git clean -fd -- src scripts dashboard), runs
//       GREEN, and returns to the original branch and HEAD (finally and SIGINT). The gates run it
//       only in a fresh clone, and only if plan 24-02 recorded that the worktree mode cannot work.
//   revert-proof.ts --pinned <sha> [--out <file>]
//       A containment commit (a behavior(24-NN) commit with no Fixes: trailer, 24-FIX-PROTOCOL.md
//       section 2): the tests are the files its Pinned-by: lines name; the reversal is that one
//       commit's src/, scripts/ and dashboard/ diff, in a fresh worktree at that commit; RED twice
//       (each run fails at least one named test, with no file-level error), GREEN twice.
//   revert-proof.ts --validate <file> [--id <ID>]
//       Re-judges a proof record's contents (validateProofRecord) against this repository:
//       prints each failure (exit 1) or "PROOF VALID <id> provedAt=<sha>" (exit 0).
//   revert-proof.ts --smoke <test file>
//       Plan 24-02 Task 7 (research assumption A7): a fresh detached worktree at HEAD with the
//       junctioned node_modules (the proof's own code path), the file run once GREEN-only through the
//       main checkout's wrapper, the worktree removed the proof's way (link first, sentinel checked,
//       "MAIN NODE_MODULES OK"); exits with the run's status. Proves Vitest and the rails run in a
//       worktree without any fix commit.
//   revert-proof.ts --classify-check
//       Plan 24-02 Task 7: in a fresh worktree at HEAD, an UNCOMMITTED throwaway file
//       test/realpath/__revertproof_classify__.test.ts (worktree only) with a HARNESS-SELFTEST red
//       claim, a green claim and an unrelated test; two real railed Vitest runs through the proof's
//       runner, one selecting only the red title (classifyRun must give one labelled failure for
//       classify-red, no unlabelled failure, the unselected tests ignored though reported skipped),
//       one selecting only the green title (a clean GREEN). Prints "CLASSIFY OK red=labelled
//       green=clean" or the mismatch; exit 0 or 1.
//
// Proof mode the gates use: the default worktree mode (proven by --smoke and --classify-check on
// this repository, 24-02-SUMMARY.md). --in-place is only the documented fallback above.
//   revert-proof.ts --self-test
//       Throwaway git repositories under the OS temp folder, a fake src/ and a fake test runner
//       injected by function parameter (never reachable from the CLI). One PASS/FAIL line per case.
//
// Every Vitest run is wrapped by the MAIN checkout's scripts/verify-prod-untouched.ts
// --require-ledger --expect-projects realpath (AC-74: the live data/ is proven byte-identical) with
// the worktree as Vitest's root and working directory, and the JSON reporter.
//
// The order of the last steps is load-bearing (review L62@0b6e6a0, plan check round 3):
//   worktree removal (the node_modules link is unlinked first, never its target; then git worktree
//   remove --force and prune) -> the main node_modules sentinel (node_modules/vitest/package.json,
//   existence and sha256) re-checked: "MAIN NODE_MODULES CHANGED" exits 1 with no output ->
//   the main tree's git status --porcelain and git write-tree compared with their values at the
//   start: "MAIN TREE CHANGED" exits 1 with no output -> only then --out is written.
//
// Usage (Node 22.16.0 only, D-21):
//   N22=/c/Users/jackc/AppData/Local/nvm/v22.16.0
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts AUD-TX-001 --out <file>
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts --pinned <sha> --out <file>
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts --validate <file> --id AUD-TX-001
//   PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts --self-test
//
// Exit codes:
//   0  proof passed (or --validate: the record is valid; --self-test: every case behaved)
//   1  proof failed (RED or GREEN wrong, a reversal that does not apply, non-consecutive fix commits,
//      claims sharing a test, MAIN TREE CHANGED, MAIN NODE_MODULES CHANGED), or an invalid record
//   2  usage or git error (wrong Node, shallow clone, bad arguments, a pinned commit with no Pinned-by:)
//   3  no fix commit: no commit in the range carries "Fixes: <ID>" (AC-13); never a passing proof
//
// It never reads .env and never opens data/ (the wrapper only hashes it as raw bytes).

if (process.versions.modules !== '127') {
    console.error(`revert-proof requires Node 22.16.0 (ABI 127); this is ${process.version} (ABI ${process.versions.modules}).`);
    process.exit(2);
}

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { createHash, randomBytes } from 'crypto';
import { CITED_ID_RE } from './check-commit-taxonomy';
import { scanFixedBugSource, FixedBugCall } from '../.planning/audit/tools/fixed-bug-scan';

const REPO_ROOT = path.resolve(__dirname, '..');
export const POPULATION_REL = '.planning/audit/inputs/phase24-population.json';
/** The main checkout file whose bytes prove its node_modules survived a proof worktree's removal. */
export const SENTINEL_REL = 'node_modules/vitest/package.json';
/** The folders a fix lives in (SPEC R2): only these are reversed, never test/ or .planning/. */
export const REVERSED_DIRS = ['src', 'scripts', 'dashboard'];
const WORKTREE_PREFIX = 'csb-proof-';
const ID_ONE = new RegExp(`^${CITED_ID_RE.source}$`);
const FIXES_LINE_RE = /^Fixes: (\S+)\s*$/;
const PINNED_LINE_RE = /^Pinned-by: (\S+)\s*$/;
const SCAN_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

class UsageError extends Error {}
class ProofFail extends Error {}
class NoFixCommit extends Error {}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------
// git: argument arrays, plumbing where possible, no shell, no GIT_* from the caller
// ---------------------------------------------------------------------------

function gitEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_OPTIONAL_LOCKS = '0';
    return env;
}

interface GitOut {
    status: number;
    stdout: Buffer;
    stderr: string;
}

function gitRaw(cwd: string, args: string[]): GitOut {
    const r = cp.spawnSync('git', ['-C', cwd, ...args], { env: gitEnv(), windowsHide: true, maxBuffer: 1 << 30 });
    if (r.error) throw new UsageError(`git ${args[0]} could not run: ${r.error.message}`);
    return { status: r.status ?? -1, stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8') };
}

function git(cwd: string, args: string[]): string {
    const r = gitRaw(cwd, args);
    if (r.status !== 0) throw new UsageError(`git ${args.slice(0, 2).join(' ')} failed (exit ${r.status}): ${r.stderr.trim()}`);
    return r.stdout.toString('utf8');
}

const lines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// Trailers (24-FIX-PROTOCOL.md section 2)
// ---------------------------------------------------------------------------

export function fixesOf(body: string): string[] {
    return body
        .split(/\r?\n/)
        .map((l) => FIXES_LINE_RE.exec(l)?.[1])
        .filter((x): x is string => !!x && ID_ONE.test(x) && x.startsWith('AUD-'));
}

export function pinnedOf(body: string): string[] {
    return body
        .split(/\r?\n/)
        .map((l) => PINNED_LINE_RE.exec(l)?.[1])
        .filter((x): x is string => !!x);
}

// ---------------------------------------------------------------------------
// Classification of one Vitest JSON report (RED, GREEN, pinned and --classify-check use this one function)
// ---------------------------------------------------------------------------

export interface RunClass {
    /** Counts over the SELECTED tests only (a shared file's unselected tests, reported skipped, are ignored). */
    total: number;
    failed: number;
    passed: number;
    skipped: number;
    /** Claims of THIS finding whose labelled assertion failed, one entry per failing selected test. */
    labelledClaims: string[];
    /** Every failure that is not this finding's own labelled assertion, and every selected test that did not run. */
    unlabelledFailures: string[];
    /** File-level errors (collection, import, setup): a failure with no test title. */
    fileErrors: string[];
}

export interface ClassifyOptions {
    /** The finding ID, or null for a pinned proof (no labels). */
    id: string | null;
    claims: string[];
    /** The selected test titles, or null when a computed title selected whole files. */
    selectedTitles: string[] | null;
    /** Repo-relative test files the run was given (a result in another file is outside the selection). */
    files?: string[];
}

const norm = (p: string) => p.replace(/\\/g, '/');

export function classifyRun(report: any, o: ClassifyOptions): RunClass {
    const c: RunClass = { total: 0, failed: 0, passed: 0, skipped: 0, labelledClaims: [], unlabelledFailures: [], fileErrors: [] };
    if (!isObj(report) || !Array.isArray(report.testResults)) {
        c.unlabelledFailures.push('no Vitest JSON report (the run wrote no report)');
        return c;
    }
    const inFiles = (abs: string) => !o.files || o.files.some((f) => norm(abs).endsWith('/' + norm(f)) || norm(abs) === norm(f));
    const selected = (title: string) => o.selectedTitles === null || o.selectedTitles.includes(title);
    const seen = new Set<string>();
    const labelOf = (msg: string): string | null => {
        if (o.id === null) return null;
        for (const claim of o.claims) if (msg.includes(`${o.id} ${claim}: correct behavior`)) return claim;
        return null;
    };
    for (const f of report.testResults) {
        const file = String(f?.name ?? '(unnamed file)');
        const results: any[] = Array.isArray(f?.assertionResults) ? f.assertionResults : [];
        if (f?.status === 'failed' && !results.some((a) => a?.status === 'failed')) {
            const m = `file failed to load: ${norm(file)}: ${String(f?.message ?? '').split(/\r?\n/)[0]}`;
            c.fileErrors.push(m);
            c.unlabelledFailures.push(m);
        }
        for (const a of results) {
            const title = String(a?.title ?? '');
            const msg = (Array.isArray(a?.failureMessages) ? a.failureMessages : []).join('\n');
            const kept = inFiles(file) && selected(title);
            if (!kept) {
                // Outside the selection: ignored unless it failed (a failure anywhere is never silent).
                if (a?.status === 'failed') c.unlabelledFailures.push(`failure outside the selected tests: ${title}: ${msg.split(/\r?\n/)[0]}`);
                continue;
            }
            seen.add(title);
            c.total++;
            if (a?.status === 'passed') c.passed++;
            else if (a?.status === 'failed') {
                c.failed++;
                const claim = labelOf(msg);
                if (claim) c.labelledClaims.push(claim);
                else if (o.id !== null) c.unlabelledFailures.push(`${title}: ${msg.split(/\r?\n/)[0] || 'failed with no message'}`);
            } else {
                c.skipped++;
                c.unlabelledFailures.push(`selected test did not run: ${title} (${String(a?.status)})`);
            }
        }
    }
    if (o.selectedTitles) for (const t of o.selectedTitles) if (!seen.has(t)) c.unlabelledFailures.push(`selected test did not run: ${t} (absent from the report)`);
    return c;
}

// ---------------------------------------------------------------------------
// Proof records and their validation (check.ts closure and set-triage.ts --status verified use this)
// ---------------------------------------------------------------------------

export interface WrapperFacts {
    verdict: string;
    ledgerOk: boolean;
    nonLoopbackAllowed: number | null;
    telegramAllowed: number | null;
    runId: string | null;
}

export interface RunRecord extends RunClass {
    exitCode: number;
    wrapper: WrapperFacts;
}

/** What validateProofRecord needs from a repository (a thin git adapter builds it; the self-tests inject their own). */
export interface ProofFacts {
    frozenAtSha: string;
    headSha: string;
    /** First-parent commits of <frozen>..HEAD, oldest first. */
    firstParent: string[];
    /** Every non-merge commit of the range -> its full message body. */
    bodies: Map<string, string>;
    /** True when `a` is an ancestor of (or equal to) `b`. */
    isAncestor: (a: string, b: string) => boolean;
    /** A file's bytes at a commit, or null when absent. */
    fileAt: (sha: string, rel: string) => Buffer | null;
    /** The test files at a commit that contain the text "fixedBug(". */
    fixedBugFilesAt: (sha: string) => string[];
}

/** The non-merge commits of the range carrying `Fixes: <id>`, in first-parent order (commits off the first-parent chain last). */
export function fixCommitsFor(facts: ProofFacts, id: string): string[] {
    const all = [...facts.bodies.entries()].filter(([, b]) => fixesOf(b).includes(id)).map(([s]) => s);
    const order = (s: string) => {
        const i = facts.firstParent.indexOf(s);
        return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return all.sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1));
}

/** Empty when the fix commits sit at consecutive first-parent positions; else the separating commit. */
export function consecutiveProblem(facts: ProofFacts, commits: string[]): string | null {
    const pos = commits.map((s) => facts.firstParent.indexOf(s));
    if (pos.some((p) => p < 0)) return `${commits.filter((_, i) => pos[i] < 0).map((s) => s.slice(0, 7)).join(', ')} not on the first-parent chain`;
    for (let i = 1; i < pos.length; i++)
        if (pos[i] !== pos[i - 1] + 1) {
            const between = facts.firstParent[pos[i - 1] + 1];
            const subject = (facts.bodies.get(between) ?? '').split(/\r?\n/)[0];
            return `separated by ${between.slice(0, 7)} ${subject}`;
        }
    return null;
}

export interface SelectedClaim {
    claim: string;
    file: string;
    testTitle: string | null;
    correctSha256: string | null;
    actualSha256: string | null;
}

/** The fixedBug calls carrying `id` in the test files at `sha`, plus every test that holds two or more calls (of any ID). */
export function claimsAt(facts: Pick<ProofFacts, 'fileAt' | 'fixedBugFilesAt'>, sha: string, id: string): { claims: SelectedClaim[]; shared: { file: string; title: string | null; count: number }[]; files: string[]; computedTitle: boolean } {
    const claims: SelectedClaim[] = [];
    const shared: { file: string; title: string | null; count: number }[] = [];
    const files = new Set<string>();
    let computedTitle = false;
    for (const rel of facts.fixedBugFilesAt(sha)) {
        const buf = facts.fileAt(sha, rel);
        if (!buf) continue;
        const scan = scanFixedBugSource(rel, buf.toString('utf8'));
        const mine = scan.calls.filter((c: FixedBugCall) => c.id === id);
        if (!mine.length) continue;
        files.add(rel);
        for (const c of mine) {
            if (c.claim === null) continue;
            if (c.test && c.test.title === null) computedTitle = true;
            if (c.test && c.test.title !== null && /%[sdifjoO#%]|\$\w/.test(c.test.title)) computedTitle = true;
            claims.push({ claim: c.claim, file: rel, testTitle: c.test?.title ?? null, correctSha256: c.correctSha256, actualSha256: c.actualSha256 });
        }
        for (const t of scan.tests.values()) if (t.calls.length > 1 && t.calls.some((c) => c.id === id)) shared.push({ file: rel, title: t.test.title, count: t.calls.length });
    }
    claims.sort((a, b) => (a.claim < b.claim ? -1 : a.claim > b.claim ? 1 : 0));
    return { claims, shared, files: [...files].sort(), computedTitle };
}

const wrapperClean = (w: any) => isObj(w) && w.verdict === 'untouched' && w.ledgerOk === true && w.nonLoopbackAllowed === 0 && w.telegramAllowed === 0;
const isIso = (s: unknown) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

/**
 * Judges a proof record's CONTENTS, never its path (review L61@0b6e6a0). Returns the failures
 * (empty = valid). `expectId` (optional) is the finding the caller expects.
 */
export function validateProofRecord(record: any, facts: ProofFacts, expectId?: string): string[] {
    const out: string[] = [];
    if (!isObj(record)) return ['the record is not a JSON object'];
    const kind = record.kind;
    if (expectId !== undefined && record.id !== expectId) out.push(`id ${JSON.stringify(record.id)} is not the expected ${expectId}`);
    if (!isIso(record.startedAt) || !isIso(record.finishedAt) || Date.parse(record.finishedAt) < Date.parse(record.startedAt)) out.push('startedAt/finishedAt must be ISO times with finishedAt >= startedAt');
    if (!isStr(record.head) || !facts.isAncestor(record.head, facts.headSha)) out.push(`head ${JSON.stringify(record.head)} is not HEAD or an ancestor of HEAD`);
    const runChecks = (side: 'red' | 'green', want: (r: any, i: number) => string[]) => {
        const runs = record[side];
        if (!Array.isArray(runs) || runs.length !== 2) {
            out.push(`${side} must hold exactly two runs (AC-10)`);
            return;
        }
        runs.forEach((r: any, i: number) => {
            if (!isObj(r)) return out.push(`${side}[${i}] is not a run record`);
            if (!wrapperClean(r.wrapper)) out.push(`${side}[${i}] wrapper verdict is not clean (needs untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0): ${JSON.stringify(r.wrapper)}`);
            for (const p of want(r, i)) out.push(`${side}[${i}] ${p}`);
        });
    };
    const hashesAt = (sha: string, files: unknown, map: unknown) => {
        if (!Array.isArray(files) || !files.length) return out.push('testFiles must list the proof\'s test files');
        if (!isObj(map)) return out.push('testFileSha256 must map each test file to its sha256');
        for (const f of files as string[]) {
            const b = facts.fileAt(sha, f);
            if (!b) out.push(`test file ${f} does not exist at ${sha.slice(0, 7)}`);
            else if ((map as any)[f] !== sha256(b)) out.push(`testFileSha256 of ${f} does not match its bytes at ${sha.slice(0, 7)} (a tampered or stale record)`);
        }
        const extra = Object.keys(map as object).filter((k) => !(files as string[]).includes(k));
        if (extra.length) out.push(`testFileSha256 names files outside testFiles: ${extra.join(', ')}`);
    };
    if (kind === 'finding') {
        const id = String(record.id);
        if (!ID_ONE.test(id)) out.push(`id ${JSON.stringify(record.id)} is not a finding ID`);
        if (record.result !== 'pass') out.push(`result is ${JSON.stringify(record.result)}, not pass`);
        if (record.frozenAtSha !== facts.frozenAtSha) out.push(`frozenAtSha ${JSON.stringify(record.frozenAtSha)} is not the population's frozen_at_sha ${facts.frozenAtSha}`);
        const want = fixCommitsFor(facts, id);
        if (JSON.stringify(record.fixCommits) !== JSON.stringify(want)) out.push(`fixCommits ${JSON.stringify(record.fixCommits)} are not exactly the commits carrying "Fixes: ${id}" in the range, in first-parent order (${JSON.stringify(want)})`);
        if (want.length) {
            const cp = consecutiveProblem(facts, want);
            if (cp) out.push(`the fix commits of ${id} are not consecutive: ${cp} (AC-14)`);
            const L = want[want.length - 1];
            if (record.provedAt !== L) out.push(`provedAt ${JSON.stringify(record.provedAt)} is not the last fix commit ${L}`);
        }
        if (isStr(record.provedAt) && !facts.isAncestor(record.provedAt, facts.headSha)) out.push(`provedAt ${record.provedAt} is not an ancestor of HEAD`);
        if (isStr(record.provedAt) && /^[0-9a-f]{40}$/.test(record.provedAt)) {
            const at = claimsAt(facts, record.provedAt, id);
            const names = [...new Set(at.claims.map((c) => c.claim))].sort();
            const recNames = Array.isArray(record.claims) ? [...record.claims].sort() : null;
            if (JSON.stringify(recNames) !== JSON.stringify(names)) out.push(`claims ${JSON.stringify(record.claims)} are not the fixedBug claims of ${id} at provedAt (${JSON.stringify(names)})`);
            for (const s of at.shared) out.push(`CLAIMS SHARE A TEST at provedAt: ${s.file} > ${s.title ?? '(computed title)'} holds ${s.count} fixedBug calls`);
            if (JSON.stringify(Array.isArray(record.testFiles) ? [...record.testFiles].sort() : null) !== JSON.stringify(at.files)) out.push(`testFiles ${JSON.stringify(record.testFiles)} are not the files holding ${id}'s fixedBug calls at provedAt (${JSON.stringify(at.files)})`);
            hashesAt(record.provedAt, record.testFiles, record.testFileSha256);
            const asr = Array.isArray(record.assertions) ? record.assertions : [];
            if (asr.length !== at.claims.length) out.push(`assertions must hold one entry per claim (${asr.length} for ${at.claims.length} claims)`);
            for (const c of at.claims) {
                const a = asr.find((x: any) => isObj(x) && x.claim === c.claim);
                if (!a) out.push(`assertions has no entry for claim ${c.claim}`);
                else if (a.file !== c.file || a.testTitle !== c.testTitle || a.correctSha256 !== c.correctSha256 || a.actualSha256 !== c.actualSha256)
                    out.push(`assertions entry for ${c.claim} does not match the fixedBug call at provedAt (file, test title, correct and actual hashes)`);
            }
            runChecks('red', (r) => {
                const p: string[] = [];
                if (r.exitCode === 0) p.push('exited 0 (a RED run must fail)');
                if (!Array.isArray(r.unlabelledFailures) || r.unlabelledFailures.length) p.push(`has unlabelled failures (AC-09): ${JSON.stringify(r.unlabelledFailures)}`);
                for (const n of names) if (!Array.isArray(r.labelledClaims) || !r.labelledClaims.includes(n)) p.push(`has no labelled failure for claim ${n}`);
                return p;
            });
        }
        runChecks('green', (r) => {
            const p: string[] = [];
            if (r.exitCode !== 0) p.push(`exited ${r.exitCode}`);
            if (r.failed !== 0) p.push(`failed ${r.failed}`);
            if (r.skipped !== 0) p.push(`skipped ${r.skipped}`);
            if (!Array.isArray(r.unlabelledFailures) || r.unlabelledFailures.length) p.push(`has failures: ${JSON.stringify(r.unlabelledFailures)}`);
            if (!(r.total > 0)) p.push('ran no selected test');
            return p;
        });
    } else if (kind === 'pinned') {
        const sha = String(record.commit);
        const body = facts.bodies.get(sha);
        if (body === undefined) out.push(`commit ${JSON.stringify(record.commit)} is not a non-merge commit of <frozen_at_sha>..HEAD`);
        else {
            if (!body.startsWith('behavior(24-')) out.push(`commit ${sha.slice(0, 7)} is not a behavior(24-NN) commit`);
            if (fixesOf(body).length) out.push(`commit ${sha.slice(0, 7)} carries a Fixes: trailer; it is proven as a finding, not pinned`);
            const pins = pinnedOf(body).sort();
            if (JSON.stringify(pins) !== JSON.stringify(Array.isArray(record.pinnedBy) ? [...record.pinnedBy].sort() : null)) out.push(`pinnedBy ${JSON.stringify(record.pinnedBy)} is not the commit's Pinned-by: list ${JSON.stringify(pins)}`);
            if (JSON.stringify(pins) !== JSON.stringify(Array.isArray(record.testFiles) ? [...record.testFiles].sort() : null)) out.push(`testFiles ${JSON.stringify(record.testFiles)} are not the commit's Pinned-by: files`);
            hashesAt(sha, record.testFiles, record.testFileSha256);
        }
        if (record.result !== 'pass') out.push(`result is ${JSON.stringify(record.result)}, not pass`);
        runChecks('red', (r) => {
            const p: string[] = [];
            if (r.exitCode === 0) p.push('exited 0 (a RED run must fail)');
            if (!(r.failed >= 1)) p.push('failed no pinned test');
            if (!Array.isArray(r.fileErrors) || r.fileErrors.length) p.push(`has file-level errors: ${JSON.stringify(r.fileErrors)}`);
            return p;
        });
        runChecks('green', (r) => {
            const p: string[] = [];
            if (r.exitCode !== 0) p.push(`exited ${r.exitCode}`);
            if (r.failed !== 0 || r.skipped !== 0) p.push(`failed ${r.failed}, skipped ${r.skipped}`);
            if (!(r.total > 0)) p.push('ran no test');
            return p;
        });
    } else if (kind === 'no-fix-commit') {
        const id = String(record.id);
        if (!ID_ONE.test(id)) out.push(`id ${JSON.stringify(record.id)} is not a finding ID`);
        if (record.result !== 'no-fix-commit') out.push(`result is ${JSON.stringify(record.result)}, not no-fix-commit`);
        const fixes = fixCommitsFor(facts, id);
        if (fixes.length) out.push(`${id} has fix commits in the range (${fixes.map((s) => s.slice(0, 7)).join(', ')}); a no-fix-commit record does not stand`);
    } else out.push(`kind ${JSON.stringify(kind)} is not finding, pinned or no-fix-commit`);
    return out;
}

/** The real repository adapter for validateProofRecord, anchored at the population's frozen_at_sha. */
export function buildProofFacts(repo: string): ProofFacts {
    const popAbs = path.join(repo, ...POPULATION_REL.split('/'));
    let frozen = '';
    try {
        frozen = String(JSON.parse(fs.readFileSync(popAbs, 'utf8')).frozen_at_sha ?? '');
    } catch (e) {
        throw new UsageError(`cannot read frozen_at_sha from ${POPULATION_REL}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!/^[0-9a-f]{40}$/.test(frozen)) throw new UsageError(`${POPULATION_REL} frozen_at_sha is not a 40-hex SHA`);
    if (git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') throw new UsageError('refusing a shallow clone: commit discovery needs the whole range');
    const headSha = git(repo, ['rev-parse', 'HEAD']).trim();
    const firstParent = lines(git(repo, ['rev-list', '--first-parent', '--reverse', `${frozen}..HEAD`]));
    const bodies = new Map<string, string>();
    for (const sha of lines(git(repo, ['rev-list', '--no-merges', '--reverse', `${frozen}..HEAD`]))) bodies.set(sha, git(repo, ['log', '-1', '--format=%B', sha]).replace(/\r\n/g, '\n'));
    const cache = new Map<string, Buffer | null>();
    return {
        frozenAtSha: frozen,
        headSha,
        firstParent,
        bodies,
        // a is an ancestor of b when a is a commit and no commit is reachable from a but not from b.
        isAncestor: (a, b) => {
            if (a === b) return true;
            if (!/^[0-9a-f]{40}$/.test(a) || gitRaw(repo, ['cat-file', '-e', `${a}^{commit}`]).status !== 0) return false;
            const r = gitRaw(repo, ['rev-list', '--max-count=1', a, `^${b}`]);
            return r.status === 0 && r.stdout.toString('utf8').trim() === '';
        },
        fileAt: (sha, rel) => {
            const k = `${sha}:${rel}`;
            if (!cache.has(k)) {
                const r = gitRaw(repo, ['cat-file', 'blob', k]);
                cache.set(k, r.status === 0 ? r.stdout : null);
            }
            return cache.get(k)!;
        },
        fixedBugFilesAt: (sha) => {
            const r = gitRaw(repo, ['grep', '-l', '--fixed-strings', 'fixedBug(', sha, '--', 'test']);
            if (r.status !== 0 && r.status !== 1) throw new UsageError(`git grep failed: ${r.stderr}`);
            return lines(r.stdout.toString('utf8')).map((l) => l.slice(sha.length + 1)).filter((x) => SCAN_EXT.test(x)).sort();
        },
    };
}

const factsCache = new Map<string, ProofFacts>();

/**
 * The proof judge check.ts closure and set-triage.ts --status verified share: reads the record at
 * the repo-relative `rel` and validates its contents for `id`. `kind` is the record kind the
 * caller's outcome allows (a fixed entry: finding; an entry closed without a fix: no-fix-commit).
 */
export function judgeProofRecordFile(repo: string, id: string, rel: string, kind: 'finding' | 'no-fix-commit' | 'pinned'): string[] {
    const abs = path.join(repo, ...rel.split('/'));
    if (!fs.existsSync(abs)) return [`proof file ${rel} is missing`];
    let record: any;
    try {
        record = JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (e) {
        return [`proof file ${rel} is not JSON: ${e instanceof Error ? e.message : String(e)}`];
    }
    if (!isObj(record)) return [`proof file ${rel} is not a JSON object`];
    if (record.kind !== kind) return [`proof file ${rel} is a ${JSON.stringify(record.kind)} record; this entry needs a ${kind} record`];
    let facts = factsCache.get(repo);
    try {
        if (!facts) factsCache.set(repo, (facts = buildProofFacts(repo)));
    } catch (e) {
        return [`proof file ${rel} cannot be judged: ${e instanceof Error ? e.message : String(e)}`];
    }
    return validateProofRecord(record, facts, kind === 'pinned' ? undefined : id).map((p) => `proof file ${rel}: ${p}`);
}

// ---------------------------------------------------------------------------
// The runner: one wrapped, railed Vitest run (the self-test injects a fake one)
// ---------------------------------------------------------------------------

export interface RunRequest {
    /** The checkout Vitest runs in (its root and working directory). */
    cwd: string;
    files: string[];
    /** --testNamePattern, or null to run every test in the files. */
    pattern: string | null;
    label: string;
}

export interface RunResult {
    exitCode: number;
    report: any;
    wrapper: WrapperFacts;
}

export type Runner = (req: RunRequest) => RunResult;

/**
 * The Vitest projects (vitest.config.ts) that hold these test files, sorted: test/unit/ is `unit`,
 * test/integration/ is `integration`, anything else `realpath`. Plan 24-06: a containment commit
 * may be pinned by an integration test (rule 12 accepts any test file), so the run selects the
 * project of each file instead of always `realpath`; a realpath-only run is unchanged.
 */
export function projectsOf(files: string[]): string[] {
    const out = new Set<string>();
    for (const f of files) {
        const rel = f.replace(/\\/g, '/');
        out.add(rel.startsWith('test/unit/') ? 'unit' : rel.startsWith('test/integration/') ? 'integration' : 'realpath');
    }
    return [...out].sort();
}

/** Runs Vitest in `req.cwd` through the MAIN checkout's verify-prod-untouched (AC-74). */
export function realRunner(mainRepo: string): Runner {
    return (req) => {
        const reportPath = path.join(os.tmpdir(), `csb-proof-report-${process.pid}-${randomBytes(6).toString('hex')}.json`);
        const projects = projectsOf(req.files);
        const vitest = ['node', 'node_modules/vitest/vitest.mjs', 'run', ...projects.flatMap((p) => ['--project', p]), ...req.files, ...(req.pattern ? ['--testNamePattern', req.pattern] : []), '--reporter=json', `--outputFile=${reportPath}`];
        const args = [path.join(mainRepo, 'node_modules', 'ts-node', 'dist', 'bin.js'), path.join(mainRepo, 'scripts', 'verify-prod-untouched.ts'), '--require-ledger', '--expect-projects', projects.join(','), '--', ...vitest];
        const started = Date.now();
        const r = cp.spawnSync(process.execPath, args, { cwd: req.cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
        if (r.error) throw new UsageError(`the wrapped Vitest run could not start: ${r.error.message}`);
        const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
        const verdictLine = out.split(/\r?\n/).find((l) => l.startsWith('verify-prod-untouched: verdict: ')) ?? '';
        const runId = /\| run (vpu-[^ |]+)/.exec(verdictLine)?.[1] ?? null;
        const summary = /\| summary (.+)$/.exec(verdictLine)?.[1]?.trim() ?? null;
        let nl: number | null = null;
        let tg: number | null = null;
        if (summary && fs.existsSync(summary)) {
            try {
                const s = JSON.parse(fs.readFileSync(summary, 'utf8'));
                nl = typeof s.nonLoopbackAllowed === 'number' ? s.nonLoopbackAllowed : null;
                tg = typeof s.telegramAllowed === 'number' ? s.telegramAllowed : null;
            } catch {
                /* recorded as null: never clean */
            }
        }
        const wrapper: WrapperFacts = {
            verdict: verdictLine.includes('verdict: untouched') ? 'untouched' : verdictLine.includes('verdict: TOUCHED') ? 'TOUCHED' : 'unknown',
            ledgerOk: verdictLine.includes('| ledger: ok |'),
            nonLoopbackAllowed: nl,
            telegramAllowed: tg,
            runId,
        };
        let report: any = null;
        try {
            report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        } catch {
            report = null;
        } finally {
            fs.rmSync(reportPath, { force: true });
        }
        console.log(`revert-proof: ${req.label}: exit ${r.status} in ${((Date.now() - started) / 1000).toFixed(1)} s; ${verdictLine || 'no wrapper verdict line'}`);
        return { exitCode: r.status ?? -1, report, wrapper };
    };
}

// ---------------------------------------------------------------------------
// Worktree lifecycle (step 5 and step 8) and the main-tree integrity check (step 9)
// ---------------------------------------------------------------------------

interface MainState {
    status: string;
    tree: string;
}

function mainState(repo: string): MainState {
    return { status: git(repo, ['status', '--porcelain']), tree: git(repo, ['write-tree']).trim() };
}

function sentinel(repo: string): string | null {
    const p = path.join(repo, ...SENTINEL_REL.split('/'));
    return fs.existsSync(p) ? sha256(fs.readFileSync(p)) : null;
}

/** Removes the node_modules link ITSELF, never its target: lstat must report a link; unlink (win32: rmdir without recursive on EPERM). */
export function unlinkNodeModules(link: string): void {
    let st: fs.Stats;
    try {
        st = fs.lstatSync(link);
    } catch {
        return;
    }
    if (!st.isSymbolicLink()) throw new ProofFail(`${link} is not a link; refusing to delete it (it could be a real folder)`);
    try {
        fs.unlinkSync(link);
    } catch (e) {
        if (process.platform === 'win32' && (e as NodeJS.ErrnoException).code === 'EPERM') fs.rmdirSync(link);
        else throw e;
    }
    if (fs.existsSync(link) || (() => { try { fs.lstatSync(link); return true; } catch { return false; } })()) throw new ProofFail(`the node_modules link ${link} still exists after its removal`);
}

interface Worktree {
    dir: string;
    link: string;
}

function addWorktree(repo: string, sha: string, tag: string): Worktree {
    const dir = path.join(os.tmpdir(), `${WORKTREE_PREFIX}${tag.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${randomBytes(4).toString('hex')}`);
    // git worktree add --detach <os.tmpdir()>/csb-proof-<tag>-<hex> <sha>: a clean checkout, never the main tree (AC-15).
    git(repo, ['worktree', 'add', '--detach', dir, sha]);
    const link = path.join(dir, 'node_modules');
    const target = path.join(repo, 'node_modules');
    if (fs.existsSync(target)) fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    return { dir, link };
}

function removeWorktree(repo: string, wt: Worktree, removeLink: (link: string) => void): void {
    removeLink(wt.link);
    git(repo, ['worktree', 'remove', '--force', wt.dir]);
    git(repo, ['worktree', 'prune']);
}

// ---------------------------------------------------------------------------
// The proofs
// ---------------------------------------------------------------------------

export interface ProofOptions {
    repo: string;
    out?: string;
    inPlace?: boolean;
    runner: Runner;
    log?: (line: string) => void;
    /** Self-test seams (function parameters only): */
    removeLink?: (link: string) => void;
    beforeApply?: (checkout: string) => void;
    duringRun?: (req: RunRequest, n: number) => void;
}

export interface ProofOutcome {
    code: number;
    record?: any;
    lines: string[];
}

/** Escaped titles joined with |, anchored at the end of Vitest's full name (suite names and title joined with spaces). */
export function titlePattern(titles: string[]): string {
    const esc = titles.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return `(?:^| )(?:${esc.join('|')})$`;
}

function runTwice(o: ProofOptions, cwd: string, files: string[], pattern: string | null, side: string, cls: ClassifyOptions, counter: { n: number }): RunRecord[] {
    const runs: RunRecord[] = [];
    for (let i = 1; i <= 2; i++) {
        const req: RunRequest = { cwd, files, pattern, label: `${side} run ${i}` };
        o.duringRun?.(req, ++counter.n);
        const r = o.runner(req);
        runs.push({ exitCode: r.exitCode, wrapper: r.wrapper, ...classifyRun(r.report, cls) });
    }
    return runs;
}

function redOk(r: RunRecord, claims: string[]): boolean {
    return r.exitCode !== 0 && r.unlabelledFailures.length === 0 && claims.every((c) => r.labelledClaims.includes(c)) && wrapperClean(r.wrapper);
}

function greenOk(r: RunRecord): boolean {
    return r.exitCode === 0 && r.failed === 0 && r.skipped === 0 && r.unlabelledFailures.length === 0 && r.total > 0 && wrapperClean(r.wrapper);
}

function writeOut(out: string | undefined, record: any): void {
    if (!out) return;
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
}

/**
 * Shared shell of both proofs: the sentinel and main-tree state before, the worktree (or in-place
 * checkout) in finally and on SIGINT, then the sentinel and main-tree checks, then --out.
 */
function inCheckout(o: ProofOptions, sha: string, tag: string, body: (cwd: string, apply: () => void, restore: () => void) => { ok: boolean; record: any }): ProofOutcome {
    const log = o.log ?? ((l: string) => console.log(l));
    const out: string[] = [];
    const say = (l: string) => {
        out.push(l);
        log(l);
    };
    const before = mainState(o.repo);
    const sentinelBefore = sentinel(o.repo);
    let wt: Worktree | null = null;
    let origRef: string | null = null;
    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (wt) removeWorktree(o.repo, wt, o.removeLink ?? unlinkNodeModules);
        if (origRef) {
            git(o.repo, ['checkout', '-q', '--', '.']);
            git(o.repo, ['clean', '-q', '-fd', '--', ...REVERSED_DIRS]);
            git(o.repo, ['checkout', '-q', origRef]);
        }
    };
    const onSigint = () => {
        try {
            cleanup();
        } finally {
            process.exit(130);
        }
    };
    process.once('SIGINT', onSigint);
    let result: { ok: boolean; record: any } | null = null;
    let failure: unknown = null;
    try {
        let cwd: string;
        if (o.inPlace) {
            if (before.status.trim()) throw new UsageError('--in-place needs a fully clean main tree (git status --porcelain prints nothing)');
            const branch = git(o.repo, ['symbolic-ref', '-q', '--short', 'HEAD']).trim();
            origRef = branch || git(o.repo, ['rev-parse', 'HEAD']).trim();
            git(o.repo, ['checkout', '-q', '--detach', sha]);
            cwd = o.repo;
        } else {
            wt = addWorktree(o.repo, sha, tag);
            cwd = wt.dir;
        }
        const checkout = cwd;
        result = body(
            checkout,
            () => undefined,
            () => {
                git(checkout, ['checkout', '-q', '--', '.']);
                git(checkout, ['clean', '-q', '-fd', '--', ...REVERSED_DIRS]);
                const diff = gitRaw(checkout, ['diff', '--quiet', sha]);
                const st = git(checkout, ['status', '--porcelain', '--untracked-files=all', '--', ...REVERSED_DIRS, 'test']).trim();
                if (diff.status !== 0 || st) throw new ProofFail(`the checkout does not equal ${sha.slice(0, 7)} after the reversal was undone`);
            },
        );
    } catch (e) {
        failure = e;
    } finally {
        process.removeListener('SIGINT', onSigint);
        try {
            cleanup();
        } catch (e) {
            if (!failure) failure = e;
        }
    }
    // Step 8: the main node_modules sentinel; step 9: the main tree. Both BEFORE any output.
    const sentinelAfter = sentinel(o.repo);
    if (sentinelBefore !== sentinelAfter) {
        say(`MAIN NODE_MODULES CHANGED: ${SENTINEL_REL} was ${sentinelBefore ?? 'absent'} and is now ${sentinelAfter ?? 'absent'}; no output written`);
        return { code: 1, lines: out };
    }
    if (wt && (fs.existsSync(wt.link) || fs.existsSync(wt.dir))) {
        say(`WORKTREE NOT REMOVED: ${wt.dir}; no output written`);
        return { code: 1, lines: out };
    }
    say(`MAIN NODE_MODULES OK (${SENTINEL_REL} ${sentinelAfter ? sentinelAfter.slice(0, 12) : 'absent'})`);
    const after = mainState(o.repo);
    if (after.status !== before.status || after.tree !== before.tree) {
        say('MAIN TREE CHANGED: the main checkout\'s git status or index differs from its state at the start; no output written');
        return { code: 1, lines: out };
    }
    if (failure) {
        if (failure instanceof UsageError) throw failure;
        say(`PROOF FAILED: ${failure instanceof Error ? failure.message : String(failure)}`);
        if (failure instanceof ProofFail) return { code: 1, lines: out };
        throw failure;
    }
    writeOut(o.out, result!.record);
    return { code: result!.ok ? 0 : 1, record: result!.record, lines: out };
}

/** Facts for the proof's own commit discovery (the same adapter the validator uses). */
function discover(repo: string): ProofFacts {
    return buildProofFacts(repo);
}

export function proveFinding(id: string, o: ProofOptions): ProofOutcome {
    if (!ID_ONE.test(id) || !id.startsWith('AUD-')) throw new UsageError(`${id} is not a finding ID (AUD-<AREA>-<NNN>)`);
    const startedAt = new Date().toISOString();
    const facts = discover(o.repo);
    const fixCommits = fixCommitsFor(facts, id);
    if (!fixCommits.length) {
        const lines0 = [`NO FIX COMMIT ${id}: no commit in ${facts.frozenAtSha.slice(0, 7)}..HEAD carries "Fixes: ${id}"`];
        (o.log ?? console.log)(lines0[0]);
        const before = mainState(o.repo);
        const record = { id, kind: 'no-fix-commit', head: facts.headSha, result: 'no-fix-commit', startedAt, finishedAt: new Date().toISOString() };
        const after = mainState(o.repo);
        if (after.status !== before.status || after.tree !== before.tree) return { code: 1, lines: [...lines0, 'MAIN TREE CHANGED'] };
        writeOut(o.out, record);
        return { code: 3, record, lines: lines0 };
    }
    const cons = consecutiveProblem(facts, fixCommits);
    if (cons) {
        const l = `FIX COMMITS NOT CONSECUTIVE ${id}: ${fixCommits.map((s) => s.slice(0, 7)).join(', ')} ${cons}`;
        (o.log ?? console.log)(l);
        return { code: 1, lines: [l] };
    }
    const F = fixCommits[0];
    const L = fixCommits[fixCommits.length - 1];
    const patch = gitRaw(o.repo, ['diff', '--binary', `${F}^`, L, '--', ...REVERSED_DIRS]);
    if (patch.status !== 0) throw new UsageError(`git diff ${F.slice(0, 7)}^ ${L.slice(0, 7)} failed: ${patch.stderr}`);
    if (!patch.stdout.length) {
        const l = `FIX COMMITS CHANGE NO src/scripts/dashboard FILE ${id}`;
        (o.log ?? console.log)(l);
        return { code: 1, lines: [l] };
    }
    const revertedPaths = lines(git(o.repo, ['diff', '--name-only', `${F}^`, L, '--', ...REVERSED_DIRS]));
    const at = claimsAt(facts, L, id);
    if (!at.claims.length) {
        const l = `no fixedBug test for ${id} at ${L.slice(0, 7)}`;
        (o.log ?? console.log)(l);
        return { code: 1, lines: [l] };
    }
    if (at.shared.length) {
        const l = at.shared.map((s) => `CLAIMS SHARE A TEST ${id}: ${s.file} > ${s.title ?? '(computed title)'} (${s.count} fixedBug calls)`).join('\n');
        (o.log ?? console.log)(l);
        return { code: 1, lines: l.split('\n') };
    }
    const claimNames = [...new Set(at.claims.map((c) => c.claim))].sort();
    const titles = at.computedTitle ? null : [...new Set(at.claims.map((c) => c.testTitle as string))].sort();
    const pattern = titles ? titlePattern(titles) : null;
    const testFileSha256: Record<string, string> = {};
    for (const f of at.files) testFileSha256[f] = sha256(facts.fileAt(L, f)!);
    const patchFile = path.join(os.tmpdir(), `csb-proof-patch-${process.pid}-${randomBytes(4).toString('hex')}.diff`);
    fs.writeFileSync(patchFile, patch.stdout);
    const cls: ClassifyOptions = { id, claims: claimNames, selectedTitles: titles, files: at.files };
    try {
        return inCheckout(o, L, id, (cwd, _apply, restore) => {
            o.beforeApply?.(cwd);
            const check = gitRaw(cwd, ['apply', '-R', '--check', patchFile]);
            if (check.status !== 0) throw new ProofFail(`the reversal of ${id}'s fix does not apply cleanly at ${L.slice(0, 7)} (AC-11): ${check.stderr.trim()}`);
            git(cwd, ['apply', '-R', patchFile]);
            const counter = { n: 0 };
            const red = runTwice(o, cwd, at.files, pattern, 'RED', cls, counter);
            restore();
            const green = runTwice(o, cwd, at.files, pattern, 'GREEN', cls, counter);
            const ok = red.every((r) => redOk(r, claimNames)) && green.every(greenOk);
            const record = {
                id,
                kind: 'finding',
                head: facts.headSha,
                frozenAtSha: facts.frozenAtSha,
                fixCommits,
                provedAt: L,
                revertedPaths,
                testFiles: at.files,
                testFileSha256,
                tests: titles ?? at.files.map((f) => `${f} (whole file)`),
                claims: claimNames,
                assertions: at.claims.map((c) => ({ claim: c.claim, file: c.file, testTitle: c.testTitle, correctSha256: c.correctSha256, actualSha256: c.actualSha256 })),
                red,
                green,
                result: ok ? 'pass' : 'fail',
                startedAt,
                finishedAt: new Date().toISOString(),
            };
            const say = o.log ?? console.log;
            red.forEach((r, i) => say(`RED run ${i + 1}: exit ${r.exitCode}, labelled ${JSON.stringify(r.labelledClaims)}, unlabelled ${JSON.stringify(r.unlabelledFailures)}`));
            green.forEach((r, i) => say(`GREEN run ${i + 1}: exit ${r.exitCode}, passed ${r.passed}/${r.total}, failed ${r.failed}, skipped ${r.skipped}`));
            say(`PROOF ${ok ? 'PASS' : 'FAIL'} ${id} provedAt=${L}`);
            return { ok, record };
        });
    } finally {
        fs.rmSync(patchFile, { force: true });
    }
}

export function provePinned(shaArg: string, o: ProofOptions): ProofOutcome {
    const startedAt = new Date().toISOString();
    const facts = discover(o.repo);
    const sha = git(o.repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${shaArg}^{commit}`]).trim();
    const body = facts.bodies.get(sha);
    if (body === undefined) throw new UsageError(`${shaArg} is not a non-merge commit of ${facts.frozenAtSha.slice(0, 7)}..HEAD`);
    if (!body.startsWith('behavior(24-')) throw new UsageError(`${sha.slice(0, 7)} is not a behavior(24-NN) commit`);
    if (fixesOf(body).length) throw new UsageError(`${sha.slice(0, 7)} carries a Fixes: trailer; prove it as a finding (revert-proof.ts <ID>)`);
    const pins = pinnedOf(body);
    if (!pins.length) throw new UsageError(`${sha.slice(0, 7)} has no Pinned-by: line; a containment commit names the tests that pin it`);
    const patch = gitRaw(o.repo, ['diff', '--binary', `${sha}^`, sha, '--', ...REVERSED_DIRS]);
    if (patch.status !== 0 || !patch.stdout.length) throw new UsageError(`${sha.slice(0, 7)} changes no src/, scripts/ or dashboard/ file`);
    const testFileSha256: Record<string, string> = {};
    for (const f of pins) {
        const b = facts.fileAt(sha, f);
        if (!b) throw new UsageError(`Pinned-by: ${f} does not exist at ${sha.slice(0, 7)}`);
        testFileSha256[f] = sha256(b);
    }
    const patchFile = path.join(os.tmpdir(), `csb-proof-patch-${process.pid}-${randomBytes(4).toString('hex')}.diff`);
    fs.writeFileSync(patchFile, patch.stdout);
    const cls: ClassifyOptions = { id: null, claims: [], selectedTitles: null, files: pins };
    try {
        return inCheckout(o, sha, `pinned-${sha.slice(0, 7)}`, (cwd, _apply, restore) => {
            o.beforeApply?.(cwd);
            const check = gitRaw(cwd, ['apply', '-R', '--check', patchFile]);
            if (check.status !== 0) throw new ProofFail(`the reversal of ${sha.slice(0, 7)} does not apply cleanly (AC-11): ${check.stderr.trim()}`);
            git(cwd, ['apply', '-R', patchFile]);
            const counter = { n: 0 };
            const red = runTwice(o, cwd, pins, null, 'RED', cls, counter);
            restore();
            const green = runTwice(o, cwd, pins, null, 'GREEN', cls, counter);
            const ok = red.every((r) => r.exitCode !== 0 && r.failed >= 1 && r.fileErrors.length === 0 && wrapperClean(r.wrapper)) && green.every((r) => r.exitCode === 0 && r.failed === 0 && r.skipped === 0 && r.total > 0 && wrapperClean(r.wrapper));
            const record = { kind: 'pinned', commit: sha, head: facts.headSha, pinnedBy: pins, testFiles: pins, testFileSha256, red, green, result: ok ? 'pass' : 'fail', startedAt, finishedAt: new Date().toISOString() };
            (o.log ?? console.log)(`PINNED PROOF ${ok ? 'PASS' : 'FAIL'} ${sha.slice(0, 7)}`);
            return { ok, record };
        });
    } finally {
        fs.rmSync(patchFile, { force: true });
    }
}


// ---------------------------------------------------------------------------
// --smoke and --classify-check (plan 24-02 Task 7): the worktree mode on real railed runs
// ---------------------------------------------------------------------------

export function smoke(file: string, o: ProofOptions): ProofOutcome {
    const rel = norm(file).replace(/^\.\//, '');
    if (!/^test\/realpath\/.+\.test\.ts$/.test(rel)) throw new UsageError(`--smoke needs a realpath test file (test/realpath/**/*.test.ts), got ${file}`);
    const head = git(o.repo, ['rev-parse', 'HEAD']).trim();
    if (gitRaw(o.repo, ['cat-file', '-e', `${head}:${rel}`]).status !== 0) throw new UsageError(`${rel} is not committed at HEAD ${head.slice(0, 7)}`);
    const started = Date.now();
    return inCheckout(o, head, 'smoke', (cwd) => {
        const r = o.runner({ cwd, files: [rel], pattern: null, label: 'SMOKE' });
        const c = classifyRun(r.report, { id: null, claims: [], selectedTitles: null, files: [rel] });
        const ok = r.exitCode === 0 && c.total > 0 && c.failed === 0 && c.fileErrors.length === 0 && wrapperClean(r.wrapper);
        const say = o.log ?? console.log;
        say(`SMOKE ${ok ? 'OK' : 'FAIL'} ${rel} at ${head.slice(0, 7)}: exit ${r.exitCode}, ${c.passed}/${c.total} passed, ${c.failed} failed, ${c.skipped} skipped, wrapper ${JSON.stringify(r.wrapper)}, ${((Date.now() - started) / 1000).toFixed(1)} s including the worktree`);
        return { ok, record: null };
    });
}

export const CLASSIFY_FILE = 'test/realpath/__revertproof_classify__.test.ts';
const CLASSIFY_RED = 'HARNESS-SELFTEST classify red';
const CLASSIFY_GREEN = 'HARNESS-SELFTEST classify green';

export function classifyCheck(o: ProofOptions): ProofOutcome {
    const head = git(o.repo, ['rev-parse', 'HEAD']).trim();
    const say = o.log ?? console.log;
    return inCheckout(o, head, 'classify', (cwd) => {
        const abs = path.join(cwd, ...CLASSIFY_FILE.split('/'));
        if (fs.existsSync(abs)) throw new ProofFail(`${CLASSIFY_FILE} already exists at HEAD; refusing to overwrite it`);
        fs.writeFileSync(
            abs,
            [
                '// Throwaway file written by scripts/revert-proof.ts --classify-check inside a proof worktree only (never committed).',
                "import { it } from 'vitest';",
                "import { fixedBug } from './harness/fixedBug';",
                `it('${CLASSIFY_RED}', (ctx) => {`,
                "    fixedBug(ctx, 'HARNESS-SELFTEST', { claim: 'classify-red', correct: 1, actual: 2 });",
                '});',
                `it('${CLASSIFY_GREEN}', (ctx) => {`,
                "    fixedBug(ctx, 'HARNESS-SELFTEST', { claim: 'classify-green', correct: 1, actual: 1 });",
                '});',
                "it('unrelated passing test', () => {});",
                '',
            ].join('\n'),
        );
        const red = o.runner({ cwd, files: [CLASSIFY_FILE], pattern: titlePattern([CLASSIFY_RED]), label: 'CLASSIFY red' });
        const green = o.runner({ cwd, files: [CLASSIFY_FILE], pattern: titlePattern([CLASSIFY_GREEN]), label: 'CLASSIFY green' });
        const rc = classifyRun(red.report, { id: 'HARNESS-SELFTEST', claims: ['classify-red'], selectedTitles: [CLASSIFY_RED], files: [CLASSIFY_FILE] });
        const gc = classifyRun(green.report, { id: 'HARNESS-SELFTEST', claims: ['classify-green'], selectedTitles: [CLASSIFY_GREEN], files: [CLASSIFY_FILE] });
        const rawStatuses = (rep: any) =>
            (Array.isArray(rep?.testResults) ? rep.testResults : []).flatMap((f: any) => (Array.isArray(f?.assertionResults) ? f.assertionResults : []).map((a: any) => `${a.title}=${a.status}`)).sort();
        const redUnselectedSkipped = rawStatuses(red.report).filter((x: string) => !x.startsWith(`${CLASSIFY_RED}=`)).every((x: string) => x.endsWith('=skipped'));
        const redOkNow = red.exitCode !== 0 && JSON.stringify(rc.labelledClaims) === '["classify-red"]' && rc.unlabelledFailures.length === 0 && rc.total === 1 && rc.failed === 1 && redUnselectedSkipped && wrapperClean(red.wrapper);
        const greenOkNow = green.exitCode === 0 && gc.total === 1 && gc.passed === 1 && gc.failed === 0 && gc.skipped === 0 && gc.unlabelledFailures.length === 0 && wrapperClean(green.wrapper);
        say(`CLASSIFY red: exit ${red.exitCode}, raw ${JSON.stringify(rawStatuses(red.report))}, classified ${JSON.stringify(rc)}`);
        say(`CLASSIFY green: exit ${green.exitCode}, raw ${JSON.stringify(rawStatuses(green.report))}, classified ${JSON.stringify(gc)}`);
        say(redOkNow && greenOkNow ? 'CLASSIFY OK red=labelled green=clean' : `CLASSIFY MISMATCH red=${redOkNow ? 'labelled' : 'WRONG'} green=${greenOkNow ? 'clean' : 'WRONG'}`);
        return { ok: redOkNow && greenOkNow, record: null };
    });
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function cli(argv: string[]): number {
    const usage = 'usage: revert-proof.ts <ID> [--out <file>] [--in-place] | --pinned <sha> [--out <file>] | --validate <file> [--id <ID>] | --smoke <test file> | --classify-check | --self-test';
    if (argv.length === 1 && argv[0] === '--self-test') return selfTest();
    if (argv.length === 2 && argv[0] === '--smoke') return smoke(argv[1], { repo: REPO_ROOT, runner: realRunner(REPO_ROOT) }).code;
    if (argv.length === 1 && argv[0] === '--classify-check') return classifyCheck({ repo: REPO_ROOT, runner: realRunner(REPO_ROOT) }).code;
    const flags: Record<string, string | boolean> = {};
    const pos: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--in-place') flags.inPlace = true;
        else if (['--out', '--pinned', '--validate', '--id'].includes(a)) {
            const v = argv[++i];
            if (!v || v.startsWith('--')) throw new UsageError(`${a} needs a value (${usage})`);
            flags[a.slice(2)] = v;
        } else if (a.startsWith('--')) throw new UsageError(`unknown flag ${a} (${usage})`);
        else pos.push(a);
    }
    if (typeof flags.validate === 'string') {
        if (pos.length || flags.pinned || flags.out || flags.inPlace) throw new UsageError(usage);
        const record = JSON.parse(fs.readFileSync(flags.validate, 'utf8'));
        const problems = validateProofRecord(record, buildProofFacts(REPO_ROOT), typeof flags.id === 'string' ? flags.id : undefined);
        for (const p of problems) console.log(`INVALID ${p}`);
        if (problems.length) return 1;
        console.log(`PROOF VALID ${record.kind === 'pinned' ? `pinned ${String(record.commit)}` : String(record.id)} provedAt=${String(record.provedAt ?? record.commit ?? 'none')}`);
        return 0;
    }
    const o: ProofOptions = { repo: REPO_ROOT, out: typeof flags.out === 'string' ? flags.out : undefined, inPlace: flags.inPlace === true, runner: realRunner(REPO_ROOT) };
    if (typeof flags.pinned === 'string') {
        if (pos.length || flags.inPlace || flags.id) throw new UsageError(usage);
        return provePinned(flags.pinned, o).code;
    }
    if (pos.length !== 1 || flags.id) throw new UsageError(usage);
    return proveFinding(pos[0], o).code;
}

// ---------------------------------------------------------------------------
// Self-test: throwaway repositories, a fake src/ and a fake runner (function parameters only)
// ---------------------------------------------------------------------------

function selfTest(): number {
    const results: [string, boolean, string][] = [];
    const rec = (label: string, ok: boolean, detail: string) => results.push([label, ok, detail]);
    {
        // Plan 24-06: the run selects each test file's own Vitest project.
        const cases: Array<[string[], string[]]> = [
            [['test/realpath/triage/AUD-X-001.test.ts'], ['realpath']],
            [['test/realpath/globalRejection.test.ts', 'test/realpath/ordering/boot.test.ts'], ['realpath']],
            [['test/integration/mainStartup.test.ts'], ['integration']],
            [['test/unit/bot/x.test.ts'], ['unit']],
            [['test\\integration\\a.test.ts', 'test/realpath/b.test.ts'], ['integration', 'realpath']],
        ];
        for (const [files, want] of cases) {
            const got = projectsOf(files);
            rec(`projectsOf ${JSON.stringify(files)} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
        }
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-revert-proof-selftest-'));
    const hooks = path.join(tmp, 'nohooks');
    fs.mkdirSync(hooks);
    const sh = (cwd: string, args: string[]) => {
        const r = cp.spawnSync('git', ['-C', cwd, '-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@invalid', ...args], { env: gitEnv(), windowsHide: true, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`fixture git ${args.join(' ')} failed: ${r.stderr}`);
        return r.stdout.trim();
    };
    const put = (dir: string, rel: string, text: string) => {
        const abs = path.join(dir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, text);
    };
    const commit = (dir: string, msg: string) => {
        sh(dir, ['add', '-A']);
        sh(dir, ['commit', '-q', '-m', msg]);
        return sh(dir, ['rev-parse', 'HEAD']);
    };
    const SENT = '{"name":"vitest","version":"fixture"}\n';
    let n = 0;
    /** A fixture repository: a frozen base, then the given commits. */
    const repoWith = (build: (dir: string, c: (msg: string) => string) => void) => {
        const dir = path.join(tmp, `repo-${++n}`);
        fs.mkdirSync(dir);
        sh(dir, ['init', '-q', '-b', 'main']);
        sh(dir, ['config', 'core.autocrlf', 'false']);
        put(dir, '.gitignore', 'node_modules/\n');
        put(dir, SENTINEL_REL, SENT);
        put(dir, 'src/value.ts', 'export const value = 1; // the bug\n');
        put(dir, 'src/other.ts', 'export const other = 1; // the bug\n');
        put(dir, 'src/legacy.ts', 'export const legacy = 1;\n');
        const base = commit(dir, 'base');
        put(dir, POPULATION_REL, JSON.stringify({ frozen_at_sha: base }) + '\n');
        commit(dir, 'chore(24-02): population');
        build(dir, (msg) => commit(dir, msg));
        return dir;
    };
    const fb = (id: string, claim: string, title: string) => `it('${title}', (ctx) => {\n    // closes-finding: ${id}\n    fixedBug(ctx, '${id}', { claim: '${claim}', correct: 2, actual: readValue() });\n});\n`;
    const testFile = (body: string) => `import { fixedBug } from '../harness/fixedBug';\n${body}`;
    /**
     * The fake runner: a selected test whose claim's src file reads "= 2" (fixed) passes, else it
     * fails with that claim's label. Options model the failure modes the proof must catch.
     */
    interface FakeOpts {
        mode?: 'normal' | 'unlabelled' | 'foreign' | 'flaky-red' | 'skip-selected' | 'throw' | 'sigint';
        sigint?: () => void;
    }
    const claimFile: Record<string, string> = { 'value-is-two': 'src/value.ts', 'other-is-two': 'src/other.ts', 'legacy-gone': 'src/legacy.ts' };
    const fakeRunner = (fo: FakeOpts = {}): Runner => {
        let calls = 0;
        return (req) => {
            calls++;
            if (fo.mode === 'throw' && calls === 2) throw new Error('fixture runner crashed');
            if (fo.mode === 'sigint' && calls === 2) {
                fo.sigint?.();
                throw new Error('fixture: interrupted');
            }
            const testResults: any[] = [];
            let failed = 0;
            for (const f of req.files) {
                const text = fs.readFileSync(path.join(req.cwd, ...f.split('/')), 'utf8');
                const assertionResults: any[] = [];
                for (const m of text.matchAll(/it\('([^']+)', \(ctx\) => \{\n[^\n]*\n((?:    fixedBug[^\n]*\n)+)\}\);/g)) {
                    const title = m[1];
                    const pat = req.pattern ? new RegExp(req.pattern) : null;
                    if (pat && !pat.test(`fixture ${title}`)) {
                        assertionResults.push({ title, fullName: `fixture ${title}`, status: 'skipped', failureMessages: [] });
                        continue;
                    }
                    let status = 'passed';
                    const msgs: string[] = [];
                    for (const call of m[2].matchAll(/fixedBug\(ctx, '([^']+)', \{ claim: '([^']+)'/g)) {
                        const [, id, claim] = call;
                        const src = claimFile[claim];
                        const abs = path.join(req.cwd, ...src.split('/'));
                        const fixed = claim === 'legacy-gone' ? !fs.existsSync(abs) : fs.readFileSync(abs, 'utf8').includes('= 2');
                        if (!fixed) {
                            status = 'failed';
                            msgs.push(fo.mode === 'unlabelled' ? 'TypeError: readValue is not a function' : fo.mode === 'foreign' ? `AssertionError: AUD-ZZ-999 ${claim}: correct behavior: expected 1 to strictly equal 2` : `AssertionError: ${id} ${claim}: correct behavior: expected 1 to strictly equal 2`);
                            break;
                        }
                    }
                    if (fo.mode === 'flaky-red' && calls === 2) {
                        status = 'passed';
                        msgs.length = 0;
                    }
                    if (fo.mode === 'skip-selected' && calls >= 3) status = 'skipped';
                    if (status === 'failed') failed++;
                    assertionResults.push({ title, fullName: `fixture ${title}`, status, failureMessages: msgs });
                }
                testResults.push({ name: path.join(req.cwd, ...f.split('/')), status: assertionResults.some((a) => a.status === 'failed') ? 'failed' : 'passed', message: '', assertionResults });
            }
            return { exitCode: failed ? 1 : 0, report: { testResults }, wrapper: { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: `vpu-fixture-${calls}` } };
        };
    };
    const quiet = () => {
        const l: string[] = [];
        return { log: (x: string) => l.push(x), l };
    };
    const worktreesLeft = (dir: string) => git(dir, ['worktree', 'list', '--porcelain']).split(/\r?\n/).filter((x) => x.startsWith('worktree ') && x.includes(WORKTREE_PREFIX));
    const sentinelOk = (dir: string) => fs.existsSync(path.join(dir, ...SENTINEL_REL.split('/'))) && fs.readFileSync(path.join(dir, ...SENTINEL_REL.split('/')), 'utf8') === SENT;
    /** After every case: main status and index unchanged, no proof worktree left, the sentinel intact. */
    const after: string[] = [];
    const run = (label: string, dir: string, fn: () => ProofOutcome | number, judge: (r: any) => boolean) => {
        const before = mainState(dir);
        let r: any;
        try {
            r = fn();
        } catch (e) {
            r = { code: e instanceof UsageError ? 2 : -1, lines: [String(e instanceof Error ? e.message : e)] };
        }
        const st = mainState(dir);
        const clean = st.status === before.status && st.tree === before.tree && !worktreesLeft(dir).length && sentinelOk(dir);
        if (!clean) after.push(`${label}: main changed=${st.status !== before.status || st.tree !== before.tree} worktrees=${worktreesLeft(dir).length} sentinel=${sentinelOk(dir)}`);
        rec(label, judge(r), JSON.stringify({ code: r?.code, lines: r?.lines?.slice(-4) }));
        return r;
    };
    const fixBody = (id: string, extra = '') => `behavior(24-05): fix ${id}\n\nFixes ${id} under OD-17, D-02.${extra}\n\nFixes: ${id}`;
    try {
        // A: one finding, one claim, one fix commit
        const A = repoWith((dir, c) => {
            put(dir, 'test/realpath/triage/AUD-TX-001.test.ts', testFile(fb('AUD-TX-001', 'value-is-two', 'value is two')));
            c('test(24-05): RED test');
            put(dir, 'src/value.ts', 'export const value = 2; // fixed\n');
            c(fixBody('AUD-TX-001'));
        });
        let passRecord: any = null;
        {
            const q = quiet();
            const r = run('labelled RED + GREEN passes (two RED runs fail on the claim\'s own label, two GREEN runs pass)', A, () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner(), log: q.log }), (x) => x.code === 0 && x.record?.result === 'pass');
            passRecord = r.record;
        }
        run('an unlabelled RED failure fails the proof (AC-09)', A, () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'unlabelled' }), log: quiet().log }), (x) => x.code === 1 && x.record?.result === 'fail');
        run('a RED failure labelled for another finding fails the proof', A, () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'foreign' }), log: quiet().log }), (x) => x.code === 1 && x.record?.result === 'fail');
        run('a RED/GREEN disagreement between the two RED runs fails the proof (AC-10)', A, () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'flaky-red' }), log: quiet().log }), (x) => x.code === 1 && x.record?.result === 'fail');
        rec('the passing record validates with validateProofRecord (contents, not path)', !!passRecord && validateProofRecord(passRecord, buildProofFacts(A), 'AUD-TX-001').length === 0, JSON.stringify(passRecord ? validateProofRecord(passRecord, buildProofFacts(A), 'AUD-TX-001') : 'no record'));
        // D-56: a later commit that rewrites the fix's own lines does not change the proof
        {
            const B = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-TX-001.test.ts', testFile(fb('AUD-TX-001', 'value-is-two', 'value is two')));
                c('test(24-05): RED test');
                put(dir, 'src/value.ts', 'export const value = 2; // fixed\n');
                c(fixBody('AUD-TX-001'));
                put(dir, 'src/value.ts', 'export const value = 1 + 1; // rewritten later\n');
                c('refactor(24-06): rewrite the line the fix touched');
            });
            run('a later commit rewriting the fix\'s own lines does not change the result: the proof runs at the fix commit (D-56, AC-11)', B, () => proveFinding('AUD-TX-001', { repo: B, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 0 && x.record?.provedAt !== sh(B, ['rev-parse', 'HEAD']));
        }
        run(
            'an injected non-clean reversal fails and is never a pass (AC-11)',
            A,
            () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner(), log: quiet().log, beforeApply: (cwd) => fs.writeFileSync(path.join(cwd, 'src', 'value.ts'), 'export const value = 3; // drifted\n') }),
            (x) => x.code === 1 && !x.record && x.lines.some((l: string) => l.includes('does not apply cleanly')),
        );
        // AC-12: a deletion fix is restored by the reversal and its test fails RED
        {
            const D = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-BUY-007.test.ts', testFile(fb('AUD-BUY-007', 'legacy-gone', 'legacy code is gone')));
                c('test(24-11): RED test');
                fs.rmSync(path.join(dir, 'src', 'legacy.ts'));
                c(fixBody('AUD-BUY-007'));
            });
            run('a deletion fix is restored by the reversal and proven (AC-12)', D, () => proveFinding('AUD-BUY-007', { repo: D, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 0 && JSON.stringify(x.record?.revertedPaths) === '["src/legacy.ts"]');
        }
        {
            const out = path.join(tmp, 'nofix.json');
            const r = run('no Fixes: commit exits 3 "no fix commit" (AC-13), and its record validates', A, () => proveFinding('AUD-TX-003', { repo: A, runner: fakeRunner(), log: quiet().log, out }), (x) => x.code === 3 && x.lines.some((l: string) => l.startsWith('NO FIX COMMIT AUD-TX-003')));
            void r;
            rec('the no-fix-commit record validates', fs.existsSync(out) && validateProofRecord(JSON.parse(fs.readFileSync(out, 'utf8')), buildProofFacts(A), 'AUD-TX-003').length === 0, fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : 'no file');
        }
        // AC-14: two consecutive commits for one ID; one commit fixing two IDs
        {
            const C = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-TX-003.test.ts', testFile(fb('AUD-TX-003', 'value-is-two', 'value is two') + fb('AUD-TX-003', 'other-is-two', 'other is two')));
                c('test(24-05): RED tests');
                put(dir, 'src/value.ts', 'export const value = 2; // fixed part 1\n');
                c(fixBody('AUD-TX-003'));
                put(dir, 'src/other.ts', 'export const other = 2; // fixed part 2\n');
                c(fixBody('AUD-TX-003'));
            });
            run('two consecutive commits for one ID are reversed together at the last of them (AC-14)', C, () => proveFinding('AUD-TX-003', { repo: C, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 0 && x.record?.fixCommits?.length === 2 && JSON.stringify(x.record?.revertedPaths) === '["src/other.ts","src/value.ts"]');
            const E = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-TX-008.test.ts', testFile(fb('AUD-TX-008', 'value-is-two', 'value is two')));
                put(dir, 'test/realpath/triage/AUD-TX-011.test.ts', testFile(fb('AUD-TX-011', 'other-is-two', 'other is two')));
                c('test(24-05): RED tests');
                put(dir, 'src/value.ts', 'export const value = 2;\n');
                put(dir, 'src/other.ts', 'export const other = 2;\n');
                c('behavior(24-05): one change fixes both\n\nAUD-TX-008 and AUD-TX-011 under OD-54, D-04.\n\nFixes: AUD-TX-008\nFixes: AUD-TX-011');
            });
            const p8 = proveFinding('AUD-TX-008', { repo: E, runner: fakeRunner(), log: quiet().log });
            const p11 = proveFinding('AUD-TX-011', { repo: E, runner: fakeRunner(), log: quiet().log });
            rec('one commit fixing two IDs is proven once per ID against each one\'s own test (AC-14)', p8.code === 0 && p11.code === 0 && JSON.stringify(p8.record.testFiles) === '["test/realpath/triage/AUD-TX-008.test.ts"]' && JSON.stringify(p11.record.claims) === '["other-is-two"]', `${p8.code}/${p11.code}`);
            const G = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-TX-003.test.ts', testFile(fb('AUD-TX-003', 'value-is-two', 'value is two')));
                c('test(24-05): RED test');
                put(dir, 'src/value.ts', 'export const value = 2;\n');
                c(fixBody('AUD-TX-003'));
                put(dir, 'docs.md', 'between\n');
                c('docs(24-05): a commit between the two fix commits');
                put(dir, 'src/other.ts', 'export const other = 2;\n');
                c(fixBody('AUD-TX-003'));
            });
            run('two non-consecutive fix commits for one ID fail by name (FIX COMMITS NOT CONSECUTIVE, AC-14)', G, () => proveFinding('AUD-TX-003', { repo: G, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 1 && x.lines.some((l: string) => l.startsWith('FIX COMMITS NOT CONSECUTIVE AUD-TX-003') && l.includes('docs(24-05): a commit between')));
            // review L60: claims sharing one test, then the same claims in two tests
            const H = repoWith((dir, c) => {
                put(dir, 'test/realpath/triage/AUD-TX-012.test.ts', testFile(`it('both claims', (ctx) => {\n    // closes-finding: AUD-TX-012\n    fixedBug(ctx, 'AUD-TX-012', { claim: 'value-is-two', correct: 2, actual: readValue() });\n    fixedBug(ctx, 'AUD-TX-012', { claim: 'other-is-two', correct: 2, actual: readOther() });\n});\n`));
                c('test(24-05): RED test');
                put(dir, 'src/value.ts', 'export const value = 2;\n');
                put(dir, 'src/other.ts', 'export const other = 2;\n');
                c(fixBody('AUD-TX-012'));
            });
            run('two claims sharing one test exit 1 CLAIMS SHARE A TEST (review L60)', H, () => proveFinding('AUD-TX-012', { repo: H, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 1 && x.lines.some((l: string) => l.startsWith('CLAIMS SHARE A TEST AUD-TX-012')));
            const r2 = run('the same two claims in two tests each fail RED on their own label in both runs', C, () => proveFinding('AUD-TX-003', { repo: C, runner: fakeRunner(), log: quiet().log }), (x) => x.code === 0 && x.record.red.every((r: RunRecord) => JSON.stringify([...r.labelledClaims].sort()) === '["other-is-two","value-is-two"]'));
            void r2;
        }
        // classifyRun over the selected tests only
        {
            const report = (selectedStatus: string, missing = false) => ({
                testResults: [
                    {
                        name: '/x/test/realpath/scenarios/shared.test.ts',
                        status: 'passed',
                        assertionResults: [
                            ...(missing ? [] : [{ title: 'my claim', status: selectedStatus, failureMessages: [] }]),
                            { title: 'recording comparison', status: 'skipped', failureMessages: [] },
                            { title: 'another finding claim', status: 'skipped', failureMessages: [] },
                        ],
                    },
                ],
            });
            const o = { id: 'AUD-TX-030', claims: ['legacy-branch'], selectedTitles: ['my claim'], files: ['test/realpath/scenarios/shared.test.ts'] };
            const g = classifyRun(report('passed'), o);
            rec('classifyRun: a shared file whose unselected tests read skipped gives a clean GREEN (1 passed, 0 failed, 0 skipped)', g.passed === 1 && g.failed === 0 && g.skipped === 0 && g.unlabelledFailures.length === 0 && g.total === 1, JSON.stringify(g));
            const s = classifyRun(report('skipped'), o);
            const m = classifyRun(report('passed', true), o);
            rec('classifyRun: a SELECTED test read skipped, or a selected title missing from the report, fails', s.unlabelledFailures.some((x) => x.startsWith('selected test did not run: my claim')) && m.unlabelledFailures.some((x) => x.includes('absent from the report')), JSON.stringify([s.unlabelledFailures, m.unlabelledFailures]));
        }
        // --out inside the checkout; MAIN TREE CHANGED
        {
            const out = path.join(A, 'proofs', 'AUD-TX-001.json');
            const before = mainState(A);
            const r = proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner(), log: quiet().log, out });
            rec('--out pointing inside the fixture checkout passes the integrity check and is written', r.code === 0 && fs.existsSync(out), `${r.code} ${fs.existsSync(out)}`);
            fs.rmSync(path.join(A, 'proofs'), { recursive: true, force: true });
            const after1 = mainState(A);
            if (after1.status !== before.status) after.push('--out case left the fixture dirty');
            const out2 = path.join(tmp, 'changed.json');
            const r2 = proveFinding('AUD-TX-001', {
                repo: A,
                runner: fakeRunner(),
                log: quiet().log,
                out: out2,
                duringRun: (_req, k) => {
                    if (k === 1) fs.writeFileSync(path.join(A, 'src', 'value.ts'), 'export const value = 9; // changed in the main checkout during the run\n');
                },
            });
            rec('an injected change to the main fixture checkout during the run exits 1 MAIN TREE CHANGED and writes no output', r2.code === 1 && r2.lines.some((l) => l.startsWith('MAIN TREE CHANGED')) && !fs.existsSync(out2), `${r2.code} ${r2.lines.join(' | ')}`);
            sh(A, ['checkout', '-q', '--', 'src/value.ts']);
        }
        // --pinned
        {
            const P = repoWith((dir, c) => {
                put(dir, 'test/unit/guard.test.ts', "it('guard holds', () => {});\n");
                c('test(24-06): pin test');
                put(dir, 'src/value.ts', 'export const value = 2; // fail-closed guard\n');
                c('behavior(24-06): fail-closed guard\n\nContainment, no finding.\n\nPinned-by: test/unit/guard.test.ts');
                put(dir, 'src/other.ts', 'export const other = 2;\n');
                c('behavior(24-06): a guard with no pin\n\nNo trailer.');
            });
            const pinnedSha = sh(P, ['rev-parse', 'HEAD~1']);
            const noPin = sh(P, ['rev-parse', 'HEAD']);
            const pinnedRunner: Runner = (req) => {
                const fixed = fs.readFileSync(path.join(req.cwd, 'src', 'value.ts'), 'utf8').includes('= 2');
                return {
                    exitCode: fixed ? 0 : 1,
                    report: { testResults: [{ name: path.join(req.cwd, 'test', 'unit', 'guard.test.ts'), status: fixed ? 'passed' : 'failed', assertionResults: [{ title: 'guard holds', status: fixed ? 'passed' : 'failed', failureMessages: fixed ? [] : ['AssertionError: the guard is gone'] }] }] },
                    wrapper: { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: 'vpu-fixture' },
                };
            };
            const pr = run('a --pinned commit whose named test fails RED and passes GREEN passes, and its record validates', P, () => provePinned(pinnedSha, { repo: P, runner: pinnedRunner, log: quiet().log }), (x) => x.code === 0 && validateProofRecord(x.record, buildProofFacts(P)).length === 0);
            void pr;
            run('a --pinned commit with no Pinned-by: line exits 2', P, () => provePinned(noPin, { repo: P, runner: pinnedRunner, log: quiet().log }), (x) => x.code === 2);
        }
        // The worktree and the main node_modules survive a throwing runner, an injected SIGINT and a link-following removal is caught
        {
            run('a throwing runner still removes the worktree (finally) and leaves the main tree, index and node_modules unchanged', A, () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'throw' }), log: quiet().log }), (x) => x.code === -1 || x.code === 1);
            let sig: (() => void) | undefined;
            const sigRunner = fakeRunner({ mode: 'sigint', sigint: () => sig?.() });
            const listenersBefore = process.listenerCount('SIGINT');
            run(
                'an injected SIGINT runs the same cleanup (worktree and link removed, sentinel unchanged)',
                A,
                () =>
                    proveFinding('AUD-TX-001', {
                        repo: A,
                        runner: (req) => {
                            const ls = process.listeners('SIGINT');
                            const handler = ls[ls.length - 1] as () => void;
                            // Call the registered SIGINT handler's cleanup without exiting the self-test.
                            sig = () => {
                                const realExit = process.exit;
                                (process as any).exit = () => undefined;
                                try {
                                    handler();
                                } finally {
                                    (process as any).exit = realExit;
                                }
                            };
                            return sigRunner(req);
                        },
                        log: quiet().log,
                    }),
                (x) => x.code === -1 || x.code === 1,
            );
            rec('the SIGINT handler is removed after the proof', process.listenerCount('SIGINT') === listenersBefore, `${process.listenerCount('SIGINT')} vs ${listenersBefore}`);
            const q = quiet();
            const follow = proveFinding('AUD-TX-001', {
                repo: A,
                runner: fakeRunner(),
                log: q.log,
                removeLink: (link) => {
                    // A removal that follows the link: it reaches the main checkout's node_modules.
                    fs.rmSync(path.join(link, 'vitest', 'package.json'), { force: true });
                    unlinkNodeModules(link);
                },
            });
            const caught = follow.code === 1 && follow.lines.some((l) => l.startsWith('MAIN NODE_MODULES CHANGED'));
            rec('a worktree removal that follows the node_modules link is caught: MAIN NODE_MODULES CHANGED, exit 1 (the guard is checked, not assumed)', caught, `${follow.code} ${follow.lines.join(' | ')}`);
            put(A, SENTINEL_REL, SENT);
        }
        rec('after every case the main fixture checkout\'s status and index are unchanged, no csb-proof- worktree remains and the node_modules sentinel is intact', after.length === 0, after.join(' ; '));
    } catch (e) {
        rec('self-test crashed', false, e instanceof Error ? e.stack ?? e.message : String(e));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const [label, ok, detail] of results) console.log(`revert-proof self-test: ${ok ? 'PASS' : 'FAIL'} — ${label}${ok ? '' : ` (${detail})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`revert-proof self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (require.main === module) {
    try {
        process.exitCode = cli(process.argv.slice(2));
    } catch (e) {
        if (e instanceof UsageError) {
            console.error(`revert-proof: ${e.message}`);
            process.exitCode = 2;
        } else if (e instanceof NoFixCommit) {
            process.exitCode = 3;
        } else if (e instanceof ProofFail) {
            console.error(`revert-proof: PROOF FAILED: ${e.message}`);
            process.exitCode = 1;
        } else {
            console.error(`revert-proof: crash: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
            process.exitCode = 2;
        }
    }
}
