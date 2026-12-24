// test/integration/dbUpgradeNodeFloor.test.ts
//
// Phase 25 plan 25-24 (R13, AC-41, T-25-57): `npm run db:upgrade` accepts Node 26 and refuses older
// versions. Until 25-24 the script refused every Node whose native-module ABI was not 127; it now
// gets the shared floor (scripts/lib/nodeFloor.ts, through its import of scripts/lib/requireNodeFloor.ts)
// with its own refusal code DB_UPGRADE_BAD_RUNTIME.
//
//   accepts: the script runs as the operator would run it (fixtures/dbUpgradeChild.ts through
//     spawnRailedChild, VITEST unset, a throwaway repo-like folder under the OS temp folder as its
//     working folder, a temp home) on the Node running this suite, with no arguments. The first check
//     after the runtime check is --backup-root, so the run stops right there: it refuses
//     DB_UPGRADE_NO_BACKUP_ROOT, never DB_UPGRADE_BAD_RUNTIME, and it loaded the floor helper.
//   refuses: the same run, with the child reporting Node 24.21.0 through process.versions.node (the
//     value the floor helper reads; fixtures/dbUpgradeOldNodeChild.ts), prints db-upgrade's refusal
//     line with DB_UPGRADE_BAD_RUNTIME and exits 1, and by then only the two floor modules and the inert
//     config module (with its named init errors) have run: the floor call is the first work, before any
//     other import runs and before runCli's config init (plan 27-19, D-08: the env loader module is gone;
//     .env loads in runCli, after the floor, as in app/main.ts). (Plan 26-10: the script is an ES module, so Node reads its whole import graph first; the
//     child's EVALUATED line says what ran.) (Plan 25-26: this replaced a read of the script's syntax tree, which the
//     AC-37 source-text gate, test/unit/sourceTextGate.test.ts, refuses.)

import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild } from '../rails/spawnRailedChild.ts';
import { isAtNodeFloor, nodeFloorRefusal } from '../../scripts/lib/nodeFloor.ts';
import { makeTempRepo } from './fixtures/tempRepo.ts';
import { must } from '../helpers/must.ts';

const CASE_TIMEOUT_MS = 240_000;
const CHILD_TIMEOUT_MS = 200_000;
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');
const OLD_NODE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeOldNodeChild.ts');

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

        const r = spawnRailedChild(process.execPath, [UPGRADE_CHILD], {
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
        const loaded = JSON.parse(must(line, 'the LOADED line').slice('LOADED '.length)) as string[];
        expect(loaded).toContain('scripts/db-upgrade.ts');
        expect(loaded).toContain('scripts/lib/nodeFloor.ts');
    });

    it('refuses an older Node with DB_UPGRADE_BAD_RUNTIME, and the floor call is the first work, before the config init', { timeout: CASE_TIMEOUT_MS }, () => {
        expect(nodeFloorRefusal('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }, '22.16.0')).toContain('DB_UPGRADE_BAD_RUNTIME');

        const repo = path.join(tempDir('csb-dbfloor-old-'), 'repo');
        fs.mkdirSync(repo);
        makeTempRepo(repo);
        const home = tempDir('csb-dbfloor-old-home-');

        const r = spawnRailedChild(process.execPath, [OLD_NODE_CHILD, '24.21.0'], {
            cwd: repo,
            withVitestEnv: false,
            envOverrides: { DB_PATH: path.join(repo, 'data', 'bot.db') },
            homeOverride: home,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        const out = `${r.stdout}\n${r.stderr}`;
        expect(out).not.toContain('FIXTURE_SETUP_ERROR');
        expect(r.status, out).toBe(1);
        expect(r.stderr.split(/\r?\n/)).toContain('db-upgrade: refused: DB_UPGRADE_BAD_RUNTIME: requires Node 26 or newer (.nvmrc); this is Node v24.21.0');
        expect(out).not.toContain('DB_UPGRADE_NO_BACKUP_ROOT');
        const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('LOADED '));
        expect(line, `the child printed its loaded modules:\n${out}`).toBeDefined();
        const loaded = JSON.parse(must(line, 'the LOADED line').slice('LOADED '.length)) as string[];
        expect(loaded).toContain('scripts/db-upgrade.ts');
        expect(loaded).toContain('scripts/lib/nodeFloor.ts');
        expect(loaded).toContain('src/config/loadEnv.ts');
        // Nothing but the two floor modules and the config module the script imports for its init (plan 27-19;
        // importing it loads nothing) ran before the refusal, not even the script's own body.
        const evaluatedLine = r.stdout.split(/\r?\n/).find((l) => l.startsWith('EVALUATED '));
        expect(evaluatedLine, `the child printed the modules that ran:\n${out}`).toBeDefined();
        const evaluated = JSON.parse(must(evaluatedLine, 'the EVALUATED line').slice('EVALUATED '.length)) as string[];
        const floor = ['scripts/lib/nodeFloor.ts', 'scripts/lib/requireNodeFloor.ts'];
        expect(evaluated).toEqual(expect.arrayContaining(floor));
        const envLoader = ['src/config/loadEnv.ts', 'src/config/initErrors.ts'];
        const others = evaluated.filter((m) => !floor.includes(m) && !envLoader.includes(m));
        expect(others, `modules that ran before the refusal:\n${out}`).toEqual([]);
    });
});
