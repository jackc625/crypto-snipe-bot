# 24-23 slice 1 hand-off (Tasks 1-2, plus the D-279 extra item)

## Result

- Task 1 (tracer): AUD-DB-031 (WR-32) fixed. The R9 record on the real baseline copy, `r9/24-23-atomic-migrate.json`, is committed: result pass, schema 7 -> 17, verify-prod-untouched verdict "untouched".
- Extra item: the 24-22 D-279 observation is registered as AUD-DB-040 (S3, EXPOSURE, area DB, card OD-74 D-54, population addition wave D) and fixed in the same upgrade sequence.
- Task 2: AUD-DB-035 (IN-27) and AUD-DB-034 (IN-26) fixed.
- Every finding followed the same steps: a RED commit that recorded `set-triage --outcome confirmed`, a behavior commit with the fix and the fixedBug conversion, then a docs commit with `set-triage --outcome fixed`. `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage.
- Acceptance checks:
  - `grep -v '^\s*//' src/utils/dbSchema.ts | grep -c 'stampUserVersion(db, '` prints 17.
  - `grep -c "schema version 13 refused" src/utils/dbSchema.ts` prints 1.
- `check.ts --stage phase24` was not run. It should now be fail=100: three registered findings are fixed, and AUD-DB-040 was added and fixed in this slice.

## Commits

- 5202aa3b test(24-23): AUD-DB-031 RED, a re-run after a failed migration converts buy amounts twice
- 5ac77450 behavior(24-23): migrateSchema runs every step in one transaction and stamps each step's version (Fixes: AUD-DB-031)
- 2f58dab3 docs(24-23): AUD-DB-031 triage fixed (fix 5ac77450)
- 046237ee docs(24-23): register AUD-DB-040, db:upgrade rewrites 'mainnet' after the version 11 link backfill
- c8361a95 test(24-23): AUD-DB-040 RED, the upgrade leaves an 'eth' sell unlinked from its 'mainnet' buy
- 87a40d1b behavior(24-23): the upgrade rewrites stored 'mainnet' rows to 'eth' before the schema steps (Fixes: AUD-DB-040)
- 40580470 docs(24-23): AUD-DB-040 triage fixed (fix 87a40d1b)
- 06122561 docs(24-23): R9 record on the real baseline copy after the atomic migration and the 'mainnet' order fix
- 67d32b19 test(24-23): AUD-DB-035 RED, an orphan exit_state row aborts step 13 with no id
- b1d8787b behavior(24-23): schema step 13 refuses by name when an exit_state row has no trades row (Fixes: AUD-DB-035)
- e6558f10 docs(24-23): AUD-DB-035 triage fixed (fix b1d8787b)
- 52955ad9 test(24-23): AUD-DB-034 RED, db:upgrade leaves the database owner unclaimed
- 33c2dedd behavior(24-23): db:upgrade claims the configured wallet as the database owner inside its transaction (Fixes: AUD-DB-034)
- 3f376d3b docs(24-23): AUD-DB-034 triage fixed (fix 33c2dedd)
- (this file) docs(24-23)

## Findings fixed

- **AUD-DB-031 (WR-32), fix 5ac77450.**
  - `migrateSchema` now runs the unexported `migrateSchemaSteps` inside one `db.transaction(...)()`. Under db:upgrade's BEGIN EXCLUSIVE that is a SAVEPOINT.
  - Each `if (version < N)` ends with the unexported `stampUserVersion(db, N)` (17 calls).
  - No step's SQL changed, and the final user_version write is kept.
  - Result: a failed step rolls back every earlier step together with user_version, so the re-run converts each amount once.
- **AUD-DB-040 (new; D-279), fix 87a40d1b.**
  - `runUpgradeTransaction` now runs `normalizeLegacyMainnetRowsOn` right before the schema steps, but only when a trades table exists.
  - `runLegacyDataUpgrade` still runs after the steps, for the JSON import and its 'mainnet' rows.
  - `legacy.mainnetNormalized` is the sum of both rewrites, so R9's "rewrite count = the copy's 'mainnet' rows" check is unchanged.
  - Result: step 11's chain-keyed backfill links an 'eth' sell to its 'mainnet' buy.
- **AUD-DB-035 (IN-27), fix b1d8787b.**
  - Inside step 13's column guard, before the `exit_state_new` rebuild, the step lists the exit_state rows that have no trades row.
  - If any exist, it throws: `schema version 13 refused: <n> exit_state row(s) have no trades row (trade_id <first 20 ids>[, and N more]); nothing was rebuilt and the whole migration was rolled back. Find out why each row has no trades row before changing it, then run the upgrade again`.
- **AUD-DB-034 (IN-26), fix 33c2dedd.**
  - `UpgradeTransactionOptions.ownerWallet?`: after the steps and the legacy step, `UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL` runs with the address lower-cased. A value that is not 0x plus 40 hex digits throws, and the upgrade rolls back.
  - db-upgrade.ts passes `wallet`, which is `walletAddress()`, the address whose process lock it holds. R9 passes none.
  - No new refusal was added.

## Tests run

- Each triage file ran alone as RED (the recorded knownBug value was observed), then after its fix (the fix signal "now behaves correctly"), then green after conversion.
- At the end of the slice:
  - Together: test/realpath/triage/AUD-DB-031, -040, -035, -034, AUD-SCRIPTS-014 and test/realpath/migrations. Result: 6 files, 34 tests, 0 failed, 0 unhandled, exit 0.
  - unit+integration (once): 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The 16 rail `net-deny` entries are the same count as the earlier integration runs (21:14 and 20:47 ledgers), so they are a known baseline.
- `check-real-db-migration.ts --self-test`: PASS 25/25. It was run after each upgrade-sequence change.
- tsc `--noEmit` (tsconfig.json and tsconfig.bot.json): exit 0.
- check-realpath-mocks: 0 violations (237 files).
- check-commit-taxonomy: RESULT PASS (848 judged, 0 violations).
- R9 on the real copy (Task 1 verify command): `R9 PASS schema 7 -> 17`. Rows equal, kill switch unchanged, second migration unchanged, older build refused, `legacy_upgrade {mainnet_normalized: 0, json_imported: 0}`, work folder removed. "Risk facts equal false" is expected: see D-292.

## New and converted test files

- New, converted to fixedBug in each fix commit:
  - test/realpath/triage/AUD-DB-031.test.ts
  - test/realpath/triage/AUD-DB-040.test.ts
  - test/realpath/triage/AUD-DB-035.test.ts
  - test/realpath/triage/AUD-DB-034.test.ts (a railed db-upgrade.ts child, about 60 s)
- New register file: .planning/audit/findings/AUD-DB-040.json. Also changed: phase24-population.json (one addition row) and decisions/OD-74.json (findings list).

## What the next slice needs

- Slice 2 is Tasks 3-4.
- Operator safety: the live `npm run db:upgrade` must still wait for WR-31 (Task 3) and 24-28's IN-39. WR-32, IN-26 and IN-27 are now committed. No executor runs it.
- The upgrade sequence (`runUpgradeTransaction`) is now: BEGIN EXCLUSIVE, inHold, the 'mainnet' rewrite of stored rows, migrateSchema (atomic, with per-step stamps), runLegacyDataUpgrade, the owner claim (when ownerWallet is passed), the user_version check, COMMIT.
- A new schema step must end with `stampUserVersion(db, N)`. As before, it must also add its tables to `R9_TABLES_CHANGED_BY` and its `R9_ASSERTIONS` entry in the same commit.
- The R9 record was taken after AUD-DB-031 and AUD-DB-040, before Task 2. Task 2's changes cannot change it:
  - IN-27 fires only on an orphan exit_state row, and the record shows `exit_state_rows` 0.
  - R9 passes no ownerWallet.
  - The record's before and after hashes equal 24-21's real run.

## Decisions and deviations

- D-286 (deviation): the card said to number decisions from D-280, but 24-22 slice 3 had already used D-280..D-285. This slice starts at D-286 so no number is used twice.
- D-287: the new finding is AUD-DB-040, not -039. 24-22's registration commit reserved DB-039 for IN-31, which the plan now carries to Phase 29.
- D-288: AUD-DB-040 is graded S3 (unreachable today, per D-279) with capital impact EXPOSURE (a missing link misstates cost-basis exposure and loss). Its registration is its own docs commit before its RED.
- D-289: the AUD-DB-040 test uses the frozen version 4 schema, whose trades table is the one a version 7 database has. On that schema step 11 really adds its columns, unlike a synthetic copy that is already current and has user_version set back to 7.
- D-290: AUD-DB-040's fix is in runUpgradeTransaction, not migrateSchema.
  - D-54 keeps the rewrite out of migrateSchema and the import path.
  - db.ts and db-init.ts migrate only empty databases.
  - It changes only the historical link backfill for a mixed pair, so it does not change what the bot buys or sells, or when. No STOP.
- D-291: the R9 self-test case that 24-22 switched to a same-chain pair is left as it is.
- D-292: I checked R9's "risk facts equal false" before accepting the run. The record says `changed_on_purpose_by: [9, 10, 11]`, and its pre and post sha256 equal final-7-to-current.json (24-21's real run) byte for byte.
- D-293: the IN-27 refusal advises finding out why a row has no trades row, not deleting it, because an orphan row may hold a real position's monitoring state. The check sits inside step 13's column guard, so it runs only when the rebuild would run.
- D-294: IN-26 has no new operator refusal, and db:upgrade's printed lines are unchanged. A database that is already current ("nothing to upgrade") is not claimed by db:upgrade; the bot's start claims it, as before.
- D-295: the AUD-DB-034 test uses the R9 self-test's schema 7 shape (current tables, user_version 7). The script's probe needs an initialised database, and db_meta's owner is NULL either way.
- D-296: AUD-DB-031 and -035 use in-memory databases. The orphan row is inserted with foreign_keys OFF and then switched back ON.
- D-297: I kept the root-pin guard as a scratchpad script, extracted from the card byte for byte with `echo PIN OK` appended. I ran it before the first edit and before every commit, and every run printed PIN OK.
- No new S0/S1 finding. No rail or harness file changed.
