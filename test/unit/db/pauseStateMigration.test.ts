// test/unit/db/pauseStateMigration.test.ts
// Phase 20 / Plan 20-01 — Wave 1 implementation. Behavior contracts defined in plan 20-00.
//
// Covers schema migration v5→v6:
//   1. New pause_state table (single-row pattern, CHECK(id=1), 5 columns):
//        id INTEGER PRIMARY KEY CHECK(id=1),
//        paused INTEGER NOT NULL DEFAULT 0,
//        paused_at INTEGER,
//        paused_by TEXT,   -- 'dashboard' / 'cli' / 'preflight' / 'manual'
//        reason TEXT
//   2. Seed row inserted with paused=0 (so reads always return a row, never null).
//   3. ALTER TABLE adds antirug_dry_run_started INTEGER to existing chain_state
//      (per D-ANTIRUG-LIVE-GATE-CODE; atomic with pause_state add per
//      D-PAUSE-STORAGE planner discretion within "additive only, existing tables unchanged").
//   4. Idempotent re-run: migrating a second time must NOT raise
//      `duplicate column name: antirug_dry_run_started` or
//      `table pause_state already exists`.
//   5. 5 prepared statements (getPauseState/setPauseState/clearPauseState/
//      setAntirugDryRunStarted/getAntirugDryRunStarted) round-trip correctly.
//
// Phase 28 plan 28-29 (AUD-TESTU-019): no replica of the migration. Each case builds a version 5 database with the
// real migration steps 1..5 (test/helpers/testDb.ts) and runs the real upgrade (runUpgradeTransaction, the body of
// npm run db:upgrade) to the current version; the round trips run the bot's own five statements through its
// database module opened on the upgraded file.

import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { runUpgradeTransaction } from '../../../src/infra/db/dbUpgrade.ts';
import { createTestDbAtVersion, makeTestDbDir, openBotDbOn, removeTestDbDir } from '../../helpers/testDb.ts';
import { must } from '../../helpers/must.ts';

type DbModule = typeof import('../../../src/infra/db/index.ts');

describe('Phase 20 — Schema v5→v6 pause_state + chain_state.antirug_dry_run_started migration', () => {
    let dir: string;
    let file: string;
    let db: Database.Database;
    let bot: DbModule | null;

    beforeEach(() => {
        dir = makeTestDbDir();
        file = path.join(dir, 'bot.db');
        db = createTestDbAtVersion(5, file);
        bot = null;
    });

    afterEach(() => {
        if (db.open) db.close();
        bot?.closeDb();
        vi.unstubAllEnvs();
        removeTestDbDir(dir);
    });

    /** The real upgrade (npm run db:upgrade's sequence) on the seeded database. */
    function upgrade(): { from: number; to: number } {
        const { from, to } = runUpgradeTransaction(db, dir);
        return { from, to };
    }

    // -----------------------------------------------------------------------
    // Migration mechanics — a v5 database upgraded by the real migration.
    // -----------------------------------------------------------------------

    describe('migration mechanics', () => {
        it('Test 1: the real upgrade takes a v5-seeded DB to the current version, which the bot reports', async () => {
            expect(db.pragma('user_version', { simple: true })).toBe(5);
            expect(upgrade()).toEqual({ from: 5, to: CURRENT_SCHEMA_VERSION });
            expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
            db.close();

            const opened = (bot = await openBotDbOn(file));
            expect(opened.requireDb().pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
        });

        it('Test 2: pause_state table exists with 5 columns (id, paused, paused_at, paused_by, reason) AND CHECK(id=1) is enforced (INSERT id=2 throws)', () => {
            upgrade();

            const cols = db.prepare("PRAGMA table_info('pause_state')").all() as Array<{ name: string }>;
            expect(cols.map((c) => c.name)).toEqual(['id', 'paused', 'paused_at', 'paused_by', 'reason']);

            // CHECK(id=1): inserting id=2 must throw
            expect(() => {
                db.prepare(`INSERT INTO pause_state (id, paused, paused_at, paused_by, reason) VALUES (2, 0, NULL, NULL, NULL)`).run();
            }).toThrow(/CHECK constraint failed|constraint/i);
        });

        it('Test 3: pause_state seed row exists with paused=0, paused_at=NULL, paused_by=NULL, reason=NULL after migration', () => {
            upgrade();
            const rows = db.prepare(`SELECT * FROM pause_state`).all() as Array<Record<string, unknown>>;
            expect(rows).toEqual([{ id: 1, paused: 0, paused_at: null, paused_by: null, reason: null }]);
        });

        it('Test 4: chain_state has 4 columns including antirug_dry_run_started (PRAGMA table_info)', () => {
            upgrade();
            const cols = db.prepare("PRAGMA table_info('chain_state')").all() as Array<{ name: string; type: string }>;
            const colNames = cols.map((c) => c.name);
            expect(colNames).toContain('chain');
            expect(colNames).toContain('last_seen_block');
            expect(colNames).toContain('last_updated_ts');
            expect(colNames).toContain('antirug_dry_run_started');
            expect(cols.length).toBe(4);
        });

        it('Test 5: re-running migration on an already-migrated DB is no-op (no duplicate-column error, no double-seed-insert)', () => {
            upgrade();

            // Re-run — should not throw
            expect(() => {
                migrateSchema(db);
            }).not.toThrow();

            // Still exactly one seed row
            const count = db.prepare(`SELECT COUNT(*) as c FROM pause_state`).get() as { c: number };
            expect(count.c).toBe(1);

            // Still exactly one antirug_dry_run_started column
            const cols = db.prepare("PRAGMA table_info('chain_state')").all() as Array<{ name: string }>;
            expect(cols.filter((c) => c.name === 'antirug_dry_run_started').length).toBe(1);
        });
    });

    // -----------------------------------------------------------------------
    // Prepared statement round-trip — the bot's own statements, through its database module opened on the
    // upgraded file.
    // -----------------------------------------------------------------------

    describe('prepared statement round-trip', () => {
        let opened: DbModule;

        beforeEach(async () => {
            upgrade();
            db.close();
            opened = bot = await openBotDbOn(file);
        });

        /** The pause_state row as stored. */
        function pauseRow(): Record<string, unknown> {
            return opened.requireDb().prepare(`SELECT * FROM pause_state WHERE id = 1`).get() as Record<string, unknown>;
        }

        it('Test 6: setPauseState writes a row (paused=1, paused_at=ts, paused_by, reason)', () => {
            const ts = 1700000123;
            opened.setPauseState.run(ts, 'manual', 'test');

            const row = pauseRow();
            expect(row.paused).toBe(1);
            expect(row.paused_at).toBe(ts);
            expect(row.paused_by).toBe('manual');
            expect(row.reason).toBe('test');
        });

        it('Test 7: getPauseState returns the row written by setPauseState', () => {
            const ts = 1700000200;
            opened.setPauseState.run(ts, 'cli', 'op-pause');
            const row = opened.getPauseState.get() as Record<string, unknown>;
            expect(row.paused).toBe(1);
            expect(row.paused_at).toBe(ts);
            expect(row.paused_by).toBe('cli');
            expect(row.reason).toBe('op-pause');
        });

        it('Test 8: clearPauseState resets paused=0 + NULL audit columns', () => {
            opened.setPauseState.run(1700000400, 'dashboard', 'manual op');
            opened.clearPauseState.run();

            const row = pauseRow();
            expect(row.paused).toBe(0);
            expect(row.paused_at).toBeNull();
            expect(row.paused_by).toBeNull();
            expect(row.reason).toBeNull();
        });

        it('Test 9: setAntirugDryRunStarted is idempotent — only first call per chain records timestamp; subsequent calls leave column unchanged (COALESCE semantics)', () => {
            // First call: records ts1
            const ts1 = 1700000000;
            opened.setAntirugDryRunStarted.run('eth', ts1, ts1);
            let row = opened.getAntirugDryRunStarted.get('eth') as Record<string, unknown>;
            expect(row.antirug_dry_run_started).toBe(ts1);

            // Second call: COALESCE keeps original ts1
            const ts2 = 1700000999;
            opened.setAntirugDryRunStarted.run('eth', ts2, ts2);
            row = opened.getAntirugDryRunStarted.get('eth') as Record<string, unknown>;
            expect(row.antirug_dry_run_started).toBe(ts1);
        });

        it('Test 10: getAntirugDryRunStarted returns NULL/undefined for chain that has never started; returns the recorded ts after setAntirugDryRunStarted fires', () => {
            // Chain has no row at all
            expect(opened.getAntirugDryRunStarted.get('bsc')).toBeUndefined();

            // Now fire setAntirugDryRunStarted for bsc — row appears with the recorded ts
            const ts = 1700001000;
            opened.setAntirugDryRunStarted.run('bsc', ts, ts);
            const row = must(opened.getAntirugDryRunStarted.get('bsc') as Record<string, unknown> | undefined, 'the bsc chain_state row');
            expect(row.antirug_dry_run_started).toBe(ts);
        });
    });
});
