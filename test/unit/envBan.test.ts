// test/unit/envBan.test.ts
// Phase 27 plan 27-16 (QUAL-04, AC-26, AC-31; D-12; threats T-27-31, T-27-32): the config module is
// the only reader of process.env in src/, and the only source of bot settings for scripts/. A unit test over the TypeScript AST (the TS 6 alias, as the signing census
// uses), never a regex, so comments and strings do not count and every syntactic form does.
//
// src/ rule: in a src/ file outside the src/config/ directory, it fails naming file:line for
//   - any process.env reference: a property read (process.env.X), an element read (process.env[k]),
//     the bare object (a default parameter `env = process.env`, an alias `const e = process.env`, a
//     spread, an argument, destructuring `const { X } = process.env`), and process['env'];
//   - the same through another path to the process object: globalThis.process, global.process,
//     globalThis['process'], a local alias of the process object (`const p = process`), or an import
//     of the process module (`import proc from 'node:process'`, `import * as proc from 'process'`);
//   - `env` taken out of the process object (`const { env } = process`) or imported from the process
//     module (`import { env } from 'node:process'`);
//   - a non-null assertion on a process.env read (process.env.X!), reported under its own rule.
// src/config/ is identified by its directory, never by a named file (the AC-37 gate).
//
// Non-empty guard (D-12): the walk scans at least 100 src/ files, and the same detector sees at least
// one process.env reference under src/config/, so a broken walk or a detector that finds nothing
// cannot pass.
//
// scripts/ rule (AC-31): a scripts/ file (every top-level scripts/*.ts and the folders below) may not
// read a setting the config schema defines (src/config/schema.ts SCHEMA_ENTRIES, the key list) from
// process.env; it reads it through the config readers. A read of a key the schema does not define (a
// tool variable: CI, VITEST, CSB_RAIL_RUN_ID, ETH_FORK_RPC_URL, CAPTURE_ARCHIVE_RPC_URL, PATH and the
// like) passes. A read is a key spelled in the code: process.env.KEY, process.env['KEY'], a key held in
// a const string or a for-of variable over an array of strings, destructuring const { KEY } =
// process.env, or KEY read from a local alias of process.env (a variable or parameter set to it, in its
// own scope). A write and a delete are not reads; handing the whole object on (a child's env, a spread,
// an argument) reads no key. A computed key the AST cannot resolve fails unless SCRIPT_UNRESOLVED names
// it, with its reason. The walk must scan every top-level scripts/*.ts file and see at least one read.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT } from '../helpers/sourceGraph.ts';
import { SCHEMA_ENTRIES } from '../../src/config/schema.ts';

/** The one directory of src/ that may read process.env (AC-26), as a repo-relative prefix. */
const CONFIG_DIR = 'src/config/';
const MIN_SRC_FILES = 100;
const PROCESS_MODULES: ReadonlySet<string> = new Set(['process', 'node:process']);
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'global']);

interface EnvUse {
    file: string;
    line: number;
    rule: 'process.env' | 'process.env.X!';
    text: string;
}

/** Every .ts file (no .d.ts) under the repo-relative directory, as repo-relative paths with forward slashes. */
function walk(relDir: string, recursive: boolean): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(path.join(REPO_ROOT, relDir), { withFileTypes: true })) {
        const rel = `${relDir}/${entry.name}`;
        if (entry.isDirectory()) {
            if (recursive && entry.name !== 'node_modules') out.push(...walk(rel, recursive));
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

/** The names in this file that stand for the process object: imports of the process module, and locals set to the process object. */
function processAliases(sf: ts.SourceFile): Set<string> {
    const names = new Set<string>(['process']);
    for (const s of sf.statements) {
        if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && PROCESS_MODULES.has(s.moduleSpecifier.text) && s.importClause) {
            if (s.importClause.name) names.add(s.importClause.name.text);
            const nb = s.importClause.namedBindings;
            if (nb && ts.isNamespaceImport(nb)) names.add(nb.name.text);
            if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if ((el.propertyName ?? el.name).text === 'default') names.add(el.name.text);
        }
        if (
            ts.isImportEqualsDeclaration(s) &&
            ts.isExternalModuleReference(s.moduleReference) &&
            ts.isStringLiteral(s.moduleReference.expression) &&
            PROCESS_MODULES.has(s.moduleReference.expression.text)
        )
            names.add(s.name.text);
    }
    // A local set to the process object (const p = process / globalThis.process), to a fixed point.
    for (let grew = true; grew;) {
        grew = false;
        const visit = (n: ts.Node): void => {
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isProcessRef(n.initializer, names) && !names.has(n.name.text)) {
                names.add(n.name.text);
                grew = true;
            }
            ts.forEachChild(n, visit);
        };
        visit(sf);
    }
    return names;
}

/** True when `e` is the process object: an alias name, or globalThis.process / global.process / globalThis['process']. */
function isProcessRef(e: ts.Expression, aliases: ReadonlySet<string>): boolean {
    const x = unwrap(e);
    if (ts.isIdentifier(x)) return aliases.has(x.text);
    if (ts.isPropertyAccessExpression(x)) return x.name.text === 'process' && ts.isIdentifier(x.expression) && GLOBAL_OBJECTS.has(x.expression.text);
    if (ts.isElementAccessExpression(x))
        return nameText(x.argumentExpression) === 'process' && ts.isIdentifier(x.expression) && GLOBAL_OBJECTS.has(x.expression.text);
    return false;
}

/** True when `n` is process.env (or process['env']) on any path to the process object. */
function isProcessEnv(n: ts.Node, aliases: ReadonlySet<string>): n is ts.PropertyAccessExpression | ts.ElementAccessExpression {
    if (ts.isPropertyAccessExpression(n)) return n.name.text === 'env' && isProcessRef(n.expression, aliases);
    if (ts.isElementAccessExpression(n)) return nameText(n.argumentExpression) === 'env' && isProcessRef(n.expression, aliases);
    return false;
}

/** Every process.env use in one parsed file (see the header for the forms). */
function envUses(file: string, sf: ts.SourceFile): EnvUse[] {
    const aliases = processAliases(sf);
    const out: EnvUse[] = [];
    const add = (n: ts.Node, rule: EnvUse['rule']): void => {
        out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, rule, text: n.getText(sf).slice(0, 80) });
    };
    const visit = (n: ts.Node): void => {
        if (isProcessEnv(n, aliases)) add(n, 'process.env');
        // process.env.X! / process.env[k]!
        if (ts.isNonNullExpression(n)) {
            const inner = unwrap(n.expression);
            if ((ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) && isProcessEnv(inner.expression, aliases))
                add(n, 'process.env.X!');
        }
        // const { env } = process
        if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer && isProcessRef(n.initializer, aliases)) {
            for (const el of n.name.elements) if (nameText(el.propertyName ?? el.name) === 'env') add(el, 'process.env');
        }
        // import { env } from 'node:process'
        if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && PROCESS_MODULES.has(n.moduleSpecifier.text)) {
            const nb = n.importClause?.namedBindings;
            if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if ((el.propertyName ?? el.name).text === 'env') add(el, 'process.env');
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
}

const SRC_FILES = walk('src', true);
const SRC_USES = SRC_FILES.flatMap((f) => envUses(f, parse(f)));
const show = (u: EnvUse): string => `${u.file}:${u.line} [${u.rule}] ${u.text}`;

describe('AC-26: src/config/ is the only reader of process.env in src/ (D-12, AST)', () => {
    it(`the walk scans at least ${String(MIN_SRC_FILES)} src/ files and sees process.env under src/config/ (non-empty guard)`, () => {
        expect(SRC_FILES.length).toBeGreaterThanOrEqual(MIN_SRC_FILES);
        expect(SRC_USES.filter((u) => u.file.startsWith(CONFIG_DIR)).length).toBeGreaterThan(0);
    });

    it('no process.env reference outside src/config/, through any path to the process object', () => {
        expect(SRC_USES.filter((u) => !u.file.startsWith(CONFIG_DIR) && u.rule === 'process.env').map(show)).toEqual([]);
    });

    it('no process.env.X! assertion outside src/config/', () => {
        expect(SRC_USES.filter((u) => !u.file.startsWith(CONFIG_DIR) && u.rule === 'process.env.X!').map(show)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// scripts/ rule (AC-31)
// ---------------------------------------------------------------------------------------------

/** Every setting the config schema defines: a script reads these only through the config readers. */
const SCHEMA_KEYS: ReadonlySet<string> = new Set(SCHEMA_ENTRIES.map((e) => e.key));

/** Computed process.env reads in scripts/ whose key the AST cannot resolve, by file and key expression, each with why it reads no setting. */
const SCRIPT_UNRESOLVED: ReadonlyArray<{ file: string; expr: string; reason: string }> = [
    {
        file: 'scripts/check-recordings-compared.ts',
        expr: 'process.env[k]',
        reason: 'saves the case patch to restore it afterwards: TEMP, TMP, TMPDIR, CSB_RAIL_RUN_ID, CI and the recordings update switch, tool variables only',
    },
];

interface ScriptRead {
    file: string;
    line: number;
    /** The keys the read can name; null when the AST cannot resolve them. */
    keys: string[] | null;
    expr: string;
}

/** True when `n` is written or deleted, not read: the target of an assignment or of delete. */
function isWriteOrDelete(n: ts.Node): boolean {
    const p = n.parent;
    if (ts.isDeleteExpression(p)) return true;
    return (
        ts.isBinaryExpression(p) &&
        p.left === n &&
        p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        p.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    );
}

/** The keys a key expression names: a string, a const string, or a for-of variable over an array of strings; null when unresolved. */
function resolveKeys(e: ts.Expression, sf: ts.SourceFile): string[] | null {
    const x = unwrap(e);
    if (ts.isStringLiteralLike(x)) return [x.text];
    if (!ts.isIdentifier(x)) return null;
    let found: string[] | null = null;
    const visit = (n: ts.Node): void => {
        if (found !== null) return;
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === x.text) {
            const list = n.parent;
            if (ts.isVariableDeclarationList(list) && list.flags & ts.NodeFlags.Const && n.initializer && ts.isStringLiteralLike(unwrap(n.initializer)))
                found = [(unwrap(n.initializer) as ts.StringLiteralLike).text];
            else if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent) && ts.isArrayLiteralExpression(unwrap(list.parent.expression))) {
                const els = (unwrap(list.parent.expression) as ts.ArrayLiteralExpression).elements;
                if (els.every((el) => ts.isStringLiteralLike(el))) found = els.map((el) => (el as ts.StringLiteralLike).text);
            }
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
}

/** The scope a local alias of process.env lives in: a parameter's function, a variable's block or file. */
function aliasScope(decl: ts.Node): ts.Node {
    let n: ts.Node = decl.parent;
    while (!ts.isSourceFile(n) && !ts.isBlock(n) && !ts.isFunctionLike(n)) n = n.parent;
    return n;
}

/** Every keyed process.env read in one scripts/ file (see the header for what counts). */
function scriptReads(file: string, sf: ts.SourceFile): ScriptRead[] {
    const aliases = processAliases(sf);
    const out: ScriptRead[] = [];
    const add = (n: ts.Node, keys: string[] | null): void => {
        out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, keys, expr: n.getText(sf).slice(0, 80) });
    };
    // A keyed read on `target` (process.env or an alias of it), when `access` reads a key from it.
    const keyedRead = (target: ts.Node, access: ts.Node): void => {
        if (ts.isPropertyAccessExpression(access) && access.expression === target && !isWriteOrDelete(access)) add(access, [access.name.text]);
        else if (ts.isElementAccessExpression(access) && access.expression === target && !isWriteOrDelete(access))
            add(access, resolveKeys(access.argumentExpression, sf));
    };
    const visit = (n: ts.Node): void => {
        if (isProcessEnv(n, aliases)) {
            const p = n.parent;
            keyedRead(n, p);
            // const { KEY } = process.env
            if (ts.isVariableDeclaration(p) && p.initializer === n && ts.isObjectBindingPattern(p.name))
                for (const el of p.name.elements) add(el, el.dotDotDotToken ? null : [nameText(el.propertyName ?? el.name) ?? '']);
            // const env = process.env / (env = process.env) => ...: KEY read from the alias in its scope
            if ((ts.isVariableDeclaration(p) || ts.isParameter(p)) && p.initializer === n && ts.isIdentifier(p.name)) {
                const alias = p.name.text;
                const inScope = (m: ts.Node): void => {
                    if (ts.isIdentifier(m) && m.text === alias && m !== p.name) keyedRead(m, m.parent);
                    ts.forEachChild(m, inScope);
                };
                inScope(aliasScope(p));
            }
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
}

const SCRIPT_FILES = walk('scripts', true);
const SCRIPT_READS = SCRIPT_FILES.flatMap((f) => scriptReads(f, parse(f)));

describe('AC-31: scripts read bot settings only through the config readers (D-12, AST)', () => {
    it('the walk scans every top-level scripts/*.ts file and sees keyed process.env reads (non-empty guard)', () => {
        const topLevel = fs
            .readdirSync(path.join(REPO_ROOT, 'scripts'), { withFileTypes: true })
            .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
            .map((e) => `scripts/${e.name}`);
        expect(topLevel.length).toBeGreaterThan(20);
        expect(topLevel.filter((f) => !SCRIPT_FILES.includes(f))).toEqual([]);
        expect(SCRIPT_READS.length).toBeGreaterThan(0);
        expect(SCHEMA_KEYS.size).toBeGreaterThan(100);
    });

    it('no scripts/ file reads a schema setting from process.env', () => {
        const bad = SCRIPT_READS.flatMap((r) => (r.keys ?? []).filter((k) => SCHEMA_KEYS.has(k)).map((k) => `${r.file}:${r.line} ${k} (${r.expr})`));
        expect(bad).toEqual([]);
    });

    it('every computed read whose key the AST cannot resolve is named in SCRIPT_UNRESOLVED with a reason, and no entry is stale', () => {
        const unresolved = SCRIPT_READS.filter((r) => r.keys === null);
        const named = (r: ScriptRead): boolean => SCRIPT_UNRESOLVED.some((u) => u.file === r.file && r.expr.startsWith(u.expr));
        expect(unresolved.filter((r) => !named(r)).map((r) => `${r.file}:${r.line} ${r.expr}`)).toEqual([]);
        for (const u of SCRIPT_UNRESOLVED) {
            expect(
                unresolved.some((r) => r.file === u.file && r.expr.startsWith(u.expr)),
                `${u.file} ${u.expr} still matches a read`,
            ).toBe(true);
            expect(u.reason.trim().split(/\s+/).length, `${u.file} ${u.expr}: a reason of at least 5 words`).toBeGreaterThanOrEqual(5);
        }
    });
});
