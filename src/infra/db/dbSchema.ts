// src/utils/dbSchema.ts
//
// Phase 22 plan 22-09 (D-24, operator-accepted NAC-06 judgment call): the bot's schema and its
// migrations, in one module shared by src/utils/db.ts and scripts/db-init.ts. The function
// below was moved out of db.ts unchanged except its signature line; the mechanical
// byte-identity check against the audit base lives in the plan (22-09 Task 2) and 22-29
// re-reviews it. Do not edit a moved line here without a schema-version decision.
import Database from 'better-sqlite3';
import {
    migrateToVersion1,
    migrateToVersion2,
    migrateToVersion3,
    migrateToVersion4,
    migrateToVersion5,
    migrateToVersion6,
    migrateToVersion7,
    migrateToVersion8,
    migrateToVersion9,
} from './dbSchema.steps.ts';
import {
    migrateToVersion10,
    migrateToVersion11,
    migrateToVersion12,
    migrateToVersion13,
    migrateToVersion14,
    migrateToVersion15,
    migrateToVersion16,
    migrateToVersion17,
    migrateToVersion18,
} from './dbSchema.steps.later.ts';
export { pendingLegacyItems, runLegacyDataUpgrade, finishLegacyJsonRename, normalizeLegacyMainnetRowsOn } from './legacyDataUpgrade.ts';
export type { LegacyUpgradeResult } from './legacyDataUpgrade.ts';

export const CURRENT_SCHEMA_VERSION = 18;

/**
 * Brings the database to CURRENT_SCHEMA_VERSION. Plan 24-23 Task 1 (AUD-DB-031, 24-REVIEW.md WR-32):
 * every step runs inside ONE transaction (a SAVEPOINT when the caller already holds one, as
 * npm run db:upgrade's BEGIN EXCLUSIVE does), so a step that fails rolls back every step before it
 * together with user_version: a re-run starts from the same version as the failed run and never
 * repeats a committed step (step 10's wei conversion has no guard of its own against a second run).
 * Each step also stamps its own version as its last statement.
 */
export function migrateSchema(db: Database.Database): void {
    db.transaction(() => {
        migrateSchemaSteps(db);
    })();
}

function migrateSchemaSteps(db: Database.Database): void {
    const version = db.pragma('user_version', { simple: true }) as number;

    if (version < 1) {
        migrateToVersion1(db);
    }

    if (version < 2) {
        migrateToVersion2(db);
    }

    if (version < 3) {
        migrateToVersion3(db);
    }

    if (version < 4) {
        migrateToVersion4(db);
    }

    if (version < 5) {
        migrateToVersion5(db);
    }

    if (version < 6) {
        migrateToVersion6(db);
    }

    if (version < 7) {
        migrateToVersion7(db);
    }

    if (version < 8) {
        migrateToVersion8(db);
    }

    if (version < 9) {
        migrateToVersion9(db);
    }

    if (version < 10) {
        migrateToVersion10(db);
    }

    if (version < 11) {
        migrateToVersion11(db);
    }

    if (version < 12) {
        migrateToVersion12(db);
    }

    if (version < 13) {
        migrateToVersion13(db);
    }

    if (version < 14) {
        migrateToVersion14(db);
    }

    if (version < 15) {
        migrateToVersion15(db);
    }

    if (version < 16) {
        migrateToVersion16(db);
    }

    if (version < 17) {
        migrateToVersion17(db);
    }

    if (version < 18) {
        migrateToVersion18(db);
    }

    // Plan 24-14 Task 5 (AUD-DB-006, OD-74, D-54): written only when it changes, so a run on a database
    // already at the current version commits nothing.
    if ((db.pragma('user_version', { simple: true }) as number) !== CURRENT_SCHEMA_VERSION) {
        db.pragma(`user_version = ${CURRENT_SCHEMA_VERSION}`);
    }
}
