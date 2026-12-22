// test/realpath/triage/AUD-DB-034.test.ts
// Phase 24 plan 24-23 Task 2 (card OD-59, D-120): AUD-DB-034 (24-REVIEW.md IN-26, S3).
//
// The finding: D-08 says the existing database takes the configured wallet as its owner at migration.
// Schema step 8 creates db_meta with owner_wallet NULL, and npm run db:upgrade (scripts/db-upgrade.ts),
// which already knows the wallet (it takes the bot's process lock with walletAddress()), leaves it
// NULL: the owner is claimed only at the first bot start (src/utils/db.ts claimOrCheckDbOwner). If any
// other wallet's bot starts first on the upgraded database, it claims it and the operator's wallet is
// refused.
//
// How: the reviewer's case, the real script in one railed child (test/integration/fixtures/
// dbUpgradeChild.ts through spawnRailedChild: VITEST unset, the sentinel env, DB_PATH the temp
// data/bot.db, a throwaway repo-like folder as its working folder, fixtures/tempRepo.ts), on a database
// at schema 7 (the R9 self-test shape: the current tables with user_version set back to 7, db_meta's
// owner NULL). The script takes the machine-wide process lock of the sentinel wallet, so the case runs
// inside withSentinelWalletMutex and removes the sentinel lock file afterwards (as dbUpgrade.test.ts
// does).
//   Correct:  exit 0 and db_meta.owner_wallet = the sentinel wallet's address, lower-cased.
//   Observed before the 24-23 fix: exit 0 and owner_wallet NULL.
// Since the fix, db-upgrade.ts passes its wallet to runUpgradeTransaction, which claims an unclaimed
// owner inside the upgrade transaction; the claim below is a fixedBug.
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

describe('AUD-DB-034: db:upgrade and the database owner', () => {
    it("claims the configured wallet as the database's owner inside the upgrade", { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const root = tempFolder('db-034');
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
            setup.pragma('user_version = 7');
            setup.pragma('wal_checkpoint(TRUNCATE)');
        } finally {
            setup.close();
        }
        for (const s of ['-wal', '-shm']) fs.rmSync(`${dbFile}${s}`, { force: true });

        let run: CliResult | undefined;
        const ledgerRunId = newCaseId('db034');
        await withSentinelWalletMutex(async () => {
            try {
                run = spawnRailedChild(process.execPath, [UPGRADE_CHILD, '--backup-root', backupRoot], {
                    cwd: repo,
                    withVitestEnv: false,
                    envOverrides: { DB_PATH: dbFile },
                    homeOverride: tempFolder('db-034-home'),
                    ledgerRunId,
                    timeoutMs: CHILD_TIMEOUT_MS,
                });
            } finally {
                for (const f of [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`])
                    fs.rmSync(path.join(defaultLockDir(), f), { force: true });
            }
        });
        const r = must(run, 'run');
        onTestFailed(() => {
            console.error(`[AUD-DB-034] ${describeRun(r)}`);
        });
        const out = `${r.stdout}\n${r.stderr}`;
        expect(out).not.toContain('FIXTURE_SETUP_ERROR');
        expectRailedLoopbackOnly(ledgerRunId);
        // The path check: the backup was taken and verified and the upgrade from 7 committed.
        expect(out, 'the backup step ran').toMatch(/^backup: .+ \(verified\)$/m);
        expect(
            outputLines(r).some((l) => l.startsWith(`upgraded 7 → ${CURRENT_SCHEMA_VERSION}`)),
            `the upgraded line:\n${out}`,
        ).toBe(true);
        const check = new Database(dbFile, { readonly: true });
        let owner: string | null;
        try {
            expect(check.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
            owner = (check.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null }).owner_wallet;
        } finally {
            check.close();
        }
        // closes-finding: AUD-DB-034
        fixedBug(ctx, 'AUD-DB-034', {
            claim: 'owner-not-claimed-at-upgrade',
            correct: { exit: 0, owner: sentinelWalletAddress().toLowerCase() },
            actual: { exit: r.status, owner },
        });
    });
});
