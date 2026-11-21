// test/realpath/triage/AUD-DB-040.test.ts
// Phase 24 plan 24-23 Task 1 (card OD-74, D-120): AUD-DB-040 (S3; observed by the 24-22 executor as
// D-279, registered in 24-23).
//
// The finding: src/utils/dbUpgrade.ts runUpgradeTransaction, the sequence npm run db:upgrade and R9
// run, applies the schema steps first and the legacy 'mainnet' -> 'eth' rewrite (runLegacyDataUpgrade)
// only after them. Step 11's backfill links each sell-side row to the latest landed buy of the same
// token AND the same chain, so a buy row still stamped 'mainnet' never matches its sell row stamped
// 'eth': the sell keeps buy_trade_id NULL and the buy keeps position_token_units NULL, and the
// cost-basis risk formulas read that position without its link.
//
// How: the reviewer-style case on the real runUpgradeTransaction, on a database file under the OS
// temp folder at the frozen version 4 schema (test/realpath/migrations/fixtures/v4Schema.ts; its
// trades table is the one a version 7 database has, since steps 5-7 do not touch trades) holding a
// closed position: a buy row stamped 'mainnet' (0.01 ETH, sold) and its sell row stamped 'eth'
// (5000 token units). The working folder holds no .bot-state.json, so nothing is imported.
//   Correct:  the sell links to the buy (buy_trade_id 1) and the buy's position total is 5000.
//   Observed: buy_trade_id NULL and position_token_units NULL.
//
// Nothing here touches the network, data/ or the real baseline backup; the database file is under
// the OS temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runUpgradeTransaction } from '../../../src/utils/dbUpgrade';
import { applyV4Schema } from '../migrations/fixtures/v4Schema';
import { knownBug } from '../harness/knownBug';
import { tempFolder } from './fixtures/childCase';

describe("AUD-DB-040: db:upgrade and a 'mainnet' buy with an 'eth' sell", () => {
    it("links the 'eth' sell to its 'mainnet' buy when the upgrade crosses version 11", (ctx) => {
        const folder = tempFolder('db-040');
        const db = new Database(path.join(folder, 'bot.db'));
        try {
            applyV4Schema(db);
            const ins = db.prepare('INSERT INTO trades (id, token, chain, action, amount_in, amount_out, tx_hash, status, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            ins.run(1, '0xtoken1', 'mainnet', 'buy', '0.01', null, '0xa1', 'sold', 1000);
            ins.run(2, '0xtoken1', 'eth', 'sell', '5000', '9000000000000000', '0xa2', 'sold', 1100);

            const result = runUpgradeTransaction(db, folder);

            const sell = db.prepare('SELECT buy_trade_id FROM trades WHERE id = 2').get() as { buy_trade_id: number | null };
            const buy = db.prepare('SELECT chain, position_token_units FROM trades WHERE id = 1').get() as { chain: string; position_token_units: string | null };
            knownBug(ctx, 'AUD-DB-040', {
                claim: 'mainnet-buy-unlinked-from-eth-sell',
                correct: { sellBuyTradeId: 1, buyPositionTokenUnits: '5000' },
                observed: { sellBuyTradeId: null, buyPositionTokenUnits: null },
                actual: { sellBuyTradeId: sell.buy_trade_id, buyPositionTokenUnits: buy.position_token_units },
                expectedPlain: "The upgrade rewrites the 'mainnet' buy to 'eth' before step 11, so the sell links to its buy and the buy's position total is 5000 token units.",
                actualPlain: "Step 11 runs while the buy is still stamped 'mainnet', so the 'eth' sell is left with no buy link and the buy with no position total.",
            });
            expect(buy.chain).toBe('eth');
            expect(result.legacy.mainnetNormalized).toBe(1);
            expect(result.legacy.jsonImported).toBe(0);
        } finally {
            db.close();
        }
    });
});
