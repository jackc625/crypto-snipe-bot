---
phase: 24-capital-safety-fixes
plan: 14
subsystem: operator-preflight
tags: [redaction, preflight, read-only, db-upgrade, backup, env-settings, d-50, d-54, d-51, d-10, d-17, d-19, ac-61, ac-66, ac-67, ac-74]
status: complete

requires:
  - phase: 24-06
    provides: "the probe copy beside the database and its leftover sweep (D-51), the machine-wide process lock (D-07)"
  - phase: 24-09
    provides: "the numeric env parser and its spec tables (src/utils/envNumber.ts)"
  - phase: 24-11
    provides: "ENV_RULE_KEYS with TELEGRAM_ALLOW_MODE and the dependency-free telegramListenerConfigured"
  - phase: 24-12
    provides: "CROSS_KEY_RULES (anti-rug gas ceiling >= 1.125 x routine), the deleted MEV fee keys"
  - phase: 24-13
    provides: "withSentinelWalletMutex for children that take the sentinel wallet's lock"
provides:
  - "src/utils/redact.ts: redactUrl, redactKnownSecrets, redactText, knownSecretValues, isSecretEnvName"
  - "a failed Telegram alert logs { op: 'notifier.telegram.failed', status, message, err: { code, message } }, redacted, never the axios error (AUD-DB-009)"
  - "every preflight reason and details.err built from an error is redacted (AUD-DB-010)"
  - "src/utils/envNumber.ts collectEnvProblems, DELETED_ENV_KEYS, isSecretSettingName; scripts/preflight.ts two stages (settings, then checks), FAIL/WARN setting lines, SETTING lines with (confirm this value)"
  - "src/preflight.ts preflightDryRun(registry, { dbPath }): the read-only 'db-schema' step through readPreflightDbFacts, a pending upgrade as a NOTE; no static import of src/utils/db.ts (AUD-DB-026)"
  - "src/utils/db.ts refuses DB_REFUSED_OLDER_SCHEMA and DB_REFUSED_PENDING_UPGRADE before any write; migrates and runs the legacy upgrade only for a fresh Vitest database (AUD-DB-006)"
  - "src/utils/dbSchema.ts runLegacyDataUpgrade, pendingLegacyItems, finishLegacyJsonRename, normalizeLegacyMainnetRowsOn; migrateSchema writes user_version only when it changes"
  - "src/utils/dbPath.ts readPreflightDbFacts, assertCurrentAndNoPendingUpgrade"
  - "scripts/db-upgrade.ts and npm run db:upgrade -- --backup-root <folder> (DB_UPGRADE_BOT_RUNNING, DB_UPGRADE_BACKUP_FAILED, DB_UPGRADE_CHANGED_SINCE_BACKUP, DB_UPGRADE_FAILED)"
  - "scripts/check-real-db-migration.ts --preflight-rehearsal; R9_PRE_FACTS legacy_mainnet_rows"
affects: [24-15, 24-21]

actuals:
  tokens: 66209
  tasks: 6
  commits: 20
plan_head_before: f1cc6bcdfb86d71468d15fa955c8604c589a37c0
plan_head_after: 7d4f996fcc92c026dd587b6d1533badc3814785c

tech-stack:
  added: []
  patterns:
    - "Operator-path messages pass through redactText (URLs keep scheme and host; configured secrets removed in every encoding) before they are stored, logged or sent"
    - "A CLI that must name every bad setting runs a dependency-free settings stage first and loads runtime modules with require() only after it"
    - "A read-only check reads the database only through a probe copy beside it; no check imports src/utils/db.ts"
    - "The bot refuses an older or legacy-pending database; the deliberate upgrade (npm run db:upgrade) is the only writer, after a verified backup"
    - "A test that rewinds a harness database to an older version runs the deliberate upgrade (fixtures/deliberateUpgrade.ts) before it restarts"
    - "A test that needs a git work tree writes one by hand (fixtures/tempRepo.ts) because a test may not start git"

key-files:
  created:
    - src/utils/redact.ts
    - scripts/db-upgrade.ts
    - test/unit/redact.test.ts
    - test/realpath/secretRedaction.test.ts
    - test/realpath/preflightKeys.test.ts
    - test/realpath/triage/AUD-DB-009.test.ts
    - test/realpath/triage/AUD-DB-010.test.ts
    - test/realpath/triage/AUD-DB-026.test.ts
    - test/realpath/triage/fixtures/childCase.ts
    - test/realpath/triage/fixtures/notifierFailedAlert.ts
    - test/realpath/triage/fixtures/preflightRpcFailure.ts
    - test/realpath/triage/fixtures/preflightLoadedChild.ts
    - test/realpath/triage/fixtures/preflightDbChild.ts
    - test/realpath/triage/fixtures/deliberateUpgrade.ts
    - test/integration/dbUpgrade.test.ts
    - test/integration/fixtures/tempRepo.ts
    - test/integration/fixtures/dbUpgradeChild.ts
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-DB-009.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-DB-010.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-DB-026.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-DB-006.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/pinned-502d7d5.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/pinned-1e786ef.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/pinned-a57eb94.json
  modified:
    - src/utils/notifier.ts
    - src/preflight.ts
    - scripts/preflight.ts
    - src/utils/envNumber.ts
    - src/utils/db.ts
    - src/utils/dbSchema.ts
    - src/utils/dbPath.ts
    - scripts/check-real-db-migration.ts
    - scripts/red-proof-conversions.ts
    - package.json
    - docs/operations/going-live.md
    - test/integration/dbGuards.test.ts
    - test/unit/envNumber.test.ts
    - test/realpath/triage/AUD-DB-006.test.ts
    - test/realpath/triage/AUD-DB-003.test.ts
    - test/realpath/triage/AUD-DB-013.test.ts
    - .planning/audit/findings/AUD-DB-009.json
    - .planning/audit/findings/AUD-DB-010.json
    - .planning/audit/findings/AUD-DB-026.json
    - .planning/audit/findings/AUD-DB-006.json
    - .planning/audit/ledger/DB.json
    - .planning/audit/ledger/TESTI.json

key-decisions:
  - "D-76: the failed-alert log keeps an err field as a plain { code, message } built from the redacted values, so the Phase 22 refusal rail test (test/unit/rails/notifierRefusal.test.ts) passes unedited; the error object is still never logged"
  - "D-77: an unreadable legacy .bot-state.json makes the legacy upgrade throw DB_UPGRADE_LEGACY_JSON_UNREADABLE before any write (the old import warned and skipped, which would now leave a start refused forever)"
  - "D-78: db:upgrade releases its BEGIN EXCLUSIVE while backup-state.ts copies (on Windows a connection inside a transaction locks part of -shm, which the backup reads: EBUSY, measured), keeps its connection open and idle so no checkpoint happens, retakes the hold and requires the main file and -wal to equal the backup manifest before migrating"
  - "D-79: redaction registers a URL-valued secret's parts (userinfo, path segments, query values) only when at least 4 characters long (the whole value always counts); the secret set is wider than the plan's list (signing keys and Telegram session secrets added)"
  - "D-80: the settings stage also evaluates the boot's two cross-key checks outside CROSS_KEY_RULES (TRAILING_MIN_PCT <= TRAILING_MAX_PCT; each prefix's anti-rug backfill ceiling >= its chunk) with the boot's own words"
  - "D-81: AUD-DB-003's and AUD-DB-013's converted tests, which rewound their harness database to version 8 / 10 and relied on the restart migrating it, now run the deliberate upgrade (migrateSchema + runLegacyDataUpgrade on their own connection) before the restart; their claims and correct/actual text are unchanged"
  - "D-82: AC-67's 'with Telegram unset, preflight still prints the failing-key list' is shown on the operator CLI, where src/config.ts names the unset Telegram keys and no Telegram request is made"

patterns-established:
  - "Redact at the source: every reason built from an error passes through redactText before it is stored in a result"
  - "Two-stage operator CLI: settings stage with only dotenv and the dependency-free parser; runtime modules required inside main()"

requirements-completed: [CAP-06, CAP-17]

coverage:
  - id: D1
    description: "A failed Telegram alert logs no bot token in any encoding (AUD-DB-009)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-009.test.ts#token-logged-on-failed-alert"
        status: pass
      - kind: unit
        ref: "test/unit/rails/notifierRefusal.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "A failed preflight RPC check leaks neither the RPC key nor the bot token in the CLI, the boot path's fatal log or Telegram, in every encoding (AUD-DB-010, AC-66, AC-67)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-010.test.ts#rpc-key-in-preflight-failure"
        status: pass
      - kind: e2e
        ref: "test/realpath/secretRedaction.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/redact.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Preflight names every missing, invalid, cross-key and stale setting in one run before any runtime module loads, and prints every effective value (AC-61)"
    requirement: CAP-06
    verification:
      - kind: e2e
        ref: "test/realpath/preflightKeys.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/envNumber.test.ts#collectEnvProblems (plan 24-14, AC-61)"
        status: pass
    human_judgment: false
  - id: D4
    description: "npm run preflight writes nothing to the database and reports a pending upgrade instead of applying it (AUD-DB-026)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-026.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "Loading the database module never writes; an older schema or pending legacy data is refused naming npm run db:upgrade (AUD-DB-006)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-006.test.ts#import-writes-database"
        status: pass
      - kind: integration
        ref: "test/integration/dbGuards.test.ts#D-54: an existing database is never upgraded or rewritten at import (AUD-DB-006)"
        status: pass
    human_judgment: false
  - id: D6
    description: "npm run db:upgrade upgrades only after a verified backup, never while a bot runs (proven on temp copies only)"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "test/integration/dbUpgrade.test.ts"
        status: pass
    human_judgment: false
  - id: D7
    description: "The R10 preflight rehearsal on an unmigrated copy (check-real-db-migration.ts --preflight-rehearsal)"
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js scripts/check-real-db-migration.ts --self-test (20/20)"
        status: pass
    human_judgment: false

duration: 2h18m
completed: 2026-11-19
---

# Phase 24 Plan 14: Operator preflight path (redaction, read-only preflight, db:upgrade) Summary

**The operator's preflight is now leak-free and read-only: alert and preflight failures pass through one redaction helper, preflight names every bad setting in one run before loading any runtime module, it reads the database only through a probe copy and reports a pending upgrade, the bot refuses an older or legacy-pending database instead of migrating at load, and `npm run db:upgrade` is the one backed-up upgrade step (proven on temp copies only).**

## Performance

- **Duration:** about 2h 18m
- **Started:** 2026-11-19T00:33Z (plan base f1cc6bc)
- **Completed:** 2026-11-19T02:51Z
- **Tasks:** 6 of 6
- **Files changed:** 46 (src 7, scripts 4, test 21, docs and package 2, register and proofs 12)

## Accomplishments

- AUD-DB-009 fixed (5f4fa53): a failed Telegram alert logs only `{ op: 'notifier.telegram.failed', status, message, err: { code, message } }`, redacted; the bot token reaches no log line.
- AUD-DB-010 fixed (3e95962): every preflight reason and `details.err` built from an error is redacted, so neither the CLI, the boot path's fatal log nor its Telegram alerts carry the RPC key (AC-66 in four encodings, AC-67).
- AC-61 (1e786ef): `scripts/preflight.ts` stage 1 (`collectEnvProblems`) names every malformed, out-of-range, missing-required (TELEGRAM_ALLOW_MODE), cross-key and stale (MEV_MAX_PRIORITY_FEE_GWEI, MEV_PRIORITY_FEE_STEP_GWEI) setting in one run, with no chain registry, provider, config, Telegram client, logger or notifier loaded; stage 2 prints every effective value, the gas ceilings with "(confirm this value)".
- AUD-DB-026 fixed (a371008): `src/preflight.ts` no longer imports `src/utils/db.ts`; the CLI reads the database only through a probe copy beside it and prints `NOTE db-schema: schema upgrade pending: <from> → <to>; run npm run db:upgrade (it takes a fresh backup first) before starting the bot`.
- AUD-DB-006 fixed (cb8c892): loading `src/utils/db.ts` never writes; an older schema (DB_REFUSED_OLDER_SCHEMA) and legacy data (DB_REFUSED_PENDING_UPGRADE) are refused before any pragma; the import-time JSON import and 'mainnet' rewrite moved into `runLegacyDataUpgrade`.
- `npm run db:upgrade` (a57eb94): process lock and exclusive hold first, verified backup, byte check against the backup, then migrate, all on temp copies in tests. The R10 rehearsal mode for 24-21 (60d8e24).

## Task Commits

1. **Task 1: redaction helper, AUD-DB-009**: `9baba4f` (refactor: redact.ts and its unit tests), `b7ebcec` (test: RED), `5f4fa53` (behavior, Fixes AUD-DB-009), `b18b1be` (docs: R2 proof), `502d7d5` (behavior, containment: the plain err summary, D-76), `7c4d738` (docs: pinned proof)
2. **Task 2: AUD-DB-010**: `6e9b54e` (test: RED), `3e95962` (behavior, Fixes AUD-DB-010, with secretRedaction.test.ts), `4da70ae` (docs: R2 proof)
3. **Task 3: AC-61 settings stage**: `1e786ef` (behavior, containment, Pinned-by preflightKeys.test.ts), `da43916` (docs: pinned proof)
4. **Task 4: AUD-DB-026**: `42bbeca` (test: RED), `a371008` (behavior, Fixes AUD-DB-026), `c8714d5` (docs: R2 proof)
5. **Task 5: AUD-DB-006**: `cb8c892` (behavior, Fixes AUD-DB-006), `e884fb6` (docs: R2 proof)
6. **Task 6: db:upgrade, rehearsal, proofs**: `a57eb94` (behavior, containment, Pinned-by dbUpgrade.test.ts), `57bbfdf` (docs: pinned proof), `60d8e24` (chore: --preflight-rehearsal), `7d4f996` (docs: ledger re-audit rows)

## Findings fixed (from Fixes: lines)

4 findings, each proved once at its own last fix commit (PROOF VALID, RED twice on its labelled claims, GREEN twice):

| Finding | Fix commit | Proof record | Claims |
|---------|-----------|--------------|--------|
| AUD-DB-009 (S2, OD-57, D-50) | 5f4fa53 | proofs/wave-B/AUD-DB-009.json | token-logged-on-failed-alert |
| AUD-DB-010 (S2, OD-57, D-50) | 3e95962 | proofs/wave-B/AUD-DB-010.json | rpc-key-in-preflight-failure |
| AUD-DB-026 (S2, OD-74, D-54) | a371008 | proofs/wave-B/AUD-DB-026.json | preflight-writes-live-db, preflight-would-migrate |
| AUD-DB-006 (S2, OD-74, D-54) | cb8c892 | proofs/wave-B/AUD-DB-006.json | import-writes-database |

Containment commits with pinned proofs (PROOF VALID): 502d7d5 (pinned-502d7d5.json, test/unit/rails/notifierRefusal.test.ts), 1e786ef (pinned-1e786ef.json, test/realpath/preflightKeys.test.ts), a57eb94 (pinned-a57eb94.json, test/integration/dbUpgrade.test.ts).

## RED runs of the plain cases (not R2-proved; 24-FIX-PROTOCOL.md section 3 step 4)

- `test/realpath/secretRedaction.test.ts` at the pre-fix code (src/preflight.ts and scripts/preflight.ts at 6e9b54e, notifier at b7ebcec): the four AC-66 cases FAILED on "CLI output lines (log lines and their err fields)" (4 leaking lines each); the two AC-67 cases passed before and after (regression guards: config's missing-key list, a keyless URL).
- `test/realpath/preflightKeys.test.ts` before 1e786ef: all five cases FAILED ((a) and (e) "a FAIL line names ... expected undefined", (b) the same, (c) "a WARN line names the deleted key", (d) "every registered key has a SETTING line: [SIGINT_GRACE_MS, ...108 more]"). Case (e) under the named mutation "collectEnvProblems imports the predicate from src/telegramListener.ts": FAILED, 104 node_modules/telegram modules loaded; restored byte for byte.
- `test/integration/dbGuards.test.ts`, the five D-54 cases, at the pre-fix db.ts/dbSchema.ts/dbPath.ts: four FAILED (the older schema migrated, the 'mainnet' row normalized, the JSON imported, the clean database's version rewrite committed); the Vitest creation case passes before and after.
- `test/integration/dbUpgrade.test.ts` with the script absent: 9/9 FAILED (Cannot find module).
- `check-real-db-migration --self-test` rehearsal case under the named mutation "src/preflight.ts loads the database module again" (`import './utils/db'`): FAILED (no pending note), 19/20; restored.
- red-proof-conversions `--group cli-preflight` after 1e786ef (row preflight-imports-bot's find text moved into main(), same mutation): `RED-OK preflight-imports-bot :: test/integration/preflightCli.test.ts :: ... never loads the module that exports startMultiChainBot`.

## New and converted test files (for the Wave B gate's AC-10 repeat run)

New: test/unit/redact.test.ts, test/realpath/triage/AUD-DB-009.test.ts, test/realpath/triage/AUD-DB-010.test.ts, test/realpath/triage/AUD-DB-026.test.ts, test/realpath/secretRedaction.test.ts, test/realpath/preflightKeys.test.ts, test/integration/dbUpgrade.test.ts.
Converted or extended: test/realpath/triage/AUD-DB-006.test.ts (knownBug to fixedBug), test/integration/dbGuards.test.ts (five cases), test/unit/envNumber.test.ts (six cases), test/realpath/triage/AUD-DB-003.test.ts and AUD-DB-013.test.ts (setup: the deliberate upgrade before the restart, D-81).

## Gates

- **Flip gate** (`check-knownbug-flips.ts --head --since f1cc6bc`): `FLIPS OK named=AUD-DB-006,AUD-DB-009,AUD-DB-010,AUD-DB-026 flipped=` (19 non-merge commits at the time).
- **End gate** (`bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>`), final run at 7d4f996: outdir `C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/gate-24-14b` (GATE-RESULT.json there), **GATE_FAIL=0**, verdict pass; 299 files (unit 128, integration 36, realpath 135), 2225/2225 tests (unit 1219, integration 282, realpath 724), 0 failed, 0 skipped, 0 unhandled errors; verify-prod-untouched verdict untouched, manifest equal, ledger ok, run vpu-20261119T023327-852-cf896b, nonLoopbackAllowed 0, telegramAllowed 0; every step ok (three tsc, the suite, recordings compared, both mock gates, census, mutant manifest, commit taxonomy, check.ts triage and phase24 through A, src/scripts/dashboard clean). Only the ledger docs commit 7d4f996 follows the code.
- The first end-gate run at 60d8e24 (outdir `.../scratchpad/gate-24-14`, GATE_FAIL=1, verdict fail) had every test step green (2225/2225, untouched, manifest equal, ledger ok, run vpu-20261119T021421-23260-36339c) and failed only the register: three audit-ledger rows (src/utils/dbPath.ts, src/utils/dbSchema.ts, test/integration/dbGuards.test.ts, all added after the audit base) must be audited at their new last-change SHA. Fixed by the reviewed re-audit rows in 7d4f996 (as 24-06's c9a9ca6 did), then the gate was run again.
- **Census:** `check-signing-census: 24 transaction-signing sites (locked 12, unlocked 12, unknown 0, dead 0), floor 22` (unchanged).
- **Register:** check.ts --stage triage PASS (fail 0, pending 0); --stage phase24 --through-wave A PASS (fail 0, pending 33).
- **phase24 --through-wave B at 7d4f996:** `RESULT PASS stage=phase24 through=B fail=0 pending=33 warn=0`; all 33 pending are wave C entries (AUD-ANTIRUG-003, -004, -005 and the rest of 24-16..24-19's population); nothing of wave B is pending or failing, so 24-15 starts from a clean wave B (promotion to verified, AC-10 and the census ratchet are its own steps).
- tsc root, bot and dashboard clean; both mock gates 0 violations; `git status --porcelain src scripts dashboard` empty.
- `db:upgrade` ran only on temp copies (temp repo-like folders under the OS temp folder); nothing in this plan ran it, the preflight or db-upgrade on the real `.env` or on `data/`.

## Test timing (full run, the end gate's JSON report)

Longest test per new or changed file under the full run, each against its explicit limit: AUD-DB-009 1.9 s (limit 120 s), AUD-DB-010 9.9 s (240 s), AUD-DB-026 4.5 s (120 s), AUD-DB-006 2.5 s (120 s), secretRedaction 9.5 s (240 s), preflightKeys 3.2 s (120 s), dbUpgrade 14.5 s (240 s), dbGuards' new cases under its 90 s limit (the file's longest, 13.6 s, is the existing preflight case with 150 s), AUD-DB-003 3.4 s, AUD-DB-013 2.9 s, redact and envNumber unit cases under 20 ms. None is near half its limit.

## Decisions Made

- **D-76 (AUD-DB-009's log shape vs the Phase 22 rail test).** The fix first dropped the `err` field; `test/unit/rails/notifierRefusal.test.ts` (a rail file, a STOP to edit) reads `err.code` and `err.message`. The safer reading that keeps the rail intact: keep `err` as a plain `{ code, message }` object built from the redacted values. The error object is still never logged. Containment commit 502d7d5, pinned by that rail test.
- **D-77 (unreadable legacy JSON fails closed).** The import-time JSON import warned and skipped a corrupted file and retried at every start; now that a pending JSON refuses the start, skipping would leave the bot refused forever with no message. `runLegacyDataUpgrade` throws `DB_UPGRADE_LEGACY_JSON_UNREADABLE` before any write, naming the file. The live repo holds only `.bot-state.json.bak`.
- **D-78 (db:upgrade's exclusive hold around the backup).** Measured on Windows: a connection inside a transaction locks part of `-shm`, so backup-state.ts's raw read fails EBUSY. The script proves exclusivity with BEGIN EXCLUSIVE, releases it while the backup copies (its connection stays open and idle, so no checkpoint), retakes it, and refuses (`DB_UPGRADE_CHANGED_SINCE_BACKUP`) unless the main file and `-wal` equal the backup manifest. The connection is closed only after the commit, so a refusal leaves the database bytes as they were. Fail-closed and records truthfully; the plan's "hold BEGIN EXCLUSIVE through the backup" is not possible on this platform.
- **D-79 (redaction scope).** A URL-valued secret's parts are registered as bare fragments only when at least 4 characters long (a 1-3 character segment is no provider key, and matching it everywhere would mangle messages; inside URLs `redactUrl` masks every non-allow-listed segment anyway). The secret set adds the signing keys and the Telegram session secrets to the plan's list. Allow list: v1, v2, v3, rpc, ws, wss, mainnet, the chain names, sepolia, sendMessage.
- **D-80 (the boot's other cross-key checks in the settings stage).** TRAILING_MIN_PCT <= TRAILING_MAX_PCT (src/config.ts) and each prefix's anti-rug backfill ceiling >= its chunk (src/chainRegistry.ts) are checked at boot outside CROSS_KEY_RULES; without them a bad pair would crash stage 2 instead of being named with the rest. Mirrored with the boot's words (unit case).
- **D-81 (two converted tests that relied on import-time migration).** AUD-DB-003 zero-balance-landed-row-reopened-or-failed and AUD-DB-013 repeat-token-sells-matched-to-every-buy rewound their harness database to version 8 / 10 and expected the restart to migrate it; after AUD-DB-006 the restart refuses it. They now run the deliberate upgrade first (fixtures/deliberateUpgrade.ts), so each claim still exercises the same version 9 / 11 step; claim names and correct/actual text unchanged. Found by a full realpath run before the AUD-DB-006 commit (the two failures were exactly these setups), so they landed inside that commit.
- **D-82 (AC-67 Telegram unset).** On the operator CLI, src/config.ts names the unset Telegram keys and exits before any check; that is the failing-key list AC-67 asks for, and no Telegram request is made. The boot path cannot run with Telegram unset (config requires it).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] AUD-DB-009's first fix broke a Phase 22 rail test**
- **Found during:** Task 2 (the full unit + integration run)
- **Issue:** 5f4fa53 removed the `err` field the rail test `notifierRefusal.test.ts` reads; the fix commit's gate missed the file (my grep listing was cut by `head`).
- **Fix:** D-76, containment commit 502d7d5 with its pinned proof.
- **Verification:** unit rails/notifierRefusal 2 cases pass; AUD-DB-009 still green.

**2. [Rule 3 - Blocking] A variable named `vitest` in scripts/preflight.ts**
- **Found during:** Task 4 (unit run: realpathMockGate vi-escape x3)
- **Fix:** renamed to `underTestRunner` inside a371008 before committing.

**3. [Rule 3 - Blocking] envOverrides cannot name a deleted key**
- **Found during:** Task 3 (case (c))
- **Fix:** the child fixture sets `MEV_MAX_PRIORITY_FEE_GWEI` in its own env from argv (no rail change).

**4. [Rule 3 - Blocking] db:upgrade's backup under an open transaction (EBUSY)**
- **Found during:** Task 6. **Fix:** D-78.

**5. [Rule 3 - Blocking] The audit ledger needed re-audit rows for three changed files**
- **Found during:** the first end gate. **Fix:** 7d4f996; gate re-run green.

**6. [Rule 2 - Missing critical] dbGuardChild runs with cwd = repo root; the legacy-JSON case needed its own working folder**
- **Fix:** the new cases spawn the same child with process.execPath, ts-node and a temp cwd.

---

**Total deviations:** 6 auto-fixed (1 bug, 4 blocking, 1 missing critical). **Impact:** none on money; each kept a safety boundary (rail tests and rail limits unedited).

## Issues Encountered

- `docs/operations/going-live.md` §7 still advises `rm -rf data/` "if this is the first time you're running the bot in this clone" and says the bot recreates it; since Phase 22 the bot refuses a missing database (only `npm run db:init` creates one). Pre-existing, outside this plan's text; noted for the docs phase. Not edited.
- `DB_UPGRADE_CHANGED_SINCE_BACKUP` (a write between the backup and the second exclusive hold) has no forcing test: no harness seam reaches that window without editing the script. It is a fail-closed check on top of the process lock and the exclusive hold.
- On Linux an idle second connection to the database cannot be detected before the backup (advisory locks); the process lock covers any bot of the same wallet, and the byte comparison after the backup catches a write.

## STATE.md updates

- Operating Notes "Bot start": the read-only cold-start check is now truly read-only (no database write, no migration; a pending upgrade is a NOTE); a database upgrade is `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` with the bot stopped; the bot refuses an older or legacy-pending database.
- Operating Notes TELEGRAM_ALLOW_MODE: preflight now names it when missing (24-14); the R10 run is 24-21's.

## Next Phase Readiness

- Wave B ends here; 24-15 (the Wave B gate) validates the four R2 records and the three pinned records above, runs AC-10 over the files listed, ratchets the census and promotes.
- 24-21 runs `check-real-db-migration.ts --preflight-rehearsal` on the baseline backup with the final code before presenting R10. The live database stays at schema 7: after this plan the bot refuses it until the operator runs `npm run db:upgrade` (not in Phase 24, AC-74).

## Self-Check: PASSED

- Files: every key-files entry exists on disk (checked below the SUMMARY commit).
- Commits: 9baba4f, b7ebcec, 5f4fa53, b18b1be, 6e9b54e, 502d7d5, 7c4d738, 3e95962, 4da70ae, 1e786ef, da43916, 42bbeca, a371008, c8714d5, cb8c892, e884fb6, a57eb94, 57bbfdf, 60d8e24, 7d4f996 are ancestors of HEAD.
- Proof records validate (PROOF VALID for all seven).
