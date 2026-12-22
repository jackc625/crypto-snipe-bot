// test/unit/hardhatConfigIsolation.test.ts
// Phase 25 plan 25-05 (R10, AC-27, AUD-TESTI-017): the Hardhat config (contracts/hardhat.config.ts
// since plan 25-10) must not let a harness Hardhat child pick up the operator's RPC or .env.
//   - no ALCHEMY_URL fallback anywhere: the hardhat network forks from ETH_FORK_RPC_URL only;
//   - dotenv loads only when the SAFE-02 rails state (globalThis[Symbol.for('crypto-snipe-bot.rails')],
//     installed by the fork rails preload in every harness Hardhat child) is absent.
// Parses the config with the TypeScript compiler API; Hardhat is never loaded.

import { must } from '../helpers/must.ts';
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
// Plan 25-10 (R11, HH-01): the config moved into the contracts/ package with Hardhat.
const CONFIG_FILE = path.join(REPO_ROOT, 'contracts', 'hardhat.config.ts');
const RAILS_SYMBOL = 'crypto-snipe-bot.rails';

const sf = ts.createSourceFile(CONFIG_FILE, fs.readFileSync(CONFIG_FILE, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, (child) => {
        walk(child, visit);
    });
}

/** Strip parentheses, `as` casts, `<T>` assertions, `satisfies` and non-null assertions. */
function unwrap(node: ts.Expression): ts.Expression {
    let n = node;
    for (;;) {
        if (
            ts.isParenthesizedExpression(n) ||
            ts.isAsExpression(n) ||
            ts.isTypeAssertionExpression(n) ||
            ts.isNonNullExpression(n) ||
            ts.isSatisfiesExpression(n)
        )
            n = n.expression;
        else return n;
    }
}

function isProcessEnv(node: ts.Node): boolean {
    return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process' && node.name.text === 'env';
}

/** Each `process.env` read under `root`: the key name, or null when the key is not a literal. */
function envReads(root: ts.Node): (string | null)[] {
    const reads: (string | null)[] = [];
    walk(root, (n) => {
        if (!isProcessEnv(n)) return;
        const parent = n.parent;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === n) reads.push(parent.name.text);
        else if (ts.isElementAccessExpression(parent) && parent.expression === n && ts.isStringLiteralLike(parent.argumentExpression))
            reads.push(parent.argumentExpression.text);
        else reads.push(null);
    });
    return reads;
}

function findProperty(obj: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment | undefined {
    return obj.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/['"]/g, '') === name);
}

/** The `hardhat.forking` object literal of the exported config. */
function forkingObject(): ts.ObjectLiteralExpression {
    let found: ts.ObjectLiteralExpression | undefined;
    walk(sf, (n) => {
        if (!ts.isPropertyAssignment(n) || n.name.getText(sf) !== 'forking') return;
        const owner = n.parent.parent;
        if (ts.isPropertyAssignment(owner) && owner.name.getText(sf) === 'hardhat' && ts.isObjectLiteralExpression(n.initializer)) found = n.initializer;
    });
    if (!found) throw new Error('contracts/hardhat.config.ts: no networks.hardhat.forking object literal');
    return found;
}

/** Every call that loads dotenv: `<ns>.config(...)`, a named `config` import, or `require('dotenv').config(...)`. */
function dotenvLoadCalls(): ts.CallExpression[] {
    const namespaces = new Set<string>();
    const configAliases = new Set<string>();
    for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || stmt.moduleSpecifier.text !== 'dotenv') continue;
        const clause = stmt.importClause;
        if (!clause) continue;
        if (clause.name) namespaces.add(clause.name.text);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
        if (bindings && ts.isNamedImports(bindings)) {
            for (const el of bindings.elements) if ((el.propertyName ?? el.name).text === 'config') configAliases.add(el.name.text);
        }
    }
    const calls: ts.CallExpression[] = [];
    walk(sf, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = unwrap(n.expression);
        if (ts.isIdentifier(callee) && configAliases.has(callee.text)) calls.push(n);
        if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'config') {
            const target = unwrap(callee.expression);
            if (ts.isIdentifier(target) && namespaces.has(target.text)) calls.push(n);
            if (
                ts.isCallExpression(target) &&
                target.expression.getText(sf) === 'require' &&
                target.arguments.length === 1 &&
                target.arguments[0] !== undefined &&
                ts.isStringLiteralLike(target.arguments[0]) &&
                target.arguments[0].text === 'dotenv'
            )
                calls.push(n);
        }
    });
    return calls;
}

/** True for `!<globalThis>[Symbol.for('crypto-snipe-bot.rails')]`, casts and parentheses allowed. */
function isRailsAbsentCondition(expr: ts.Expression): boolean {
    const cond = unwrap(expr);
    if (!ts.isPrefixUnaryExpression(cond) || cond.operator !== ts.SyntaxKind.ExclamationToken) return false;
    const access = unwrap(cond.operand);
    if (!ts.isElementAccessExpression(access)) return false;
    const target = unwrap(access.expression);
    if (!ts.isIdentifier(target) || target.text !== 'globalThis') return false;
    const key = unwrap(access.argumentExpression);
    return (
        ts.isCallExpression(key) &&
        key.expression.getText(sf).replace(/\s+/g, '') === 'Symbol.for' &&
        key.arguments.length === 1 &&
        key.arguments[0] !== undefined &&
        ts.isStringLiteralLike(key.arguments[0]) &&
        key.arguments[0].text === RAILS_SYMBOL
    );
}

/** True when `node` lies inside the then-branch of `stmt`. */
function inThenBranch(stmt: ts.IfStatement, node: ts.Node): boolean {
    return node.pos >= stmt.thenStatement.pos && node.end <= stmt.thenStatement.end;
}

describe('contracts/hardhat.config.ts isolation (AST; Hardhat is never loaded)', () => {
    it('AC-27: names no ALCHEMY_URL env read anywhere', () => {
        const reads = envReads(sf);
        expect(reads.filter((k) => k === 'ALCHEMY_URL')).toEqual([]);
    });

    it('AC-27: the hardhat network forking url and enabled read ETH_FORK_RPC_URL and nothing else', () => {
        const forking = forkingObject();
        for (const name of ['url', 'enabled']) {
            const prop = findProperty(forking, name);
            expect(prop, `forking.${name}`).toBeDefined();
            const reads = envReads(must(prop, `forking.${name}`).initializer);
            expect(reads.length, `forking.${name} reads the env`).toBeGreaterThan(0);
            expect(reads, `forking.${name}`).toEqual(reads.map(() => 'ETH_FORK_RPC_URL'));
        }
    });

    it("AC-27: dotenv loads only inside a top-level if (!globalThis[Symbol.for('crypto-snipe-bot.rails')])", () => {
        const sideEffectImports = sf.statements.filter(
            (s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.startsWith('dotenv/'),
        );
        expect(sideEffectImports.map((s) => s.getText(sf))).toEqual([]);
        const calls = dotenvLoadCalls();
        expect(calls.length, 'the config still loads dotenv outside the harness').toBeGreaterThan(0);
        for (const call of calls) {
            const guard = sf.statements.find((s): s is ts.IfStatement => ts.isIfStatement(s) && inThenBranch(s, call));
            expect(guard, `unguarded: ${call.getText(sf)}`).toBeDefined();
            expect(isRailsAbsentCondition(must(guard, 'the guard').expression), `guard condition: ${must(guard, 'the guard').expression.getText(sf)}`).toBe(
                true,
            );
        }
    });
});
