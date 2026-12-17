// test/unit/envBan.test.ts
// Phase 27 plan 27-16 (QUAL-04, AC-26; D-12; threat T-27-31): the config module is the only reader
// of process.env in src/. A unit test over the TypeScript AST (the TS 6 alias, as the signing census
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

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT } from '../helpers/sourceGraph.ts';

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
