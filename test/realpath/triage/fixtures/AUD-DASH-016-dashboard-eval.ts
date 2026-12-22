// test/realpath/triage/fixtures/AUD-DASH-016-dashboard-eval.ts
// Phase 24 plan 24-28 Tasks 7-8 (AUD-DASH-016, -017, -024, -022, -015, -025, -023, -027): running one expression of a
// dashboard component's own source on given inputs. The dashboard has no renderer (no jsdom, no React Testing
// Library; test/unit/dashboard/pauseBanner.test.ts:5-13), so a RED that measures what a component shows takes the
// expression the component renders (found with the TypeScript parser in fixtures/AUD-DASH-012-dashboard-source.ts),
// transpiles that expression alone, and runs it with the names it reads bound to the test's inputs. JSX becomes the
// text it would show: an element is the concatenation of its children's text (strings and numbers; null, undefined
// and booleans show nothing, as in React), and a component element (an upper-case tag) shows nothing.
//
// Lives beside its tests: the harness is read-only for triage plans.

import * as ts from 'typescript';

/** The text a JSX tree shows, as React would print it (see the header). */
function textOf(value: unknown): string {
    if (value === null || value === undefined || typeof value === 'boolean') return '';
    if (Array.isArray(value)) return value.map(textOf).join('');
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- React prints a primitive child as its text, as String() does
    return String(value);
}

/** A React stand-in whose createElement returns the element's text. */
const TEXT_REACT = {
    createElement(type: unknown, _props: unknown, ...children: unknown[]): string {
        if (typeof type !== 'string') return '';
        return textOf(children);
    },
    Fragment: 'fragment',
};

/**
 * Run `node` (an expression, or a function declaration read as a function expression) from a dashboard source file
 * with `scope`'s names bound. Throws whatever the expression throws.
 */
export function evalNode(node: ts.Node, scope: Record<string, unknown>): unknown {
    const text = ts.isFunctionDeclaration(node) ? `(function ${node.getText().replace(/^(export\s+)?function\s*/, '')})` : `(${node.getText()})`;
    const out = ts.transpileModule(`__result = ${text};`, {
        fileName: 'expression.tsx',
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- the expression is transpiled as a plain script for new Function, with no module system
            module: ts.ModuleKind.None,
            jsx: ts.JsxEmit.React,
            jsxFactory: 'React.createElement',
            jsxFragmentFactory: 'React.Fragment',
        },
    }).outputText;
    const names = Object.keys(scope);
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the transpiled dashboard expression is evaluated as the browser would run it (see the header)
    const run = new Function('React', ...names, `let __result; ${out}; return __result;`) as (...args: unknown[]) => unknown;
    return run(TEXT_REACT, ...names.map((n) => scope[n]));
}

/** The text a JSX expression of the source shows with `scope`'s names bound. */
export function jsxText(node: ts.Node, scope: Record<string, unknown>): string {
    return textOf(evalNode(node, scope));
}
