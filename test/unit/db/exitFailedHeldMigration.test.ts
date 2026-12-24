// test/unit/db/exitFailedHeldMigration.test.ts
// Phase 21.2 / Plan 21.2-03 / STOP-THE-LINE-04-D / D-PERSIST-FAILED-HELD.
//
// Schema migration v6→v7: persist a still-held FAILED exit so it survives restart.
// On a failed exit of a still-held position the engine must NOT delete `exit_state`;
// it marks a distinct status `exit_failed_held` (separate from `sold` and from
// `failed`=dead) and bumps a persisted failure counter (`exit_failure_count`) that
// drives the bounded-routine-retry logic in 21.2-07. On restart, `exit_failed_held`
// rows re-enter monitoring + re-register anti-rug (proven on a fork in 21.2-10).
//
// Phase 28 plan 28-29 (AUD-TESTU-019): no replica of the migration. Each case builds a version 6 database with
// the real migration steps 1..6 (test/helpers/testDb.ts), seeds it in that shape, and runs the real upgrade
// (runUpgradeTransaction, the body of npm run db:upgrade) to the current version; the statement round trip runs
// the bot's own markExitFailedHeld and getExitState through its database module opened on the upgraded file.
//
// Behavior contracts:
//   Test 1 (version bump): the upgrade runs from 6 to the current version, which the bot's module reports.
//   Test 2 (columns added): exit_state has exit_failure_count (INTEGER NOT NULL DEFAULT 0) and exit_status (TEXT).
//   Test 3 (idempotent re-run): migrating again does not throw and does NOT add the columns twice.
//   Test 4 (existing rows survive): v6-shaped trades rows (pending / sold / failed) and an exit_state row seeded
//           BEFORE the upgrade still exist with their values, exit_failure_count 0 and exit_status NULL.
//   Test 5 (statement round-trip): the bot's markExitFailedHeld sets exit_status='exit_failed_held' and increments
//           exit_failure_count; its getExitState reads them back.

import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { runUpgradeTransaction } from '../../../src/infra/db/dbUpgrade.ts';
import { createTestDbAtVersion, makeTestDbDir, openBotDbOn, removeTestDbDir } from '../../helpers/testDb.ts';
import { must } from '../../helpers/must.ts';

type DbModule = typeof import('../../../src/infra/db/index.ts');

/** Insert a v6-shaped trade row so exit_state FK references resolve. Returns the id. */
function insertTradeRow(db: Database.Database, token: string, status: 'pending' | 'sold' | 'failed' = 'pending'): number {
    const result = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', ?, '0.01')`).run(token, status);
    return Number(result.lastInsertRowid);
}

/** Seed a v6-shaped exit_state row (8 columns, pre-v7) for a given trade_id. */
function insertV6ExitStateRow(db: Database.Database, tradeId: number): void {
    db.prepare(
        `
        INSERT INTO exit_state (
            trade_id, entry_price, high_water_mark, trailing_activated,
            partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples
        ) VALUES (?, 0.0001, 0.0002, 1, '[0]', '1000000000000000000', 1700000000, '[1.0,1.1]')
    `,
    ).run(tradeId);
}

/** The exit_state columns as PRAGMA table_info reports them. */
function exitStateColumns(db: Database.Database): Array<{ name: string; type: string; notnull: number; dflt_value: unknown }> {
    return db.prepare("PRAGMA table_info('exit_state')").all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown }>;
}

describe('Phase 21.2 — Schema v6→v7 exit_failed_held + exit_failure_count migration', () => {
    let dir: string;
    let file: string;
    let db: Database.Database;
    let bot: DbModule | null;

    beforeEach(() => {
        dir = makeTestDbDir();
        file = path.join(dir, 'bot.db');
        db = createTestDbAtVersion(6, file);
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

    describe('migration mechanics', () => {
        it('Test 1 (version bump): the real upgrade takes a v6-seeded DB to the current version, which the bot reports', async () => {
            expect(db.pragma('user_version', { simple: true })).toBe(6);
            expect(upgrade()).toEqual({ from: 6, to: CURRENT_SCHEMA_VERSION });
            expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
            db.close();

            bot = await openBotDbOn(file);
            expect(bot.getDbFilePath()).toBe(path.resolve(file));
            expect(bot.requireDb().pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
        });

        it('Test 2 (columns added): exit_state gains exit_failure_count (INTEGER NOT NULL DEFAULT 0) and exit_status (TEXT)', () => {
            expect(exitStateColumns(db).map((c) => c.name)).not.toContain('exit_failure_count');
            upgrade();

            const cols = exitStateColumns(db);
            const failureCount = must(
                cols.find((c) => c.name === 'exit_failure_count'),
                'exit_failure_count column',
            );
            expect(failureCount.type).toBe('INTEGER');
            expect(failureCount.notnull).toBe(1);
            // dflt_value comes back as the literal text '0' from PRAGMA table_info
            expect(Number(failureCount.dflt_value)).toBe(0);

            const exitStatus = must(
                cols.find((c) => c.name === 'exit_status'),
                'exit_status column',
            );
            expect(exitStatus.type).toBe('TEXT');
        });

        it('Test 3 (idempotent re-run): migrating again does not throw and does NOT duplicate columns', () => {
            upgrade();
            const countAfterFirst = exitStateColumns(db).length;

            // Re-run: the version gates make this a no-op (no duplicate-column error).
            expect(() => {
                migrateSchema(db);
            }).not.toThrow();

            const colsAfterSecond = exitStateColumns(db);
            expect(colsAfterSecond.length).toBe(countAfterFirst);
            expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);

            // Exactly one of each new column.
            expect(colsAfterSecond.filter((c) => c.name === 'exit_failure_count').length).toBe(1);
            expect(colsAfterSecond.filter((c) => c.name === 'exit_status').length).toBe(1);
        });

        it('Test 4 (existing rows survive): pre-upgrade exit_state + trades (pending/sold/failed) rows survive with exit_failure_count defaulted to 0', () => {
            // Seed BEFORE the upgrade: three trades rows across the three statuses, plus
            // a v6-shaped exit_state row referencing the pending trade.
            const pendingId = insertTradeRow(db, '0xpending00000000000000000000000000000001', 'pending');
            const soldId = insertTradeRow(db, '0xsold0000000000000000000000000000000002', 'sold');
            const failedId = insertTradeRow(db, '0xfailed00000000000000000000000000000003', 'failed');
            insertV6ExitStateRow(db, pendingId);

            // Snapshot exit_state values before the upgrade.
            const before = db.prepare(`SELECT * FROM exit_state WHERE trade_id = ?`).get(pendingId) as Record<string, unknown>;

            upgrade();

            // trades rows survive with unchanged status values.
            const trades = db.prepare(`SELECT id, status FROM trades ORDER BY id`).all() as Array<{ id: number; status: string }>;
            expect(trades).toEqual([
                { id: pendingId, status: 'pending' },
                { id: soldId, status: 'sold' },
                { id: failedId, status: 'failed' },
            ]);

            // exit_state row survives with its original values intact.
            const after = db.prepare(`SELECT * FROM exit_state WHERE trade_id = ?`).get(pendingId) as Record<string, unknown>;
            expect(after.entry_price).toBe(before.entry_price);
            expect(after.high_water_mark).toBe(before.high_water_mark);
            expect(after.trailing_activated).toBe(before.trailing_activated);
            expect(after.partial_tiers_completed).toBe(before.partial_tiers_completed);
            expect(after.original_token_amount).toBe(before.original_token_amount);
            expect(after.urgency_start_ts).toBe(before.urgency_start_ts);
            expect(after.volatility_samples).toBe(before.volatility_samples);

            // The new column on the pre-existing row defaults to 0 / NULL.
            expect(after.exit_failure_count).toBe(0);
            expect(after.exit_status).toBeNull();
        });
    });

    describe('prepared statement round-trip', () => {
        it("Test 5 (statement round-trip): the bot's markExitFailedHeld sets exit_status='exit_failed_held' + increments exit_failure_count; getExitState reads them back", async () => {
            const tradeId = insertTradeRow(db, '0xheld0000000000000000000000000000000099', 'pending');
            insertV6ExitStateRow(db, tradeId);
            upgrade();
            db.close();
            bot = await openBotDbOn(file);

            // First failed-still-held exit: counter 0 -> 1, status set.
            expect(bot.markExitFailedHeld.run(tradeId).changes).toBe(1);
            let row = bot.getExitState.get(tradeId) as Record<string, unknown>;
            expect(row.exit_status).toBe('exit_failed_held');
            expect(row.exit_failure_count).toBe(1);

            // Second failed-still-held exit: counter 1 -> 2, status still the marker.
            bot.markExitFailedHeld.run(tradeId);
            row = bot.getExitState.get(tradeId) as Record<string, unknown>;
            expect(row.exit_status).toBe('exit_failed_held');
            expect(row.exit_failure_count).toBe(2);
        });
    });
});
