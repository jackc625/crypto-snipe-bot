// test/realpath/triage/AUD-SCRIPTS-024.test.ts
// Phase 24 plan 24-31 Task 2 (card OD-74, ruling D-54): AUD-SCRIPTS-024 (24-REVIEW.md IN-86).
//
// The finding: runUpgradeTransaction rewrites every stored 'mainnet' trades row to 'eth' before the
// schema steps (24-23, AUD-DB-040), and R9 (scripts/check-real-db-migration.ts runR9) folds its
// pre-facts to match, but `preTables`, the table hashes the per-version entries receive, is read before
// that fold. Each entry's "only step" branch requires every other table to keep its preTables hash, so
// a copy one version behind that still holds 'mainnet' rows fails on trades ("table trades changed
// across the version N step") and R9 refuses a valid upgrade.
//
// How: the reviewer's case on the real runR9 (the R9 self-test's shape: a fake backup folder under the
// OS temp folder, allowTempRoot and a verifyBackup that reports the fixture verified), on a copy at
// user_version CURRENT - 1 holding a 'mainnet' buy and its 'mainnet' sell (wei amounts, as every row
// from version 10 on is), with the real migrateSchema.
//   Correct:  R9 passes (the only change to trades is the rewrite db:upgrade makes on purpose).
//   Observed: R9 fails with "table trades changed across the version <current> step".
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9 } from '../../../scripts/check-real-db-migration';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { knownBug } from '../harness/knownBug';
import { tempFolder } from './fixtures/childCase';

describe("AUD-SCRIPTS-024: R9 on a one-version-behind copy holding 'mainnet' rows", () => {
    it("R9 passes a single-step upgrade of a copy holding 'mainnet' rows", (ctx) => {
        const folder = path.join(tempFolder('scripts-024'), 'backups', '2026-01-01');
        fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
        const db = new Database(path.join(folder, 'data', 'bot.db'));
        try {
            migrateSchema(db);
            const ins = db.prepare("INSERT INTO trades (token, chain, action, amount_in, amount_out, gas_cost, tx_hash, status, timestamp, dex_name) VALUES (?, 'mainnet', ?, ?, ?, ?, ?, 'sold', ?, 'uniswap-v2')");
            ins.run('0xtokenm', 'buy', '10000000000000000', null, null, '0xm1', 1000);
            ins.run('0xtokenm', 'sell', '700', '12000000000000000', '1000000000000000', '0xm2', 1100);
            db.pragma(`user_version = ${CURRENT_SCHEMA_VERSION - 1}`);
        } finally {
            db.close();
        }
        const report = runR9(folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }) }, () => undefined);
        knownBug(ctx, 'AUD-SCRIPTS-024', {
            claim: 'single-step-mainnet-copy-refused',
            correct: { result: 'pass', tradesChangedFailure: false, mainnetRewritten: 2 },
            observed: { result: 'fail', tradesChangedFailure: true, mainnetRewritten: 2 },
            actual: {
                result: report.result,
                tradesChangedFailure: report.failures.some((x) => x.includes(`table trades changed across the version ${CURRENT_SCHEMA_VERSION} step`)),
                mainnetRewritten: report.legacy_upgrade?.mainnet_normalized ?? null,
            },
            expectedPlain: "R9 compares the single-step tables against their hashes with the 'mainnet' rewrite db:upgrade makes on purpose folded in, and passes.",
            actualPlain: "R9 compares against the hashes read before the fold, so the rewritten trades table fails the single-step check and a valid upgrade is refused.",
        });
    });
});
