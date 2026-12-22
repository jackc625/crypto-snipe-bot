// test/unit/db/lpBaselineMigration.test.ts
// Phase 19 / ANTIRUG-04 / ANTIRUG-16: Schema v4→v5 lp_baseline + chain_state migration tests.
//
// Proofs that:
//   (a) the upgrade takes a version 4 database to the current version
//   (b) lp_baseline + chain_state tables exist post-migration
//   (c) migration is idempotent (running twice does not error or rewind)
//   (d) lp_baseline accepts both V2 (token0/token1 reserve + lp_total_supply) and V3
//       (active_liquidity + tick + fee_tier) shapes with the opposite columns NULL
//   (e) CHECK(pool_type IN ('v2','v3')) is enforced
//   (f) FOREIGN KEY(trade_id) REFERENCES trades(id) is enforced (when foreign_keys=ON)
//   (g) chain_state supports ON CONFLICT(chain) DO UPDATE upsert
//   (h) idx_lp_baseline_pool index exists
//   (i) the upgrade from v3 applies BOTH v4 (dex_name column) AND v5 (new tables)
//
// Phase 28 plan 28-29 (AUD-TESTU-019): no replica of the migration. Each case builds a version 4 (Test 10: version
// 3) database with the real migration steps (test/helpers/testDb.ts), seeds it in that shape, and runs the real
// upgrade (runUpgradeTransaction, the body of npm run db:upgrade) to the current version. The row and upsert cases
// run the bot's own statements (upsertLpBaseline, getLpBaseline, upsertChainState, getChainState) through its
// database module opened on the upgraded file.

import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { runUpgradeTransaction } from '../../../src/infra/db/dbUpgrade.ts';
import { createTestDbAtVersion, makeTestDbDir, openBotDbOn, removeTestDbDir } from '../../helpers/testDb.ts';

type DbModule = typeof import('../../../src/infra/db/index.ts');

/** Insert a minimal pre-version-5 trades row so lp_baseline FK references resolve. Returns the inserted row id. */
function insertTradeRow(db: Database.Database, token: string = '0xabc'): number {
    const result = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', 'pending', '0.01')`).run(token);
    return Number(result.lastInsertRowid);
}

function tableNames(db: Database.Database): string[] {
    return (db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>).map((t) => t.name);
}

/** upsertLpBaseline's parameters for a row with every V2 and V3 column NULL. */
const NO_POOL_VALUES = {
    v2Token0Reserve: null,
    v2Token1Reserve: null,
    v2LpTotalSupply: null,
    v3ActiveLiquidity: null,
    v3TickAtSnapshot: null,
    v3PositionNftId: null,
    v3FeeTier: null,
};

describe('Phase 19 — Schema v4→v5 lp_baseline + chain_state migration', () => {
    let dir: string;
    let file: string;
    let db: Database.Database;
    let bot: DbModule | null;

    beforeEach(() => {
        dir = makeTestDbDir();
        file = path.join(dir, 'bot.db');
        db = createTestDbAtVersion(4, file);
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

    /** Upgrade, close the seeding handle and open the bot's database module on the file. */
    async function upgradeAndOpenBot(): Promise<DbModule> {
        upgrade();
        db.close();
        bot = await openBotDbOn(file);
        return bot;
    }

    describe('migration mechanics', () => {
        it('Test 1: the real upgrade takes a v4-seeded DB to the current version, which the bot reports', async () => {
            expect(db.pragma('user_version', { simple: true })).toBe(4);
            expect(upgrade()).toEqual({ from: 4, to: CURRENT_SCHEMA_VERSION });
            expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
            db.close();

            const opened = (bot = await openBotDbOn(file));
            expect(opened.requireDb().pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
        });

        it("Test 2: sqlite_master includes both 'lp_baseline' AND 'chain_state' after migration", () => {
            expect(tableNames(db)).not.toContain('lp_baseline');
            expect(tableNames(db)).not.toContain('chain_state');
            upgrade();
            expect(tableNames(db)).toContain('lp_baseline');
            expect(tableNames(db)).toContain('chain_state');
        });

        it('Test 3: running migration twice in a row is idempotent (no error, schema version unchanged)', () => {
            upgrade();
            expect(() => {
                migrateSchema(db);
            }).not.toThrow();
            expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
        });
    });

    describe('lp_baseline V2 + V3 round-trip', () => {
        let tradeId: number;

        beforeEach(() => {
            tradeId = insertTradeRow(db, '0xv2token0000000000000000000000000000000a');
        });

        it("Test 4: lp_baseline accepts a V2 row (pool_type='v2', V2 cols populated, V3 cols NULL)", async () => {
            const opened = await upgradeAndOpenBot();
            opened.upsertLpBaseline.run({
                ...NO_POOL_VALUES,
                tradeId,
                poolType: 'v2',
                pairOrPoolAddress: '0xpair000000000000000000000000000000000a',
                v2Token0Reserve: '1000000000000000000',
                v2Token1Reserve: '2000000000000000000',
                v2LpTotalSupply: '50000000000',
                snapshotBlock: 18000000,
                snapshotTs: 1700000000,
            });

            const row = opened.getLpBaseline.get(tradeId) as Record<string, unknown>;
            expect(row.pool_type).toBe('v2');
            expect(row.v2_token0_reserve).toBe('1000000000000000000');
            expect(row.v2_token1_reserve).toBe('2000000000000000000');
            expect(row.v2_lp_total_supply).toBe('50000000000');
            expect(row.v3_active_liquidity).toBeNull();
            expect(row.v3_tick_at_snapshot).toBeNull();
            expect(row.v3_position_nft_id).toBeNull();
            expect(row.v3_fee_tier).toBeNull();
            expect(row.snapshot_block).toBe(18000000);
            expect(row.snapshot_ts).toBe(1700000000);
        });

        it("Test 5: lp_baseline accepts a V3 row (pool_type='v3', V3 cols populated, V2 cols NULL)", async () => {
            const opened = await upgradeAndOpenBot();
            opened.upsertLpBaseline.run({
                ...NO_POOL_VALUES,
                tradeId,
                poolType: 'v3',
                pairOrPoolAddress: '0xpool000000000000000000000000000000000b',
                v3ActiveLiquidity: '999999999999999999',
                v3TickAtSnapshot: -887272,
                v3FeeTier: 3000,
                snapshotBlock: 18000001,
                snapshotTs: 1700000001,
            });

            const row = opened.getLpBaseline.get(tradeId) as Record<string, unknown>;
            expect(row.pool_type).toBe('v3');
            expect(row.v3_active_liquidity).toBe('999999999999999999');
            expect(row.v3_tick_at_snapshot).toBe(-887272);
            expect(row.v3_fee_tier).toBe(3000);
            expect(row.v3_position_nft_id).toBeNull(); // per Research Open Question #3: v6.17 leaves nft_id NULL
            expect(row.v2_token0_reserve).toBeNull();
            expect(row.v2_token1_reserve).toBeNull();
            expect(row.v2_lp_total_supply).toBeNull();
            expect(row.snapshot_block).toBe(18000001);
            expect(row.snapshot_ts).toBe(1700000001);
        });

        it("Test 6: CHECK(pool_type IN ('v2','v3')) — pool_type='v4' throws SQLITE_CONSTRAINT", async () => {
            const opened = await upgradeAndOpenBot();
            expect(() =>
                opened.upsertLpBaseline.run({
                    ...NO_POOL_VALUES,
                    tradeId,
                    poolType: 'v4',
                    pairOrPoolAddress: '0xinvalid000000000000000000000000000000',
                    snapshotBlock: 18000000,
                    snapshotTs: 1700000000,
                }),
            ).toThrow(/CHECK constraint failed|constraint/i);
        });

        it('Test 7: FOREIGN KEY(trade_id) REFERENCES trades(id) — non-existent trade_id throws SQLITE_CONSTRAINT (with foreign_keys=ON)', () => {
            upgrade();
            // Foreign keys must be explicitly enabled per-connection in SQLite
            db.pragma('foreign_keys = ON');
            expect(() => {
                db.prepare(
                    `
                    INSERT INTO lp_baseline (
                        trade_id, pool_type, pair_or_pool_address,
                        snapshot_block, snapshot_ts
                    )
                    VALUES (99999, 'v2', '0xpair000000000000000000000000000000000a', 18000000, 1700000000)
                `,
                ).run();
            }).toThrow(/FOREIGN KEY constraint failed|constraint/i);
        });

        it('Test 9: idx_lp_baseline_pool index exists on lp_baseline(pair_or_pool_address)', () => {
            upgrade();
            const indexes = db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='lp_baseline'`).all() as Array<{ name: string }>;
            expect(indexes.map((i) => i.name)).toContain('idx_lp_baseline_pool');
        });
    });

    describe('chain_state ON CONFLICT upsert', () => {
        it('Test 8: chain_state ON CONFLICT(chain) DO UPDATE — second upsert overwrites last_seen_block and last_updated_ts', async () => {
            const opened = await upgradeAndOpenBot();

            // First upsert: chain=eth at block 18000000
            opened.upsertChainState.run('eth', 18000000, 1700000000);
            expect(opened.getChainState.get('eth')).toEqual({ last_seen_block: 18000000, last_updated_ts: 1700000000 });

            // Second upsert with same chain — overwrites
            opened.upsertChainState.run('eth', 18000050, 1700000600);
            expect(opened.getChainState.get('eth')).toEqual({ last_seen_block: 18000050, last_updated_ts: 1700000600 });

            // Still exactly one row for chain=eth
            const count = opened.requireDb().prepare(`SELECT COUNT(*) as c FROM chain_state WHERE chain = ?`).get('eth') as { c: number };
            expect(count.c).toBe(1);
        });
    });

    describe('migration chain — v3 → v5 applies both v4 and v5 steps', () => {
        it('Test 10: starting from user_version=3, the real upgrade applies BOTH v4 (dex_name) AND v5 (lp_baseline + chain_state)', () => {
            db.close();
            removeTestDbDir(dir);
            dir = makeTestDbDir();
            file = path.join(dir, 'bot.db');
            // A v3-shaped DB ("DB on disk is from before Phase 12"), built by the real steps 1 to 3, with a trade on it.
            db = createTestDbAtVersion(3, file);
            const tradeId = insertTradeRow(db, '0xv3token0000000000000000000000000000000c');

            // Sanity precondition: user_version=3, no dex_name, no lp_baseline, no chain_state
            expect(db.pragma('user_version', { simple: true })).toBe(3);
            const colsBefore = db.prepare("PRAGMA table_info('trades')").all() as Array<{ name: string }>;
            expect(colsBefore.some((c) => c.name === 'dex_name')).toBe(false);
            expect(tableNames(db)).not.toContain('lp_baseline');
            expect(tableNames(db)).not.toContain('chain_state');

            // Run the upgrade — applies v4 (dex_name) AND v5 (lp_baseline + chain_state), up to the current version
            expect(upgrade()).toEqual({ from: 3, to: CURRENT_SCHEMA_VERSION });

            const colsAfter = db.prepare("PRAGMA table_info('trades')").all() as Array<{ name: string }>;
            expect(colsAfter.some((c) => c.name === 'dex_name')).toBe(true);
            expect(tableNames(db)).toContain('lp_baseline');
            expect(tableNames(db)).toContain('chain_state');
            // The trade seeded at v3 is kept, its new dex_name NULL.
            expect(db.prepare('SELECT token, dex_name FROM trades WHERE id = ?').get(tradeId)).toEqual({
                token: '0xv3token0000000000000000000000000000000c',
                dex_name: null,
            });
        });
    });
});
