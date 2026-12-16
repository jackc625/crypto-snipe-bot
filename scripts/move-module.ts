// scripts/move-module.ts
//
// Phase 27 (STRUCT-03; SPEC AC-5, AC-7; RESEARCH Pattern 1, Pitfalls 3, 4, 5, 7) - the move codemod.
// One command performs a move: `git mv`, then every string-literal reference to a moved file is
// rewritten in the same working tree, so the move commit holds the renames and their references and
// nothing else. The pure-move judge (scripts/check-restructure-commit.ts) re-checks the result
// independently of how it was produced.
//
// Usage (Node 26 or newer, .nvmrc):
//   node scripts/move-module.ts <from> <to> [<from> <to> ...] [--dry-run]
//   --dry-run   print `<file>:<line> '<old>' -> '<new>'` for every rewrite, the ledger rows that would
//               go, and the summary; write nothing and run no git command that changes anything
//
// What it rewrites (tracked .ts/.tsx/.mts/.cts/.js/.cjs/.mjs files under src/, test/ and scripts/,
// plus vitest.config.ts, eslint.config.mjs and .dependency-cruiser.cjs):
//   - every string or no-substitution-template literal that names a moved file: relative import and
//     export specifiers, import() (with a `?query` suffix such as ?realpath-second-copy kept),
//     typeof import(), the vi.mock family, require and createRequire(...).resolve, repo-root-relative
//     literals (`src/utils/db.ts`, `./src/utils/logger.ts`) and `path.join(..., 'src', 'x.ts')` runs;
//   - the moved file's own relative references, when its folder changes.
// A literal is matched by what it resolves to, never by its text: findRefs and TreeResolver (shared
// with the judge) resolve it through resolveSpecifier from scripts/check-vi-mock-paths.ts, relative to
// its file or from the repository root, against the tracked files. A literal that resolves elsewhere is
// left alone however similar its text. Each rewrite keeps the literal's style: relative stays relative,
// root-relative stays root-relative (with its `./` if it had one), the extension form (`.ts`, `.js`,
// none, a folder's index) is kept, the quote character and `?query` are kept, and a segment run stays a
// segment run. Every rewrite is re-resolved against the tree after the move and must name the moved
// file's new path, or the codemod stops before writing anything. Comments are never edited (SPEC Out
// of scope: old-path citations in comments stay as history).
//
// Also: package.json `scripts` tokens that are repo-relative paths to a moved file (`node src/main.ts`);
// the .planning/audit/ledger/*.json row of each moved path that is not present at audit_base_sha
// (.planning/audit/BASE.json; a file present at the base keeps its row, the Phase 26 rule); then
// prettier on every code file it changed, so `npm run format:check` stays green (Pitfall 3).
// knip.json is JSON with globs, so a mention there is printed as a manual check, never rewritten.
// The codemod does not commit. A real run needs a clean working tree, so the move commit holds only
// the move.
//
// Exit codes: 0 done (or dry run printed), 2 bad arguments, a dirty tree, an untracked <from>, an
// existing <to>, a literal whose style cannot be kept, a rewrite that does not resolve to the new
// path, or a git or prettier failure. No permanent test or self-test mode (CONTEXT D-02 'Spelled
// out'): every real move commit is judged by the pure-move rule.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';
import { loadResolverOptions } from './check-vi-mock-paths.ts';
import * as ts from 'typescript';
import { TreeResolver, UsageError, findRefs, gitRun, gitText, isCode, nulFields, openGit, parseCode, type Git, type Ref } from './check-restructure-commit.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ROOT_CONFIGS = new Set(['vitest.config.ts', 'eslint.config.mjs', '.dependency-cruiser.cjs']);
const LEDGER_DIR = '.planning/audit/ledger';
const BASE_FILE = '.planning/audit/BASE.json';

interface Edit {
    /** The file as it is now (before the move). */
    file: string;
    /** Where the edited file lives after the move. */
    dest: string;
    line: number;
    start: number;
    end: number;
    oldRaw: string;
    newRaw: string;
}

function inScope(rel: string): boolean {
    if (!isCode(rel)) return false;
    return ROOT_CONFIGS.has(rel) || rel.startsWith('src/') || rel.startsWith('test/') || rel.startsWith('scripts/');
}

function stem(base: string): string {
    return base.slice(0, base.length - path.posix.extname(base).length);
}

/**
 * The new path written in the literal's own form: the same file name, the same extension form (.js
 * for a .ts file, none, or a folder's index), or undefined when the form cannot be kept.
 */
function restyle(newPath: string, oldTarget: string, spec: string): string | undefined {
    const specBase = path.posix.basename(spec);
    const targetBase = path.posix.basename(oldTarget);
    if (specBase === targetBase) return newPath;
    const folderForm = spec === '.' || spec === '..' || spec.endsWith('/') || specBase === path.posix.basename(path.posix.dirname(oldTarget));
    if (stem(targetBase) === 'index' && folderForm) {
        return stem(path.posix.basename(newPath)) === 'index' ? path.posix.dirname(newPath) : undefined;
    }
    if (stem(specBase) === stem(targetBase) || specBase === stem(targetBase)) {
        return newPath.slice(0, newPath.length - path.posix.extname(newPath).length) + (specBase === stem(targetBase) ? '' : path.posix.extname(specBase));
    }
    return undefined;
}

function dotted(rel: string): string {
    if (rel === '') return '.';
    return rel.startsWith('../') || rel === '..' ? rel : `./${rel}`;
}

/** The replacement source text for one reference, or undefined when nothing changes. */
function rewrite(ref: Ref, file: string, dest: string, newTarget: string, after: TreeResolver): string | undefined {
    const quote = ref.literals[0].getText()[0];
    const q = (s: string): string => `${quote}${s}${quote}`;
    if (ref.run) {
        const joined = ref.literals.map((l) => l.text).join('/');
        const full = ref.kind === 'relative' ? path.posix.relative(path.posix.dirname(dest), newTarget) : newTarget;
        // A run that named the file by its stem keeps naming it by its stem.
        const rel = path.posix.extname(joined) === '' ? full.slice(0, full.length - path.posix.extname(full).length) : full;
        const next = /^\.\.?\//.test(joined) ? dotted(rel) : rel;
        const segments = ref.literals.length > 1 ? next.split('/') : [next];
        const found = after.resolveRun(segments.join('/'), dest);
        if (found?.target !== newTarget)
            throw new UsageError(`${file}:${ref.line}: the rewritten path segments ${JSON.stringify(segments)} would not name ${newTarget}`);
        return segments.join('/') === joined ? undefined : segments.map(q).join(', ');
    }
    const text = ref.literals[0].text;
    const spec = ref.query === '' ? text : text.slice(0, text.length - ref.query.length);
    const base = ref.kind === 'relative' ? path.posix.relative(path.posix.dirname(dest), newTarget) : newTarget;
    const styled = restyle(base, ref.target, spec);
    if (styled === undefined) throw new UsageError(`${file}:${ref.line}: cannot keep the form of ${JSON.stringify(text)} for ${newTarget}; move it by hand`);
    const next = ref.kind === 'relative' ? dotted(styled) : spec.startsWith('./') ? `./${styled}` : styled;
    const found = after.resolve(next, dest);
    if (found?.target !== newTarget) throw new UsageError(`${file}:${ref.line}: the rewritten literal ${JSON.stringify(next)} would not name ${newTarget}`);
    return next === spec ? undefined : q(next + ref.query);
}

interface PackagePlan {
    text: string;
    /** script name -> its value before and after. */
    scripts: Map<string, { from: string; to: string }>;
    tokens: Array<{ line: number; key: string; oldToken: string; newToken: string }>;
}

interface Plan {
    moves: Map<string, string>;
    edits: Edit[];
    pkg: PackagePlan;
    ledgers: Map<string, { text: string; removed: string[] }>;
    manual: string[];
    /** Strings and templates that hold a moved path inside longer text; never rewritten. */
    embedded: string[];
}

function parseArgs(argv: string[]): { pairs: Array<[string, string]>; dryRun: boolean } {
    const usage = 'usage: move-module.ts <from> <to> [<from> <to> ...] [--dry-run]';
    const dryRun = argv.includes('--dry-run');
    const rest = argv.filter((a) => a !== '--dry-run');
    if (rest.length === 0 || rest.length % 2 !== 0 || rest.some((a) => a.startsWith('-'))) throw new UsageError(usage);
    const norm = (p: string): string => path.posix.normalize(p.replace(/\\/g, '/')).replace(/^\.\//, '');
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < rest.length; i += 2) pairs.push([norm(rest[i]), norm(rest[i + 1])]);
    return { pairs, dryRun };
}

function buildPlan(g: Git, pairs: Array<[string, string]>): Plan {
    const tracked = new Set(nulFields(gitText(g, ['ls-files', '-z'])));
    const moves = new Map<string, string>();
    for (const [from, to] of pairs) {
        if (from.startsWith('../') || to.startsWith('../') || path.posix.isAbsolute(from) || path.posix.isAbsolute(to))
            throw new UsageError(`paths must be inside the repository: ${from} ${to}`);
        if (!tracked.has(from)) throw new UsageError(`${from} is not a tracked file`);
        if (tracked.has(to) || fs.existsSync(path.join(REPO_ROOT, to)) || [...moves.values()].includes(to)) throw new UsageError(`${to} already exists`);
        if (moves.has(from)) throw new UsageError(`${from} is named twice`);
        moves.set(from, to);
    }
    const options = loadResolverOptions(REPO_ROOT);
    const before = new TreeResolver(REPO_ROOT, tracked, options);
    const after = new TreeResolver(
        REPO_ROOT,
        [...tracked].map((p) => moves.get(p) ?? p),
        options,
    );
    const edits: Edit[] = [];
    const embedded: string[] = [];
    // A moved path's last two segments without the extension (utils/logger), searched for inside text.
    const needles = [...moves.keys()].map((from) => {
        const parts = from.slice(0, from.length - path.posix.extname(from).length).split('/');
        return parts.slice(-2).join('/');
    });
    for (const file of [...tracked].filter(inScope).sort()) {
        const dest = moves.get(file) ?? file;
        const sf = parseCode(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));
        const refs = findRefs(sf, file, before);
        embedded.push(...embeddedMentions(sf, file, refs, needles));
        for (const ref of refs) {
            const newTarget = moves.get(ref.target) ?? ref.target;
            if (newTarget === ref.target && (dest === file || ref.kind === 'root')) continue;
            const newRaw = rewrite(ref, file, dest, newTarget, after);
            if (newRaw !== undefined)
                edits.push({ file, dest, line: ref.line, start: ref.start, end: ref.end, oldRaw: sf.text.slice(ref.start, ref.end), newRaw });
        }
    }
    return { moves, edits, pkg: planPackageJson(moves), ledgers: planLedgers(g, moves), manual: manualChecks(moves), embedded };
}

/**
 * Literal text that holds a moved path but is not itself a reference: code inside a string (the
 * red-proof find/replace text), a template with substitutions, a message. The codemod cannot tell
 * what such text means, so it lists it for a hand edit in a follow-up commit; the pure-move judge
 * would reject the edit inside the move commit.
 * The text is matched ignoring case: a casing alias such as `'../../../src/chain/ChainStop.ts' as string`
 * (test/unit/guards/singleton.test.ts) resolves to the moved file on Windows but not against the
 * tracked paths, so it is neither a reference nor an exact-case mention (27-06 found two aliases
 * that 27-05's moves had left on the old folder).
 */
function embeddedMentions(sf: ts.SourceFile, file: string, refs: readonly Ref[], needles: readonly string[]): string[] {
    const inRef = new Set<ts.Node>(refs.flatMap((r) => r.literals));
    const out: string[] = [];
    const visit = (n: ts.Node): void => {
        const textual = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n);
        if (textual && !inRef.has(n)) {
            const text = (n as ts.LiteralLikeNode).text.toLowerCase();
            const hit = needles.find((needle) => text.includes(needle.toLowerCase()));
            if (hit !== undefined)
                out.push(
                    `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} holds "${hit}" inside longer text; edit it by hand if it names a moved file`,
                );
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
}

function planPackageJson(moves: ReadonlyMap<string, string>): PackagePlan {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
    const scripts = (JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {};
    const plan: PackagePlan = { text, scripts: new Map(), tokens: [] };
    for (const [key, value] of Object.entries(scripts)) {
        const tokens = value.split(/(\s+)/);
        const line = text.slice(0, text.indexOf(JSON.stringify(key))).split('\n').length;
        for (let i = 0; i < tokens.length; i++) {
            const moved = tokens[i].trim() === '' ? undefined : moves.get(path.posix.normalize(tokens[i]));
            if (moved === undefined) continue;
            const newToken = (tokens[i].startsWith('./') ? './' : '') + moved;
            plan.tokens.push({ line, key, oldToken: tokens[i], newToken });
            tokens[i] = newToken;
        }
        if (tokens.join('') !== value) plan.scripts.set(key, { from: value, to: tokens.join('') });
    }
    return plan;
}

function planLedgers(g: Git, moves: ReadonlyMap<string, string>): Plan['ledgers'] {
    const base = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, BASE_FILE), 'utf8')) as { audit_base_sha?: string }).audit_base_sha ?? '';
    if (!/^[0-9a-f]{40}$/.test(base)) throw new UsageError(`${BASE_FILE} has no audit_base_sha`);
    const out: Plan['ledgers'] = new Map();
    const atBase = (p: string): boolean => gitRun(g, ['cat-file', '-e', `${base}:${p}`]).status === 0;
    const gone = new Set([...moves.keys()].filter((p) => !atBase(p)));
    if (gone.size === 0) return out;
    for (const name of fs.readdirSync(path.join(REPO_ROOT, LEDGER_DIR)).filter((n) => n.endsWith('.json'))) {
        const rel = `${LEDGER_DIR}/${name}`;
        const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
        const rows = JSON.parse(text) as Array<{ path?: string }>;
        if (JSON.stringify(rows, null, 2) + '\n' !== text) throw new UsageError(`${rel} is not in the ledger's two-space JSON form; edit it by hand`);
        const removed = rows.filter((r) => gone.has(String(r.path))).map((r) => String(r.path));
        if (removed.length > 0)
            out.set(rel, {
                text:
                    JSON.stringify(
                        rows.filter((r) => !gone.has(String(r.path))),
                        null,
                        2,
                    ) + '\n',
                removed,
            });
    }
    return out;
}

function manualChecks(moves: ReadonlyMap<string, string>): string[] {
    const knip = path.join(REPO_ROOT, 'knip.json');
    if (!fs.existsSync(knip)) return [];
    const text = fs.readFileSync(knip, 'utf8');
    return [...moves.keys()]
        .filter((from) => text.includes(stem(path.posix.basename(from))))
        .map((from) => `knip.json mentions ${stem(path.posix.basename(from))} (${from}); check its entry globs by hand`);
}

function applyPlan(g: Git, plan: Plan): string[] {
    for (const [from, to] of plan.moves) {
        fs.mkdirSync(path.dirname(path.join(REPO_ROOT, to)), { recursive: true });
        gitText(g, ['mv', '--', from, to]);
    }
    const byDest = new Map<string, Edit[]>();
    for (const e of plan.edits) byDest.set(e.dest, [...(byDest.get(e.dest) ?? []), e]);
    for (const [dest, edits] of byDest) {
        const full = path.join(REPO_ROOT, dest);
        let text = fs.readFileSync(full, 'utf8');
        for (const e of [...edits].sort((a, b) => b.start - a.start)) {
            if (text.slice(e.start, e.end) !== e.oldRaw) throw new UsageError(`${dest}: the text at line ${e.line} changed while the codemod ran`);
            text = text.slice(0, e.start) + e.newRaw + text.slice(e.end);
        }
        fs.writeFileSync(full, text);
    }
    if (plan.pkg.scripts.size > 0) {
        let text = plan.pkg.text;
        for (const [key, { from, to }] of plan.pkg.scripts) {
            const needle = `${JSON.stringify(key)}: ${JSON.stringify(from)}`;
            if (text.split(needle).length !== 2) throw new UsageError(`package.json: cannot find script ${key} exactly once`);
            text = text.replace(needle, () => `${JSON.stringify(key)}: ${JSON.stringify(to)}`);
        }
        fs.writeFileSync(path.join(REPO_ROOT, 'package.json'), text);
    }
    for (const [rel, l] of plan.ledgers) fs.writeFileSync(path.join(REPO_ROOT, rel), l.text);
    const changedCode = [...byDest.keys()].sort();
    if (changedCode.length > 0) {
        const r = cp.spawnSync(process.execPath, [path.join(REPO_ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs'), '--write', '--', ...changedCode], {
            cwd: REPO_ROOT,
            windowsHide: true,
            encoding: 'utf8',
        });
        if (r.status !== 0) throw new UsageError(`prettier --write failed (exit ${r.status}): ${(r.stderr ?? '').trim()}`);
    }
    return changedCode;
}

function main(argv: string[]): number {
    const { pairs, dryRun } = parseArgs(argv);
    const g = openGit(REPO_ROOT);
    if (!dryRun && gitText(g, ['status', '--porcelain']).trim() !== '')
        throw new UsageError('the working tree is not clean; commit or set aside other changes so the move commit holds only the move');
    const plan = buildPlan(g, pairs);
    const files = new Set(plan.edits.map((e) => e.file));
    if (plan.pkg.tokens.length > 0) files.add('package.json');
    const count = plan.edits.length + plan.pkg.tokens.length;
    for (const [from, to] of plan.moves) console.log(`git mv ${from} ${to}`);
    if (dryRun) {
        for (const e of plan.edits) console.log(`${e.file}:${e.line} ${e.oldRaw} -> ${e.newRaw}`);
        for (const e of plan.pkg.tokens) console.log(`package.json:${e.line} '${e.oldToken}' -> '${e.newToken}' (script ${e.key})`);
    } else {
        applyPlan(g, plan);
    }
    for (const [rel, l] of plan.ledgers)
        for (const p of l.removed) console.log(`${rel}: ${dryRun ? 'would remove' : 'removed'} the row for ${p} (not present at audit_base_sha)`);
    for (const m of [...plan.manual, ...plan.embedded]) console.log(`manual check: ${m}`);
    console.log(`move-module: ${count} references rewritten in ${files.size} files${dryRun ? ' (dry run; nothing written)' : ''}`);
    return 0;
}

if (import.meta.main) {
    try {
        process.exitCode = main(process.argv.slice(2));
    } catch (e) {
        const usage = e instanceof UsageError;
        console.error(`move-module: ${usage ? '' : 'crash: '}${e instanceof Error ? (usage ? e.message : (e.stack ?? e.message)) : String(e)}`);
        process.exitCode = 2;
    }
}
