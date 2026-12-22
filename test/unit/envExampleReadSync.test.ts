// test/unit/envExampleReadSync.test.ts
// Phase 25 plan 25-11 Task 1 (CLEAN-04, R8, AC-24, AC-25, D-ENV-EXAMPLE [USER-BINDING]; AUD-ROOT-004):
// .env.example lists exactly the env keys the code reads, both directions, and test/.env.test stays in
// lock-step with it. Source text only: a TypeScript AST of src/** and scripts/*.ts from the directory
// walk of test/helpers/sourceGraph.ts loadRepoModules, plus every .ts directly in contracts/ (the
// Hardhat config) and in contracts/scripts/ (the deploy script), never contracts/node_modules. No src/,
// scripts/ or contracts/ module is imported, and the env files are read with fs and parsed with
// dotenv's parse (never the real .env, never a write to process.env).
//
// A key counts as read when the code reads its value from process.env:
//   - a literal access: process.env.KEY or process.env['KEY'], and the same through an alias of
//     process.env (a parameter or variable initialized to process.env, or a parameter typed
//     NodeJS.ProcessEnv, which is how the env helpers and the boot read it);
//   - a computed access whose key is a template that starts `${...}_`: that leading part is a chain
//     prefix, expanded over ETH, BSC, BASE and ARB (as envNumberScan does);
//   - a computed access whose key the AST resolves: a const, a for-of or array-callback binding over
//     an array, Object.keys / Object.entries of an object literal, a member of an object literal,
//     a property of the objects of a registry the code iterates (src/config.ts REQUIRED_ENV_VARS,
//     only the entries whose guard `spec.required &&` lets the read run), and a parameter of a
//     named function, resolved through that function's call sites (readEnvNumber, readChainEnvNumber
//     and the other env helpers are read this way with each literal key their callers pass).
// A write or a delete is not a read. Keys that are not settings (OS, CI and test-runner keys, and a
// tool-to-child channel) are listed in NOT_SETTINGS with a reason; the keys of DELETED_ENV_KEYS are
// read only to warn that an old .env still sets them. A computed read the AST cannot resolve fails the
// test unless UNRESOLVED_READS names it (enclosing function + key expression) with a reason, and a
// stale entry fails too.
//
// .env.example rules: every key has a one-line description (its own line's comment, or the # line
// directly above it) of at least 5 words, counted as envExampleSpecs counts them, and either a value
// (not a `your_...` placeholder) or a description with a `(default: ...)` clause or the words "no
// default" (a secret or a required URL). test/.env.test holds .env.example's keys, less the rails'
// essential keys (test/rails/core.cjs ESSENTIAL_ENV_KEYS, which the rails never set from it), plus
// exactly TEST_ONLY_KEYS (test/helpers/testOnlyEnvKeys.ts). Key order has no meaning (R8 ordering).
//
// Each check is also run on inline fixtures, so it is shown able to fail.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import * as ts from 'typescript';
import * as dotenv from 'dotenv';
import { REPO_ROOT, loadRepoModules, resolveSpecifier } from '../helpers/sourceGraph.ts';
import { TEST_ONLY_KEYS } from '../helpers/testOnlyEnvKeys.ts';
import { lockStepProblems } from '../helpers/envLockStep.ts';
import { mayBeMissing } from '../../src/infra/guardReads.ts';

const req = createRequire(import.meta.url);
const ESSENTIAL_ENV_KEYS = (req('../rails/core.cjs') as { ESSENTIAL_ENV_KEYS: readonly string[] }).ESSENTIAL_ENV_KEYS;

const CHAIN_PREFIXES = ['ETH', 'BSC', 'BASE', 'ARB'] as const;

/** Keys the code reads that are not bot settings, so .env.example never lists them. */
const NOT_SETTINGS: Readonly<Record<string, string>> = Object.freeze({
    PATH: 'the OS executable search path, which scripts extend for the child processes they start',
    Path: 'the Windows spelling of the OS search path, read beside PATH by the same scripts',
    SystemRoot: 'the Windows system folder a script copies into a scrubbed child environment',
    ComSpec: 'the Windows command shell path a script copies into a scrubbed child environment',
    PATHEXT: 'the Windows executable extensions a script copies into a scrubbed child environment',
    APPDATA: 'the Windows roaming profile folder a script copies into a scrubbed child environment',
    LOCALAPPDATA: 'the Windows local profile folder a script copies into a scrubbed child environment',
    USERPROFILE: 'the Windows home folder a script copies into a scrubbed child environment',
    HOME: 'the POSIX home folder a script copies into a scrubbed child environment',
    TEMP: 'the OS temp folder a script copies into a scrubbed child environment',
    TMP: 'the OS temp folder a script copies into a scrubbed child environment',
    TMPDIR: 'the POSIX temp folder a script copies into a scrubbed child environment',
    ProgramFiles: 'the Windows program folder a script copies into a scrubbed child environment',
    ProgramData: 'the Windows shared data folder a script copies into a scrubbed child environment',
    OneDrive: 'the OS OneDrive folder that backup-state refuses as a backup destination',
    OneDriveConsumer: 'the OS personal OneDrive folder that backup-state refuses as a backup destination',
    OneDriveCommercial: 'the OS work OneDrive folder that backup-state refuses as a backup destination',
    VITEST: 'set by the test runner; the config skips loading .env while it is set',
    CI: 'set by the CI service; the recordings-compared check accepts --sole-run only under it',
});

/** Computed reads the AST cannot resolve, by enclosing function and key expression, each with the reason it is safe. */
const UNRESOLVED_READS: ReadonlyArray<{ fn: string; expr: string; reason: string }> = Object.freeze([
    {
        fn: 'collectEnvProblems',
        expr: 'p.key',
        reason: 'shows the value of a key envRuleProblems reported; those keys are the ENV_RULE_KEYS keys it reads itself, resolved there',
    },
    {
        fn: 'collectEnvProblems',
        expr: 'k',
        reason: 'shows the values of a GLOBAL_CROSS_KEY_RULES problem; those keys are ENV_NUMBER_SPECS keys, all read by assertEnvNumbers',
    },
    {
        // Plan 27-17 (AC-28, OD-63): the alias reader is called with literals by resolveEthRpcUrl
        // (ETH_RPC_URL, ALCHEMY_URL; resolved there) and with a schema key and its alias by the boot's
        // presence check (missingRequiredKeys), whose one aliased key is that same pair.
        fn: 'readEnvTextWithAlias',
        expr: 'key',
        reason: 'a schema text key with an alias: ETH_RPC_URL, read with literals by resolveEthRpcUrl and resolved there',
    },
    {
        fn: 'readEnvTextWithAlias',
        expr: 'alias',
        reason: "a schema text key's alias: ALCHEMY_URL, read with literals by resolveEthRpcUrl and resolved there",
    },
    {
        fn: 'withProcess',
        expr: 'k',
        reason: 'saves a test-tool patch of TEMP, TMP, TMPDIR and the run-id switches to restore it afterwards, never as a setting',
    },
]);

/**
 * Phase 27 plan 27-15 (AC-27, D-05): computed reads in the config readers whose key is any setting the
 * zod config schema defines, so their keys come from the schema. The keys are the keys of the spec
 * literals the schema parts (src/config/schema/*.ts) pass to the field builders, read from the source
 * text like every other key; a per-chain suffix is expanded over the chain prefixes. The boot's presence
 * check (missingRequiredKeys since plan 27-17) reads only the text settings marked `required: true`
 * or carrying a `requiredWhen` rule (requiredOnly).
 */
const SCHEMA_READS: ReadonlyArray<{ fn: string; expr: string; builders: string[]; requiredOnly?: true }> = Object.freeze([
    { fn: 'readEnvNumber', expr: 'key', builders: ['numberFields'] },
    { fn: 'readOptionalEnvNumber', expr: 'key', builders: ['numberFields'] },
    { fn: 'readChainEnvSetting', expr: 'key', builders: ['chainNumberFields'] },
    { fn: 'envRuleProblems', expr: 'rule.key', builders: ['ruleFields'] },
    { fn: 'collectEnvProblems', expr: 'key', builders: ['numberFields', 'chainNumberFields'] },
    { fn: 'collectEnvProblems', expr: 'rule.key', builders: ['ruleFields'] },
    { fn: 'missingRequiredKeys', expr: 'key', builders: ['stringFields'], requiredOnly: true },
    // Plan 27-17 (AC-29): the preflight's settings stage judges every set text setting against its format.
    { fn: 'collectEnvProblems', expr: 'e.key', builders: ['stringFields'] },
]);

// ---------------------------------------------------------------------------
// The read scan
// ---------------------------------------------------------------------------

export interface ScanModule {
    file: string;
    sf: ts.SourceFile;
}

export interface UnresolvedRead {
    file: string;
    line: number;
    fn: string;
    expr: string;
}

export interface ReadScan {
    keys: Map<string, string[]>;
    unresolved: UnresolvedRead[];
}

const OPTIONS: ts.CompilerOptions = {
    noResolve: true,
    noLib: true,
    types: [],
    allowJs: false,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
};
const ARRAY_CALLBACKS = new Set(['filter', 'map', 'forEach', 'some', 'every', 'find', 'findIndex', 'flatMap']);
const MAX_DEPTH = 14;

const norm = (f: string): string => {
    const p = path.resolve(f).split(path.sep).join('/');
    return process.platform === 'win32' ? p.toLowerCase() : p;
};

function unwrap(e: ts.Expression): ts.Expression {
    let x = e;
    while (
        ts.isParenthesizedExpression(x) ||
        ts.isAsExpression(x) ||
        ts.isNonNullExpression(x) ||
        ts.isTypeAssertionExpression(x) ||
        ts.isSatisfiesExpression(x)
    )
        x = x.expression;
    return x;
}

function isProcessEnv(e: ts.Node): boolean {
    return ts.isPropertyAccessExpression(e) && e.name.text === 'env' && ts.isIdentifier(e.expression) && e.expression.text === 'process';
}

// Not a type guard: a false result must not narrow a call expression away.
function isObjectCall(e: ts.Expression, method: string): boolean {
    if (!ts.isCallExpression(e)) return false;
    const c = unwrap(e.expression);
    return ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'Object' && c.name.text === method;
}

function propName(n: ts.PropertyName): string | null {
    if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
    return null;
}

/** The name a function is called by: its declaration name, its variable, or its method / property name. */
function fnName(fn: ts.Node): string | null {
    if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return propName(fn.name);
    if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && mayBeMissing(fn.parent)) {
        if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
        if (ts.isPropertyAssignment(fn.parent)) return propName(fn.parent.name);
    }
    return null;
}

function enclosingFn(n: ts.Node): string {
    for (let p = mayBeMissing(n.parent); p; p = mayBeMissing(p.parent)) {
        if (ts.isFunctionLike(p)) {
            const name = fnName(p);
            if (name) return name;
        }
    }
    return '<module>';
}

/** Scans the given modules for env reads (the rules in the header). */
export function scanEnvReads(mods: ScanModule[]): ReadScan {
    const byName = new Map(mods.map((m) => [norm(m.sf.fileName), m.sf]));
    const byRel = new Map(mods.map((m) => [m.file, m]));
    const host = ts.createCompilerHost(OPTIONS, true);
    const defaultGet = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, lang, onError, create) => byName.get(norm(fileName)) ?? defaultGet(fileName, lang, onError, create);
    const program = ts.createProgram({ rootNames: mods.map((m) => m.sf.fileName), options: OPTIONS, host });
    const checker = program.getTypeChecker();
    const relOf = (sf: ts.SourceFile): string =>
        (mods.find((m) => m.sf === sf) ?? { file: path.relative(REPO_ROOT, sf.fileName).split(path.sep).join('/') }).file;

    // The declaration of `name` in a walked module. Phase 27 plan 27-07 (27-CONTEXT.md D-37): a split
    // file's surface re-exports its fragments' names (`export { name } from './fragment.ts'`), so a
    // name the module does not declare is followed through its named re-exports to the declaring module.
    const declIn = (rel: string | null, name: string, hops: number): ts.Declaration | undefined => {
        const mod = rel === null ? undefined : byRel.get(rel);
        if (!mod || hops > MAX_DEPTH) return undefined;
        for (const s of mod.sf.statements) {
            if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s;
            if (ts.isVariableStatement(s)) for (const v of s.declarationList.declarations) if (ts.isIdentifier(v.name) && v.name.text === name) return v;
        }
        for (const s of mod.sf.statements) {
            if (!ts.isExportDeclaration(s) || s.isTypeOnly || !s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) continue;
            if (!s.exportClause || !ts.isNamedExports(s.exportClause)) continue;
            for (const e of s.exportClause.elements) {
                if (e.name.text === name) return declIn(resolveSpecifier(mod.file, s.moduleSpecifier.text), (e.propertyName ?? e.name).text, hops + 1);
            }
        }
        return undefined;
    };

    // The declaration an identifier names; an import is followed into the walked module that exports it.
    const declOf = (id: ts.Identifier): ts.Declaration | undefined => {
        const sym = checker.getSymbolAtLocation(id);
        const d = sym?.valueDeclaration ?? sym?.declarations?.[0];
        if (d && ts.isImportSpecifier(d)) {
            const decl = d.parent.parent.parent;
            if (!ts.isStringLiteral(decl.moduleSpecifier)) return undefined;
            return declIn(resolveSpecifier(relOf(d.getSourceFile()), decl.moduleSpecifier.text), (d.propertyName ?? d.name).text, 0);
        }
        return d;
    };

    // Every call expression, indexed by the name it calls.
    const calls = new Map<string, ts.CallExpression[]>();
    for (const m of mods) {
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n)) {
                const c = unwrap(n.expression);
                const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : null;
                if (name) calls.set(name, [...(calls.get(name) ?? []), n]);
            }
            ts.forEachChild(n, visit);
        };
        visit(m.sf);
    }
    const callsTo = (fn: ts.SignatureDeclaration, name: string): ts.CallExpression[] =>
        (calls.get(name) ?? []).filter((c) => {
            const callee = unwrap(c.expression);
            if (ts.isIdentifier(callee)) {
                const d = declOf(callee);
                return d === fn || (d !== undefined && ts.isVariableDeclaration(d) && d.initializer !== undefined && unwrap(d.initializer) === fn);
            }
            if (!ts.isPropertyAccessExpression(callee)) return false;
            // 25-REVIEW IN-55: a call through an object counts only when the object is the helper's
            // owner. An exported function: the receiver is a namespace import of its declaring module.
            if (ts.isFunctionDeclaration(fn)) {
                const recv = unwrap(callee.expression);
                if (!ts.isIdentifier(recv)) return false;
                const rd = checker.getSymbolAtLocation(recv)?.declarations?.[0];
                if (!rd || !ts.isNamespaceImport(rd)) return false;
                const spec = rd.parent.parent.moduleSpecifier;
                if (!ts.isStringLiteral(spec)) return false;
                const fromRel = relOf(rd.getSourceFile());
                const targetRel = relOf(fn.getSourceFile());
                if (resolveSpecifier(fromRel, spec.text) === targetRel) return true;
                // A walked module that is not on disk (a fixture): the relative specifier, lexically.
                if (!spec.text.startsWith('.')) return false;
                const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec.text));
                return [base, `${base}.ts`, `${base}/index.ts`].includes(targetRel);
            }
            // A method or a property function: the checker resolves the accessed property to this very
            // declaration (the object literal that owns it), not to a same-named member elsewhere.
            if (!ts.isMethodDeclaration(fn) && !ts.isPropertyAssignment(fn.parent)) return false;
            const pd = checker.getSymbolAtLocation(callee.name)?.valueDeclaration;
            return pd !== undefined && (pd === fn || pd === fn.parent);
        });

    const stack = new Set<ts.Node>();
    const STR = (s: string): ts.StringLiteral => ts.factory.createStringLiteral(s);

    // Every value a binding can hold, as expressions (null when the AST cannot tell).
    const values = (id: ts.Identifier, depth: number): ts.Expression[] | null => {
        if (depth > MAX_DEPTH) return null;
        const d = declOf(id);
        if (!d) return null;
        if (stack.has(d)) return [];
        stack.add(d);
        try {
            if (ts.isVariableDeclaration(d)) {
                const stmt = d.parent.parent;
                if (ts.isForOfStatement(stmt)) return elements(stmt.expression, depth + 1);
                return ts.isIdentifier(d.name) && d.initializer ? [d.initializer] : null;
            }
            if (ts.isBindingElement(d) && ts.isArrayBindingPattern(d.parent)) {
                const idx = d.parent.elements.indexOf(d);
                const owner = d.parent.parent;
                let source: ts.Expression | undefined;
                if (ts.isVariableDeclaration(owner) && ts.isForOfStatement(owner.parent.parent)) source = owner.parent.parent.expression;
                if (
                    ts.isParameter(owner) &&
                    (ts.isArrowFunction(owner.parent) || ts.isFunctionExpression(owner.parent)) &&
                    ts.isCallExpression(owner.parent.parent)
                ) {
                    const callee = unwrap(owner.parent.parent.expression);
                    if (ts.isPropertyAccessExpression(callee) && ARRAY_CALLBACKS.has(callee.name.text)) source = callee.expression;
                }
                if (source !== undefined && isObjectCall(unwrap(source), 'entries')) {
                    const objs = objects((unwrap(source) as ts.CallExpression).arguments[0], depth + 1);
                    if (objs === null) return null;
                    if (idx === 0) {
                        const n = names(objs, depth + 1);
                        return n === null ? null : n.map(STR);
                    }
                    return null;
                }
                return null;
            }
            if (ts.isParameter(d)) return paramValues(d, depth + 1);
            return null;
        } finally {
            stack.delete(d);
        }
    };

    const paramValues = (p: ts.ParameterDeclaration, depth: number): ts.Expression[] | null => {
        const fn = p.parent;
        const idx = fn.parameters.indexOf(p);
        if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isCallExpression(fn.parent) && fn.parent.arguments.includes(fn)) {
            const callee = unwrap(fn.parent.expression);
            if (ts.isPropertyAccessExpression(callee) && ARRAY_CALLBACKS.has(callee.name.text))
                return idx === 0 ? elements(callee.expression, depth + 1) : null;
        }
        const name = fnName(fn);
        if (name === null) return null;
        const out: ts.Expression[] = p.initializer ? [p.initializer] : [];
        for (const c of callsTo(fn, name)) {
            const a = c.arguments[idx];
            if (a === undefined) continue;
            if (ts.isSpreadElement(a)) return null;
            out.push(a);
        }
        return out.length > 0 ? out : null;
    };

    const concatAll = <T>(parts: Array<T[] | null>): T[] | null => {
        const out: T[] = [];
        for (const p of parts) {
            if (p === null) return null;
            out.push(...p);
        }
        return out;
    };

    // The element expressions of an array-valued expression.
    const elements = (e0: ts.Expression, depth: number): ts.Expression[] | null => {
        if (depth > MAX_DEPTH) return null;
        const e = unwrap(e0);
        if (ts.isArrayLiteralExpression(e)) return concatAll(e.elements.map((el) => (ts.isSpreadElement(el) ? elements(el.expression, depth + 1) : [el])));
        if (ts.isIdentifier(e)) {
            const vs = values(e, depth + 1);
            return vs === null ? null : concatAll(vs.map((v) => elements(v, depth + 1)));
        }
        if (ts.isConditionalExpression(e)) return concatAll([elements(e.whenTrue, depth + 1), elements(e.whenFalse, depth + 1)]);
        if (ts.isCallExpression(e)) {
            if (isObjectCall(e, 'freeze')) return elements(must(e.arguments[0], 'the Object.freeze argument'), depth + 1);
            if (isObjectCall(e, 'keys')) {
                const objs = objects(e.arguments[0], depth + 1);
                const n = objs === null ? null : names(objs, depth + 1);
                return n === null ? null : n.map(STR);
            }
            if (isObjectCall(e, 'values')) {
                const objs = objects(e.arguments[0], depth + 1);
                return objs === null ? null : concatAll(objs.map((o) => allProps(o, depth + 1)));
            }
            const callee = unwrap(e.expression);
            if (ts.isPropertyAccessExpression(callee)) {
                if (callee.name.text === 'filter' || callee.name.text === 'slice') return elements(callee.expression, depth + 1);
                if (callee.name.text === 'map') {
                    const cb = e.arguments[0];
                    if (cb && ts.isArrowFunction(cb) && !ts.isBlock(cb.body)) return [cb.body];
                }
            }
        }
        return null;
    };

    // The object literals an expression can be.
    const objects = (e0: ts.Expression | undefined, depth: number): ts.ObjectLiteralExpression[] | null => {
        if (e0 === undefined || depth > MAX_DEPTH) return null;
        const e = unwrap(e0);
        if (ts.isObjectLiteralExpression(e)) return [e];
        if (ts.isIdentifier(e)) {
            const vs = values(e, depth + 1);
            return vs === null ? null : concatAll(vs.map((v) => objects(v, depth + 1)));
        }
        if (ts.isConditionalExpression(e)) return concatAll([objects(e.whenTrue, depth + 1), objects(e.whenFalse, depth + 1)]);
        if (isObjectCall(e, 'freeze')) return objects((e as ts.CallExpression).arguments[0], depth + 1);
        if (ts.isElementAccessExpression(e)) {
            // A member of a record: every value of the record's object literals.
            const outer = objects(e.expression, depth + 1);
            return outer === null ? null : concatAll(outer.map((o) => concatAll((allProps(o, depth + 1) ?? []).map((v) => objects(v, depth + 1)))));
        }
        if (ts.isPropertyAccessExpression(e)) {
            const outer = objects(e.expression, depth + 1);
            return outer === null ? null : concatAll(outer.map((o) => concatAll((prop(o, e.name.text, depth + 1) ?? []).map((v) => objects(v, depth + 1)))));
        }
        if (ts.isCallExpression(e)) {
            const callee = unwrap(e.expression);
            if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'find') {
                const els = elements(callee.expression, depth + 1);
                return els === null ? null : concatAll(els.map((v) => objects(v, depth + 1)));
            }
        }
        return null;
    };

    const prop = (o: ts.ObjectLiteralExpression, name: string, depth: number): ts.Expression[] | null => {
        const out: ts.Expression[] = [];
        for (const p of o.properties) {
            if (ts.isSpreadAssignment(p)) {
                const inner = objects(p.expression, depth + 1);
                if (inner === null) return null;
                for (const io of inner) out.push(...(prop(io, name, depth + 1) ?? []));
            } else if (ts.isPropertyAssignment(p) && propName(p.name) === name) out.push(p.initializer);
            else if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) out.push(p.name);
        }
        return out;
    };

    const allProps = (o: ts.ObjectLiteralExpression, depth: number): ts.Expression[] | null => {
        const out: ts.Expression[] = [];
        for (const p of o.properties) {
            if (ts.isSpreadAssignment(p)) {
                const inner = objects(p.expression, depth + 1);
                if (inner === null) return null;
                for (const io of inner) out.push(...(allProps(io, depth + 1) ?? []));
            } else if (ts.isPropertyAssignment(p)) out.push(p.initializer);
            else if (ts.isShorthandPropertyAssignment(p)) out.push(p.name);
        }
        return out;
    };

    const names = (objs: ts.ObjectLiteralExpression[], depth: number): string[] | null => {
        const out: string[] = [];
        for (const o of objs) {
            for (const p of o.properties) {
                if (ts.isSpreadAssignment(p)) {
                    const inner = objects(p.expression, depth + 1);
                    const n = inner === null ? null : names(inner, depth + 1);
                    if (n === null) return null;
                    out.push(...n);
                    continue;
                }
                if (!mayBeMissing(p.name)) return null;
                if (ts.isComputedPropertyName(p.name)) {
                    const s = strings(p.name.expression, depth + 1);
                    if (s === null) return null;
                    out.push(...s);
                    continue;
                }
                const n = propName(p.name);
                if (n === null) return null;
                out.push(n);
            }
        }
        return out;
    };

    const product = (a: Set<string>, b: Set<string>): Set<string> => {
        const out = new Set<string>();
        for (const x of a) for (const y of b) out.add(x + y);
        return out;
    };
    const unionAll = (parts: Array<Set<string> | null>): Set<string> | null => {
        const out = new Set<string>();
        for (const p of parts) {
            if (p === null) return null;
            for (const x of p) out.add(x);
        }
        return out;
    };

    // Every string an expression can be (null when the AST cannot tell).
    const strings = (e0: ts.Expression, depth: number): Set<string> | null => {
        if (depth > MAX_DEPTH) return null;
        const e = unwrap(e0);
        if (ts.isStringLiteralLike(e)) return new Set([e.text]);
        if (ts.isTemplateExpression(e)) {
            const spans = e.templateSpans;
            let acc: Set<string>;
            let from = 0;
            const span0 = must(spans[0], 'the first template span');
            if (e.head.text === '' && span0.literal.text.startsWith('_')) {
                // `${<chain prefix>}_...`: the leading part is a chain prefix (R8 adjacency).
                acc = new Set(CHAIN_PREFIXES.map((p) => p + span0.literal.text));
                from = 1;
            } else acc = new Set([e.head.text]);
            for (let i = from; i < spans.length; i++) {
                const span = must(spans[i], 'template span i');
                const s = strings(span.expression, depth + 1);
                if (s === null) return null;
                acc = product(product(acc, s), new Set([span.literal.text]));
            }
            return acc;
        }
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
            const l = strings(e.left, depth + 1);
            const r = strings(e.right, depth + 1);
            return l === null || r === null ? null : product(l, r);
        }
        if (ts.isConditionalExpression(e)) return unionAll([strings(e.whenTrue, depth + 1), strings(e.whenFalse, depth + 1)]);
        if (ts.isIdentifier(e)) {
            const vs = values(e, depth + 1);
            return vs === null ? null : unionAll(vs.map((v) => strings(v, depth + 1)));
        }
        if (ts.isElementAccessExpression(e)) {
            const objs = objects(e.expression, depth + 1);
            if (objs !== null)
                return unionAll(
                    objs.map((o) => {
                        const vs = allProps(o, depth + 1);
                        return vs === null ? null : unionAll(vs.map((v) => strings(v, depth + 1)));
                    }),
                );
            const els = elements(e.expression, depth + 1);
            return els === null ? null : unionAll(els.map((v) => strings(v, depth + 1)));
        }
        if (ts.isPropertyAccessExpression(e)) return propertyStrings(e, [], depth);
        return null;
    };

    // `o.p` over the objects o can be, keeping only objects whose guard flags are literally true.
    const propertyStrings = (e: ts.PropertyAccessExpression, flags: string[], depth: number): Set<string> | null => {
        const objs = objects(e.expression, depth + 1);
        if (objs === null) return null;
        const kept = objs.filter((o) =>
            flags.every((f) => {
                const v = prop(o, f, depth + 1);
                return v !== null && v.length === 1 && must(v[0], 'the flag value').kind === ts.SyntaxKind.TrueKeyword;
            }),
        );
        return unionAll(
            kept.map((o) => {
                const vs = prop(o, e.name.text, depth + 1);
                return vs === null ? null : unionAll(vs.map((v) => strings(v, depth + 1)));
            }),
        );
    };

    // The `<name>.<flag> &&` guards a read sits behind (`spec.required && !process.env[spec.name]`).
    const guardFlags = (access: ts.Node, name: string): string[] => {
        const flags: string[] = [];
        const collect = (x0: ts.Expression): void => {
            const x = unwrap(x0);
            if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
                collect(x.left);
                collect(x.right);
            } else if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === name) flags.push(x.name.text);
        };
        let child: ts.Node = access;
        for (let p = mayBeMissing(access.parent); p; child = p, p = mayBeMissing(p.parent)) {
            if (ts.isParenthesizedExpression(p) || (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken)) continue;
            if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right === child) {
                collect(p.left);
                continue;
            }
            break;
        }
        return flags;
    };

    // Identifiers that may alias process.env, found cheaply first, then confirmed through the checker.
    const isEnvObject = (e0: ts.Expression, candidates: ReadonlySet<string>): boolean => {
        const e = unwrap(e0);
        if (isProcessEnv(e)) return true;
        if (!ts.isIdentifier(e) || !candidates.has(e.text)) return false;
        const d = declOf(e);
        if (!d || !(ts.isParameter(d) || ts.isVariableDeclaration(d))) return false;
        if (d.initializer && isProcessEnv(unwrap(d.initializer))) return true;
        return ts.isParameter(d) && d.type !== undefined && ts.isTypeReferenceNode(d.type) && d.type.typeName.getText() === 'NodeJS.ProcessEnv';
    };

    const isWrite = (n: ts.Node): boolean => {
        const p = mayBeMissing(n.parent);
        if (!p) return false;
        if (
            ts.isBinaryExpression(p) &&
            p.left === n &&
            p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
            p.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        )
            return true;
        if (ts.isDeleteExpression(p)) return true;
        return (
            (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
            (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)
        );
    };

    const keys = new Map<string, string[]>();
    const unresolved: UnresolvedRead[] = [];
    for (const m of mods) {
        const candidates = new Set<string>();
        const findCandidates = (n: ts.Node): void => {
            if ((ts.isParameter(n) || ts.isVariableDeclaration(n)) && ts.isIdentifier(n.name)) {
                if (n.initializer && isProcessEnv(unwrap(n.initializer))) candidates.add(n.name.text);
                if (ts.isParameter(n) && n.type && ts.isTypeReferenceNode(n.type) && n.type.typeName.getText() === 'NodeJS.ProcessEnv')
                    candidates.add(n.name.text);
            }
            ts.forEachChild(n, findCandidates);
        };
        findCandidates(m.sf);
        const add = (key: string, where: string): void => {
            keys.set(key, [...(keys.get(key) ?? []), where]);
        };
        const visit = (n: ts.Node): void => {
            if (
                (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) &&
                !isProcessEnv(n) &&
                isEnvObject(n.expression, candidates) &&
                !isWrite(n)
            ) {
                const line = m.sf.getLineAndCharacterOfPosition(n.getStart(m.sf)).line + 1;
                const where = `${m.file}:${line}`;
                if (ts.isPropertyAccessExpression(n)) add(n.name.text, where);
                else {
                    const arg = unwrap(n.argumentExpression);
                    let found: Set<string> | null;
                    if (ts.isPropertyAccessExpression(arg) && ts.isIdentifier(arg.expression))
                        found = propertyStrings(arg, guardFlags(n, arg.expression.text), 0);
                    else found = strings(arg, 0);
                    if (found === null) unresolved.push({ file: m.file, line, fn: enclosingFn(n), expr: n.argumentExpression.getText(m.sf) });
                    else for (const k of found) add(k, where);
                }
            }
            ts.forEachChild(n, visit);
        };
        visit(m.sf);
    }
    return { keys, unresolved };
}

/** The keys of the object literals in a top-level `const <name> = ...` array (the `key` of each entry). */
function registryKeys(mods: ScanModule[], name: string, field: string): string[] {
    const found: string[][] = [];
    for (const m of mods) {
        for (const s of m.sf.statements) {
            if (!ts.isVariableStatement(s)) continue;
            for (const d of s.declarationList.declarations) {
                if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
                const out: string[] = [];
                const visit = (n: ts.Node): void => {
                    if (ts.isPropertyAssignment(n) && propName(n.name) === field && ts.isStringLiteralLike(n.initializer)) out.push(n.initializer.text);
                    ts.forEachChild(n, visit);
                };
                visit(d.initializer);
                found.push(out);
            }
        }
    }
    if (found.length !== 1) throw new Error(`envExampleReadSync: ${found.length} modules declare ${name}`);
    return must(found[0], `the module declaring ${name}`);
}

// ---------------------------------------------------------------------------
// The env-file checks
// ---------------------------------------------------------------------------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** envExampleSpecs' word count: tags and the default clause removed, then whitespace-separated pieces. */
function descriptionWords(comment: string): number {
    const text = comment
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\(default:[^)]*\)/g, ' ')
        .trim();
    return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

const isPlaceholder = (v: string): boolean => /^your[-_]/i.test(v) || /YOUR_KEY/.test(v);

/** Every description or default problem of an .env.example text (empty = every key documented). */
export function exampleLineProblems(text: string): string[] {
    const parsed = dotenv.parse(text);
    const lines = text.split(/\r?\n/);
    const problems: string[] = [];
    for (const [key, value] of Object.entries(parsed)) {
        const idx = lines.findIndex((l) => new RegExp(`^\\s*${escapeRe(key)}\\s*=`).test(l));
        if (idx < 0) {
            problems.push(`${key}: no active ${key}= line`);
            continue;
        }
        const line = must(lines[idx], `the ${key}= line`);
        const inline = /(?:^|\s)#(.*)$/.exec(line.slice(line.indexOf('=') + 1));
        const prev = idx > 0 ? must(lines[idx - 1], `the line above ${key}=`) : '';
        const above = /^\s*#/.test(prev) && !/^\s*#\s*[A-Z][A-Z0-9_]*\s*=/.test(prev) && !/^\s*#\s*(===|---)/.test(prev) ? prev.replace(/^\s*#/, '') : null;
        const inlineText = inline ? must(inline[1], 'the inline comment') : undefined;
        const comment = inlineText !== undefined && inlineText.trim() !== '' ? inlineText : above;
        if (comment === null || comment.trim() === '') {
            problems.push(`${key}: no description on its line or on the # line directly above it`);
            continue;
        }
        const words = descriptionWords(comment);
        if (words < 5) problems.push(`${key}: its description has ${words} word(s); at least 5 are needed`);
        const hasValue = value.trim() !== '' && !isPlaceholder(value.trim());
        if (!hasValue && !/\(default:[^)]*\)/.test(comment) && !/\bno default\b/i.test(comment)) {
            problems.push(
                `${key}: ${value.trim() === '' ? 'no value' : 'only a placeholder value'} and no "(default: ...)" clause or "no default" reason (a secret or a required URL)`,
            );
        }
    }
    return problems;
}

/** The sync problems between the code's read keys and an .env.example text. */
export function syncProblems(readKeys: ReadonlySet<string>, exampleText: string): { missing: string[]; unread: string[] } {
    const listed = Object.keys(dotenv.parse(exampleText));
    return {
        missing: [...readKeys].filter((k) => !listed.includes(k)).sort(),
        unread: listed.filter((k) => !readKeys.has(k)).sort(),
    };
}

// ---------------------------------------------------------------------------
// The repo inventory
// ---------------------------------------------------------------------------

interface Inventory {
    files: string[];
    scan: ReadScan;
    deleted: string[];
    readKeys: Set<string>;
}

function repoModules(): ScanModule[] {
    const out: ScanModule[] = [...loadRepoModules(['src', 'scripts']).values()].map((m) => ({ file: m.file, sf: m.sf }));
    // The contracts package: its config at the package root and its scripts, never contracts/node_modules.
    const contractsDir = path.join(REPO_ROOT, 'contracts');
    const isTs = (n: string) => n.endsWith('.ts') && !n.endsWith('.d.ts');
    const contractFiles = [
        ...fs
            .readdirSync(contractsDir, { withFileTypes: true })
            .filter((e) => e.isFile() && isTs(e.name))
            .map((e) => `contracts/${e.name}`),
        ...fs
            .readdirSync(path.join(contractsDir, 'scripts'), { withFileTypes: true })
            .filter((e) => e.isFile() && isTs(e.name))
            .map((e) => `contracts/scripts/${e.name}`),
    ];
    for (const rel of contractFiles) {
        const abs = path.join(REPO_ROOT, rel);
        out.push({ file: rel, sf: ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS) });
    }
    return out;
}

/**
 * The keys of the spec literals passed to `builder` (a schema part's field builder) in the modules,
 * per-chain builders expanded over the prefixes; with `requiredOnly`, only the entries whose own
 * object literal says `required: true` or carries a `requiredWhen` rule (plan 27-17).
 */
function schemaBuilderKeys(mods: ScanModule[], builder: string, requiredOnly = false): string[] {
    const out: string[] = [];
    for (const m of mods) {
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === builder && n.arguments.length === 1) {
                const arg = must(n.arguments[0], 'the builder argument');
                if (ts.isObjectLiteralExpression(arg))
                    for (const p of arg.properties) {
                        const name = ts.isPropertyAssignment(p) ? propName(p.name) : null;
                        const required =
                            ts.isPropertyAssignment(p) &&
                            ts.isObjectLiteralExpression(p.initializer) &&
                            p.initializer.properties.some(
                                (q) =>
                                    ts.isPropertyAssignment(q) &&
                                    ((propName(q.name) === 'required' && q.initializer.kind === ts.SyntaxKind.TrueKeyword) ||
                                        propName(q.name) === 'requiredWhen'),
                            );
                        if (name !== null && (!requiredOnly || required))
                            out.push(...(builder === 'chainNumberFields' ? CHAIN_PREFIXES.map((prefix) => `${prefix}_${name}`) : [name]));
                    }
            }
            ts.forEachChild(n, visit);
        };
        visit(m.sf);
    }
    return out;
}

/** The scan with every SCHEMA_READS read resolved to the schema's keys (a SCHEMA_READS entry that resolves no key stays unresolved). */
function resolveSchemaReads(mods: ScanModule[], scan: ReadScan): ReadScan {
    const keys = new Map(scan.keys);
    const unresolved: UnresolvedRead[] = [];
    for (const u of scan.unresolved) {
        const entry = SCHEMA_READS.find((s) => s.fn === u.fn && s.expr === u.expr);
        const found = entry ? entry.builders.flatMap((b) => schemaBuilderKeys(mods, b, entry.requiredOnly === true)) : [];
        if (found.length === 0) unresolved.push(u);
        else for (const k of found) keys.set(k, [...(keys.get(k) ?? []), `${u.file}:${u.line}`]);
    }
    return { keys, unresolved };
}

let cached: Inventory | null = null;
function inventory(): Inventory {
    if (cached) return cached;
    const mods = repoModules();
    const scan = resolveSchemaReads(mods, scanEnvReads(mods));
    const deleted = registryKeys(mods, 'DELETED_ENV_KEYS', 'key');
    const readKeys = new Set([...scan.keys.keys()].filter((k) => !(k in NOT_SETTINGS) && !deleted.includes(k)));
    cached = { files: mods.map((m) => m.file), scan, deleted, readKeys };
    return cached;
}

const exampleText = (): string => fs.readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8');
const sentinelText = (): string => fs.readFileSync(path.join(REPO_ROOT, 'test', '.env.test'), 'utf8');

/** In-memory fixture modules for the scan. */
function fixtureModules(sources: Record<string, string>): ScanModule[] {
    return Object.entries(sources).map(([name, text]) => {
        const abs = path.join(REPO_ROOT, '__fixture__', name);
        return { file: `__fixture__/${name}`, sf: ts.createSourceFile(abs, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS) };
    });
}

// Measured 2026-12-09 (Node 22.16.0): the walk, the program and the scan take a few seconds once; 60 s
// covers a slow full run.
const SLOW = { timeout: 60_000 };

describe('AC-24/AC-25: .env.example lists exactly the keys the code reads (R8, D-ENV-EXAMPLE)', () => {
    it('the scan covers src/, scripts/, the contracts config and the contracts scripts', SLOW, () => {
        const { files, readKeys } = inventory();
        expect(files.some((f) => f.startsWith('src/'))).toBe(true);
        expect(files.some((f) => f.startsWith('scripts/'))).toBe(true);
        expect(files.filter((f) => /^contracts\/[^/]+\.ts$/.test(f)).length).toBeGreaterThanOrEqual(1);
        expect(files.filter((f) => f.startsWith('contracts/scripts/')).length).toBeGreaterThanOrEqual(1);
        expect(files.some((f) => f.includes('node_modules'))).toBe(false);
        // A literal read, a contracts read, a templated per-chain read, a helper read and a registry read.
        for (const k of [
            'NODE_ENV',
            'ETH_FORK_RPC_URL',
            'DEPLOY_PRIVATE_KEY',
            'ARB_HONEYPOT_CHECKER_ADDRESS',
            'BASE_ANTIRUG_ALLOWLIST_EXTRA_V3',
            'SIGINT_GRACE_MS',
            'ARB_CONFIRM_DEPTH',
            'TELEGRAM_SESSION',
        ])
            expect(readKeys.has(k), k).toBe(true);
    });

    // Each check below runs on its inline fixture first (so it is shown able to fail), then on the real files.

    it('every key the code reads is listed in .env.example (fixture case first, then the real files)', SLOW, () => {
        const fixtureScan = scanEnvReads(fixtureModules({ 'b.ts': 'const a = process.env.FIXTURE_READ_KEY;\nconst b = process.env.FIXTURE_LISTED_KEY;\n' }));
        const fixtureExample = 'FIXTURE_LISTED_KEY=1   # the fixture key that the code reads and lists (default: 1)\n';
        expect(syncProblems(new Set(fixtureScan.keys.keys()), fixtureExample), 'fixture: a read key missing from the example file').toEqual({
            missing: ['FIXTURE_READ_KEY'],
            unread: [],
        });

        const { missing } = syncProblems(inventory().readKeys, exampleText());
        const where = missing.map((k) => `${k} (read at ${(inventory().scan.keys.get(k) ?? []).slice(0, 3).join(', ')})`);
        expect(where, 'a key the code reads is missing from .env.example: add it with a default and a one-line description').toEqual([]);
    });

    it('every key .env.example lists is read by the code (fixture case first, then the real files)', SLOW, () => {
        const fixtureScan = scanEnvReads(fixtureModules({ 'c.ts': 'const a = process.env.FIXTURE_LISTED_KEY;\n' }));
        const fixtureExample = [
            'FIXTURE_LISTED_KEY=1   # the fixture key that the code reads and lists (default: 1)',
            'FIXTURE_UNREAD_KEY=2   # a fixture key that no fixture code ever reads (default: 2)',
            '',
        ].join('\n');
        expect(syncProblems(new Set(fixtureScan.keys.keys()), fixtureExample), 'fixture: a listed key no code reads').toEqual({
            missing: [],
            unread: ['FIXTURE_UNREAD_KEY'],
        });

        const { unread } = syncProblems(inventory().readKeys, exampleText());
        expect(
            unread,
            'a key .env.example lists is read nowhere in src/, scripts/ or the contracts config and scripts: remove it (a test-only key belongs in test/.env.test and TEST_ONLY_KEYS)',
        ).toEqual([]);
    });

    it('every .env.example key has a one-line description and a default or a no-default reason (fixture case first, then the real file)', () => {
        const fixtureExample = [
            'A_KEY=1',
            'B_KEY=1   # too short',
            'C_KEY=   # [OPTIONAL] an empty fixture key that states nothing about its default',
            'D_KEY=your_secret   # [REQUIRED] a fixture secret shown only as a placeholder',
            'E_KEY=   # [REQUIRED] a fixture secret with its reason stated, no default: a secret',
            '# a fixture key described on the line above it (default: unset)',
            'F_KEY=',
            '',
        ].join('\n');
        expect(exampleLineProblems(fixtureExample), 'fixture: undocumented keys').toEqual([
            'A_KEY: no description on its line or on the # line directly above it',
            'B_KEY: its description has 2 word(s); at least 5 are needed',
            'C_KEY: no value and no "(default: ...)" clause or "no default" reason (a secret or a required URL)',
            'D_KEY: only a placeholder value and no "(default: ...)" clause or "no default" reason (a secret or a required URL)',
        ]);

        expect(exampleLineProblems(exampleText())).toEqual([]);
    });

    it('test/.env.test holds the .env.example keys (less the rails essential keys) plus exactly TEST_ONLY_KEYS (fixture case first, then the real files)', () => {
        const fixtureExample = 'A_KEY=1\nNODE_ENV=\nB_KEY=2\n';
        const fixtureSentinels = 'A_KEY=1\nNODE_ENV=test\nT_KEY=\nX_KEY=\n';
        expect(
            lockStepProblems(fixtureExample, fixtureSentinels, { T_KEY: 'a fixture test-only key', B_KEY: 'listed in both by mistake' }, ['NODE_ENV']),
            'fixture: key sets out of lock-step',
        ).toEqual([
            'B_KEY: in .env.example but not in test/.env.test',
            'NODE_ENV: a rails essential key; test/.env.test may not set it',
            'X_KEY: in test/.env.test but neither in .env.example nor a TEST_ONLY_KEYS key',
            'B_KEY: a TEST_ONLY_KEYS key is listed in .env.example',
            'B_KEY: a TEST_ONLY_KEYS key is missing from test/.env.test',
        ]);
        expect(lockStepProblems('A_KEY=1\nNODE_ENV=\n', 'A_KEY=1\nT_KEY=\n', { T_KEY: 'a fixture test-only key' }, ['NODE_ENV'])).toEqual([]);

        expect(Object.keys(TEST_ONLY_KEYS).length).toBeGreaterThan(0);
        for (const [k, reason] of Object.entries(TEST_ONLY_KEYS))
            expect(reason.trim().split(/\s+/).length, `${k}: a reason of at least 5 words`).toBeGreaterThanOrEqual(5);
        expect(lockStepProblems(exampleText(), sentinelText(), TEST_ONLY_KEYS, ESSENTIAL_ENV_KEYS)).toEqual([]);
    });

    it('no computed env read is left unresolved, and every UNRESOLVED_READS entry still matches one', SLOW, () => {
        const { unresolved } = inventory().scan;
        const allowed = (u: UnresolvedRead) => UNRESOLVED_READS.some((a) => a.fn === u.fn && a.expr === u.expr);
        expect(unresolved.filter((u) => !allowed(u)).map((u) => `${u.file}:${u.line} ${u.fn}: process.env[${u.expr}]`)).toEqual([]);
        expect(
            UNRESOLVED_READS.filter((a) => !unresolved.some((u) => u.fn === a.fn && u.expr === a.expr)).map((a) => `${a.fn} ${a.expr}`),
            'stale UNRESOLVED_READS entries',
        ).toEqual([]);
    });

    it('every NOT_SETTINGS key is read, is not listed in .env.example and carries a reason; DELETED_ENV_KEYS keys are not listed', SLOW, () => {
        const { scan, deleted } = inventory();
        const listed = Object.keys(dotenv.parse(exampleText()));
        expect(
            Object.keys(NOT_SETTINGS).filter((k) => !scan.keys.has(k)),
            'stale NOT_SETTINGS entries',
        ).toEqual([]);
        expect(Object.keys(NOT_SETTINGS).filter((k) => listed.includes(k) || k in TEST_ONLY_KEYS)).toEqual([]);
        for (const [k, reason] of Object.entries(NOT_SETTINGS))
            expect(reason.trim().split(/\s+/).length, `${k}: a reason of at least 5 words`).toBeGreaterThanOrEqual(5);
        expect(deleted.length).toBeGreaterThan(0);
        expect(deleted.filter((k) => listed.includes(k))).toEqual([]);
    });
});

describe('fixture: the read scan on inline source (it is able to fail)', () => {
    it('fixture: a literal, an alias, a templated per-chain, a helper and a guarded registry read are found; a write, a delete and an unguarded entry are not; a runtime key is unresolved', () => {
        const scan = scanEnvReads(
            fixtureModules({
                'a.ts': [
                    'const a = process.env.FIXTURE_LITERAL;',
                    "const b = process.env['FIXTURE_BRACKET'];",
                    'export function readFixture(key: string, env: NodeJS.ProcessEnv = process.env): string | undefined { return env[key]; }',
                    "const c = readFixture('FIXTURE_HELPER');",
                    'function chain(prefix: string) { return process.env[`${prefix}_FIXTURE_SUFFIX`]; }',
                    "const REG = [{ name: 'FIXTURE_REQUIRED', required: true }, { name: 'FIXTURE_OPTIONAL', required: false }];",
                    'for (const spec of REG) { if (spec.required && !process.env[spec.name]) throw new Error(spec.name); }',
                    "process.env.FIXTURE_WRITTEN = '1'; delete process.env.FIXTURE_DELETED;",
                    'const d = process.env[someRuntimeName()];',
                ].join('\n'),
            }),
        );
        const got = [...scan.keys.keys()].sort();
        expect(got).toEqual([
            'ARB_FIXTURE_SUFFIX',
            'BASE_FIXTURE_SUFFIX',
            'BSC_FIXTURE_SUFFIX',
            'ETH_FIXTURE_SUFFIX',
            'FIXTURE_BRACKET',
            'FIXTURE_HELPER',
            'FIXTURE_LITERAL',
            'FIXTURE_REQUIRED',
        ]);
        expect(scan.unresolved.map((u) => u.expr)).toEqual(['someRuntimeName()']);
    });

    // Plan 27-15 (AC-27): a reader whose key is any setting the schema defines reads the keys the schema
    // parts pass to the field builders (a per-chain suffix over every prefix); with no schema part the
    // read stays unresolved. Plan 27-17: the presence check is missingRequiredKeys, and a key with a
    // requiredWhen rule counts as required.
    it('fixture: a schema reader resolves to the keys of the schema parts (the presence check to the required ones only); without them it stays unresolved', () => {
        const reader = [
            'export function readEnvNumber(key: string, env: NodeJS.ProcessEnv = process.env): string | undefined { return env[key]; }',
            'export function readChainEnvSetting(key: string, env: NodeJS.ProcessEnv = process.env): string | undefined { return env[key]; }',
            'readEnvNumber(someRuntimeName());',
            'readChainEnvSetting(otherRuntimeName());',
            'export function missingRequiredKeys(env: NodeJS.ProcessEnv = process.env): string[] { const out: string[] = []; for (const { key } of requiredList()) if (!env[key]) out.push(key); return out; }',
        ].join('\n');
        const parts = [
            'const N = numberFields({ FIXTURE_NUM: { default: 1 } });',
            'const C = chainNumberFields({ FIXTURE_SUFFIX: { default: 1 } });',
            'const T = stringFields({ FIXTURE_REQUIRED_TEXT: { required: true }, FIXTURE_WHEN_TEXT: { required: false, requiredWhen: () => true }, FIXTURE_OPTIONAL_TEXT: { required: false } });',
        ].join('\n');
        const withSchema = fixtureModules({ 'r.ts': reader, 'p.ts': parts });
        const resolved = resolveSchemaReads(withSchema, scanEnvReads(withSchema));
        expect([...resolved.keys.keys()].sort()).toEqual([
            'ARB_FIXTURE_SUFFIX',
            'BASE_FIXTURE_SUFFIX',
            'BSC_FIXTURE_SUFFIX',
            'ETH_FIXTURE_SUFFIX',
            'FIXTURE_NUM',
            'FIXTURE_REQUIRED_TEXT',
            'FIXTURE_WHEN_TEXT',
        ]);
        expect(resolved.unresolved).toEqual([]);
        const withoutSchema = fixtureModules({ 'r.ts': reader });
        expect(resolveSchemaReads(withoutSchema, scanEnvReads(withoutSchema)).unresolved.map((u) => `${u.fn} ${u.expr}`)).toEqual([
            'readEnvNumber key',
            'readChainEnvSetting key',
            'missingRequiredKeys key',
        ]);
    });

    // 25-REVIEW IN-55: a call through an object counts only when that object really is the helper's
    // owner (a namespace import of the declaring module, or the object literal holding the property
    // function); a same-named method on another object is not an env read.
    it('fixture: a helper called through a namespace import or its own object is found; a same-named method elsewhere is not', () => {
        const scan = scanEnvReads(
            fixtureModules({
                'h.ts': [
                    'export function readFixtureNs(key: string): string | undefined { return process.env[key]; }',
                    'const helpers = { readProp: (key: string) => process.env[key] };',
                    "helpers.readProp('FIXTURE_PROP_OWNER');",
                    'const other = { readProp: (key: string) => key.length };',
                    "other.readProp('FIXTURE_PROP_OTHER');",
                ].join('\n'),
                'u.ts': [
                    "import * as H from './h';",
                    "H.readFixtureNs('FIXTURE_NS_IMPORT');",
                    'const unrelated = { readFixtureNs: (key: string) => key.length };',
                    "unrelated.readFixtureNs('FIXTURE_NS_OTHER');",
                ].join('\n'),
            }),
        );
        expect([...scan.keys.keys()].sort()).toEqual(['FIXTURE_NS_IMPORT', 'FIXTURE_PROP_OWNER']);
    });
});
