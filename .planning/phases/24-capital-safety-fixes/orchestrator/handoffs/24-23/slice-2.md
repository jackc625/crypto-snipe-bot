# 24-23 slice 2 hand-off (Tasks 3-4)

## Result

- Task 3: AUD-DB-030 (WR-31) and AUD-DB-038 (IN-30) fixed.
- Task 4: AUD-DB-033 (WR-34), AUD-DB-028 (CR-17) and AUD-DB-037 (IN-29) fixed.
- Every finding followed the same steps: a RED commit that recorded `set-triage --outcome confirmed`, a behavior commit with the fix and the fixedBug conversion, then a docs commit with `set-triage --outcome fixed`. `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage, with one exception explained in D-298.
- Acceptance checks:
  - `grep -c "GLOBAL_CROSS_KEY_RULES" src/utils/envNumber.ts` prints 8 (3 or more were required).
  - Edited existing tests change only values (see D-307).
  - No test opened data/.
- `check.ts --stage phase24` was not run.

## Commits

- 52c2e96b test(24-23): AUD-DB-030 RED, the older-schema refusal checkpoints the database it refuses
- 78dbfbfe test(24-23): AUD-DB-038 RED, a failed probe copy opens the live database
- 1c4e48e6 behavior(24-23): the database refusals are made on the probe copy before any read-write open (Fixes: AUD-DB-030)
- 5790a3da docs(24-23): AUD-DB-030 triage fixed (fix 1c4e48e6)
- 12243c64 behavior(24-23): a failed probe copy is retried once in a fresh probe folder, then the probe fails closed (Fixes: AUD-DB-038)
- 36526a25 docs(24-23): AUD-DB-038 triage fixed (fix 12243c64)
- 2d0e3777 test(24-23): AUD-DB-033 RED, malformed MEV values pass the settings check and are read loosely
- eccd9322 test(24-23): AUD-DB-028 RED, exit-killing timing values pass the settings check and the boot
- 09d2875e test(24-23): AUD-DB-037 RED, a stale warn threshold above the error threshold is accepted
- 2034f917 behavior(24-23): the five numeric MEV keys are read through the strict parser (Fixes: AUD-DB-033)
- 1a3b9856 docs(24-23): AUD-DB-033 triage fixed (fix 2034f917)
- 4d6ce938 behavior(24-23): the exit timing settings refuse values that abandon exits, and the watchdog must cover one confirm window plus one RPC bound (Fixes: AUD-DB-028)
- 9f2f86a7 docs(24-23): AUD-DB-028 triage fixed (fix 4d6ce938)
- fb483f55 behavior(24-23): a stale warn threshold above the error threshold refuses the boot and fails the preflight settings check (Fixes: AUD-DB-037)
- 01352bc0 docs(24-23): AUD-DB-037 triage fixed (fix fb483f55)
- (this file) docs(24-23)

## Findings fixed

- **AUD-DB-030 (WR-31), fix 1c4e48e6.**
  - `probeExistingDb(p, legacyCwd?)` now also reads `pendingLegacyItems` on the probe copy. The result is in `DbProbe.pendingLegacy`, which is null when it was not read (a missing or empty file, or no legacyCwd).
  - Before any read-write `new Database`, `openGuardedDb` runs `assertCurrentAndNoPendingUpgrade` on the probe. This happens in both modes. It is skipped only for version 0 or null, which is a fresh Vitest database; outside Vitest, version 0 is already refused by `assertDbOpenable`.
  - A refusal raised after the read-write open (REPLACED, NEWER, UNINITIALISED, or the new OLDER re-read) throws without `db.close()`.
  - db.ts dropped its post-open refusal and its close, and passes `legacyCwd: process.cwd()`.
- **AUD-DB-038 (IN-30), fix 12243c64.**
  - `readSchemaFactsNoTouch` now calls `readSchemaFactsFromProbeCopy`. That function makes a fresh probe folder, copies the main file and the -wal, reads the copy and removes the folder.
  - If that fails, it runs once more in a new folder. If the retry fails too, it throws.
  - The branch that read the live file is deleted.
- **AUD-DB-033 (WR-34), fix 2034f917.**
  - ENV_NUMBER_SPECS gains these keys:

    | Key | Default | Range |
    | --- | --- | --- |
    | MEV_CONFIRM_WINDOW_MS | 45000 | 1..2147483647 ms, whole numbers |
    | MEV_CONFIRM_POLL_MS | 4000 | 1..2147483647 ms, whole numbers |
    | MEV_SELL_MAX_PRIORITY_FEE_GWEI | 25 | above 0 up to 100000 gwei, at most 9 decimals |
    | MEV_BUY_MAX_PRIORITY_FEE_GWEI | 25 | above 0 up to 100000 gwei, at most 9 decimals |
    | MEV_BUY_TARGET_BLOCKS | 3 | 1..8, refused outside the range instead of clamped |

  - `buildReconcileConfig` and `bundleTargetBlocks` now read these keys with `readEnvNumber`.
  - flashbots.ts calls `bundleTargetBlocks()` at both of its read sites.
  - `MEV_RECONCILE_DEFAULTS` now points at the spec defaults.
  - Deleted: `parsePositiveInt`, `parsePositiveNumber`, `parsePositiveIntClamped` and the envNumberScan ALLOW entry (ALLOW is now `[]`).
- **AUD-DB-028 (CR-17), fix 4d6ce938.**
  - New minimums, with defaults unchanged:
    - WATCHDOG_BUDGET_MS: 50000
    - NONCE_LOCK_PRIORITY_WAIT_MS: 120000
    - NONCE_LOCK_WAIT_MS: 400000
  - New exported `GLOBAL_CROSS_KEY_RULES`. These rules run:
    - in `assertEnvNumbers`, at the boot (bot.ts:3455). The first failing rule throws the new `EnvCrossKeyError` (code `ENV_CROSS_KEY_INVALID`, `keys`).
    - in `collectEnvProblems`, with the error key written as `keys.join(' + ')`. A rule is skipped when one of its keys already has its own error.
  - Rule 1 requires `WATCHDOG_BUDGET_MS >= MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS`.
  - src/preflight.ts is untouched by Task 4.
- **AUD-DB-037 (IN-29), fix fb483f55.** Rule 2 requires `STALE_WARN_SEC <= STALE_ERROR_SEC`; equal values are allowed.

## Tests run

- Each new triage file was run alone three times:
  - RED: the recorded knownBug value was observed.
  - After its fix: the "now behaves correctly" signal appeared.
  - After conversion: green.
- Both verify sets together (Tasks 3 and 4), plus AUD-DB-006, AUD-DB-025 and AUD-DB-007: 10 files, 36 tests, 0 failed, 0 unhandled, exit 0. The 10 files are:
  - AUD-DB-030, -038, -033, -028, -037
  - AUD-ANTIRUG-017
  - txSettle
  - AUD-DB-006, -025, -007
- Integration test dbGuards.test.ts alone after the WR-31 fix: 24/24 passed.
- unit+integration, run once at the end: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The rail `countsByKind` totals are identical to slice 1's run (net-deny 16, db-tripwire 21, data-access-blocked 24, and so on), so they are the known baseline.
- tsc `--noEmit` (tsconfig.json and tsconfig.bot.json): exit 0.
- check-realpath-mocks: 0 violations (242 files).
- check-commit-taxonomy: RESULT PASS (865 judged, 0 violations).
- `check-real-db-migration.ts --self-test`: PASS 25/25. It was run after the type-only `pendingLegacy: null` line was added to it.
- Triage after the last set-triage: `RESULT PASS stage=triage fail=0 pending=0 warn=0`.

## New and converted test files

- New, converted to fixedBug in each fix commit:
  - test/realpath/triage/AUD-DB-030.test.ts (uses the AUD-DB-006 child fixtures/dbImportWrites.ts `import`; no new mode)
  - test/realpath/triage/AUD-DB-038.test.ts (new `copy-fails` mode in fixtures/dbProbeChild.ts)
  - test/realpath/triage/AUD-DB-033.test.ts
  - test/realpath/triage/AUD-DB-028.test.ts (two claims; the second is a real in-process boot through AUD-ANTIRUG-017-boot.ts)
  - test/realpath/triage/AUD-DB-037.test.ts
- Existing tests changed:
  - test/realpath/triage/AUD-ANTIRUG-017.test.ts (range text)
  - test/realpath/txSettle.test.ts test 9
  - test/unit/exitEngine/antiRugBounded.test.ts
  - test/unit/envNumberScan.test.ts (ALLOW entry deleted)
  - test/unit/mevStrategies/inclusionReconciliationConfig.test.ts (c) (D-304)

## What the next slice needs

- Slice 3 is Task 5, and it writes the plan's SUMMARY. All ten registered findings of Tasks 1-4, plus AUD-DB-040, are now fixed.
- Operator safety:
  - WR-31 is now committed, so all four 24-23 prerequisites of the live `npm run db:upgrade` are in: WR-32, IN-26, IN-27 and WR-31.
  - The upgrade still waits for 24-28's IN-39. No executor runs it.
- User Setup item for the SUMMARY: the operator's real `.env` could not be read here. If it sets any of the following outside the new bounds, the boot and preflight now refuse it, naming the key:
  - WATCHDOG_BUDGET_MS below 50000, or below MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS
  - NONCE_LOCK_WAIT_MS below 400000
  - NONCE_LOCK_PRIORITY_WAIT_MS below 120000
  - STALE_WARN_SEC above STALE_ERROR_SEC
  - a malformed or out-of-range value of a MEV key from the AUD-DB-033 table

  Before the next start, `npm run preflight` lists any such value.
- For 24-27 (CR-07):
  - `GLOBAL_CROSS_KEY_RULES` rule 1 keeps the default WATCHDOG_BUDGET_MS (60000) valid as the floor.
  - No rule refuses the defaults.
  - 24-27 adds no rule here.
- `assertEnvNumbers(env, specs, rules)` gained a third parameter. It defaults to `GLOBAL_CROSS_KEY_RULES` only with the shipped table; a caller's own spec table runs no rules.

## Decisions and deviations

- D-298: the AUD-DB-033 RED commit (2d0e3777) was made after `check.ts --stage triage` had printed `RESULT FAIL fail=3`.
  - I diagnosed it before going on. The triage check reads the working tree, which still held the uncommitted AUD-DB-028 and AUD-DB-037 RED test files. Their findings had no triage record yet (3 orphan knownBug calls).
  - The committed tree at 2d0e3777 has neither file.
  - The two RED commits that followed recorded those triage outcomes, and the check printed PASS. From then on, each set-triage was followed by its own triage check.
- D-299: the AUD-DB-030 database is the frozen version 4 schema.
  - It was checkpointed, then automatic checkpoints were turned off (`wal_autocheckpoint = 0`) and one row was committed into the -wal.
  - The main file and the -wal were copied while the setup connection was still open. The test holds no connection while the child runs.
  - A refused import is the fixture's exit 3 with the message, and the test reads it as the measured refusal.
- D-300: `openGuardedDb`'s re-read through the write handle now also refuses an older version, for an in-place change between the probe and the open. It does not check pending legacy data again after the open; the dev+ino identity check covers a replaced file.
- D-301: `DbProbe.pendingLegacy` is a required field.
  - The two probe literals outside dbPath.ts got `pendingLegacy: null` (type-only): src/preflight.ts and scripts/check-real-db-migration.ts.
  - Neither file changed otherwise.
- D-302: AUD-DB-038's injection goes only through the fixture's fs seam.
  - live-opens is counted by a recorder on better-sqlite3's shared `Database.prototype.pragma` in the child. The recorder changes no behavior.
  - The retry covers any failure of the first probe, whether a copy error or a torn-copy read, with no delay.
- D-303: the MEV tip ceilings' maximum is 100000 gwei, the gas-price ceilings' maximum. A unit test uses 1000. The time keys keep min 1 ms, as the plan says.
- D-304 (deviation): inclusionReconciliationConfig.test.ts (c) pinned the bug's fallback (-7 and not-a-number became 25). It was inverted to the refusal, naming the key. The file is not in the plan's file list; it is the counterpart of an old pin of the bug.
- D-305: .env.example now states the new bounds on these lines:
  - MEV_BUY_TARGET_BLOCKS
  - WATCHDOG_BUDGET_MS
  - NONCE_LOCK_WAIT_MS
  - NONCE_LOCK_PRIORITY_WAIT_MS
  - STALE_WARN_SEC

  Only the descriptions changed: defaults are unchanged, and envExampleSpecs (AC-62) passes.
- D-306: a failing global rule throws a new `EnvCrossKeyError` and not an `EnvNumberError`, because that class's constructor needs one key's spec. bot.ts lets it reject the boot like any other refusal.
- D-307: the existing-test edits are values only, plus one comment:
  - antiRugBounded: the budget changed from '1000' to '60000', its fake-timer steps from 500/700/1200 to 59_500/700/60_200, and the comment on the budget line.
  - txSettle test 9: the lock wait changed from '5000' to '400000', and its wait window from 30_000 to 430_000 (simulated time; the run takes about 13 s with the other two files).
- D-308: AUD-DB-028 has two claims.
  - `timing-bounds-accept-exit-killing-values` checks the settings and boot checks, and includes rule 1 with WATCHDOG_BUDGET_MS=55000.
  - `boot-starts-with-60ms-watchdog` is the real boot.
- D-309: the comments in src/config.ts (around lines 178 and 213) still name parsePositiveInt and parsePositiveNumber. They are stale comment text only, and the file is outside the plan's list, so they are left for a later cleanup.
- D-310: as in slice 1, the root-pin guard ran as a scratchpad script extracted byte for byte from the card, with `echo PIN OK` appended. Every run (before the first edit and before every commit) printed PIN OK.
- No new S0/S1 finding. No rail or harness file changed, and no finding was registered.
