// test/realpath/triage/AUD-SCRIPTS-025.test.ts
// Phase 24 plan 24-31 Task 2 (card OD-74, ruling D-54): AUD-SCRIPTS-025 (24-REVIEW.md IN-87).
//
// The finding: npm run db:upgrade passes its wallet to runUpgradeTransaction (ownerWallet), so the
// owner claim runs inside the upgrade and the database it leaves has one db_meta row claimed by that
// wallet. R9 (scripts/check-real-db-migration.ts runR9) says it runs "db:upgrade's own sequence" but
// passes no ownerWallet, so the claim never runs on the real copy, and entry 8 even requires the row to
// stay unclaimed: the db_meta R9 proves is one the real upgrade never leaves.
//
// How: the reviewer's case on the real runR9 (the R9 self-test's shape: a fake backup folder under the
// OS temp folder, allowTempRoot and a verifyBackup that reports the fixture verified), on a copy at
// user_version 7 (the operator's baseline version) with db_meta unclaimed. R9's older-build refusal
// check (assertOpenable) runs on the migrated copy after the upgrade; the hook here reads db_meta from
// the copy, read-only, and then calls the real assertDbOpenable unchanged (it observes, it replaces
// nothing).
//   Correct:  after R9's upgrade db_meta holds one row claimed by a wallet (as db:upgrade leaves it), and
//             R9 passes.
//   Observed: db_meta holds one unclaimed row, and R9 passes.
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9 } from '../../../scripts/check-real-db-migration';
import { assertDbOpenable } from '../../../src/utils/dbPath';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { knownBug } from '../harness/knownBug';
import { tempFolder } from './fixtures/childCase';

describe('AUD-SCRIPTS-025: R9 and the owner claim db:upgrade makes', () => {
    it("R9's upgrade leaves db_meta claimed by a wallet, as db:upgrade's does", (ctx) => {
        const folder = path.join(tempFolder('scripts-025'), 'backups', '2026-01-01');
        fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
        const db = new Database(path.join(folder, 'data', 'bot.db'));
        try {
            migrateSchema(db);
            db.pragma('user_version = 7');
        } finally {
            db.close();
        }
        let dbMeta: unknown[] | null = null;
        const report = runR9(
            folder,
            CURRENT_SCHEMA_VERSION,
            {
                allowTempRoot: true,
                verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }),
                assertOpenable: (copy, probe, opts) => {
                    const ro = new Database(copy, { readonly: true, fileMustExist: true });
                    try {
                        dbMeta = ro.prepare('SELECT id, owner_wallet FROM db_meta ORDER BY rowid').all();
                    } finally {
                        ro.close();
                    }
                    assertDbOpenable(copy, probe, opts);
                },
            },
            () => undefined,
        );
        expect(dbMeta, 'the hook read db_meta from the migrated copy').not.toBeNull();
        const rows = dbMeta as unknown as Array<{ id: number; owner_wallet: string | null }>;
        knownBug(ctx, 'AUD-SCRIPTS-025', {
            claim: 'r9-db-meta-differs-from-db-upgrade',
            correct: { rows: 1, ownerClaimed: true, result: 'pass' },
            observed: { rows: 1, ownerClaimed: false, result: 'pass' },
            actual: { rows: rows.length, ownerClaimed: rows.length === 1 && typeof rows[0].owner_wallet === 'string' && /^0x[0-9a-f]{40}$/.test(rows[0].owner_wallet), result: report.result },
            expectedPlain: "R9 runs db:upgrade's owner claim with a fixture wallet, so the db_meta it proves is the one the real upgrade leaves (one row, claimed).",
            actualPlain: 'R9 passes no wallet: the claim never runs on the copy, and entry 8 requires the row to stay unclaimed.',
        });
    });
});
