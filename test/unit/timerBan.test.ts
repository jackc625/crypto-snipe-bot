// test/unit/timerBan.test.ts
// Phase 27 plan 27-20 Task 3 (QUAL-05, AC-40; CONTEXT D-12): every timer in src/ goes through the disposables
// registry, so the shutdown can dispose them (AC-42) and count what is left (AC-41). A unit test over the
// TypeScript AST (the TS 6 alias, as the signing census and test/unit/envBan.test.ts use), never a regex, so
// comments and strings do not count and every syntactic form does.
//
// AC-40 rule: in a src/ file other than the registry module, it fails naming file:line for
//   - a reference to a timer global: setTimeout, setInterval, setImmediate, and their clear functions
//     (clearTimeout, clearInterval, clearImmediate: a registry handle cleared around the registry would stay
//     counted live), as a call, a value (an alias `const t = setTimeout`, an argument, a shorthand property,
//     an export) or a type query (`ReturnType<typeof setTimeout>`);
//   - the same name read from the global object: globalThis.setTimeout, global.setTimeout,
//     globalThis['setTimeout'], a local alias of the global object (`const g = globalThis; g.setTimeout`), and
//     destructuring (`const { setTimeout: t } = globalThis`);
//   - any import of Node's timer modules ('timers', 'node:timers', 'timers/promises', 'node:timers/promises'):
//     an import declaration, import = require, require() and a dynamic import().
// A property of another object (`clock.setTimeout`), an object key and a declaration's own name are not
// references to the global.
//
// The registry module is identified by directory and exported symbols, never by a named file (the AC-37 gate):
// the one src/infra/ file that exports disposeAll, backstop and liveCount.
//
// Non-empty guard (D-12): the walk scans at least 100 src/ files, exactly one registry module is found, and the
// same detector sees each of setTimeout, setInterval and setImmediate inside it, so a broken walk or a detector
// that finds nothing cannot pass.
//
// Plan 27-21 adds the AC-36 rule (no setInterval or registry interval with an async callback and no in-flight
// guard) to this file, as its own describe block over the same SRC_FILES and parsed sources.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT } from '../helpers/sourceGraph.ts';

const MIN_SRC_FILES = 100;
/** The directory the registry module lives in (ARCHITECTURE §6.2: infra owns the timer registry). */
const REGISTRY_DIR = 'src/infra/';
/** The exported symbols that identify the registry module. */
const REGISTRY_EXPORTS: readonly string[] = ['disposeAll', 'backstop', 'liveCount'];
/** The timer globals that create a timer; the guard requires the registry to use each. */
const TIMER_CREATORS: readonly string[] = ['setTimeout', 'setInterval', 'setImmediate'];
const TIMER_GLOBALS: ReadonlySet<string> = new Set([...TIMER_CREATORS, 'clearTimeout', 'clearInterval', 'clearImmediate']);
const TIMER_MODULES: ReadonlySet<string> = new Set(['timers', 'node:timers', 'timers/promises', 'node:timers/promises']);
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'global']);

interface TimerUse {
    file: string;
    line: number;
    rule: 'timer-global' | 'timers-module';
    /** The timer global's name, or the module specifier. */
    name: string;
    text: string;
}

/** Every .ts file (no .d.ts) under the repo-relative directory, as repo-relative paths with forward slashes. */
function walk(relDir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(path.join(REPO_ROOT, relDir), { withFileTypes: true })) {
        const rel = `${relDir}/${entry.name}`;
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') out.push(...walk(rel));
        } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(rel);
    }
    return out;
}

function parse(file: string): ts.SourceFile {
    return ts.createSourceFile(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** The expression inside parentheses, type assertions (as, satisfies, <T>) and non-null assertions. */
function unwrap(e: ts.Expression): ts.Expression {
    let x = e;
    while (
        ts.isParenthesizedExpression(x) ||
        ts.isAsExpression(x) ||
        ts.isSatisfiesExpression(x) ||
        ts.isTypeAssertionExpression(x) ||
        ts.isNonNullExpression(x)
    )
        x = x.expression;
    return x;
}

const nameText = (n: ts.Node): string | null => (ts.isIdentifier(n) || ts.isStringLiteralLike(n) ? n.text : null);

/** The names in this file that stand for the global object: globalThis, global, and locals set to either, to a fixed point. */
function globalAliases(sf: ts.SourceFile): Set<string> {
    const names = new Set<string>(GLOBAL_OBJECTS);
    for (let grew = true; grew;) {
        grew = false;
        const visit = (n: ts.Node): void => {
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !names.has(n.name.text)) {
                const init = unwrap(n.initializer);
                if (ts.isIdentifier(init) && names.has(init.text)) {
                    names.add(n.name.text);
                    grew = true;
                }
            }
            ts.forEachChild(n, visit);
        };
        visit(sf);
    }
    return names;
}

/** True when `e` is the global object (an alias name). */
function isGlobalRef(e: ts.Node, aliases: ReadonlySet<string>): boolean {
    if (ts.isIdentifier(e)) return aliases.has(e.text);
    return ts.isExpression(e) && ts.isIdentifier(unwrap(e)) && aliases.has((unwrap(e) as ts.Identifier).text);
}

/**
 * True when identifier `n` (a timer global's name) is not a reference to the global: a property of another object
 * (or of the global object, reported by its own form), an object key, a member's or a declaration's own name, an
 * import specifier (reported as a timers-module import).
 */
function isNotAReference(n: ts.Identifier): boolean {
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p) && p.name === n) return true;
    if (ts.isQualifiedName(p) && p.right === n) return true;
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p)) && p.name === n) return true;
    if ((ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p)) && p.name === n) return true;
    if (ts.isEnumMember(p) && p.name === n) return true;
    if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p)) && p.name === n) return true;
    if (ts.isBindingElement(p) && (p.propertyName === n || p.name === n)) return true;
    if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return true;
    return false;
}

/** The module specifier of a require('x') or import('x') call, or null. */
function calledModule(n: ts.CallExpression): string | null {
    const isRequire = ts.isIdentifier(n.expression) && n.expression.text === 'require';
    const isImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
    if (!isRequire && !isImport) return null;
    const arg = n.arguments[0];
    return arg && ts.isStringLiteralLike(arg) ? arg.text : null;
}

/** Every timer use in one parsed file (see the header for the forms). */
function timerUses(file: string, sf: ts.SourceFile): TimerUse[] {
    const aliases = globalAliases(sf);
    const out: TimerUse[] = [];
    const add = (n: ts.Node, rule: TimerUse['rule'], name: string): void => {
        out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, rule, name, text: n.getText(sf).slice(0, 80) });
    };
    const visit = (n: ts.Node): void => {
        // A bare reference: setTimeout(...), const t = setTimeout, { setTimeout }, typeof setTimeout.
        if (ts.isIdentifier(n) && TIMER_GLOBALS.has(n.text) && !isNotAReference(n)) add(n, 'timer-global', n.text);
        // globalThis.setTimeout / global.setTimeout / g.setTimeout (g an alias of the global object).
        if (ts.isPropertyAccessExpression(n) && TIMER_GLOBALS.has(n.name.text) && isGlobalRef(n.expression, aliases)) add(n, 'timer-global', n.name.text);
        // typeof globalThis.setTimeout (a qualified name inside a type query).
        if (ts.isQualifiedName(n) && TIMER_GLOBALS.has(n.right.text) && isGlobalRef(n.left, aliases)) add(n, 'timer-global', n.right.text);
        // globalThis['setTimeout'].
        if (ts.isElementAccessExpression(n) && isGlobalRef(n.expression, aliases)) {
            const key = nameText(n.argumentExpression);
            if (key !== null && TIMER_GLOBALS.has(key)) add(n, 'timer-global', key);
        }
        // const { setTimeout: t } = globalThis.
        if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer && isGlobalRef(n.initializer, aliases)) {
            for (const el of n.name.elements) {
                const key = nameText(el.propertyName ?? el.name);
                if (key !== null && TIMER_GLOBALS.has(key)) add(el, 'timer-global', key);
            }
        }
        // import ... from 'timers' / 'timers/promises'; import x = require('timers').
        if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && TIMER_MODULES.has(n.moduleSpecifier.text))
            add(n, 'timers-module', n.moduleSpecifier.text);
        if (
            ts.isImportEqualsDeclaration(n) &&
            ts.isExternalModuleReference(n.moduleReference) &&
            ts.isStringLiteral(n.moduleReference.expression) &&
            TIMER_MODULES.has(n.moduleReference.expression.text)
        )
            add(n, 'timers-module', n.moduleReference.expression.text);
        // require('timers') / import('timers/promises').
        if (ts.isCallExpression(n)) {
            const mod = calledModule(n);
            if (mod !== null && TIMER_MODULES.has(mod)) add(n, 'timers-module', mod);
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
}

/** The names a file exports at its top level (export function / const / class / let). */
function exportedNames(sf: ts.SourceFile): Set<string> {
    const names = new Set<string>();
    for (const s of sf.statements) {
        const exported = ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (!exported) continue;
        if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.add(s.name.text);
        if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
    }
    return names;
}

const SRC_FILES = walk('src');
const PARSED = new Map(SRC_FILES.map((f) => [f, parse(f)] as const));
const REGISTRY_FILES = SRC_FILES.filter((f) => {
    if (!f.startsWith(REGISTRY_DIR)) return false;
    const names = exportedNames(must(PARSED.get(f), `the parse of ${f}`));
    return REGISTRY_EXPORTS.every((x) => names.has(x));
});
const USES = SRC_FILES.flatMap((f) => timerUses(f, must(PARSED.get(f), `the parse of ${f}`)));
const show = (u: TimerUse): string => `${u.file}:${u.line} [${u.rule}] ${u.text}`;

describe('AC-40: every timer in src/ goes through the disposables registry (D-12, AST)', () => {
    it(`the walk scans at least ${String(MIN_SRC_FILES)} src/ files, finds exactly one registry module and sees each timer global inside it (non-empty guard)`, () => {
        expect(SRC_FILES.length).toBeGreaterThanOrEqual(MIN_SRC_FILES);
        expect(REGISTRY_FILES, `the ${REGISTRY_DIR} file exporting ${REGISTRY_EXPORTS.join(', ')}`).toHaveLength(1);
        const inRegistry = USES.filter((u) => u.file === REGISTRY_FILES[0] && u.rule === 'timer-global').map((u) => u.name);
        for (const name of TIMER_CREATORS) expect(inRegistry, `the registry module's ${name} calls`).toContain(name);
    });

    it('no src/ file outside the registry module references a timer global, through any path to the global object', () => {
        expect(USES.filter((u) => !REGISTRY_FILES.includes(u.file) && u.rule === 'timer-global').map(show)).toEqual([]);
    });

    it("no src/ file imports Node's timer modules (timers, timers/promises), the registry module included", () => {
        expect(USES.filter((u) => u.rule === 'timers-module').map(show)).toEqual([]);
    });
});

// ---- AC-36 (plan 27-21; card OD-80, D-26; D-12, D-18; RESEARCH Pitfall 16) ----
//
// No repeating async loop in src/ can overlap itself. A repeating registration is a call of the registry's
// `every` (resolved by symbol to the registry module found above) or of setInterval. Its callback fails, naming
// file:line, when it is
//   - an async function (or one whose return type is a Promise), or
//   - a sync function that starts a Promise-returning call (`() => void f()`, `() => { f().catch(...) }`), or
//   - a named function reference (a declared function, a method, a const holding a function) of either kind, or
//   - a factory call (`pollTick(...)`), read as the functions it returns,
// unless the function that runs the async work starts with an in-flight guard, the D-33 shape: its first
// statement returns early on a condition naming a flag, the flag is then set to true, and a later try's finally
// sets it to false (the flag a local, a `this` field or a field of the function's own parameter, `s.flag`). A
// sync callback that starts a Promise passes when the started function has the guard. Promise-returning is
// read from the type checker (a ts.createProgram over the src/ files with the repo tsconfig), so indirect
// callbacks are seen (Pitfall 16). A callback whose function is not found in src/ and whose type returns a
// Promise fails.
//
// Non-empty guard: at least MIN_LOOPS registrations are found, and the four callback forms above (inline async,
// sync starting a Promise, named reference, factory call) each occur, so a broken walk cannot pass.

const MIN_LOOPS = 12;
type CallbackForm = 'inline' | 'named' | 'factory' | 'opaque';
type FnLike = ts.FunctionLikeDeclaration;

interface LoopVerdict {
    at: string;
    form: CallbackForm;
    ok: boolean;
    how: string;
    /** True when a sync callback starts a Promise (the form `() => void f()`). */
    startsPromise: boolean;
}

function srcProgram(): ts.Program {
    const cfgPath = path.join(REPO_ROOT, 'tsconfig.json');
    const raw = ts.readConfigFile(cfgPath, (p) => ts.sys.readFile(p));
    if (raw.error) throw new Error(ts.flattenDiagnosticMessageText(raw.error.messageText, '\n'));
    const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, REPO_ROOT);
    const rootNames = SRC_FILES.map((f) => path.join(REPO_ROOT, f).replace(/\\/g, '/'));
    return ts.createProgram({ rootNames, options: { ...parsed.options, noEmit: true } });
}

const relOf = (sf: ts.SourceFile): string => path.relative(REPO_ROOT, sf.fileName).replace(/\\/g, '/');
const isFnLike = (n: ts.Node): n is FnLike => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);

function isThenable(t: ts.Type, checker: ts.TypeChecker): boolean {
    if (t.isUnion()) return t.types.some((x) => isThenable(x, checker));
    if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
    return checker.getPropertyOfType(t, 'then') !== undefined;
}

function returnsPromise(fn: FnLike, checker: ts.TypeChecker): boolean {
    if ((ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) !== 0) return true;
    const sig = checker.getSignatureFromDeclaration(fn);
    return sig !== undefined && isThenable(checker.getReturnTypeOfSignature(sig), checker);
}

function declOf(e: ts.Expression, checker: ts.TypeChecker): ts.Declaration | undefined {
    const at = ts.isPropertyAccessExpression(e) ? e.name : e;
    let sym = checker.getSymbolAtLocation(at);
    if (sym && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = checker.getAliasedSymbol(sym);
    return sym?.valueDeclaration ?? sym?.declarations?.[0];
}

/** The function a declaration holds: itself, or a const initialized to a function expression. */
function fnOfDecl(d: ts.Declaration): FnLike | undefined {
    if (isFnLike(d)) return d;
    if (ts.isVariableDeclaration(d) && d.initializer) {
        const init = unwrap(d.initializer);
        if (isFnLike(init)) return init;
    }
    return undefined;
}

/** Visit `n`'s subtree without entering nested functions. */
function visitOwn(n: ts.Node, fn: (x: ts.Node) => void): void {
    const go = (x: ts.Node): void => {
        fn(x);
        if (!isFnLike(x)) ts.forEachChild(x, go);
    };
    ts.forEachChild(n, go);
}

/** The function expressions a factory returns (its own return statements). */
function returnedFns(f: FnLike): FnLike[] {
    const out: FnLike[] = [];
    if (!f.body) return out;
    if (!ts.isBlock(f.body)) {
        const e = unwrap(f.body);
        return isFnLike(e) ? [e] : out;
    }
    visitOwn(f.body, (x) => {
        if (ts.isReturnStatement(x) && x.expression && isFnLike(unwrap(x.expression))) out.push(unwrap(x.expression) as FnLike);
    });
    return out;
}

/** A flag: a local, a `this` field, or a field of one of the function's own parameters (`params`). */
const flagKey = (e: ts.Expression, params: ReadonlySet<string>): string | null => {
    const x = unwrap(e);
    if (ts.isIdentifier(x)) return x.text;
    if (ts.isPropertyAccessExpression(x) && x.expression.kind === ts.SyntaxKind.ThisKeyword) return `this.${x.name.text}`;
    if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression) && params.has(x.expression.text)) return `${x.expression.text}.${x.name.text}`;
    return null;
};

function assignsFlag(s: ts.Statement, key: string | null, value: boolean, params: ReadonlySet<string>): string | null {
    if (!ts.isExpressionStatement(s) || !ts.isBinaryExpression(s.expression) || s.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
    const k = flagKey(s.expression.left, params);
    const want = value ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword;
    if (k === null || s.expression.right.kind !== want || (key !== null && k !== key)) return null;
    return k;
}

const endsInReturn = (s: ts.Statement): boolean =>
    ts.isReturnStatement(s) || (ts.isBlock(s) && s.statements.length > 0 && ts.isReturnStatement(must(s.statements.at(-1), 'the last statement')));

/** The in-flight flag of a function body in the D-33 shape (see the header), or null. */
function guardFlag(fn: FnLike): string | null {
    if (!fn.body || !ts.isBlock(fn.body)) return null;
    const [first, ...rest] = fn.body.statements;
    if (!first || !ts.isIfStatement(first) || first.elseStatement || !endsInReturn(first.thenStatement)) return null;
    const params = new Set(fn.parameters.flatMap((p) => (ts.isIdentifier(p.name) ? [p.name.text] : [])));
    const named = new Set<string>();
    const collect = (x: ts.Node): void => {
        if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) {
            const k = flagKey(x, params);
            if (k !== null) named.add(k);
        }
        ts.forEachChild(x, collect);
    };
    collect(first.expression);
    for (let i = 0; i < rest.length; i++) {
        const key = assignsFlag(must(rest[i], 'statement i'), null, true, params);
        if (key === null || !named.has(key)) continue;
        const cleared = rest
            .slice(i + 1)
            .some(
                (s) =>
                    ts.isTryStatement(s) && s.finallyBlock !== undefined && s.finallyBlock.statements.some((f) => assignsFlag(f, key, false, params) !== null),
            );
        if (cleared) return key;
    }
    return null;
}

/** One function the callback runs: async ones need the guard; sync ones may start only guarded Promises. */
function fnVerdict(fn: FnLike, checker: ts.TypeChecker): { ok: boolean; how: string; startsPromise: boolean } {
    const where = `${relOf(fn.getSourceFile())}:${String(fn.getSourceFile().getLineAndCharacterOfPosition(fn.getStart()).line + 1)}`;
    if (returnsPromise(fn, checker)) {
        const flag = guardFlag(fn);
        return flag
            ? { ok: true, how: `async, guarded by ${flag}`, startsPromise: false }
            : { ok: false, how: `an async function (${where}) with no in-flight guard`, startsPromise: false };
    }
    const started: string[] = [];
    const problems: string[] = [];
    if (fn.body)
        visitOwn(fn, (x) => {
            if (!ts.isCallExpression(x) || !isThenable(checker.getTypeAtLocation(x), checker)) return;
            const callee = unwrap(x.expression);
            // p.then / p.catch / p.finally: the Promise is started by the call it chains on, visited itself.
            if (ts.isPropertyAccessExpression(callee) && ['then', 'catch', 'finally'].includes(callee.name.text)) return;
            const d = declOf(callee, checker);
            const target = d ? fnOfDecl(d) : undefined;
            const text = x.getText().slice(0, 60);
            if (!target) problems.push(`starts ${text}, a Promise whose function is not found in src/`);
            else {
                const flag = guardFlag(target);
                if (flag) started.push(`${text} (guarded by ${flag})`);
                else problems.push(`starts ${text}, whose function has no in-flight guard`);
            }
        });
    if (problems.length > 0) return { ok: false, how: `a sync function (${where}) that ${problems.join('; ')}`, startsPromise: true };
    return { ok: true, how: started.length > 0 ? `sync, starts ${started.join(', ')}` : 'sync, starts no Promise', startsPromise: started.length > 0 };
}

function loopVerdicts(): LoopVerdict[] {
    const program = srcProgram();
    const checker = program.getTypeChecker();
    const registry = REGISTRY_FILES[0];
    const out: LoopVerdict[] = [];
    for (const file of SRC_FILES) {
        const sf = program.getSourceFile(path.join(REPO_ROOT, file).replace(/\\/g, '/'));
        if (!sf) throw new Error(`the program has no ${file}`);
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n)) {
                const callee = unwrap(n.expression);
                const d = declOf(callee, checker);
                const isEvery = d !== undefined && ts.isFunctionDeclaration(d) && d.name?.text === 'every' && relOf(d.getSourceFile()) === registry;
                const isSetInterval =
                    (ts.isIdentifier(callee) && callee.text === 'setInterval') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'setInterval');
                const cb = isEvery ? n.arguments[2] : isSetInterval ? n.arguments[0] : undefined;
                if (cb) {
                    const label = isEvery && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) ? n.arguments[0].text : 'setInterval';
                    const at = `${file}:${String(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1)} ${label}`;
                    out.push({ at, ...callbackVerdict(cb, checker) });
                }
            }
            ts.forEachChild(n, visit);
        };
        visit(sf);
    }
    return out;
}

function callbackVerdict(cb: ts.Expression, checker: ts.TypeChecker): Omit<LoopVerdict, 'at'> {
    const x = unwrap(cb);
    let form: CallbackForm;
    let fns: FnLike[] = [];
    if (isFnLike(x)) {
        form = 'inline';
        fns = [x];
    } else if (ts.isCallExpression(x)) {
        form = 'factory';
        const d = declOf(unwrap(x.expression), checker);
        const f = d ? fnOfDecl(d) : undefined;
        fns = f ? returnedFns(f) : [];
        if (fns.length === 0)
            return { form, ok: false, how: `a factory call (${x.getText().slice(0, 40)}) whose returned function is not found in src/`, startsPromise: false };
    } else {
        form = 'named';
        const d = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declOf(x, checker) : undefined;
        const f = d ? fnOfDecl(d) : undefined;
        if (f) fns = [f];
        else {
            // A parameter or another value: only its type tells whether it returns a Promise.
            const returnsThenable = checker
                .getTypeAtLocation(x)
                .getCallSignatures()
                .some((s) => isThenable(checker.getReturnTypeOfSignature(s), checker));
            return returnsThenable
                ? { form: 'opaque', ok: false, how: 'a callback returning a Promise whose function is not found in src/', startsPromise: false }
                : { form: 'opaque', ok: true, how: 'sync (its type returns no Promise)', startsPromise: false };
        }
    }
    const verdicts = fns.map((f) => fnVerdict(f, checker));
    const bad = verdicts.filter((v) => !v.ok);
    return {
        form,
        ok: bad.length === 0,
        how: (bad.length > 0 ? bad : verdicts).map((v) => v.how).join(' | '),
        startsPromise: verdicts.some((v) => v.startsPromise),
    };
}

describe('AC-36: no repeating async loop in src/ can overlap itself (OD-80, D-26, D-18; Pitfall 16)', () => {
    const verdicts = loopVerdicts();

    it(`finds at least ${String(MIN_LOOPS)} repeating registrations and each callback form (inline, named, factory, sync starting a Promise) (non-empty guard)`, () => {
        expect(verdicts.length).toBeGreaterThanOrEqual(MIN_LOOPS);
        const forms = new Set(verdicts.map((v) => v.form));
        for (const f of ['inline', 'named', 'factory'] as const) expect([...forms], `a ${f} callback`).toContain(f);
        expect(
            verdicts.some((v) => v.startsPromise),
            'a sync callback that starts a guarded Promise',
        ).toBe(true);
    });

    it('every repeating registration whose callback runs async work has an in-flight guard (the D-33 shape)', () => {
        expect(verdicts.filter((v) => !v.ok).map((v) => `${v.at}: ${v.how}`)).toEqual([]);
    });
});
