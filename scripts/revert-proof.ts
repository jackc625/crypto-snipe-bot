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
// The chain AC-14 is judged on follows merged branches (plan 25-01). Since the PR #4 merge (fa85a230)
// the Phase 24 commits sit on a merge's second parent, so a plain first-parent listing of
// <frozen_at_sha>..HEAD skipped them all. The chain is the first-parent chain with each merge preceded by
// its merged branch's own first-parent commits in the range (mergeAwareChain). AC-14 is unchanged and is
// judged on the branch the fixes were made on: fix commits are consecutive only when nothing sat between
// them there; a commit, a merge, or the junction onto a first parent the branch was not based on still
// separates them. The frozen_at_sha anchor is unchanged.
//
// The late-flip rule (D-61; 24-FIX-PROTOCOL.md section 3 "How the proof works"): when an earlier
// commit A's code fixed finding B and the per-task flip gate found it after A stopped being HEAD,
// a follow-up commit F converts B's test, records B, carries "Fixes: B" and one trailer line
// "Fix-code-in: <full 40-character sha of A>" per code commit. A must be a non-merge commit of
// <frozen_at_sha>..F that changes a src/, scripts/ or dashboard/ file, and must not be F or any
// other of B's own fix commits; anything else is refused (FIX-CODE-IN REFUSED, exit 1), and so is a
// malformed Fix-code-in line, or a Fix-code-in line on a commit with no Fixes: line that changes
// B's fixedBug calls. B's own fix commits stay consecutive. The reversal at L is then B's own
// src/scripts/dashboard diff (possibly empty) followed by each named code commit's diff A^..A,
// newest first; a reversal that does not apply cleanly at L fails the proof (no fallback). The
// record lists the code commits in codeCommits, and validateProofRecord re-judges them the same way.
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
//   revert-proof.ts --smoke <test file> [--at <sha>]
//       Plan 24-02 Task 7 (research assumption A7): a fresh detached worktree at HEAD with the
//       junctioned node_modules (the proof's own code path), the file run once GREEN-only through the
//       main checkout's wrapper, the worktree removed the proof's way (link first, sentinel checked,
//       "MAIN NODE_MODULES OK"); exits with the run's status. Proves Vitest and the rails run in a
//       worktree without any fix commit. --at <sha> (D-61) runs the file as committed at that
//       commit instead of HEAD, the same way; each failed test prints "SMOKE FAILED <test>: <first
//       message line>" (the late-flip step: a knownBug of B that fails with "B now behaves
//       correctly" or "B looks fixed" at a commit means that commit's code flipped it).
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
// Usage (Node 26 or newer by absolute path, .nvmrc; never `nvm use`):
//   N26=/c/Users/jackc/AppData/Local/nvm/v$(cat .nvmrc)
//   PATH="$N26:$PATH" node scripts/revert-proof.ts AUD-TX-001 --out <file>
//   PATH="$N26:$PATH" node scripts/revert-proof.ts --pinned <sha> --out <file>
//   PATH="$N26:$PATH" node scripts/revert-proof.ts --validate <file> --id AUD-TX-001
//   PATH="$N26:$PATH" node scripts/revert-proof.ts --self-test
//
// Exit codes:
//   0  proof passed (or --validate: the record is valid; --self-test: every case behaved)
//   1  proof failed (RED or GREEN wrong, a reversal that does not apply, non-consecutive fix commits,
//      claims sharing a test, FIX-CODE-IN REFUSED, MAIN TREE CHANGED, MAIN NODE_MODULES CHANGED), or
//      an invalid record
//   2  usage or git error (wrong Node, shallow clone, bad arguments, a pinned commit with no Pinned-by:)
//   3  no fix commit: no commit in the range carries "Fixes: <ID>" (AC-13); never a passing proof
//
// It never reads .env and never opens data/ (the wrapper only hashes it as raw bytes).

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { createHash, randomBytes } from 'crypto';
import { CITED_ID_RE } from './check-commit-taxonomy.ts';
import { scanFixedBugSource, type FixedBugCall } from '../.planning/audit/tools/fixed-bug-scan.ts';
import { must } from './lib/must.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const POPULATION_REL = '.planning/audit/inputs/phase24-population.json';
/** The main checkout file whose bytes prove its node_modules survived a proof worktree's removal. */
export const SENTINEL_REL = 'node_modules/vitest/package.json';
/** The folders a fix lives in (SPEC R2): only these are reversed, never test/ or .planning/. */
export const REVERSED_DIRS = ['src', 'scripts', 'dashboard'];
const WORKTREE_PREFIX = 'csb-proof-';
const ID_ONE = new RegExp(`^${CITED_ID_RE.source}$`);
const FIXES_LINE_RE = /^Fixes: (\S+)\s*$/;
const PINNED_LINE_RE = /^Pinned-by: (\S+)\s*$/;
/** D-61 late-flip trailer, exactly: `Fix-code-in: <full 40-character lowercase sha>`. */
const FIX_CODE_IN_RE = /^Fix-code-in: ([0-9a-f]{40})\s*$/;
/** Any line shaped like a Fix-code-in trailer (any case or spacing): one that is not exact is refused, never ignored. */
const FIX_CODE_IN_ANY_RE = /^\s*fix-code-in\s*:/i;
const SCAN_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

class UsageError extends Error {}
class ProofFail extends Error {}
class NoFixCommit extends Error {}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A field of a parsed JSON value; undefined when the value is not an object (reports and records are untrusted JSON). */
const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);
/** The value as an array, or undefined when it is not one. */
const asArray = (v: unknown): unknown[] | undefined => (Array.isArray(v) ? (v as unknown[]) : undefined);
/** String() of an untrusted JSON value (an object prints its default text, as before). */
const jsonText = (v: unknown): string => String(v);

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
    if (r.error) throw new UsageError(`git ${String(args[0])} could not run: ${r.error.message}`);
    return { status: r.status ?? -1, stdout: mayBeMissing(r.stdout) ?? Buffer.alloc(0), stderr: (mayBeMissing(r.stderr) ?? Buffer.alloc(0)).toString('utf8') };
}

function git(cwd: string, args: string[]): string {
    const r = gitRaw(cwd, args);
    if (r.status !== 0) throw new UsageError(`git ${args.slice(0, 2).join(' ')} failed (exit ${r.status}): ${r.stderr.trim()}`);
    return r.stdout.toString('utf8');
}

const lines = (s: string) =>
    s
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);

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

/** The D-61 Fix-code-in lines of a body: the named SHAs, and every Fix-code-in-shaped line that is not exact. */
export function fixCodeInOf(body: string): { shas: string[]; malformed: string[] } {
    const shas: string[] = [];
    const malformed: string[] = [];
    for (const l of body.split(/\r?\n/)) {
        if (!FIX_CODE_IN_ANY_RE.test(l)) continue;
        const m = FIX_CODE_IN_RE.exec(l);
        if (m) shas.push(must(m[1], 'the Fix-code-in SHA'));
        else malformed.push(l.trim());
    }
    return { shas, malformed };
}

const isCodePath = (p: string) => REVERSED_DIRS.some((d) => norm(p).startsWith(`${d}/`));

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

export function classifyRun(report: unknown, o: ClassifyOptions): RunClass {
    const c: RunClass = { total: 0, failed: 0, passed: 0, skipped: 0, labelledClaims: [], unlabelledFailures: [], fileErrors: [] };
    const testResults = isObj(report) ? asArray(report.testResults) : undefined;
    if (testResults === undefined) {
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
    for (const f of testResults) {
        const file = jsonText(field(f, 'name') ?? '(unnamed file)');
        const results = asArray(field(f, 'assertionResults')) ?? [];
        if (field(f, 'status') === 'failed' && !results.some((a) => field(a, 'status') === 'failed')) {
            const m = `file failed to load: ${norm(file)}: ${must(jsonText(field(f, 'message') ?? '').split(/\r?\n/)[0], 'the first line of the file message')}`;
            c.fileErrors.push(m);
            c.unlabelledFailures.push(m);
        }
        for (const a of results) {
            const title = jsonText(field(a, 'title') ?? '');
            const msg = (asArray(field(a, 'failureMessages')) ?? []).join('\n');
            const status = field(a, 'status');
            const kept = inFiles(file) && selected(title);
            if (!kept) {
                // Outside the selection: ignored unless it failed (a failure anywhere is never silent).
                if (status === 'failed')
                    c.unlabelledFailures.push(`failure outside the selected tests: ${title}: ${must(msg.split(/\r?\n/)[0], 'the first message line')}`);
                continue;
            }
            seen.add(title);
            c.total++;
            if (status === 'passed') c.passed++;
            else if (status === 'failed') {
                c.failed++;
                const claim = labelOf(msg);
                if (claim) c.labelledClaims.push(claim);
                else if (o.id !== null)
                    c.unlabelledFailures.push(`${title}: ${must(msg.split(/\r?\n/)[0], 'the first message line') || 'failed with no message'}`);
            } else {
                c.skipped++;
                c.unlabelledFailures.push(`selected test did not run: ${title} (${jsonText(status)})`);
            }
        }
    }
    if (o.selectedTitles)
        for (const t of o.selectedTitles) if (!seen.has(t)) c.unlabelledFailures.push(`selected test did not run: ${t} (absent from the report)`);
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

/**
 * Plan 25-01: a ProofFacts.firstParent entry that is not a commit. It stands where a merged branch that
 * was not based on its merge's first parent begins, followed by that merge's full SHA, so the commit
 * before it and the branch's first commit are never adjacent (consecutiveProblem reports it as
 * "separated by the merge base of <merge>").
 */
export const MERGE_BASE_JUNCTION = 'merge-base-junction:';

/** What validateProofRecord needs from a repository (a thin git adapter builds it; the self-tests inject their own). */
export interface ProofFacts {
    frozenAtSha: string;
    headSha: string;
    /**
     * The AC-14 chain of <frozen>..HEAD, oldest first (mergeAwareChain): the first-parent commits, each
     * merge preceded by its merged branch's own first-parent commits in the range (plan 25-01, since the
     * PR #4 merge). It may hold MERGE_BASE_JUNCTION entries, which are not commits.
     */
    firstParent: string[];
    /** Every non-merge commit of the range -> its full message body. */
    bodies: Map<string, string>;
    /** True when `a` is an ancestor of (or equal to) `b`. */
    isAncestor: (a: string, b: string) => boolean;
    /** A file's bytes at a commit, or null when absent. */
    fileAt: (sha: string, rel: string) => Buffer | null;
    /** The test files at a commit that contain the text "fixedBug(". */
    fixedBugFilesAt: (sha: string) => string[];
    /** Repo-relative paths a non-merge commit changes against its parent (D-61: a Fix-code-in commit must change code). */
    changedPathsOf: (sha: string) => string[];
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

/** First-parent order (commits off the first-parent chain last, then by SHA). */
function byFirstParent(facts: Pick<ProofFacts, 'firstParent'>): (a: string, b: string) => number {
    const order = (s: string) => {
        const i = facts.firstParent.indexOf(s);
        return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return (a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * D-61 late-flip rule: the code commits the Fix-code-in lines of `id`'s fix commits name, in
 * first-parent order, and every refusal (a malformed line; a named commit that is outside
 * <frozen_at_sha>..HEAD, a merge, not before the commit that names it, the naming commit itself or
 * another of `id`'s own fix commits, or a commit that changes no src/, scripts/ or dashboard/ file).
 */
export function codeCommitsFor(facts: ProofFacts, id: string, fixCommits: string[] = fixCommitsFor(facts, id)): { commits: string[]; problems: string[] } {
    const problems: string[] = [];
    const named = new Set<string>();
    const own = new Set(fixCommits);
    const frozen7 = facts.frozenAtSha.slice(0, 7);
    for (const carrier of fixCommits) {
        const c7 = carrier.slice(0, 7);
        const { shas, malformed } = fixCodeInOf(facts.bodies.get(carrier) ?? '');
        for (const m of malformed)
            problems.push(`${c7} has a malformed Fix-code-in line ${JSON.stringify(m)}; it must read "Fix-code-in: <full 40-character sha>"`);
        for (const a of shas) {
            const at = `${c7} Fix-code-in: ${a.slice(0, 7)}`;
            if (a === carrier) problems.push(`${at} names the commit itself; it names the earlier commit whose code fixed ${id}`);
            else if (own.has(a))
                problems.push(`${at} names another of ${id}'s own fix commits (they are reversed already); it names an earlier commit without "Fixes: ${id}"`);
            else if (!facts.bodies.has(a)) {
                const inRange = facts.isAncestor(a, facts.headSha) && !facts.isAncestor(a, facts.frozenAtSha);
                problems.push(inRange ? `${at} names a merge commit; it must name a non-merge commit` : `${at} names a commit outside ${frozen7}..HEAD`);
            } else if (!facts.isAncestor(a, carrier)) problems.push(`${at} names a commit that is not before ${c7} (outside ${frozen7}..${c7})`);
            else if (!facts.changedPathsOf(a).some(isCodePath)) problems.push(`${at} names a commit that changes no src/, scripts/ or dashboard/ file`);
            else named.add(a);
        }
    }
    return { commits: [...named].sort(byFirstParent(facts)), problems };
}

/**
 * D-61: a Fix-code-in line on a commit with no Fixes: line is refused for every finding whose
 * fixedBug calls that commit changes (it converted the test without naming the finding it closes).
 */
export function orphanFixCodeInProblems(facts: ProofFacts, id: string): string[] {
    const out: string[] = [];
    const callsOf = (rev: string, rel: string) => {
        const b = facts.fileAt(rev, rel);
        if (!b) return '[]';
        return JSON.stringify(
            scanFixedBugSource(rel, b.toString('utf8'))
                .calls.filter((c: FixedBugCall) => c.id === id)
                .map((c: FixedBugCall) => [c.claim, c.test?.title ?? null, c.correctSha256, c.actualSha256]),
        );
    };
    for (const [sha, body] of facts.bodies) {
        if (!body.split(/\r?\n/).some((l) => FIX_CODE_IN_ANY_RE.test(l)) || fixesOf(body).length) continue;
        const touched = facts
            .changedPathsOf(sha)
            .map(norm)
            .filter((p) => p.startsWith('test/') && SCAN_EXT.test(p) && callsOf(sha, p) !== callsOf(`${sha}^`, p));
        if (touched.length)
            out.push(
                `${sha.slice(0, 7)} carries a Fix-code-in line but no Fixes: line, and it changes ${id}'s fixedBug calls in ${touched.join(', ')}; the commit that converts ${id}'s test names it with "Fixes: ${id}" (D-61)`,
            );
    }
    return out;
}

/** Empty when the fix commits sit at consecutive first-parent positions; else the separating commit. */
export function consecutiveProblem(facts: ProofFacts, commits: string[]): string | null {
    const pos = commits.map((s) => facts.firstParent.indexOf(s));
    if (pos.some((p) => p < 0))
        return `${commits
            .filter((_, i) => must(pos[i], `the position of fix commit #${i}`) < 0)
            .map((s) => s.slice(0, 7))
            .join(', ')} not on the first-parent chain`;
    for (let i = 1; i < pos.length; i++) {
        const prev = must(pos[i - 1], `the position of fix commit #${i - 1}`);
        if (must(pos[i], `the position of fix commit #${i}`) !== prev + 1) {
            const between = must(facts.firstParent[prev + 1], `the chain entry after position ${prev}`);
            if (between.startsWith(MERGE_BASE_JUNCTION))
                return `separated by the merge base of ${between.slice(MERGE_BASE_JUNCTION.length, MERGE_BASE_JUNCTION.length + 7)}`;
            const subject = must((facts.bodies.get(between) ?? '').split(/\r?\n/)[0], 'the subject line');
            return `separated by ${between.slice(0, 7)} ${subject}`;
        }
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
export function claimsAt(
    facts: Pick<ProofFacts, 'fileAt' | 'fixedBugFilesAt'>,
    sha: string,
    id: string,
): { claims: SelectedClaim[]; shared: { file: string; title: string | null; count: number }[]; files: string[]; computedTitle: boolean } {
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
            // A call with a computed title, or (plan 24-17) one in a helper function outside any it/test
            // call (its test cannot be named statically; the helper runs once per calling test), selects
            // the whole file, as the scanner's contract states for an unknown title. Before this, a call
            // outside any test crashed the proof (titlePattern read a null title).
            if (!c.test || c.test.title === null) computedTitle = true;
            if (c.test && c.test.title !== null && /%[sdifjoO#%]|\$\w/.test(c.test.title)) computedTitle = true;
            claims.push({ claim: c.claim, file: rel, testTitle: c.test?.title ?? null, correctSha256: c.correctSha256, actualSha256: c.actualSha256 });
        }
        for (const t of scan.tests.values())
            if (t.calls.length > 1 && t.calls.some((c) => c.id === id)) shared.push({ file: rel, title: t.test.title, count: t.calls.length });
    }
    claims.sort((a, b) => (a.claim < b.claim ? -1 : a.claim > b.claim ? 1 : 0));
    return { claims, shared, files: [...files].sort(), computedTitle };
}

const wrapperClean = (w: unknown) => isObj(w) && w.verdict === 'untouched' && w.ledgerOk === true && w.nonLoopbackAllowed === 0 && w.telegramAllowed === 0;
const isIso = (s: unknown): s is string => typeof s === 'string' && !Number.isNaN(Date.parse(s));

/**
 * Judges a proof record's CONTENTS, never its path (review L61@0b6e6a0). Returns the failures
 * (empty = valid). `expectId` (optional) is the finding the caller expects.
 */
export function validateProofRecord(record: unknown, facts: ProofFacts, expectId?: string): string[] {
    const out: string[] = [];
    if (!isObj(record)) return ['the record is not a JSON object'];
    const kind = record.kind;
    if (expectId !== undefined && record.id !== expectId) out.push(`id ${JSON.stringify(record.id)} is not the expected ${expectId}`);
    if (!isIso(record.startedAt) || !isIso(record.finishedAt) || Date.parse(record.finishedAt) < Date.parse(record.startedAt))
        out.push('startedAt/finishedAt must be ISO times with finishedAt >= startedAt');
    if (!isStr(record.head) || !facts.isAncestor(record.head, facts.headSha))
        out.push(`head ${JSON.stringify(record.head)} is not HEAD or an ancestor of HEAD`);
    const runChecks = (side: 'red' | 'green', want: (r: Record<string, unknown>, i: number) => string[]) => {
        const runs = asArray(record[side]);
        if (runs === undefined || runs.length !== 2) {
            out.push(`${side} must hold exactly two runs (AC-10)`);
            return;
        }
        runs.forEach((r, i) => {
            if (!isObj(r)) return out.push(`${side}[${i}] is not a run record`);
            if (!wrapperClean(r.wrapper))
                out.push(
                    `${side}[${i}] wrapper verdict is not clean (needs untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0): ${JSON.stringify(r.wrapper)}`,
                );
            for (const p of want(r, i)) out.push(`${side}[${i}] ${p}`);
        });
    };
    const hashesAt = (sha: string, files: unknown, map: unknown) => {
        if (!Array.isArray(files) || !files.length) return out.push("testFiles must list the proof's test files");
        if (!isObj(map)) return out.push('testFileSha256 must map each test file to its sha256');
        for (const f of files as string[]) {
            const b = facts.fileAt(sha, f);
            if (!b) out.push(`test file ${f} does not exist at ${sha.slice(0, 7)}`);
            else if (map[f] !== sha256(b)) out.push(`testFileSha256 of ${f} does not match its bytes at ${sha.slice(0, 7)} (a tampered or stale record)`);
        }
        const extra = Object.keys(map).filter((k) => !(files as string[]).includes(k));
        if (extra.length) out.push(`testFileSha256 names files outside testFiles: ${extra.join(', ')}`);
    };
    if (kind === 'finding') {
        const id = String(record.id);
        if (!ID_ONE.test(id)) out.push(`id ${JSON.stringify(record.id)} is not a finding ID`);
        if (record.result !== 'pass') out.push(`result is ${JSON.stringify(record.result)}, not pass`);
        if (record.frozenAtSha !== facts.frozenAtSha)
            out.push(`frozenAtSha ${JSON.stringify(record.frozenAtSha)} is not the population's frozen_at_sha ${facts.frozenAtSha}`);
        const want = fixCommitsFor(facts, id);
        // Plan 24-22 (AUD-SCRIPTS-011, CR-18): a finding record proves a fix, so it needs at least one fix
        // commit in the range and a provedAt that is a full SHA; without them every proving check below is
        // skipped. With no fix commit proveFinding writes kind 'no-fix-commit', never 'finding'.
        if (!want.length)
            out.push(`no commit in ${facts.frozenAtSha.slice(0, 7)}..HEAD carries "Fixes: ${id}"; a finding record needs at least one fix commit (AC-13)`);
        if (!isStr(record.provedAt) || !/^[0-9a-f]{40}$/.test(record.provedAt))
            out.push(`provedAt ${JSON.stringify(record.provedAt)} must be the full SHA of the last fix commit`);
        if (JSON.stringify(record.fixCommits) !== JSON.stringify(want))
            out.push(
                `fixCommits ${JSON.stringify(record.fixCommits)} are not exactly the commits carrying "Fixes: ${id}" in the range, in first-parent order (${JSON.stringify(want)})`,
            );
        // D-61 late-flip rule: the code commits are re-derived from the trailers and re-judged; a record written before D-61 has none.
        for (const p of orphanFixCodeInProblems(facts, id)) out.push(`FIX-CODE-IN REFUSED: ${p}`);
        const late = codeCommitsFor(facts, id, want);
        for (const p of late.problems) out.push(`FIX-CODE-IN REFUSED: ${p}`);
        const recCode = record.codeCommits === undefined ? [] : record.codeCommits;
        if (JSON.stringify(recCode) !== JSON.stringify(late.commits))
            out.push(
                `codeCommits ${JSON.stringify(record.codeCommits ?? null)} are not exactly the commits the Fix-code-in lines of ${id}'s fix commits name, in first-parent order (${JSON.stringify(late.commits)}; D-61)`,
            );
        if (want.length) {
            const cp = consecutiveProblem(facts, want);
            if (cp) out.push(`the fix commits of ${id} are not consecutive: ${cp} (AC-14)`);
            const L = must(want[want.length - 1], 'the last fix commit');
            if (record.provedAt !== L) out.push(`provedAt ${JSON.stringify(record.provedAt)} is not the last fix commit ${L}`);
        }
        if (isStr(record.provedAt) && !facts.isAncestor(record.provedAt, facts.headSha)) out.push(`provedAt ${record.provedAt} is not an ancestor of HEAD`);
        if (isStr(record.provedAt) && /^[0-9a-f]{40}$/.test(record.provedAt)) {
            const at = claimsAt(facts, record.provedAt, id);
            const names = [...new Set(at.claims.map((c) => c.claim))].sort();
            const recClaims = asArray(record.claims);
            const recNames = recClaims ? [...recClaims].sort() : null;
            if (JSON.stringify(recNames) !== JSON.stringify(names))
                out.push(`claims ${JSON.stringify(record.claims)} are not the fixedBug claims of ${id} at provedAt (${JSON.stringify(names)})`);
            for (const s of at.shared)
                out.push(`CLAIMS SHARE A TEST at provedAt: ${s.file} > ${s.title ?? '(computed title)'} holds ${s.count} fixedBug calls`);
            const recFiles = asArray(record.testFiles);
            if (JSON.stringify(recFiles ? [...recFiles].sort() : null) !== JSON.stringify(at.files))
                out.push(
                    `testFiles ${JSON.stringify(record.testFiles)} are not the files holding ${id}'s fixedBug calls at provedAt (${JSON.stringify(at.files)})`,
                );
            hashesAt(record.provedAt, record.testFiles, record.testFileSha256);
            const asr = asArray(record.assertions) ?? [];
            if (asr.length !== at.claims.length) out.push(`assertions must hold one entry per claim (${asr.length} for ${at.claims.length} claims)`);
            for (const c of at.claims) {
                const a = asr.find((x): x is Record<string, unknown> => isObj(x) && x.claim === c.claim);
                if (!a) out.push(`assertions has no entry for claim ${c.claim}`);
                else if (a.file !== c.file || a.testTitle !== c.testTitle || a.correctSha256 !== c.correctSha256 || a.actualSha256 !== c.actualSha256)
                    out.push(`assertions entry for ${c.claim} does not match the fixedBug call at provedAt (file, test title, correct and actual hashes)`);
            }
            runChecks('red', (r) => {
                const p: string[] = [];
                if (r.exitCode === 0) p.push('exited 0 (a RED run must fail)');
                if (!Array.isArray(r.unlabelledFailures) || r.unlabelledFailures.length)
                    p.push(`has unlabelled failures (AC-09): ${JSON.stringify(r.unlabelledFailures)}`);
                const labelled = asArray(r.labelledClaims);
                for (const n of names) if (labelled === undefined || !labelled.includes(n)) p.push(`has no labelled failure for claim ${n}`);
                return p;
            });
        }
        runChecks('green', (r) => {
            const p: string[] = [];
            if (r.exitCode !== 0) p.push(`exited ${jsonText(r.exitCode)}`);
            if (r.failed !== 0) p.push(`failed ${jsonText(r.failed)}`);
            if (r.skipped !== 0) p.push(`skipped ${jsonText(r.skipped)}`);
            if (!Array.isArray(r.unlabelledFailures) || r.unlabelledFailures.length) p.push(`has failures: ${JSON.stringify(r.unlabelledFailures)}`);
            if (!(Number(r.total) > 0)) p.push('ran no selected test');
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
            const recPinned = asArray(record.pinnedBy);
            const recTestFiles = asArray(record.testFiles);
            if (JSON.stringify(pins) !== JSON.stringify(recPinned ? [...recPinned].sort() : null))
                out.push(`pinnedBy ${JSON.stringify(record.pinnedBy)} is not the commit's Pinned-by: list ${JSON.stringify(pins)}`);
            if (JSON.stringify(pins) !== JSON.stringify(recTestFiles ? [...recTestFiles].sort() : null))
                out.push(`testFiles ${JSON.stringify(record.testFiles)} are not the commit's Pinned-by: files`);
            hashesAt(sha, record.testFiles, record.testFileSha256);
        }
        if (record.result !== 'pass') out.push(`result is ${JSON.stringify(record.result)}, not pass`);
        runChecks('red', (r) => {
            const p: string[] = [];
            if (r.exitCode === 0) p.push('exited 0 (a RED run must fail)');
            if (!(Number(r.failed) >= 1)) p.push('failed no pinned test');
            if (!Array.isArray(r.fileErrors) || r.fileErrors.length) p.push(`has file-level errors: ${JSON.stringify(r.fileErrors)}`);
            return p;
        });
        runChecks('green', (r) => {
            const p: string[] = [];
            if (r.exitCode !== 0) p.push(`exited ${jsonText(r.exitCode)}`);
            if (r.failed !== 0 || r.skipped !== 0) p.push(`failed ${jsonText(r.failed)}, skipped ${jsonText(r.skipped)}`);
            if (!(Number(r.total) > 0)) p.push('ran no test');
            return p;
        });
    } else if (kind === 'no-fix-commit') {
        const id = String(record.id);
        if (!ID_ONE.test(id)) out.push(`id ${JSON.stringify(record.id)} is not a finding ID`);
        if (record.result !== 'no-fix-commit') out.push(`result is ${JSON.stringify(record.result)}, not no-fix-commit`);
        const fixes = fixCommitsFor(facts, id);
        if (fixes.length) out.push(`${id} has fix commits in the range (${fixes.map((s) => s.slice(0, 7)).join(', ')}); a no-fix-commit record does not stand`);
        for (const p of orphanFixCodeInProblems(facts, id)) out.push(`FIX-CODE-IN REFUSED: ${p}`);
    } else out.push(`kind ${JSON.stringify(kind)} is not finding, pinned or no-fix-commit`);
    return out;
}

/**
 * Plan 25-01: the AC-14 chain of <frozen>..HEAD, oldest first. The spine is the first-parent chain
 * (`rev-list --first-parent --reverse`). Immediately before each two-parent merge M on it come the merged
 * branch's own first-parent commits in the range (`rev-list --first-parent --reverse M^2 ^M^1 ^<frozen>`),
 * with merges inside that list expanded the same way (the outer first parents stay excluded). When
 * merge-base(M^1, M^2) is not M^1, the branch was not based on M's first parent, so a junction entry
 * (MERGE_BASE_JUNCTION + M) goes before the branch's commits and they never join the commit before them.
 * A linear range gives exactly the first-parent chain. An octopus merge is not expanded: its branches'
 * commits stay off the chain, which fails AC-14 by name instead of guessing an order.
 */
export function mergeAwareChain(repo: string, frozen: string): string[] {
    const parentsOf = new Map<string, string[]>();
    for (const l of lines(git(repo, ['rev-list', '--merges', '--parents', `${frozen}..HEAD`]))) {
        const [m, ...ps] = l.split(/\s+/);
        parentsOf.set(must(m, 'the merge SHA of a rev-list line'), ps);
    }
    const chain: string[] = [];
    const placed = new Set<string>();
    const walk = (tip: string, exclude: string[]) => {
        for (const sha of lines(git(repo, ['rev-list', '--first-parent', '--reverse', tip, ...exclude.map((e) => `^${e}`)]))) {
            if (placed.has(sha)) continue;
            const ps = parentsOf.get(sha);
            if (ps && ps.length === 2) {
                const p1 = must(ps[0], `the first parent of ${sha}`);
                const p2 = must(ps[1], `the second parent of ${sha}`);
                const base = gitRaw(repo, ['merge-base', p1, p2]);
                if (base.status !== 0 || base.stdout.toString('utf8').trim() !== p1) chain.push(`${MERGE_BASE_JUNCTION}${sha}`);
                walk(p2, [p1, ...exclude]);
            }
            placed.add(sha);
            chain.push(sha);
        }
    };
    walk('HEAD', [frozen]);
    return chain;
}

/** The real repository adapter for validateProofRecord, anchored at the population's frozen_at_sha. */
export function buildProofFacts(repo: string): ProofFacts {
    const popAbs = path.join(repo, ...POPULATION_REL.split('/'));
    let frozen = '';
    try {
        frozen = jsonText((JSON.parse(fs.readFileSync(popAbs, 'utf8')) as { frozen_at_sha?: unknown }).frozen_at_sha ?? '');
    } catch (e) {
        throw new UsageError(`cannot read frozen_at_sha from ${POPULATION_REL}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!/^[0-9a-f]{40}$/.test(frozen)) throw new UsageError(`${POPULATION_REL} frozen_at_sha is not a 40-hex SHA`);
    if (git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true')
        throw new UsageError('refusing a shallow clone: commit discovery needs the whole range');
    const headSha = git(repo, ['rev-parse', 'HEAD']).trim();
    const firstParent = mergeAwareChain(repo, frozen);
    const bodies = new Map<string, string>();
    for (const sha of lines(git(repo, ['rev-list', '--no-merges', '--reverse', `${frozen}..HEAD`])))
        bodies.set(sha, git(repo, ['log', '-1', '--format=%B', sha]).replace(/\r\n/g, '\n'));
    const cache = new Map<string, Buffer | null>();
    const changedCache = new Map<string, string[]>();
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
            const hit = cache.get(k);
            if (hit !== undefined) return hit;
            const r = gitRaw(repo, ['cat-file', 'blob', k]);
            const bytes = r.status === 0 ? r.stdout : null;
            cache.set(k, bytes);
            return bytes;
        },
        fixedBugFilesAt: (sha) => {
            const r = gitRaw(repo, ['grep', '-l', '--fixed-strings', 'fixedBug(', sha, '--', 'test']);
            if (r.status !== 0 && r.status !== 1) throw new UsageError(`git grep failed: ${r.stderr}`);
            return lines(r.stdout.toString('utf8'))
                .map((l) => l.slice(sha.length + 1))
                .filter((x) => SCAN_EXT.test(x))
                .sort();
        },
        changedPathsOf: (sha) => {
            const hit = changedCache.get(sha);
            if (hit !== undefined) return hit;
            if (!/^[0-9a-f]{40}$/.test(sha)) throw new UsageError(`changedPathsOf needs a full SHA, got ${JSON.stringify(sha)}`);
            const r = gitRaw(repo, ['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', '--root', sha]);
            if (r.status !== 0) throw new UsageError(`git diff-tree ${sha.slice(0, 7)} failed: ${r.stderr}`);
            const paths = r.stdout.toString('utf8').split('\0').filter(Boolean).sort();
            changedCache.set(sha, paths);
            return paths;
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
    let record: unknown;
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
    report: unknown;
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
        const vitestArgv = [
            'node',
            'node_modules/vitest/vitest.mjs',
            'run',
            ...projects.flatMap((p) => ['--project', p]),
            ...req.files,
            ...(req.pattern ? ['--testNamePattern', req.pattern] : []),
            '--reporter=json',
            `--outputFile=${reportPath}`,
        ];
        const args = [
            path.join(mainRepo, 'scripts', 'verify-prod-untouched.ts'),
            '--require-ledger',
            '--expect-projects',
            projects.join(','),
            '--',
            ...vitestArgv,
        ];
        const started = Date.now();
        const r = cp.spawnSync(process.execPath, args, {
            cwd: req.cwd,
            encoding: 'utf8',
            windowsHide: true,
            maxBuffer: 512 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (r.error) throw new UsageError(`the wrapped Vitest run could not start: ${r.error.message}`);
        const out = `${mayBeMissing(r.stdout) ?? ''}\n${mayBeMissing(r.stderr) ?? ''}`;
        const verdictLine = out.split(/\r?\n/).find((l) => l.startsWith('verify-prod-untouched: verdict: ')) ?? '';
        const runId = /\| run (vpu-[^ |]+)/.exec(verdictLine)?.[1] ?? null;
        const summary = /\| summary (.+)$/.exec(verdictLine)?.[1]?.trim() ?? null;
        let nl: number | null = null;
        let tg: number | null = null;
        if (summary && fs.existsSync(summary)) {
            try {
                const s: unknown = JSON.parse(fs.readFileSync(summary, 'utf8'));
                const nonLoopback = field(s, 'nonLoopbackAllowed');
                const telegram = field(s, 'telegramAllowed');
                nl = typeof nonLoopback === 'number' ? nonLoopback : null;
                tg = typeof telegram === 'number' ? telegram : null;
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
        let report: unknown = null;
        try {
            report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        } catch {
            report = null;
        } finally {
            fs.rmSync(reportPath, { force: true });
        }
        console.log(
            `revert-proof: ${req.label}: exit ${String(r.status)} in ${((Date.now() - started) / 1000).toFixed(1)} s; ${verdictLine || 'no wrapper verdict line'}`,
        );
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
    if (
        fs.existsSync(link) ||
        (() => {
            try {
                fs.lstatSync(link);
                return true;
            } catch {
                return false;
            }
        })()
    )
        throw new ProofFail(`the node_modules link ${link} still exists after its removal`);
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

/** A proof record as proveFinding, provePinned and the no-fix-commit path write it; each kind sets its own fields. */
export interface ProofRecord {
    kind: string;
    result: string;
    provedAt?: string;
    fixCommits?: string[];
    red?: RunRecord[];
    [key: string]: unknown;
}

export interface ProofOutcome {
    code: number;
    record?: ProofRecord | null;
    lines: string[];
}

/** Escaped titles joined with |, anchored at the end of Vitest's full name (suite names and title joined with spaces). */
export function titlePattern(titles: string[]): string {
    const esc = titles.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return `(?:^| )(?:${esc.join('|')})$`;
}

function runTwice(
    o: ProofOptions,
    cwd: string,
    files: string[],
    pattern: string | null,
    side: string,
    cls: ClassifyOptions,
    counter: { n: number },
): RunRecord[] {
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

function writeOut(out: string | undefined, record: unknown): void {
    if (!out) return;
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
}

/**
 * Shared shell of both proofs: the sentinel and main-tree state before, the worktree (or in-place
 * checkout) in finally and on SIGINT, then the sentinel and main-tree checks, then --out.
 */
function inCheckout(
    o: ProofOptions,
    sha: string,
    tag: string,
    body: (cwd: string, apply: () => void, restore: () => void) => { ok: boolean; record: ProofRecord | null },
): ProofOutcome {
    const log =
        o.log ??
        ((l: string) => {
            console.log(l);
        });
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
    let result: { ok: boolean; record: ProofRecord | null } | null = null;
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
        say("MAIN TREE CHANGED: the main checkout's git status or index differs from its state at the start; no output written");
        return { code: 1, lines: out };
    }
    if (failure) {
        if (failure instanceof UsageError) throw failure;
        say(`PROOF FAILED: ${failure instanceof Error ? failure.message : jsonText(failure)}`);
        if (failure instanceof ProofFail) return { code: 1, lines: out };
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows the caught value unchanged; the CLI reports it as a crash
        throw failure;
    }
    const done = must(result, 'the proof body result');
    writeOut(o.out, done.record);
    return { code: done.ok ? 0 : 1, record: done.record, lines: out };
}

/** Facts for the proof's own commit discovery (the same adapter the validator uses). */
function discover(repo: string): ProofFacts {
    return buildProofFacts(repo);
}

export function proveFinding(id: string, o: ProofOptions): ProofOutcome {
    if (!ID_ONE.test(id) || !id.startsWith('AUD-')) throw new UsageError(`${id} is not a finding ID (AUD-<AREA>-<NNN>)`);
    const startedAt = new Date().toISOString();
    const facts = discover(o.repo);
    const refuse = (problems: string[]): ProofOutcome => {
        const ls = problems.map((p) => `FIX-CODE-IN REFUSED ${id}: ${p}`);
        for (const l of ls) (o.log ?? console.log)(l);
        return { code: 1, lines: ls };
    };
    const orphans = orphanFixCodeInProblems(facts, id);
    if (orphans.length) return refuse(orphans);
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
    const late = codeCommitsFor(facts, id, fixCommits);
    if (late.problems.length) return refuse(late.problems);
    const F = must(fixCommits[0], 'the first fix commit');
    const L = must(fixCommits[fixCommits.length - 1], 'the last fix commit');
    const patch = gitRaw(o.repo, ['diff', '--binary', `${F}^`, L, '--', ...REVERSED_DIRS]);
    if (patch.status !== 0) throw new UsageError(`git diff ${F.slice(0, 7)}^ ${L.slice(0, 7)} failed: ${patch.stderr}`);
    if (!patch.stdout.length && !late.commits.length) {
        const l = `FIX COMMITS CHANGE NO src/scripts/dashboard FILE ${id}`;
        (o.log ?? console.log)(l);
        return { code: 1, lines: [l] };
    }
    // The reversals, applied in this order at L: the finding's own fix diff (when it has one), then
    // each D-61 code commit's own diff A^..A, newest first, so each undoes onto the tree it produced.
    const reversals: { label: string; patch: Buffer; paths: string[] }[] = [];
    if (patch.stdout.length)
        reversals.push({ label: `${id}'s fix`, patch: patch.stdout, paths: lines(git(o.repo, ['diff', '--name-only', `${F}^`, L, '--', ...REVERSED_DIRS])) });
    for (const a of [...late.commits].reverse()) {
        const p = gitRaw(o.repo, ['diff', '--binary', `${a}^`, a, '--', ...REVERSED_DIRS]);
        if (p.status !== 0) throw new UsageError(`git diff ${a.slice(0, 7)}^ ${a.slice(0, 7)} failed: ${p.stderr}`);
        if (!p.stdout.length) return refuse([`${a.slice(0, 7)} changes no src/, scripts/ or dashboard/ file`]);
        reversals.push({
            label: `the code commit ${a.slice(0, 7)} that Fix-code-in names for ${id} (D-61, no fallback)`,
            patch: p.stdout,
            paths: lines(git(o.repo, ['diff', '--name-only', `${a}^`, a, '--', ...REVERSED_DIRS])),
        });
    }
    const revertedPaths = [...new Set(reversals.flatMap((r) => r.paths))].sort();
    if (late.commits.length)
        (o.log ?? console.log)(
            `LATE FLIP ${id}: the code of ${late.commits.map((s) => s.slice(0, 7)).join(', ')} is reversed with ${id}'s own fix commits at ${L.slice(0, 7)} (D-61)`,
        );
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
    for (const f of at.files) testFileSha256[f] = sha256(must(facts.fileAt(L, f), `${f} at ${L.slice(0, 7)}`));
    const patchFiles = reversals.map((r, k) => {
        const file = path.join(os.tmpdir(), `csb-proof-patch-${process.pid}-${randomBytes(4).toString('hex')}-${k}.diff`);
        fs.writeFileSync(file, r.patch);
        return file;
    });
    const cls: ClassifyOptions = { id, claims: claimNames, selectedTitles: titles, files: at.files };
    try {
        return inCheckout(o, L, id, (cwd, _apply, restore) => {
            o.beforeApply?.(cwd);
            reversals.forEach((r, k) => {
                const patchFile = must(patchFiles[k], `the patch file of reversal #${k}`);
                const check = gitRaw(cwd, ['apply', '-R', '--check', patchFile]);
                if (check.status !== 0)
                    throw new ProofFail(`the reversal of ${r.label} does not apply cleanly at ${L.slice(0, 7)} (AC-11): ${check.stderr.trim()}`);
                git(cwd, ['apply', '-R', patchFile]);
            });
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
                codeCommits: late.commits,
                provedAt: L,
                revertedPaths,
                testFiles: at.files,
                testFileSha256,
                tests: titles ?? at.files.map((f) => `${f} (whole file)`),
                claims: claimNames,
                assertions: at.claims.map((c) => ({
                    claim: c.claim,
                    file: c.file,
                    testTitle: c.testTitle,
                    correctSha256: c.correctSha256,
                    actualSha256: c.actualSha256,
                })),
                red,
                green,
                result: ok ? 'pass' : 'fail',
                startedAt,
                finishedAt: new Date().toISOString(),
            };
            const say = o.log ?? console.log;
            red.forEach((r, i) => {
                say(`RED run ${i + 1}: exit ${r.exitCode}, labelled ${JSON.stringify(r.labelledClaims)}, unlabelled ${JSON.stringify(r.unlabelledFailures)}`);
            });
            green.forEach((r, i) => {
                say(`GREEN run ${i + 1}: exit ${r.exitCode}, passed ${r.passed}/${r.total}, failed ${r.failed}, skipped ${r.skipped}`);
            });
            say(`PROOF ${ok ? 'PASS' : 'FAIL'} ${id} provedAt=${L}`);
            return { ok, record };
        });
    } finally {
        for (const f of patchFiles) fs.rmSync(f, { force: true });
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
            const ok =
                red.every((r) => r.exitCode !== 0 && r.failed >= 1 && r.fileErrors.length === 0 && wrapperClean(r.wrapper)) &&
                green.every((r) => r.exitCode === 0 && r.failed === 0 && r.skipped === 0 && r.total > 0 && wrapperClean(r.wrapper));
            const record = {
                kind: 'pinned',
                commit: sha,
                head: facts.headSha,
                pinnedBy: pins,
                testFiles: pins,
                testFileSha256,
                red,
                green,
                result: ok ? 'pass' : 'fail',
                startedAt,
                finishedAt: new Date().toISOString(),
            };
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

/**
 * `at` (D-61, optional): a commit to run the file at instead of HEAD, in the same fresh worktree
 * (the late-flip step: run B's own test file at each of the task's fix commits to find the one
 * whose code flipped it). Every failed test's first message line is printed (SMOKE FAILED ...).
 */
export function smoke(file: string, o: ProofOptions, at?: string): ProofOutcome {
    const rel = norm(file).replace(/^\.\//, '');
    if (!/^test\/realpath\/.+\.test\.ts$/.test(rel)) throw new UsageError(`--smoke needs a realpath test file (test/realpath/**/*.test.ts), got ${file}`);
    let head: string;
    if (at === undefined) head = git(o.repo, ['rev-parse', 'HEAD']).trim();
    else {
        const v = gitRaw(o.repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${at}^{commit}`]);
        head = v.stdout.toString('utf8').trim();
        if (v.status !== 0 || !/^[0-9a-f]{40}$/.test(head)) throw new UsageError(`--at ${JSON.stringify(at)} names no commit`);
    }
    if (gitRaw(o.repo, ['cat-file', '-e', `${head}:${rel}`]).status !== 0)
        throw new UsageError(`${rel} is not committed at ${at === undefined ? 'HEAD ' : ''}${head.slice(0, 7)}`);
    const started = Date.now();
    return inCheckout(o, head, 'smoke', (cwd) => {
        const r = o.runner({ cwd, files: [rel], pattern: null, label: 'SMOKE' });
        const c = classifyRun(r.report, { id: null, claims: [], selectedTitles: null, files: [rel] });
        const ok = r.exitCode === 0 && c.total > 0 && c.failed === 0 && c.fileErrors.length === 0 && wrapperClean(r.wrapper);
        const say = o.log ?? console.log;
        for (const f of asArray(field(r.report, 'testResults')) ?? [])
            for (const a of asArray(field(f, 'assertionResults')) ?? [])
                if (field(a, 'status') === 'failed')
                    say(
                        `SMOKE FAILED ${jsonText(field(a, 'fullName') ?? field(a, 'title') ?? '')}: ${must((asArray(field(a, 'failureMessages')) ?? []).join('\n').split(/\r?\n/)[0], 'the first failure line')}`,
                    );
        for (const e of c.fileErrors) say(`SMOKE FAILED ${e}`);
        say(
            `SMOKE ${ok ? 'OK' : 'FAIL'} ${rel} at ${head.slice(0, 7)}: exit ${r.exitCode}, ${c.passed}/${c.total} passed, ${c.failed} failed, ${c.skipped} skipped, wrapper ${JSON.stringify(r.wrapper)}, ${((Date.now() - started) / 1000).toFixed(1)} s including the worktree`,
        );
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
        const rawStatuses = (rep: unknown): string[] =>
            (asArray(field(rep, 'testResults')) ?? [])
                .flatMap((f) => (asArray(field(f, 'assertionResults')) ?? []).map((a) => `${jsonText(field(a, 'title'))}=${jsonText(field(a, 'status'))}`))
                .sort();
        const redUnselectedSkipped = rawStatuses(red.report)
            .filter((x: string) => !x.startsWith(`${CLASSIFY_RED}=`))
            .every((x: string) => x.endsWith('=skipped'));
        const redOkNow =
            red.exitCode !== 0 &&
            JSON.stringify(rc.labelledClaims) === '["classify-red"]' &&
            rc.unlabelledFailures.length === 0 &&
            rc.total === 1 &&
            rc.failed === 1 &&
            redUnselectedSkipped &&
            wrapperClean(red.wrapper);
        const greenOkNow =
            green.exitCode === 0 &&
            gc.total === 1 &&
            gc.passed === 1 &&
            gc.failed === 0 &&
            gc.skipped === 0 &&
            gc.unlabelledFailures.length === 0 &&
            wrapperClean(green.wrapper);
        say(`CLASSIFY red: exit ${red.exitCode}, raw ${JSON.stringify(rawStatuses(red.report))}, classified ${JSON.stringify(rc)}`);
        say(`CLASSIFY green: exit ${green.exitCode}, raw ${JSON.stringify(rawStatuses(green.report))}, classified ${JSON.stringify(gc)}`);
        say(
            redOkNow && greenOkNow
                ? 'CLASSIFY OK red=labelled green=clean'
                : `CLASSIFY MISMATCH red=${redOkNow ? 'labelled' : 'WRONG'} green=${greenOkNow ? 'clean' : 'WRONG'}`,
        );
        return { ok: redOkNow && greenOkNow, record: null };
    });
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function cli(argv: string[]): number {
    const usage =
        'usage: revert-proof.ts <ID> [--out <file>] [--in-place] | --pinned <sha> [--out <file>] | --validate <file> [--id <ID>] | --smoke <test file> [--at <sha>] | --classify-check | --self-test';
    if (argv.length === 1 && argv[0] === '--self-test') return selfTest();
    if (argv.length === 2 && argv[0] === '--smoke') return smoke(must(argv[1], 'the --smoke file'), { repo: REPO_ROOT, runner: realRunner(REPO_ROOT) }).code;
    if (argv.length === 4 && argv[0] === '--smoke' && argv[2] === '--at')
        return smoke(must(argv[1], 'the --smoke file'), { repo: REPO_ROOT, runner: realRunner(REPO_ROOT) }, must(argv[3], 'the --at commit')).code;
    if (argv.length === 1 && argv[0] === '--classify-check') return classifyCheck({ repo: REPO_ROOT, runner: realRunner(REPO_ROOT) }).code;
    const flags: Record<string, string | boolean> = {};
    const pos: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const a = must(argv[i], `argument #${i}`);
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
        const record: unknown = JSON.parse(fs.readFileSync(flags.validate, 'utf8'));
        const problems = validateProofRecord(record, buildProofFacts(REPO_ROOT), typeof flags.id === 'string' ? flags.id : undefined);
        for (const p of problems) console.log(`INVALID ${p}`);
        if (problems.length) return 1;
        // validateProofRecord refuses anything that is not a JSON object, so a valid record is one.
        if (!isObj(record)) throw new UsageError(`${flags.validate} is not a JSON object`);
        const codeCommits = asArray(record.codeCommits);
        const code = codeCommits && codeCommits.length ? ` codeCommits=${codeCommits.join(',')}` : '';
        console.log(
            `PROOF VALID ${record.kind === 'pinned' ? `pinned ${String(record.commit)}` : String(record.id)} provedAt=${jsonText(record.provedAt ?? record.commit ?? 'none')}${code}`,
        );
        return 0;
    }
    const o: ProofOptions = {
        repo: REPO_ROOT,
        out: typeof flags.out === 'string' ? flags.out : undefined,
        inPlace: flags.inPlace === true,
        runner: realRunner(REPO_ROOT),
    };
    if (typeof flags.pinned === 'string') {
        if (pos.length || flags.inPlace || flags.id) throw new UsageError(usage);
        return provePinned(flags.pinned, o).code;
    }
    if (pos.length !== 1 || flags.id) throw new UsageError(usage);
    return proveFinding(must(pos[0], 'the finding ID'), o).code;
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
            [
                ['test\\integration\\a.test.ts', 'test/realpath/b.test.ts'],
                ['integration', 'realpath'],
            ],
        ];
        for (const [files, want] of cases) {
            const got = projectsOf(files);
            rec(`projectsOf ${JSON.stringify(files)} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
        }
    }
    {
        // Plan 24-17: a fixedBug call in a helper outside any it/test selects the whole file (no crash).
        const text = [
            "import { it } from 'vitest';",
            "import { fixedBug } from '../harness/fixedBug';",
            'async function shared(ctx: any, persistent: boolean) {',
            "    if (persistent) fixedBug(ctx, 'AUD-X-002', { claim: 'claim-a', correct: 1, actual: 1 });",
            "    else fixedBug(ctx, 'AUD-X-002', { claim: 'claim-b', correct: 1, actual: 1 });",
            '}',
            "it('claim-a case', async (ctx) => { await shared(ctx, true); });",
            "it('claim-b case', async (ctx) => { await shared(ctx, false); });",
            '',
        ].join('\n');
        const rel = 'test/realpath/triage/AUD-X-002.test.ts';
        const at = claimsAt({ fileAt: (_sha: string, f: string) => (f === rel ? Buffer.from(text) : null), fixedBugFilesAt: () => [rel] }, 'HEAD', 'AUD-X-002');
        const ok = at.computedTitle && at.claims.length === 2 && at.claims.every((c) => c.testTitle === null) && at.shared.length === 0;
        rec('a fixedBug call in a helper outside any test selects the whole file (computed title), with no crash', ok, JSON.stringify(at));
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-revert-proof-selftest-'));
    const hooks = path.join(tmp, 'nohooks');
    fs.mkdirSync(hooks);
    const sh = (cwd: string, args: string[]) => {
        const r = cp.spawnSync(
            'git',
            ['-C', cwd, '-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@invalid', ...args],
            { env: gitEnv(), windowsHide: true, encoding: 'utf8' },
        );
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
    const fb = (id: string, claim: string, title: string) =>
        `it('${title}', (ctx) => {\n    // closes-finding: ${id}\n    fixedBug(ctx, '${id}', { claim: '${claim}', correct: 2, actual: readValue() });\n});\n`;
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
            const testResults: unknown[] = [];
            let failed = 0;
            for (const f of req.files) {
                const text = fs.readFileSync(path.join(req.cwd, ...f.split('/')), 'utf8');
                const assertionResults: { title: string; fullName: string; status: string; failureMessages: string[] }[] = [];
                for (const m of text.matchAll(/it\('([^']+)', \(ctx\) => \{\n[^\n]*\n((?:    fixedBug[^\n]*\n)+)\}\);/g)) {
                    const title = must(m[1], 'the fixture test title');
                    const pat = req.pattern ? new RegExp(req.pattern) : null;
                    if (pat && !pat.test(`fixture ${title}`)) {
                        assertionResults.push({ title, fullName: `fixture ${title}`, status: 'skipped', failureMessages: [] });
                        continue;
                    }
                    let status = 'passed';
                    const msgs: string[] = [];
                    for (const call of must(m[2], 'the fixture test body').matchAll(/fixedBug\(ctx, '([^']+)', \{ claim: '([^']+)'/g)) {
                        const id = must(call[1], 'the fixture finding ID');
                        const claim = must(call[2], 'the fixture claim');
                        const src = must(claimFile[claim], `the src file of claim ${claim}`);
                        const abs = path.join(req.cwd, ...src.split('/'));
                        const fixed = claim === 'legacy-gone' ? !fs.existsSync(abs) : fs.readFileSync(abs, 'utf8').includes('= 2');
                        if (!fixed) {
                            status = 'failed';
                            msgs.push(
                                fo.mode === 'unlabelled'
                                    ? 'TypeError: readValue is not a function'
                                    : fo.mode === 'foreign'
                                      ? `AssertionError: AUD-ZZ-999 ${claim}: correct behavior: expected 1 to strictly equal 2`
                                      : `AssertionError: ${id} ${claim}: correct behavior: expected 1 to strictly equal 2`,
                            );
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
                testResults.push({
                    name: path.join(req.cwd, ...f.split('/')),
                    status: assertionResults.some((a) => a.status === 'failed') ? 'failed' : 'passed',
                    message: '',
                    assertionResults,
                });
            }
            return {
                exitCode: failed ? 1 : 0,
                report: { testResults },
                wrapper: { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: `vpu-fixture-${calls}` },
            };
        };
    };
    const quiet = () => {
        const l: string[] = [];
        return { log: (x: string) => l.push(x), l };
    };
    const worktreesLeft = (dir: string) =>
        git(dir, ['worktree', 'list', '--porcelain'])
            .split(/\r?\n/)
            .filter((x) => x.startsWith('worktree ') && x.includes(WORKTREE_PREFIX));
    const sentinelOk = (dir: string) =>
        fs.existsSync(path.join(dir, ...SENTINEL_REL.split('/'))) && fs.readFileSync(path.join(dir, ...SENTINEL_REL.split('/')), 'utf8') === SENT;
    /** After every case: main status and index unchanged, no proof worktree left, the sentinel intact. */
    const after: string[] = [];
    const run = (label: string, dir: string, fn: () => ProofOutcome, judge: (r: ProofOutcome) => boolean) => {
        const before = mainState(dir);
        let r: ProofOutcome;
        try {
            r = fn();
        } catch (e) {
            r = { code: e instanceof UsageError ? 2 : -1, lines: [String(e instanceof Error ? e.message : e)] };
        }
        const st = mainState(dir);
        const clean = st.status === before.status && st.tree === before.tree && !worktreesLeft(dir).length && sentinelOk(dir);
        if (!clean)
            after.push(
                `${label}: main changed=${String(st.status !== before.status || st.tree !== before.tree)} worktrees=${worktreesLeft(dir).length} sentinel=${String(sentinelOk(dir))}`,
            );
        rec(label, judge(r), JSON.stringify({ code: r.code, lines: r.lines.slice(-4) }));
        return r;
    };
    const fixBody = (id: string, extra = '') => `behavior(24-05): fix ${id}\n\nFixes ${id} under OD-17, D-02.${extra}\n\nFixes: ${id}`;
    /** A fixture commit SHA a repository builder recorded under `key`. */
    const shaOf = (s: Record<string, string>, key: string): string => must(s[key], `the fixture commit ${key}`);
    try {
        // A: one finding, one claim, one fix commit
        const A = repoWith((dir, c) => {
            put(dir, 'test/realpath/triage/AUD-TX-001.test.ts', testFile(fb('AUD-TX-001', 'value-is-two', 'value is two')));
            c('test(24-05): RED test');
            put(dir, 'src/value.ts', 'export const value = 2; // fixed\n');
            c(fixBody('AUD-TX-001'));
        });
        let passRecord: ProofRecord | null | undefined = null;
        {
            const q = quiet();
            const r = run(
                "labelled RED + GREEN passes (two RED runs fail on the claim's own label, two GREEN runs pass)",
                A,
                () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner(), log: q.log }),
                (x) => x.code === 0 && x.record?.result === 'pass',
            );
            passRecord = r.record;
        }
        run(
            'an unlabelled RED failure fails the proof (AC-09)',
            A,
            () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'unlabelled' }), log: quiet().log }),
            (x) => x.code === 1 && x.record?.result === 'fail',
        );
        run(
            'a RED failure labelled for another finding fails the proof',
            A,
            () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'foreign' }), log: quiet().log }),
            (x) => x.code === 1 && x.record?.result === 'fail',
        );
        run(
            'a RED/GREEN disagreement between the two RED runs fails the proof (AC-10)',
            A,
            () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'flaky-red' }), log: quiet().log }),
            (x) => x.code === 1 && x.record?.result === 'fail',
        );
        rec(
            'the passing record validates with validateProofRecord (contents, not path)',
            !!passRecord && validateProofRecord(passRecord, buildProofFacts(A), 'AUD-TX-001').length === 0,
            JSON.stringify(passRecord ? validateProofRecord(passRecord, buildProofFacts(A), 'AUD-TX-001') : 'no record'),
        );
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
            run(
                "a later commit rewriting the fix's own lines does not change the result: the proof runs at the fix commit (D-56, AC-11)",
                B,
                () => proveFinding('AUD-TX-001', { repo: B, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 0 && x.record?.provedAt !== sh(B, ['rev-parse', 'HEAD']),
            );
        }
        run(
            'an injected non-clean reversal fails and is never a pass (AC-11)',
            A,
            () =>
                proveFinding('AUD-TX-001', {
                    repo: A,
                    runner: fakeRunner(),
                    log: quiet().log,
                    beforeApply: (cwd) => {
                        fs.writeFileSync(path.join(cwd, 'src', 'value.ts'), 'export const value = 3; // drifted\n');
                    },
                }),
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
            run(
                'a deletion fix is restored by the reversal and proven (AC-12)',
                D,
                () => proveFinding('AUD-BUY-007', { repo: D, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 0 && JSON.stringify(x.record?.revertedPaths) === '["src/legacy.ts"]',
            );
        }
        {
            const out = path.join(tmp, 'nofix.json');
            run(
                'no Fixes: commit exits 3 "no fix commit" (AC-13), and its record validates',
                A,
                () => proveFinding('AUD-TX-003', { repo: A, runner: fakeRunner(), log: quiet().log, out }),
                (x) => x.code === 3 && x.lines.some((l: string) => l.startsWith('NO FIX COMMIT AUD-TX-003')),
            );
            rec(
                'the no-fix-commit record validates',
                fs.existsSync(out) && validateProofRecord(JSON.parse(fs.readFileSync(out, 'utf8')), buildProofFacts(A), 'AUD-TX-003').length === 0,
                fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : 'no file',
            );
            // Plan 24-22 (AUD-SCRIPTS-011, CR-18): a hand-written kind finding record for that ID, with
            // fixCommits [], no provedAt and two clean GREEN runs, is INVALID.
            const aFacts = buildProofFacts(A);
            const wrap = { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: 'vpu-fixture' };
            const green = { exitCode: 0, failed: 0, skipped: 0, total: 1, unlabelledFailures: [], labelledClaims: [], wrapper: wrap };
            const hand = {
                id: 'AUD-TX-003',
                kind: 'finding',
                result: 'pass',
                head: aFacts.headSha,
                frozenAtSha: aFacts.frozenAtSha,
                fixCommits: [],
                startedAt: '2026-11-20T00:00:00.000Z',
                finishedAt: '2026-11-20T00:00:01.000Z',
                green: [green, green],
            };
            const handProblems = validateProofRecord(hand, aFacts, 'AUD-TX-003');
            rec(
                'a kind finding record with fixCommits [], no provedAt and two clean GREEN runs is INVALID (no fix commit, no provedAt; CR-18)',
                handProblems.some((p) => p.includes('needs at least one fix commit')) &&
                    handProblems.some((p) => p.startsWith('provedAt undefined must be the full SHA')),
                JSON.stringify(handProblems),
            );
        }
        // AC-14: two consecutive commits for one ID; one commit fixing two IDs
        {
            const C = repoWith((dir, c) => {
                put(
                    dir,
                    'test/realpath/triage/AUD-TX-003.test.ts',
                    testFile(fb('AUD-TX-003', 'value-is-two', 'value is two') + fb('AUD-TX-003', 'other-is-two', 'other is two')),
                );
                c('test(24-05): RED tests');
                put(dir, 'src/value.ts', 'export const value = 2; // fixed part 1\n');
                c(fixBody('AUD-TX-003'));
                put(dir, 'src/other.ts', 'export const other = 2; // fixed part 2\n');
                c(fixBody('AUD-TX-003'));
            });
            run(
                'two consecutive commits for one ID are reversed together at the last of them (AC-14)',
                C,
                () => proveFinding('AUD-TX-003', { repo: C, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 0 && x.record?.fixCommits?.length === 2 && JSON.stringify(x.record.revertedPaths) === '["src/other.ts","src/value.ts"]',
            );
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
            rec(
                "one commit fixing two IDs is proven once per ID against each one's own test (AC-14)",
                p8.code === 0 &&
                    p11.code === 0 &&
                    JSON.stringify(p8.record?.testFiles) === '["test/realpath/triage/AUD-TX-008.test.ts"]' &&
                    JSON.stringify(p11.record?.claims) === '["other-is-two"]',
                `${p8.code}/${p11.code}`,
            );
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
            run(
                'two non-consecutive fix commits for one ID fail by name (FIX COMMITS NOT CONSECUTIVE, AC-14)',
                G,
                () => proveFinding('AUD-TX-003', { repo: G, runner: fakeRunner(), log: quiet().log }),
                (x) =>
                    x.code === 1 &&
                    x.lines.some((l: string) => l.startsWith('FIX COMMITS NOT CONSECUTIVE AUD-TX-003') && l.includes('docs(24-05): a commit between')),
            );
            // review L60: claims sharing one test, then the same claims in two tests
            const H = repoWith((dir, c) => {
                put(
                    dir,
                    'test/realpath/triage/AUD-TX-012.test.ts',
                    testFile(
                        `it('both claims', (ctx) => {\n    // closes-finding: AUD-TX-012\n    fixedBug(ctx, 'AUD-TX-012', { claim: 'value-is-two', correct: 2, actual: readValue() });\n    fixedBug(ctx, 'AUD-TX-012', { claim: 'other-is-two', correct: 2, actual: readOther() });\n});\n`,
                    ),
                );
                c('test(24-05): RED test');
                put(dir, 'src/value.ts', 'export const value = 2;\n');
                put(dir, 'src/other.ts', 'export const other = 2;\n');
                c(fixBody('AUD-TX-012'));
            });
            run(
                'two claims sharing one test exit 1 CLAIMS SHARE A TEST (review L60)',
                H,
                () => proveFinding('AUD-TX-012', { repo: H, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 1 && x.lines.some((l: string) => l.startsWith('CLAIMS SHARE A TEST AUD-TX-012')),
            );
            run(
                'the same two claims in two tests each fail RED on their own label in both runs',
                C,
                () => proveFinding('AUD-TX-003', { repo: C, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 0 && x.record?.red?.every((r) => JSON.stringify([...r.labelledClaims].sort()) === '["other-is-two","value-is-two"]') === true,
            );
        }
        // Plan 25-01 (AC-14 merge): PR #4's merge fa85a230 put the Phase 24 commits on its second parent.
        // The chain follows merged branches, and a finding's fix commits count as consecutive only when they
        // were consecutive on the branch they were made on. Each case records FAIL instead of crashing the run.
        {
            const ID = 'AUD-TX-003';
            const short = (s: string) => s.slice(0, 7);
            const guarded = (label: string, fn: () => [boolean, string]) => {
                try {
                    const [ok, detail] = fn();
                    rec(label, ok, detail);
                } catch (e) {
                    rec(label, false, e instanceof Error ? e.message : String(e));
                }
            };
            type Step = (dir: string, c: (msg: string) => string, s: Record<string, string>) => void;
            /** Phase 24 shape: a branch from P1 holds the frozen commit (the population names it), then `onBranch`; main merges it with --no-ff (M), then `afterMerge`. */
            const p24Shape = (onBranch: Step, afterMerge: Step) => {
                const s: Record<string, string> = {};
                const dir = repoWith((d, c) => {
                    s.P1 = sh(d, ['rev-parse', 'HEAD']);
                    sh(d, ['checkout', '-q', '-b', 'phase']);
                    put(d, 'frozen.md', 'frozen\n');
                    s.frozen = c('chore(24-01): the frozen commit');
                    put(d, POPULATION_REL, JSON.stringify({ frozen_at_sha: s.frozen }) + '\n');
                    c('chore(24-01): population anchored at the frozen commit');
                    onBranch(d, c, s);
                    sh(d, ['checkout', '-q', 'main']);
                    sh(d, ['merge', '-q', '--no-ff', '-m', 'Merge pull request #4 from phase', 'phase']);
                    s.M = sh(d, ['rev-parse', 'HEAD']);
                    afterMerge(d, c, s);
                });
                return { dir, s };
            };
            const mainCommitAfter: Step = (d, c, s) => {
                put(d, 'after.md', 'after\n');
                s.Y = c('docs(24-21): a main commit after the merge');
            };
            guarded('AC-14 merge: two fix commits back to back on a merged branch are on the chain, in branch order, and consecutive', () => {
                const { dir, s } = p24Shape((d, c, x) => {
                    put(d, 'src/value.ts', 'export const value = 2; // part 1\n');
                    x.f1 = c(fixBody(ID));
                    put(d, 'src/other.ts', 'export const other = 2; // part 2\n');
                    x.f2 = c(fixBody(ID));
                }, mainCommitAfter);
                const f = buildProofFacts(dir);
                const fx = fixCommitsFor(f, ID);
                const i1 = f.firstParent.indexOf(shaOf(s, 'f1'));
                const i2 = f.firstParent.indexOf(shaOf(s, 'f2'));
                const problem = consecutiveProblem(f, fx);
                return [
                    JSON.stringify(fx) === JSON.stringify([s.f1, s.f2]) && i1 >= 0 && i2 === i1 + 1 && problem === null,
                    `fixCommits=${fx.map(short).join(',')} positions=${i1},${i2} problem=${String(problem)}`,
                ];
            });
            guarded('AC-14 merge: an unrelated commit between two fix commits on the merged branch separates them', () => {
                const { dir, s } = p24Shape((d, c, x) => {
                    put(d, 'src/value.ts', 'export const value = 2; // part 1\n');
                    x.f1 = c(fixBody(ID));
                    put(d, 'between.md', 'between\n');
                    x.U = c('docs(24-05): a commit between the two fix commits');
                    put(d, 'src/other.ts', 'export const other = 2; // part 2\n');
                    x.f2 = c(fixBody(ID));
                }, mainCommitAfter);
                const problem = consecutiveProblem(buildProofFacts(dir), [shaOf(s, 'f1'), shaOf(s, 'f2')]);
                return [problem === `separated by ${short(shaOf(s, 'U'))} docs(24-05): a commit between the two fix commits`, `problem=${String(problem)}`];
            });
            guarded('AC-14 merge: a fix commit on the merged branch and one on main after the merge are separated by the merge', () => {
                const { dir, s } = p24Shape(
                    (d, c, x) => {
                        put(d, 'src/value.ts', 'export const value = 2; // part 1\n');
                        x.f1 = c(fixBody(ID));
                    },
                    (d, c, x) => {
                        put(d, 'src/other.ts', 'export const other = 2; // part 2, after the merge\n');
                        x.f2 = c(fixBody(ID));
                    },
                );
                const f = buildProofFacts(dir);
                const fx = fixCommitsFor(f, ID);
                const problem = consecutiveProblem(f, [shaOf(s, 'f1'), shaOf(s, 'f2')]);
                return [
                    JSON.stringify(fx) === JSON.stringify([s.f1, s.f2]) && problem !== null && problem.startsWith(`separated by ${short(shaOf(s, 'M'))}`),
                    `fixCommits=${fx.map(short).join(',')} problem=${String(problem)}`,
                ];
            });
            guarded("AC-14 merge: a branch not based on the merge's first parent does not join it (separated by the merge base)", () => {
                const s: Record<string, string> = {};
                const dir = repoWith((d, c) => {
                    sh(d, ['checkout', '-q', '-b', 'side']);
                    put(d, 'src/value.ts', "export const value = 2; // the branch's first commit\n");
                    s.B1 = c(fixBody(ID));
                    sh(d, ['checkout', '-q', 'main']);
                    put(d, 'src/other.ts', 'export const other = 2; // main advanced after the branch point\n');
                    s.X = c(fixBody(ID));
                    sh(d, ['merge', '-q', '--no-ff', '-m', 'Merge branch side', 'side']);
                    s.M = sh(d, ['rev-parse', 'HEAD']);
                });
                const problem = consecutiveProblem(buildProofFacts(dir), [shaOf(s, 'X'), shaOf(s, 'B1')]);
                return [problem === `separated by the merge base of ${short(shaOf(s, 'M'))}`, `problem=${String(problem)}`];
            });
            guarded('AC-14 merge: a merge inside the merged branch is expanded the same way (chain P1, B1, S1, N, B2, M)', () => {
                const s: Record<string, string> = {};
                const dir = repoWith((d, c) => {
                    s.P1 = sh(d, ['rev-parse', 'HEAD']);
                    sh(d, ['checkout', '-q', '-b', 'feat']);
                    put(d, 'src/value.ts', 'export const value = 2; // part 1\n');
                    s.B1 = c(fixBody(ID));
                    sh(d, ['checkout', '-q', '-b', 'sub']);
                    put(d, 'src/other.ts', 'export const other = 2; // part 2, on a sub-branch\n');
                    s.S1 = c(fixBody(ID));
                    sh(d, ['checkout', '-q', 'feat']);
                    sh(d, ['merge', '-q', '--no-ff', '-m', 'Merge branch sub into feat', 'sub']);
                    s.N = sh(d, ['rev-parse', 'HEAD']);
                    put(d, 'after.md', 'after\n');
                    s.B2 = c('docs(24-05): after the inner merge');
                    sh(d, ['checkout', '-q', 'main']);
                    sh(d, ['merge', '-q', '--no-ff', '-m', 'Merge branch feat', 'feat']);
                    s.M = sh(d, ['rev-parse', 'HEAD']);
                });
                const f = buildProofFacts(dir);
                const want = ['P1', 'B1', 'S1', 'N', 'B2', 'M'].map((k) => shaOf(s, k));
                const problem = consecutiveProblem(f, fixCommitsFor(f, ID));
                return [
                    JSON.stringify(f.firstParent) === JSON.stringify(want) && problem === null,
                    `chain=${f.firstParent.map(short).join(',')} want=${want.map(short).join(',')} problem=${String(problem)}`,
                ];
            });
            guarded("AC-14 merge: linear history (no merge) gives exactly the first-parent chain and today's AC-14 results", () => {
                const s: Record<string, string> = {};
                const dir = repoWith((d, c) => {
                    s.base = sh(d, ['rev-list', '--max-parents=0', 'HEAD']);
                    put(d, 'src/value.ts', 'export const value = 2;\n');
                    s.f1 = c(fixBody(ID));
                    put(d, 'between.md', 'between\n');
                    s.U = c('docs(24-05): a commit between');
                    put(d, 'src/other.ts', 'export const other = 2;\n');
                    s.f2 = c(fixBody(ID));
                    put(d, 'src/legacy.ts', 'export const legacy = 2;\n');
                    s.f3 = c(fixBody(ID));
                });
                const f = buildProofFacts(dir);
                const want = lines(sh(dir, ['rev-list', '--first-parent', '--reverse', `${String(s.base)}..HEAD`]));
                const apart = consecutiveProblem(f, [shaOf(s, 'f1'), shaOf(s, 'f2')]);
                const together = consecutiveProblem(f, [shaOf(s, 'f2'), shaOf(s, 'f3')]);
                return [
                    JSON.stringify(f.firstParent) === JSON.stringify(want) &&
                        apart === `separated by ${short(shaOf(s, 'U'))} docs(24-05): a commit between` &&
                        together === null,
                    `chain=${f.firstParent.map(short).join(',')} apart=${String(apart)} together=${String(together)}`,
                ];
            });
        }
        // D-61 late-flip rule: commit X fixes AUD-TX-008 and, with the same code, AUD-TX-011; a later
        // follow-up commit F converts AUD-TX-011's test and carries "Fixes: AUD-TX-011" and "Fix-code-in: <X>".
        {
            const A_ID = 'AUD-TX-008';
            const B_ID = 'AUD-TX-011';
            const B_TEST = `test/realpath/triage/${B_ID}.test.ts`;
            const lateRepo = (
                trailer: (s: Record<string, string>) => string,
                v: { rewrite?: boolean; merge?: boolean; noFixes?: boolean; twoOwn?: boolean } = {},
            ) => {
                const s: Record<string, string> = {};
                const dir = repoWith((d, c) => {
                    s.base = sh(d, ['rev-list', '--max-parents=0', 'HEAD']);
                    put(d, `test/realpath/triage/${A_ID}.test.ts`, testFile(fb(A_ID, 'value-is-two', 'value is two')));
                    put(d, B_TEST, `// knownBug(ctx, '${B_ID}', { claim: 'other-is-two' }): converted by its late-flip commit\n`);
                    c('test(24-07): RED tests');
                    put(d, 'src/value.ts', 'export const value = 2; // fixed\n');
                    put(d, 'src/other.ts', 'export const other = 2; // the same change fixes AUD-TX-011\n');
                    s.X = c(fixBody(A_ID));
                    put(d, 'notes.md', 'between\n');
                    s.U = c('docs(24-07): a commit between the code commit and the late flip');
                    if (v.rewrite) {
                        put(d, 'src/other.ts', 'export const other = 1 + 1; // rewritten after the code commit\n');
                        s.R = c('refactor(24-07): rewrite the line the code commit fixed');
                    }
                    if (v.merge) {
                        sh(d, ['checkout', '-q', '-b', 'side']);
                        put(d, 'side.md', 'side\n');
                        c('docs(24-07): a side line');
                        sh(d, ['checkout', '-q', 'main']);
                        sh(d, ['merge', '-q', '--no-ff', '-m', 'chore(24-07): merge the side line', 'side']);
                        s.M = sh(d, ['rev-parse', 'HEAD']);
                    }
                    if (v.twoOwn) {
                        put(d, B_TEST, `// knownBug(ctx, '${B_ID}', { claim: 'other-is-two' }): first part\n`);
                        s.F1 = c(`behavior(24-07): first part of ${B_ID}\n\n${B_ID} under OD-54, D-04.\n\nFixes: ${B_ID}`);
                    }
                    put(d, B_TEST, testFile(fb(B_ID, 'other-is-two', 'other is two')));
                    s.F = c(
                        `behavior(24-07): convert ${B_ID}, which ${s.X.slice(0, 7)} fixed (late flip)\n\n${B_ID} under OD-54, D-04, D-61.\n\n${v.noFixes ? '' : `Fixes: ${B_ID}\n`}${trailer(s)}`,
                    );
                });
                return { dir, s };
            };
            const LF = lateRepo((s) => `Fix-code-in: ${String(s.X)}`);
            const lateLog = quiet();
            const lateRun = run(
                "D-61 late flip: the follow-up commit (Fixes: B, Fix-code-in: <A>) is proven at its own commit with A's code reversed (RED twice on B's label, GREEN twice); the record lists codeCommits",
                LF.dir,
                () => proveFinding(B_ID, { repo: LF.dir, runner: fakeRunner(), log: lateLog.log }),
                (x) =>
                    x.code === 0 &&
                    x.record?.result === 'pass' &&
                    JSON.stringify(x.record.codeCommits) === JSON.stringify([LF.s.X]) &&
                    JSON.stringify(x.record.fixCommits) === JSON.stringify([LF.s.F]) &&
                    x.record.provedAt === LF.s.F &&
                    JSON.stringify(x.record.revertedPaths) === '["src/other.ts","src/value.ts"]' &&
                    x.record.red?.every((r) => JSON.stringify(r.labelledClaims) === '["other-is-two"]') === true &&
                    lateLog.l.some((l: string) => l.startsWith(`LATE FLIP ${B_ID}: the code of ${shaOf(LF.s, 'X').slice(0, 7)} is reversed`)),
            );
            const lateRecord = lateRun.record;
            const lateFacts = buildProofFacts(LF.dir);
            const noCode: unknown = lateRecord ? JSON.parse(JSON.stringify(lateRecord)) : null;
            if (isObj(noCode)) delete noCode.codeCommits;
            const vNo = noCode ? validateProofRecord(noCode, lateFacts, B_ID) : ['no record'];
            rec(
                'the late-flip record validates (validateProofRecord re-derives and re-judges codeCommits); the same record without codeCommits does not',
                !!lateRecord &&
                    validateProofRecord(lateRecord, lateFacts, B_ID).length === 0 &&
                    vNo.some((p) => p.startsWith('codeCommits null are not exactly')),
                JSON.stringify([lateRecord ? validateProofRecord(lateRecord, lateFacts, B_ID) : 'no record', vNo]),
            );
            run(
                "the code commit's own finding is still proven alone in the same repository (codeCommits empty)",
                LF.dir,
                () => proveFinding(A_ID, { repo: LF.dir, runner: fakeRunner(), log: quiet().log }),
                (x) =>
                    x.code === 0 &&
                    JSON.stringify(x.record?.codeCommits) === '[]' &&
                    JSON.stringify(x.record?.revertedPaths) === '["src/other.ts","src/value.ts"]',
            );
            const RW = lateRepo((s) => `Fix-code-in: ${String(s.X)}`, { rewrite: true });
            run(
                "a late flip whose code commit no longer reverses cleanly at B's commit fails (no fallback) and writes no record",
                RW.dir,
                () => proveFinding(B_ID, { repo: RW.dir, runner: fakeRunner(), log: quiet().log }),
                (x) => x.code === 1 && !x.record && x.lines.some((l: string) => l.includes('does not apply cleanly') && l.includes('Fix-code-in names')),
            );
            const refused = (label: string, built: { dir: string }, want: string) =>
                run(
                    label,
                    built.dir,
                    () => proveFinding(B_ID, { repo: built.dir, runner: fakeRunner(), log: quiet().log }),
                    (x) => x.code === 1 && !x.record && x.lines.some((l: string) => l.startsWith(`FIX-CODE-IN REFUSED ${B_ID}`) && l.includes(want)),
                );
            refused(
                'Fix-code-in naming a commit outside <frozen_at_sha>..F (the frozen base) is refused',
                lateRepo((s) => `Fix-code-in: ${String(s.base)}`),
                'names a commit outside',
            );
            refused(
                'Fix-code-in naming a merge commit is refused',
                lateRepo((s) => `Fix-code-in: ${String(s.M)}`, { merge: true }),
                'names a merge commit',
            );
            refused(
                'Fix-code-in naming a commit that changes no src/, scripts/ or dashboard/ file is refused',
                lateRepo((s) => `Fix-code-in: ${String(s.U)}`),
                'changes no src/, scripts/ or dashboard/ file',
            );
            refused(
                "Fix-code-in naming another of B's own fix commits is refused",
                lateRepo((s) => `Fix-code-in: ${String(s.F1)}`, { twoOwn: true }),
                `names another of ${B_ID}'s own fix commits`,
            );
            refused(
                'a malformed Fix-code-in line (a short SHA) is refused, never ignored',
                lateRepo((s) => `Fix-code-in: ${shaOf(s, 'X').slice(0, 7)}`),
                'malformed Fix-code-in line',
            );
            {
                // F cannot name its own SHA in its own message, so this case injects the body into real facts.
                const selfBodies = new Map(lateFacts.bodies);
                const lateF = shaOf(LF.s, 'F');
                selfBodies.set(lateF, `${String(lateFacts.bodies.get(lateF))}\nFix-code-in: ${lateF}`);
                const selfFacts: ProofFacts = { ...lateFacts, bodies: selfBodies };
                const cc = codeCommitsFor(selfFacts, B_ID);
                const vp = lateRecord ? validateProofRecord(lateRecord, selfFacts, B_ID) : ['no record'];
                rec(
                    "Fix-code-in naming the late-flip commit F itself is refused (the proof's discovery and validateProofRecord)",
                    cc.problems.some((p) => p.includes('names the commit itself')) &&
                        !cc.commits.includes(lateF) &&
                        vp.some((p) => p.startsWith('FIX-CODE-IN REFUSED') && p.includes('names the commit itself')),
                    JSON.stringify([cc, vp]),
                );
            }
            {
                const NF = lateRepo((s) => `Fix-code-in: ${String(s.X)}`, { noFixes: true });
                run(
                    'a Fix-code-in line on a commit with no Fixes: line that converts B\'s test is refused (exit 1, not a "no fix commit" exit 3)',
                    NF.dir,
                    () => proveFinding(B_ID, { repo: NF.dir, runner: fakeRunner(), log: quiet().log }),
                    (x) =>
                        x.code === 1 &&
                        !x.record &&
                        x.lines.some((l: string) => l.startsWith(`FIX-CODE-IN REFUSED ${B_ID}`) && l.includes('carries a Fix-code-in line but no Fixes: line')),
                );
                const nfFacts = buildProofFacts(NF.dir);
                const handNoFix = validateProofRecord(
                    {
                        id: B_ID,
                        kind: 'no-fix-commit',
                        head: nfFacts.headSha,
                        result: 'no-fix-commit',
                        startedAt: '2026-11-16T00:00:00.000Z',
                        finishedAt: '2026-11-16T00:00:01.000Z',
                    },
                    nfFacts,
                    B_ID,
                );
                rec(
                    'validateProofRecord refuses a no-fix-commit record for that finding the same way',
                    handNoFix.some((p) => p.startsWith('FIX-CODE-IN REFUSED') && p.includes('no Fixes: line')),
                    JSON.stringify(handNoFix),
                );
            }
            {
                // --smoke --at (the late-flip step that finds the flipping commit): the file runs as committed at that commit.
                const before = sh(A, ['rev-parse', 'HEAD~1']);
                const qa = quiet();
                run(
                    '--smoke <file> --at <an earlier commit> runs the file in a fresh worktree at that commit and prints each failure (SMOKE FAILED ... SMOKE FAIL)',
                    A,
                    () => smoke('test/realpath/triage/AUD-TX-001.test.ts', { repo: A, runner: fakeRunner(), log: qa.log }, before),
                    (x) =>
                        x.code === 1 &&
                        qa.l.some((l) => l.startsWith('SMOKE FAILED fixture value is two: AssertionError: AUD-TX-001 value-is-two: correct behavior')) &&
                        qa.l.some((l) => l.startsWith(`SMOKE FAIL test/realpath/triage/AUD-TX-001.test.ts at ${before.slice(0, 7)}`)),
                );
                const qh = quiet();
                run(
                    "--smoke <file> --at HEAD's SHA passes where the file passes (SMOKE OK)",
                    A,
                    () => smoke('test/realpath/triage/AUD-TX-001.test.ts', { repo: A, runner: fakeRunner(), log: qh.log }, sh(A, ['rev-parse', 'HEAD'])),
                    (x) => x.code === 0 && qh.l.some((l) => l.startsWith('SMOKE OK ')) && !qh.l.some((l) => l.startsWith('SMOKE FAILED')),
                );
                run(
                    '--smoke --at naming no commit exits 2',
                    A,
                    () => smoke('test/realpath/triage/AUD-TX-001.test.ts', { repo: A, runner: fakeRunner(), log: quiet().log }, '0'.repeat(40)),
                    (x) => x.code === 2 && x.lines.some((l: string) => l.includes('names no commit')),
                );
            }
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
            rec(
                'classifyRun: a shared file whose unselected tests read skipped gives a clean GREEN (1 passed, 0 failed, 0 skipped)',
                g.passed === 1 && g.failed === 0 && g.skipped === 0 && g.unlabelledFailures.length === 0 && g.total === 1,
                JSON.stringify(g),
            );
            const s = classifyRun(report('skipped'), o);
            const m = classifyRun(report('passed', true), o);
            rec(
                'classifyRun: a SELECTED test read skipped, or a selected title missing from the report, fails',
                s.unlabelledFailures.some((x) => x.startsWith('selected test did not run: my claim')) &&
                    m.unlabelledFailures.some((x) => x.includes('absent from the report')),
                JSON.stringify([s.unlabelledFailures, m.unlabelledFailures]),
            );
        }
        // --out inside the checkout; MAIN TREE CHANGED
        {
            const out = path.join(A, 'proofs', 'AUD-TX-001.json');
            const before = mainState(A);
            const r = proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner(), log: quiet().log, out });
            rec(
                '--out pointing inside the fixture checkout passes the integrity check and is written',
                r.code === 0 && fs.existsSync(out),
                `${r.code} ${String(fs.existsSync(out))}`,
            );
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
            rec(
                'an injected change to the main fixture checkout during the run exits 1 MAIN TREE CHANGED and writes no output',
                r2.code === 1 && r2.lines.some((l) => l.startsWith('MAIN TREE CHANGED')) && !fs.existsSync(out2),
                `${r2.code} ${r2.lines.join(' | ')}`,
            );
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
                    report: {
                        testResults: [
                            {
                                name: path.join(req.cwd, 'test', 'unit', 'guard.test.ts'),
                                status: fixed ? 'passed' : 'failed',
                                assertionResults: [
                                    {
                                        title: 'guard holds',
                                        status: fixed ? 'passed' : 'failed',
                                        failureMessages: fixed ? [] : ['AssertionError: the guard is gone'],
                                    },
                                ],
                            },
                        ],
                    },
                    wrapper: { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: 'vpu-fixture' },
                };
            };
            run(
                'a --pinned commit whose named test fails RED and passes GREEN passes, and its record validates',
                P,
                () => provePinned(pinnedSha, { repo: P, runner: pinnedRunner, log: quiet().log }),
                (x) => x.code === 0 && validateProofRecord(x.record, buildProofFacts(P)).length === 0,
            );
            run(
                'a --pinned commit with no Pinned-by: line exits 2',
                P,
                () => provePinned(noPin, { repo: P, runner: pinnedRunner, log: quiet().log }),
                (x) => x.code === 2,
            );
        }
        // The worktree and the main node_modules survive a throwing runner, an injected SIGINT and a link-following removal is caught
        {
            run(
                'a throwing runner still removes the worktree (finally) and leaves the main tree, index and node_modules unchanged',
                A,
                () => proveFinding('AUD-TX-001', { repo: A, runner: fakeRunner({ mode: 'throw' }), log: quiet().log }),
                (x) => x.code === -1 || x.code === 1,
            );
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
                                const realExit: unknown = Reflect.get(process, 'exit');
                                Reflect.set(process, 'exit', () => undefined);
                                try {
                                    handler();
                                } finally {
                                    Reflect.set(process, 'exit', realExit);
                                }
                            };
                            return sigRunner(req);
                        },
                        log: quiet().log,
                    }),
                (x) => x.code === -1 || x.code === 1,
            );
            rec(
                'the SIGINT handler is removed after the proof',
                process.listenerCount('SIGINT') === listenersBefore,
                `${process.listenerCount('SIGINT')} vs ${listenersBefore}`,
            );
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
            rec(
                'a worktree removal that follows the node_modules link is caught: MAIN NODE_MODULES CHANGED, exit 1 (the guard is checked, not assumed)',
                caught,
                `${follow.code} ${follow.lines.join(' | ')}`,
            );
            put(A, SENTINEL_REL, SENT);
        }
        rec(
            "after every case the main fixture checkout's status and index are unchanged, no csb-proof- worktree remains and the node_modules sentinel is intact",
            after.length === 0,
            after.join(' ; '),
        );
    } catch (e) {
        rec('self-test crashed', false, e instanceof Error ? (e.stack ?? e.message) : String(e));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const [label, ok, detail] of results) console.log(`revert-proof self-test: ${ok ? 'PASS' : 'FAIL'} — ${label}${ok ? '' : ` (${detail})`}`);
    const pass = results.every((r) => r[1]);
    console.log(`revert-proof self-test: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r[1]).length}/${results.length})`);
    return pass ? 0 : 1;
}

if (import.meta.main) {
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
            console.error(`revert-proof: crash: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
            process.exitCode = 2;
        }
    }
}
