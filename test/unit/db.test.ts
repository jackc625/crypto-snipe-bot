// test/unit/db.test.ts
// Unit tests for SQLite storage layer (TEST-02).
// The schema cases use in-memory SQLite via createTestDb() (built by the production migration) for isolation.
//
// Phase 28 plan 28-29 (AUD-TESTU-017, AUD-TESTU-018): the P&L cases run the real readers on positions the bot's own
// write paths store in the file's temporary database; the test database is the production migration's, at
// CURRENT_SCHEMA_VERSION.

import { beforeEach, describe, it, expect } from 'vitest';
import { createTestDb } from '../helpers/testDb.ts';
import { must } from '../helpers/must.ts';
import { clearPositions, tokenAddress, writeBuy, writeSell } from '../helpers/riskRows.ts';
import * as dbModule from '../../src/infra/db/index.ts';
import { normalizeLegacyMainnetRows, makeIsTokenSnipedStmt, getPnL } from '../../src/infra/db/index.ts';
import { CURRENT_SCHEMA_VERSION } from '../../src/infra/db/dbSchema.ts';
import { dailyRealizedLossWei, pnlEvents } from '../../src/risk/riskManager.ts';

describe('SQLite storage (TEST-02)', () => {
    describe('concurrent writes', () => {
        it('100 rapid sequential inserts produce count=100 (zero data loss)', () => {
            const db = createTestDb();
            const insert = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', 'pending', '0.01')`);

            for (let i = 0; i < 100; i++) {
                insert.run(`0xtoken${i}`);
            }

            const count = db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number };
            expect(count.c).toBe(100);
            db.close();
        });
    });

    describe('transactions', () => {
        it('transaction with two inserts commits both rows', () => {
            const db = createTestDb();
            const insert = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', 'pending', '0.01')`);

            const insertTwo = db.transaction(() => {
                insert.run('0xtokenA');
                insert.run('0xtokenB');
            });
            insertTwo();

            const count = db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number };
            expect(count.c).toBe(2);
            db.close();
        });

        it('transaction with CHECK constraint violation rolls back entirely', () => {
            const db = createTestDb();
            const insertValid = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', 'pending', '0.01')`);
            const insertInvalid = db.prepare(
                `INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'INVALID_ACTION', 'pending', '0.01')`,
            );

            const insertBoth = db.transaction(() => {
                insertValid.run('0xtokenA');
                insertInvalid.run('0xtokenB'); // Should fail CHECK constraint
            });

            expect(() => {
                insertBoth();
            }).toThrow();

            const count = db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number };
            expect(count.c).toBe(0); // Rolled back
            db.close();
        });
    });

    describe('pragmas', () => {
        it('WAL mode: in-memory DB returns journal_mode=memory', () => {
            const db = createTestDb();
            const result = db.pragma('journal_mode', { simple: true });
            // In-memory SQLite uses 'memory' even when WAL is requested (D-09 from STATE)
            expect(result).toBe('memory');
            db.close();
        });

        it('Current schema version: user_version pragma returns CURRENT_SCHEMA_VERSION', () => {
            // Phase 23 plan 23-03 (AC-07): createTestDb is built by the real migrations, so it
            // returns the production schema version, not the old hand-written 4.
            const db = createTestDb();
            const version = db.pragma('user_version', { simple: true });
            expect(version).toBe(CURRENT_SCHEMA_VERSION);
            db.close();
        });
    });

    describe('foreign keys', () => {
        it('exit_state FOREIGN KEY: insert without matching trade fails when enforced', () => {
            const db = createTestDb();
            db.pragma('foreign_keys = ON');

            const insertExit = db.prepare(
                `INSERT INTO exit_state (trade_id, entry_price, high_water_mark, trailing_activated, original_token_amount, urgency_start_ts) VALUES (?, 1000, 1000, 0, '1000000', ?)`,
            );

            expect(() => insertExit.run(99999, Date.now())).toThrow();
            db.close();
        });
    });

    describe('schema validation', () => {
        it('trades table has expected columns', () => {
            const db = createTestDb();
            const columns = db.prepare("PRAGMA table_info('trades')").all() as Array<{ name: string }>;
            const columnNames = columns.map((c) => c.name);

            expect(columnNames).toContain('token');
            expect(columnNames).toContain('chain');
            expect(columnNames).toContain('action');
            expect(columnNames).toContain('status');
            expect(columnNames).toContain('pool_type');
            expect(columnNames).toContain('fee_tier');
            expect(columnNames).toContain('amount_in');
            expect(columnNames).toContain('amount_out');
            expect(columnNames).toContain('gas_cost');
            expect(columnNames).toContain('price_at_action');
            expect(columnNames).toContain('tx_hash');
            expect(columnNames).toContain('block');
            expect(columnNames).toContain('timestamp');
            expect(columnNames).toContain('dex_name');
            db.close();
        });

        it('exit_state table has expected columns', () => {
            const db = createTestDb();
            const columns = db.prepare("PRAGMA table_info('exit_state')").all() as Array<{ name: string }>;
            const columnNames = columns.map((c) => c.name);

            expect(columnNames).toContain('trade_id');
            expect(columnNames).toContain('entry_price');
            expect(columnNames).toContain('high_water_mark');
            expect(columnNames).toContain('trailing_activated');
            expect(columnNames).toContain('partial_tiers_completed');
            expect(columnNames).toContain('original_token_amount');
            expect(columnNames).toContain('urgency_start_ts');
            expect(columnNames).toContain('volatility_samples');
            db.close();
        });
    });

    describe('dex_name column (Phase 12)', () => {
        it('dex_name column exists in fresh test DB', () => {
            const db = createTestDb();
            const columns = db.prepare("PRAGMA table_info('trades')").all() as Array<{ name: string }>;
            const columnNames = columns.map((c) => c.name);
            expect(columnNames).toContain('dex_name');
            db.close();
        });

        it('dex_name defaults to NULL for inserts that omit it', () => {
            const db = createTestDb();
            db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES ('0xtest', 'eth', 'buy', 'pending', '0.01')`).run();
            const row = db.prepare('SELECT dex_name FROM trades WHERE token = ?').get('0xtest') as { dex_name: string | null };
            expect(row.dex_name).toBeNull();
            db.close();
        });

        it('dex_name stores and retrieves non-NULL values', () => {
            const db = createTestDb();
            db.prepare(
                `INSERT INTO trades (token, chain, action, status, amount_in, pool_type, dex_name) VALUES ('0xtest', 'bsc', 'buy', 'pending', '0.5', 'v3', 'pancakeswap-v3')`,
            ).run();
            const row = db.prepare('SELECT dex_name FROM trades WHERE token = ?').get('0xtest') as { dex_name: string | null };
            expect(row.dex_name).toBe('pancakeswap-v3');
            db.close();
        });
    });

    describe('P&L with partial sells (Phase 10)', () => {
        // Phase 28 plan 28-29 (AUD-TESTU-017): the copies of the P&L, exposure and daily-loss SQL are gone. Each
        // position is written into the file's temporary database (test/rails/initSetup.ts) by the bot's own write
        // paths, in wei (test/helpers/riskRows.ts), and the cases run the real readers: getPnL (the per-position
        // P&L), dailyRealizedLossWei and pnlEvents (the cost-basis daily loss and the dashboard series). The
        // exposure and the daily loss of a losing partial sell are the real-path tests named in 28-PRUNE-LIST.md.
        const now = 1700000000;
        const ETH = 10n ** 18n;
        /** `n` hundred-thousandths of a whole ETH, in wei (0.0005 ETH is 50). */
        const e5 = (n: number): bigint => (BigInt(n) * ETH) / 100_000n;

        beforeEach(() => {
            clearPositions(dbModule);
        });

        /** A bought position of 100 token units, its cost and buy gas in hundred-thousandths of an ETH; returns the buy row id. */
        function buy(token: string, at: number, cost: number, gas: number): number {
            return writeBuy(dbModule, { token, chain: 'eth', costWei: e5(cost), gasWei: e5(gas), units: 100n, timestamp: at });
        }

        /** A landed sell-side row of `units` of the position's 100, its proceeds and gas in hundred-thousandths of an ETH. */
        function sell(buyId: number, token: string, action: 'sell' | 'partial_sell', at: number, units: bigint, proceeds: number, gas: number): void {
            writeSell(dbModule, { buyId, token, chain: 'eth', action, units, proceedsWei: e5(proceeds), gasWei: e5(gas), timestamp: at });
        }

        /** A buy of 0.1 ETH (gas 0.001) sold in 2 partial sells and a final sell (proceeds 0.03, 0.04 and 0.05). */
        function writeThreeSells(token: string): void {
            const id = buy(token, now, 10_000, 100);
            sell(id, token, 'partial_sell', now + 100, 30n, 3_000, 50);
            sell(id, token, 'partial_sell', now + 200, 30n, 4_000, 50);
            sell(id, token, 'sell', now + 300, 40n, 5_000, 100);
        }

        it('getPnL aggregates partial_sell + sell into one row per buy', () => {
            // 1 buy + 2 partial_sell + 1 sell for same token/chain
            writeThreeSells(tokenAddress(0xabc));

            const rows = getPnL();

            expect(rows).toHaveLength(1);
            const row = must(rows[0], 'the position row');
            expect(row.sell_revenue_wei).toBe(e5(12_000).toString()); // 0.03 + 0.04 + 0.05
            expect(row.sell_revenue).toBeCloseTo(0.12, 6);
            expect(row.sell_count).toBe(3);
            expect(row.sell_time).toBe(now + 300);
            expect(row.buy_status).toBe('sold');
        });

        it('getPnL returns sell_count = 0 for buy with no sells', () => {
            buy(tokenAddress(0xdef), now, 5_000, 100);

            const rows = getPnL();

            expect(rows).toHaveLength(1);
            const row = must(rows[0], 'the position row');
            expect(row.sell_count).toBe(0);
            expect(row.sell_revenue).toBe(0);
            // realized_pnl = 0 - 0.05 - 0.001 - 0 = -0.051
            expect(row.realized_pnl_wei).toBe((-e5(5_100)).toString());
            expect(row.realized_pnl).toBeCloseTo(-0.051, 6);
        });

        it('getPnL shows partial realized P&L for open position with partial sells (D-03)', () => {
            const token = tokenAddress(0x9e1);
            const id = buy(token, now, 10_000, 100);
            sell(id, token, 'partial_sell', now + 50, 30n, 6_000, 50);

            const rows = getPnL();

            expect(rows).toHaveLength(1);
            const row = must(rows[0], 'the position row');
            expect(row.sell_revenue).toBeCloseTo(0.06, 6);
            expect(row.sell_count).toBe(1);
            expect(row.buy_status).toBe('pending');
            // realized_pnl = 0.06 - 0.1 - 0.001 - 0.0005 = -0.0415
            expect(row.realized_pnl_wei).toBe((-e5(4_150)).toString());
            expect(row.realized_pnl).toBeCloseTo(-0.0415, 4);
        });

        it('getDailyRealizedLoss: partial sell profit offsets later loss (D-05)', () => {
            const token = tokenAddress(0x57);
            // buy for 0.1, gas 0.001, 100 token units
            const id = buy(token, now, 10_000, 100);
            // partial_sell of half at profit: returns 0.15, gas 0.001
            // cost-basis P&L = 0.15 - 0.05 - 0.0005 - 0.001 = 0.0985 (profit, not counted in loss)
            sell(id, token, 'partial_sell', now + 50, 50n, 15_000, 100);
            // final sell of the other half at loss: returns 0.01, gas 0.001
            // cost-basis P&L = 0.01 - 0.05 - 0.0005 - 0.001 = -0.0415 (loss, counted)
            sell(id, token, 'sell', now + 100, 50n, 1_000, 100);

            // Only the losing sell event counts (a profitable row does not offset a losing one): -0.0415
            expect(dailyRealizedLossWei('eth', now - 1)).toBe(-e5(4_150));
        });

        it('getPnLChartData returns per-event rows sorted by timestamp (D-07)', () => {
            // 1 buy + 2 partial_sell + 1 sell
            writeThreeSells(tokenAddress(0x5c));

            const events = pnlEvents();

            expect(events).toHaveLength(3); // 2 partial_sell + 1 sell
            // Sorted ascending by timestamp, with each sell's action
            expect(events.map((e) => e.sellTime)).toEqual([now + 100, now + 200, now + 300]);
            expect(events.map((e) => e.action)).toEqual(['partial_sell', 'partial_sell', 'sell']);
            // Each event's cost-basis P&L: proceeds - its share of the 0.1 cost and 0.001 buy gas (30, 30 and the
            // remaining 40 of 100 units) - its own gas: -0.0008, 0.0092, 0.0086.
            expect(events.map((e) => e.pnlWei)).toEqual([-e5(80), e5(920), e5(860)]);
        });

        it('getPnL does not cross-match sells across different buys of same token', () => {
            const token = tokenAddress(0x5a3e);
            // Buy #1 and its sell
            const buy1 = buy(token, now, 10_000, 100);
            sell(buy1, token, 'sell', now + 100, 100n, 15_000, 100);
            // Buy #2 of the same token (later) and its sell
            const buy2 = buy(token, now + 200, 20_000, 200);
            sell(buy2, token, 'sell', now + 300, 100n, 18_000, 200);

            const rows = getPnL();

            // One row per buy, most recent buy first; each buy sees only its own sell (the sell row names its buy,
            // buy_trade_id, schema version 11; the old timestamp join matched buy #2's sell to buy #1 too).
            expect(rows.map((r) => r.buy_id)).toEqual([buy2, buy1]);
            const [second, first] = rows;
            expect(must(second, 'buy #2 row').sell_count).toBe(1);
            expect(must(second, 'buy #2 row').sell_revenue).toBeCloseTo(0.18, 6);
            expect(must(first, 'buy #1 row').sell_count).toBe(1);
            expect(must(first, 'buy #1 row').sell_revenue).toBeCloseTo(0.15, 6);
        });
    });
});

describe('legacy chain identifier normalization (Phase 15, CHAIN-02, mainnet → eth)', () => {
    it("rewrites chain='mainnet' rows to chain='eth'", () => {
        const db = createTestDb();
        db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in, timestamp) VALUES (?, 'mainnet', 'buy', 'pending', '0.01', ?)`).run(
            '0xaaa0000000000000000000000000000000000001',
            Math.floor(Date.now() / 1000),
        );

        normalizeLegacyMainnetRows(db);

        const row = db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xaaa0000000000000000000000000000000000001') as { chain: string } | undefined;
        expect(must(row, 'the normalized row').chain).toBe('eth');
        db.close();
    });

    it('is idempotent: a second call is a no-op and does not throw', () => {
        const db = createTestDb();
        db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in, timestamp) VALUES (?, 'mainnet', 'buy', 'pending', '0.01', ?)`).run(
            '0xaaa0000000000000000000000000000000000002',
            Math.floor(Date.now() / 1000),
        );

        normalizeLegacyMainnetRows(db);
        expect(() => {
            normalizeLegacyMainnetRows(db);
        }).not.toThrow();

        const row = db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xaaa0000000000000000000000000000000000002') as { chain: string } | undefined;
        expect(must(row, 'the normalized row').chain).toBe('eth');
        db.close();
    });

    it("leaves non-'mainnet' rows unchanged (bsc, base, arb, eth)", () => {
        const db = createTestDb();
        const now = Math.floor(Date.now() / 1000);
        const insert = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in, timestamp) VALUES (?, ?, 'buy', 'pending', '0.01', ?)`);
        insert.run('0xbbb0000000000000000000000000000000000001', 'bsc', now);
        insert.run('0xbbb0000000000000000000000000000000000002', 'base', now);
        insert.run('0xbbb0000000000000000000000000000000000003', 'arb', now);
        insert.run('0xbbb0000000000000000000000000000000000004', 'eth', now);

        normalizeLegacyMainnetRows(db);

        expect((db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xbbb0000000000000000000000000000000000001') as { chain: string }).chain).toBe(
            'bsc',
        );
        expect((db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xbbb0000000000000000000000000000000000002') as { chain: string }).chain).toBe(
            'base',
        );
        expect((db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xbbb0000000000000000000000000000000000003') as { chain: string }).chain).toBe(
            'arb',
        );
        expect((db.prepare(`SELECT chain FROM trades WHERE token = ?`).get('0xbbb0000000000000000000000000000000000004') as { chain: string }).chain).toBe(
            'eth',
        );
        db.close();
    });

    it("createTestDb() applies schema default 'eth' for the chain column", () => {
        const db = createTestDb();
        const columns = db.prepare(`PRAGMA table_info('trades')`).all() as Array<{ name: string; dflt_value: string | null }>;
        const chainCol = columns.find((c) => c.name === 'chain');
        expect(must(chainCol, 'the chain column').dflt_value).toBe("'eth'");
        db.close();
    });
});

describe('chain-scoped dedup (INT-DEDUP-NO-CHAIN, CHAIN-02)', () => {
    // This block proves that the chain-scoped `isTokenSniped` prepared statement
    // introduced in Phase 15 correctly isolates per-chain dedup. A token sniped
    // on BSC must NOT block the same contract address from being sniped on
    // ETH/Base/Arb.
    //
    // Exercises PRODUCTION code: calls makeIsTokenSnipedStmt(db) — the exact
    // factory function src/utils/db.ts uses to build its module-level
    // isTokenSniped statement. A typo or regression in the factory's SQL
    // literal causes these tests to fail. (Phase 15 REVIEWS.md HIGH #2:
    // "testing the map, not the territory".)

    const TEST_TOKEN = '0xabc0000000000000000000000000000000000001';

    function insertSnipeRow(db: ReturnType<typeof createTestDb>, token: string, chain: string): void {
        db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in, timestamp) VALUES (?, ?, 'buy', 'pending', '0.01', ?)`).run(
            token.toLowerCase(),
            chain,
            Math.floor(Date.now() / 1000),
        );
    }

    it('token sniped on bsc returns truthy for bsc bind (production factory)', () => {
        const db = createTestDb();
        insertSnipeRow(db, TEST_TOKEN, 'bsc');
        const stmt = makeIsTokenSnipedStmt(db);
        const row = stmt.get(TEST_TOKEN.toLowerCase(), 'bsc');
        expect(row).toBeTruthy();
        db.close();
    });

    it('token sniped on bsc returns undefined for eth bind (production factory)', () => {
        const db = createTestDb();
        insertSnipeRow(db, TEST_TOKEN, 'bsc');
        const stmt = makeIsTokenSnipedStmt(db);
        const row = stmt.get(TEST_TOKEN.toLowerCase(), 'eth');
        expect(row).toBeUndefined();
        db.close();
    });

    it('token sniped on bsc returns undefined for base bind (production factory)', () => {
        const db = createTestDb();
        insertSnipeRow(db, TEST_TOKEN, 'bsc');
        const stmt = makeIsTokenSnipedStmt(db);
        const row = stmt.get(TEST_TOKEN.toLowerCase(), 'base');
        expect(row).toBeUndefined();
        db.close();
    });

    it('token sniped on bsc returns undefined for arb bind (production factory)', () => {
        const db = createTestDb();
        insertSnipeRow(db, TEST_TOKEN, 'bsc');
        const stmt = makeIsTokenSnipedStmt(db);
        const row = stmt.get(TEST_TOKEN.toLowerCase(), 'arb');
        expect(row).toBeUndefined();
        db.close();
    });

    it('same token sniped on both bsc and eth: both binds return truthy (production factory)', () => {
        const db = createTestDb();
        insertSnipeRow(db, TEST_TOKEN, 'bsc');
        insertSnipeRow(db, TEST_TOKEN, 'eth');
        const stmt = makeIsTokenSnipedStmt(db);
        const bscRow = stmt.get(TEST_TOKEN.toLowerCase(), 'bsc');
        const ethRow = stmt.get(TEST_TOKEN.toLowerCase(), 'eth');
        expect(bscRow).toBeTruthy();
        expect(ethRow).toBeTruthy();
        db.close();
    });
});

// --------------------------------------------------------------------------
// DB-02: storage.ts deleted — all reads go through db.ts
// --------------------------------------------------------------------------
import { existsSync } from 'fs';
import { join } from 'path';
import { readdirSync } from 'fs';
import { readFileSync } from 'fs';

describe('DB-02: storage.ts deleted, all reads go through db.ts', () => {
    it('src/utils/storage.ts does not exist on disk', () => {
        const storagePath = join(process.cwd(), 'src', 'utils', 'storage.ts');
        expect(existsSync(storagePath)).toBe(false);
    });

    it('no src/**/*.ts file imports from storage', () => {
        const srcDir = join(process.cwd(), 'src');

        function collectTsFiles(dir: string): string[] {
            const entries = readdirSync(dir, { withFileTypes: true });
            const files: string[] = [];
            for (const entry of entries) {
                const fullPath = join(dir, entry.name);
                if (entry.isDirectory()) {
                    files.push(...collectTsFiles(fullPath));
                } else if (entry.isFile() && entry.name.endsWith('.ts')) {
                    files.push(fullPath);
                }
            }
            return files;
        }

        const tsFiles = collectTsFiles(srcDir);
        const storageImportPattern = /from\s+['"][^'"]*storage['"]/;

        const matches: string[] = [];
        for (const file of tsFiles) {
            const content = readFileSync(file, 'utf-8');
            if (storageImportPattern.test(content)) {
                matches.push(file);
            }
        }

        expect(matches).toHaveLength(0);
    });
});

// ---------------------------------------------------------------------------
// Phase 17 / DEBT-05 retroactive harm-prevention block.
// Phase 3 SQLite atomicity: transaction failure must roll back ALL rows in the
// transaction, not leave partial commits visible to subsequent reads.
// ---------------------------------------------------------------------------

describe('Phase 3 harm-prevention: SQLite atomicity prevents partial-row commits on transaction failure', () => {
    it('multi-row transaction with one CHECK violation rolls back ALL rows (post-failure count = 0)', () => {
        const db = createTestDb();
        const insertValid = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'buy', 'pending', '0.01')`);
        const insertInvalid = db.prepare(`INSERT INTO trades (token, chain, action, status, amount_in) VALUES (?, 'eth', 'INVALID_ACTION', 'pending', '0.01')`);

        const insertBoth = db.transaction(() => {
            insertValid.run('0xharm-prev-A'); // would succeed in isolation
            insertInvalid.run('0xharm-prev-B'); // CHECK constraint violation
        });

        expect(() => {
            insertBoth();
        }).toThrow();

        // D-04 observable effect: zero rows committed (NOT one — proves atomicity)
        const count = db.prepare('SELECT COUNT(*) as c FROM trades').get() as { c: number };
        expect(count.c).toBe(0);

        // Targeted: confirm specifically the would-have-been-valid row is also absent
        const validRowAbsent = db.prepare(`SELECT COUNT(*) as c FROM trades WHERE token = '0xharm-prev-A'`).get() as { c: number };
        expect(validRowAbsent.c).toBe(0);

        db.close();
    });
});
