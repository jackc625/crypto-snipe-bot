// test/realpath/triage/AUD-SCRIPTS-023.test.ts
// Phase 24 plan 24-31 Task 2 (card OD-75, ruling D-120): AUD-SCRIPTS-023 (24-REVIEW.md WR-101).
//
// The finding: on the operator's real range (a copy at user_version 7, so 8..current), R9
// (scripts/check-real-db-migration.ts runR9) gives `trades` no content hash, because versions 9, 10 and
// 11 declare it (R9_TABLES_CHANGED_BY and the WR-55 rule), and its columns `status` and `amount_in` are
// judged only in aggregate: entry 9 by counts, entry 10 by integer format and by sums over pending buys
// and losing sell pairs, and entry 11 leaves both out of its byte-for-byte compare when the copy was
// below version 10. A sold, profitable buy (in no sum) whose amount_in a units-step defect writes in
// gwei, or two rows with the same amount whose statuses are swapped, passes R9.
//
// How: the reviewer's case on the real runR9 (the R9 self-test's shape: a fake backup folder under the
// OS temp folder, allowTempRoot and a verifyBackup that reports the fixture verified, the seams R9's own
// self-test uses), on a copy at user_version 8 (so 9 and 10 are in the range) holding a sold buy with a
// profitable sell, a sold buy and a pending buy of the same amount. The migrate hook runs the real
// migrateSchema and then, on the first pass only (R9's idempotence pass changes nothing), plants one
// defect:
//   - amount: the sold profitable buy's amount_in written as gwei (0.5 ETH -> '500000000');
//   - status: the sold buy and the pending buy swap statuses (same amount, same chain).
// A run with no defect passes (the path check).
//   Correct:  each defect run fails, naming the row(s) (entry 10 for amount_in, entry 9 for status).
//   Observed: both defect runs print R9 PASS.
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9, type R9Report } from '../../../scripts/check-real-db-migration';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { knownBug } from '../harness/knownBug';
import { tempFolder } from './fixtures/childCase';

interface Rows {
    soldProfitableBuy: number;
    soldBuy: number;
    pendingBuy: number;
}

/** A fake backup folder whose data/bot.db is at user_version 8 with native (pre-version-10) buy amounts. */
function version8Backup(label: string): { folder: string; rows: Rows } {
    const folder = path.join(tempFolder(`scripts-023-${label}`), 'backups', '2026-01-01');
    fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
    const db = new Database(path.join(folder, 'data', 'bot.db'));
    try {
        migrateSchema(db);
        const ins = db.prepare("INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES (?, 'eth', ?, ?, ?, ?, ?, ?, ?, 'uniswap-v2')");
        const soldProfitableBuy = Number(ins.run('0xtokena', 'buy', '0.5', null, null, '0xa1', 'sold', 1000).lastInsertRowid);
        ins.run('0xtokena', 'sell', '1000', '600000000000000000', '1000000000000000', '0xa2', 'sold', 1100);
        const soldBuy = Number(ins.run('0xtokenb', 'buy', '0.2', null, null, '0xb1', 'sold', 1200).lastInsertRowid);
        const pendingBuy = Number(ins.run('0xtokenc', 'buy', '0.2', null, null, '0xc1', 'pending', 1300).lastInsertRowid);
        db.pragma('user_version = 8');
        return { folder, rows: { soldProfitableBuy, soldBuy, pendingBuy } };
    } finally {
        db.close();
    }
}

/** runR9 on the copy with the real migrateSchema and, on the first pass only, `defect` (sql run after the steps). */
function r9(label: string, defect?: (rows: Rows) => string): { report: R9Report; rows: Rows } {
    const { folder, rows } = version8Backup(label);
    const report = runR9(
        folder,
        CURRENT_SCHEMA_VERSION,
        {
            allowTempRoot: true,
            verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }),
            migrate: (db) => {
                const before = Number(db.pragma('user_version', { simple: true }));
                migrateSchema(db);
                if (defect && before < CURRENT_SCHEMA_VERSION) db.exec(defect(rows));
            },
        },
        () => undefined,
    );
    return { report, rows };
}

describe('AUD-SCRIPTS-023: R9 and the trades rows of the real 7 -> current range', () => {
    it('R9 fails a units step that writes a sold profitable buy in gwei, and a status swap of two same-amount buys, naming the rows', (ctx) => {
        // The path check: the same copy with no defect passes.
        const clean = r9('clean').report;
        expect(clean.failures).toEqual([]);
        expect(clean.versions_asserted).toEqual(expect.arrayContaining([9, 10, 11]));

        const amount = r9('amount', (r) => `UPDATE trades SET amount_in = '500000000' WHERE id = ${r.soldProfitableBuy}`);
        const status = r9('status', (r) => `UPDATE trades SET status = 'pending' WHERE id = ${r.soldBuy}; UPDATE trades SET status = 'sold' WHERE id = ${r.pendingBuy}`);
        knownBug(ctx, 'AUD-SCRIPTS-023', {
            claim: 'trades-status-and-amount-unchecked-per-row',
            correct: { amountRun: 'fail', amountNamesRow: true, statusRun: 'fail', statusNamesRows: true },
            observed: { amountRun: 'pass', amountNamesRow: false, statusRun: 'pass', statusNamesRows: false },
            actual: {
                amountRun: amount.report.result,
                amountNamesRow: amount.report.failures.some((x) => x.startsWith('R9_ASSERTIONS[10]:') && x.includes('amount_in') && new RegExp(`\\b${amount.rows.soldProfitableBuy}\\b`).test(x)),
                statusRun: status.report.result,
                statusNamesRows: status.report.failures.some(
                    (x) => x.startsWith('R9_ASSERTIONS[9]:') && x.includes('status') && new RegExp(`\\b${status.rows.soldBuy}\\b`).test(x) && new RegExp(`\\b${status.rows.pendingBuy}\\b`).test(x),
                ),
            },
            expectedPlain: 'R9 compares every buy row\'s amount_in with parseEther of its old value and every row\'s status with its expected value, and fails naming the rows.',
            actualPlain: 'R9 judges status and amount_in only through counts and sums, so a gwei amount on a sold profitable buy and a status swap of two same-amount buys pass.',
        });
    });
});
