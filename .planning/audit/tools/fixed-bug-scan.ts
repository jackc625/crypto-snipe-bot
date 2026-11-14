// .planning/audit/tools/fixed-bug-scan.ts
//
// Phase 24 / Plan 24-02 Task 3 (AC-05, AC-68; review L60@0b6e6a0): the one AST scan of fixedBug
// calls, shared by .planning/audit/tools/check.ts (the register rules) and scripts/revert-proof.ts
// (test selection and assertion hashes), so the two can never disagree about which test holds which
// claim. TypeScript compiler API, no type-checking, no I/O: callers pass the file text.
//
// What it reports for one source file:
//   - every direct call fixedBug(ctx, '<ID>', { claim, correct, actual }) with its literal ID and
//     claim (null when not a literal), its line, the it/test call that encloses it (title literal or
//     null, line), and the sha256 of the TypeScript printer's output for the `correct` and `actual`
//     property expressions (printer output, so formatting and comments never count as an edit);
//   - location-guard problems, the same discipline as the knownBug scan in check.ts: any use of the
//     name fixedBug other than a direct call, an unaliased named import, or its declaration in
//     test/realpath/harness/fixedBug.ts (an alias, namespace or default import, a re-export,
//     require() or a value use would hide calls from the scan); a non-literal ID; the reserved
//     HARNESS-SELFTEST literal inside test/realpath/triage/;
//   - the tests that enclose a fixedBug call, each with every call it holds, so the
//     one-claim-per-test rule ("CLAIMS SHARE A TEST") is judged the same way everywhere.

import * as crypto from 'crypto';
import * as ts from 'typescript';

export const FIXED_BUG_NAME = 'fixedBug';
/** The only file that may declare fixedBug. */
export const FIXED_BUG_DECL_PATH = 'test/realpath/harness/fixedBug.ts';
export const HARNESS_SELFTEST = 'HARNESS-SELFTEST';
export const TRIAGE_PREFIX = 'test/realpath/triage/';

export interface EnclosingTest {
    /** The literal title, or null when the title is computed (the whole file is then selected). */
    title: string | null;
    /** 1-based line of the it/test call. */
    line: number;
    /** Stable key within the file: "<line>:<title>". */
    key: string;
}

export interface FixedBugCall {
    file: string;
    line: number;
    id: string | null;
    claim: string | null;
    test: EnclosingTest | null;
    /** sha256 of the printer output of the `correct` / `actual` property values (null when absent or not a literal object). */
    correctSha256: string | null;
    actualSha256: string | null;
}

export interface FixedBugScan {
    calls: FixedBugCall[];
    problems: { line: number; msg: string }[];
    /** Tests that enclose at least one fixedBug call, keyed by EnclosingTest.key. */
    tests: Map<string, { test: EnclosingTest; calls: FixedBugCall[] }>;
}

function scriptKind(rel: string): ts.ScriptKind {
    if (/\.tsx$/.test(rel)) return ts.ScriptKind.TSX;
    if (/\.jsx$/.test(rel)) return ts.ScriptKind.JSX;
    if (/\.(?:js|mjs|cjs)$/.test(rel)) return ts.ScriptKind.JS;
    return ts.ScriptKind.TS;
}

/** True when a module specifier names the fixedBug module (last path segment fixedBug, any extension). */
export function isFixedBugModule(spec: string): boolean {
    const last = spec.split('/').pop() ?? '';
    return last.replace(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, '') === FIXED_BUG_NAME;
}

/** True when an expression is a Vitest test function: it / test, any chain of their modifiers, or it.each(table) / test.for(table). */
function isTestCallee(e: ts.Expression): boolean {
    if (ts.isIdentifier(e)) return e.text === 'it' || e.text === 'test';
    if (ts.isPropertyAccessExpression(e)) return isTestCallee(e.expression);
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && ['each', 'for'].includes(e.expression.name.text)) return isTestCallee(e.expression.expression);
    return false;
}

function titleOf(arg: ts.Expression | undefined): string | null {
    if (!arg) return null;
    if (ts.isStringLiteralLike(arg)) return arg.text;
    return null;
}

const sha = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** The literal claim and the printer hashes of `correct` and `actual` in a spec object literal. */
function specFacts(arg: ts.Expression | undefined, sf: ts.SourceFile, printer: ts.Printer): { claim: string | null; correct: string | null; actual: string | null } {
    const out = { claim: null as string | null, correct: null as string | null, actual: null as string | null };
    if (!arg || !ts.isObjectLiteralExpression(arg)) return out;
    for (const p of arg.properties) {
        if (ts.isSpreadAssignment(p)) {
            // A spread could replace any key at run time: nothing after it is trusted.
            out.claim = out.correct = out.actual = null;
            continue;
        }
        const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : undefined;
        if (name !== 'claim' && name !== 'correct' && name !== 'actual') continue;
        if (!ts.isPropertyAssignment(p)) {
            // A shorthand ({ actual }) has no expression of its own to hash beyond its name.
            if (ts.isShorthandPropertyAssignment(p) && name !== 'claim') out[name] = sha(p.name.text);
            else out[name] = null;
            continue;
        }
        if (name === 'claim') out.claim = ts.isStringLiteralLike(p.initializer) ? p.initializer.text : null;
        else out[name] = sha(printer.printNode(ts.EmitHint.Expression, p.initializer, sf));
    }
    return out;
}

/** Scans one source file's text. `rel` is repo-relative with forward slashes. */
export function scanFixedBugSource(rel: string, text: string): FixedBugScan {
    const calls: FixedBugCall[] = [];
    const problems: { line: number; msg: string }[] = [];
    const tests = new Map<string, { test: EnclosingTest; calls: FixedBugCall[] }>();
    if (!text.includes(FIXED_BUG_NAME)) return { calls, problems, tests };
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, scriptKind(rel));
    const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
    const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const refuse = (n: ts.Node, msg: string) => problems.push({ line: lineOf(n), msg });
    const inTriage = rel.startsWith(TRIAGE_PREFIX);
    const enclosingTest = (n: ts.Node): EnclosingTest | null => {
        for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
            if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && p.parent && ts.isCallExpression(p.parent) && p.parent.arguments.includes(p) && isTestCallee(p.parent.expression)) {
                const call = p.parent;
                const title = titleOf(call.arguments[0]);
                const line = lineOf(call);
                return { title, line, key: `${line}:${title ?? '<computed>'}` };
            }
        }
        return null;
    };
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && isFixedBugModule(node.moduleSpecifier.text)) {
            const c = node.importClause;
            if (c?.name) refuse(node, 'default import of the fixedBug module; import { fixedBug } by name with no alias');
            if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) refuse(node, 'namespace import of the fixedBug module; import { fixedBug } by name with no alias');
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) && isFixedBugModule(node.moduleSpecifier.text)) {
            refuse(node, 're-export of the fixedBug module');
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteralLike(node.moduleReference.expression) && isFixedBugModule(node.moduleReference.expression.text)) {
            refuse(node, 'import = require() of the fixedBug module');
        } else if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
            node.arguments[0] &&
            ts.isStringLiteralLike(node.arguments[0]) &&
            isFixedBugModule(node.arguments[0].text)
        ) {
            refuse(node, 'require() or import() of the fixedBug module');
        }
        if (ts.isIdentifier(node) && node.text === FIXED_BUG_NAME) {
            const p = node.parent;
            if (ts.isCallExpression(p) && p.expression === node) {
                const a1 = p.arguments[1];
                const id = a1 && ts.isStringLiteralLike(a1) ? a1.text : null;
                const f = specFacts(p.arguments[2], sf, printer);
                const call: FixedBugCall = { file: rel, line: lineOf(p), id, claim: f.claim, test: enclosingTest(p), correctSha256: f.correct, actualSha256: f.actual };
                if (id === null) refuse(p, `fixedBug's second argument must be a string literal (a finding ID, or ${HARNESS_SELFTEST} outside ${TRIAGE_PREFIX}); a computed ID cannot be located by finding ID`);
                else if (id === HARNESS_SELFTEST && inTriage) refuse(p, `fixedBug(${id}): the reserved self-test literal may not be used inside ${TRIAGE_PREFIX}`);
                // The proof selects a claim by the test that encloses it, so a call in a helper outside
                // any it/test callback could run in several tests, or several claims in one, unseen.
                if (!call.test) refuse(p, `fixedBug(${id ?? '?'}) must be called inside an it/test callback (shared setup goes in a helper or beforeEach; the assertion stays in the test)`);
                calls.push(call);
                if (call.test) {
                    const slot = tests.get(call.test.key) ?? tests.set(call.test.key, { test: call.test, calls: [] }).get(call.test.key)!;
                    slot.calls.push(call);
                }
            } else if (ts.isImportSpecifier(p) && p.name === node && !p.propertyName) {
                // import { fixedBug } from '.../fixedBug': allowed.
            } else if (ts.isFunctionDeclaration(p) && p.name === node && rel === FIXED_BUG_DECL_PATH) {
                // The helper's own declaration: allowed.
            } else
                refuse(node, `use of the name fixedBug other than a direct call, an unaliased named import or its declaration in ${FIXED_BUG_DECL_PATH} (an alias, re-export or value use hides calls from the scan)`);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return { calls, problems, tests };
}

/** The one-claim-per-test problems of a scan: every test that encloses more than one fixedBug call. */
export function sharedClaimTests(scan: FixedBugScan): { test: EnclosingTest; count: number }[] {
    return [...scan.tests.values()].filter((t) => t.calls.length > 1).map((t) => ({ test: t.test, count: t.calls.length }));
}
