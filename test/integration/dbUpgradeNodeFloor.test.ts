// test/integration/dbUpgradeNodeFloor.test.ts
//
// Phase 25 plan 25-24 (R13, AC-41, T-25-57): `npm run db:upgrade` accepts Node 26 and refuses older
// versions. Until 25-24 the script refused every Node whose native-module ABI was not 127; it now
// calls the shared floor (scripts/lib/nodeFloor.ts) with its own refusal code DB_UPGRADE_BAD_RUNTIME.
//
//   accepts: the script runs as the operator would run it (fixtures/dbUpgradeChild.ts through
//     spawnRailedChild, VITEST unset, a throwaway repo-like folder under the OS temp folder as its
//     working folder, a temp home) on the Node running this suite, with no arguments. The first check
//     after the runtime check is --backup-root, so the run stops right there: it refuses
//     DB_UPGRADE_NO_BACKUP_ROOT, never DB_UPGRADE_BAD_RUNTIME, and it loaded the floor helper.
//   refuses: the helper, given an older version, returns db-upgrade's refusal line with that code
//     (the same function assertNodeFloor prints from), and the script's syntax tree shows the call is
//     the first work after the env loader: statement 1 the loader import, statement 2 the helper
//     import, statement 3 assertNodeFloor('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }), before any
//     other import loads.

import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT, spawnRailedChild } from '../rails/spawnRailedChild';
import { isAtNodeFloor, nodeFloorRefusal } from '../../scripts/lib/nodeFloor';
import { makeTempRepo } from './fixtures/tempRepo';

const CASE_TIMEOUT_MS = 240_000;
const CHILD_TIMEOUT_MS = 200_000;
const TS_NODE = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');
const DB_UPGRADE = path.join(REPO_ROOT, 'scripts', 'db-upgrade.ts');

const tempDirs: string[] = [];

afterEach(() => {
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function tempDir(prefix: string): string {
    const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    tempDirs.push(d);
    return d;
}

describe('db-upgrade Node floor (AC-41)', () => {
    it('accepts the running Node 26: the run gets past the runtime check and stops at --backup-root', { timeout: CASE_TIMEOUT_MS }, () => {
        expect(isAtNodeFloor(process.versions.node), `this suite runs on Node ${process.version}`).toBe(true);
        const repo = path.join(tempDir('csb-dbfloor-'), 'repo');
        fs.mkdirSync(repo);
        makeTempRepo(repo);
        const home = tempDir('csb-dbfloor-home-');

        const r = spawnRailedChild(process.execPath, [TS_NODE, '--transpile-only', UPGRADE_CHILD], {
            cwd: repo,
            withVitestEnv: false,
            envOverrides: { DB_PATH: path.join(repo, 'data', 'bot.db') },
            homeOverride: home,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        const out = `${r.stdout}\n${r.stderr}`;
        expect(out).not.toContain('FIXTURE_SETUP_ERROR');
        expect(r.status, out).toBe(1);
        expect(r.stderr).toContain('db-upgrade: refused: DB_UPGRADE_NO_BACKUP_ROOT:');
        expect(out).not.toContain('DB_UPGRADE_BAD_RUNTIME');
        const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('LOADED '));
        expect(line, `the child printed its loaded modules:\n${out}`).toBeDefined();
        const loaded = JSON.parse(line!.slice('LOADED '.length)) as string[];
        expect(loaded).toContain('scripts/db-upgrade.ts');
        expect(loaded).toContain('scripts/lib/nodeFloor.ts');
    });

    it('refuses an older Node with DB_UPGRADE_BAD_RUNTIME, and the floor call is the first work after the env loader', () => {
        expect(nodeFloorRefusal('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }, '24.21.0')).toBe(
            'db-upgrade: refused: DB_UPGRADE_BAD_RUNTIME: requires Node 26 or newer (.nvmrc); this is Node v24.21.0',
        );
        expect(nodeFloorRefusal('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }, '22.16.0')).toContain('DB_UPGRADE_BAD_RUNTIME');

        const sf = ts.createSourceFile(DB_UPGRADE, fs.readFileSync(DB_UPGRADE, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const [loader, helperImport, call] = sf.statements;

        expect(ts.isImportDeclaration(loader) && loader.importClause === undefined).toBe(true);
        expect((loader as ts.ImportDeclaration).moduleSpecifier.getText(sf)).toBe("'../src/env/loadLegacyLogOrder'");

        expect(ts.isImportDeclaration(helperImport)).toBe(true);
        expect((helperImport as ts.ImportDeclaration).moduleSpecifier.getText(sf)).toBe("'./lib/nodeFloor'");
        expect((helperImport as ts.ImportDeclaration).importClause?.getText(sf)).toBe('{ assertNodeFloor }');

        expect(ts.isExpressionStatement(call) && ts.isCallExpression(call.expression)).toBe(true);
        const expr = (call as ts.ExpressionStatement).expression as ts.CallExpression;
        expect(expr.expression.getText(sf)).toBe('assertNodeFloor');
        expect(expr.arguments.map((a) => a.getText(sf))).toEqual(["'db-upgrade'", "{ code: 'DB_UPGRADE_BAD_RUNTIME' }"]);

        // No other call of the helper and no leftover ABI guard anywhere in the script.
        const text = sf.getFullText();
        expect(text.split('assertNodeFloor(').length - 1).toBe(1);
        expect(text).not.toContain('process.versions.modules');
    });
});
