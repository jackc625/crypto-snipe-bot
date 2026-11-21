# 24-22 slice 3 hand-off (Task 5, the plan's last slice)

## Result

- Task 5: AUD-SCRIPTS-014 (WR-56), -016 (IN-54), -013 (WR-55) and -019 (IN-58) fixed, in that order. Each has a RED commit that recorded `set-triage --outcome confirmed`, a behavior commit with the fix and the fixedBug conversion, and a docs commit with `set-triage --outcome fixed`. `check.ts --stage triage` printed RESULT PASS stage=triage fail=0 pending=0 warn=0 after every set-triage.
- G7 is closed: all 9 SCRIPTS findings of 24-22 are triage fixed.
- `check.ts --stage phase24` (once, after 5e9d8a95): exactly `RESULT FAIL stage=phase24 through=D fail=103 pending=0 warn=0`. That is 103 FAIL lines, none of them SCRIPTS, all "no triage record". They belong to plans 24-23..24-28.
- Acceptance: `grep -c runUpgradeTransaction scripts/db-upgrade.ts` prints 4.

## Commits

- bd0ecac7 test(24-22): AUD-SCRIPTS-014 RED, R9 skips db:upgrade's transaction and 'mainnet' rewrite
- a34cc6e6 behavior(24-22): R9 runs db:upgrade's own upgrade transaction on its copy, 'mainnet' rewrite included (Fixes: AUD-SCRIPTS-014)
- f7330eab docs(24-22): AUD-SCRIPTS-014 triage fixed (fix a34cc6e6)
- 7d65d424 test(24-22): AUD-SCRIPTS-016 RED, a failed post-commit JSON rename makes db:upgrade exit 2
- 0daac71f behavior(24-22): db:upgrade reports a failed post-commit JSON rename as a warning and exits 0 (Fixes: AUD-SCRIPTS-016)
- 2bf489de docs(24-22): AUD-SCRIPTS-016 triage fixed (fix 0daac71f)
- 9f0bcda7 test(24-22): AUD-SCRIPTS-013 RED, R9 passes an lp_baseline rewrite and a zero-amount status flip
- e8a9111d behavior(24-22): R9 holds every undeclared table to its content hash and counts entry 9 on any range through 9 (Fixes: AUD-SCRIPTS-013)
- cda94153 docs(24-22): AUD-SCRIPTS-013 triage fixed (fix e8a9111d)
- 38247c0b test(24-22): AUD-SCRIPTS-019 RED, R9's sweep deletes a live run's work folder
- 3125bea6 behavior(24-22): the R9 sweep removes a work folder only when its run's pid is no longer a process (Fixes: AUD-SCRIPTS-019)
- 5e9d8a95 docs(24-22): AUD-SCRIPTS-019 triage fixed (fix 3125bea6)
- (this file and 24-22-SUMMARY.md) docs(24-22)

## Findings fixed

- **AUD-SCRIPTS-014 (WR-56), fix a34cc6e6.** New `src/utils/dbUpgrade.ts` with `runUpgradeTransaction(db, cwd, { inHold?, migrate?, current? })`. It runs, in order: BEGIN EXCLUSIVE, inHold, migrate (default migrateSchema), runLegacyDataUpgrade, a user_version check, COMMIT. Any error after BEGIN causes ROLLBACK and a rethrow. A failed BEGIN throws `UpgradeBeginError` with SQLite's error as `cause`.
  - db-upgrade.ts runs its upgrade through it and keeps every refusal. The changed-since-backup check runs as inHold and throws a local `ChangedSinceBackupError`, which is rolled back and then refused.
  - runR9 runs it on the copy with cwd set to the work folder, both for the upgrade and for the idempotence pass.
  - runR9 reads its pre-facts through the new export `foldedPreFacts`: R9_PRE_FACTS with `normalizeLegacyMainnetRowsOn` applied inside a transaction that is rolled back.
  - New report field `legacy_upgrade: { mainnet_normalized, json_imported }`. R9 fails when the rewrite count differs from the copy's 'mainnet' rows, or when anything was imported.
- **AUD-SCRIPTS-016 (IN-54), fix 0daac71f.** After COMMIT, a throw from finishLegacyJsonRename is caught. The connection is closed. The upgraded line says `(NOT renamed, see the warning)` and is followed by `WARNING: .bot-state.json was imported but could not be renamed (<reason>); rename it by hand`. The exit is 0.
- **AUD-SCRIPTS-013 (WR-55), fix e8a9111d.**
  - New export `R9_TABLES_CHANGED_BY`, which lists per version the tables its step changes or creates: 8 db_meta, 9-11 trades, 12 buy_intents, 13-14 exit_state, 15 exit_attempts, 16 antirug_breaker, 17 antirug_dryrun_events.
  - runR9 fails when a table that existed before the run changes its content hash and nothing declares the change. A declaration is a version in the range, or the legacy rewrite or import (which declare trades).
  - R9_ASSERTIONS[9] now checks these counts whenever 9 is in the range: open positions, held rows with no dex_name, failed buys, trades and exit_state rows, and landed failed buys.
  - The native-unit exposure and loss checks stay limited to a run whose last step is 9.
- **AUD-SCRIPTS-019 (IN-58), fix 3125bea6.** New export `workFolderRunEnded(name)`: a folder named r9-work-<pid>-<hex> is swept only when `process.kill(pid, 0)` throws ESRCH. A live pid, EPERM, any other error, or a name with no pid keeps the folder, and the kept folder is logged. This covers both R9 and the R10 rehearsal.

## Tests run

- Each triage file ran alone as RED (the knownBug observed passed), then after its fix (fix signal "now behaves correctly"), then green after conversion.
- All four together at the end: test/realpath/triage/AUD-SCRIPTS-013, -014, -016, -019. Result: 4 files, 5 tests, 0 failed, 0 unhandled.
- `check-real-db-migration.ts --self-test`: PASS 25/25. Before this slice it was 20/20. The slice added WR-56 ×1, WR-55 ×3 and IN-58 ×1 cases, and changed the leftover case's pid.
- test/realpath/migrations/migrations.golden.test.ts: 29/29. It imports R9_ASSERTIONS, whose entry 9 changed, so this one related file was run (D-282).
- unit+integration (once, after 5e9d8a95): 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. This includes test/integration/dbUpgrade.test.ts on the refactored script.
- tsc `--noEmit` (tsconfig.json and tsconfig.bot.json): exit 0. check-realpath-mocks: 0 violations (233 files). check-commit-taxonomy on the real history: RESULT PASS (832 judged, 0 violations).

## New and converted test files

- New, converted to fixedBug in each fix commit: test/realpath/triage/AUD-SCRIPTS-013.test.ts (two claims), AUD-SCRIPTS-014.test.ts, AUD-SCRIPTS-016.test.ts, AUD-SCRIPTS-019.test.ts.
- New source module: src/utils/dbUpgrade.ts.

## What the next slice needs

- 24-22 is done. Next is 24-23 (DB findings). Its tracer runs the real-copy R9 and must expect these new behaviours:
  - R9 now runs db:upgrade's own transaction.
  - It holds every undeclared table to its content hash.
  - It reports `legacy_upgrade`.
- Evidence the real copy should still pass: in r9/final-7-to-current.json (24-21's real run), every table the new rule checks kept its hash: chain_state, exit_state, lp_baseline, pause_state, sqlite_sequence. trades (declared) changed, and legacy_mainnet_rows was 0.
- A new schema step must add its tables to R9_TABLES_CHANGED_BY in the commit that adds the step, as well as its R9_ASSERTIONS entry.
- WR-57's fix SHA for 24-29 (T-24-12002): 5d6ce15f05a0c25ba148937045952533d7fd28db.

## Decisions and deviations

- D-274: R9's 'mainnet' fold applies the upgrade's own rewrite statement inside a rolled-back transaction. It does not add the 'mainnet' key into 'eth', because partial-sell matching and the loss join both key on chain, so a key sum could be wrong.
- D-275 (deviation, Rule 3): AUD-SCRIPTS-016 makes the rename fail with a read-only .bot-state.json.bak (EPERM on Windows), not a directory. backup-state.ts requires .bot-state.json.bak to be a file, so a directory stops at DB_UPGRADE_BACKUP_FAILED before the rename. A probe rename in the same temp folder proves the condition first, so the test fails loudly anywhere the rename would succeed.
- D-276: runUpgradeTransaction checks user_version against `current` (R9 passes hooks.current ?? CURRENT_SCHEMA_VERSION), as db:upgrade does. R9's own `--expect-version` comparison stays a separate failure, so the self-test's 7-to-8 case keeps working.
- D-277: R9's idempotence pass reruns the whole upgrade transaction, legacy step included, not migrateSchema alone.
- D-278: R9 runs the legacy step with the work folder as its working folder. The backup set has no .bot-state.json, so any import fails R9.
- D-279 (observed, not registered): db:upgrade runs the 'mainnet' rewrite after the schema steps. So the version 11 link backfill would leave a 'mainnet' buy unlinked from an 'eth' sell-side row. R9 now reports that divergence: a synthetic self-test pair showed it, and that case was then changed to a same-chain pair.
  - It is unreachable. Since Phase 4 the rewrite ran at every import, before any trading, and the JSON import adds only buys, only into an empty table, so no database holds a mixed pair.
  - The real baseline copy has 0 'mainnet' rows (r9/final-7-to-current.json).
- D-280: R9_TABLES_CHANGED_BY lists created tables as well as rewritten ones. The legacy rewrite or import declares trades only when it changed something.
- D-281: entry 9's native-unit exposure and realized-loss checks stay limited to a run whose last step is 9, because version 10 changes the units and R9_ASSERTIONS[10] states them in wei. The status counts are unit-free and run on any range through 9.
- D-282: I ran migrations.golden.test.ts once because it imports R9_ASSERTIONS. This is one related file, not the realpath suite.
- D-283: IN-58 treats only ESRCH as a finished run. The self-test's leftover folder now uses pid 2147483646, which is never a process (a Windows pid is a multiple of 4, and it is above any POSIX pid_max). The old 9999 could be a live Windows pid.
- D-284: I kept the root-pin guard as a scratchpad script whose logic is verbatim (comment lines trimmed) and ran it before the first edit and before every commit. Every run printed PIN OK.
- D-285: AUD-SCRIPTS-016 imports test/integration/fixtures/tempRepo.ts and runs test/integration/fixtures/dbUpgradeChild.ts, so the script runs exactly as dbUpgrade.test.ts runs it. Neither file was changed.
- Noise seen, not from this slice: during unit+integration, test/integration/midRunWalletCheck.test.ts logs "No selectPendingDryRunEvents export is defined on the db mock". The bot's dry-run outcome loop catches and logs it, and the tests pass. This slice touched neither that test nor src/bot.ts or src/anti-rug.
- No new finding was registered. No rail or harness file changed.
