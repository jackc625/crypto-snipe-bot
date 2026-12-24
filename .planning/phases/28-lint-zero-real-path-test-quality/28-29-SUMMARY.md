---
phase: 28-lint-zero-real-path-test-quality
plan: 29
subsystem: testing
tags: [unit, config, chain-registry, risk, database, migrations, vi-stubEnv, test-rewrite]
status: complete
requires:
  - phase: 28-28
    provides: the gate's PENDING map at 55 entries
provides:
  - test/unit/chainRegistry, chainRegistry/antiRugConfig, configEnvVar and riskManager rewritten in place with nothing banned faked and env only through vi.stubEnv
  - test/helpers/testDb.ts createTestDbAtVersion / makeTestDbDir / removeTestDbDir / openBotDbOn (older databases built by the production migration's own steps; the bot's database module opened on a file)
  - test/helpers/riskRows.ts (positions written by the bot's own write paths, in wei)
  - AUD-TESTU-015, -017, -018, -019 and -023 closed
affects: [28-34 wave gate]
actuals:
  tokens: 15280
  tasks: 3
  commits: 7
plan_head_before: 10b82f1cd8f812323d7cbf5266b085863db11d99
plan_head_after: b4af8c0f2d20abb46c751d65a37eae90dc7e377e
tech-stack:
  added: []
  patterns:
    - "A migration test builds its older database with the production steps (createTestDbAtVersion), seeds it in that shape, runs runUpgradeTransaction (the body of npm run db:upgrade), then opens the bot's database module on the file through DB_PATH set with vi.stubEnv (openBotDbOn) to run the bot's own statements"
    - "Risk and P&L cases write positions with the bot's write paths (insertTradeInTransaction + setBuyGasWei, upsertExitState, recordLandedExitSell, updateTradeStatusById) and clear them between cases"
    - "A process.exit spy typed as a function returning never that throws, with no cast"
key-files:
  created:
    - test/helpers/riskRows.ts
  modified:
    - test/unit/chainRegistry.test.ts
    - test/unit/chainRegistry/antiRugConfig.test.ts
    - test/unit/configEnvVar.test.ts
    - test/unit/riskManager.test.ts
    - test/unit/db.test.ts
    - test/unit/db/exitFailedHeldMigration.test.ts
    - test/unit/db/lpBaselineMigration.test.ts
    - test/unit/db/pauseStateMigration.test.ts
    - test/helpers/testDb.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-015.json
    - .planning/audit/findings/AUD-TESTU-017.json
    - .planning/audit/findings/AUD-TESTU-018.json
    - .planning/audit/findings/AUD-TESTU-019.json
    - .planning/audit/findings/AUD-TESTU-023.json
key-decisions:
  - "28-29: AUD-TESTU-023 is closed by removing configEnvVar's database and exit-manager fakes (D-07), not by giving the fake factory the current statement names: the exit engine case now loads the real database module, so every statement the exit engine imports is the real one"
  - "28-29: the migration tests run the whole real upgrade (runUpgradeTransaction from the seeded version to the current one), not one step alone; their 7 production-module cases are merged into the cases that now open the bot's database module on the upgraded file"
  - "28-29: three db.test.ts P&L cases are covered (D-09) by real-path tests: total exposure by AUD-DB-002 › partial-sell-makes-exposure-negative, the chain's exposure by AUD-DB-013 › exposure-subtracts-proceeds, the daily loss of losing partial sells by AUD-DB-013 › partial-sell-charged-full-cost"
requirements-completed: [TEST-06, TEST-07]
duration: 17min
completed: 2026-12-22
---

# Phase 28 Plan 29: Config, registry, risk and database tests on real code Summary

The 4 config, registry and risk files (64 cases) and the database tests now run on real code. Nothing banned is faked, and env is set only through `vi.stubEnv`. The risk and P&L cases read positions that the bot's own write paths stored in wei. The three migration tests run the real upgrade on databases that the production steps built and seeded, then run the bot's own statements on the result. All five findings are closed. No rewritten test failed on the real code, and no new finding came up.

## Tasks

| Task | Commit | Files |
|------|--------|-------|
| 1 (tracer) chainRegistry | 5d8c6ce2 | test/unit/chainRegistry.test.ts |
| 2 antiRugConfig | 82d83c55 | test/unit/chainRegistry/antiRugConfig.test.ts |
| 2 configEnvVar (Fixes: AUD-TESTU-023) | f081748e | test/unit/configEnvVar.test.ts |
| 2 riskManager | 4c7d190f | test/unit/riskManager.test.ts, test/helpers/riskRows.ts (new) |
| 3 db.test (Fixes: AUD-TESTU-017) | 68a1d4e7 | test/unit/db.test.ts |
| 3 migration tests (Fixes: AUD-TESTU-018, -019, -015) | 2e71ea3c | test/helpers/testDb.ts, test/unit/db/*.test.ts |
| 3 register | b4af8c0f | the five finding records |

Each Task 1-2 commit removes its file's PENDING entry and updates its 28-FAKES-LIST.md row and 28-PRUNE-LIST.md. PENDING went from 55 to 51 files.

## Case accounting

- chainRegistry 16, antiRugConfig 28, configEnvVar 12 and riskManager 8 (64): rewritten in place with the same cases.
- db.test.ts: the P&L block's 9 cases became 6 rewritten and 3 covered (rows in 28-PRUNE-LIST.md). The 6 rewritten cases are the three getPnL cases, the cross-match case, the daily-loss offset case (dailyRealizedLossWei) and the per-event series (pnlEvents). Its other 23 cases already ran on createTestDb, the production migration's schema. Their only change is `must()` in place of non-null assertions.
- exitFailedHeldMigration 8 to 5, lpBaselineMigration 12 to 10, pauseStateMigration 12 to 10. The 7 production-module cases were merged into the cases that now open the bot's module (rows in 28-PRUNE-LIST.md).
- Tally: unit 1037 to 1027 (10 deleted: 3 covered, 7 merged).

## AUD-TESTU-023: the factory keys

The old fake factory named `listChainStops`, `insertChainStop`, `deleteChainStop`, `insertExitState`, `getExitState` and `updateExitState`. Two of them, `insertExitState` and `updateExitState`, no longer exist. With the fake removed, the exit engine case loads the real database module. That module supplies every statement the exit modules import:

`appendExitAttemptHash`, `deleteClosedTradeExitStates`, `deleteExitState`, `deleteTradeById`, `getExitAttempt`, `getExitState`, `getLpBaseline`, `getTradeById`, `hasUnresolvedExitAttempt`, `insertExitAttempt`, `insertTrade`, `markExitAttemptReorgedOut`, `markExitFailedHeld`, `parseExitAttemptHashes`, `rebaselineExitState`, `recordLandedExitSell`, `resetExitFailures`, `resolveExitAttempt`, `runInTransaction`, `selectOtherExitAttemptsOnChain`, `selectUnresolvedExitAttempts`, `updateTradeBlockById`, `updateTradeStatus`, `updateTradeStatusById`, `upsertExitState`. The chain-stop statements come from the same real module.

## AUD-TESTU-015 closure check

Of the 11 named files, 4 are gone: attemptBudget, failedExitBalanceTruth, antiRugBounded and flashbotsMultiBuilder, which were rewritten into other files by 28-16 to 28-20. The other 7 (inclusionReconciliationConfig, configEnvVar, chainRegistry, antiRugConfig, v3Abis, riskManager and antiRugLiveGate) contain no direct assignment to or delete from the env object. All of them use `vi.stubEnv`, 61 calls in total. Searched with Grep. The acceptance grep (`process.env[` in chainRegistry, configEnvVar and riskManager) finds nothing.

## Checks run

- Test files, one run each unless noted:
  - chainRegistry 16/16.
  - antiRugConfig + configEnvVar + riskManager: 40/40, with riskManager failing all 8 (see Deviation 2).
  - riskManager after its fix: 8/8.
  - configEnvVar + antiRugConfig after a lint fix to both: 40/40.
  - exitFailedHeldMigration: 5/5.
  - lpBaseline + pauseState migrations: 20/20.
  - Final Task 3 run (db.test, helpers.smoke, test/unit/db, and dbTripwireSetup, which imports testDb.ts): 76/76.
- `npm run typecheck`: passed after each task.
- `--noUncheckedIndexedAccess` typecheck over the changed files: 0 errors.
- `npm run check:realpath-mocks`: 0 violations and 0 stale PENDING entries after each task.
- ESLint (`no-unnecessary-condition` off) on every changed test and helper file: 0 problems.
- `check.ts --stage triage`: RESULT PASS (fail 0, pending 0, warn 0). The five records are status fixed with a phase-28 triage.
- No full suite was run (W2, 28-34). Every database is a temporary file or in-memory database, removed after each case. No test touches data/, the real .env or the network. No src/ file changed.

## Deviations from Plan

1. **[Plan text] AUD-TESTU-023 closed by removing the fake.** The plan said configEnvVar "gains the factory keys it lacks". D-07 bans the database fake, so the factory is deleted, and the real module supplies every key (listed above).
2. **[Rule 3 - blocking] riskManager logger mock.** The first run failed all 8 cases with `logger.info is not a function`: the real database module logs its migration lines at init. The allowed logger mock gained the root `info/warn/debug/error`. No assertion changed.
3. **[Plan text] Where `Fixes: AUD-TESTU-015` sits.** The plan puts it on "the last env commit", which is 2e71ea3c (`openBotDbOn` sets DB_PATH through `vi.stubEnv`). The last of the 11 named files was finished in 4c7d190f (riskManager), which carries no Fixes line. check.ts judges a phase-28 record by a fix commit that carries the line, so the record names 2e71ea3c.
4. **New helper test/helpers/riskRows.ts** (not in files_modified). riskManager.test.ts and db.test.ts share it. It is the same write sequence that test/integration/api/risk.test.ts uses.
5. **helpers.smoke.test.ts unchanged.** Since 23-03 it has been built by the production migration and has asserted `CURRENT_SCHEMA_VERSION`, which is the AUD-TESTU-018 ask. db.test.ts was in the same state, and AUD-TESTU-018 closes on the testDb.ts commit.
6. **No 28-FAKES-LIST.md rows for db.test.ts and the migration tests.** They are not in Table B, held no banned fake and had no PENDING entry. Their changes are recorded in 28-PRUNE-LIST.md.
7. **The cross-match case asserts the correct behavior.** The old case pinned buy #1 seeing buy #2's sell, a known issue. Since schema version 11, a sell names its buy (`buy_trade_id`, AUD-DB-013 fixed), so the case now asserts that each buy sees only its own sell. The bug is fixed, so this is a plain assertion, not a knownBug test.
8. **Lint-only edits:**
   - antiRugConfig's unused `UNCX_V3_BASE` constant was removed.
   - antiRugConfig's Test 20 exit spy now throws instead of returning undefined. Without the cast it must return never, and any exit still fails the case.
   - configEnvVar's `expect.arrayContaining` matcher moved into a typed constant.

No gate or checker script changed apart from removing the four PENDING entries.

## Findings

None new.

## Known Stubs

None.

## Self-Check: PASSED

All files in key-files exist. Commits 5d8c6ce2, 82d83c55, f081748e, 4c7d190f, 68a1d4e7, 2e71ea3c and b4af8c0f are in HEAD's history.
