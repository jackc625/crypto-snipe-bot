// test/realpath/triage/AUD-DB-035.test.ts
// Phase 24 plan 24-23 Task 2 (card OD-35, D-120): AUD-DB-035 (24-REVIEW.md IN-27, S2).
//
// The finding: schema step 13 (src/utils/dbSchema.ts) rebuilds exit_state into exit_state_new, which
// declares FOREIGN KEY (trade_id) REFERENCES trades(id), and better-sqlite3 enforces foreign keys by
// default. One exit_state row whose trades row is missing makes the INSERT ... SELECT fail, and the
// upgrade aborts with SQLite's bare "FOREIGN KEY constraint failed": no step, no table, no row id,
// nothing the operator can act on.
//
// How: the reviewer's case on the real migrateSchema, on an in-memory database at the frozen
// version 4 schema (test/realpath/migrations/fixtures/v4Schema.ts) holding one buy row and one
// exit_state row for trade_id 99, which has no trades row (inserted with foreign-key enforcement
// off, as a database written by another tool can hold).
//   Correct:  the upgrade is refused with a message naming step 13, the count and trade_id 99.
//   Observed: "FOREIGN KEY constraint failed".
//
// Nothing here touches the network, data/ or any file: the database lives in memory.

import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { migrateSchema } from '../../../src/utils/dbSchema';
import { applyV4Schema } from '../migrations/fixtures/v4Schema';
import { knownBug } from '../harness/knownBug';

describe('AUD-DB-035: an exit_state row with no trades row at schema step 13', () => {
    it('refuses the upgrade with a message that names the rows', (ctx) => {
        const db = new Database(':memory:');
        try {
            applyV4Schema(db);
            db.prepare("INSERT INTO trades (id, token, chain, action, amount_in, tx_hash, status, timestamp) VALUES (1, '0xtoken1', 'eth', 'buy', '0.01', '0xa1', 'pending', 1000)").run();
            db.pragma('foreign_keys = OFF');
            db.prepare("INSERT INTO exit_state (trade_id, entry_price, high_water_mark, original_token_amount, urgency_start_ts) VALUES (99, 1.0, 1.0, '1000', 1000)").run();
            db.pragma('foreign_keys = ON');

            let message: string | null = null;
            try {
                migrateSchema(db);
            } catch (err) {
                message = err instanceof Error ? err.message : String(err);
            }
            knownBug(ctx, 'AUD-DB-035', {
                claim: 'orphan-exit-state-unnamed-abort',
                correct: 'schema version 13 refused: 1 exit_state row(s) have no trades row (trade_id 99); nothing was rebuilt and the whole migration was rolled back. Find out why each row has no trades row before changing it, then run the upgrade again',
                observed: 'FOREIGN KEY constraint failed',
                actual: message,
                expectedPlain: 'The upgrade refuses at step 13 with a message naming the one exit_state row (trade_id 99) that has no trades row.',
                actualPlain: 'The upgrade aborts with SQLite\'s bare "FOREIGN KEY constraint failed", naming no step, table or row.',
            });
            expect(Number(db.pragma('user_version', { simple: true }))).toBe(4);
        } finally {
            db.close();
        }
    });
});
