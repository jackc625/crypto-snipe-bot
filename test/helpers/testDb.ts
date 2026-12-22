// test/helpers/testDb.ts
// Test databases built by the production migration, never by hand-written DDL.
//
// - createTestDb: a fresh in-memory database at the current schema version (migrateSchema).
// - createTestDbAtVersion: a database at an older schema version, built by the real migration steps 1..N (the shape
//   an older bot left behind), for a migration test to seed rows in that shape, run the real upgrade on and then
//   open the bot's own database module on (openBotDbOn). Phase 28 plan 28-29 (AUD-TESTU-019) added it with
//   makeTestDbDir, removeTestDbDir and openBotDbOn, so the migration tests carry no replica of the steps.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../src/infra/db/dbSchema.ts';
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
} from '../../src/infra/db/dbSchema.steps.ts';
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
} from '../../src/infra/db/dbSchema.steps.later.ts';
import { initForTest } from '../rails/initSetup.ts';

type DbModule = typeof import('../../src/infra/db/index.ts');

/** The production migration's steps, in order: step n brings the database to version n (migrateSchema runs them). */
const STEPS: ReadonlyArray<(db: Database.Database) => void> = [
    migrateToVersion1,
    migrateToVersion2,
    migrateToVersion3,
    migrateToVersion4,
    migrateToVersion5,
    migrateToVersion6,
    migrateToVersion7,
    migrateToVersion8,
    migrateToVersion9,
    migrateToVersion10,
    migrateToVersion11,
    migrateToVersion12,
    migrateToVersion13,
    migrateToVersion14,
    migrateToVersion15,
    migrateToVersion16,
    migrateToVersion17,
    migrateToVersion18,
];

/**
 * Create a fresh in-memory SQLite database with the full production schema.
 * Each call returns an isolated DB instance -- no cross-test contamination.
 *
 * The schema is built by the real migrations (migrateSchema in src/infra/db/dbSchema.ts, the same
 * function the bot's database module and npm run db:upgrade run), never by hand, so it is the production schema:
 * every table, column, index and default, and user_version equals CURRENT_SCHEMA_VERSION. Phase 23 plan 23-03
 * (CHAR-05, AC-07) replaced the hand-written version 4 schema this helper used to create (AUD-TESTI-001, RC-28).
 */
export function createTestDb(): Database.Database {
    const db = new Database(':memory:');

    // Match production pragmas (WAL is issued for parity but :memory: uses journal_mode=memory)
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('busy_timeout = 5000');

    migrateSchema(db);

    return db;
}

/**
 * A database (in memory, or the file `file`) at schema `version`, built by the real migration steps 1..version in
 * one transaction, as migrateSchema runs them: the database an older bot left behind. Version 0 is an empty file.
 */
export function createTestDbAtVersion(version: number, file = ':memory:'): Database.Database {
    if (STEPS.length !== CURRENT_SCHEMA_VERSION) {
        throw new Error(`test/helpers/testDb.ts: STEPS holds ${STEPS.length} steps but the schema is at ${CURRENT_SCHEMA_VERSION}; list the new step`);
    }
    if (!Number.isInteger(version) || version < 0 || version > CURRENT_SCHEMA_VERSION) throw new Error(`createTestDbAtVersion: no schema version ${version}`);
    const db = new Database(file);
    db.transaction(() => {
        for (const step of STEPS.slice(0, version)) step(db);
    })();
    return db;
}

/** A new empty temporary folder for a test's database file; also the folder the upgrade looks in for legacy files (none). */
export function makeTestDbDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-snipe-bot-migration-'));
}

/** Remove a folder made by makeTestDbDir (after every connection to its database is closed). */
export function removeTestDbDir(dir: string): void {
    fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * The bot's own database module opened on the database file `file`, as the entry opens it: DB_PATH (through
 * vi.stubEnv; the caller unstubs it) on a fresh module graph (vi.resetModules), then the explicit inits. The file
 * must already be at the current schema version (the bot refuses an older one). The caller closes it (closeDb).
 */
export async function openBotDbOn(file: string): Promise<DbModule> {
    vi.stubEnv('DB_PATH', file);
    vi.resetModules();
    const mod = await import('../../src/infra/db/index.ts');
    await initForTest();
    return mod;
}
