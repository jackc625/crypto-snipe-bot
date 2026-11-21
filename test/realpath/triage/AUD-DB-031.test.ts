// test/realpath/triage/AUD-DB-031.test.ts
// Phase 24 plan 24-23 Task 1 (card OD-58, D-120): AUD-DB-031 (24-REVIEW.md WR-32, S2).
//
// The finding: src/utils/dbSchema.ts migrateSchema runs each schema step in its own transaction and
// writes user_version once, after step 17. When a later step fails, the steps before it stay
// committed while user_version keeps its old value, so the next run repeats them. Step 10 has no
// guard against a second run: it converts every buy amount_in with parseEther again, and a buy of
// 0.01 ETH stored as 10000000000000000 wei becomes 10^34 wei, corrupting every cost basis the risk
// caps read.
//
// How: the reviewer's case on the real migrateSchema, on an in-memory database at the frozen
// version 4 schema (test/realpath/migrations/fixtures/v4Schema.ts) holding one buy row (amount_in
// '0.01') and one orphan exit_state row (trade_id 99, no trades row; inserted with foreign-key
// enforcement off, as a database written by another tool can hold). The first migrateSchema throws
// at step 13 (the exit_state rebuild's foreign key). The orphan row is deleted, as an operator would
// repair it, and migrateSchema runs again.
//   Correct:  the buy amount is converted exactly once: '10000000000000000'.
//   Observed: '10000000000000000000000000000000000' (converted twice).
//
// Nothing here touches the network, data/ or any file: the database lives in memory.

import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { applyV4Schema } from '../migrations/fixtures/v4Schema';
import { knownBug } from '../harness/knownBug';

describe('AUD-DB-031: a re-run after a failed migration', () => {
    it('converts the buy amounts to wei exactly once', (ctx) => {
        const db = new Database(':memory:');
        try {
            applyV4Schema(db);
            db.prepare("INSERT INTO trades (id, token, chain, action, amount_in, tx_hash, status, timestamp) VALUES (1, '0xtoken1', 'eth', 'buy', '0.01', '0xa1', 'pending', 1000)").run();
            db.pragma('foreign_keys = OFF');
            db.prepare("INSERT INTO exit_state (trade_id, entry_price, high_water_mark, original_token_amount, urgency_start_ts) VALUES (99, 1.0, 1.0, '1000', 1000)").run();
            db.pragma('foreign_keys = ON');

            expect(() => migrateSchema(db)).toThrow();
            db.prepare('DELETE FROM exit_state WHERE trade_id = 99').run();
            migrateSchema(db);

            const amountIn = (db.prepare('SELECT amount_in FROM trades WHERE id = 1').get() as { amount_in: string }).amount_in;
            knownBug(ctx, 'AUD-DB-031', {
                claim: 'rerun-converts-buy-amount-twice',
                correct: '10000000000000000',
                observed: '10000000000000000000000000000000000',
                actual: amountIn,
                expectedPlain: 'After a failed migration is repaired and run again, the 0.01 ETH buy amount is stored once as 10000000000000000 wei.',
                actualPlain: 'The failed run left step 10 committed with the old schema version, so the re-run converts the amount again and stores 10^34 wei.',
            });
            expect(Number(db.pragma('user_version', { simple: true }))).toBe(CURRENT_SCHEMA_VERSION);
        } finally {
            db.close();
        }
    });
});
