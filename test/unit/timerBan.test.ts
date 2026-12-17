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
    const names = exportedNames(PARSED.get(f)!);
    return REGISTRY_EXPORTS.every((x) => names.has(x));
});
const USES = SRC_FILES.flatMap((f) => timerUses(f, PARSED.get(f)!));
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
