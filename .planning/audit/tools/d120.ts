// .planning/audit/tools/d120.ts
//
// Operator ruling D-120 (24-CONTEXT.md; recorded in commit 685fc90, 2026-11-20): from that
// commit to the end of Phase 24 a finding is closed by a failing-test commit followed by a fix
// commit, with no R2 proof record, no AC-48 card/ruling citation in the commit body, no
// audit-ledger re-audit row and no pinned proof record. Every record, commit and change at or
// before the D-120 commit keeps every earlier rule exactly as it was.
//
// This module is the one switch the register tools share (check.ts, set-triage.ts):
//   - d120Switch(repo) resolves D120_ANCHOR to its full SHA and answers after(sha): true only
//     for a commit the anchor is a proper ancestor of. If the anchor does not resolve to a
//     commit HEAD descends from (a shallow clone, a foreign repository), anchor is null and
//     after() is always false, so every rule stays strict (fail closed).
//   - judgeD120Fix(id, fixCommit, facts) is the D-120 closure of one fixed finding: (a) at least
//     one non-merge commit after the anchor carries "Fixes: <id>", none at or before it does
//     (a finding with an earlier fix commit still needs its R2 proof record), and fix_commit is
//     one of them; (b) a test( commit that is an ancestor of the first such fix commit adds or
//     changes a test file (test/**/*.test.ts[x]) whose content at that commit cites <id> (the
//     failing-test-first evidence).
//   - judgePhase25Fix(id, fixCommit, facts) is the Phase 25 closure record (plan 25-01, PROTOCOL.md
//     section 11): fix_commit is a non-merge commit of the same reading whose message has the line
//     "Fixes: <id>".
//   - d120GitFacts(repo, from, sw) reads those facts from git (argument arrays, never a shell).
// The self-tests inject the anchor and the facts by function parameter only (check.ts
// CheckHooks, set-triage.ts SetTriageHooks); no flag, env var or file can reach them.

import { git, isAncestor } from './lib.ts';
import { fixesOf } from '../../../scripts/revert-proof.ts';

/** The commit that recorded operator ruling D-120 in 24-CONTEXT.md. */
export const D120_ANCHOR = '685fc90';

const SHA40 = /^[0-9a-f]{40}$/;

export interface D120Switch {
    /** The full SHA of the D-120 commit, or null when it does not resolve to a commit HEAD descends from (then no rule is relaxed). */
    anchor: string | null;
    /** True only when sha is a full SHA the anchor is a proper ancestor of. */
    after(sha: string): boolean;
}

/** Resolves the D-120 anchor (D120_ANCHOR, or a self-test commit) in repo; unresolvable means strict everywhere. */
export function d120Switch(repo: string, spec: string = D120_ANCHOR): D120Switch {
    let anchor: string | null = null;
    if (/^[0-9a-f]{7,40}$/.test(spec)) {
        try {
            const full = git(repo, ['rev-parse', '--verify', '--quiet', `${spec}^{commit}`]).toString('utf8').trim();
            if (SHA40.test(full) && isAncestor(repo, full, 'HEAD')) anchor = full;
        } catch {
            anchor = null;
        }
    }
    const memo = new Map<string, boolean>();
    return {
        anchor,
        after(sha: string): boolean {
            if (!anchor || typeof sha !== 'string' || !SHA40.test(sha) || sha === anchor) return false;
            let v = memo.get(sha);
            if (v === undefined) {
                v = isAncestor(repo, anchor, sha);
                memo.set(sha, v);
            }
            return v;
        },
    };
}

/** One non-merge commit as the D-120 closure reads it. */
export interface D120Commit {
    sha: string;
    subject: string;
    body: string;
}

export interface D120Facts {
    /** The non-merge commits since the Phase 24 freeze (frozen_at_sha..HEAD), oldest first (topological order). */
    commits: D120Commit[];
    /** The D-120 switch's after(): the anchor is a proper ancestor of sha. */
    after: (sha: string) => boolean;
    /** True when a is an ancestor of b (or equal to it). */
    isAncestor: (a: string, b: string) => boolean;
    /** The test files (test/**\/*.test.ts[x]) the commit adds or changes whose content at that commit cites id. */
    testFilesCiting: (sha: string, id: string) => string[];
    /**
     * The test files in the tree just BEFORE fix commit sha (its first parent) that hold a knownBug call naming id:
     * a failing test committed before the freeze (for example Phase 23's RED test) counts as the failing-test-first
     * evidence (orchestrator correction of D-120's tooling, 2026-11-20). Optional: absent means no such evidence.
     */
    knownBugTestsBefore?: (sha: string, id: string) => string[];
}

/** The ID as a whole token (the AC-48 bounds: no letter, digit, underscore or hyphen on either side). */
export function citesId(text: string, id: string): boolean {
    return new RegExp(`(?<![A-Za-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`).test(text);
}

const TEST_FILE_RE = /^test\/.+\.test\.tsx?$/;

/**
 * The D-120 closure of fixed finding id whose record names fix_commit (no proof record).
 * Returns the problems; empty means the finding is closed by the D-120 rules.
 */
export function judgeD120Fix(id: string, fixCommit: unknown, facts: D120Facts): string[] {
    const short = (s: string) => s.slice(0, 7);
    const fixes = facts.commits.filter((c) => fixesOf(c.body).includes(id));
    const post = fixes.filter((c) => facts.after(c.sha));
    const pre = fixes.filter((c) => !facts.after(c.sha));
    const problems: string[] = [];
    if (!post.length) return [`no non-merge commit after the D-120 commit carries "Fixes: ${id}" (D-120 closes a finding by its fix commit; a fix at or before that commit needs its R2 proof record)`];
    if (pre.length)
        problems.push(`${id} also has fix commits at or before the D-120 commit (${pre.map((c) => short(c.sha)).join(', ')}), so its closure needs its R2 proof record (triage.proof), not fix_commit`);
    if (typeof fixCommit !== 'string' || !SHA40.test(fixCommit)) problems.push(`triage.fix_commit must be the full 40-hex SHA of a commit after the D-120 commit carrying "Fixes: ${id}"`);
    else if (!post.some((c) => c.sha === fixCommit)) problems.push(`triage.fix_commit ${short(fixCommit)} is not a non-merge commit after the D-120 commit carrying "Fixes: ${id}" (those are ${post.map((c) => short(c.sha)).join(', ')})`);
    const first = post[0];
    const firstIdx = facts.commits.indexOf(first);
    // Nearest first: the failing-test commit is normally right before the fix.
    const red = facts.commits
        .slice(0, firstIdx)
        .reverse()
        .find((c) => c.subject.startsWith('test(') && facts.testFilesCiting(c.sha, id).length > 0 && facts.isAncestor(c.sha, first.sha));
    // A failing test already in the tree before the first fix (a knownBug call naming the ID, e.g. Phase 23's RED test)
    // is the same evidence: the test was committed before the fix.
    const preexisting = red ? [] : (facts.knownBugTestsBefore?.(first.sha, id) ?? []);
    if (!red && !preexisting.length)
        problems.push(`no test( commit before its first fix commit ${short(first.sha)} adds or changes a test file citing ${id}, and no test file before it holds a knownBug call naming ${id} (the failing-test-first evidence, D-120)`);
    return problems;
}

/**
 * Phase 25 closure record (plan 25-01; PROTOCOL.md section 11): fixed finding id names fix_commit, the
 * commit that completes its fix. Judged over the same commit reading as the D-120 closure (facts.commits,
 * the non-merge commits of frozen_at_sha..HEAD, so a listed commit is in HEAD's history): fix_commit must
 * be the full 40-hex SHA of one of them, and its message must have the exact line "Fixes: <id>".
 * Returns the problems; empty means the record stands.
 */
export function judgePhase25Fix(id: string, fixCommit: unknown, facts: Pick<D120Facts, 'commits'>): string[] {
    if (typeof fixCommit !== 'string' || !SHA40.test(fixCommit)) return [`triage.fix_commit must be the full 40-hex SHA of the commit that completes the fix of ${id} (Phase 25 closure record)`];
    const c = facts.commits.find((x) => x.sha === fixCommit);
    if (!c) return [`triage.fix_commit ${fixCommit.slice(0, 7)} is not a non-merge commit in HEAD's history after the Phase 24 freeze (Phase 25 closure record)`];
    if (!fixesOf(c.body).includes(id)) return [`triage.fix_commit ${fixCommit.slice(0, 7)} has no line "Fixes: ${id}" in its message (Phase 25 closure record)`];
    return [];
}

/** The real adapter: git plumbing over from..HEAD, every answer cached. */
export function d120GitFacts(repo: string, from: string, sw: D120Switch): D120Facts {
    let commits: D120Commit[] | null = null;
    const load = (): D120Commit[] => {
        if (commits) return commits;
        const out = git(repo, ['log', '--no-merges', '--reverse', '--topo-order', '--format=%x1e%H%x00%B', `${from}..HEAD`]).toString('utf8');
        commits = out
            .split('\x1e')
            .slice(1)
            .map((chunk) => {
                const nul = chunk.indexOf('\x00');
                const sha = chunk.slice(0, nul).trim();
                const body = chunk.slice(nul + 1).replace(/\r\n/g, '\n').replace(/\n+$/, '');
                return { sha, subject: body.split('\n')[0] ?? '', body };
            })
            .filter((c) => SHA40.test(c.sha));
        return commits;
    };
    const texts = new Map<string, { path: string; text: string }[]>();
    const filesOf = (sha: string) => {
        let v = texts.get(sha);
        if (v) return v;
        const paths = git(repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '--diff-filter=AM', '-z', sha])
            .toString('utf8')
            .split('\0')
            .filter((p) => TEST_FILE_RE.test(p));
        v = paths.map((p) => ({ path: p, text: git(repo, ['show', `${sha}:${p}`]).toString('utf8') }));
        texts.set(sha, v);
        return v;
    };
    return {
        get commits() {
            return load();
        },
        after: (sha) => sw.after(sha),
        isAncestor: (a, b) => isAncestor(repo, a, b),
        testFilesCiting: (sha, id) => filesOf(sha).filter((f) => citesId(f.text, id)).map((f) => f.path),
        knownBugTestsBefore: (sha, id) => {
            const parent = `${sha}^`;
            let listed: string[];
            try {
                listed = git(repo, ['grep', '-l', '-F', '-e', id, parent, '--', 'test/'])
                    .toString('utf8')
                    .split('\n')
                    .map((l) => l.trim())
                    .filter(Boolean)
                    .map((l) => l.slice(l.indexOf(':') + 1));
            } catch {
                return []; // git grep exits 1 when nothing matches
            }
            const call = new RegExp(`knownBug\\(\\s*[^,]+,\\s*['"\`]${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
            return listed.filter((p) => TEST_FILE_RE.test(p) && call.test(git(repo, ['show', `${parent}:${p}`]).toString('utf8')));
        },
    };
}
