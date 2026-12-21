// scripts/check-restructure-commit.ts
//
// Phase 27 (STRUCT-03, STRUCT-06; SPEC AC-5 to AC-8, AC-18, AC-47, NAC-1, NAC-3; CONTEXT D-04, D-14) -
// the mechanical judge every restructure commit must pass. It never trusts git's rename detection or a
// line diff: files are compared as TypeScript token streams (whitespace, newlines and a list's trailing
// comma ignored, comments kept), so a prettier reflow is not a change and a reworded comment is.
//
// A commit is judged by its subject type (RESEARCH A7):
//   move(27-NN): ...                    the pure-move rule (AC-5, AC-7, NAC-1)
//   split(27-NN): ...                   the split rule (AC-6, AC-8, NAC-1, NAC-3)
//   any other commit with a trailer     the break-up rule (D-04, NAC-3, AC-18 await half);
//   `Break-up: <path>#<function>`       methods as Class.method, one trailer per function
//   every commit                        the invariant-file rule (AC-47 as CONTEXT D-14 'AC-47 files' amends it)
// A Break-up trailer on a move or split commit, or a malformed Break-up line, fails.
//
// Pure-move rule:
//   - name-status with rename detection off. Each deleted path pairs with an added path whose token
//     stream is identical once every string literal that names a repository file is replaced by that
//     file; non-code files pair by identical content. An unpaired deleted or added path fails.
//   - "Names a repository file": a string or no-substitution-template literal that resolves through
//     resolveSpecifier (the check:vi-mock resolver, here against the commit's own git tree), relative
//     to its file, or from the repository root (`src/utils/db.ts`, `./src/utils/logger.ts`), or a run
//     of literal arguments to a join/resolve call (`path.join(ROOT, 'src', 'x.ts')`). A `?query`
//     suffix is kept as part of the reference.
//   - A moved file's stream must equal its old stream with each reference mapped through the move. A
//     modified, not-renamed code file may differ only in literals whose target is a moved file.
//   - No file may become, or be added as, a re-export of a moved file's new path (a shim; AC-7,
//     D-ROLLBACK).
//   - No unchanged file may still hold a literal that resolved to a path the commit deletes (AC-7:
//     every importer and vi.mock specifier is updated in the same commit). Candidates come from git
//     grep on the deleted files' names, then the same reference finder decides.
//   - .planning/audit/ledger/*.json may only lose rows whose path the commit deletes; package.json may
//     change only in `scripts` values, and only in a whitespace-separated token that is a moved path.
//     Any other changed file fails.
//
// Split rule:
//   - over the src/ files the commit changes (before: the parent's versions plus deleted files;
//     after: the commit's versions plus added files), the multiset with counts of hashes of every
//     top-level statement except import declarations, `export ... from` and bare `export { ... }`, with
//     `export`/`export default` stripped and tokens normalized as above, must be unchanged. A literal
//     in a specifier position (import(), typeof import(), the vi.mock family, require, *.resolve) whose
//     target is a src module the commit changes, adds or deletes becomes one placeholder, so a
//     re-targeted specifier keeps its statement's hash. Dropping one of two identical statements fails.
//   - the multiset with counts of every comment (trimmed per line, JSDoc included) over the same files
//     must be unchanged: a split adds no comment, not even a header on a new file (NAC-3).
//   - a changed src file left with no statement of its own fails (AC-8: delete it in the same commit);
//     only an index.ts barrel may consist solely of export-from declarations.
//   - changed test/, scripts/ and root code files follow the pure-move rule, except that import
//     declarations may be regrouped (same bindings) and a specifier may be re-targeted between src
//     modules the commit changes, adds or deletes. One array per file whose declaration line carries
//     `// restructure-composition-list`, with its `typeof import('<specifier>')` intersection type, may
//     gain or lose entries for those modules only. Unchanged files that name a deleted src file fail.
//
// Break-up rule, per trailer: the comment multiset over the changed src files is unchanged; awaits
// (AwaitExpression plus `for await`) in the function at the parent (before) are counted against the
// function plus every new function it reaches by calls (after), and the awaited calls to those new
// functions (added). Passes when after - before == added, printing
// `break-up <path>#<function>: awaits before=<b> after=<a> awaited-helper-calls=<h>`. A trailer naming
// a function absent at the parent fails, and so does a new function no broken-up function reaches (so
// a helper whose call was dropped cannot balance the count).
//
// Invariant-file rule: the files listed in 27-INVARIANT-BASELINE.json (read from --repo) may change in
// a move commit (under the pure-move rule) or in a test( commit whose only change is D-14's init:
// `await initForTest();` statements, each directly after a statement in the same block that awaits a
// dynamic import(), plus at most one import declaration whose only binding is initForTest, from a
// specifier that resolves to test/rails/initSetup.ts. With those removed, the file must be token-
// identical to its parent version, comments included. Any other change fails, naming the first
// differing line. One pinned exception (CONTEXT D-38): commit 040589e on test/realpath/ordering/
// boot.test.ts passes while the two versions have the same code tokens once comments are removed,
// printing `PASS invariant (pinned exception D-38, comment-only) 040589e <path>`; nothing else is exempt.
//
// Usage (Node 26 or newer, .nvmrc):
//   node scripts/check-restructure-commit.ts [--repo <dir>] --rev <sha>
//   node scripts/check-restructure-commit.ts [--repo <dir>] --range <a>..<b>
//   node scripts/check-restructure-commit.ts [--repo <dir>] --plan <27-NN>   every non-merge commit
//          since the phase's first commit whose subject scope is exactly (27-NN); none -> exit 2
//   node scripts/check-restructure-commit.ts [--repo <dir>] --phase <27>     every non-merge commit
//          whose subject scope starts `27-`; none -> exit 2
// --repo defaults to the repository that holds this script; git, tsconfig.json and the baseline file
// are read from it.
//
// Output: one line per judged commit, `<PASS|FAIL> <rule> <sha7> <JSON-quoted subject>[ <reasons>]`,
// then `check-restructure-commit: <n> commits judged, <m> failed`.
// Exit codes: 0 every commit passes, 1 a commit fails, 2 bad arguments, wrong Node, an unreadable
// baseline or tsconfig, nothing to judge, a merge commit given to --rev, or a git failure.
//
// Commit messages and paths are untrusted input (T-27-07): git runs with argument arrays only, every
// object is read size-delimited through git cat-file --batch, and subjects are printed JSON-quoted.
// GIT_* variables from the caller are dropped and replace objects are disabled. No permanent test or
// self-test mode (CONTEXT D-02 'Spelled out'): the rejections were shown once on a throwaway
// repository, recorded in 27-03-SUMMARY.md.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';
import * as ts from 'typescript';
import { loadResolverOptions, resolveSpecifier, type ResolverOptions } from './check-vi-mock-paths.ts';

/** A bad argument, or a history the judge cannot read. Exit 2. */
export class UsageError extends Error {}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE_REL = '.planning/phases/27-domain-restructure-runtime-seams/27-INVARIANT-BASELINE.json';
const INIT_SETUP_REL = 'test/rails/initSetup.ts';
const LEDGER_RE = /^\.planning\/audit\/ledger\/[^/]+\.json$/;
export const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.cjs', '.mjs']);
/** Where the stale-reference scan looks: every code tree plus the root config files. */
const CODE_PATHSPECS = ['src', 'test', 'scripts', 'dashboard', ...[...CODE_EXTENSIONS].map((e) => `:(glob)*${e}`)];
const SHA_RE = /^[0-9a-f]{40}$/;
const SUBJECT_RE = /^([A-Za-z]+)(?:\(([^()\r\n]*)\))?!?:(?:\s|$)/;
const MAX_REASONS = 6;
/** `Break-up: <path>#<function>`, a method as `Class.method` (D-04, RESEARCH A7). */
const BREAK_UP_RE = /^Break-up: (\S+)#([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*$/;
/** Any Break-up-shaped line, whatever its case or spacing: exact or a malformed-trailer failure. */
const BREAK_UP_ANY_RE = /^\s*break-up\s*:/i;
/** vi.mock-family methods whose first argument is a module specifier. */
const SPECIFIER_METHODS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock']);
const COMPOSITION_MARKER = '// restructure-composition-list';

export function isCode(rel: string): boolean {
    return CODE_EXTENSIONS.has(path.posix.extname(rel));
}

// ---------------------------------------------------------------------------
// git access: argument arrays only, size-delimited object reads
// ---------------------------------------------------------------------------

export interface Git {
    root: string;
    env: NodeJS.ProcessEnv;
}

export function openGit(root: string): Git {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_OPTIONAL_LOCKS = '0';
    env.GIT_NO_REPLACE_OBJECTS = '1';
    env.GIT_NO_LAZY_FETCH = '1';
    return { root, env };
}

interface GitResult {
    status: number;
    stdout: Buffer;
    stderr: string;
}

export function gitRun(g: Git, args: string[], input?: string): GitResult {
    const r = cp.spawnSync('git', ['-C', g.root, ...args], { env: g.env, input, windowsHide: true, maxBuffer: 1024 * 1024 * 1024 });
    if (r.error) throw new UsageError(`git ${args[0]} could not run: ${r.error.message}`);
    return { status: r.status ?? -1, stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8') };
}

/** Run git and return stdout; any non-zero exit is a broken scan (exit 2), never a pass. */
export function gitText(g: Git, args: string[], input?: string): string {
    const r = gitRun(g, args, input);
    if (r.status !== 0) throw new UsageError(`git ${args.slice(0, 2).join(' ')} failed (exit ${r.status}): ${r.stderr.trim()}`);
    return r.stdout.toString('utf8');
}

function shaList(text: string, what: string): string[] {
    const out = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    for (const s of out) if (!SHA_RE.test(s)) throw new UsageError(`${what} returned ${JSON.stringify(s.slice(0, 80))}, not a commit SHA`);
    return out;
}

export function nulFields(text: string): string[] {
    const f = text.split('\0');
    if (f.length && f[f.length - 1] === '') f.pop();
    return f;
}

/** Every object asked for (full ids), read size-delimited through one git cat-file --batch call. */
export function catObjects(g: Git, ids: string[], type: 'blob' | 'commit'): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    const unique = [...new Set(ids)];
    if (!unique.length) return out;
    for (const id of unique) if (!SHA_RE.test(id)) throw new UsageError(`not an object id: ${JSON.stringify(id.slice(0, 80))}`);
    const r = gitRun(g, ['cat-file', '--batch'], unique.join('\n') + '\n');
    if (r.status !== 0) throw new UsageError(`git cat-file --batch failed (exit ${r.status}): ${r.stderr.trim()}`);
    const buf = r.stdout;
    let at = 0;
    for (const id of unique) {
        const nl = buf.indexOf(0x0a, at);
        if (nl < 0) throw new UsageError('git cat-file --batch output ended early');
        const header = buf.subarray(at, nl).toString('utf8');
        const m = /^([0-9a-f]{40}) (\w+) (\d+)$/.exec(header);
        if (!m || m[1] !== id || m[2] !== type)
            throw new UsageError(`git cat-file --batch printed ${JSON.stringify(header.slice(0, 80))} for ${id.slice(0, 12)}`);
        const size = Number(m[3]);
        out.set(id, buf.subarray(nl + 1, nl + 1 + size));
        at = nl + 1 + size + 1;
    }
    return out;
}

export interface CommitInfo {
    sha: string;
    parents: string[];
    message: string;
    subject: string;
}

function readCommits(g: Git, shas: string[]): Map<string, CommitInfo> {
    const out = new Map<string, CommitInfo>();
    const objects = catObjects(g, shas, 'commit');
    for (const sha of shas) {
        const body = (objects.get(sha) ?? Buffer.alloc(0)).toString('utf8');
        const split = body.indexOf('\n\n');
        const header = split < 0 ? body : body.slice(0, split);
        const parents = header
            .split('\n')
            .filter((l) => l.startsWith('parent '))
            .map((l) => l.slice('parent '.length));
        const message = split < 0 ? '' : body.slice(split + 2);
        out.set(sha, { sha, parents, message, subject: message.split(/\r?\n/)[0] ?? '' });
    }
    return out;
}

/** path -> blob id of every file in a commit's tree (an empty map for no commit). */
export function lsTree(g: Git, sha: string | undefined): Map<string, string> {
    const out = new Map<string, string>();
    if (sha === undefined) return out;
    for (const rec of nulFields(gitText(g, ['ls-tree', '-r', '-z', '--full-tree', sha]))) {
        const tab = rec.indexOf('\t');
        const meta = rec.slice(0, tab).split(' ');
        if (tab < 0 || meta.length !== 3) throw new UsageError(`git ls-tree printed ${JSON.stringify(rec.slice(0, 80))}`);
        if (meta[1] === 'blob') out.set(rec.slice(tab + 1), meta[2]);
    }
    return out;
}

export interface Change {
    status: string;
    path: string;
}

/** A non-merge commit's changes against its parent: rename and copy detection off. */
function changesOf(g: Git, sha: string): Change[] {
    const f = nulFields(gitText(g, ['diff-tree', '--no-commit-id', '-r', '--no-renames', '--name-status', '-z', '--root', sha]));
    const out: Change[] = [];
    for (let i = 0; i + 1 < f.length; i += 2) {
        if (!/^[A-Z]$/.test(f[i])) throw new UsageError(`git diff-tree printed ${JSON.stringify(f[i].slice(0, 40))} where a status was expected`);
        out.push({ status: f[i], path: f[i + 1] });
    }
    if (f.length % 2 !== 0) throw new UsageError('git diff-tree output ended inside a record');
    return out;
}

// ---------------------------------------------------------------------------
// Resolution against a git tree
// ---------------------------------------------------------------------------

export interface Resolved {
    /** Repo-relative path of the file the literal names. */
    target: string;
    /** relative: from the literal's own file; root: from the repository root. */
    kind: 'relative' | 'root';
}

/**
 * Resolves literals against one set of repo-relative files (a commit's tree, or the tracked working
 * tree), through resolveSpecifier with a host backed by that set. Paths are case-sensitive, as on CI.
 */
export class TreeResolver {
    readonly base: string;
    readonly files: ReadonlySet<string>;
    readonly host: ts.ModuleResolutionHost;
    private readonly options: ResolverOptions;
    private readonly dirs = new Set<string>();
    private readonly cache = new Map<string, Resolved | null>();

    constructor(root: string, files: Iterable<string>, options: ResolverOptions) {
        this.base = path.resolve(root).replace(/\\/g, '/');
        this.files = new Set(files);
        this.options = options;
        for (const f of this.files) {
            for (let d = path.posix.dirname(f); d !== '.' && !this.dirs.has(d); d = path.posix.dirname(d)) this.dirs.add(d);
        }
        this.host = {
            fileExists: (p: string): boolean => {
                const rel = this.rel(p);
                return rel !== undefined && this.files.has(rel);
            },
            directoryExists: (p: string): boolean => {
                const rel = this.rel(p);
                return rel !== undefined && (rel === '' || this.dirs.has(rel));
            },
            readFile: (): undefined => undefined,
            getCurrentDirectory: (): string => this.base,
            realpath: (p: string): string => p,
            useCaseSensitiveFileNames: true,
        };
    }

    rel(abs: string): string | undefined {
        const p = abs.replace(/\\/g, '/');
        if (p === this.base) return '';
        return p.startsWith(this.base + '/') ? p.slice(this.base.length + 1) : undefined;
    }

    abs(rel: string): string {
        return `${this.base}/${rel}`;
    }

    /** The file a literal (without its ?query) names from `fromRel`, or undefined. */
    resolve(spec: string, fromRel: string): Resolved | undefined {
        const key = `${path.posix.dirname(fromRel)}\0${spec}`;
        const hit = this.cache.get(key);
        if (hit !== undefined) return hit ?? undefined;
        const found = this.lookup(spec, fromRel);
        this.cache.set(key, found ?? null);
        return found;
    }

    /**
     * The file a run of path segments (joined with '/') names, from the file's folder or the root. A
     * run without an extension (`path.join(ROOT, 'src', 'utils', 'logger')`) names the code file it
     * is the stem of, when exactly that path plus a code extension exists.
     */
    resolveRun(joined: string, fromRel: string): Resolved | undefined {
        if (!plausiblePath(joined) || joined.startsWith('/')) return undefined;
        const forms = [joined, ...(path.posix.extname(joined) === '' ? [...CODE_EXTENSIONS].map((e) => joined + e) : [])];
        for (const form of forms) {
            const rel = path.posix.join(path.posix.dirname(fromRel), form);
            if (!rel.startsWith('../') && this.files.has(rel)) return { target: rel, kind: 'relative' };
            const root = path.posix.normalize(form);
            if (!root.startsWith('../') && this.files.has(root)) return { target: root, kind: 'root' };
        }
        return undefined;
    }

    private lookup(spec: string, fromRel: string): Resolved | undefined {
        if (!plausiblePath(spec)) return undefined;
        if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
            const viaTs = resolveSpecifier(spec, this.abs(fromRel), this.options, this.host);
            const rel = viaTs === undefined ? undefined : this.rel(viaTs);
            if (rel !== undefined && this.files.has(rel)) return { target: rel, kind: 'relative' };
            const joined = path.posix.join(path.posix.dirname(fromRel), spec);
            if (this.files.has(joined)) return { target: joined, kind: 'relative' };
            const root = path.posix.normalize(spec.slice(2));
            if (spec.startsWith('./') && this.files.has(root)) return { target: root, kind: 'root' };
            return undefined;
        }
        if (spec.startsWith('/') || spec.startsWith('@') || spec.startsWith('#')) return undefined;
        const root = path.posix.normalize(spec);
        return !root.startsWith('../') && this.files.has(root) ? { target: root, kind: 'root' } : undefined;
    }
}

function plausiblePath(spec: string): boolean {
    return spec.length > 0 && spec.length <= 400 && !/[\s\\:*"<>|]/.test(spec);
}

// ---------------------------------------------------------------------------
// References, tokens and comments
// ---------------------------------------------------------------------------

export interface Ref {
    start: number;
    end: number;
    line: number;
    target: string;
    query: string;
    kind: 'relative' | 'root';
    /** The literal or literals (a join/resolve segment run) the reference spans. */
    literals: ts.StringLiteralLike[];
    /** True when the literals are path-segment arguments of a join/resolve call. */
    run: boolean;
}

const PATH_CALLS = new Set(['join', 'resolve']);

function calleeName(e: ts.Expression): string | undefined {
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    return undefined;
}

export function parseCode(rel: string, text: string): ts.SourceFile {
    const ext = path.posix.extname(rel);
    const kind = ext === '.tsx' ? ts.ScriptKind.TSX : ext === '.js' || ext === '.cjs' || ext === '.mjs' ? ts.ScriptKind.JS : ts.ScriptKind.TS;
    return ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
}

/**
 * Every string literal in a file that names a repository file: a literal that resolves on its own,
 * or a run of literal arguments to a join/resolve call that names a file once joined with '/'.
 * Comments are never read (they are trivia, not nodes).
 */
export function findRefs(sf: ts.SourceFile, fileRel: string, r: TreeResolver): Ref[] {
    const refs: Ref[] = [];
    const consumed = new Set<ts.Node>();
    const add = (literals: ts.StringLiteralLike[], found: Resolved, query: string, run: boolean): void => {
        const start = literals[0].getStart(sf);
        const end = literals[literals.length - 1].end;
        refs.push({ start, end, line: sf.getLineAndCharacterOfPosition(start).line + 1, target: found.target, query, kind: found.kind, literals, run });
        for (const l of literals) consumed.add(l);
    };
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && PATH_CALLS.has(calleeName(node.expression) ?? '')) {
            let run: ts.StringLiteralLike[] = [];
            const flush = (): void => {
                const found = run.length > 0 ? r.resolveRun(run.map((l) => l.text).join('/'), fileRel) : undefined;
                if (found !== undefined) add(run, found, '', true);
                run = [];
            };
            for (const arg of node.arguments) {
                if (ts.isStringLiteralLike(arg)) run.push(arg);
                else flush();
            }
            flush();
        }
        if (ts.isStringLiteralLike(node) && !consumed.has(node)) {
            const q = node.text.indexOf('?');
            const found = r.resolve(q > 0 ? node.text.slice(0, q) : node.text, fileRel);
            if (found !== undefined) add([node], found, q > 0 ? node.text.slice(q) : '', false);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return refs.sort((a, b) => a.start - b.start);
}

export interface Tok {
    canon: string;
    raw: string;
    line: number;
    /** Source position of the token (or comment), for grouping tokens by statement. */
    pos: number;
    ref?: Ref;
}

export interface Span {
    start: number;
    end: number;
    canon: string;
    ref?: Ref;
}

/** The leaf tokens of a file, JSDoc nodes skipped (their text is read as comment trivia). */
function leaves(sf: ts.SourceFile): ts.Node[] {
    const out: ts.Node[] = [];
    const visit = (n: ts.Node): void => {
        if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
        const kids = n.getChildren(sf);
        if (kids.length === 0) {
            if (n.end > n.pos || n.kind === ts.SyntaxKind.EndOfFileToken) out.push(n);
            return;
        }
        for (const k of kids) visit(k);
    };
    visit(sf);
    return out;
}

const triviaScanner = ts.createScanner(ts.ScriptTarget.Latest, false);

/** A comment's text with each line trimmed, so a re-indented block comment is the same comment. */
function normalizeComment(text: string): string {
    return text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .join('\n')
        .trim();
}

export interface Comment {
    text: string;
    pos: number;
}

/** The comments in a stretch of trivia (between two tokens, so no code can confuse the scan). */
function commentsBetween(text: string, start: number, end: number): Comment[] {
    const out: Comment[] = [];
    if (end <= start) return out;
    triviaScanner.setText(text, start, end - start);
    for (let k = triviaScanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = triviaScanner.scan()) {
        if (k === ts.SyntaxKind.SingleLineCommentTrivia || k === ts.SyntaxKind.MultiLineCommentTrivia || k === ts.SyntaxKind.ShebangTrivia) {
            out.push({ text: normalizeComment(triviaScanner.getTokenText()), pos: triviaScanner.getTokenStart() });
        }
    }
    return out;
}

/** Every comment in a file, in order (leading and trailing trivia, JSDoc included). */
export function commentsOf(sf: ts.SourceFile): Comment[] {
    const out: Comment[] = [];
    let prevEnd = 0;
    for (const leaf of leaves(sf)) {
        out.push(...commentsBetween(sf.text, prevEnd, leaf.getStart(sf)));
        prevEnd = leaf.end;
    }
    return out;
}

/**
 * The normalized token stream: whitespace and newlines dropped, comments kept (as `#c <text>`), each
 * span replaced by its canonical token, and tokens wholly inside an excluded range left out.
 */
export function tokenize(sf: ts.SourceFile, spans: Span[] = [], exclude: ReadonlyArray<readonly [number, number]> = []): Tok[] {
    const text = sf.text;
    const out: Tok[] = [];
    const byStart = new Map(spans.map((s) => [s.start, s]));
    const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;
    const trailing = trailingCommas(sf);
    let prevEnd = 0;
    let skipUntil = -1;
    for (const leaf of leaves(sf)) {
        const start = leaf.getStart(sf);
        for (const c of commentsBetween(text, prevEnd, start)) out.push({ canon: `#c ${c.text}`, raw: c.text, line: lineOf(c.pos), pos: c.pos });
        prevEnd = leaf.end;
        if (leaf.kind === ts.SyntaxKind.EndOfFileToken) break;
        if (start < skipUntil || exclude.some(([s, e]) => start >= s && leaf.end <= e)) continue;
        const span = byStart.get(start);
        if (span !== undefined) {
            out.push({ canon: span.canon, raw: text.slice(span.start, span.end), line: lineOf(start), pos: start, ref: span.ref });
            skipUntil = span.end;
            continue;
        }
        if (trailing.has(leaf)) continue;
        const raw = text.slice(start, leaf.end);
        out.push({ canon: raw, raw, line: lineOf(start), pos: start });
    }
    return out;
}

/**
 * A list's trailing comma (`a, b,` before the closing bracket): prettier adds it when a longer
 * specifier wraps a list onto several lines and drops it when a shorter one joins them, and it never
 * changes what the code means, so the stream leaves it out. Kept when it follows an elision
 * (`[a, ,]`), where a comma is an array hole.
 */
function trailingCommas(sf: ts.SourceFile): Set<ts.Node> {
    const out = new Set<ts.Node>();
    const visit = (n: ts.Node): void => {
        if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
        const kids = n.getChildren(sf);
        const last = kids.length >= 2 ? kids[kids.length - 1] : undefined;
        if (n.kind === ts.SyntaxKind.SyntaxList && last?.kind === ts.SyntaxKind.CommaToken && kids[kids.length - 2].kind !== ts.SyntaxKind.OmittedExpression) {
            out.add(last);
        }
        for (const k of kids) visit(k);
    };
    visit(sf);
    return out;
}

export function refSpans(refs: Ref[], canon: (ref: Ref) => string): Span[] {
    return refs.map((ref) => ({ start: ref.start, end: ref.end, canon: canon(ref), ref }));
}

/** Index of the first differing canonical token, or -1 when the streams are equal. */
function firstDiff(a: Tok[], b: Tok[]): number {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i].canon !== b[i].canon) return i;
    return a.length === b.length ? -1 : n;
}

function whereDiff(a: Tok[], b: Tok[], i: number): string {
    const after = b[i] ?? b[b.length - 1];
    const before = a[i] ?? a[a.length - 1];
    return `line ${after?.line ?? 0} (parent line ${before?.line ?? 0})`;
}

// ---------------------------------------------------------------------------
// One side of a commit (the parent's tree or the commit's)
// ---------------------------------------------------------------------------

export class Side {
    readonly tree: Map<string, string>;
    private readonly g: Git;
    private readonly options: ResolverOptions;
    private resolverCache: TreeResolver | undefined;
    private readonly texts = new Map<string, string>();
    private readonly parsed = new Map<string, ts.SourceFile>();

    constructor(g: Git, sha: string | undefined, options: ResolverOptions) {
        this.g = g;
        this.options = options;
        this.tree = lsTree(g, sha);
    }

    get resolver(): TreeResolver {
        this.resolverCache ??= new TreeResolver(this.g.root, this.tree.keys(), this.options);
        return this.resolverCache;
    }

    /** Read every listed path this side holds and has not read yet, in one cat-file call. */
    load(paths: Iterable<string>): void {
        const want = [...new Set(paths)].filter((p) => this.tree.has(p) && !this.texts.has(p));
        const blobs = catObjects(
            this.g,
            want.map((p) => this.tree.get(p) ?? ''),
            'blob',
        );
        for (const p of want) this.texts.set(p, (blobs.get(this.tree.get(p) ?? '') ?? Buffer.alloc(0)).toString('utf8'));
    }

    text(p: string): string {
        if (!this.texts.has(p)) this.load([p]);
        const t = this.texts.get(p);
        if (t === undefined) throw new UsageError(`${p} is not in the tree being read`);
        return t;
    }

    sf(p: string): ts.SourceFile {
        let sf = this.parsed.get(p);
        if (sf === undefined) {
            sf = parseCode(p, this.text(p));
            this.parsed.set(p, sf);
        }
        return sf;
    }

    /** The file's token stream with every reference replaced through `canon`. */
    stream(p: string, canon: (ref: Ref) => string): Tok[] {
        const sf = this.sf(p);
        return tokenize(sf, refSpans(findRefs(sf, p, this.resolver), canon));
    }
}

export interface CommitCtx {
    g: Git;
    info: CommitInfo;
    changes: Change[];
    before: Side;
    after: Side;
}

// ---------------------------------------------------------------------------
// Pure-move rule (AC-5, AC-7, NAC-1)
// ---------------------------------------------------------------------------

function judgeMove(c: CommitCtx): string[] {
    const reasons: string[] = [];
    const deleted: string[] = [];
    const added: string[] = [];
    const modified: string[] = [];
    for (const ch of c.changes) {
        if (ch.status === 'D') deleted.push(ch.path);
        else if (ch.status === 'A') added.push(ch.path);
        else if (ch.status === 'M') modified.push(ch.path);
        else reasons.push(`${ch.path}: change type ${ch.status}`);
    }
    c.before.load([...deleted, ...modified]);
    c.after.load([...added, ...modified]);

    // Pair each deleted path with an added path by normalized content, never by git's similarity.
    const coarse = (side: Side, p: string): string =>
        isCode(p)
            ? 'code\u0001' +
              side
                  .stream(p, (ref) => `«ref${ref.query}»`)
                  .map((t) => t.canon)
                  .join('\u0001')
            : `blob\u0001${side.tree.get(p) ?? ''}`;
    const pool = new Map<string, string[]>();
    for (const a of added) {
        const key = coarse(c.after, a);
        pool.set(key, [...(pool.get(key) ?? []), a]);
    }
    const moves = new Map<string, string>();
    for (const d of deleted) {
        const candidates = pool.get(coarse(c.before, d)) ?? [];
        const pick = candidates.find((a) => path.posix.basename(a) === path.posix.basename(d)) ?? candidates[0];
        if (pick === undefined) {
            reasons.push(`${d}: deleted, and no added file is token-identical to it (a move renames files only)`);
            continue;
        }
        candidates.splice(candidates.indexOf(pick), 1);
        moves.set(d, pick);
    }
    const unpaired = [...pool.values()].flat();
    for (const a of unpaired) reasons.push(`${a}: added, and no deleted file is token-identical to it`);

    const newPaths = new Set(moves.values());
    const canonBefore = (ref: Ref): string => `«ref:${moves.get(ref.target) ?? ref.target}${ref.query}»`;
    const canonAfter = (ref: Ref): string => `«ref:${ref.target}${ref.query}»`;
    for (const [d, a] of moves) {
        if (!isCode(d) || !isCode(a)) continue;
        const tb = c.before.stream(d, canonBefore);
        const ta = c.after.stream(a, canonAfter);
        const i = firstDiff(tb, ta);
        if (i >= 0) reasons.push(`${d} -> ${a}: differs at ${whereDiff(tb, ta, i)} beyond its file references`);
    }
    for (const m of modified) {
        if (isCode(m)) {
            const tb = c.before.stream(m, canonBefore);
            const ta = c.after.stream(m, canonAfter);
            let i = firstDiff(tb, ta);
            if (i < 0) i = tb.findIndex((t, k) => t.raw !== ta[k].raw && !(t.ref !== undefined && ta[k].ref !== undefined && newPaths.has(ta[k].ref.target)));
            if (i >= 0) reasons.push(`${m}: changes more than references to moved files, at ${whereDiff(tb, ta, i)}`);
        } else if (m === 'package.json') {
            const why = packageJsonReason(c.before.text(m), c.after.text(m), moves);
            if (why !== undefined) reasons.push(`package.json: ${why}`);
        } else if (LEDGER_RE.test(m)) {
            const why = ledgerReason(c.before.text(m), c.after.text(m), new Set(deleted));
            if (why !== undefined) reasons.push(`${m}: ${why}`);
        } else {
            reasons.push(`${m}: not a code file; a move changes only code references, package.json scripts and audit ledger rows`);
        }
    }
    // A shim names a path this commit adds, whether or not that path paired with a deleted one.
    reasons.push(...shimReasons(c, [...unpaired.filter(isCode), ...modified.filter(isCode)], new Set(added)));
    reasons.push(...staleReasons(c, new Set(deleted)));
    return reasons;
}

function isReexportOnly(sf: ts.SourceFile): boolean {
    return sf.statements.length > 0 && sf.statements.every((s) => ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined);
}

/** A file that becomes (or is added as) nothing but re-exports of a moved file's new path (AC-7, D-ROLLBACK). */
function shimReasons(c: CommitCtx, paths: string[], newPaths: ReadonlySet<string>): string[] {
    const out: string[] = [];
    for (const p of paths) {
        const sf = c.after.sf(p);
        if (!isReexportOnly(sf) || (c.before.tree.has(p) && isReexportOnly(c.before.sf(p)))) continue;
        const hit = findRefs(sf, p, c.after.resolver).find((ref) => newPaths.has(ref.target));
        if (hit !== undefined) out.push(`${p}: re-exports ${hit.target}, a shim at an old path (AC-7, D-ROLLBACK)`);
    }
    return out;
}

/**
 * Unchanged files that still name a path this commit deletes (AC-7). git grep on the parent's tree
 * finds candidates by file name; the reference finder decides.
 */
export function staleReasons(c: CommitCtx, gone: ReadonlySet<string>): string[] {
    const parent = c.info.parents[0];
    if (gone.size === 0 || parent === undefined) return [];
    const needles = new Set<string>();
    for (const p of gone) {
        const base = path.posix.basename(p);
        needles.add(base.replace(/\.[^.]+$/, ''));
        if (/^index\./.test(base)) needles.add(path.posix.basename(path.posix.dirname(p)));
    }
    const args = ['grep', '-z', '-l', '-I', '--no-textconv', '-F'];
    for (const n of needles) if (n !== '' && n !== '.') args.push('-e', n);
    const r = gitRun(c.g, [...args, parent, '--', ...CODE_PATHSPECS]);
    if (r.status === 1) return [];
    if (r.status !== 0) throw new UsageError(`git grep failed (exit ${r.status}): ${r.stderr.trim()}`);
    const changed = new Set(c.changes.map((ch) => ch.path));
    const files = nulFields(r.stdout.toString('utf8'))
        .map((f) => (f.startsWith(`${parent}:`) ? f.slice(parent.length + 1) : f))
        .filter((f) => isCode(f) && !changed.has(f) && c.before.tree.has(f));
    c.before.load(files);
    const out: string[] = [];
    for (const f of files) {
        const hit = findRefs(c.before.sf(f), f, c.before.resolver).find((ref) => gone.has(ref.target));
        if (hit !== undefined) out.push(`${f}:${hit.line} still names ${hit.target}, which this commit deletes (AC-7)`);
    }
    return out;
}

function packageJsonReason(before: string, after: string, moves: ReadonlyMap<string, string>): string | undefined {
    let b: Record<string, unknown>;
    let a: Record<string, unknown>;
    try {
        b = JSON.parse(before) as Record<string, unknown>;
        a = JSON.parse(after) as Record<string, unknown>;
    } catch {
        return 'not valid JSON';
    }
    const { scripts: sb = {}, ...restB } = b;
    const { scripts: sa = {}, ...restA } = a;
    if (JSON.stringify(restB) !== JSON.stringify(restA)) return 'a field other than scripts changed';
    const eb = Object.entries(sb as Record<string, string>);
    const ea = Object.entries(sa as Record<string, string>);
    if (JSON.stringify(eb.map(([k]) => k)) !== JSON.stringify(ea.map(([k]) => k))) return 'the scripts keys changed';
    for (let i = 0; i < eb.length; i++) {
        const tb = String(eb[i][1]).split(/(\s+)/);
        const ta = String(ea[i][1]).split(/(\s+)/);
        if (tb.length !== ta.length) return `script ${eb[i][0]} changed more than a moved path`;
        for (let k = 0; k < tb.length; k++) {
            if (tb[k] === ta[k]) continue;
            const dot = tb[k].startsWith('./') ? './' : '';
            const moved = moves.get(path.posix.normalize(tb[k]));
            if (moved === undefined || ta[k] !== dot + moved) return `script ${eb[i][0]} changed ${JSON.stringify(tb[k])}, not a moved path`;
        }
    }
    return undefined;
}

/** A ledger may only lose rows whose path the commit deletes (the Phase 26 rule). */
function ledgerReason(before: string, after: string, deleted: ReadonlySet<string>): string | undefined {
    let b: unknown;
    let a: unknown;
    try {
        b = JSON.parse(before);
        a = JSON.parse(after);
    } catch {
        return 'not valid JSON';
    }
    if (!Array.isArray(b) || !Array.isArray(a)) return 'not a ledger array';
    const pathOf = (row: unknown): string => (typeof row === 'object' && row !== null ? String((row as { path?: unknown }).path) : '');
    let j = 0;
    for (const row of b as unknown[]) {
        if (j < a.length && JSON.stringify(row) === JSON.stringify(a[j])) j++;
        else if (!deleted.has(pathOf(row))) return `the row for ${pathOf(row)} changed or was removed, and the commit does not delete that path`;
    }
    return j === a.length ? undefined : 'a row was added';
}

// ---------------------------------------------------------------------------
// Split rule (AC-6, AC-8, NAC-1, NAC-3)
// ---------------------------------------------------------------------------

function unwrapExpression(e: ts.Expression): ts.Expression {
    let cur = e;
    while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
    return cur;
}

/** String literals in module-specifier positions: import(), typeof import(), the vi.mock family, require, *.resolve. */
function specifierLiterals(root: ts.Node): Set<ts.Node> {
    const out = new Set<ts.Node>();
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0])) {
            const callee = n.expression;
            const isSpecifierCall =
                callee.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(callee) && callee.text === 'require') ||
                (ts.isPropertyAccessExpression(callee) &&
                    (SPECIFIER_METHODS.has(callee.name.text) ||
                        (callee.name.text === 'resolve' &&
                            ((ts.isIdentifier(callee.expression) && callee.expression.text === 'require') || ts.isCallExpression(callee.expression)))));
            if (isSpecifierCall) out.add(n.arguments[0]);
        }
        if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) out.add(n.argument.literal);
        ts.forEachChild(n, visit);
    };
    visit(root);
    return out;
}

/**
 * Task 1's reference normalization, with one addition: a literal in a specifier position whose
 * target is a src module the commit changes, adds or deletes becomes one placeholder, so a specifier
 * re-targeted to the module a symbol moved to keeps its statement's hash.
 */
function splitSpans(side: Side, f: string, changedSrc: ReadonlySet<string>): Span[] {
    const sf = side.sf(f);
    const specifiers = specifierLiterals(sf);
    return refSpans(findRefs(sf, f, side.resolver), (ref) =>
        ref.literals.length === 1 && specifiers.has(ref.literals[0]) && changedSrc.has(ref.target)
            ? `«split-ref${ref.query}»`
            : `«ref:${ref.target}${ref.query}»`,
    );
}

function isImportLike(s: ts.Statement): s is ts.ImportDeclaration | ts.ExportDeclaration {
    return ts.isImportDeclaration(s) || ts.isExportDeclaration(s);
}

/** Positions of `export` and `default` keywords that only change a statement's visibility. */
function exportKeywordPositions(sf: ts.SourceFile, s: ts.Statement): Set<number> {
    const out = new Set<number>();
    if (ts.isExportAssignment(s)) {
        if (!s.isExportEquals)
            for (const k of s.getChildren(sf)) if (k.kind === ts.SyntaxKind.ExportKeyword || k.kind === ts.SyntaxKind.DefaultKeyword) out.add(k.getStart(sf));
        return out;
    }
    for (const m of ts.canHaveModifiers(s) ? (ts.getModifiers(s) ?? []) : []) {
        if (m.kind === ts.SyntaxKind.ExportKeyword || m.kind === ts.SyntaxKind.DefaultKeyword) out.add(m.getStart(sf));
    }
    return out;
}

interface Counted {
    count: number;
    where: string;
}

function bump(map: Map<string, Counted>, key: string, where: string, by: number): void {
    const cur = map.get(key);
    if (cur === undefined) map.set(key, { count: by, where });
    else cur.count += by;
}

/** Adds (+1) or removes (-1) each non-import top-level statement's hash, export modifiers stripped. */
function countStatements(map: Map<string, Counted>, side: Side, f: string, changedSrc: ReadonlySet<string>, by: number): void {
    const sf = side.sf(f);
    const toks = tokenize(sf, splitSpans(side, f, changedSrc));
    let k = 0;
    for (const s of sf.statements) {
        const start = s.getStart(sf);
        while (k < toks.length && toks[k].pos < start) k++;
        if (isImportLike(s)) continue;
        const strip = exportKeywordPositions(sf, s);
        const parts: string[] = [];
        for (let j = k; j < toks.length && toks[j].pos < s.end; j++) if (!strip.has(toks[j].pos)) parts.push(toks[j].canon);
        bump(map, parts.join('\u0001'), `${f}:${sf.getLineAndCharacterOfPosition(start).line + 1}`, by);
    }
}

function countComments(map: Map<string, Counted>, side: Side, f: string, by: number): void {
    const sf = side.sf(f);
    for (const c of commentsOf(sf)) bump(map, c.text, `${f}:${sf.getLineAndCharacterOfPosition(c.pos).line + 1}`, by);
}

/** Every key whose count before and after differs (the map holds after - before). */
function multisetReasons(map: Map<string, Counted>, what: string, show: (key: string) => string): string[] {
    const out: string[] = [];
    for (const [key, v] of map) {
        if (v.count === 0) continue;
        out.push(`${what} ${show(key)} (first at ${v.where}) appears ${Math.abs(v.count)} time(s) ${v.count > 0 ? 'more' : 'fewer'} after the commit`);
    }
    return out;
}

function shortText(text: string): string {
    const one = text.replace(/\s+/g, ' ');
    return JSON.stringify(one.length > 60 ? `${one.slice(0, 57)}...` : one);
}

/** The comment multiset over the commit's changed src files, before and after (NAC-3). */
function commentReasons(c: CommitCtx, beforeFiles: string[], afterFiles: string[]): string[] {
    const comments = new Map<string, Counted>();
    for (const f of afterFiles) countComments(comments, c.after, f, 1);
    for (const f of beforeFiles) countComments(comments, c.before, f, -1);
    return multisetReasons(comments, 'comment', shortText);
}

interface Composition {
    array: ts.ArrayLiteralExpression;
    type: ts.IntersectionTypeNode | undefined;
}

/** A test helper's one marked composition list and its typeof-import intersection, if any. */
function findComposition(sf: ts.SourceFile): Composition | undefined {
    const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line;
    const markerLines = new Set(
        commentsOf(sf)
            .filter((cm) => cm.text === COMPOSITION_MARKER)
            .map((cm) => lineOf(cm.pos)),
    );
    const arrays: ts.ArrayLiteralExpression[] = [];
    let type: ts.IntersectionTypeNode | undefined;
    for (const s of sf.statements) {
        if (ts.isVariableStatement(s) && s.declarationList.declarations.length === 1) {
            const init = s.declarationList.declarations[0].initializer;
            const arr = init === undefined ? undefined : unwrapExpression(init);
            const marked = markerLines.has(lineOf(s.getStart(sf))) || markerLines.has(lineOf(s.end));
            if (marked && arr !== undefined && ts.isArrayLiteralExpression(arr) && arr.elements.every((e) => ts.isStringLiteralLike(e))) arrays.push(arr);
        }
        if (type === undefined && ts.isTypeAliasDeclaration(s)) {
            let t: ts.TypeNode = s.type;
            while (ts.isParenthesizedTypeNode(t)) t = t.type;
            if (ts.isIntersectionTypeNode(t) && t.types.every((m) => ts.isImportTypeNode(m) && m.isTypeOf)) type = t;
        }
    }
    return arrays.length === 1 ? { array: arrays[0], type } : undefined;
}

/** A composition list's entries, less those naming src modules the commit changes, adds or deletes. */
function compositionEntries(side: Side, f: string, nodes: readonly ts.Node[], changedSrc: ReadonlySet<string>): string {
    const kept: string[] = [];
    for (const n of nodes) {
        const lit = ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) ? n.argument.literal : n;
        const text = ts.isStringLiteralLike(lit) ? lit.text : n.getText();
        const q = text.indexOf('?');
        const target = side.resolver.resolve(q > 0 ? text.slice(0, q) : text, f)?.target;
        if (target === undefined || !changedSrc.has(target)) kept.push(text);
    }
    return JSON.stringify(kept);
}

/** Bindings of the top-level import and export-from declarations, each with its normalized source. */
function importShape(side: Side, f: string, changedSrc: ReadonlySet<string>): string[] {
    const sf = side.sf(f);
    const out: string[] = [];
    for (const s of sf.statements) {
        if (!isImportLike(s)) continue;
        const spec = s.moduleSpecifier;
        if (spec === undefined || !ts.isStringLiteral(spec)) {
            out.push(`local ${s.getText(sf)}`);
            continue;
        }
        const q = spec.text.indexOf('?');
        const target = side.resolver.resolve(q > 0 ? spec.text.slice(0, q) : spec.text, f)?.target;
        const from = (target === undefined ? spec.text : changedSrc.has(target) ? '«split-ref»' : target) + (q > 0 ? spec.text.slice(q) : '');
        if (ts.isImportDeclaration(s)) {
            const clause = s.importClause;
            if (clause === undefined) out.push(`import-for-effect ${from}`);
            else {
                const typeOnly = clause.isTypeOnly ? 'type ' : '';
                if (clause.name !== undefined) out.push(`import ${typeOnly}default as ${clause.name.text} from ${from}`);
                const nb = clause.namedBindings;
                if (nb !== undefined && ts.isNamespaceImport(nb)) out.push(`import ${typeOnly}* as ${nb.name.text} from ${from}`);
                if (nb !== undefined && ts.isNamedImports(nb)) {
                    for (const el of nb.elements) {
                        out.push(
                            `import ${clause.isTypeOnly || el.isTypeOnly ? 'type ' : ''}${(el.propertyName ?? el.name).text} as ${el.name.text} from ${from}`,
                        );
                    }
                }
            }
        } else {
            const typeOnly = s.isTypeOnly ? 'type ' : '';
            const ec = s.exportClause;
            if (ec === undefined) out.push(`export ${typeOnly}* from ${from}`);
            else if (ts.isNamespaceExport(ec)) out.push(`export ${typeOnly}* as ${ec.name.text} from ${from}`);
            else
                for (const el of ec.elements)
                    out.push(`export ${typeOnly || (el.isTypeOnly ? 'type ' : '')}${(el.propertyName ?? el.name).text} as ${el.name.text} from ${from}`);
        }
    }
    return out.sort();
}

/**
 * A test, scripts or root config file changed in a split: Task 1's rule, except that import
 * declarations may be regrouped and a specifier may be re-targeted between src modules the commit
 * changes, adds or deletes; a marked composition list may gain or lose entries for those modules only.
 */
function testFileReason(c: CommitCtx, f: string, changedSrc: ReadonlySet<string>): string | undefined {
    const sb = c.before.sf(f);
    const sa = c.after.sf(f);
    const cb = findComposition(sb);
    const ca = findComposition(sa);
    const spans = (side: Side, sf: ts.SourceFile, comp: Composition | undefined): Span[] => {
        const extra: Span[] = [];
        if (cb !== undefined && ca !== undefined && comp !== undefined) {
            extra.push({ start: comp.array.getStart(sf), end: comp.array.end, canon: '«composition-array»' });
            if (comp.type !== undefined) extra.push({ start: comp.type.getStart(sf), end: comp.type.end, canon: '«composition-type»' });
        }
        const inside = (sp: Span): boolean => extra.some((e) => sp.start >= e.start && sp.end <= e.end);
        return [...extra, ...splitSpans(side, f, changedSrc).filter((sp) => !inside(sp))];
    };
    const importRanges = (sf: ts.SourceFile): Array<readonly [number, number]> =>
        sf.statements.filter(isImportLike).map((s) => [s.getStart(sf), s.end] as const);
    const tb = tokenize(sb, spans(c.before, sb, cb), importRanges(sb));
    const ta = tokenize(sa, spans(c.after, sa, ca), importRanges(sa));
    const i = firstDiff(tb, ta);
    if (i >= 0) return `changes more than specifiers re-targeted to modules this split changes, at ${whereDiff(tb, ta, i)} (NAC-1)`;
    if (JSON.stringify(importShape(c.before, f, changedSrc)) !== JSON.stringify(importShape(c.after, f, changedSrc))) {
        return 'its import declarations change more than specifiers re-targeted to modules this split changes (NAC-1)';
    }
    if (cb !== undefined && ca !== undefined) {
        if (compositionEntries(c.before, f, cb.array.elements, changedSrc) !== compositionEntries(c.after, f, ca.array.elements, changedSrc)) {
            return 'its composition list changes entries for modules this split does not touch';
        }
        if (compositionEntries(c.before, f, cb.type?.types ?? [], changedSrc) !== compositionEntries(c.after, f, ca.type?.types ?? [], changedSrc)) {
            return 'its composition type changes members for modules this split does not touch';
        }
    }
    return undefined;
}

function judgeSplit(c: CommitCtx): string[] {
    const reasons: string[] = [];
    const srcCode = c.changes.filter((ch) => ch.path.startsWith('src/') && isCode(ch.path));
    const changedSrc = new Set(srcCode.map((ch) => ch.path));
    const beforeFiles = srcCode.filter((ch) => ch.status === 'M' || ch.status === 'D').map((ch) => ch.path);
    const afterFiles = srcCode.filter((ch) => ch.status === 'M' || ch.status === 'A').map((ch) => ch.path);
    const deleted = new Set(c.changes.filter((ch) => ch.status === 'D').map((ch) => ch.path));
    c.before.load(c.changes.map((ch) => ch.path));
    c.after.load(c.changes.map((ch) => ch.path));
    for (const ch of c.changes) {
        if (!['A', 'D', 'M'].includes(ch.status)) reasons.push(`${ch.path}: change type ${ch.status}`);
        else if (changedSrc.has(ch.path)) continue;
        else if (isCode(ch.path) && ch.status === 'M') {
            const why = testFileReason(c, ch.path, changedSrc);
            if (why !== undefined) reasons.push(`${ch.path}: ${why}`);
        } else if (LEDGER_RE.test(ch.path) && ch.status === 'M') {
            const why = ledgerReason(c.before.text(ch.path), c.after.text(ch.path), deleted);
            if (why !== undefined) reasons.push(`${ch.path}: ${why}`);
        } else {
            reasons.push(
                `${ch.path}: ${ch.status === 'M' ? 'changed' : ch.status === 'A' ? 'added' : 'deleted'}; a split changes src files, and elsewhere only specifiers and ledger rows`,
            );
        }
    }
    // AC-6: the multiset, with counts, of non-import top-level statements over the changed src files.
    const statements = new Map<string, Counted>();
    for (const f of afterFiles) countStatements(statements, c.after, f, changedSrc, 1);
    for (const f of beforeFiles) countStatements(statements, c.before, f, changedSrc, -1);
    reasons.push(...multisetReasons(statements, 'statement', (key) => shortText(key.split('\u0001').join(' '))));
    // NAC-3: the comment multiset over the same files.
    reasons.push(...commentReasons(c, beforeFiles, afterFiles));
    // AC-8: an emptied file is deleted; only an index.ts barrel may hold nothing but export-from.
    for (const f of afterFiles) {
        const sf = c.after.sf(f);
        if (sf.statements.some((s) => !isImportLike(s))) continue;
        const barrel = path.posix.basename(f) === 'index.ts' && isReexportOnly(sf);
        if (!barrel)
            reasons.push(
                `${f}: holds no statement of its own after the split; an emptied file is deleted in the same commit, and only an index.ts barrel may only re-export (AC-8)`,
            );
    }
    reasons.push(...staleReasons(c, new Set([...deleted].filter((p) => changedSrc.has(p)))));
    return reasons;
}

// ---------------------------------------------------------------------------
// Break-up rule (D-04, NAC-3, AC-18 await half)
// ---------------------------------------------------------------------------

interface BreakUp {
    file: string;
    fn: string;
}

function breakUpTrailers(message: string): { items: BreakUp[]; malformed: string[] } {
    const items: BreakUp[] = [];
    const malformed: string[] = [];
    for (const line of message.split(/\r?\n/).slice(1)) {
        if (!BREAK_UP_ANY_RE.test(line)) continue;
        const m = BREAK_UP_RE.exec(line);
        if (m) items.push({ file: m[1], fn: m[2] });
        else malformed.push(line);
    }
    return { items, malformed };
}

type FnNode = ts.FunctionLikeDeclaration;

function asFunction(e: ts.Expression | undefined): FnNode | undefined {
    const u = e === undefined ? undefined : unwrapExpression(e);
    return u !== undefined && (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) ? u : undefined;
}

/** A file's named functions: declarations, const-bound function expressions, and Class.member. */
function namedFunctions(sf: ts.SourceFile): Map<string, FnNode> {
    const out = new Map<string, FnNode>();
    for (const s of sf.statements) {
        if (ts.isFunctionDeclaration(s) && s.name !== undefined && s.body !== undefined) out.set(s.name.text, s);
        if (ts.isVariableStatement(s)) {
            for (const d of s.declarationList.declarations) {
                const fn = asFunction(d.initializer);
                if (ts.isIdentifier(d.name) && fn !== undefined) out.set(d.name.text, fn);
            }
        }
        if (ts.isClassDeclaration(s) && s.name !== undefined) {
            for (const m of s.members) {
                const name = ts.isConstructorDeclaration(m)
                    ? 'constructor'
                    : m.name !== undefined && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name))
                      ? m.name.text
                      : undefined;
                const fn = ts.isPropertyDeclaration(m)
                    ? asFunction(m.initializer)
                    : ts.isFunctionLike(m) && 'body' in m && m.body !== undefined
                      ? (m as FnNode)
                      : undefined;
                if (name !== undefined && fn !== undefined) out.set(`${s.name.text}.${name}`, fn);
            }
        }
    }
    return out;
}

function countAwaits(fn: ts.Node): number {
    let n = 0;
    const visit = (x: ts.Node): void => {
        if (ts.isAwaitExpression(x) || (ts.isForOfStatement(x) && x.awaitModifier !== undefined)) n++;
        ts.forEachChild(x, visit);
    };
    visit(fn);
    return n;
}

/** The short name a call targets: `f()`, `this.f()` or `Name.f()`. */
function calledName(call: ts.CallExpression): string | undefined {
    const e = call.expression;
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e) && (e.expression.kind === ts.SyntaxKind.ThisKeyword || ts.isIdentifier(e.expression))) return e.name.text;
    return undefined;
}

function calls(fn: ts.Node): { all: string[]; awaited: string[] } {
    const all: string[] = [];
    const awaited: string[] = [];
    const visit = (x: ts.Node): void => {
        if (ts.isCallExpression(x)) {
            const name = calledName(x);
            if (name !== undefined) all.push(name);
        }
        if (ts.isAwaitExpression(x)) {
            const inner = unwrapExpression(x.expression);
            const name = ts.isCallExpression(inner) ? calledName(inner) : undefined;
            if (name !== undefined) awaited.push(name);
        }
        ts.forEachChild(x, visit);
    };
    visit(fn);
    return { all, awaited };
}

/**
 * D-04: for each trailer, awaits in the function at the parent (before) against the function plus the
 * new helpers it reaches by calls (after), and the awaited calls to those helpers (added). Passes when
 * after - before == added. A new function that no broken-up function reaches fails too, so a helper
 * whose call was dropped cannot balance the count. Comments over the changed src files are unchanged.
 */
function judgeBreakUp(c: CommitCtx, items: BreakUp[], verdict: Verdict): void {
    const srcCode = c.changes.filter((ch) => ch.path.startsWith('src/') && isCode(ch.path));
    const beforeFiles = srcCode.filter((ch) => ch.status !== 'A').map((ch) => ch.path);
    const afterFiles = srcCode.filter((ch) => ch.status !== 'D').map((ch) => ch.path);
    c.before.load([...beforeFiles, ...items.map((i) => i.file)]);
    c.after.load([...afterFiles, ...items.map((i) => i.file)]);
    verdict.reasons.push(...commentReasons(c, beforeFiles, afterFiles));
    const collect = (side: Side, files: string[]): Map<string, FnNode> => {
        const out = new Map<string, FnNode>();
        for (const f of new Set(files)) if (side.tree.has(f) && isCode(f)) for (const [name, fn] of namedFunctions(side.sf(f))) out.set(`${f}#${name}`, fn);
        return out;
    };
    const trailerFiles = items.map((i) => i.file);
    const beforeFns = collect(c.before, [...beforeFiles, ...trailerFiles]);
    const afterFns = collect(c.after, [...afterFiles, ...trailerFiles]);
    const newByShort = new Map<string, string[]>();
    for (const key of afterFns.keys()) {
        if (beforeFns.has(key)) continue;
        const short =
            key
                .slice(key.indexOf('#') + 1)
                .split('.')
                .pop() ?? '';
        newByShort.set(short, [...(newByShort.get(short) ?? []), key]);
    }
    const reachedByAny = new Set<string>();
    for (const item of items) {
        const key = `${item.file}#${item.fn}`;
        const before = beforeFns.get(key);
        const after = afterFns.get(key);
        if (before === undefined) {
            verdict.reasons.push(`Break-up ${key}: no such function at the parent commit`);
            continue;
        }
        if (after === undefined) {
            verdict.reasons.push(`Break-up ${key}: the function no longer exists after the commit`);
            continue;
        }
        const reached = new Set<string>();
        const queue: FnNode[] = [after];
        let afterAwaits = 0;
        let helperCalls = 0;
        while (queue.length > 0) {
            const fn = queue.shift() as FnNode;
            afterAwaits += countAwaits(fn);
            const { all, awaited } = calls(fn);
            helperCalls += awaited.filter((name) => newByShort.has(name)).length;
            for (const name of all) {
                for (const k of newByShort.get(name) ?? []) {
                    if (reached.has(k)) continue;
                    reached.add(k);
                    queue.push(afterFns.get(k) as FnNode);
                }
            }
        }
        for (const k of reached) reachedByAny.add(k);
        const beforeAwaits = countAwaits(before);
        verdict.notes.push(`break-up ${key}: awaits before=${beforeAwaits} after=${afterAwaits} awaited-helper-calls=${helperCalls}`);
        if (afterAwaits - beforeAwaits !== helperCalls) {
            verdict.reasons.push(
                `Break-up ${key}: awaits after - before = ${afterAwaits - beforeAwaits}, but ${helperCalls} awaited helper call(s) were added (D-04)`,
            );
        }
    }
    for (const keys of newByShort.values()) {
        for (const k of keys) if (!reachedByAny.has(k)) verdict.reasons.push(`${k}: a new function that no broken-up function calls (D-04)`);
    }
}

// ---------------------------------------------------------------------------
// Invariant-file rule (AC-47; CONTEXT D-14 'AC-47 files')
// ---------------------------------------------------------------------------

function readBaseline(repo: string): Set<string> {
    const file = path.join(repo, BASELINE_REL);
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        throw new UsageError(`cannot read the invariant baseline ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const files = (parsed as { files?: unknown }).files;
    if (!Array.isArray(files) || files.length === 0) throw new UsageError(`${file} lists no invariant files`);
    return new Set(files.map((f) => String((f as { path?: unknown }).path)));
}

function isFunctionBoundary(n: ts.Node): boolean {
    return ts.isFunctionLike(n) || ts.isClassLike(n);
}

/** A statement that itself (not a nested function) awaits a dynamic import() call. */
function awaitsDynamicImport(stmt: ts.Statement): boolean {
    let found = false;
    const visit = (n: ts.Node): void => {
        if (found || isFunctionBoundary(n)) return;
        if (ts.isAwaitExpression(n)) {
            let e: ts.Expression = n.expression;
            while (ts.isParenthesizedExpression(e)) e = e.expression;
            if (ts.isCallExpression(e) && e.expression.kind === ts.SyntaxKind.ImportKeyword) found = true;
        }
        ts.forEachChild(n, visit);
    };
    visit(stmt);
    return found;
}

/** D-14's init statements and initForTest imports in a file, as exclusion ranges. */
function initShape(sf: ts.SourceFile, fileRel: string, r: TreeResolver): { inits: number; imports: number; ranges: Array<readonly [number, number]> } {
    const ranges: Array<readonly [number, number]> = [];
    let inits = 0;
    let imports = 0;
    const visitList = (statements: ts.NodeArray<ts.Statement>): void => {
        statements.forEach((s, i) => {
            if (i > 0 && s.getText(sf) === 'await initForTest();' && awaitsDynamicImport(statements[i - 1])) {
                inits++;
                ranges.push([s.getStart(sf), s.end]);
            }
        });
    };
    const visit = (n: ts.Node): void => {
        if (ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n)) visitList(n.statements);
        ts.forEachChild(n, visit);
    };
    visit(sf);
    for (const s of sf.statements) {
        if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
        const clause = s.importClause;
        const named = clause?.namedBindings;
        if (clause === undefined || clause.isTypeOnly || clause.name !== undefined || named === undefined || !ts.isNamedImports(named)) continue;
        const only = named.elements.length === 1 ? named.elements[0] : undefined;
        if (
            only === undefined ||
            only.isTypeOnly ||
            only.name.text !== 'initForTest' ||
            (only.propertyName !== undefined && only.propertyName.text !== 'initForTest')
        )
            continue;
        if (r.resolve(s.moduleSpecifier.text, fileRel)?.target !== INIT_SETUP_REL) continue;
        imports++;
        ranges.push([s.getStart(sf), s.end]);
    }
    return { inits, imports, ranges };
}

/** The reason an invariant file's change is not exactly D-14's init lines and import, or undefined. */
function initOnlyReason(c: CommitCtx, p: string): string | undefined {
    const sb = c.before.sf(p);
    const sa = c.after.sf(p);
    const b = initShape(sb, p, c.before.resolver);
    const a = initShape(sa, p, c.after.resolver);
    if (a.imports > 1) return 'more than one initForTest import declaration';
    if (a.inits < b.inits || a.imports < b.imports) return 'removes a D-14 init line or its import';
    const tb = tokenize(sb, [], b.ranges);
    const ta = tokenize(sa, [], a.ranges);
    const i = firstDiff(tb, ta);
    return i < 0 ? undefined : `changes more than D-14's init lines, first at ${whereDiff(tb, ta, i)}`;
}

function firstDifferingLine(before: string, after: string): number {
    const b = before.split(/\r?\n/);
    const a = after.split(/\r?\n/);
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + 1;
    return 0;
}

// D-38 (operator, 2026-12-17; 27-CONTEXT.md "Mid-execution rulings"): the one pinned exception to the
// invariant-file rule. Commit 040589e (plan 27-20) rewrote a stale comment in boot.test.ts outside a
// move commit. The rule accepts exactly this commit on exactly this file, and only while the file at
// the commit and at its parent are the same code once comments are removed (codeTokens below). Any
// other commit or file, or any code difference in this one, still fails. Not a list: no other entry.
const D38_SHA = '040589e785ddf4f9ef43315e69e8e20da694af37';
const D38_PATH = 'test/realpath/ordering/boot.test.ts';
const D38_NOTE = 'pinned exception D-38, comment-only';

/**
 * A file's code tokens from the parsed AST: the source text of every leaf token, comments (JSDoc
 * included) and whitespace left out. Two files with equal streams differ only in comments and layout.
 */
function codeTokens(sf: ts.SourceFile): string[] {
    return leaves(sf)
        .filter((leaf) => leaf.kind !== ts.SyntaxKind.EndOfFileToken)
        .map((leaf) => sf.text.slice(leaf.getStart(sf), leaf.end));
}

/** True when the two texts parse to the same code token stream (they differ only in comments or layout). */
export function sameCodeIgnoringComments(rel: string, before: string, after: string): boolean {
    const b = codeTokens(parseCode(rel, before));
    const a = codeTokens(parseCode(rel, after));
    return b.length === a.length && b.every((t, i) => t === a[i]);
}

function judgeInvariant(c: CommitCtx, type: string, baseline: ReadonlySet<string>, notes: string[]): string[] {
    const out: string[] = [];
    for (const ch of c.changes) {
        if (!baseline.has(ch.path) || type === 'move') continue;
        if (ch.status !== 'M') {
            out.push(`${ch.path}: invariant test file ${ch.status === 'D' ? 'deleted' : 'added or retyped'} outside a move commit (AC-47)`);
        } else if (type === 'test') {
            const why = initOnlyReason(c, ch.path);
            if (why !== undefined) out.push(`${ch.path}: invariant test file ${why} (AC-47, D-14)`);
        } else if (c.info.sha === D38_SHA && ch.path === D38_PATH) {
            const before = c.before.text(ch.path);
            const after = c.after.text(ch.path);
            if (sameCodeIgnoringComments(ch.path, before, after)) {
                notes.push(`PASS invariant (${D38_NOTE}) ${c.info.sha.slice(0, 7)} ${ch.path}`);
            } else {
                out.push(
                    `${ch.path}: invariant test file changed outside a move commit with a code change, first at line ${firstDifferingLine(before, after)} (AC-47; D-38 covers comments only)`,
                );
            }
        } else {
            const line = firstDifferingLine(c.before.text(ch.path), c.after.text(ch.path));
            out.push(`${ch.path}: invariant test file changed outside a move commit, first at line ${line} (AC-47)`);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Commit selection and the verdict
// ---------------------------------------------------------------------------

export interface Verdict {
    rule: string;
    reasons: string[];
    notes: string[];
}

interface RunCtx {
    g: Git;
    options: ResolverOptions;
    baseline: Set<string>;
}

function judgeCommit(run: RunCtx, info: CommitInfo): Verdict {
    if (info.parents.length > 1) throw new UsageError(`${info.sha.slice(0, 7)} is a merge commit; judge the commits it brings in`);
    const type = SUBJECT_RE.exec(info.subject)?.[1] ?? '';
    const changes = changesOf(run.g, info.sha);
    let sides: { before: Side; after: Side } | undefined;
    const ctx = (): CommitCtx => {
        sides ??= { before: new Side(run.g, info.parents[0], run.options), after: new Side(run.g, info.sha, run.options) };
        return { g: run.g, info, changes, ...sides };
    };
    const touchesInvariant = changes.some((ch) => run.baseline.has(ch.path));
    const verdict: Verdict = { rule: touchesInvariant ? 'invariant' : 'none', reasons: [], notes: [] };
    const trailers = breakUpTrailers(info.message);
    const hasTrailer = trailers.items.length > 0 || trailers.malformed.length > 0;
    if (type === 'move') {
        verdict.rule = 'move';
        verdict.reasons.push(...judgeMove(ctx()));
    } else if (type === 'split') {
        verdict.rule = 'split';
        verdict.reasons.push(...judgeSplit(ctx()));
    } else if (hasTrailer) {
        verdict.rule = 'break-up';
        for (const line of trailers.malformed) verdict.reasons.push(`malformed trailer ${JSON.stringify(line)} (expected "Break-up: <path>#<function>")`);
        judgeBreakUp(ctx(), trailers.items, verdict);
    }
    if (hasTrailer && (type === 'move' || type === 'split')) {
        verdict.reasons.push('a Break-up trailer belongs on a refactor( commit of its own, never in a move or split (D-04)');
    }
    if (touchesInvariant) verdict.reasons.push(...judgeInvariant(ctx(), type, run.baseline, verdict.notes));
    return verdict;
}

function allNonMerges(g: Git): string[] {
    return shaList(gitText(g, ['rev-list', '--no-merges', '--reverse', '--topo-order', 'HEAD']), 'git rev-list');
}

function scopeOf(subject: string): string | undefined {
    return SUBJECT_RE.exec(subject)?.[2];
}

/** The commits a mode names, oldest first. */
function selectCommits(g: Git, mode: string, value: string): CommitInfo[] {
    if (mode === '--rev') {
        const sha = gitText(g, ['rev-parse', '--verify', '--end-of-options', `${value}^{commit}`]).trim();
        if (!SHA_RE.test(sha)) throw new UsageError(`--rev ${JSON.stringify(value)} is not a commit`);
        return [readCommits(g, [sha]).get(sha) as CommitInfo];
    }
    if (mode === '--range') {
        const m = /^([^.\s]+)\.\.([^.\s]+)$/.exec(value);
        if (!m) throw new UsageError(`--range takes <a>..<b>, got ${JSON.stringify(value)}`);
        const shas = shaList(gitText(g, ['rev-list', '--no-merges', '--reverse', '--topo-order', `${m[1]}..${m[2]}`, '--']), 'git rev-list');
        const infos = readCommits(g, shas);
        return shas.map((s) => infos.get(s) as CommitInfo);
    }
    const phase = mode === '--plan' ? value.split('-')[0] : value;
    if (mode === '--plan' && !/^\d+-\d+$/.test(value)) throw new UsageError(`--plan takes <phase>-<plan> such as 27-03, got ${JSON.stringify(value)}`);
    if (mode === '--phase' && !/^\d+$/.test(value)) throw new UsageError(`--phase takes a phase number such as 27, got ${JSON.stringify(value)}`);
    const shas = allNonMerges(g);
    const infos = readCommits(g, shas);
    const all = shas.map((s) => infos.get(s) as CommitInfo);
    const first = all.findIndex((i) => scopeOf(i.subject)?.startsWith(`${phase}-`) === true);
    if (first < 0) return [];
    return all.slice(first).filter((i) => {
        const scope = scopeOf(i.subject);
        return mode === '--plan' ? scope === value : scope?.startsWith(`${phase}-`) === true;
    });
}

interface Args {
    repo: string;
    mode: string;
    value: string;
}

function parseArgs(argv: string[]): Args {
    const usage = 'usage: check-restructure-commit.ts [--repo <dir>] (--rev <sha> | --range <a>..<b> | --plan <27-NN> | --phase <27>)';
    let repo = REPO_ROOT;
    let mode: string | undefined;
    let value = '';
    for (let i = 0; i < argv.length; i += 2) {
        const flag = argv[i];
        const v = argv[i + 1];
        if (v === undefined || v === '' || v.startsWith('--')) throw new UsageError(`${usage} (${flag} needs a value)`);
        if (flag === '--repo') repo = path.resolve(v);
        else if (['--rev', '--range', '--plan', '--phase'].includes(flag) && mode === undefined) {
            mode = flag;
            value = v;
        } else throw new UsageError(`${usage} (got ${JSON.stringify(argv)})`);
    }
    if (mode === undefined) throw new UsageError(usage);
    return { repo, mode, value };
}

function reasonText(reasons: string[]): string {
    const shown = reasons.slice(0, MAX_REASONS).join('; ');
    return reasons.length > MAX_REASONS ? `${shown}; (+${reasons.length - MAX_REASONS} more)` : shown;
}

function main(argv: string[]): number {
    const args = parseArgs(argv);
    const g = openGit(args.repo);
    const top = gitText(g, ['rev-parse', '--show-toplevel']).trim();
    if (path.resolve(top) !== path.resolve(args.repo)) throw new UsageError(`--repo ${args.repo} is not the top of a git repository (${top})`);
    const run: RunCtx = { g, options: loadResolverOptions(args.repo), baseline: readBaseline(args.repo) };
    const commits = selectCommits(g, args.mode, args.value);
    if (commits.length === 0) throw new UsageError(`${args.mode} ${args.value}: no commit to judge`);
    let failed = 0;
    for (const info of commits) {
        const v = judgeCommit(run, info);
        for (const note of v.notes) console.log(note);
        const ok = v.reasons.length === 0;
        if (!ok) failed++;
        console.log(`${ok ? 'PASS' : 'FAIL'} ${v.rule} ${info.sha.slice(0, 7)} ${JSON.stringify(info.subject)}${ok ? '' : ` ${reasonText(v.reasons)}`}`);
    }
    console.log(`check-restructure-commit: ${commits.length} commits judged, ${failed} failed`);
    return failed > 0 ? 1 : 0;
}

if (import.meta.main) {
    try {
        process.exitCode = main(process.argv.slice(2));
    } catch (e) {
        const usage = e instanceof UsageError;
        console.error(`check-restructure-commit: ${usage ? '' : 'crash: '}${e instanceof Error ? (usage ? e.message : (e.stack ?? e.message)) : String(e)}`);
        process.exitCode = 2;
    }
}
