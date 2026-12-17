// test/unit/env/entryEnvFirst.test.ts
//
// Phase 25 plan 25-16 (CLEAN-04, SPEC R5, AC-13 with D-11; D-03): every entry point that loads .env
// does so as its FIRST import, through the one shared loader, with the variant that keeps its
// LOG_LEVEL behavior; the scripts that never read .env are named and stay env-free; nothing else in
// src/ or scripts/ calls dotenv's loader.
//
// Static checks over the TypeScript AST (test/helpers/sourceGraph.ts). The loader is found by its
// export (loadEnvOnce) and the two entry modules by what they do, never by a file name: a module whose
// top level calls loadEnvOnce() with no argument is the plain variant; one whose call passes a holdBack
// array containing 'LOG_LEVEL' is the legacy-log-order variant (25-15). Entry points and scripts are
// named by path on purpose: they are the operator's commands, and the lists below are the D-11 record.
//
//   (a) ENV_ENTRIES (D-03 table): each entry's first statement is a side-effect import of its variant,
//       and no other module in src/ or scripts/ imports either variant. One exception (Phase 26 plan
//       26-03, AC-28 with D-17 item 4): src/main.ts imports the bot's Node floor first, its variant second;
//   (b) ENV_FREE_SCRIPTS (D-11): each names its reason, and none reaches a loader module through its
//       imports or imports dotenv's config entry;
//   (c) every top-level scripts/*.ts is in exactly one of the two lists, so a new script fails here
//       until it is classified;
//   (d) in src/ and scripts/ only the module exporting loadEnvOnce uses dotenv's loader (dotenv's
//       pure parse, as in nac01-exact-value-check, is allowed);
//   (e) CONTRACTS_ENV_ENTRIES (named D-11 exception): exactly these files under contracts/ use dotenv's
//       loader, and each passes an explicit path (the root .env).

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { loadRepoModules, moduleExporting, reachable, REPO_ROOT, resolveSpecifier, type RepoModule } from '../../helpers/sourceGraph.ts';

type Variant = 'plain' | 'legacy-log-order';

/** D-03 (25-RESEARCH.md "D-03 Inventory"): every entry point that loads .env, with the variant that keeps its LOG_LEVEL behavior. */
const ENV_ENTRIES: Readonly<Record<string, Variant>> = {
    // The logger read LOG_LEVEL before the old first .env load, so .env's LOG_LEVEL was ignored: held back.
    'src/app/main.ts': 'legacy-log-order',
    'scripts/pause.ts': 'legacy-log-order',
    'scripts/resume.ts': 'legacy-log-order',
    'scripts/db-init.ts': 'legacy-log-order',
    'scripts/db-upgrade.ts': 'legacy-log-order',
    'scripts/capture-launch.ts': 'legacy-log-order',
    // .env's LOG_LEVEL was honored (loaded before any logger), or the script loads no logger: plain.
    'scripts/preflight.ts': 'plain',
    'scripts/audit-honeypot-checker.ts': 'plain',
    'scripts/telegram-login.ts': 'plain',
    'scripts/recover-sell-ladys.ts': 'plain',
};

/** D-11: the top-level scripts that never read .env, each with the reason it needs no .env setting. */
const ENV_FREE_SCRIPTS: Readonly<Record<string, string>> = {
    'scripts/backup-state.ts': 'raw-byte backup of data/ and the Ignition record; its folders come from the command line',
    'scripts/capture-baselines.ts': 'baseline capture (npm ls, audit, eslint, test counts, hashes); needs no .env setting',
    'scripts/check-action-pins.ts': 'CI gate that every workflow uses: line is a pinned SHA; reads the workflow files only',
    'scripts/check-commit-taxonomy.ts': 'gate tool over git history (recording-commit taxonomy); needs no .env setting',
    'scripts/check-deps.ts': 'dependency-direction gate: runs dependency-cruiser over src/ and scripts/; needs no .env setting',
    'scripts/check-empty-files-selftest.ts': 'self-test of check-empty-files.sh in throwaway git repositories; Node built-ins only',
    'scripts/check-knownbug-flips.ts': 'gate tool over Vitest reports and commit trailers; needs no .env setting',
    'scripts/check-mythril-report.ts': 'severity gate over a Mythril JSON report; reads no env at all',
    'scripts/check-real-db-migration.ts': 'R9 migration check on a copy of a backed-up database; its paths come from the command line',
    'scripts/check-realpath-mocks.ts': 'CI gate over the mocks in test/realpath; reads no env at all',
    'scripts/check-recordings-compared.ts': 'gate that a realpath run compared every recording; reads only the shell env (CI)',
    'scripts/check-restructure-commit.ts': 'pure-move judge over git history; passes the shell env (GIT_* removed) to its git children only',
    'scripts/check-signing-census.ts': 'signing-census gate over the source of src/ and scripts/; needs no .env setting',
    'scripts/check-sizes.ts': 'file and function size gate over the source of src/; needs no .env setting',
    'scripts/check-vi-mock-paths.ts': 'CI gate that every vi.mock path exists; reads no env at all',
    'scripts/deliberate-buy.ts': 'thin launcher: starts src/main.ts as a child process, which loads .env itself; reads no env',
    'scripts/forensic-db.ts': 'read-only report on a copy of a backed-up database; its header rules out dotenv and src/ imports',
    'scripts/fork-capture.ts': 'read-only archive capture; the archive URL comes from the shell (ETH_FORK_RPC_URL), never from .env',
    'scripts/fork-results-extract.ts': 'turns Vitest JSON reports into the sanitized fork results file; reads no env at all',
    'scripts/import-smoke.ts': 'real-Node import smoke: imports each entry in a railed child with the inert test env; reads no env itself',
    'scripts/lint-report.ts': 'npm run lint: runs ESLint over the four lint folders and counts the results; reads no env at all',
    'scripts/move-module.ts': 'the restructure move codemod (git mv plus reference rewrites); needs no .env setting',
    'scripts/nac01-exact-value-check.ts': "parses an env file with dotenv's pure parse to scan a backup; never loads it into process.env",
    'scripts/red-proof-bot-wiring.ts': 'RED-proof runner for botWiring.test.ts; reads no env at all',
    'scripts/red-proof-conversions.ts': 'RED-proof runner for the source-text conversions; its dotenv lines are mutant find strings',
    'scripts/revert-proof.ts': 'R2 proof tool over git history; needs no .env setting',
    'scripts/run-fork-suite.ts': 'npm run test:fork wrapper; the fork rails give the workers their env',
    'scripts/triage-report.ts': 'builds the triage report from Vitest reports and the register; its dotenv text is an operator one-liner',
    'scripts/update-recordings.ts': 'the explicit golden-master re-record command; passes the shell env to its Vitest child',
    'scripts/verify-prod-untouched.ts': 'prod-untouched wrapper around Vitest runs; its header rules out .env, dotenv and src/ imports',
    'scripts/vitest.in-memory-mutant.config.ts': 'the Vitest config the RED-proof runner uses; a config file, not a command',
};

const CONTRACTS_REASON =
    'contracts package env entry (moved by 25-09 with its dotenv call; a standalone package, not a workspace, D-07/SPEC): the shared ' +
    'loader resolves .env from the cwd (contracts/ here), so it reads the root .env by explicit path; Phase 30 owns the deploy-key path (AUD-CONTRACTS-001)';

/** Named D-11 exception: the contracts package's two env entries keep their own dotenv call. */
const CONTRACTS_ENV_ENTRIES: Readonly<Record<string, string>> = {
    'contracts/hardhat.config.ts': CONTRACTS_REASON,
    // It also keeps today's order (the logger loads first, so .env's LOG_LEVEL stays ignored, D-03 hold back).
    'contracts/scripts/deploy-honeypot-checker.ts': CONTRACTS_REASON,
};

function isIdentifierCall(node: ts.Node, name: string): node is ts.CallExpression {
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, (c) => walk(c, visit));
}

/** The variant a module's top-level loadEnvOnce call selects, or null when its top level makes no such call. */
function topLevelVariant(m: RepoModule): Variant | 'other' | null {
    const calls = m.sf.statements.filter(
        (s): s is ts.ExpressionStatement & { expression: ts.CallExpression } => ts.isExpressionStatement(s) && isIdentifierCall(s.expression, 'loadEnvOnce'),
    );
    if (calls.length === 0) return null;
    if (calls.length !== 1) return 'other';
    const args = calls[0].expression.arguments;
    if (args.length === 0) return 'plain';
    const [arg] = args;
    if (args.length !== 1 || !ts.isObjectLiteralExpression(arg)) return 'other';
    const holdsLogLevel = arg.properties.some(
        (p) =>
            ts.isPropertyAssignment(p) &&
            ts.isIdentifier(p.name) &&
            p.name.text === 'holdBack' &&
            ts.isArrayLiteralExpression(p.initializer) &&
            p.initializer.elements.some((e) => ts.isStringLiteralLike(e) && e.text === 'LOG_LEVEL'),
    );
    return holdsLogLevel ? 'legacy-log-order' : 'other';
}

/** Every place a module calls loadEnvOnce, at any depth. */
function loadEnvOnceCallCount(sf: ts.SourceFile): number {
    let n = 0;
    walk(sf, (node) => {
        if (isIdentifierCall(node, 'loadEnvOnce')) n += 1;
    });
    return n;
}

interface EnvModules {
    loader: RepoModule;
    entry: Record<Variant, RepoModule>;
}

function findEnvModules(mods: Map<string, RepoModule>): EnvModules {
    const loader = moduleExporting(mods, 'loadEnvOnce');
    const found: Partial<Record<Variant, RepoModule>> = {};
    for (const m of mods.values()) {
        if (m === loader) continue;
        const v = topLevelVariant(m);
        if (v === null) continue;
        if (v === 'other') throw new Error(`${m.file}: a top-level loadEnvOnce call that is neither the plain nor the legacy-log-order variant`);
        if (found[v]) throw new Error(`two ${v} env entry modules: ${found[v].file} and ${m.file}`);
        found[v] = m;
    }
    if (!found.plain || !found['legacy-log-order']) throw new Error(`env entry modules not found: ${JSON.stringify(Object.keys(found))}`);
    return { loader, entry: { plain: found.plain, 'legacy-log-order': found['legacy-log-order'] } };
}

const LOADER_FUNCTIONS = new Set(['config', 'configDotenv']);
const isDotenvConfigEntry = (spec: string): boolean => spec === 'dotenv/config' || spec.startsWith('dotenv/config.');

/**
 * Where a source file uses dotenv's loader (its config function or its dotenv/config entry), each
 * with its line. dotenv's parse is not a use. A dotenv require/import the walk cannot follow counts
 * as a use, so an unusual spelling fails loudly instead of passing.
 */
function dotenvLoaderUses(sf: ts.SourceFile): { line: number; what: string; call?: ts.CallExpression }[] {
    const uses: { line: number; what: string; call?: ts.CallExpression }[] = [];
    const at = (node: ts.Node, what: string, call?: ts.CallExpression): void => {
        uses.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, what, call });
    };
    const moduleNames = new Set<string>();
    const configNames = new Set<string>();
    walk(sf, (node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const spec = node.moduleSpecifier.text;
            if (isDotenvConfigEntry(spec)) at(node, `import '${spec}'`);
            if (spec !== 'dotenv' || !node.importClause) return;
            const clause = node.importClause;
            if (clause.name) moduleNames.add(clause.name.text);
            const bindings = clause.namedBindings;
            if (bindings && ts.isNamespaceImport(bindings)) moduleNames.add(bindings.name.text);
            if (bindings && ts.isNamedImports(bindings)) {
                for (const el of bindings.elements) {
                    const imported = (el.propertyName ?? el.name).text;
                    if (LOADER_FUNCTIONS.has(imported)) {
                        configNames.add(el.name.text);
                        at(el, `import { ${imported} } from 'dotenv'`);
                    }
                }
            }
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
            const ref = node.moduleReference.expression;
            if (ts.isStringLiteral(ref) && ref.text === 'dotenv') moduleNames.add(node.name.text);
            if (ts.isStringLiteral(ref) && isDotenvConfigEntry(ref.text)) at(node, `import = require('${ref.text}')`);
        } else if (
            ts.isCallExpression(node) &&
            node.arguments.length >= 1 &&
            ts.isStringLiteralLike(node.arguments[0]) &&
            ((ts.isIdentifier(node.expression) && node.expression.text === 'require') || node.expression.kind === ts.SyntaxKind.ImportKeyword)
        ) {
            const spec = node.arguments[0].text;
            if (isDotenvConfigEntry(spec)) {
                at(node, `require/import('${spec}')`);
                return;
            }
            if (spec !== 'dotenv') return;
            const parent = node.parent;
            if (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'parse') return;
            if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
                moduleNames.add(parent.name.text);
                return;
            }
            if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
                for (const el of parent.name.elements) {
                    const key = el.propertyName ?? el.name;
                    if (ts.isIdentifier(key) && key.text === 'parse') continue;
                    at(el, `const { ${key.getText(sf)} } = require('dotenv')`);
                }
                return;
            }
            at(node, "a require/import('dotenv') this check cannot follow");
        }
    });
    walk(sf, (node) => {
        if (
            ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            moduleNames.has(node.expression.text) &&
            LOADER_FUNCTIONS.has(node.name.text)
        ) {
            const call = ts.isCallExpression(node.parent) && node.parent.expression === node ? node.parent : undefined;
            at(node, `${node.expression.text}.${node.name.text}`, call);
        } else if (
            ts.isElementAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            moduleNames.has(node.expression.text) &&
            !(ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'parse')
        ) {
            at(node, `${node.expression.text}[...]`);
        } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && configNames.has(node.expression.text)) {
            at(node, `${node.expression.text}()`, node);
        }
    });
    return uses;
}

function topLevelScripts(): string[] {
    return fs
        .readdirSync(path.join(REPO_ROOT, 'scripts'), { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
        .map((e) => `scripts/${e.name}`)
        .sort();
}

let repoModules: Map<string, RepoModule> | undefined;
function srcAndScripts(): Map<string, RepoModule> {
    repoModules ??= loadRepoModules(['src', 'scripts']);
    return repoModules;
}

// Whichever case runs first builds the program over src/ and scripts/ (srcAndScripts, once per file
// run): 3.3 s alone on the operator machine, past the 5 s unit default under a parallel run (plan
// 25-20 saw it time out in a 122-file batch). An explicit limit, as mainEntry.test.ts gives its
// program-building cases.
describe('every env-loading entry imports the shared loader first; env-free scripts are named (AC-13, D-11, D-03)', { timeout: 60_000 }, () => {
    it('the loader and its two entry modules are found by behavior; only the entry modules call loadEnvOnce', () => {
        const mods = srcAndScripts();
        const { loader, entry } = findEnvModules(mods);
        for (const v of ['plain', 'legacy-log-order'] as const) {
            expect(entry[v].imports, `${entry[v].file} imports the loader`).toContain(loader.file);
        }
        const callers = [...mods.values()].filter((m) => m !== loader && loadEnvOnceCallCount(m.sf) > 0).map((m) => m.file);
        expect(callers.sort()).toEqual([entry.plain.file, entry['legacy-log-order'].file].sort());
        for (const v of ['plain', 'legacy-log-order'] as const) expect(loadEnvOnceCallCount(entry[v].sf), entry[v].file).toBe(1);
    });

    it('(a) each D-03 entry point has its variant as its first statement, a side-effect import; no other module imports a variant', () => {
        const mods = srcAndScripts();
        const { entry } = findEnvModules(mods);
        for (const [file, variant] of Object.entries(ENV_ENTRIES)) {
            const m = mods.get(file);
            expect(m, `${file} exists`).toBeDefined();
            // src/main.ts only: the bot's Node floor comes before the env entry module.
            const expected = file === 'src/app/main.ts' ? [moduleExporting(mods, 'BOT_NODE_FLOOR').file, entry[variant].file] : [entry[variant].file];
            const leading = m!.sf.statements.slice(0, expected.length).map((first) => {
                expect(ts.isImportDeclaration(first), `${file}: the first statement is an import`).toBe(true);
                const decl = first as ts.ImportDeclaration;
                expect(decl.importClause, `${file}: the first import is side-effect only (binds nothing)`).toBeUndefined();
                return resolveSpecifier(file, (decl.moduleSpecifier as ts.StringLiteral).text);
            });
            expect(leading, `${file}: the first import is the ${variant} env entry module`).toEqual(expected);
        }
        const variantFiles = new Set([entry.plain.file, entry['legacy-log-order'].file]);
        const importers = [...mods.values()].filter((m) => m.imports.some((i) => variantFiles.has(i))).map((m) => m.file);
        expect(importers.sort()).toEqual(Object.keys(ENV_ENTRIES).sort());
    });

    it('(b) each env-free script names its reason and reaches no loader module and no dotenv config entry', () => {
        const mods = srcAndScripts();
        const { loader, entry } = findEnvModules(mods);
        const loaderFiles = new Set([loader.file, entry.plain.file, entry['legacy-log-order'].file]);
        for (const [file, reason] of Object.entries(ENV_FREE_SCRIPTS)) {
            expect(reason.trim().length > 0 && !reason.includes('\n'), `${file}: a one-line reason`).toBe(true);
            expect(mods.has(file), `${file} exists`).toBe(true);
            const reached = reachable(mods, [file]);
            const viaLoader = [...reached.entries()].filter(([f]) => loaderFiles.has(f)).map(([, p]) => p.join(' -> '));
            expect(viaLoader, `${file} reaches a loader module`).toEqual([]);
            const configSpecs = [...reached.keys()].flatMap((f) =>
                mods
                    .get(f)!
                    .specifiers.filter(isDotenvConfigEntry)
                    .map((s) => `${f}: ${s}`),
            );
            expect(configSpecs, `${file} reaches dotenv's config entry`).toEqual([]);
        }
    });

    it('(c) every top-level scripts/*.ts is in exactly one list (an env-loading entry or an env-free script)', () => {
        const entryScripts = Object.keys(ENV_ENTRIES).filter((f) => f.startsWith('scripts/'));
        const envFree = Object.keys(ENV_FREE_SCRIPTS);
        expect(
            entryScripts.filter((f) => envFree.includes(f)),
            'in both lists',
        ).toEqual([]);
        expect([...entryScripts, ...envFree].sort(), 'the two lists against the scripts on disk').toEqual(topLevelScripts());
    });

    it("(d) in src/ and scripts/ only the module exporting loadEnvOnce uses dotenv's loader (dotenv's parse is allowed)", () => {
        const mods = srcAndScripts();
        const { loader } = findEnvModules(mods);
        const users = [...mods.values()]
            .map((m) => ({ file: m.file, uses: dotenvLoaderUses(m.sf) }))
            .filter((u) => u.uses.length > 0)
            .map((u) => `${u.file}: ${u.uses.map((x) => `${x.what} (line ${x.line})`).join(', ')}`);
        expect(users).toHaveLength(1);
        expect(users[0].startsWith(`${loader.file}: `), users[0]).toBe(true);
    });

    it("(e) the named contracts exception: exactly CONTRACTS_ENV_ENTRIES use dotenv's loader under contracts/, each by explicit path", () => {
        const mods = loadRepoModules(['contracts']);
        const users = [...mods.values()].map((m) => ({ file: m.file, uses: dotenvLoaderUses(m.sf) })).filter((u) => u.uses.length > 0);
        expect(users.map((u) => u.file).sort()).toEqual(Object.keys(CONTRACTS_ENV_ENTRIES).sort());
        for (const [file, reason] of Object.entries(CONTRACTS_ENV_ENTRIES)) expect(reason.trim().length > 0 && !reason.includes('\n'), file).toBe(true);
        for (const u of users) {
            const calls = u.uses.filter((x) => x.call !== undefined);
            expect(calls.length, `${u.file}: one dotenv config call`).toBe(1);
            const [arg] = calls[0].call!.arguments;
            const hasPath =
                arg !== undefined &&
                ts.isObjectLiteralExpression(arg) &&
                arg.properties.some((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'path');
            expect(hasPath, `${u.file}: the dotenv call passes an explicit path (the root .env, not <cwd>/.env)`).toBe(true);
        }
    });
});
