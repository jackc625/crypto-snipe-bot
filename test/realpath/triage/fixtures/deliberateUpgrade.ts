// test/realpath/triage/fixtures/deliberateUpgrade.ts
// Phase 24 plan 24-14 Task 5 (AUD-DB-006, OD-74, D-54): what `npm run db:upgrade` does to a database,
// for a real-path test that leaves its harness database as an older build left it and then
// restarts. From 24-14 on a start refuses an older database (DB_REFUSED_OLDER_SCHEMA) and one holding
// legacy data (DB_REFUSED_PENDING_UPGRADE) instead of migrating it at load, so such a test runs the
// deliberate upgrade first, on its own connection to the same temp file, as the script does (the
// script also takes and verifies a backup and holds the process lock and an exclusive transaction;
// those are tested in test/integration/dbUpgrade.test.ts). The schema steps and the legacy data
// upgrade are the same functions the script runs (src/utils/dbSchema.ts).

import Database from 'better-sqlite3';
import { migrateSchema, runLegacyDataUpgrade } from '../../../../src/infra/db/dbSchema.ts';

/** Run migrateSchema and runLegacyDataUpgrade on a fresh connection to `file` (a harness temp database). */
export function runDeliberateUpgrade(file: string, cwd: string = process.cwd()): void {
    const upgrade = new Database(file, { fileMustExist: true });
    try {
        migrateSchema(upgrade);
        runLegacyDataUpgrade(upgrade, cwd);
    } finally {
        upgrade.close();
    }
}
