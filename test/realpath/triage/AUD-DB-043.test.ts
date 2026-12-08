// test/realpath/triage/AUD-DB-043.test.ts
// Phase 24 plan 24-31 Task 2 (card OD-74, ruling D-54): AUD-DB-043 (24-REVIEW.md IN-76).
//
// The finding: the owner claim inside the upgrade (src/utils/dbUpgrade.ts runUpgradeTransaction,
// `UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL`) writes nothing when the
// database already belongs to another wallet or db_meta has no row, and its outcome is never read back:
// npm run db:upgrade (scripts/db-upgrade.ts) still prints "upgraded", and the operator learns only at
// the bot's start (DB_REFUSED_OTHER_WALLET or DB_REFUSED_NO_OWNER_RECORD).
//
// How: the reviewer's case, the real script in one railed child (test/integration/fixtures/
// dbUpgradeChild.ts through spawnRailedChild: VITEST unset, the sentinel env, DB_PATH the temp
// data/bot.db, a throwaway repo-like folder as its working folder, fixtures/tempRepo.ts, a temp home),
// on a database at schema 7 (the current tables with user_version set back to 7) whose db_meta row is
// already claimed by another wallet. The script takes the machine-wide process lock of the sentinel
// wallet, so the case runs inside withSentinelWalletMutex and removes the sentinel lock file afterwards
// (as dbUpgrade.test.ts does).
//   Correct:  refused DB_REFUSED_OTHER_WALLET naming both wallets, exit 1, no "upgraded" line, the
//             upgrade rolled back (user_version still 7, the owner unchanged).
//   Observed: exit 0, the "upgraded 7 -> 18" line, the database upgraded and still owned by the other
//             wallet.
// Fixed by plan 24-31 Task 2: runUpgradeTransaction reads the owner back inside the transaction and
// throws UpgradeOwnerError (DB_REFUSED_OTHER_WALLET naming both wallets, or DB_REFUSED_NO_OWNER_RECORD),
// which rolls the upgrade back and which db:upgrade refuses with; the summary line names the owner
// (claimed | already). The claim below is a fixedBug.
// The child runs with its own rail ledger, checked: rails started, loopback only, nothing denied.
//
// Nothing here touches the network, data/ or a real backup; every file is under the OS temp folder
// and removed after the test.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { migrateSchema } from '../../../src/utils/dbSchema';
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
/** The other wallet that already owns the database (never the sentinel wallet). */
const OTHER_WALLET = '0x4444444444444444444444444444444444444444';

describe('AUD-DB-043: db:upgrade and a database another wallet owns', () => {
    it('refuses the upgrade of a database another wallet owns, naming both wallets, and rolls it back', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const root = tempFolder('db-043');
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
            setup.prepare('UPDATE db_meta SET owner_wallet = ? WHERE id = 1').run(OTHER_WALLET);
            setup.pragma('user_version = 7');
            setup.pragma('wal_checkpoint(TRUNCATE)');
        } finally {
            setup.close();
        }
        for (const s of ['-wal', '-shm']) fs.rmSync(`${dbFile}${s}`, { force: true });

        let run: CliResult | undefined;
        const ledgerRunId = newCaseId('db043');
        await withSentinelWalletMutex(async () => {
            try {
                run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', UPGRADE_CHILD, '--backup-root', backupRoot], {
                    cwd: repo,
                    withVitestEnv: false,
                    envOverrides: { DB_PATH: dbFile },
                    homeOverride: tempFolder('db-043-home'),
                    ledgerRunId,
                    timeoutMs: CHILD_TIMEOUT_MS,
                });
            } finally {
                for (const f of [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`]) fs.rmSync(path.join(defaultLockDir(), f), { force: true });
            }
        });
        const r = run!;
        onTestFailed(() => {
            console.error(`[AUD-DB-043] ${describeRun(r)}`);
        });
        const out = `${r.stdout}\n${r.stderr}`;
        expect(out).not.toContain('FIXTURE_SETUP_ERROR');
        expectRailedLoopbackOnly(ledgerRunId);
        // The path check: the backup was taken and verified, so the run reached the upgrade transaction.
        expect(out, 'the backup step ran').toMatch(/^backup: .+ \(verified\)$/m);
        const lines = outputLines(r);
        const refusal = lines.find((l) => l.startsWith('db-upgrade: refused: '));
        const check = new Database(dbFile, { readonly: true });
        let userVersion: number;
        let owner: string | null;
        try {
            userVersion = Number(check.pragma('user_version', { simple: true }));
            owner = (check.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null }).owner_wallet;
        } finally {
            check.close();
        }
        // closes-finding: AUD-DB-043
        fixedBug(ctx, 'AUD-DB-043', {
            claim: 'other-wallet-database-reported-upgraded',
            correct: { exit: 1, refusedNamingBothWallets: true, upgradedLine: false, userVersion: 7, owner: OTHER_WALLET },
            actual: {
                exit: r.status,
                refusedNamingBothWallets: refusal !== undefined && refusal.includes('DB_REFUSED_OTHER_WALLET') && refusal.includes(OTHER_WALLET) && refusal.includes(sentinelWalletAddress().toLowerCase()),
                upgradedLine: lines.some((l) => l.startsWith('upgraded 7 → ')),
                userVersion,
                owner,
            },
        });
    });
});
