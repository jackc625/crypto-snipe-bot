// test/realpath/triage/AUD-SCRIPTS-013.test.ts
// Phase 24 plan 24-22 Task 5 (card OD-75, D-120): AUD-SCRIPTS-013 (24-REVIEW.md WR-55, S2).
//
// The finding: on a multi-version range (the operator's real 7 -> 17 upgrade), R9
// (scripts/check-real-db-migration.ts runR9) checks most tables by row count only. The "every other
// table unchanged row for row" checks of entries 8, 12..17 run only when that version is the only or
// the last step; the generic risk-facts comparison is off for any range holding 9, 10 or 11; and
// entry 9's open-position and failed-buy counts run only when 9 is the last step. So on the real run
// a step that rewrites lp_baseline contents, or flips the status of a buy row with a zero amount
// (no exposure change for entry 10 to see), passes R9 on the real copy.
//
// How: the reviewer's two cases on the real runR9, each on a synthetic copy at user_version 7 in a
// fake backup folder under the OS temp folder (allowTempRoot, the seam R9's own self-test uses),
// upgraded to the current version. The migrate hook runs the real migrateSchema and then the bad
// step: (1) it rewrites the lp_baseline row's snapshot_block; (2) it flips a zero-amount open buy
// row from 'pending' to 'sold'.
//   Correct:  R9 fails each run.
//   Observed before the 24-22 fix: R9 passes both.
// Since the fix every table that existed before the run and that no version in the range lists in
// R9_TABLES_CHANGED_BY must keep its content hash, and entry 9's counts run whenever 9 is in the
// range; the claims below are fixedBugs.
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9, type R9Report } from '../../../scripts/check-real-db-migration.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/infra/db/dbSchema.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { tempFolder } from './fixtures/childCase.ts';

/** A fake backup folder whose data/bot.db is at user_version 7 with a buy, a zero-amount open buy and an lp_baseline row. */
function schema7Backup(label: string): string {
    const folder = path.join(tempFolder(label), 'backups', '2026-01-01');
    fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
    const db = new Database(path.join(folder, 'data', 'bot.db'));
    try {
        migrateSchema(db);
        const ins = db.prepare(
            "INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp, dex_name) VALUES (?, 'eth', 'buy', ?, ?, 'pending', ?, 'uniswap-v2')",
        );
        const buy = ins.run('0xtoken1', '0.01', '0xb1', 1000).lastInsertRowid;
        ins.run('0xtoken2', '0', '0xb2', 1100);
        db.prepare(
            `INSERT INTO lp_baseline (trade_id, pool_type, pair_or_pool_address, v2_token0_reserve, v2_token1_reserve, v2_lp_total_supply, snapshot_block, snapshot_ts)
             VALUES (?, 'v2', '0x3333333333333333333333333333333333333333', '1000000000000000000000', '5000000000000000000', '70710678118654752440', 18000001, 1700000012)`,
        ).run(buy);
        db.pragma('user_version = 7');
    } finally {
        db.close();
    }
    return folder;
}

function runWith(folder: string, badStep: string): R9Report {
    return runR9(
        folder,
        CURRENT_SCHEMA_VERSION,
        {
            allowTempRoot: true,
            verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }),
            migrate: (db) => {
                const before = Number(db.pragma('user_version', { simple: true }));
                migrateSchema(db);
                // The bad step runs only on the real upgrade, not on R9's idempotence pass.
                if (before < CURRENT_SCHEMA_VERSION) db.exec(badStep);
            },
        },
        () => undefined,
    );
}

describe('AUD-SCRIPTS-013: R9 on a multi-version range and tables checked by row count only', () => {
    it('a 7 -> current run whose step rewrites an lp_baseline row fails R9', (ctx) => {
        const r = runWith(schema7Backup('scripts-013-lp'), 'UPDATE lp_baseline SET snapshot_block = snapshot_block + 1');
        // closes-finding: AUD-SCRIPTS-013
        fixedBug(ctx, 'AUD-SCRIPTS-013', {
            claim: 'lp-baseline-rewrite-passes-r9',
            correct: { r9Passes: false },
            actual: { r9Passes: r.result === 'pass' },
        });
        // Correct-behavior detail: the failure names the table and the declared-changes rule.
        expect(
            r.failures.some((f) =>
                f.startsWith(`table lp_baseline changed across the upgrade, and no version in 8..${CURRENT_SCHEMA_VERSION} declares that it changes`),
            ),
            JSON.stringify(r.failures),
        ).toBe(true);
    });

    it("a 7 -> current run whose step flips a zero-amount open buy's status fails R9", (ctx) => {
        const r = runWith(schema7Backup('scripts-013-status'), "UPDATE trades SET status = 'sold' WHERE token = '0xtoken2'");
        // closes-finding: AUD-SCRIPTS-013
        fixedBug(ctx, 'AUD-SCRIPTS-013', {
            claim: 'zero-amount-status-flip-passes-r9',
            correct: { r9Passes: false },
            actual: { r9Passes: r.result === 'pass' },
        });
        // Correct-behavior detail: entry 9's open-position count names the difference.
        expect(
            r.failures.some((f) => f.startsWith('R9_ASSERTIONS[9]: open positions 1, expected 2 + 0')),
            JSON.stringify(r.failures),
        ).toBe(true);
    });
});
