// test/realpath/triage/fixtures/AUD-DASH-012-dashboard-source.ts
// Phase 24 plan 24-28 Tasks 5-6 (AUD-DASH-012, -021, -014, -026, -019, -020, -013): reading the dashboard's own
// source, the one allowed source check (the dashboard has no renderer: no jsdom, no React Testing Library;
// test/unit/dashboard/pauseBanner.test.ts:5-13). A decision that lives in a pure module under dashboard/src/lib/ is
// driven through that module instead; this file reads only what a component or hook does with it.
//
// Everything is read with the TypeScript parser (never a text search over comments or strings), from the .ts/.tsx
// file (the stale .js copies beside them are not read). Lives beside its tests: the harness is read-only for triage
// plans.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { mayBeMissing } from '../../../../src/infra/guardReads.ts';

const DASHBOARD_SRC = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'dashboard', 'src');

/** One dashboard source file, parsed (path relative to dashboard/src, e.g. 'pages/ChainControls.tsx'). */
export interface DashboardSource {
    readonly rel: string;
    readonly text: string;
    readonly file: ts.SourceFile;
}

export function dashboardSource(rel: string): DashboardSource {
    const abs = path.join(DASHBOARD_SRC, rel);
    const text = fs.readFileSync(abs, 'utf8');
    return { rel, text, file: ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
}

/** Every node of the file under `root` (the root included), depth first. */
export function nodesUnder(root: ts.Node): ts.Node[] {
    const out: ts.Node[] = [];
    const visit = (n: ts.Node): void => {
        out.push(n);
        n.forEachChild(visit);
    };
    visit(root);
    return out;
}

/** The calls under `root` whose callee is the plain name or the property access ending in `name` (x.name(...)). */
export function callsOf(root: ts.Node, name: string): ts.CallExpression[] {
    return nodesUnder(root).filter((n): n is ts.CallExpression => {
        if (!ts.isCallExpression(n)) return false;
        const e = n.expression;
        return (ts.isIdentifier(e) && e.text === name) || (ts.isPropertyAccessExpression(e) && e.name.text === name);
    });
}

/** The ancestors of `node`, nearest first, up to (not including) `stop` when given. */
export function ancestorsOf(node: ts.Node, stop?: ts.Node): ts.Node[] {
    const out: ts.Node[] = [];
    for (let n = mayBeMissing(node.parent); n && n !== stop; n = mayBeMissing(n.parent)) out.push(n);
    return out;
}

/** The initializer of the variable `name` declared anywhere in the file (a function body, an arrow, a call). */
export function variableInit(src: DashboardSource, name: string): ts.Expression | null {
    for (const n of nodesUnder(src.file)) {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) return n.initializer;
    }
    return null;
}

/** The function declared as `function name(...)` anywhere in the file. */
export function functionNamed(src: DashboardSource, name: string): ts.FunctionDeclaration | null {
    for (const n of nodesUnder(src.file)) {
        if (ts.isFunctionDeclaration(n) && n.name?.text === name) return n;
    }
    return null;
}

/** The module specifiers the file imports `name` from (named imports only). */
export function importsOf(src: DashboardSource, name: string): string[] {
    const out: string[] = [];
    for (const st of src.file.statements) {
        if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
        const named = st.importClause?.namedBindings;
        if (named && ts.isNamedImports(named) && named.elements.some((el) => el.name.text === name)) out.push(st.moduleSpecifier.text);
    }
    return out;
}

/** The text of every string literal and template under `root` (template heads, spans and no-substitution templates). */
export function stringTextsUnder(root: ts.Node): string[] {
    const out: string[] = [];
    for (const n of nodesUnder(root)) {
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
        else if (ts.isTemplateExpression(n)) out.push(n.head.text, ...n.templateSpans.map((s) => s.literal.text));
        else if (ts.isJsxText(n)) out.push(n.text);
    }
    return out;
}
