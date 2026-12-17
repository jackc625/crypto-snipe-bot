---
phase: 27-domain-restructure-runtime-seams
plan: 19
subsystem: infra
tags: [init-seam, dotenv, config-init, stand-in, import-side-effects, D-08, D-14, D-16, AC-21, AC-22, AC-23, AC-24, AC-30, M1, AUD-API-011, AUD-DB-001]

requires:
  - phase: 27-18
    provides: named init errors, initLogger (deferred root), initDb/requireDb and statement stand-ins, test/rails/initSetup.ts (initForTest), test/rails/initChild.ts
provides:
  - src/config/loadEnv.ts initConfig({ holdBack }) / isConfigInitialized / loadedEnv guarded; src/config/load.ts and loadLegacyLogOrder.ts deleted
  - src/config/initErrors.ts (moved from src/infra/, M1) and src/config/initStandIn.ts (readOnlyStandIn)
  - src/risk/riskConfig.ts initRiskConfig / isRiskConfigInitialized / riskConfig stand-in (split out of riskManager.ts)
  - src/exit/config.ts initExitConfig / isExitConfigInitialized / exitConfig read-only stand-in (D-16)
  - src/api/init.ts initApi / isApiInitialized / packageVersion (session sweep, package version through findRepoRoot; AUD-API-011 fixed)
  - src/config/requiredEnv.ts validateEnvVars(log): explicit, no import-time run, no logger import
  - test/integration/importSideEffects.test.ts with fixtures/importSideEffectsChild.ts (AC-21: 217 of 217 modules, 0 findings)
  - initGuards cases for all six inits (config, logger, database, risk, exit, API)
affects: [27-20, 27-21, 27-22]

actuals:
  tokens: 53000
  tasks: 3
  commits: 10
plan_head_before: 8b3649c7c3d4cf18262ea6e4290d6ddd43925dc8
plan_head_after: da173cf4d3299a6b5283746eb64e7386936730fc

tech-stack:
  added: []
  patterns:
    - "Read-only stand-in (readOnlyStandIn): a frozen object with one enumerable getter per field, in the built object's field order, that throws NotInitializedError before the module's init; readers keep `config.field` reads"
    - "Entry-called config init: initConfig({ holdBack }) is the first statement an entry runs (app/main.ts program block, each script's runCli); importing the loader loads nothing"
    - "Boot checks that log take the logger from the caller (validateEnvVars(log)), so src/config/ imports nothing outside src/config/ (M1)"
    - "Plain-Node children call initChildBotConfigs() right after loadBotModules (validation, risk, exit, API)"

key-files:
  created:
    - src/config/initStandIn.ts
    - src/risk/riskConfig.ts
    - src/api/init.ts
    - test/integration/importSideEffects.test.ts
    - test/integration/fixtures/importSideEffectsChild.ts
  modified:
    - src/config/loadEnv.ts
    - src/config/initErrors.ts (moved from src/infra/initErrors.ts)
    - src/config/requiredEnv.ts
    - src/risk/riskManager.ts
    - src/exit/config.ts
    - src/exit/exitEngine.ts
    - src/api/middleware/auth.ts
    - src/api/routes/health.ts
    - src/infra/providers/index.ts
    - src/app/main.ts
    - src/app/orchestrator.ts
    - scripts/{audit-honeypot-checker,capture-launch,db-init,db-upgrade,pause,preflight,recover-sell-ladys,resume,telegram-login}.ts
    - .dependency-cruiser.cjs
    - knip.json
    - test/rails/initSetup.ts
    - test/rails/initChild.ts
    - test/realpath/harness/world.ts
    - test/realpath/triage/fixtures/AUD-DB-001-limits.ts
    - test/realpath/env/envMatrix.test.ts
    - test/unit/initGuards.test.ts
    - test/unit/mainEntry.test.ts
    - test/unit/env/entryEnvFirst.test.ts
    - .planning/audit/findings/AUD-API-011.json

key-decisions:
  - "AUD-DB-001 (and AUD-EXIT-016, the same cause) fixed first in a test-only commit: the shared fixture recognises the OD-63 refusal (the validation's one fatal 'Invalid environment variables' line naming only the variable, as the reload's last log line, then exit 1) through a process.exit spy; every other exit or reload failure is rethrown"
  - "src/infra/initErrors.ts moved to src/config/initErrors.ts in a pure move commit: the config init throws the named errors, and the approved matrix (27-PLACEMENT M1) lets config import nothing in src/ while infra may import config"
  - "The settings validation (src/config/requiredEnv.ts) is the one import-time action the AC-21 scan found beyond the planned ones (27-PLACEMENT section 7 lists it as not an exception); it became validateEnvVars(log), called by each entry where it ran before, and config no longer imports the logger (M1; the dependency-cruiser config row is tightened)"
  - "The orchestrator exports the validation as validateBootSettings, so the config module stays the one module exporting validateEnvVars (the env tests find it by that name; a second exporter would have re-pointed envMatrix's config group to the orchestrator)"
  - "riskManager.ts re-exports initRiskConfig, so riskConfig.ts stays a piece only the risk gate imports and the env matrix credits its reads to the risk module (recordings byte-identical)"
  - "envMatrix models the boot's order: the validation runs right after the config module loads, and a config refusal ends the registry's load with the same exit (from: 'config'), as the registry's import of the config module did before; all 130 env recording files unchanged"
  - "The three new inits sit in app/main.ts right after initDb and before the start, in the order risk, exit, API: where their modules read and started them as they loaded (no module logs or reads a setting in between; initDb logs nothing outside Vitest)"
  - "Scripts call initConfig as the first statement of runCli(); db-init and db-upgrade now run their Node-floor import before the env load, which is the plan's script order (Node floor, config init, ...) and the order app/main.ts already had"

patterns-established:
  - "An explicit init owns every boot-time read or start: config (env load), logger, database, risk limits, exit config, API (session sweep, package version); importing any src module but app/main.ts does nothing observable (importSideEffects test)"
  - "A module-level config object the boot used to build at load becomes a read-only stand-in plus an init, so its readers do not change"

requirements-completed: [STRUCT-04, QUAL-04]

coverage:
  - id: D1
    description: ".env loads only in the config init: once per process (a second init refuses by name), shell beats .env beats default, LOG_LEVEL hold-back per entry; the two loader modules are deleted; every entry calls the init first"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/initGuards.test.ts#config (D-08, AC-30); test/unit/config/readTiming.test.ts (plain and hold-back children); test/unit/env/loadEnv.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/mainEntry.test.ts (1)-(6); test/unit/env/entryEnvFirst.test.ts (same ENV_ENTRIES and ENV_FREE_SCRIPTS tables); test/unit/rails/dotenvSrcSkip.test.ts"
        status: pass
      - kind: integration
        ref: "test/integration/mainStartup.test.ts, pauseCli.test.ts, preflightCli.test.ts, dbUpgradeNodeFloor.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Risk, exit and API inits: nothing read or started at load, named errors before init and on a second init, today's values and field order after (exitConfig and the risk limits read-only stand-ins, D-16); the API reads the package version through findRepoRoot (AUD-API-011) and starts the hourly unref'd sweep"
    requirement: STRUCT-04
    verification:
      - kind: unit
        ref: "test/unit/initGuards.test.ts#risk config, exit config, api; test/unit/positionsHelper.test.ts, riskManager.test.ts, test/unit/api, test/unit/exitEngine*"
        status: pass
      - kind: integration
        ref: "test/integration/api, test/integration/exitMonitor.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Importing every src module but app/main.ts in an empty environment has no observable effect (files, timers, network, env, listeners, output, exit)"
    requirement: STRUCT-04
    verification:
      - kind: integration
        ref: "test/integration/importSideEffects.test.ts (217 of 217 modules imported, 0 findings)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Boot order, env recordings and real-path behaviour unchanged: AUD-BUY-038 ordering pins, the 130 env recording files, the AUD-DB-001 / AUD-EXIT-016 refusals, the plain-Node child tests"
    requirement: STRUCT-04
    verification:
      - kind: integration
        ref: "test/realpath/ordering, test/realpath/env/envMatrix.test.ts, test/realpath/triage/AUD-DB-001.test.ts, AUD-EXIT-016.test.ts, AUD-DB-003.test.ts, preflightKeys, secretRedaction, AUD-DB-010, AUD-API-008, AUD-DB-005 and the 21 child-based real-path files"
        status: pass
      - kind: other
        ref: "npm run check:smoke (43/43); node scripts/check-restructure-commit.ts --plan 27-19 (10 judged, 0 failed)"
        status: pass
    human_judgment: false
  - id: D5
    description: "AUD-API-011 recorded fixed (phase 27 closure record)"
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage (RESULT PASS)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Fork tests: the shared setup now also inits the risk, exit and API modules after their in-test loads (27-18's initForTest lines cover them)"
    verification: []
    human_judgment: true
    rationale: "The fork project needs the operator's Hardhat fork run; it is not run in this plan"

duration: 71min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 19: Finish the Explicit-Init Seam Summary

**Every boot-time read and start now runs in an explicit init. The `.env` load runs in `initConfig` (the two loader modules are deleted). The risk limits, the exit config and the API (session sweep, package version through `findRepoRoot`) each have their own init. The settings validation is an explicit call. `exitConfig` and the risk limits are read-only stand-ins, so their readers do not change. Importing any of the 217 `src` modules except `app/main.ts` does nothing observable, and AUD-DB-001 is green again.**

## Performance

- **Duration:** 71 min
- **Started:** 2026-12-17T09:40:49Z
- **Completed:** 2026-12-17T10:51:23Z
- **Tasks:** 3 of 3, plus the AUD-DB-001 fix asked for first
- **Files modified:** 74 (10 commits)

## Accomplishments

- **AUD-DB-001 fixed first (`ddc5bb9f`, test only, OD-63).** Its fixture now recognises the OD-63 refusal: the validation's one fatal line naming only the variable, then exit 1. Any other reload failure, and any reload that completes after an exit, still fails the test. The assertions did not change. AUD-EXIT-016 was red from the same cause and is green too.
- **`.env` loads only in the config init (Task 1, the tracer).** The init's rules:
  - It loads `.env` once. A second call throws `AlreadyInitializedError`.
  - `loadedEnv()` throws `NotInitializedError` before the init and loads nothing.
  - Precedence is unchanged: the shell beats `.env`, and `.env` beats the default.
  - Each entry keeps its `LOG_LEVEL` hold-back (D-03).
  - Each entry calls it as the first statement it runs.
- **Risk, exit and API inits (Task 2).**
  - **Stand-ins:** `riskConfig` and `exitConfig` are read-only stand-ins with the same fields in the same order. `api/helpers/positions.ts` and `api/routes/chains.ts` did not change (D-16).
  - **Fail-closed gate:** `canSnipe` before the risk init refuses the snipe (`risk_data_unreadable`).
  - **AUD-API-011:** the API reads the package version through `findRepoRoot`. It is recorded fixed by `cac291cf` (closure record `7fd22de4`).
  - **File size:** `riskManager.ts` is 377 code lines (the split commit `fd0959f7` came first).
- **Import side-effect test (Task 3, AC-21).** One fresh railed child with an empty environment imported all **217 of 217** modules and found **0** effects. All six inits have init-guard cases: config, logger, database, risk, exit and API.

## Init Order per Entry (final)

| Entry | Order |
|---|---|
| `src/app/main.ts` | Node floor import → program block: `initConfig({ holdBack: ['LOG_LEVEL'] })` → `parseMainArgs` → `runMain` (VITEST refusal, wallet, `acquireProcessLock`, older-build lock check, database-open probe) → `startBot`: import logger, `initLogger` (shell `LOG_LEVEL`) → import orchestrator → `validateBootSettings(logger)` → `initDb` → `initRiskConfig` → `initExitConfig` → `initApi` → `startMultiChainBot` |
| `scripts/pause.ts`, `resume.ts`, `capture-launch.ts` | `runCli`: `initConfig({ holdBack: ['LOG_LEVEL'] })` → `initLogger` → main |
| `scripts/db-init.ts`, `db-upgrade.ts` | Node floor import (`scripts/lib/requireNodeFloor.ts`) → `runCli`: `initConfig({ holdBack: ['LOG_LEVEL'] })` → `initLogger` → main |
| `scripts/preflight.ts` | `runCli`: `initConfig()` → stage 1 settings → stage 2: `initLogger` → load the checks → `validateEnvVars(logger)` → registry → checks on the probe copy (no `initDb`, AC-25) |
| `scripts/audit-honeypot-checker.ts` | `runCli`: `initConfig()` → … → load the registry → `initLogger` → `validateEnvVars(logger)` → registry check |
| `scripts/recover-sell-ladys.ts`, `telegram-login.ts` | `runCli`: `initConfig()` → main (no logger) |
| Vitest unit / integration / fork | `test/rails/initSetup.ts` `INIT_MODULES`: config → logger → database → risk config → exit config → API (only modules the file loaded, real, not yet initialized) |
| Real-path harness | `loadGraph`: database import → `initForTest` → registry import → `validateEnvVars` (harness logger) → … → bot modules → `initForTest` (risk, exit, API) → capture |
| Plain-Node children | `initChildLogger` → `initChildDb` → `loadBotModules()` → `initChildBotConfigs()` (validation, risk, exit, API) |

The AUD-BUY-038 boot order did not change: the ordering pins and the env recordings pass, and their files are unchanged.

## Task Commits

1. **AUD-DB-001 fix (asked for first):** `ddc5bb9f` test(27-19): AUD-DB-001 recognises the OD-63 config refusal (OD-63)
2. **Task 1 (tracer):** `.env` loads only in the config init
   - `e0df26c8` move(27-19): `src/infra/initErrors.ts` to `src/config/initErrors.ts` (M1)
   - `2f58ddce` refactor(27-19): .env loads only in the config init; the two loader modules are deleted
   - `6dc239c4` test(27-19): mainEntry (4) and entryEnvFirst check the config init call instead of a loader import
3. **Task 2:** the risk, exit and API inits; AUD-API-011
   - `fd0959f7` split(27-19): the risk limits' config type and loader out of riskManager.ts
   - `afc204e6` test(27-19): one `await initForTest()` after the in-test loads of the exit engine and the bot (D-14), and the real database copy in botWiring is initialized
   - `cac291cf` refactor(27-19): the risk, exit and API inits; exitConfig and the risk limits are read-only stand-ins (`Fixes: AUD-API-011`)
   - `7fd22de4` docs(27-19): AUD-API-011 recorded fixed by cac291cf (Phase 27 closure record)
4. **Task 3:** the import side-effect test and the init guards
   - `d474dfe3` refactor(27-19): the settings validation runs where each entry calls it, not when its module loads; config imports nothing outside src/config/
   - `da173cf4` test(27-19): import side-effect test (AC-21) and init guards (AC-23, AC-24)

**Plan metadata:** the docs commit that follows this SUMMARY.

TDD: RED was recorded for the config behaviors. The new initGuards config cases and the readTiming children failed 4 of 4 against the old loader. Each GREEN is in its refactor commit, so no commit leaves the suite red (the project's RED-proof convention). The risk, exit and API cases were written with their seams, as in 27-18.

## Decisions Made

See key-decisions in the frontmatter. The most important ones:
- **Move of `initErrors.ts`.** The named errors moved to `src/config/` (M1).
- **Explicit validation.** The settings validation became an explicit call that takes the logger from its caller.
- **Boot-surface name.** The orchestrator exports the validation as `validateBootSettings`.
- **Risk re-export.** `riskManager.ts` re-exports `initRiskConfig`.
- **Env matrix.** It models the boot's validate-before-registry order.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `initErrors.ts` moved to `src/config/` (pure move `e0df26c8`).**
- **Found during:** Task 1, at `npm run check:deps`.
- **Issue:** the config init must throw the named errors. The approved matrix (27-PLACEMENT section 6, M1) forbids `config → infra`, so `check:deps` reported `matrix-config: src/config/loadEnv.ts -> src/infra/initErrors.ts`.
- **Fix:** the pure leaf module moved to the lowest layer, which infra may import. The commit judge reports `PASS move`.
- **Note:** no matrix edge or exception was added.

**2. [Rule 2 / planned by 27-PLACEMENT section 7] The settings validation is no longer an import-time action (`d474dfe3`).**
- **Found during:** the AC-21 scan (Task 3), run early to scope the work.
- **What the scan found:** `src/config/requiredEnv.ts` ran `validateEnvVars()` at load. In an empty environment that is a fatal log and exit 1, and before `initLogger` it throws.
- **Why it moved:** section 7 lists it as "not an exception, removed by later plans". M1 also says 27-19 removes the `config → infra/logger.ts` edge.
- **Fix:**
  - `validateEnvVars(log)` takes the root logger from its caller, so the fatal line is the same.
  - Each entry calls it where it ran before: main.ts after the bot's modules load, before `initDb`; preflight after the checks load; the audit script after the registry loads.
  - The provider module no longer imports it.
  - The dependency-cruiser config row now allows only config.
- **Test changes:** world.ts, `initChildBotConfigs`, envMatrix (recordings byte-identical), configEnvVar and antiRugConfig Test 20 call the validation where the import used to run it. No expected value changed.

**3. [Rule 1 - Bug, a 27-18 regression] `scripts/audit-honeypot-checker.ts` swallowed a settings refusal (F-27-19-01, S4, non-capital; fixed in `d474dfe3`).**
- **Issue:** since 27-18, the registry import ran the validation before `initLogger`. A refusal therefore threw `NotInitializedError` into the registry check's `catch`, printed "chainRegistry load failed: …", and the audit went on to exit 0.
- **Fix:** the validation now runs after `initLogger`. A refusal is again one fatal line and exit 1, as before 27-18.
- **Why there is no test:** the script's earlier steps need the network (Etherscan, RPC). The fix restores the pre-27-18 order, which the code read shows.

**4. [Rule 3 - Blocking] Test-harness changes the new inits forced (no assertion or expected value changed).**
- **Unit tests.** Seven exit test files load the exit engine after the setup's `beforeAll`. Each gets D-14's `await initForTest()` after the load (`afc204e6`).
- **exitEngine.test.ts.** It changes its tier list in place (splice), because `exitConfig` is now read-only (D-16).
- **exitMonitor.test.ts.** Its partial mock of the exit config spreads the real `exitConfig` in the factory. The factory now initializes the real module first (`cac291cf`).
- **Children.** Ten plain-Node children call `initChildBotConfigs()` after `loadBotModules()`.

**5. [Rule 1 - 27-18 init gaps, red at the base `8b3649c7`] Three integration files are green again (`afc204e6`).**
- **midRunWalletCheck (4 tests) and preflightInvocation (3 tests):** they load the bot inside each test and then start it, so the logger was never initialized. Each gets D-14's line.
- **botWiring Test 31:** it reads the real database through `vi.importActual`, which the shared setup cannot reach. It is initialized there, as pauseFlow's `loadRealDb` does.
- **Verification:** the commit was run at `fd0959f7` in a temporary worktree, and all 10 files passed.

**6. [Plan wording] One refactor commit for the risk, exit and API inits (`cac291cf`), not one per module.**
- **Why:** the three inits share their wiring. That covers the orchestrator re-exports, the three calls in main.ts, the three setup entries, one child helper, the world.ts line and the stand-in helper.
- **Order kept:** the split for `riskManager.ts` (`fd0959f7`) and the D-14 test-harness lines (`afc204e6`) still came first, in their own commits.

**7. [Plan wording] The planned rewrites of mainEntry (4) and entryEnvFirst are in their own test commit (`6dc239c4`), as the plan says.**
- **Side effect:** the refactor commit `2f58ddce` alone leaves those two structural tests red until `6dc239c4`, the very next commit.

---

**Total deviations:** 7. Two were blocking moves or test-harness changes, one was a planned import-time removal, one was a bug fix restoring pre-27-18 behaviour, one closed 27-18 test gaps, and two were commit-shape notes. **Impact:** the boot order, values, read timing and log lines are unchanged. All 130 env recording files and the ordering pins are byte-identical. No capital-path change.

## Findings

- **F-27-19-01 (S4, non-capital, fixed in `d474dfe3`).** Since 27-18, `npm run`-style use of `scripts/audit-honeypot-checker.ts` swallowed a settings refusal and finished the audit with exit 0, instead of the fatal line and exit 1. See deviation 3. It is not in the audit register: the script is an operator diagnostic, and the regression came from this phase and was fixed inside it.

## Issues Encountered

- **Pre-existing red tests, not caused by this plan.** The unit and integration project runs (one each) found failures that are red at the plan base `8b3649c7` (checked in a temporary worktree). They are logged in deferred-items.md for the W3 gate (27-22):
  - envNumber `collectEnvProblems` (4 cases, from 27-17's required keys);
  - childRails and forkRehearsalParity (27-18's setup registration);
  - realpathMockGate (it mocks the deleted `src/config/legacy`).
- **Red-proof manifest unchanged.** `node scripts/red-proof-conversions.ts --check-manifest` reports the same 16 failing rows as at the base.
- **Stale docs.** `docs/ARCHITECTURE.md:98` and `docs/CONFIGURATION.md:5` still name the deleted loader modules (they already named the old `src/env/` paths). This plan did not edit them.

## Verification Run

- **AUD-DB-001 first:** AUD-DB-001 (5), AUD-EXIT-016 (2) and AUD-DB-003 passed: 10 of 10.
- **Task 1 verify, all passed:**
  - typecheck;
  - initGuards, readTiming, mainEntry, entryEnvFirst, mainStartup, pauseCli, preflightCli: 58 tests;
  - envMatrix: 131 tests;
  - check:smoke: 43 of 43.
- **Task 2 verify, all passed:**
  - typecheck and check:vi-mock;
  - initGuards, positionsHelper, riskManager, test/unit/api, test/integration/api: 128 tests;
  - ordering, envMatrix, AUD-DB-001, AUD-EXIT-016: 154 tests;
  - check:smoke and the triage stage: RESULT PASS.
- **Task 3 verify, all passed:** importSideEffects and initGuards; knip clean.
- **Real-path child files:** the 21 child-based files ran once; 5 failed on the missing inits before the fix and passed after it.
- **End checks, all passed:**
  - `npm run format:check`, `npm run knip`, check:deps (0 violations), check:vi-mock, check:realpath-mocks;
  - `npm run check:census` (0 problems), `npm run check:commits` (0 violations);
  - check.ts `--stage triage` (RESULT PASS), `check-restructure-commit --plan 27-19` (10 judged, 0 failed);
  - domainLayout, initGuards, mainEntry, entryEnvFirst, readTiming, importSideEffects: 47 tests;
  - AUD-DB-001, envMatrix, ordering: 152 tests;
  - check:smoke: 43 of 43.
- **Not run (test-run economy):** the full suite (the W3 gate, 27-22) and the fork project (the operator's fork run).

## User Setup Required

None.

## Next Phase Readiness

- **27-20 (disposables registry, D-17):** the API's session sweep now starts in `src/api/init.ts` `initApi`. It is a bare `setInterval`, today's behaviour, for the registry to take over. The shutdown backstop exemption is unchanged.
- **27-22 (W3 gate):** the deferred-items.md entries from 27-19 (7 pre-existing red tests) need a decision before the full-suite gate.

## Self-Check: PASSED

- All five new files exist, the two loader modules and `src/infra/initErrors.ts` are gone, and the 10 commits are ancestors of HEAD (verified with `git merge-base --is-ancestor`).

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
