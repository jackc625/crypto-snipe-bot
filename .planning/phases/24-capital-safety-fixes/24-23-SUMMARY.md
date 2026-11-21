---
phase: 24-capital-safety-fixes
plan: 23
subsystem: database, settings, risk limits, redaction
tags: [sqlite, migration, envNumber, risk, redaction, triage]
status: complete
requires:
  - phase: 24-22
    provides: the registered G5 findings (AUD-DB-028..038, AUD-ROOT-012)
provides:
  - atomic migrateSchema with per-step stampUserVersion; v13 orphan refusal; db:upgrade claims the owner in its transaction
  - database refusals made on the probe copy before any read-write open; probe copy retried once, then fails closed
  - five MEV keys on the strict parser; raised timing minimums; GLOBAL_CROSS_KEY_RULES (watchdog, stale pair)
  - unknown-share positions count their whole cost as deployed; LP-removal cap 99; per-currency exposure note; wider secret masking
affects: [24-27, 24-28, 24-29, 29]
actuals:
  tokens: 29000
  tasks: 5
  commits: 45
plan_head_before: 70d72c75c501fa6773d8d8db5b3d25eda09af855
plan_head_after: 427b45d587ad36a46791bb97fca0cf3f90f6c59b
key-files:
  created:
    - test/realpath/triage/AUD-DB-028.test.ts .. AUD-DB-038.test.ts, AUD-DB-040.test.ts, AUD-ROOT-012.test.ts
    - .planning/phases/24-capital-safety-fixes/r9/24-23-atomic-migrate.json
  modified:
    - src/utils/dbSchema.ts
    - src/utils/dbUpgrade.ts
    - src/utils/dbPath.ts
    - src/utils/db.ts
    - src/utils/envNumber.ts
    - src/utils/mevStrategies/reconciliation.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/riskManager.ts
    - src/utils/redact.ts
    - src/config.ts
    - .env.example
key-decisions:
  - "D-286..D-297 (slice 1), D-298..D-310 (slice 2), D-311..D-317 (slice 3): one line each below"
requirements-completed: [CAP-06, CAP-10, CAP-14, CAP-17]
---

# Phase 24 Plan 23: G5 database, settings, risk and redaction fixes Summary

Thirteen findings fixed, each with a real-path failing test first: the schema migration is atomic per run, the database refusals no longer write the database they refuse, the MEV and timing settings are strict and cross-checked, open exposure no longer hides capital whose sold share is unknown, the LP-removal threshold cannot disable signal 1, and secrets are masked in more forms.

## Findings fixed

| Finding | Review | Fix commit | What changed |
| --- | --- | --- | --- |
| AUD-DB-031 | WR-32 | 5ac77450 | migrateSchema runs every step in one transaction, stamping user_version per step |
| AUD-DB-040 | new (D-279) | 87a40d1b | 'mainnet' rows are normalised before the schema steps, so step 11 links them |
| AUD-DB-035 | IN-27 | b1d8787b | step 13 refuses, naming them, exit_state rows with no trades row |
| AUD-DB-034 | IN-26 | 33c2dedd | db:upgrade claims db_meta's owner inside its own transaction |
| AUD-DB-030 | WR-31 | 1c4e48e6 | the older-schema and pending-legacy refusals are made on the probe copy before any read-write open |
| AUD-DB-038 | IN-30 | 12243c64 | a failed probe copy retries once in a fresh folder, then fails closed |
| AUD-DB-033 | WR-34 | 2034f917 | the five numeric MEV keys go through the strict parser |
| AUD-DB-028 | CR-17 | 4d6ce938 | exit timing minimums raised; the watchdog must cover one confirm window plus one RPC bound |
| AUD-DB-037 | IN-29 | fb483f55 | STALE_WARN_SEC above STALE_ERROR_SEC refuses the boot and fails preflight |
| AUD-DB-032 | WR-33 | 44b404d6 | a pending position whose sold share cannot be computed keeps its whole cost deployed |
| AUD-DB-029 | WR-30 | 17f6da03 | <CHAIN>_ANTIRUG_LP_REMOVAL_PCT at most 99 |
| AUD-ROOT-012 | WR-35 | 8724c1c5 | the MAX_TOTAL_EXPOSURE note says per native currency |
| AUD-DB-036 | IN-28 | fca93dab | every secret-named key is masked in text; a long hex key in its 0x and bare forms |

- R9 record: r9/24-23-atomic-migrate.json, result pass, schema 7 to 17, verify-prod-untouched "untouched".
- Triage: `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=91 pending=0 warn=0`, exactly the expected count (103 at 24-22 end, +1 AUD-DB-040 registered, -13 fixed here); none of the 91 rows is a 24-23 finding.
- Carried: IN-31 (reverted-gas in the daily loss) to Phase 29, as the plan's table says; IN-32..IN-34 to Phase 29.

## Tests

- New, each converted to fixedBug in its fix commit: test/realpath/triage/AUD-DB-028, -029, -030, -031, -032, -033, -034, -035, -036, -037, -038, -040 and AUD-ROOT-012 .test.ts.
- Existing tests changed: AUD-ANTIRUG-017.test.ts (range text), txSettle.test.ts test 9, unit exitEngine/antiRugBounded, unit envNumberScan (ALLOW entry deleted), unit mevStrategies/inclusionReconciliationConfig (c).
- Re-recorded: test/realpath/recordings/env/{ETH,BSC,BASE,ARB}_ANTIRUG_LP_REMOVAL_PCT.json (range text only).
- Final unit+integration run: 166 files, 1521 tests, 0 failed, 0 unhandled. tsc clean on both configs; check-realpath-mocks 0 violations; check-commit-taxonomy PASS.

## Decisions

- D-286: decisions numbered from D-286, since 24-22 had used D-280..D-285.
- D-287: the new finding is AUD-DB-040; DB-039 stays reserved for IN-31.
- D-288: AUD-DB-040 graded S3, capital impact EXPOSURE; registered in its own docs commit before its RED.
- D-289: the AUD-DB-040 test uses the frozen version 4 schema, where step 11 really adds its columns.
- D-290: AUD-DB-040 is fixed in runUpgradeTransaction, not migrateSchema.
- D-291: the R9 self-test case 24-22 switched to a same-chain pair is left as it is.
- D-292: R9's "risk facts equal false" checked before acceptance: changed on purpose by steps 9-11, hashes equal 24-21's real run.
- D-293: the IN-27 refusal advises finding out why a row is orphaned, not deleting it.
- D-294: IN-26 adds no new operator refusal; db:upgrade's printed lines are unchanged.
- D-295: the AUD-DB-034 test uses the R9 self-test's schema 7 shape.
- D-296: AUD-DB-031 and -035 use in-memory databases (orphan inserted with foreign_keys off).
- D-297: the root-pin guard ran as a byte-for-byte scratchpad copy of the card's guard (also D-310, D-317).
- D-298: a transient triage FAIL came from uncommitted RED test files in the working tree; diagnosed, then each set-triage was followed by its own check.
- D-299: the AUD-DB-030 database is the frozen version 4 schema with a committed row held in the -wal.
- D-300: openGuardedDb's post-open re-read also refuses an older version.
- D-301: DbProbe.pendingLegacy is required; two probe literals got a type-only `pendingLegacy: null`.
- D-302: AUD-DB-038's injection goes only through the fixture's fs seam; live opens counted by a recorder.
- D-303: the MEV tip ceilings' maximum is 100000 gwei; the time keys keep min 1 ms.
- D-304 (deviation): inclusionReconciliationConfig (c) pinned the old fallback; it now expects the refusal, naming the key.
- D-305: .env.example states the new bounds; defaults unchanged.
- D-306: a failing global rule throws the new EnvCrossKeyError (code ENV_CROSS_KEY_INVALID).
- D-307 (deviation): two existing tests needed more than a value change: antiRugBounded's fake-timer steps and comment, txSettle test 9's wait window.
- D-308: AUD-DB-028 has two claims (settings checks, and a real boot).
- D-309: stale comment text in src/config.ts naming the deleted parsers is left for a later cleanup.
- D-311: after each Task 5 fix, the neighbouring tests it could break were run once (money-path exposure, a recorded message, the masking every operator message uses).
- D-312: AUD-DB-032 measures two positions: the reviewer's NULL total and a known total with a partial of unknown sold units.
- D-313: AUD-DB-029 fixed by `max: 99`, not by changing the detector to `>=`.
- D-314: the four re-recorded env files are in the AUD-DB-029 behavior commit.
- D-315: for a name-only secret key, the 8-character minimum also applies to each URL part.
- D-316: a set-triage note was reworded after the secret-read hook read ".env.example" in it as a path.

## Deviations from Plan

- D-304 and D-307 above. No other deviation; no new S0/S1 finding; no rail or harness file changed.

## User Setup Required

1. The live `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` now has every 24-23 fix it waited for (WR-32, IN-26, IN-27, WR-31), but it must still wait for 24-28's IN-39 schema step. 24-29 records when it is safe. Do not run it yet.
2. Settings outside the new bounds now refuse the boot, naming the key:
   - WATCHDOG_BUDGET_MS below 50000, or below MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS
   - NONCE_LOCK_PRIORITY_WAIT_MS below 120000
   - NONCE_LOCK_WAIT_MS below 400000
   - MEV_BUY_TARGET_BLOCKS outside 1-8, or a malformed MEV value (MEV_CONFIRM_WINDOW_MS, MEV_CONFIRM_POLL_MS, the two MEV priority-fee ceilings)
   - STALE_WARN_SEC above STALE_ERROR_SEC
   - <CHAIN>_ANTIRUG_LP_REMOVAL_PCT above 99

   Before the next start, `npm run preflight` lists any such value (24-29 re-runs R10).

## Self-Check: PASSED

All four new Task 5 test files and the R9 record exist; all 13 fix commits are ancestors of HEAD.
