// test/realpath/triage/AUD-SCRIPTS-016.test.ts
// Phase 24 plan 24-22 Task 5 (card OD-75, D-120): AUD-SCRIPTS-016 (24-REVIEW.md IN-54, S3).
//
// The finding: scripts/db-upgrade.ts renames an imported .bot-state.json to .bot-state.json.bak only
// after the upgrade has committed (finishLegacyJsonRename). If that rename throws (the file is locked,
// a OneDrive sync conflict), the top-level catch prints "db-upgrade: uncaught error: ..." and exits 2:
// the database HAS been upgraded, but the "upgraded X -> Y" line is never printed and the connection
// is never closed, so the operator may believe the upgrade failed and restore the backup.
//
// How: the reviewer's case, the real script in one railed child (test/integration/fixtures/
// dbUpgradeChild.ts through spawnRailedChild: VITEST unset, the sentinel env, DB_PATH the temp
// data/bot.db, a throwaway repo-like folder as its working folder, fixtures/tempRepo.ts), on a current
// database with an empty trades table and a legacy .bot-state.json, so the upgrade imports it and the
// rename waits for the commit. The rename is made to fail by a read-only .bot-state.json.bak: on
// Windows (where the bot runs) a rename may not replace a read-only file (EPERM). The review's other
// way, a .bot-state.json.bak directory, cannot reach the rename: backup-state.ts requires
// .bot-state.json.bak to be a file, so the backup refuses first (DB_UPGRADE_BACKUP_FAILED). A probe
// rename in the same temp folder proves the rename really fails here before the script runs.
// The script takes the machine-wide process lock of the sentinel wallet, so the case runs inside
// withSentinelWalletMutex and removes the sentinel lock file afterwards (as dbUpgrade.test.ts does).
//   Correct:  exit 0, the "upgraded 17 -> 17" line printed, and a WARNING that the file was imported
//             but could not be renamed.
//   Observed: exit 2 ("db-upgrade: uncaught error: EPERM ..."), no upgraded line, no warning, while
//             the import has committed.
// Since the 24-22 fix db-upgrade.ts catches the rename's error after the commit, prints the upgraded
// line and the WARNING, closes the connection and exits 0; the claim below is a fixedBug.
// The child runs with its own rail ledger, checked: rails started, loopback only, nothing denied.
//
// Nothing here touches the network, data/ or a real backup; every file is under the OS temp folder
// and removed after the test.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { defaultLockDir } from '../../../src/utils/processLock';
import { makeTempRepo } from '../../integration/fixtures/tempRepo';
import { sentinelWalletAddress, withSentinelWalletMutex } from '../harness/sentinelWalletMutex';
import { fixedBug } from '../harness/fixedBug';
import { describeRun, expectRailedLoopbackOnly, newCaseId, outputLines, tempFolder, TS_NODE_BIN } from './fixtures/childCase';

// The script (one ts-node child) plus backup-state.ts twice (build and verify, each a ts-node child
// running git and tar): the times dbUpgrade.test.ts measured, with headroom.
const CHILD_TIMEOUT_MS = 200_000;
const TEST_TIMEOUT_MS = 240_000;
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');

/** True when renaming a file onto a read-only file fails in `dir` (the condition this case needs). */
function renameOntoReadOnlyFails(dir: string): boolean {
    const from = path.join(dir, 'probe.json');
    const to = path.join(dir, 'probe.json.bak');
    fs.writeFileSync(from, '{}');
    fs.writeFileSync(to, 'x');
    fs.chmodSync(to, 0o444);
    try {
        fs.renameSync(from, to);
        return false;
    } catch {
        return true;
    } finally {
        fs.chmodSync(to, 0o644);
        fs.rmSync(from, { force: true });
        fs.rmSync(to, { force: true });
    }
}

describe('AUD-SCRIPTS-016: db:upgrade and a legacy JSON rename that fails after the commit', () => {
    it('a committed upgrade whose .bot-state.json cannot be renamed prints the upgraded line and a WARNING and exits 0', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const root = tempFolder('scripts-016');
        const repo = path.join(root, 'repo');
        const backupRoot = path.join(root, 'backups');
        fs.mkdirSync(repo);
        fs.mkdirSync(backupRoot);
        makeTempRepo(repo);
        const dbFile = path.join(repo, 'data', 'bot.db');
        const setup = new Database(dbFile);
        try {
            setup.pragma('journal_mode = WAL');
            migrateSchema(setup);
            setup.pragma('wal_checkpoint(TRUNCATE)');
        } finally {
            setup.close();
        }
        for (const s of ['-wal', '-shm']) fs.rmSync(`${dbFile}${s}`, { force: true });
        const json = path.join(repo, '.bot-state.json');
        fs.writeFileSync(json, JSON.stringify({ sniped: { '0xAbC': { txHash: '0x01', timestamp: 1700000000000, status: 'sold' } } }));
        const bak = path.join(repo, '.bot-state.json.bak');
        expect(renameOntoReadOnlyFails(root), 'a rename onto a read-only file fails on this machine (the case needs it)').toBe(true);
        fs.chmodSync(bak, 0o444);

        let run: CliResult | undefined;
        const ledgerRunId = newCaseId('scripts016');
        try {
            await withSentinelWalletMutex(async () => {
                try {
                    run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', UPGRADE_CHILD, '--backup-root', backupRoot], {
                        cwd: repo,
                        withVitestEnv: false,
                        envOverrides: { DB_PATH: dbFile },
                        homeOverride: tempFolder('scripts-016-home'),
                        ledgerRunId,
                        timeoutMs: CHILD_TIMEOUT_MS,
                    });
                } finally {
                    for (const f of [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`]) fs.rmSync(path.join(defaultLockDir(), f), { force: true });
                }
            });
        } finally {
            fs.chmodSync(bak, 0o644);
        }
        const r = run!;
        onTestFailed(() => {
            console.error(`[AUD-SCRIPTS-016] ${describeRun(r)}`);
        });
        const out = `${r.stdout}\n${r.stderr}`;
        expect(out).not.toContain('FIXTURE_SETUP_ERROR');
        expectRailedLoopbackOnly(ledgerRunId);
        // The path check: the backup was taken and verified, and the import committed (the rows are
        // in the database) while the JSON file is still there, not renamed.
        expect(out, 'the backup step ran').toMatch(/^backup: .+ \(verified\)$/m);
        const check = new Database(dbFile, { readonly: true });
        try {
            expect(check.prepare('SELECT token, chain, action, status FROM trades').all(), 'the import committed').toEqual([{ token: '0xabc', chain: 'eth', action: 'buy', status: 'sold' }]);
        } finally {
            check.close();
        }
        expect(fs.existsSync(json), 'the JSON file was not renamed').toBe(true);
        const lines = outputLines(r);
        // closes-finding: AUD-SCRIPTS-016
        fixedBug(ctx, 'AUD-SCRIPTS-016', {
            claim: 'post-commit-rename-failure-exits-2',
            correct: { exit: 0, upgradedLine: true, renameWarning: true },
            actual: {
                exit: r.status,
                upgradedLine: lines.some((l) => l.startsWith(`upgraded ${CURRENT_SCHEMA_VERSION} → ${CURRENT_SCHEMA_VERSION}`)),
                renameWarning: lines.some((l) => l.includes('WARNING: .bot-state.json was imported but could not be renamed')),
            },
        });
        // Correct-behavior details: no "uncaught error", and the upgraded line says the file was not renamed.
        expect(out).not.toContain('db-upgrade: uncaught error');
        expect(lines.some((l) => l.includes('imported 1 row(s) from .bot-state.json (NOT renamed, see the warning)'))).toBe(true);
    });
});
