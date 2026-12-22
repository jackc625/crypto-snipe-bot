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
// rename waits for the commit. The rename is made to fail the way this platform refuses one: on
// Windows (where the bot runs) a rename may not replace a read-only file (EPERM), so
// .bot-state.json.bak is made read-only; on Linux and macOS a rename needs write permission on the
// folder and ignores the target's mode (CI run 48146835710: the read-only target did not stop it), so
// the repo folder itself is made read-only for the run. The upgrade writes only under data/, the
// backup root, its temp home and the lock folder, so nothing else it does is refused. The review's
// other way, a .bot-state.json.bak directory, cannot reach the rename: backup-state.ts requires
// .bot-state.json.bak to be a file, so the backup refuses first (DB_UPGRADE_BACKUP_FAILED). A probe
// rename in a temp folder, blocked the same way, proves the rename really fails here before the
// script runs.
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
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { defaultLockDir } from '../../../src/infra/processLock.ts';
import { makeTempRepo } from '../../integration/fixtures/tempRepo.ts';
import { sentinelWalletAddress, withSentinelWalletMutex } from '../harness/sentinelWalletMutex.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { describeRun, expectRailedLoopbackOnly, newCaseId, outputLines, tempFolder } from './fixtures/childCase.ts';
import { must } from '../../helpers/must.ts';

// The script (one node child) plus backup-state.ts twice (build and verify, each a node child
// running git and tar): the times dbUpgrade.test.ts measured, with headroom.
const CHILD_TIMEOUT_MS = 200_000;
const TEST_TIMEOUT_MS = 240_000;
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');

const IS_WIN = process.platform === 'win32';

/** Make a rename onto `bak` in `dir` fail, this platform's way (see the header); returns the undo. */
function blockRename(dir: string, bak: string): () => void {
    if (IS_WIN) {
        fs.chmodSync(bak, 0o444);
        return () => {
            fs.chmodSync(bak, 0o644);
        };
    }
    fs.chmodSync(dir, 0o555);
    return () => {
        fs.chmodSync(dir, 0o755);
    };
}

/** True when blockRename really makes a rename fail on this machine (the condition this case needs), shown on a probe folder. */
function renameBlockedHere(root: string): boolean {
    const dir = path.join(root, 'rename-probe');
    fs.mkdirSync(dir);
    const from = path.join(dir, 'probe.json');
    const to = path.join(dir, 'probe.json.bak');
    fs.writeFileSync(from, '{}');
    fs.writeFileSync(to, 'x');
    const unblock = blockRename(dir, to);
    try {
        fs.renameSync(from, to);
        return false;
    } catch {
        return true;
    } finally {
        unblock();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

describe('AUD-SCRIPTS-016: db:upgrade and a legacy JSON rename that fails after the commit', () => {
    it(
        'a committed upgrade whose .bot-state.json cannot be renamed prints the upgraded line and a WARNING and exits 0',
        { timeout: TEST_TIMEOUT_MS },
        async (ctx) => {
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
            expect(renameBlockedHere(root), 'a rename can be made to fail on this machine (the case needs it)').toBe(true);
            const unblock = blockRename(repo, bak);

            let run: CliResult | undefined;
            const ledgerRunId = newCaseId('scripts016');
            try {
                await withSentinelWalletMutex(async () => {
                    try {
                        run = spawnRailedChild(process.execPath, [UPGRADE_CHILD, '--backup-root', backupRoot], {
                            cwd: repo,
                            withVitestEnv: false,
                            envOverrides: { DB_PATH: dbFile },
                            homeOverride: tempFolder('scripts-016-home'),
                            ledgerRunId,
                            timeoutMs: CHILD_TIMEOUT_MS,
                        });
                    } finally {
                        for (const f of [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`])
                            fs.rmSync(path.join(defaultLockDir(), f), { force: true });
                    }
                });
            } finally {
                unblock();
            }
            const r = must(run, 'run');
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
                expect(check.prepare('SELECT token, chain, action, status FROM trades').all(), 'the import committed').toEqual([
                    { token: '0xabc', chain: 'eth', action: 'buy', status: 'sold' },
                ]);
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
        },
    );
});
