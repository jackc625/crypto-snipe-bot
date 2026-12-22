// scripts/check-realpath-mocks.ts
//
// The fake-ban gate. TEST-06 / AC-20, AC-21 (Phase 28 plan 28-14), grown from the CHAR-01 / AC-02
// real-path gate (Phase 23 plan 23-02): no test in the unit, integration, real-path or fork suite
// may replace a module outside the allowed list below. Everything else runs for real; a stray mock
// would silently replace the mechanism a test exists to prove (the green unit suite has missed
// money-path bugs exactly that way, 22-23 AUD-TESTU-*).
//
// What fails the default run (npm run check:realpath-mocks):
//   - scope: every source file under test/unit, test/integration, test/realpath and test/fork, plus
//     every module they and each of the four vitest.config.ts projects' setupFiles (and the
//     companion config's) reach outside src/ and node_modules (helpers, rails, fixtures). A suite
//     folder with no source file, or no test file under the four folders at all, exits 2 (AC-21:
//     the gate fails when it finds nothing to check).
//   - vi.mock / vi.doMock / vi.unmock / vi.doUnmock of a module not on the list, judged by the
//     RESOLVED FILE, so another spelling of the same path is the same module (AC-21);
//     vi.importMock, vi.mockObject and vi.stubGlobal anywhere; an alias or escape of vi.
//   - vi.spyOn: under test/realpath and in every file a real-path test or setup file reaches, only
//     vi.spyOn(process, 'exit') (rule (c) below, unchanged). In the other suites a spy fails when
//     the spied object comes from (import binding, require(), import(), followed through property
//     access, calls, new and local initialisers) a module in src/, ethers or @flashbots/*; a module
//     on the allowed list (the logger among them) and src/infra/botLog.ts (nothing but a logger
//     child) stay spy-able, and so do Node, axios, console, Date and other globals.
//   - stand-in-cast (D-10, amends AC-22): in test code (files under test/), `as T` or `<T>x` where T,
//     read by the type checker (so local type aliases and Parameters<typeof fn>[n] are followed),
//     names a type from src/, ethers or @flashbots/* (also inside a union, Partial<T>-style utility
//     or array), or is `never`; and the operand, after parentheses and an `as unknown` step, is an
//     object, array or function literal, a vi.fn() call, a call to a test-side function that returns
//     one of those, or a variable initialised with any of them. undefined, null and literals stay
//     allowed (a plainly wrong value proving a guard refuses it). One ts.createProgram over
//     tsconfig.json per run.
//   - PENDING (below): the files that still fake or cast, waiting for their rewrite plan (28-15 to 28-41).
//     Their violations are counted, not printed. An entry whose file no longer violates, or no
//     longer exists, fails the gate (stale-pending), so a converted file must leave the list and the
//     list can only shrink. Code review checks that no entry is added; 28-54 requires it empty.
// What passes: a mock of a module on the list, vi.useFakeTimers and the other vi members that
// replace no module, `typeof vi.fn` and other type positions (a TypeQuery is not a value use).
//
// The AC-02 list, compared by RESOLVED FILE PATH (so '../../src/utils/logger', an absolute path and
// an alias that reach the same file are the same module, and a different file is not):
//   - the logger                src/utils/logger.ts
//   - the notifier              src/utils/notifier.ts
//   - the dashboard broadcaster src/api/ws/broadcaster.ts
//   - relay HTTP                axios (bloXroute and the safety APIs, routed by URL)
//   - the Telegram client       telegram, telegram/sessions/index.js, telegram/events/index.js
//   - the clock                 vi.useFakeTimers, which needs no module mock
// The fake chain is a transport seam (test/realpath/harness/chain.ts installSeams), not a mock.
//
// Usage:
//   node scripts/check-realpath-mocks.ts [--config <vitest config>]   the four suites, with PENDING
//   node scripts/check-realpath-mocks.ts --root <dir> [--config <f>]  one tree under the real-path
//                                                                     rules, no PENDING
//   node scripts/check-realpath-mocks.ts --self-test
//   npm run check:realpath-mocks
//
// The rules below were written for test/realpath and apply to all four suites, except rule (c),
// whose strict form holds for the real-path tree only (see vi.spyOn above).
//
// How it decides (TypeScript AST, never a regex; text in strings and comments is ignored):
//   - Every use of the `vi` object is found by binding: names imported from 'vitest' as vi or
//     vitest (aliases included), `<namespace>.vi` on `import * as N from 'vitest'`, and also a
//     free `vi` / `vitest` identifier with no import (fail closed: Vitest globals would supply
//     one). The binding helpers are shared with scripts/check-vi-mock-paths.ts.
//   - A use must be a member access with a literal name: vi.name or vi['name']. Anything else is
//     a violation (vi-escape): assigning or destructuring vi, passing it as a value, exporting it,
//     taking a member without calling it where a call is checked. A computed member with a
//     non-literal name is a violation (vi-computed-member). Loading vitest by require() or
//     import(), or re-exporting vi from 'vitest', is a violation too, so no alias can carry the
//     vi object past this check.
//   - (a) vi.mock / vi.doMock (and vi.unmock / vi.doUnmock) must name a literal specifier that
//     resolves, from the file containing the call, to a module on the list above. A non-literal
//     specifier is a violation (non-literal); one that resolves to nothing is unresolved; any
//     other module is forbidden-mock.
//   - (b) vi.stubGlobal is always a violation (stub-global).
//   - (c) vi.spyOn is a violation (spy-on) unless its first argument is the identifier `process`,
//     not declared or imported anywhere in that file, and its second argument is the string
//     literal 'exit'. Reason for the one exception: the env matrix (CONTEXT, Claude's Discretion;
//     RESEARCH Pattern 7) evaluates src/config.ts in-process, and config validation calls
//     process.exit(1) (src/config.ts:241, :263). The spy turns that exit into a recorded outcome
//     so the worker survives. It replaces no bot code: process.exit is Node's, not the bot's.
//   - (d) vi.importMock is a violation (import-mock), and so is vi.mockObject (mock-object), which
//     builds a mocked copy of a module object.
//   - (e) any other member (useFakeTimers, advanceTimersByTimeAsync, resetModules, isFakeTimers,
//     importActual, fn, hoisted, ...) is allowed: none replaces a module the bot loads.
//   What this gate does not see: code that patches a module without the vi API (for example
//   assigning over an export). That is outside an AST mock-list check; review covers it.
//
// Scope (Phase 23 review WR-26): every .ts, .mts, .cts, .tsx, .js, .mjs and .cjs file under the
// root (default test/realpath), with no exemption inside it, PLUS every module those files and the
// realpath project's setupFiles reach through imports (import / export from, import = require(),
// require('literal'), import('literal')), transitively, outside node_modules and src/: a helper in
// test/helpers or test/rails that calls vi.doMock before a real-path test's dynamic import, or a
// vi.mock in a setup file, replaces a bot module for the real-path workers just as a mock in the
// folder would. src/ is the code under test (it never loads vitest), so it is not scanned.
//
// The realpath project config (default vitest.config.ts; --config <file>) is read as an AST too,
// because a resolve.alias entry swaps a bot module with no vi call at all:
//   - config-alias      any resolve key on the realpath project (an alias included), a test.alias, or
//                       a resolve.alias / test.alias at the root (inherited through extends: true).
//                       Until plan 26-10 one alias was allowed, the one that gave src/ ethers' CommonJS
//                       build; production loads the ESM build, so that one is refused too (AC-40);
//   - config-plugin     a plugins key at the root or on the realpath project (a plugin's resolveId
//                       can swap any module);
//   - config-unreadable the config cannot be read as literals (no default-exported object, a spread,
//                       a non-literal setupFiles entry, a project defined in another file, a missing
//                       setup file, no realpath project): fail closed.
// With --root and no --config the config is not read (the self-test's temp folders).
// When the config is this repository's vitest.config.ts, its companion configs are read the same way
// (plan 26-11): test/realpath/operator/vitest.seeded-dashboard.config.ts runs a realpath-harness file in
// its own project, realpath-seeded-dashboard, so an alias there would swap a bot module for that run.
//
// Behavior:
//   - No violations                                 -> summary line, exit 0
//   - Any violation                                 -> one line per violation, then a total, exit 1
//   - A stale PENDING entry (default run)            -> one line each, exit 1
//   - Bad arguments, wrong Node, unreadable root, no
//     source file, no test file in the four suites,
//     or no use of vi found at all                   -> error to stderr, exit 2
//   - --self-test: temp files written outside the repo, one PASS/FAIL line per case, exit 0 only
//     when every case passes, else 1.
//
// Runs on Node 26 or newer (.nvmrc); the floor is scripts/lib/nodeFloor.ts (plan 25-24).
// Zero new npm deps: Node built-ins plus the installed typescript package.

import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as ts from 'typescript';
import {
    collectViBindings,
    literalSpecifier,
    loadResolverOptions,
    mockMethodOf,
    resolveSpecifier,
    type ResolverOptions,
    type ViBindings,
} from './check-vi-mock-paths.ts';

export type RealpathViolationKind =
    | 'forbidden-mock'
    | 'non-literal'
    | 'unresolved'
    | 'stub-global'
    | 'spy-on'
    | 'import-mock'
    | 'mock-object'
    | 'vi-escape'
    | 'vi-computed-member'
    | 'vitest-dynamic-load'
    | 'vitest-reexport'
    | 'config-alias'
    | 'config-plugin'
    | 'config-unreadable'
    | 'stand-in-cast';

export interface RealpathViolation {
    file: string;
    line: number;
    kind: RealpathViolationKind;
    /** The expression as written. */
    code: string;
    detail: string;
}

export interface RealpathScan {
    violations: RealpathViolation[];
    /** Uses of the vi object examined (member accesses and escapes). */
    viUses: number;
    /** vi.mock-family calls examined. */
    mockCalls: number;
    files: number;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_ROOT = path.join(REPO_ROOT, 'test', 'realpath');
const DEFAULT_CONFIG = path.join(REPO_ROOT, 'vitest.config.ts');

/** A Vitest config, the name of the project in it that runs real-path code, and the folder its setupFiles are relative to. */
export interface ConfigRef {
    file: string;
    project: string;
    /** Vitest resolves setupFiles from the project root; a config that sets root to another folder names that folder here. */
    setupBase: string;
}

/** Configs checked with DEFAULT_CONFIG (plan 26-11): each runs a file under the real-path harness in its own project. */
const COMPANION_CONFIGS: readonly ConfigRef[] = Object.freeze([
    // It sets root to the repository root, so its setupFiles are relative to that. A different root would leave
    // them "not a file" here (config-unreadable), never silently unread.
    {
        file: path.join(REPO_ROOT, 'test', 'realpath', 'operator', 'vitest.seeded-dashboard.config.ts'),
        project: 'realpath-seeded-dashboard',
        setupBase: REPO_ROOT,
    },
]);
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs']);
const FREE_VI_NAMES = ['vi', 'vitest'];
const VI_EXPORTS = new Set(['vi', 'vitest']);

/** The AC-02 list: label and the specifier that names it from the repo root. */
const ALLOWED_MODULES: ReadonlyArray<readonly [label: string, specifier: string]> = [
    ['logger', './src/infra/logger.ts'],
    ['notifier', './src/infra/notifier.ts'],
    ['broadcaster', './src/infra/broadcast.ts'],
    ['relay HTTP (axios)', 'axios'],
    ['Telegram client (telegram)', 'telegram'],
    ['Telegram client (telegram/sessions/index.js)', 'telegram/sessions/index.js'],
    ['Telegram client (telegram/events/index.js)', 'telegram/events/index.js'],
];

/**
 * Spy-able outside the real-path tree besides the AC-02 list: modules that hold nothing but a logger child, so a
 * spy on them is a spy on the logger (plan 28-14; periodicChecks.test.ts spies on the bot logger's debug).
 */
const SPY_ALSO_ALLOWED: ReadonlyArray<readonly [label: string, specifier: string]> = [['bot logger (logger.child)', './src/infra/botLog.ts']];

/**
 * One spelling per file: the real path (TypeScript's resolver follows a symlinked or junctioned
 * node_modules to its target for a bare specifier, but not for an absolute one), lowercased on
 * Windows. A path that does not exist on disk falls back to path.resolve.
 */
function canonical(file: string): string {
    let resolved = path.resolve(file);
    try {
        resolved = fs.realpathSync.native(resolved);
    } catch {
        // not on disk (a node: built-in name): compare as resolved
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

interface AllowList {
    byPath: Map<string, string>;
    /** SPY_ALSO_ALLOWED by resolved path: spy-able outside the real-path tree, never mockable. */
    spyAlso: Set<string>;
    options: ResolverOptions;
}

/** Resolve every allowed module once, from the repo root; one that does not resolve breaks the gate. */
export function loadAllowList(): AllowList {
    const options = loadResolverOptions();
    const anchor = path.join(REPO_ROOT, '__check-realpath-mocks-anchor__.ts');
    const byPath = new Map<string, string>();
    for (const [label, specifier] of ALLOWED_MODULES) {
        const file = resolveSpecifier(specifier, anchor, options);
        if (file === undefined) throw new Error(`the allowed module ${label} (${specifier}) does not resolve from the repo root; the gate cannot run`);
        byPath.set(canonical(file), label);
    }
    const spyAlso = new Set<string>();
    for (const [label, specifier] of SPY_ALSO_ALLOWED) {
        const file = resolveSpecifier(specifier, anchor, options);
        if (file === undefined) throw new Error(`the spy-able module ${label} (${specifier}) does not resolve from the repo root; the gate cannot run`);
        spyAlso.add(canonical(file));
    }
    return { byPath, spyAlso, options };
}

function scriptKindOf(file: string): ts.ScriptKind {
    switch (path.extname(file)) {
        case '.tsx':
            return ts.ScriptKind.TSX;
        case '.js':
        case '.mjs':
        case '.cjs':
            return ts.ScriptKind.JS;
        default:
            return ts.ScriptKind.TS;
    }
}

/** Is this identifier a reference to a value (not a property name, declaration name or label)? */
function isValueReference(id: ts.Identifier): boolean {
    const p = id.parent;
    if (!p) return false;
    if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
    if (ts.isQualifiedName(p) && p.right === id) return false;
    if (
        (ts.isPropertyAssignment(p) ||
            ts.isPropertyDeclaration(p) ||
            ts.isPropertySignature(p) ||
            ts.isMethodDeclaration(p) ||
            ts.isMethodSignature(p) ||
            ts.isGetAccessor(p) ||
            ts.isSetAccessor(p) ||
            ts.isEnumMember(p)) &&
        p.name === id
    )
        return false;
    if (ts.isBindingElement(p) && p.propertyName === id) return false;
    if ((ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && p.propertyName === id) return false;
    // `export { vi } from 'vitest'` names the other module's export, not a local value (the
    // re-export itself is checked as vitest-reexport).
    if (ts.isExportSpecifier(p) && p.parent?.parent && ts.isExportDeclaration(p.parent.parent) && p.parent.parent.moduleSpecifier !== undefined) return false;
    if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
    if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
    if (ts.isJsxAttribute(p)) return false;
    return true;
}

/** Does the file declare or import a binding named `name` anywhere (any scope)? */
function declaresName(sf: ts.SourceFile, name: string): boolean {
    let found = false;
    const visit = (n: ts.Node): void => {
        if (found) return;
        const declName = (n as { name?: ts.Node }).name;
        if (
            (ts.isVariableDeclaration(n) ||
                ts.isParameter(n) ||
                ts.isBindingElement(n) ||
                ts.isFunctionDeclaration(n) ||
                ts.isFunctionExpression(n) ||
                ts.isClassDeclaration(n) ||
                ts.isClassExpression(n) ||
                ts.isImportSpecifier(n) ||
                ts.isImportClause(n) ||
                ts.isNamespaceImport(n) ||
                ts.isImportEqualsDeclaration(n) ||
                ts.isEnumDeclaration(n) ||
                ts.isModuleDeclaration(n)) &&
            declName !== undefined &&
            ts.isIdentifier(declName) &&
            declName.text === name
        ) {
            found = true;
            return;
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
}

/** Climb through parentheses and type-only wrappers (as, satisfies, !, <T>): they change no value. */
function outerOf(node: ts.Node): ts.Node {
    let n = node;
    while (
        n.parent &&
        (ts.isParenthesizedExpression(n.parent) ||
            ts.isAsExpression(n.parent) ||
            ts.isSatisfiesExpression(n.parent) ||
            ts.isNonNullExpression(n.parent) ||
            ts.isTypeAssertionExpression(n.parent))
    )
        n = n.parent;
    return n;
}

/**
 * The member named on the vi object at `ref` (vi.name or vi['name'], also through a cast), or the
 * violation kind when `ref` is not a plain member access.
 */
export function viMemberOf(
    ref: ts.Expression,
): { member: string; access: ts.PropertyAccessExpression | ts.ElementAccessExpression } | { escape: RealpathViolationKind } {
    const node = outerOf(ref);
    const p = node.parent;
    if (p && ts.isPropertyAccessExpression(p) && p.expression === node) return { member: p.name.text, access: p };
    if (p && ts.isElementAccessExpression(p) && p.expression === node) {
        const arg = p.argumentExpression;
        if (ts.isStringLiteralLike(arg)) return { member: arg.text, access: p };
        return { escape: 'vi-computed-member' };
    }
    return { escape: 'vi-escape' };
}

/** The call whose callee is exactly `access` (vi.x(...)), if any. */
function callOf(access: ts.Expression): ts.CallExpression | undefined {
    const node = outerOf(access);
    const p = node.parent;
    return p && ts.isCallExpression(p) && p.expression === node ? p : undefined;
}

function isVitestSpecifier(node: ts.Expression | undefined): boolean {
    return node !== undefined && ts.isStringLiteralLike(node) && (node.text === 'vitest' || node.text.startsWith('vitest/'));
}

/** Is this identifier the head of a type query (`typeof vi.fn`, `typeof V.vi` in a type)? A type position is not a value use. */
function inTypeQuery(id: ts.Identifier): boolean {
    let n: ts.Node = id;
    while (n.parent && ts.isQualifiedName(n.parent) && n.parent.left === n) n = n.parent;
    return n.parent !== undefined && ts.isTypeQueryNode(n.parent) && n.parent.exprName === n;
}

/** Local name -> module specifier for every value import in the file (import declarations and import = require()). */
function importBindings(sf: ts.SourceFile): Map<string, string> {
    const out = new Map<string, string>();
    for (const st of sf.statements) {
        if (
            ts.isImportDeclaration(st) &&
            ts.isStringLiteralLike(st.moduleSpecifier) &&
            st.importClause &&
            st.importClause.phaseModifier !== ts.SyntaxKind.TypeKeyword
        ) {
            const spec = st.moduleSpecifier.text;
            const clause = st.importClause;
            if (clause.name) out.set(clause.name.text, spec);
            const nb = clause.namedBindings;
            if (nb && ts.isNamespaceImport(nb)) out.set(nb.name.text, spec);
            else if (nb) for (const el of nb.elements) if (!el.isTypeOnly) out.set(el.name.text, spec);
        } else if (
            ts.isImportEqualsDeclaration(st) &&
            ts.isExternalModuleReference(st.moduleReference) &&
            ts.isStringLiteralLike(st.moduleReference.expression)
        ) {
            out.set(st.name.text, st.moduleReference.expression.text);
        }
    }
    return out;
}

/** The initialiser of the first variable (or destructured name) called `name` in the file, any scope. */
function localInitializerOf(sf: ts.SourceFile, name: string): ts.Expression | undefined {
    let found: ts.Expression | undefined;
    const visit = (n: ts.Node): void => {
        if (found) return;
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) {
            found = n.initializer;
            return;
        }
        if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === name) {
            let p: ts.Node = n.parent;
            while (!ts.isVariableDeclaration(p) && (ts.isObjectBindingPattern(p) || ts.isArrayBindingPattern(p) || ts.isBindingElement(p))) p = p.parent;
            if (ts.isVariableDeclaration(p)) found = p.initializer;
            return;
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
}

/**
 * The module specifier the value of `expr` comes from: an import binding, require('x') or import('x'), followed
 * through parentheses, casts, await, property access, calls, new and local initialisers. Undefined for a global
 * (Date, console, process), a parameter or anything else this AST check cannot trace.
 */
function rootModuleOf(expr: ts.Expression, sf: ts.SourceFile, imports: Map<string, string>, depth = 0): string | undefined {
    if (depth > 8) return undefined;
    let e: ts.Expression = expr;
    for (;;) {
        if (
            ts.isParenthesizedExpression(e) ||
            ts.isAsExpression(e) ||
            ts.isSatisfiesExpression(e) ||
            ts.isNonNullExpression(e) ||
            ts.isTypeAssertionExpression(e) ||
            ts.isAwaitExpression(e) ||
            ts.isPropertyAccessExpression(e) ||
            ts.isElementAccessExpression(e) ||
            ts.isNewExpression(e)
        ) {
            e = e.expression;
            continue;
        }
        if (ts.isCallExpression(e)) {
            const arg = e.arguments[0];
            const loads = e.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(e.expression) && e.expression.text === 'require');
            if (loads && arg !== undefined && ts.isStringLiteralLike(arg)) return arg.text;
            e = e.expression;
            continue;
        }
        break;
    }
    if (!ts.isIdentifier(e)) return undefined;
    const imported = imports.get(e.text);
    if (imported !== undefined) return imported;
    const init = localInitializerOf(sf, e.text);
    return init === undefined ? undefined : rootModuleOf(init, sf, imports, depth + 1);
}

/** Why a spy on code from `resolved` is banned outside the real-path tree (src/, ethers, @flashbots/*), or undefined when allowed. */
function bannedSpyModule(resolved: string, allow: AllowList): string | undefined {
    if (resolved.startsWith('node:')) return undefined;
    const c = canonical(resolved);
    if (allow.byPath.has(c) || allow.spyAlso.has(c)) return undefined;
    const srcDir = canonical(path.join(REPO_ROOT, 'src')) + (process.platform === 'win32' ? '\\' : path.sep);
    if (c.startsWith(srcDir)) return path.relative(REPO_ROOT, resolved).split(path.sep).join('/');
    const pkg = /[\\/]node_modules[\\/](ethers|@flashbots[\\/][^\\/]+)[\\/]/i.exec(c);
    return pkg?.[1]?.split('\\').join('/');
}

/** Check the given files against the AC-02 list. */
/**
 * Parsed sources shared by one scan (plan 24-28 slice 2, AUD-TESTI-040): collectReachedFiles parses every file it
 * reaches and checkRealpathMocks checks the same files, so a scan given one cache parses each file once. Keyed by
 * the resolved path; each entry is the file as read when it was first parsed in this scan.
 */
export type ParsedSources = Map<string, ts.SourceFile>;

/** The parsed source of `file` (resolved), from `parsed` when that scan already parsed it. */
function parseSource(file: string, parsed?: ParsedSources): ts.SourceFile {
    const hit = parsed?.get(file);
    if (hit) return hit;
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, scriptKindOf(file));
    parsed?.set(file, sf);
    return sf;
}

/**
 * `strictSpy(file)` says whether a file is under the real-path rule (c), vi.spyOn(process, 'exit') only; every
 * file is by default. The four-suite scan passes false for files no real-path test or setup file reaches, where a
 * spy fails only on code from src/, ethers or @flashbots/* (bannedSpyModule).
 */
export function checkRealpathMocks(
    files: string[],
    allow: AllowList = loadAllowList(),
    parsed?: ParsedSources,
    strictSpy: (file: string) => boolean = () => true,
): RealpathScan {
    const violations: RealpathViolation[] = [];
    let viUses = 0;
    let mockCalls = 0;

    for (const file of files) {
        const containingFile = path.resolve(file);
        const sf = parseSource(containingFile, parsed);
        const strict = strictSpy(containingFile);
        const imports = strict ? new Map<string, string>() : importBindings(sf);
        const imported: ViBindings = collectViBindings(sf);
        // Fail closed: a free vi/vitest (no import) is the vi object too, unless the file declares
        // that name itself (then every use of it is still checked as vi below).
        const direct = new Set<string>([...imported.direct, ...FREE_VI_NAMES]);
        const namespaces = imported.namespaces;
        const processDeclared = declaresName(sf, 'process');
        const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const add = (n: ts.Node, kind: RealpathViolationKind, detail: string): void => {
            violations.push({ file: containingFile, line: lineOf(n), kind, code: n.getText(sf).replace(/\s+/g, ' ').slice(0, 160), detail });
        };

        const checkViRef = (ref: ts.Expression): void => {
            viUses += 1;
            const m = viMemberOf(ref);
            if ('escape' in m) {
                const holder = ref.parent ?? ref;
                add(
                    holder,
                    m.escape,
                    m.escape === 'vi-computed-member'
                        ? 'a vi member named by a computed, non-literal key cannot be checked'
                        : 'the vi object is used other than as vi.<member>: an alias, destructuring, value or export could carry it past this check',
                );
                return;
            }
            const { member, access } = m;
            const call = callOf(access);
            const mockMethod = mockMethodOf(access, { direct, namespaces });
            if (mockMethod !== undefined || member === 'mock' || member === 'doMock' || member === 'unmock' || member === 'doUnmock') {
                if (!call) {
                    add(access, 'vi-escape', `vi.${member} is taken as a value instead of being called, so its target cannot be checked`);
                    return;
                }
                mockCalls += 1;
                const specifier = literalSpecifier(call.arguments[0]);
                if (specifier === undefined) {
                    add(call, 'non-literal', `vi.${member} needs a literal module specifier to be checked against the AC-02 list`);
                    return;
                }
                const target = resolveSpecifier(specifier, containingFile, allow.options);
                if (target === undefined) {
                    add(call, 'unresolved', `vi.${member}('${specifier}') resolves to no module from this file`);
                    return;
                }
                if (!allow.byPath.has(canonical(target))) {
                    add(
                        call,
                        'forbidden-mock',
                        `vi.${member}('${specifier}') resolves to ${path.relative(REPO_ROOT, target).split(path.sep).join('/')}, which is not on the AC-02 list (logger, notifier, broadcaster, axios, telegram, telegram/sessions/index.js, telegram/events/index.js)`,
                    );
                }
                return;
            }
            switch (member) {
                case 'stubGlobal':
                    add(access, 'stub-global', 'vi.stubGlobal replaces a global the code under test reads');
                    return;
                case 'importMock':
                    add(access, 'import-mock', 'vi.importMock loads a mocked module');
                    return;
                case 'mockObject':
                    add(access, 'mock-object', 'vi.mockObject builds a mocked copy of an object');
                    return;
                case 'spyOn': {
                    if (!call) {
                        add(access, 'vi-escape', 'vi.spyOn is taken as a value instead of being called, so its target cannot be checked');
                        return;
                    }
                    const [target, method] = call.arguments;
                    if (!strict) {
                        const spec = target === undefined ? undefined : rootModuleOf(target, sf, imports);
                        if (spec === undefined) return;
                        const resolved = resolveSpecifier(spec, containingFile, allow.options);
                        const banned = resolved === undefined ? `'${spec}', which resolves to no module` : bannedSpyModule(resolved, allow);
                        if (banned !== undefined) add(call, 'spy-on', `vi.spyOn on code from ${banned}: a spy replaces bot, ethers or Flashbots code (AC-21)`);
                        return;
                    }
                    const onProcess = target !== undefined && ts.isIdentifier(target) && target.text === 'process';
                    const isExit = method !== undefined && ts.isStringLiteralLike(method) && method.text === 'exit';
                    if (!onProcess || !isExit || processDeclared || call.arguments.length !== 2) {
                        const why = !onProcess
                            ? 'its first argument is not the process global'
                            : processDeclared
                              ? 'this file declares or imports its own `process`, so the identifier may not be the Node global'
                              : !isExit
                                ? "its second argument is not the string literal 'exit'"
                                : 'it has extra arguments';
                        add(call, 'spy-on', `vi.spyOn is allowed only as vi.spyOn(process, 'exit') (the env matrix): ${why}`);
                    }
                    return;
                }
                default:
                    return;
            }
        };

        const visit = (node: ts.Node): void => {
            // Loading vitest outside an import declaration: require('vitest'), import('vitest').
            if (ts.isCallExpression(node)) {
                const callee = node.expression;
                const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
                const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
                if ((isRequire || isDynamicImport) && isVitestSpecifier(node.arguments[0])) {
                    add(node, 'vitest-dynamic-load', 'vitest loaded by require() or import(): the vi object would escape the binding check');
                }
            }
            if (
                ts.isImportEqualsDeclaration(node) &&
                ts.isExternalModuleReference(node.moduleReference) &&
                isVitestSpecifier(node.moduleReference.expression)
            ) {
                add(node, 'vitest-dynamic-load', 'vitest loaded by import = require(): the vi object would escape the binding check');
            }
            // Re-exporting vi from vitest would hand it to another file under a name not checked.
            if (ts.isExportDeclaration(node) && isVitestSpecifier(node.moduleSpecifier)) {
                const clause = node.exportClause;
                const carriesVi =
                    clause === undefined || ts.isNamespaceExport(clause) || clause.elements.some((e) => VI_EXPORTS.has((e.propertyName ?? e.name).text));
                if (carriesVi) add(node, 'vitest-reexport', 're-exporting vi from vitest would carry it to another file under an unchecked name');
            }
            if (ts.isIdentifier(node) && isValueReference(node) && !inTypeQuery(node)) {
                if (direct.has(node.text)) {
                    checkViRef(node);
                } else if (namespaces.has(node.text)) {
                    // N.vi / N['vi'] is the vi object; N.other is fine; N itself as a value is an escape.
                    viUses += 1;
                    const m = viMemberOf(node);
                    if ('escape' in m)
                        add(node.parent ?? node, m.escape, 'the vitest namespace is used other than as N.<member>: it could carry vi past this check');
                    else if (VI_EXPORTS.has(m.member)) checkViRef(m.access);
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
    }
    return { violations, viUses, mockCalls, files: files.length };
}

/** Every module specifier a file names: import / export ... from, import = require(), require('literal'), import('literal'). */
function importSpecifiers(sf: ts.SourceFile): string[] {
    const out: string[] = [];
    const visit = (node: ts.Node): void => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
            out.push(node.moduleSpecifier.text);
        else if (
            ts.isImportEqualsDeclaration(node) &&
            ts.isExternalModuleReference(node.moduleReference) &&
            ts.isStringLiteral(node.moduleReference.expression)
        )
            out.push(node.moduleReference.expression.text);
        else if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
            const callee = node.expression;
            if ((ts.isIdentifier(callee) && callee.text === 'require') || callee.kind === ts.SyntaxKind.ImportKeyword) out.push(node.arguments[0].text);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return out;
}

/**
 * The root files plus every source module they reach through imports, transitively (WR-26),
 * skipping packages (any node_modules path), built-ins, declaration files and the bot's own src/.
 * Sorted, one entry per real file.
 */
export function collectReachedFiles(roots: string[], options: ResolverOptions, parsed?: ParsedSources): string[] {
    const srcDir = canonical(path.join(REPO_ROOT, 'src')) + (process.platform === 'win32' ? '\\' : path.sep);
    const seen = new Set<string>();
    const out: string[] = [];
    const queue = roots.map((f) => path.resolve(f));
    // Plan 24-28 slice 2 (AUD-TESTI-040): what a specifier leads to depends only on the folder of the file naming it
    // (module resolution walks up from that folder), so each folder-and-specifier pair is resolved once per call;
    // the triage tests of one folder name the same harness and fixture modules over and over.
    const reachedVia = new Map<string, string | null>();
    const follow = (spec: string, file: string): string | null => {
        const k = `${path.dirname(file)}\0${spec}`;
        const hit = reachedVia.get(k);
        if (hit !== undefined) return hit;
        let next: string | null = null;
        const target = resolveSpecifier(spec, file, options);
        if (target !== undefined && !target.startsWith('node:')) {
            const abs = path.resolve(target);
            const skipped =
                /\.d\.[cm]?ts$/.test(abs) ||
                !SOURCE_EXTENSIONS.has(path.extname(abs)) ||
                /[\\/]node_modules[\\/]/.test(abs) ||
                /[\\/]node_modules[\\/]/.test(canonical(abs)) ||
                canonical(abs).startsWith(srcDir);
            if (!skipped) next = abs;
        }
        reachedVia.set(k, next);
        return next;
    };
    while (queue.length > 0) {
        const file = queue.shift() as string;
        const key = canonical(file);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(file);
        const sf = parseSource(file, parsed);
        for (const spec of importSpecifiers(sf)) {
            const next = follow(spec, file);
            if (next !== null) queue.push(next);
        }
    }
    return out.sort();
}

export interface ConfigCheck {
    /** The realpath project's setup files (and any root setupFiles it inherits), absolute. */
    setupFiles: string[];
    problems: RealpathViolation[];
}

/** WR-26: read the realpath project (or the project named `projectName`) out of a Vitest config as an AST (never by loading it). */
export function checkVitestConfig(configFile: string, projectName: string = 'realpath', setupBase?: string): ConfigCheck {
    const file = path.resolve(configFile);
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, scriptKindOf(file));
    const dir = setupBase ?? path.dirname(file);
    const problems: RealpathViolation[] = [];
    const setupFiles: string[] = [];
    const add = (n: ts.Node, kind: RealpathViolationKind, detail: string): void => {
        problems.push({
            file,
            line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
            kind,
            code: n.getText(sf).replace(/\s+/g, ' ').slice(0, 160),
            detail,
        });
    };
    /** The literal properties of an object, or null (with a problem) when one is a spread, a shorthand, a method or computed. */
    const propsOf = (o: ts.Expression, what: string): Map<string, ts.Expression> | null => {
        const x = ts.isParenthesizedExpression(o) ? o.expression : o;
        if (!ts.isObjectLiteralExpression(x)) {
            add(o, 'config-unreadable', `${what} is not an object literal`);
            return null;
        }
        const m = new Map<string, ts.Expression>();
        for (const p of x.properties) {
            if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
                add(
                    p,
                    'config-unreadable',
                    `${what} has a property that is not a plain key: value (a spread or computed key could hide an alias or a setup file)`,
                );
                return null;
            }
            m.set(p.name.text, p.initializer);
        }
        return m;
    };
    const readSetup = (e: ts.Expression, what: string): void => {
        const list = ts.isArrayLiteralExpression(e) ? e.elements : ts.isStringLiteralLike(e) ? [e] : null;
        if (!list) {
            add(e, 'config-unreadable', `${what} is not a literal list`);
            return;
        }
        for (const el of list) {
            if (!ts.isStringLiteralLike(el)) {
                add(el, 'config-unreadable', `${what} has an entry that is not a string literal`);
                continue;
            }
            const abs = path.resolve(dir, el.text);
            if (!fs.existsSync(abs)) add(el, 'config-unreadable', `${what} entry ${el.text} is not a file`);
            else setupFiles.push(abs);
        }
    };
    let rootObj: ts.Expression | undefined;
    for (const st of sf.statements) {
        if (!ts.isExportAssignment(st) || st.isExportEquals) continue;
        const e = st.expression;
        rootObj = ts.isCallExpression(e) && e.arguments.length === 1 ? e.arguments[0] : e;
    }
    if (!rootObj) {
        add(sf, 'config-unreadable', 'no default-exported config object (export default defineConfig({ ... }))');
        return { setupFiles, problems };
    }
    const root = propsOf(rootObj, 'the config');
    if (!root) return { setupFiles, problems };
    const rootPlugins = root.get('plugins');
    if (rootPlugins) add(rootPlugins, 'config-plugin', 'a root plugins key applies to every project; a plugin can swap any module');
    const rootResolve = root.get('resolve');
    if (rootResolve) {
        const r = propsOf(rootResolve, 'the root resolve');
        // Every root resolve key, as on the project: extends: true hands it to the realpath project (26-REVIEW WR-02).
        for (const [k, v] of r ?? [])
            add(
                v,
                'config-alias',
                `a root resolve.${k} is inherited by the ${projectName} project (extends: true) and changes which file a specifier loads; the project must load every module as production does`,
            );
    }
    const rootTest = root.get('test');
    const rt = rootTest ? propsOf(rootTest, 'the root test') : null;
    if (rootTest && !rt) return { setupFiles, problems };
    const rootAlias = rt?.get('alias');
    if (rootAlias) add(rootAlias, 'config-alias', `a root test.alias is inherited by the ${projectName} project and can swap a bot module`);
    const rootSetup = rt?.get('setupFiles');
    if (rootSetup) readSetup(rootSetup, 'the root test.setupFiles');
    const projects = rt?.get('projects');
    if (!projects || !ts.isArrayLiteralExpression(projects)) {
        add(projects ?? rootObj, 'config-unreadable', 'test.projects is not a literal list of project objects');
        return { setupFiles, problems };
    }
    let found = 0;
    for (const el of projects.elements) {
        const p = propsOf(el, 'a project');
        if (!p) continue;
        const t = p.get('test');
        const tp = t ? propsOf(t, 'a project test') : null;
        const name = tp?.get('name');
        if (!name || !ts.isStringLiteralLike(name)) {
            add(el, 'config-unreadable', 'a project has no literal test.name');
            continue;
        }
        if (name.text !== projectName) continue;
        found += 1;
        const ext = p.get('extends');
        if (ext && ext.kind !== ts.SyntaxKind.TrueKeyword && ext.kind !== ts.SyntaxKind.FalseKeyword)
            add(ext, 'config-unreadable', `the ${projectName} project extends a config this check cannot read`);
        const plugins = p.get('plugins');
        if (plugins) add(plugins, 'config-plugin', `a plugin on the ${projectName} project can swap any module`);
        const res = p.get('resolve');
        const rp = res ? propsOf(res, `the ${projectName} resolve`) : null;
        for (const [k, v] of rp ?? [])
            add(
                v,
                'config-alias',
                `resolve.${k} on the ${projectName} project changes which file a specifier loads; the project must load every module as production does`,
            );
        const alias = tp?.get('alias');
        if (alias) add(alias, 'config-alias', `test.alias on the ${projectName} project can swap a bot module`);
        const setup = tp?.get('setupFiles');
        if (setup) readSetup(setup, `the ${projectName} test.setupFiles`);
    }
    if (found !== 1) add(projects, 'config-unreadable', `expected exactly one project named ${projectName}, found ${found}`);
    return { setupFiles, problems };
}

/** Every source file under root (sorted). */
export function collectRealpathFiles(root: string): string[] {
    const absoluteRoot = path.resolve(root);
    const found: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === 'node_modules') continue;
                walk(full);
            } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
                found.push(full);
            }
        }
    };
    walk(absoluteRoot);
    return found.sort();
}

export interface Io {
    out: (line: string) => void;
    err: (line: string) => void;
}

const defaultIo: Io = {
    out: (l) => {
        console.log(l);
    },
    err: (l) => {
        console.error(l);
    },
};

/** One scan of a real-path tree: its own files, the config's setup files, and every module they reach, checked. */
export interface TreeScan {
    root: string;
    configFile: string | undefined;
    /** The tree's own source files. */
    rootFiles: string[];
    cfg: ConfigCheck;
    /** The companion configs checked with it (COMPANION_CONFIGS when configFile is this repository's vitest.config.ts). */
    companions: Array<ConfigRef & { cfg: ConfigCheck }>;
    /** Every file scanned: the root files, the setup files and the modules they reach (collectReachedFiles). */
    files: string[];
    result: RealpathScan;
    /** The config's problems, the companion configs' problems, then the files' violations. */
    violations: RealpathViolation[];
}

function sameFile(a: string, b: string): boolean {
    const x = path.resolve(a);
    const y = path.resolve(b);
    return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/**
 * Scan `root` (and `configFile`'s realpath project, when given) once: collect every file reached, then check them,
 * each file parsed once (plan 24-28 slice 2, AUD-TESTI-040: one scan serves both the CLI and the unit test's
 * whole-tree case). Throws when the scan would check nothing.
 */
export function scanRealpathTree(root: string, configFile?: string): TreeScan {
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`root ${root} is not a readable folder`);
    const rootFiles = collectRealpathFiles(root);
    if (rootFiles.length === 0) throw new Error(`no source files under ${root}; the scan checked nothing`);
    if (configFile !== undefined && !fs.existsSync(configFile)) throw new Error(`config ${configFile} is not a file`);
    const cfg: ConfigCheck = configFile !== undefined ? checkVitestConfig(configFile) : { setupFiles: [], problems: [] };
    const companionRefs = configFile !== undefined && sameFile(configFile, DEFAULT_CONFIG) ? COMPANION_CONFIGS : [];
    for (const c of companionRefs) if (!fs.existsSync(c.file)) throw new Error(`companion config ${c.file} is not a file`);
    const companions = companionRefs.map((c) => ({ ...c, cfg: checkVitestConfig(c.file, c.project, c.setupBase) }));
    const setupFiles = [...new Set([...cfg.setupFiles, ...companions.flatMap((c) => c.cfg.setupFiles)])];
    const allow = loadAllowList();
    const parsed: ParsedSources = new Map();
    const files = collectReachedFiles([...rootFiles, ...setupFiles], allow.options, parsed);
    const result = checkRealpathMocks(files, allow, parsed);
    if (result.viUses === 0) throw new Error(`no use of vi found under ${root}; the scan checked nothing`);
    const violations = [...cfg.problems, ...companions.flatMap((c) => c.cfg.problems), ...result.violations];
    return { root, configFile, rootFiles, cfg, companions, files, result, violations };
}

/** Print a scan's violations and its summary line; the exit code (0 clean, 1 with violations). */
export function reportTreeScan(scan: TreeScan, io: Io): number {
    for (const v of scan.violations) {
        const rel = path.relative(REPO_ROOT, v.file).split(path.sep).join('/');
        io.out(`${rel}:${v.line} ${v.kind} ${v.code} -- ${v.detail}`);
    }
    const reached = scan.files.length - scan.rootFiles.length;
    const companionNote = scan.companions
        .map(
            (c) =>
                `, config ${path.relative(REPO_ROOT, c.file).split(path.sep).join('/')} (project ${c.project}) checked (${c.cfg.setupFiles.length} setup files)`,
        )
        .join('');
    const cfgNote =
        scan.configFile !== undefined
            ? `${companionNote}, realpath config ${path.relative(REPO_ROOT, scan.configFile).split(path.sep).join('/')} checked (${scan.cfg.setupFiles.length} setup files)`
            : ', no config read';
    io.out(
        `check-realpath-mocks: ${scan.result.viUses} vi uses (${scan.result.mockCalls} mock calls) checked in ${scan.result.files} files (${reached} reached from outside the root)${cfgNote}, ${scan.violations.length} violations`,
    );
    return scan.violations.length === 0 ? 0 : 1;
}

function scanRoot(root: string, io: Io, configFile?: string): number {
    return reportTreeScan(scanRealpathTree(root, configFile), io);
}

// ---------------------------------------------------------------------------------------------
// The four suites (TEST-06 / AC-20, AC-21; plan 28-14)
// ---------------------------------------------------------------------------------------------

/** The four Vitest projects in vitest.config.ts; each one's folder is test/<name>. */
export const SUITES = Object.freeze(['unit', 'integration', 'realpath', 'fork'] as const);
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

function repoRel(file: string): string {
    return path.relative(REPO_ROOT, file).split(path.sep).join('/');
}

export interface CastScan {
    violations: RealpathViolation[];
    /** `as T` and `<T>x` expressions examined (the `as unknown` step of a double cast included). */
    assertions: number;
    /** Files of the scan under test/ that the program holds (TypeScript files; .js / .cjs rails carry no type assertion). */
    files: number;
}

/** Is `file` (a declaration's source file) in src/, ethers or @flashbots/*? */
function isBannedDeclarationFile(file: string): boolean {
    const c = canonical(file);
    const srcDir = canonical(path.join(REPO_ROOT, 'src')) + (process.platform === 'win32' ? '\\' : path.sep);
    return c.startsWith(srcDir) || /[\\/]node_modules[\\/](ethers|@flashbots)[\\/]/i.test(c);
}

/**
 * Does `t` name a type from src/, ethers or @flashbots/*? Unions and intersections by constituent; a lib utility
 * alias (Partial<T>, Pick<T, K>, ...) and an array or tuple by their type arguments.
 */
function isBannedType(t: ts.Type, checker: ts.TypeChecker, depth = 0): boolean {
    if (depth > 6) return false;
    if (t.isUnionOrIntersection()) return t.types.some((x) => isBannedType(x, checker, depth + 1));
    for (const sym of [t.aliasSymbol, t.getSymbol()]) {
        if (sym?.declarations?.some((d) => isBannedDeclarationFile(d.getSourceFile().fileName))) return true;
    }
    const aliasDecl = t.aliasSymbol?.declarations?.[0];
    if (aliasDecl && /[\\/]typescript[\\/]lib[\\/]/.test(aliasDecl.getSourceFile().fileName))
        return (t.aliasTypeArguments ?? []).some((x) => isBannedType(x, checker, depth + 1));
    if (checker.isArrayType(t) || checker.isTupleType(t))
        return checker.getTypeArguments(t as ts.TypeReference).some((x) => isBannedType(x, checker, depth + 1));
    return false;
}

/** Remove parentheses, `satisfies` and the `as unknown` (or `as any`) step of a double cast. */
function castOperand(e: ts.Expression): ts.Expression {
    let x = e;
    for (;;) {
        if (ts.isParenthesizedExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
        else if (ts.isAsExpression(x) && (x.type.kind === ts.SyntaxKind.UnknownKeyword || x.type.kind === ts.SyntaxKind.AnyKeyword)) x = x.expression;
        else return x;
    }
}

/** What a hand-built stand-in operand is (object, array or function literal, or a vi.fn() call or chain), or undefined. */
function handBuiltKind(e: ts.Expression, isVi: (n: ts.Expression) => boolean): string | undefined {
    if (ts.isObjectLiteralExpression(e)) return 'an object literal';
    if (ts.isArrayLiteralExpression(e)) return 'an array literal';
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return 'a function literal';
    let c: ts.Expression = e;
    while (ts.isCallExpression(c)) {
        const callee = c.expression;
        if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'fn' && isVi(callee.expression)) return 'a vi.fn() call';
        if (!ts.isPropertyAccessExpression(callee)) return undefined;
        c = callee.expression;
    }
    return undefined;
}

/**
 * D-10 (amends AC-22): a test may not cast a hand-built object, array, function or vi.fn() to a type from src/,
 * ethers or @flashbots/*, nor to `never` (which a type-name rule alone would miss). The target type is read by the
 * type checker, so local type aliases and Parameters<typeof fn>[n] are followed. The operand is judged after
 * removing parentheses and an `as unknown` (or `as any`) step; a variable is judged by its initialiser, and a call
 * to a test-side function by what it returns. undefined, null and literals (a plainly wrong value proving a guard
 * refuses it) are not hand-built, so they pass. Only files under test/ are judged.
 */
export function checkStandInCasts(files: string[]): CastScan {
    const configPath = path.join(REPO_ROOT, 'tsconfig.json');
    const read = ts.readConfigFile(configPath, (f) => ts.sys.readFile(f));
    if (read.error !== undefined) throw new Error(`cannot read ${configPath}`);
    const cfg = ts.parseJsonConfigFileContent(read.config, ts.sys, REPO_ROOT);
    const program = ts.createProgram(cfg.fileNames, cfg.options);
    const checker = program.getTypeChecker();
    const byPath = new Map(program.getSourceFiles().map((sf) => [canonical(sf.fileName), sf] as const));
    const testDir = canonical(path.join(REPO_ROOT, 'test')) + (process.platform === 'win32' ? '\\' : path.sep);
    const violations: RealpathViolation[] = [];
    let assertions = 0;
    let held = 0;
    for (const file of files) {
        // Test code only: a script a test imports (scripts/revert-proof.ts) is code under test, like src/.
        const sf = canonical(file).startsWith(testDir) ? byPath.get(canonical(file)) : undefined;
        if (!sf) continue;
        held += 1;
        const bindings = collectViBindings(sf);
        const viNames = new Set([...bindings.direct, ...FREE_VI_NAMES]);
        const isVi = (n: ts.Expression): boolean =>
            (ts.isIdentifier(n) && viNames.has(n.text)) ||
            (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && bindings.namespaces.has(n.expression.text) && VI_EXPORTS.has(n.name.text));
        // A call to a test-side function (not src/, not a package) that returns a hand-built value builds a stand-in
        // too: function provider() { return { getBlock: vi.fn() }; } ... provider() as never.
        const builtByCall = (call: ts.CallExpression): string | undefined => {
            const sym = checker.getSymbolAtLocation(call.expression);
            const target = sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
            const decl = target?.declarations?.[0];
            if (!decl || isBannedDeclarationFile(decl.getSourceFile().fileName) || /[\\/]node_modules[\\/]/.test(decl.getSourceFile().fileName))
                return undefined;
            const fn = ts.isVariableDeclaration(decl) && decl.initializer ? castOperand(decl.initializer) : decl;
            if (!ts.isFunctionDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined;
            if (!fn.body) return undefined;
            if (!ts.isBlock(fn.body)) return handBuiltKind(castOperand(fn.body), isVi);
            let found: string | undefined;
            const walk = (n: ts.Node): void => {
                if (found !== undefined || ts.isFunctionLike(n)) return;
                if (ts.isReturnStatement(n) && n.expression) found = handBuiltKind(castOperand(n.expression), isVi);
                else ts.forEachChild(n, walk);
            };
            ts.forEachChild(fn.body, walk);
            return found;
        };
        const kindOf = (operand: ts.Expression, depth = 0): string | undefined => {
            const direct = handBuiltKind(operand, isVi);
            if (direct !== undefined || depth > 2) return direct;
            if (ts.isCallExpression(operand)) {
                const returned = builtByCall(operand);
                return returned === undefined ? undefined : `${operand.expression.getText(sf)}() (returns ${returned})`;
            }
            if (!ts.isIdentifier(operand)) return undefined;
            const decl = checker.getSymbolAtLocation(operand)?.declarations?.[0];
            if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer) return undefined;
            const viaVar = kindOf(castOperand(decl.initializer), depth + 1);
            return viaVar === undefined ? undefined : `${operand.text} (${viaVar})`;
        };
        const visit = (node: ts.Node): void => {
            if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
                assertions += 1;
                const t = node.type;
                const isConst = ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'const';
                if (!isConst && t.kind !== ts.SyntaxKind.UnknownKeyword && t.kind !== ts.SyntaxKind.AnyKeyword) {
                    const what = kindOf(castOperand(node.expression));
                    const toNever = t.kind === ts.SyntaxKind.NeverKeyword;
                    if (what !== undefined && (toNever || isBannedType(checker.getTypeFromTypeNode(t), checker))) {
                        violations.push({
                            file: path.resolve(sf.fileName),
                            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
                            kind: 'stand-in-cast',
                            code: node.getText(sf).replace(/\s+/g, ' ').slice(0, 160),
                            detail: `${what} cast to ${toNever ? 'never' : t.getText(sf).replace(/\s+/g, ' ')}, ${toNever ? 'which passes it anywhere' : 'a type from src/, ethers or @flashbots/*'}: a hand-built stand-in for the real thing (D-10)`,
                        });
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
    }
    return { violations, assertions, files: held };
}

/** One scan of the four suites: their files, the four projects' and the companion's setup files, and every module they reach. */
export interface SuiteScan {
    roots: string[];
    /** The suites' own source files. */
    rootFiles: string[];
    testFiles: number;
    /** The four projects of the config, then the companion configs. */
    configs: Array<ConfigRef & { cfg: ConfigCheck }>;
    /** Every file scanned (collectReachedFiles over the root and setup files). */
    files: string[];
    /** Files under the real-path rule (c): test/realpath and everything its files and setup files reach. */
    strictFiles: number;
    result: RealpathScan;
    /** D-10 stand-in casts checked by the type checker (checkStandInCasts). */
    casts: CastScan;
    /** The configs' problems, then the files' violations. */
    violations: RealpathViolation[];
}

/** Scan the four suites under `configFile` (default vitest.config.ts). Throws (exit 2) when a suite folder is missing or empty, or no test file exists. */
export function scanSuites(configFile: string = DEFAULT_CONFIG): SuiteScan {
    if (!fs.existsSync(configFile)) throw new Error(`config ${configFile} is not a file`);
    const roots = SUITES.map((s) => path.join(REPO_ROOT, 'test', s));
    const bySuite = roots.map((r) => {
        if (!fs.existsSync(r) || !fs.statSync(r).isDirectory()) throw new Error(`suite folder ${r} is not a readable folder`);
        const found = collectRealpathFiles(r);
        if (found.length === 0) throw new Error(`no source files under ${r}; the scan would check nothing there`);
        return found;
    });
    const rootFiles = bySuite.flat();
    const testFiles = rootFiles.filter((f) => TEST_FILE.test(path.basename(f))).length;
    if (testFiles === 0) throw new Error('no test file under the four suite folders; the scan checked nothing');
    const companions = sameFile(configFile, DEFAULT_CONFIG) ? COMPANION_CONFIGS : [];
    for (const c of companions) if (!fs.existsSync(c.file)) throw new Error(`companion config ${c.file} is not a file`);
    const configs = [
        ...SUITES.map((project) => ({ file: path.resolve(configFile), project, setupBase: path.dirname(path.resolve(configFile)) })),
        ...companions,
    ].map((c) => ({ ...c, cfg: checkVitestConfig(c.file, c.project, c.setupBase) }));
    const allow = loadAllowList();
    const parsed: ParsedSources = new Map();
    const realpathFiles = bySuite[SUITES.indexOf('realpath')] ?? [];
    const realpathSetup = configs.filter((c) => c.project.startsWith('realpath')).flatMap((c) => c.cfg.setupFiles);
    const strict = new Set(collectReachedFiles([...realpathFiles, ...realpathSetup], allow.options, parsed).map(canonical));
    const setupFiles = [...new Set(configs.flatMap((c) => c.cfg.setupFiles))];
    const files = collectReachedFiles([...rootFiles, ...setupFiles], allow.options, parsed);
    const result = checkRealpathMocks(files, allow, parsed, (f) => strict.has(canonical(f)));
    if (result.viUses === 0) throw new Error('no use of vi found in the four suites; the scan checked nothing');
    const casts = checkStandInCasts(files);
    const violations = [...configs.flatMap((c) => c.cfg.problems), ...result.violations, ...casts.violations];
    return { roots, rootFiles, testFiles, configs, files, strictFiles: strict.size, result, casts, violations };
}

export interface PendingJudgement {
    /** Violations in files not on PENDING: each fails the gate. */
    open: RealpathViolation[];
    /** PENDING file -> its violation count this scan. */
    waiting: Map<string, number>;
    /** PENDING entries whose file is clean or gone: each fails the gate. */
    stale: Array<{ file: string; why: string }>;
}

/** Split a scan's violations by the PENDING map (repo-relative posix path -> reason). */
export function judgePending(violations: RealpathViolation[], pending: Readonly<Record<string, string>> = PENDING): PendingJudgement {
    const open: RealpathViolation[] = [];
    const waiting = new Map<string, number>();
    for (const v of violations) {
        const rel = repoRel(v.file);
        if (Object.hasOwn(pending, rel)) waiting.set(rel, (waiting.get(rel) ?? 0) + 1);
        else open.push(v);
    }
    const stale: Array<{ file: string; why: string }> = [];
    for (const file of Object.keys(pending)) {
        if (!fs.existsSync(path.join(REPO_ROOT, file))) stale.push({ file, why: 'the file no longer exists' });
        else if (!waiting.has(file)) stale.push({ file, why: 'the file no longer violates the gate' });
    }
    return { open, waiting, stale };
}

/** Print the open violations, the stale PENDING entries and the summary line; the exit code (0 clean, 1 otherwise). */
export function reportSuiteScan(scan: SuiteScan, io: Io, pending: Readonly<Record<string, string>> = PENDING): number {
    const j = judgePending(scan.violations, pending);
    for (const v of j.open) io.out(`${repoRel(v.file)}:${v.line} ${v.kind} ${v.code} -- ${v.detail}`);
    for (const s of j.stale) io.out(`${s.file} stale-pending -- ${s.why}: remove its PENDING entry in scripts/check-realpath-mocks.ts`);
    const held = [...j.waiting.values()].reduce((a, b) => a + b, 0);
    const reached = scan.files.length - scan.rootFiles.length;
    io.out(
        `check-realpath-mocks: fake-ban gate over test/${SUITES.join(', test/')}: ${scan.result.viUses} vi uses (${scan.result.mockCalls} mock calls) checked in ${scan.files.length} files (${scan.testFiles} test files, ${reached} reached from outside the suites, ${scan.strictFiles} under the real-path spy rule), ${scan.casts.assertions} type assertions in ${scan.casts.files} TypeScript files checked for stand-in casts, ${scan.configs.length} project configs checked; ${j.open.length} violations, ${held} more in ${j.waiting.size} PENDING files, ${j.stale.length} stale PENDING entries`,
    );
    return j.open.length === 0 && j.stale.length === 0 ? 0 : 1;
}

/**
 * The files that still fake (repo-relative path -> reason), each waiting for the plan that rewrites it (28-15 to
 * 28-41). Their violations are counted, not printed; an entry whose file is clean or gone fails the gate. Remove an
 * entry in the commit that converts its file; never add one (code review checks it; 28-54 requires the map empty).
 */
export const PENDING: Readonly<Record<string, string>> = Object.freeze({
    'test/fixtures/api.fixtures.ts': 'cast: 3',
    'test/fork/antiRugDetector.fork.test.ts':
        'fake: anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts; cast: 14',
    'test/fork/rails/forkRails.fork.test.ts': 'cast: 1',
    'test/fork/realMainnetGate.fork.test.ts': 'cast: 1',
    'test/helpers/botModules.ts': 'cast: 1',
    'test/integration/anti-rug/botWiring.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, chain/index.ts, config/requiredEnv.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 7',
    'test/integration/anti-rug/multiSignalEnd2End.test.ts':
        'fake: anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts; cast: 39',
    'test/integration/anti-rug/wsReconnectBackfill.test.ts': 'fake: anti-rug/exitTrigger.ts, anti-rug/lpBaseline.ts, ethers, infra/db/index.ts; cast: 10',
    'test/integration/api/auth.test.ts': 'fake: infra/db/index.ts, risk/riskManager.ts',
    'test/integration/api/chains.test.ts': 'fake: exit/exitEngine.ts, risk/riskManager.ts',
    'test/integration/api/controls.test.ts': 'fake: exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts',
    'test/integration/api/health.test.ts': 'fake: infra/db/index.ts, risk/riskManager.ts',
    'test/integration/api/positions.test.ts': 'fake: api/helpers/positions.ts',
    'test/integration/api/risk.test.ts': 'fake: infra/db/index.ts, risk/riskManager.ts',
    'test/integration/api/trades.test.ts': 'fake: infra/db/index.ts',
    'test/integration/api/wsPush.test.ts':
        'fake: api/helpers/positions.ts, api/middleware/auth.ts, api/routes/auth.ts, api/routes/controls.ts, api/routes/risk.ts, api/routes/trades.ts, api/ws/handler.ts, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts',
    'test/integration/exitMonitor.test.ts':
        'fake: config/requiredEnv.ts, exit/config.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/txManager.ts',
    'test/integration/fixtures/startupFailureChild.ts': 'cast: 1',
    'test/integration/killswitchCheckpoints.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts',
    'test/integration/mevStrategies.test.ts': 'fake: @flashbots/ethers-provider-bundle, config/requiredEnv.ts, ethers, infra/db/index.ts',
    'test/integration/midRunWalletCheck.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1',
    'test/integration/pauseCli.test.ts': 'fake: exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts',
    'test/integration/pauseFlow.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts',
    'test/integration/preflightInvocation.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1',
    'test/integration/rails/notifierRefusalIntegration.test.ts': 'cast: 1',
    'test/integration/txManager.test.ts':
        'fake: @flashbots/ethers-provider-bundle, config/requiredEnv.ts, ethers, infra/db/index.ts, submission/mev/bloxroute.ts, submission/mev/flashbots.ts, submission/mev/passthrough.ts',
    'test/integration/v2HoneypotIntegration.test.ts':
        'fake: ethers, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3',
    'test/integration/v3HoneypotIntegration.test.ts':
        'fake: ethers, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3',
    'test/integration/v3LiquidityWait.test.ts': 'fake: ethers, infra/db/index.ts; cast: 1',
    'test/integration/wsReconnect.test.ts': 'fake: config/requiredEnv.ts, ethers',
    'test/realpath/buyClaim.test.ts': 'cast: 1',
    'test/realpath/buyIntentKillPoints.test.ts': 'cast: 1',
    'test/realpath/characterization/deliberateBuyBody.test.ts': 'cast: 1',
    'test/realpath/env/envMatrix.test.ts': 'cast: 1',
    'test/realpath/fixtures/buyKillChild.ts': 'cast: 2',
    'test/realpath/fixtures/globalRejectionChild.ts': 'cast: 1',
    'test/realpath/harness/world.ts': 'cast: 1',
    'test/realpath/harnessAlertFail.test.ts': 'cast: 1',
    'test/realpath/harnessAlertHold.test.ts': 'cast: 1',
    'test/realpath/operator/seededDashboard.serve.ts': 'cast: 3',
    'test/realpath/ordering/boot.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-ANTIRUG-037.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-API-004.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-BUY-030.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-BUY-043.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-BUY-045.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-BUY-050.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-BUY-054.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-DASH-003.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-DB-001.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-DB-033.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-DB-042.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-DB-051.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-EXIT-045.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-SCRIPTS-004.test.ts': 'cast: 2',
    'test/realpath/triage/AUD-SCRIPTS-018.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-TX-002.test.ts': 'cast: 1',
    'test/realpath/triage/AUD-TX-028.test.ts': 'cast: 1',
    'test/realpath/triage/fixtures/AUD-ANTIRUG-017-boot.ts': 'cast: 1',
    'test/realpath/triage/fixtures/AUD-API-002-restart.ts': 'cast: 1',
    'test/realpath/triage/fixtures/AUD-DB-001-limits.ts': 'cast: 1',
    'test/realpath/triage/fixtures/AUD-SCRIPTS-020-boot.ts': 'cast: 1',
    'test/realpath/triage/fixtures/goplusHeldAnswer.ts': 'cast: 1',
    'test/realpath/triage/fixtures/mudraHeldAnswer.ts': 'cast: 1',
    'test/realpath/triage/fixtures/notifierFailedAlert.ts': 'cast: 2',
    'test/unit/anti-rug/allowlist.test.ts': 'cast: 6',
    'test/unit/anti-rug/circuitBreaker.test.ts': 'cast: 24',
    'test/unit/anti-rug/detectorEvaluator.test.ts': 'fake: anti-rug/exitTrigger.ts, anti-rug/lpBaseline.ts, ethers, infra/db/index.ts; cast: 84',
    'test/unit/anti-rug/detectorRegistry.test.ts': 'fake: anti-rug/lpBaseline.ts, infra/db/index.ts; cast: 35',
    'test/unit/anti-rug/dryRunTimestamp.test.ts': 'fake: anti-rug/lpBaseline.ts, infra/db/index.ts, infra/providers/index.ts; cast: 7',
    'test/unit/anti-rug/exitTrigger.test.ts': 'fake: anti-rug/circuitBreaker.ts, exit/exitEngine.ts, infra/concurrency/exitManager.ts; cast: 14',
    'test/unit/anti-rug/lpBaseline.test.ts': 'fake: ethers, infra/db/index.ts; cast: 12',
    'test/unit/api/antiRug.test.ts':
        'fake: anti-rug/circuitBreaker.ts, api/helpers/positions.ts, api/routes/controls.ts, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts',
    'test/unit/api/broadcastQuotes.test.ts': 'fake: exit/pricing.ts, infra/db/index.ts; cast: 4',
    'test/unit/app/periodicChecks.test.ts': 'fake: infra/db/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1',
    'test/unit/bot/buyNonceLock.test.ts': 'fake: submission/txManager.ts; cast: 2',
    'test/unit/bot/deliberateBuyAffordability.test.ts':
        'fake: anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txManager.ts, submission/txSettle.ts; cast: 10',
    'test/unit/bot/deliberateBuyArmMonitoring.test.ts':
        'fake: anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txSettle.ts; cast: 12',
    'test/unit/bot/exitFailedHeldResume.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, app/exitWatchdog.ts, chain/index.ts, config/requiredEnv.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 6',
    'test/unit/bot/noDoubleBuyReconcile.test.ts':
        'fake: anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txSettle.ts; cast: 26',
    'test/unit/bot/snipeFailClean.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/mev/reconciliation.ts, submission/txManager.ts',
    'test/unit/bot/twoStageSigint.test.ts':
        'fake: anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 4',
    'test/unit/bot/watchdog.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 2',
    'test/unit/botNodeFloor.test.ts': 'cast: 2',
    'test/unit/chainRegistry.test.ts': 'fake: infra/providers/index.ts; cast: 1',
    'test/unit/chainRegistry/antiRugConfig.test.ts': 'fake: infra/providers/index.ts; cast: 2',
    'test/unit/chainRestart.test.ts': 'fake: ethers, submission/txManager.ts',
    'test/unit/configEnvVar.test.ts': 'fake: infra/concurrency/exitManager.ts, infra/db/index.ts; cast: 2',
    'test/unit/exitEngine.test.ts': 'fake: config/requiredEnv.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/txManager.ts',
    'test/unit/exitEngine/antiRugBounded.test.ts':
        'fake: anti-rug/circuitBreaker.ts, anti-rug/dryRunOutcomes.ts, exit/exitEngine.ts, infra/concurrency/exitManager.ts; cast: 6',
    'test/unit/exitEngine/antiRugReason.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 9',
    'test/unit/exitEngine/attemptBudget.test.ts': 'fake: submission/txSettle.ts; cast: 3',
    'test/unit/exitEngine/exitInclusionLadder.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 11',
    'test/unit/exitEngine/exitWorker.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 3',
    'test/unit/exitEngine/exitWorkerRealPath.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 3',
    'test/unit/exitEngine/failedExitBalanceTruth.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 10',
    'test/unit/exitEngine/noDoubleSellReconcile.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txSettle.ts; cast: 5',
    'test/unit/exitEngine/opEnrichment.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 12',
    'test/unit/exitEngine/partialSellDecoupled.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 2',
    'test/unit/exitEngine/pollTelemetry.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 5',
    'test/unit/exitEngine/sellNonceLock.test.ts':
        'fake: anti-rug/registry.ts, config/requiredEnv.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 2',
    'test/unit/exitEngineSell.test.ts':
        'fake: config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts',
    'test/unit/exitEngineZeroBalance.test.ts':
        'fake: config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts',
    'test/unit/honeypotDispatch.test.ts': 'fake: safety/honeypot/checkerContract.ts, safety/honeypot/simulator.ts',
    'test/unit/logRange.test.ts': 'cast: 1',
    'test/unit/mevStrategies/flashbotsBundleHash.test.ts': 'fake: @flashbots/ethers-provider-bundle, ethers; cast: 2',
    'test/unit/mevStrategies/flashbotsMultiBuilder.test.ts': 'fake: @flashbots/ethers-provider-bundle, ethers; cast: 2',
    'test/unit/mevStrategies/gasMultiplier.test.ts': 'cast: 4',
    'test/unit/mevStrategies/gasPriceCeiling.test.ts': 'cast: 14',
    'test/unit/mevStrategies/inclusionReconciliation.test.ts':
        'fake: @flashbots/ethers-provider-bundle, anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3',
    'test/unit/mevStrategies/inclusionReconciliationConfig.test.ts': 'cast: 3',
    'test/unit/nodeFloor.test.ts': 'cast: 1',
    'test/unit/positionsHelper.test.ts': 'fake: exit/exitEngine.ts, infra/db/index.ts',
    'test/unit/preflight/antiRugLiveGate.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 5',
    'test/unit/preflight/crossEnvRules.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts',
    'test/unit/preflight/exitAffordability.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 22',
    'test/unit/preflight/honeypotCheckerCode.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 3',
    'test/unit/preflight/mevHealth.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 4',
    'test/unit/preflight/rpcHealth.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 6',
    'test/unit/preflight/staleData.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts',
    'test/unit/preflight/walletBalance.test.ts': 'fake: infra/db/index.ts, submission/txManager.ts; cast: 9',
    'test/unit/provider.test.ts': 'fake: config/requiredEnv.ts, ethers',
    'test/unit/rails/notifierRefusal.test.ts': 'cast: 1',
    'test/unit/riskManager.test.ts': 'fake: infra/db/index.ts',
    'test/unit/safetyBank/checkTokenMetadataForChain.test.ts': 'fake: ethers; cast: 2',
    'test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts': 'fake: ethers; cast: 2',
    'test/unit/safetyBank/isLiquidityLockedForChain.test.ts': 'fake: ethers; cast: 2',
    'test/unit/safetyBank/isLiquiditySufficientForChain.test.ts': 'fake: ethers; cast: 2',
    'test/unit/safetyBank/simulateSwapForChain.test.ts': 'fake: ethers; cast: 2',
    'test/unit/telegramListener.test.ts': 'fake: detection/alphaDrop.ts',
    'test/unit/thirdPartyHttpFence.test.ts': 'cast: 1',
    'test/unit/v3Abis.test.ts': 'fake: infra/providers/index.ts',
});

// ---------------------------------------------------------------------------------------------
// Self-test: temp files outside the repo, one case each
// ---------------------------------------------------------------------------------------------

interface SelfTestCase {
    id: string;
    what: string;
    source: string;
    /** Expected violation kinds, in order; [] means the file must pass. */
    expect: RealpathViolationKind[];
}

function posix(p: string): string {
    return p.split(path.sep).join('/');
}

export function selfTestCases(): SelfTestCase[] {
    const src = (rel: string): string => posix(path.join(REPO_ROOT, 'src', rel));
    const pkg = (name: string): string => posix(path.join(REPO_ROOT, 'node_modules', name));
    const head = "import { vi } from 'vitest';\n";
    return [
        {
            id: 'allowed-mock-passes',
            what: 'mocks of the logger, the notifier, the broadcaster and axios (by resolved path) pass, and the fake clock needs no mock',
            source: `${head}vi.mock('${src('infra/logger')}', () => ({}));\nvi.mock('${src('infra/notifier')}');\nvi.doMock('${src('infra/broadcast')}');\nvi.mock('${pkg('axios')}');\nvi.useFakeTimers();\nvi.resetModules();\n`,
            expect: [],
        },
        {
            id: 'mock-src-db-refused',
            what: 'a vi.mock of src/utils/db is refused (the AC-02 demonstration)',
            source: `${head}vi.mock('${src('infra/db/index')}', () => ({ db: {} }));\n`,
            expect: ['forbidden-mock'],
        },
        { id: 'mock-ethers-refused', what: 'a vi.mock of ethers is refused', source: `${head}vi.mock('${pkg('ethers')}');\n`, expect: ['forbidden-mock'] },
        {
            id: 'bare-ethers-refused',
            what: "a bare vi.mock('ethers') is refused too (the tsconfig paths entry resolves it from anywhere)",
            source: `${head}vi.mock('ethers');\n`,
            expect: ['forbidden-mock'],
        },
        { id: 'non-literal-refused', what: 'a non-literal specifier is refused', source: `${head}const p = 'axios';\nvi.mock(p);\n`, expect: ['non-literal'] },
        {
            id: 'stub-global-refused',
            what: "vi.stubGlobal is refused, also as vi['stubGlobal']",
            source: `${head}vi.stubGlobal('fetch', () => 1);\nvi['stubGlobal']('WebSocket', class {});\n`,
            expect: ['stub-global', 'stub-global'],
        },
        {
            id: 'spy-on-src-refused',
            what: 'vi.spyOn on an import from src/ is refused',
            source: `${head}import * as bot from '${src('bot')}';\nvi.spyOn(bot, 'startMultiChainBot');\n`,
            expect: ['spy-on'],
        },
        {
            id: 'spy-on-process-kill-refused',
            what: "vi.spyOn(process, 'kill') and vi.spyOn(process, name) are refused",
            source: `${head}const name = 'exit';\nvi.spyOn(process, 'kill');\nvi.spyOn(process, name);\n`,
            expect: ['spy-on', 'spy-on'],
        },
        {
            id: 'spy-on-process-exit-passes',
            what: "vi.spyOn(process, 'exit') passes",
            source: `${head}vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('exit'); }) as never);\n`,
            expect: [],
        },
        {
            id: 'local-process-refused',
            what: "a local process variable makes vi.spyOn(process, 'exit') fail",
            source: `${head}const process = { exit(): void {} };\nvi.spyOn(process, 'exit');\n`,
            expect: ['spy-on'],
        },
        {
            id: 'imported-process-refused',
            what: "an imported process makes vi.spyOn(process, 'exit') fail",
            source: `${head}import process from 'node:process';\nvi.spyOn(process, 'exit');\n`,
            expect: ['spy-on'],
        },
        {
            id: 'import-mock-refused',
            what: 'vi.importMock is refused',
            source: `${head}void vi.importMock('${src('infra/db/index')}');\n`,
            expect: ['import-mock'],
        },
        {
            id: 'destructured-vi-refused',
            what: 'const { spyOn } = vi is refused',
            source: `${head}const { spyOn } = vi;\nspyOn(Math, 'random');\n`,
            expect: ['vi-escape'],
        },
        {
            id: 'aliased-vi-value-refused',
            what: 'const v = vi is refused',
            source: `${head}const v = vi;\nv.stubGlobal('fetch', () => 1);\n`,
            expect: ['vi-escape'],
        },
        {
            id: 'aliased-import-refused',
            what: "import { vi as v } from 'vitest' with v.stubGlobal is refused",
            source: "import { vi as v } from 'vitest';\nv.stubGlobal('fetch', () => 1);\n",
            expect: ['stub-global'],
        },
        {
            id: 'namespace-import-refused',
            what: "a namespace import (V.vi.mock of src/utils/db, V['vi'].stubGlobal) is checked the same way",
            source: `import * as V from 'vitest';\nV.vi.mock('${src('infra/db/index')}');\nV['vi'].stubGlobal('x', 1);\nV.describe('ok', () => {});\n`,
            expect: ['forbidden-mock', 'stub-global'],
        },
        {
            id: 'computed-member-refused',
            what: 'a computed member with a non-literal name is refused',
            source: `${head}const m = 'stubGlobal';\n(vi as any)[m]('fetch', 1);\n`,
            expect: ['vi-computed-member'],
        },
        {
            id: 'free-vi-refused',
            what: 'a free vi with no import (Vitest globals) is checked the same way',
            source: `vi.mock('${src('infra/db/index')}');\n`,
            expect: ['forbidden-mock'],
        },
        {
            id: 'vitest-require-refused',
            what: "require('vitest') and a re-export of vi are refused",
            source: `const t = require('vitest');\nexport { vi } from 'vitest';\nvoid t;\n`,
            expect: ['vitest-dynamic-load', 'vitest-reexport'],
        },
        {
            id: 'mock-member-value-refused',
            what: 'vi.mock taken as a value instead of called is refused',
            source: `${head}const m = vi.mock;\nvoid m;\n`,
            expect: ['vi-escape'],
        },
        {
            id: 'mock-object-refused',
            what: 'vi.mockObject is refused',
            source: `${head}import * as db from '${src('infra/db/index')}';\nvoid vi.mockObject(db);\n`,
            expect: ['mock-object'],
        },
    ];
}

interface ConfigSelfTestCase {
    id: string;
    what: string;
    /** The project the case's config holds and the check reads; 'realpath' when absent. */
    project?: string;
    /** The realpath project's keys beside its test key, as source text. */
    projectKeys: string;
    /** Root config keys beside the root test key, as source text (none when absent). */
    rootKeys?: string;
    /** Expected problem kinds, in order; [] means the config must pass. */
    expect: RealpathViolationKind[];
}

export function configSelfTestCases(): ConfigSelfTestCase[] {
    return [
        { id: 'config-no-alias-passes', what: 'a realpath project with no resolve key passes', projectKeys: 'extends: true,', expect: [] },
        {
            id: 'config-ethers-alias-refused',
            what: "the alias that gave src/ ethers' CommonJS build until plan 26-10 is refused (AC-40)",
            projectKeys:
                "extends: true, resolve: { alias: [{ find: /^ethers$/, replacement: path.resolve(import.meta.dirname, 'node_modules/ethers/lib.commonjs/index.js') }] },",
            expect: ['config-alias'],
        },
        {
            id: 'config-seeded-dashboard-alias-refused',
            what: "the same alias on the seeded-dashboard config's project is refused as on the realpath project (plan 26-11)",
            project: 'realpath-seeded-dashboard',
            projectKeys:
                "extends: true, resolve: { alias: [{ find: /^ethers$/, replacement: path.resolve(import.meta.dirname, 'node_modules/ethers/lib.commonjs/index.js') }] },",
            expect: ['config-alias'],
        },
        {
            id: 'config-empty-alias-refused',
            what: 'an alias key is refused whatever it holds, and so is any other resolve key',
            projectKeys: "extends: true, resolve: { alias: [], conditions: ['require'] },",
            expect: ['config-alias', 'config-alias'],
        },
        {
            id: 'config-root-resolve-refused',
            what: 'any root resolve key is refused, as on the project: extends: true hands it to the realpath project (26-REVIEW WR-02)',
            rootKeys: "resolve: { conditions: ['require'] },",
            projectKeys: 'extends: true,',
            expect: ['config-alias'],
        },
    ];
}

/** One case's config file, as vitest.config.ts is laid out. */
export function configSelfTestSource(c: ConfigSelfTestCase): string {
    return `import path from 'path';\nimport { defineConfig } from 'vitest/config';\nexport default defineConfig({\n    ${c.rootKeys ?? ''}test: { projects: [{ ${c.projectKeys} test: { name: '${c.project ?? 'realpath'}', include: ['test/realpath/**/*.test.ts'] } }] },\n});\n`;
}

function runSelfTest(io: Io): number {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'realpath-mock-gate-'));
    const rel = path.relative(REPO_ROOT, dir);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`self-test temp folder ${dir} is inside the repo`);
    let passed = 0;
    const cases = selfTestCases();
    const configCases = configSelfTestCases();
    const total = cases.length + configCases.length + 1;
    try {
        const allow = loadAllowList();
        const judge = (c: { id: string; what: string; expect: RealpathViolationKind[] }, got: RealpathViolationKind[]): void => {
            const ok = got.length === c.expect.length && got.every((k, i) => k === c.expect[i]);
            if (ok) passed += 1;
            io.out(`${ok ? 'PASS' : 'FAIL'} (${c.id}) ${c.what}: expected [${c.expect.join(', ')}], got [${got.join(', ')}]`);
        };
        for (const c of cases) {
            const file = path.join(dir, `${c.id}.ts`);
            fs.writeFileSync(file, c.source);
            judge(
                c,
                checkRealpathMocks([file], allow).violations.map((v) => v.kind),
            );
        }
        for (const c of configCases) {
            const file = path.join(dir, `${c.id}.config.ts`);
            fs.writeFileSync(file, configSelfTestSource(c));
            judge(
                c,
                checkVitestConfig(file, c.project).problems.map((p) => p.kind),
            );
        }
        // An empty folder checks nothing, so it exits 2, never 0.
        const empty = path.join(dir, 'empty');
        fs.mkdirSync(empty);
        const quiet: Io = { out: () => {}, err: () => {} };
        const code = run(['--root', empty], quiet);
        const ok = code === 2;
        if (ok) passed += 1;
        io.out(`${ok ? 'PASS' : 'FAIL'} (empty-folder-exits-2) an empty folder exits 2: expected exit 2, got ${code}`);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    io.out(`SELF-TEST ${passed === total ? 'PASSED' : 'FAILED'}: ${passed}/${total} cases`);
    return passed === total ? 0 : 1;
}

/** CLI entry, in-process testable. Returns the exit code. */
export function run(argv: string[], io: Io = defaultIo): number {
    try {
        const usage = 'usage: check-realpath-mocks.ts [--root <dir>] [--config <vitest config>] | --self-test';
        if (argv.length === 1 && argv[0] === '--self-test') return runSelfTest(io);
        if (argv.length === 0) return reportSuiteScan(scanSuites(DEFAULT_CONFIG), io);
        const opts = new Map<string, string>();
        for (let i = 0; i < argv.length; i += 2) {
            const k = argv[i];
            const v = argv[i + 1];
            if ((k !== '--root' && k !== '--config') || v === undefined || v === '' || opts.has(k)) throw new Error(usage);
            opts.set(k, v);
        }
        // --root alone reads no config (a temp folder has none); --config alone scans the four suites under that config.
        const root = opts.get('--root');
        if (root === undefined) return reportSuiteScan(scanSuites(opts.get('--config') ?? DEFAULT_CONFIG), io);
        return scanRoot(root, io, opts.get('--config'));
    } catch (e) {
        io.err(`check-realpath-mocks: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
    }
}

if (import.meta.main) {
    process.exitCode = run(process.argv.slice(2));
}

// Exported for test/unit/realpathMockGate.test.ts.
export { DEFAULT_ROOT as REALPATH_ROOT, DEFAULT_CONFIG as REALPATH_CONFIG, ALLOWED_MODULES };
