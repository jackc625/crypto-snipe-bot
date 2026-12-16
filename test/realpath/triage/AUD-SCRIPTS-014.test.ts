// test/realpath/triage/AUD-SCRIPTS-014.test.ts
// Phase 24 plan 24-22 Task 5 (card OD-75, D-120): AUD-SCRIPTS-014 (24-REVIEW.md WR-56, S2).
//
// The finding: R9 (scripts/check-real-db-migration.ts runR9) is the one real-data proof of a schema
// step, but it does not run the sequence the operator's `npm run db:upgrade` runs
// (scripts/db-upgrade.ts: BEGIN EXCLUSIVE, migrateSchema, runLegacyDataUpgrade, COMMIT). runR9 calls
// migrateSchema alone, outside any transaction, so every step's db.transaction() runs as its own
// transaction rather than a SAVEPOINT inside one exclusive hold, and runLegacyDataUpgrade never runs:
// the trades rows stamped chain 'mainnet' are never rewritten to 'eth'. Nothing proves on real rows
// that the exact upgrade sequence keeps every row and the risk facts (with that chain remap).
//
// How: the reviewer's case on the real runR9, with a synthetic copy in a fake backup folder under
// the OS temp folder (allowTempRoot, the seam R9's own self-test uses): a database at user_version 7
// holding two trades rows stamped chain 'mainnet'. The migrate hook runs the real migrateSchema and
// records, on its first call, whether the connection is inside a transaction and, on its second call
// (R9's idempotence pass, after the first upgrade), how many 'mainnet' rows remain.
//   Correct:  the first migration runs inside the upgrade transaction (inTransaction true) and the
//             legacy rewrite has run before the second pass (0 'mainnet' rows).
//   Observed before the 24-22 fix: inTransaction false, 2 'mainnet' rows.
// Since the fix runR9 runs src/utils/dbUpgrade.ts runUpgradeTransaction, the function db:upgrade runs,
// and reads its pre-facts with the 'mainnet' rows folded into 'eth' (foldedPreFacts); the claim below
// is a fixedBug.
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9 } from '../../../scripts/check-real-db-migration.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { tempFolder } from './fixtures/childCase.ts';

/** A fake backup folder whose data/bot.db is at user_version 7 with two 'mainnet' trades rows (R9 self-test shape). */
function schema7BackupWithMainnetRows(): string {
    const folder = path.join(tempFolder('scripts-014'), 'backups', '2026-01-01');
    fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
    const db = new Database(path.join(folder, 'data', 'bot.db'));
    try {
        migrateSchema(db);
        const ins = db.prepare(
            "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES (?, ?, 'buy', ?, ?, ?, ?, 'uniswap-v2')",
        );
        ins.run('0xtoken1', 'mainnet', '0.01', '0xa1', 'pending', 1000);
        ins.run('0xtoken2', 'mainnet', '0.02', '0xa2', 'sold', 1100);
        ins.run('0xtoken3', 'eth', '0.03', '0xa3', 'pending', 1200);
        db.pragma('user_version = 7');
    } finally {
        db.close();
    }
    return folder;
}

describe('AUD-SCRIPTS-014: R9 and the db:upgrade sequence', () => {
    it("R9 runs the migration inside the upgrade transaction and rewrites the 'mainnet' rows, as db:upgrade does", (ctx) => {
        const folder = schema7BackupWithMainnetRows();
        let calls = 0;
        let firstInTransaction: boolean | null = null;
        let mainnetAtSecondPass: number | null = null;
        const report = runR9(
            folder,
            CURRENT_SCHEMA_VERSION,
            {
                allowTempRoot: true,
                verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }),
                migrate: (db) => {
                    calls += 1;
                    if (calls === 1) firstInTransaction = db.inTransaction;
                    if (calls === 2)
                        mainnetAtSecondPass = Number((db.prepare("SELECT COUNT(*) AS c FROM trades WHERE chain = 'mainnet'").get() as { c: number }).c);
                    migrateSchema(db);
                },
            },
            () => undefined,
        );
        // closes-finding: AUD-SCRIPTS-014
        fixedBug(ctx, 'AUD-SCRIPTS-014', {
            claim: 'r9-skips-db-upgrade-sequence',
            correct: { migrateInTransaction: true, mainnetRowsAtSecondPass: 0 },
            actual: { migrateInTransaction: firstInTransaction, mainnetRowsAtSecondPass: mainnetAtSecondPass },
        });
        // Correct-behavior details: the run passes with the rewrite counted, the risk facts equal once folded.
        expect(report.failures).toEqual([]);
        expect(report.result).toBe('pass');
        expect(report.legacy_mainnet_rows).toBe(2);
        expect(report.legacy_upgrade).toEqual({ mainnet_normalized: 2, json_imported: 0 });
    });
});
