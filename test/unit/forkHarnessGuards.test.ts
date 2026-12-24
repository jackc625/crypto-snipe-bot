// test/unit/forkHarnessGuards.test.ts
// Phase 25 plan 25-06 — R10 part 2 (AC-28, AC-29; AUD-TESTI-021, AUD-TESTI-024): a fork pass means
// the fork tests ran.
//
// Three groups, each test title starting with its group tag:
//   (a) `AC-28 static:` / `AC-29 static:` — a TypeScript-AST scan of every test/fork/**/*.test.ts
//       (so a regex cannot be fooled by layout):
//       - no console.warn guard (the warn-and-return / warn-and-continue shape that let a test that
//         never ran report a pass) and no silent early return at the top of a test or hook body;
//       - every skip is a Vitest context skip carrying a non-empty reason string (a test-level skip
//         form has no reason slot, so it is refused);
//       - every file that builds a provider for the fork node calls the one shared
//         requireRealMainnetGate from test/fork/helpers/realMainnetGate (or reaches it through
//         phase24/forkKit's prepareFork), awaited and outside any try-catch, so a tripped gate
//         throws out of the hook; and no file holds its own chainId predicate;
//       - the files that talk to no node are the named NODE_FREE list below, each with its reason.
//   (b) `AC-28 zero-executed:` — scripts/run-fork-suite.ts judgeForkReport on synthetic Vitest JSON
//       reports. The module is loaded inside each test (never a top-level import), so a missing
//       module fails these tests rather than the file's collection.
//   (c) `AC-29 gate:` — requireRealMainnetGate against a loopback JSON-RPC stub: a node answering
//       chainId 1 makes it throw (ALLOW_REAL_MAINNET unset); a node answering 31337 passes.
//
// Unit project only: the one network use is a loopback server this file starts. No Hardhat, no
// fork node, no .env.

import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as path from 'path';
import * as ts from 'typescript';
import { ethers } from 'ethers';
import { requireRealMainnetGate } from '../fork/helpers/realMainnetGate.ts';
import { mayBeMissing, readNow } from '../../src/infra/guardReads.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
const FORK_DIR = path.join(REPO, 'test', 'fork');
const GATE_HELPER = 'test/fork/helpers/realMainnetGate.ts';
const FORK_KIT = 'test/fork/phase24/forkKit.ts';

/** Fork test files that talk to no fork node, each with the reason (repo-relative POSIX paths). */
const NODE_FREE = new Map<string, string>([
    ['test/fork/rails/forkRails.fork.test.ts', 'SAFE-02 rails checks: imports no Hardhat module and opens no connection to the fork node'],
    ['test/fork/realMainnetGate.fork.test.ts', 'the gate meta-test: drives requireRealMainnetGate through stub providers only'],
]);

const HOOKS_AND_TESTS = new Set(['it', 'test', 'beforeAll', 'beforeEach', 'afterAll', 'afterEach']);
const TEST_LEVEL_RECEIVERS = new Set(['it', 'test', 'describe', 'suite', 'bench']);
const TEST_LEVEL_SKIPS = new Set(['skip', 'skipIf', 'runIf', 'todo']);

function toPosix(p: string): string {
    return p.split(path.sep).join('/');
}

function rel(abs: string): string {
    return toPosix(path.relative(REPO, abs));
}

function listForkTests(dir = FORK_DIR): string[] {
    const out: string[] = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...listForkTests(p));
        else if (e.isFile() && e.name.endsWith('.test.ts')) out.push(p);
    }
    return out.sort();
}

function parse(abs: string): ts.SourceFile {
    return ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
    visit(node);
    node.forEachChild((c) => {
        walk(c, visit);
    });
}

/** The leftmost identifier of a callee chain: `it`, `it.each([..])`, `describe.each(..)` → `it` / `describe`. */
function baseName(expr: ts.Expression): string | null {
    let e: ts.Expression = expr;
    for (;;) {
        if (ts.isIdentifier(e)) return e.text;
        if (ts.isPropertyAccessExpression(e)) e = e.expression;
        else if (ts.isCallExpression(e)) e = e.expression;
        else if (ts.isParenthesizedExpression(e)) e = e.expression;
        else return null;
    }
}

/** Local import bindings of a file: local name → { from: repo-relative module path, name: imported name }. */
function importsOf(sf: ts.SourceFile): Map<string, { from: string; name: string }> {
    const out = new Map<string, { from: string; name: string }>();
    for (const st of sf.statements) {
        if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
        const spec = st.moduleSpecifier.text;
        if (!spec.startsWith('.')) continue;
        const from = rel(path.resolve(path.dirname(sf.fileName), spec)).replace(/\.ts$/, '') + '.ts';
        const named = st.importClause?.namedBindings;
        if (named && ts.isNamedImports(named)) {
            for (const el of named.elements) out.set(el.name.text, { from, name: (el.propertyName ?? el.name).text });
        }
    }
    return out;
}

/** True when the node sits in the try block of a try that has a catch (a try/finally lets the throw out). */
function isInsideTryBlock(node: ts.Node): boolean {
    for (let n: ts.Node = node; mayBeMissing(n.parent); n = n.parent) {
        if (ts.isTryStatement(n.parent) && n.parent.tryBlock === n && n.parent.catchClause) return true;
        if (ts.isFunctionLike(n.parent)) return false;
    }
    return false;
}

function isAwaited(call: ts.CallExpression): boolean {
    let p: ts.Node = call.parent;
    while (ts.isParenthesizedExpression(p)) p = p.parent;
    return ts.isAwaitExpression(p);
}

/** Calls of `fnName` imported from `module` in this file. */
function importedCalls(sf: ts.SourceFile, module: string, fnName: string): ts.CallExpression[] {
    const locals = new Set([...importsOf(sf)].filter(([, v]) => v.from === module && v.name === fnName).map(([k]) => k));
    const calls: ts.CallExpression[] = [];
    walk(sf, (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && locals.has(n.expression.text)) calls.push(n);
    });
    return calls;
}

/** True when the file builds a provider for the fork node (a JSON-RPC/WS provider, forkKit's localForkProvider, or the node's URL). */
function buildsForkProvider(sf: ts.SourceFile): boolean {
    let found = false;
    walk(sf, (n) => {
        if (ts.isNewExpression(n) && /(JsonRpcProvider|WebSocketProvider)$/.test(n.expression.getText(sf))) found = true;
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'localForkProvider') found = true;
        if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && /(127\.0\.0\.1|localhost):8545/.test(n.text)) found = true;
    });
    return found;
}

function nonEmptyReason(arg: ts.Expression | undefined): boolean {
    if (!arg) return false;
    if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text.trim() !== '';
    if (ts.isTemplateExpression(arg)) return [arg.head.text, ...arg.templateSpans.map((s) => s.literal.text)].join('').trim() !== '';
    return false;
}

/** (a) console.warn guards and silent early returns at the top of a test or hook body. */
function warnAndReturnGuards(sf: ts.SourceFile): string[] {
    const out: string[] = [];
    walk(sf, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = n.expression;
        if (
            ts.isPropertyAccessExpression(callee) &&
            callee.name.text === 'warn' &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === 'console'
        ) {
            out.push(
                `${rel(sf.fileName)}:${lineOf(sf, n)} console.warn guard (a mandatory precondition must throw; any other skip goes through ctx.skip with its reason)`,
            );
            return;
        }
        const base = baseName(callee);
        if (!base || !HOOKS_AND_TESTS.has(base)) return;
        for (const a of n.arguments) {
            if (!(ts.isArrowFunction(a) || ts.isFunctionExpression(a)) || !ts.isBlock(a.body)) continue;
            for (const st of a.body.statements) {
                if (!ts.isIfStatement(st)) continue;
                const then = st.thenStatement;
                const last = ts.isBlock(then) ? then.statements[then.statements.length - 1] : then;
                // A branch that asserts before returning is a real case (e.g. phase24's acknowledged-gap
                // branch records and expects); a branch that returns having asserted nothing is a guard.
                let asserts = false;
                walk(then, (x) => {
                    if (ts.isCallExpression(x) && ['expect', 'assert'].includes(baseName(x.expression) ?? '')) asserts = true;
                });
                if (last && ts.isReturnStatement(last) && !last.expression && !readNow(() => asserts)) {
                    out.push(`${rel(sf.fileName)}:${lineOf(sf, st)} early return at the top of a ${base} body (the test reports a pass without running)`);
                }
            }
        }
    });
    return out;
}

/** (a) every skip is a context skip with a non-empty reason. */
function skipProblems(sf: ts.SourceFile): string[] {
    const out: string[] = [];
    walk(sf, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = n.expression;
        const where = `${rel(sf.fileName)}:${lineOf(sf, n)}`;
        if (ts.isPropertyAccessExpression(callee) && TEST_LEVEL_SKIPS.has(callee.name.text)) {
            const base = baseName(callee.expression);
            if (base && TEST_LEVEL_RECEIVERS.has(base)) {
                out.push(`${where} ${base}.${callee.name.text} has no reason slot: use ctx.skip(<condition>, '<reason>') inside the test`);
                return;
            }
            if (callee.name.text !== 'skip') return;
        } else if (!(ts.isIdentifier(callee) && callee.text === 'skip')) {
            return;
        }
        const args = n.arguments;
        if (args.length === 0 || args.length > 2 || !nonEmptyReason(args[args.length - 1])) {
            out.push(`${where} skip without a non-empty reason string`);
        }
    });
    return out;
}

/** (a) AC-29: the shared gate in every node-talking file; the node-free list is exact. */
function gateProblems(sf: ts.SourceFile): string[] {
    const r = rel(sf.fileName);
    const out: string[] = [];
    const talks = buildsForkProvider(sf);
    if (NODE_FREE.has(r)) {
        if (talks) out.push(`${r} is in the NODE_FREE list but builds a provider for the fork node`);
        return out;
    }
    if (!talks) {
        out.push(`${r} talks to no fork node but is not in the NODE_FREE list`);
        return out;
    }
    const gate = importedCalls(sf, GATE_HELPER, 'requireRealMainnetGate');
    const kit = importedCalls(sf, FORK_KIT, 'prepareFork');
    if (gate.length + kit.length === 0) {
        out.push(`${r} builds a fork provider but never calls requireRealMainnetGate from ${GATE_HELPER} (nor prepareFork from ${FORK_KIT})`);
    }
    for (const c of gate) {
        if (!isAwaited(c)) out.push(`${r}:${lineOf(sf, c)} requireRealMainnetGate is not awaited`);
        if (isInsideTryBlock(c))
            out.push(`${r}:${lineOf(sf, c)} requireRealMainnetGate inside a try block with a catch: a tripped gate must throw out of the hook`);
    }
    return out;
}

/** (a) AC-29: no file defines its own chainId predicate. */
function predicateProblems(sf: ts.SourceFile): string[] {
    const r = rel(sf.fileName);
    const out: string[] = [];
    walk(sf, (n) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'getNetwork') {
            out.push(`${r}:${lineOf(sf, n)} calls getNetwork (a chainId read outside ${GATE_HELPER})`);
        }
        if (ts.isBinaryExpression(n)) {
            const op = n.operatorToken.kind;
            const cmp =
                op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
                op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
                op === ts.SyntaxKind.EqualsEqualsToken ||
                op === ts.SyntaxKind.ExclamationEqualsToken;
            const isOne = (e: ts.Expression) => ts.isNumericLiteral(e) && Number(e.text) === 1;
            const isChainId = (e: ts.Expression) => /chainid/i.test(e.getText(sf));
            if (cmp && ((isOne(n.left) && isChainId(n.right)) || (isOne(n.right) && isChainId(n.left)))) {
                out.push(`${r}:${lineOf(sf, n)} compares a chainId to 1 (an inline copy of the gate predicate)`);
            }
        }
        if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) && n.name && ts.isIdentifier(n.name) && n.name.text === 'isHardhatFork') {
            out.push(`${r}:${lineOf(sf, n)} defines its own isHardhatFork predicate`);
        }
    });
    return out;
}

const forkFiles = listForkTests();
const sources = forkFiles.map(parse);

/** Fails listing every problem in full (an array diff truncates long lists). */
function expectNone(problems: string[]): void {
    expect(problems, `${problems.length} problem(s):\n${problems.join('\n')}`).toEqual([]);
}

describe('R10 fork harness guards (AUD-TESTI-021, AUD-TESTI-024)', () => {
    describe('static', () => {
        it('AC-28 static: the scan sees the fork test files', () => {
            expect(forkFiles.length).toBeGreaterThan(10);
            expect(forkFiles.map(rel)).toContain('test/fork/antiRugDetector.fork.test.ts');
        });

        it('AC-28 static: no fork test file holds a console.warn guard or an early return in a test or hook body', () => {
            expectNone(sources.flatMap(warnAndReturnGuards));
        });

        it('AC-28 static: every skip in a fork test file is a Vitest context skip with a non-empty reason', () => {
            expectNone(sources.flatMap(skipProblems));
        });

        it('AC-28 static: the NODE_FREE files exist, each with its reason, and build no fork provider', () => {
            for (const [file, reason] of NODE_FREE) {
                expect(fs.existsSync(path.join(REPO, file)), file).toBe(true);
                expect(reason.trim()).not.toBe('');
                expect(buildsForkProvider(parse(path.join(REPO, file))), file).toBe(false);
            }
        });

        it('AC-29 static: every node-talking fork file calls the shared requireRealMainnetGate, awaited and outside any try-catch', () => {
            expectNone(sources.flatMap(gateProblems));
        });

        it('AC-29 static: forkKit prepareFork reaches the shared gate, awaited and outside any try-catch', () => {
            const kit = parse(path.join(REPO, FORK_KIT));
            const calls = importedCalls(kit, GATE_HELPER, 'requireRealMainnetGate').filter((c) => {
                for (let p: ts.Node = c; mayBeMissing(p.parent); p = p.parent) {
                    if (ts.isFunctionDeclaration(p) && p.name?.text === 'prepareFork') return true;
                }
                return false;
            });
            expect(calls.length).toBeGreaterThan(0);
            for (const c of calls) {
                expect(isAwaited(c)).toBe(true);
                expect(isInsideTryBlock(c)).toBe(false);
            }
        });

        it('AC-29 static: no fork test file defines its own chainId predicate', () => {
            expectNone(sources.flatMap(predicateProblems));
        });
    });

    describe('zero-executed', () => {
        type T = { ancestorTitles: string[]; title: string; fullName: string; status: string; failureMessages: string[] };
        const t = (title: string, status: string): T => ({ ancestorTitles: ['fixture'], title, fullName: `fixture ${title}`, status, failureMessages: [] });
        const file = (r: string, tests: T[]) => ({
            name: path.join(REPO, ...r.split('/')),
            status: tests.some((x) => x.status === 'failed') ? 'failed' : 'passed',
            message: '',
            assertionResults: tests,
        });
        const report = (files: ReturnType<typeof file>[]) => ({
            numTotalTests: files.reduce((n, f) => n + f.assertionResults.length, 0),
            numPassedTests: files.reduce((n, f) => n + f.assertionResults.filter((x) => x.status === 'passed').length, 0),
            numFailedTests: files.reduce((n, f) => n + f.assertionResults.filter((x) => x.status === 'failed').length, 0),
            success: !files.some((f) => f.status === 'failed'),
            testResults: files,
        });
        const nodeFreePassed = () => [
            file(
                'test/fork/rails/forkRails.fork.test.ts',
                [1, 2, 3, 4, 5, 6].map((i) => t(`rails ${i}`, 'passed')),
            ),
            file('test/fork/realMainnetGate.fork.test.ts', [t('THROWS when chainId === 1 and ALLOW_REAL_MAINNET is unset', 'passed')]),
        ];

        it('AC-28 zero-executed: a report with zero passed and zero failed tests is not ok (FORK RUN EXECUTED ZERO TESTS)', async () => {
            const { judgeForkReport } = await import('../../scripts/run-fork-suite.ts');
            const empty = judgeForkReport(report([]));
            expect(empty.ok).toBe(false);
            expect(empty.executed).toBe(0);
            expect(empty.reason).toBe('FORK RUN EXECUTED ZERO TESTS');
            const allSkipped = judgeForkReport(report([file('test/fork/snipeLifecycle.test.ts', [t('a', 'skipped'), t('b', 'skipped')])]));
            expect(allSkipped.ok).toBe(false);
            expect(allSkipped.executed).toBe(0);
            expect(allSkipped.reason).toBe('FORK RUN EXECUTED ZERO TESTS');
        });

        it('AC-28 zero-executed: a report where only the node-free files passed and every node-talking test skipped is not ok', async () => {
            const { judgeForkReport } = await import('../../scripts/run-fork-suite.ts');
            const j = judgeForkReport(
                report([
                    ...nodeFreePassed(),
                    file('test/fork/snipeLifecycle.test.ts', [t('deploy', 'skipped'), t('pair', 'skipped')]),
                    file('test/fork/honeypotChecker.fork.test.ts', [t('V3 real fixture', 'skipped')]),
                ]),
            );
            expect(j.ok).toBe(false);
            expect(j.executed).toBe(0);
            expect(j.reason).toBe('FORK RUN EXECUTED ZERO TESTS');
            expect(j.perFile['test/fork/snipeLifecycle.test.ts']).toBe(0);
            expect(Object.keys(j.perFile)).not.toContain('test/fork/rails/forkRails.fork.test.ts');
            expect(Object.keys(j.perFile)).not.toContain('test/fork/realMainnetGate.fork.test.ts');
        });

        it('AC-28 zero-executed: a report with one passed test in a node-talking file is ok with executed 1', async () => {
            const { judgeForkReport } = await import('../../scripts/run-fork-suite.ts');
            const j = judgeForkReport(
                report([
                    ...nodeFreePassed(),
                    file('test/fork/snipeLifecycle.test.ts', [t('deploy', 'passed'), t('pair', 'skipped')]),
                    file('test/fork/honeypotChecker.fork.test.ts', [t('V3 real fixture', 'skipped')]),
                ]),
            );
            expect(j.ok).toBe(true);
            expect(j.executed).toBe(1);
            expect(j.reason).toBeUndefined();
            expect(j.perFile['test/fork/snipeLifecycle.test.ts']).toBe(1);
            expect(j.perFile['test/fork/honeypotChecker.fork.test.ts']).toBe(0);
        });

        it('AC-28 zero-executed: a failed test in a node-talking file counts as executed (Vitest exit fails that run)', async () => {
            const { judgeForkReport } = await import('../../scripts/run-fork-suite.ts');
            const j = judgeForkReport(report([file('test/fork/snipeLifecycle.test.ts', [t('deploy', 'failed')])]));
            expect(j.ok).toBe(true);
            expect(j.executed).toBe(1);
        });

        it('AC-28 zero-executed: NODE_FREE_FORK_FILES equals the static NODE_FREE list, each with a reason', async () => {
            const { NODE_FREE_FORK_FILES } = await import('../../scripts/run-fork-suite.ts');
            expect(Object.keys(NODE_FREE_FORK_FILES).sort()).toEqual([...NODE_FREE.keys()].sort());
            for (const reason of Object.values(NODE_FREE_FORK_FILES)) expect(reason.trim()).not.toBe('');
        });
    });

    describe('gate', () => {
        const originalAllow = process.env.ALLOW_REAL_MAINNET;
        afterEach(() => {
            if (originalAllow === undefined) delete process.env.ALLOW_REAL_MAINNET;
            else process.env.ALLOW_REAL_MAINNET = originalAllow;
        });

        /** A loopback JSON-RPC node that answers eth_chainId with `chainIdHex`. */
        async function withChainIdNode(chainIdHex: string, fn: (url: string) => Promise<void>): Promise<void> {
            const server = http.createServer((req, res) => {
                let body = '';
                req.on('data', (d: Buffer) => {
                    body += d.toString();
                });
                req.on('end', () => {
                    type Req = { id: number; method: string };
                    const parsed = JSON.parse(body) as Req | Req[];
                    const one = (m: Req) =>
                        m.method === 'eth_chainId'
                            ? { jsonrpc: '2.0', id: m.id, result: chainIdHex }
                            : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `method ${m.method} not served` } };
                    res.setHeader('content-type', 'application/json');
                    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)));
                });
            });
            await new Promise<void>((resolve) => {
                server.listen(0, '127.0.0.1', () => {
                    resolve();
                });
            });
            try {
                await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
            } finally {
                await new Promise<void>((resolve) => {
                    server.close(() => {
                        resolve();
                    });
                });
            }
        }

        it('AC-29 gate: a loopback node answering chainId 1 makes requireRealMainnetGate throw (ALLOW_REAL_MAINNET unset)', async () => {
            delete process.env.ALLOW_REAL_MAINNET;
            await withChainIdNode('0x1', async (url) => {
                const provider = new ethers.JsonRpcProvider(url, undefined, { batchMaxCount: 1 });
                try {
                    await expect(requireRealMainnetGate(provider)).rejects.toThrow(/chainId 1 \(mainnet\) without ALLOW_REAL_MAINNET=1/);
                } finally {
                    provider.destroy();
                }
            });
        });

        it('AC-29 gate: a loopback node answering chainId 31337 passes requireRealMainnetGate', async () => {
            delete process.env.ALLOW_REAL_MAINNET;
            await withChainIdNode('0x7a69', async (url) => {
                const provider = new ethers.JsonRpcProvider(url, undefined, { batchMaxCount: 1 });
                try {
                    await expect(requireRealMainnetGate(provider)).resolves.toBeUndefined();
                } finally {
                    provider.destroy();
                }
            });
        });
    });
});
