---
phase: 27-domain-restructure-runtime-seams
plan: 18
subsystem: infra
tags: [init-seam, pino, better-sqlite3, vitest, setupFiles, D-08, D-09, D-14, D-15, D-16]

requires:
  - phase: 27-17
    provides: OD-63 behavior, src/config readers (readEnvText, isVitest), the 13-domain layout
provides:
  - src/infra/initErrors.ts (NotInitializedError, AlreadyInitializedError, readonly code)
  - initLogger / isLoggerInitialized (deferred-root logger, no exit listener at load)
  - initDb / isDbInitialized / requireDb and 75 statement stand-ins (preparedStatement)
  - test/rails/initSetup.ts (shared beforeAll, initForTest, OPT_OUT) and test/rails/initChild.ts (plain-Node children)
  - test/unit/initGuards.test.ts (AC-23/AC-24 for the logger and the database)
affects: [27-19, 27-20, 27-21, 27-22]

actuals:
  tokens: 64000
  tasks: 2
  commits: 8
plan_head_before: a21ff77eaf2e9e791330494f0763948fb070ca3f
plan_head_after: 1f6ba262c091625e5debec9370a5623a30954ed1

tech-stack:
  added: []
  patterns:
    - "Explicit-init module: state unset until init(); a guard throws NotInitializedError; a second init throws AlreadyInitializedError; an exported isXInitialized() state query"
    - "Statement stand-in: preparedStatement(sql | factory) registers a slot that initDb prepares on its connection; the stand-in forwards the full better-sqlite3 Statement surface"
    - "Shared Vitest setup inits a module only when the file's own graph evaluated it (worker evaluatedModules registry), it is real (not a factory mock or automock) and its state is unset"
    - "Plain-Node test children call initChildLogger / initChildDb where the module loaded or opened before"

key-files:
  created:
    - src/infra/initErrors.ts
    - test/rails/initSetup.ts
    - test/rails/initChild.ts
    - test/unit/initGuards.test.ts
    - test/unit/fixtures/initLoggerChild.ts
  modified:
    - src/infra/logger.ts
    - src/infra/db/connection.ts
    - src/infra/db/index.ts
    - src/infra/db/{antiRug,buyIntents,controlState,exitAttempts,exitState,pnl,trades}.ts
    - src/api/routes/controls.ts
    - src/app/main.ts
    - src/app/orchestrator.ts
    - scripts/{pause,resume,capture-launch,db-init,db-upgrade,check-real-db-migration,preflight,audit-honeypot-checker}.ts
    - vitest.config.ts
    - knip.json
    - test/realpath/harness/world.ts
    - test/unit/mainEntry.test.ts

key-decisions:
  - "The database seam landed before the logger seam (plan order reversed): with only the logger deferred, every fresh test database opened at import logs its migration before any init, so each commit could not stay green"
  - "The shared setup and initForTest initialize a module only when the test file's graph loaded it (Vitest worker evaluatedModules; fails loudly if that internal moves), not by importing every init module: importing the database everywhere added migrations and log lines tests never saw"
  - "app/main.ts imports the logger dynamically inside startBot right after the lock (the settings check logs at load), then the bot; mainEntry (4) expects [logger, bot] imports inside startBot. The database opens after the bot's modules load and before the start (bot.initDb, re-exported by the orchestrator)"
  - "initLogger connects stdout exactly as pino's default did (sonic-boom on fd 1 with the exit flush, or process.stdout when its write was replaced), so test and production output are unchanged"
  - "npm run preflight calls no initDb: the CLI never loads the database module and reads only its probe copy (AC-25 holds as before); a stray statement use there would now throw NotInitializedError instead of opening the live file"
  - "Plain-Node test children are entries: they get initChildLogger/initChildDb at the point the module loaded or opened before (test/rails/initChild.ts)"

patterns-established:
  - "Explicit init: entries and scripts call initLogger then initDb; tests get them from test/rails/initSetup.ts; reset-and-reimport or in-test loads add `await initForTest()` after the import"

requirements-completed: [STRUCT-04]

coverage:
  - id: D1
    description: "Named init errors; the logger refuses a write before initLogger and a second initLogger; loading it registers no exit listener; log lines and the exit flush identical to today's logger at info, debug and warn"
    requirement: STRUCT-04
    verification:
      - kind: unit
        ref: "test/unit/initGuards.test.ts#logger (D-15)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The database opens only in initDb (today's order), statements are stand-ins, requireDb replaces the raw export; use before init throws and opens no file; a second init throws"
    requirement: STRUCT-04
    verification:
      - kind: unit
        ref: "test/unit/initGuards.test.ts#database (D-08, D-16)"
        status: pass
      - kind: integration
        ref: "test/integration/dbInit.test.ts, dbUpgrade.test.ts, dbGuards.test.ts, pauseFlow.test.ts, pauseCli.test.ts, preflightCli.test.ts, test/unit/db"
        status: pass
    human_judgment: false
  - id: D3
    description: "Shared Vitest setup, initForTest and the D-14 lines; the AC-47 file wsReconnectBackfill carries only D-14's shape"
    requirement: STRUCT-04
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-18 (PASS invariant e2b0e6f)"
        status: pass
      - kind: unit
        ref: "every vi.resetModules / initForTest file in test/unit and test/integration (59 files, 567 tests)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Boot order and real-path recordings unchanged (AUD-BUY-038 pins), env recordings unchanged, preflight reads only its probe copy"
    requirement: STRUCT-04
    verification:
      - kind: integration
        ref: "test/realpath/ordering, test/realpath/env/envMatrix.test.ts, test/realpath/preflightKeys.test.ts and 22 real-path child tests (26 files, 236 tests)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Fork tests carry the init line after their in-test loads (seven files)"
    requirement: STRUCT-04
    verification: []
    human_judgment: true
    rationale: "The fork project needs the operator's Hardhat fork run; it is not run in this plan"

duration: 52min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 18: Explicit Init for the Logger and the Database Summary

**The logger is now a deferred pino root with `initLogger`. The database opens only in `initDb` (today's order), its 75 statements are stand-ins and the raw connection is `requireDb()`. Use before init throws `NotInitializedError` and a second init throws `AlreadyInitializedError`. Every entry, script, test file and test child now initializes both explicitly. No test assertion changed, and the 26 real-path files in the verify set (ordering, env matrix, preflight keys and the child tests) passed.**

## Performance

- **Duration:** about 52 min
- **Started:** 2026-12-17T08:45Z
- **Completed:** 2026-12-17T09:37Z
- **Tasks:** 2 (both complete)
- **Files modified:** 107 (1205 insertions, 205 deletions)

## Accomplishments

- `src/infra/initErrors.ts`: `NotInitializedError` / `AlreadyInitializedError` (readonly `code` `NOT_INITIALIZED` / `ALREADY_INITIALIZED`, module named in the message), in the ProcessLockError idiom.
- Logger (D-15): the root is created at load on an output that is not connected yet. `initLogger({ level })` sets the level and connects stdout exactly as pino's default did. A write before it throws, and a second call throws.
- Database (D-08, D-16): `initDb({ path, vitest })` runs today's open sequence in today's order: `resolveDbPath` with its Vitest branch, `assertNotProdDbUnderVitest` and the temp folder, `openGuardedDb` refusals first, the three pragmas, then the fresh-test-database migration. After that it prepares every statement on the connection. `requireDb()` replaces `export const db` (the acceptance grep `^export const db\b` finds nothing in src). The schema version is still 18 and no migration step changed (NAC-10).
- Test plumbing (D-09, D-14): `test/rails/initSetup.ts` is listed after the rails in the unit, integration and fork projects (not realpath). `world.ts` `loadGraph` inits right after its database import and before `installDbCapture` (Pitfall 13). The D-14 lines went into their own test commit.

## Task Commits

1. **Task 1 (tracer), init plumbing.** Five commits:
   - `88a18c15`: refactor, the named init errors.
   - `815b1b75`: test, the shared setup, initForTest and world.ts.
   - `e2b0e6f2`: test, D-14 lines (judge: `PASS invariant`).
   - `aec251b9`: test, init lines after in-test database loads.
   - `dae38d0f`: refactor, the logger seam with initGuards logger cases and entries.
2. **Task 2, the database.** Two commits:
   - `e85ad9d8`: refactor, initDb/requireDb/stand-ins with initGuards database cases, call sites and entries.
   - `f6f00680`: test, init lines after the in-test loads in the fork, api, honeypot and fence tests.
3. **Deferred item:** `1f6ba262` (docs).

**Plan metadata:** the commit that carries this SUMMARY, STATE.md and ROADMAP.md.

## D-15 Probe (recorded before committing the design; pino 10.4.0, Node 26.15.0)

- **Exit listener.** Today's logger went 0 -> 1 at import. The deferred root stays 0 -> 0 at load and goes to 1 after `initLogger` (the sonic-boom exit flush).
- **Lines.** These lines are identical at LOG_LEVEL unset, debug and warn (time masked):
  - `{"level":30,"time":T,"module":"probe","a":1,"big":"2","msg":"info line"}`
  - `{"level":40,...,"msg":"warn line"}`
  - `{"level":50,...,"err":{"type":"Error","message":"boom","stack":S},"msg":"error line"}`
  - `{"level":30,"time":T,"msg":"root line"}`
  - `{"level":60,...,"x":[1,2],"msg":"fatal then exit"}`
  - debug lines appear only at debug, and only warn and above appear at warn.
- **Children.** Children made before init follow the level set at init.
- **Exit flush.** A line written right before `process.exit` is printed in both versions.
- **Permanent check.** `test/unit/initGuards.test.ts` writes 2,000 lines and then the fatal line, exits at once, and compares the seam with today's construction line for line at info, debug and warn.

## D-14 Lines

- **`e2b0e6f2` (34 files, 157 init lines plus one import each).**
  - Integration: anti-rug/wsReconnectBackfill, api/wsPush, dbInit, exitMonitor, mevStrategies, pauseFlow, txManager, v2HoneypotIntegration, v3HoneypotIntegration, v3LiquidityWait, wsReconnect.
  - Real-path: env/envMatrix (the database re-import of the risk case only, because the real-path logger is the harness mock).
  - Unit: anti-rug/allowlist, anti-rug/registryArm, bot/buyNonceLock, bot/deliberateBuyAffordability, bot/deliberateBuyArmMonitoring, bot/noDoubleBuyReconcile, bot/twoStageSigint, bot/watchdog, chainRegistry, chainRegistry/antiRugConfig, configEnvVar, exitEngine/antiRugBounded, exitEngine/exitWorker, exitEngine/exitWorkerRealPath, exitEngine/opEnrichment, exitEngine/sellNonceLock, exitEngineZeroBalance, mevStrategies/inclusionReconciliation, mevStrategies/inclusionReconciliationConfig, provider, rails/dbTripwireSrc, riskManager.
  - Placement: the line goes after each re-import statement, or before the `return` of a loader that returns its re-import.
  - Left out:
    - singleton.test.ts only loads modules to check their registration.
    - honeypotDispatch, honeypotUnknownFailsClosed, honeypotTaxThreshold, botNodeFloor and monitorArm re-import modules that reach neither the logger nor the database.
    - configEnvVar's five `expect(import(...)).rejects` lines are left as they are (the logger is mocked there).
- **AC-47 file `test/integration/anti-rug/wsReconnectBackfill.test.ts`.** One `import { initForTest } from '../../rails/initSetup.ts';` and 11 `await initForTest();` lines, each directly after its awaited `import()` (former lines 288, 389, 437, 494, 546, 592, 642, 695, 742, 810, 859). The judge prints `PASS invariant e2b0e6f`. The file stays on the baseline, and `git log --grep="(27-18)"` on 27-INVARIANT-BASELINE.json prints nothing.
- **Same line shape, `aec251b9` (5 files).** anti-rug/circuitBreaker, anti-rug/exitTrigger, and db/exitFailedHeldMigration, db/lpBaselineMigration, db/pauseStateMigration. Each loads the real database first inside a test.
- **Same line shape, `f6f00680` (11 files).**
  - The seven fork tests: captureRehearsal, deliberateBuyReplay, exitStatePersistence, honeypotDeploy.eth, phase24/d34-taxed-token, phase24/production-sell-replay, realLaunchReplay.
  - api/auth, api/health, honeypotDeploy.eth (integration) and thirdPartyHttpFence.
  - All of them load the graph inside a beforeAll or a test.

## Entries and Scripts that Initialize

| Entry | initLogger (level source) | initDb (path source) |
|---|---|---|
| src/app/main.ts | inside startBot right after the lock, before the bot's modules load; `env.LOG_LEVEL` (shell; .env held back, D-03) | after the bot's modules load, before the start; `env.DB_PATH`, `vitest: !!env.VITEST` (always false: runMain refuses a set VITEST) |
| scripts/pause.ts, resume.ts, capture-launch.ts, db-init.ts, db-upgrade.ts | first line of runCli; `readEnvText('LOG_LEVEL')` | none (they never load the database module) |
| scripts/check-real-db-migration.ts | its `import.meta.main` block; `readEnvText('LOG_LEVEL')` | none |
| scripts/preflight.ts | stage 2, before the checks load; `readEnvText('LOG_LEVEL')` (.env honored, D-03) | none: the CLI reads only the probe copy (AC-25) |
| scripts/audit-honeypot-checker.ts | where it loads the chain registry; `readEnvText('LOG_LEVEL')` | none |
| Vitest unit/integration/fork | test/rails/initSetup.ts beforeAll / initForTest; `process.env.LOG_LEVEL` | same; `process.env.DB_PATH`, `!!process.env.VITEST` (resolveDbPath's Vitest temp branch when unset) |
| Real-path harness | world.ts loadGraph → initForTest after the database import (logger is the harness mock) | `DB_PATH` loadGraph sets (`:memory:` or the temp file) |
| Plain-Node children (test/rails/initChild.ts) | initChildLogger before the bot's modules load or the database opens | initChildDb where the database module opened before |
| pauseFlow's importActual copy | (logger mocked) | `real.initDb({ path: process.env.DB_PATH, vitest })` in loadRealDb |

## Decisions Made

See key-decisions in the frontmatter. In short:
- The database seam landed before the logger seam.
- The setup initializes only modules that are loaded, real and not yet initialized.
- main.ts gets a second dynamic import, for the logger, and mainEntry (4) was updated to match.
- The stdout destination is chosen the way pino's default chooses it.
- Preflight calls no `initDb`.
- Test children are entries.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The database seam was committed before the logger seam.**
- **Found during:** Task 1, step 3 (the logger seam).
- **Issue:** with the logger deferred but the database still opening at import, every fresh Vitest test database opened at load and logged its migration before any init. Examples: dbTripwireSrc, singleton's plain-Node probes, dbGuards' Vitest creation path.
- **Fix:** the logger work was set aside as a patch file (no git stash), Task 2 was committed, and the logger work was re-applied. Each commit is green.
- **Commits:** e85ad9d8, then dae38d0f.

**2. [Rule 1 - Bug in the plan's setup design] The setup now initializes only modules the test loaded.**
- **Found during:** Task 2.
- **Issue:** the planned setup (import every init module in each file's beforeAll) loaded the database into files that never loaded it. That added a fresh test database and 18 migration log lines (allowlist Test 4 counted 19 info calls). It also broke files whose logger mock has no `info` (wsReconnect, antiRugBounded).
- **Fix:** `isLoaded()` reads the Vitest worker's evaluatedModules registry and throws a named error if that internal moves. Files that first load the real graph inside a test got D-14's line after the load (`aec251b9`, `f6f00680`).
- **Files:** test/rails/initSetup.ts and the 16 files above.

**3. [Rule 3 - Blocking] main.ts needs two dynamic imports.**
- **Issue:** `src/config/requiredEnv.ts` logs a fatal line at load when a setting is missing or invalid. With the logger initialized only after the bot's modules load, that line would be lost (a log-line change).
- **Fix:** startBot imports the logger, initializes it, then imports the bot. mainEntry test (4) now expects `[logger, bot]` imports, both inside startBot. "Nothing stateful before the lock" is still checked by the real-load record.
- **Commit:** dae38d0f.

**4. [Rule 3 - Blocking] D-16 had more raw-`db` call sites than the ruling listed (test side only).**
- **What changed:** besides controls.ts, world.ts and the three migration tests, these needed `requireDb()`:
  - dbInit and pauseFlow;
  - envMatrix's risk probe;
  - AUD-DB-001-limits;
  - the children dbGuardChild, dbPathAnchorChild, buyKillChild, globalRejectionChild, AUD-DB-015 boot and resume.
- **Mocks:** three controls-route mocks (controls.test, pauseCli, pauseFlow) now provide `requireDb`.
- **Unchanged:** no src money-path call site changed.
- **Commit:** e85ad9d8.

**5. [Rule 3 - Blocking] The plain-Node test children needed init calls.**
- **Issue:** about 25 spawned children run the bot's modules in plain Node, where the Vitest setup does not reach.
- **Fix:** they call `initChildLogger` / `initChildDb` (test/rails/initChild.ts) where the module loaded or opened before, inside the same try/catch, so a refusal prints as before.
- **Commits:** e85ad9d8, dae38d0f.

**6. Planned test changes forced by the seam (expected values unchanged).**
- dbTripwireSrc: the refusal (`RAIL_DB_TRIPWIRE_SRC`) is now expected from the init after the import, not from the import itself.
- The rails probe moduleScopeDb inits after its import.
- pauseFlow's loadRealDb inits its importActual copy.

**7. TDD note.** The logger RED is recorded: all 7 cases failed on the planned assertions (exit listener 1 vs 0, no NotInitializedError, initLogger missing) before the implementation. The database RED was run on a temporary worktree at a21ff77e (all 3 failed: `initDb` / `isDbInitialized` not functions). The RED and the GREEN for each seam are in one refactor commit, so no commit leaves the suite red (the project's RED-proof convention).

**Total deviations:** 7 (5 blocking, 1 setup-design bug, 1 note). **Impact:** each one was needed to keep what every test observes unchanged. No change to the money path, the boot order before the lock, the schema or the recordings.

## Issues Encountered

- **test/realpath/triage/AUD-DB-001.test.ts is red at the plan base a21ff77e.** This was confirmed on a temporary worktree, so this plan did not cause it. Since 27-17's OD-63 behavior, a non-numeric risk setting refuses at load (`process.exit(1)`). The test still expects the old RC-06 load. It is non-capital (stricter behavior) and recorded in deferred-items.md (`1f6ba262`). Owner: the W3 gate or a 27-17 follow-up.
- **Lint.** ESLint findings on the changed src files are the same as at the base (compared).

## Verification Run

- `npm run typecheck`, `npm run check:vi-mock` (665 mocks, 0 violations) and `npm run check:deps` (0 violations) all passed.
- Unit and integration (59 files, 567 tests, all passed):
  - initGuards, mainEntry, entryEnvFirst;
  - every reset-and-reimport or initForTest file;
  - db.test, test/unit/db, dbInit, dbUpgrade, pauseCli, preflightCli, dbGuards, controls, dbTripwireSetup, dotenvSrcSkip, pauseFlow.
- Real-path (26 files, 236 tests, all passed):
  - ordering (AUD-BUY-038 pins), envMatrix (env recordings unchanged), preflightKeys;
  - the child tests: buyIntentKillPoints, buyShutdownDrain, exitAttemptKillPoints, globalRejection, harnessRestart, secretRedaction;
  - triage AUD-DB-015, AUD-EXIT-017, AUD-TX-009, AUD-DB-006, AUD-DB-030, AUD-DB-007, AUD-API-008, AUD-DB-010, AUD-BUY-005, AUD-ANTIRUG-002, AUD-DB-026, AUD-DB-005, AUD-BUY-051, AUD-DB-009, AUD-DB-027.
- End checks all passed:
  - `npm run format:check`, `npm run knip` (clean), test/unit/domainLayout.test.ts;
  - `npm run check:smoke` (43/43), `npm run check:census` (0 problems);
  - `node scripts/check-restructure-commit.ts --plan 27-18` (7 judged, 0 failed; `PASS invariant` for the D-14 commit).
- **Not run (by the test-run economy):** the full suite (that is the W3 gate, 27-22) and the fork project (the operator's fork run).

## User Setup Required

None.

## Next Phase Readiness

- **27-19 (config, exit, risk and api inits)** can add entries to `INIT_MODULES` in test/rails/initSetup.ts (`stateFile`, `load`, `init`, `initialized`, `run`) and to test/rails/initChild.ts.
- **main.ts order:** today it is lock → initLogger → bot import → initDb → start. 27-19 adds config init before the lock and the risk/exit/api inits after initDb. Its planned mainEntry (4) change must keep the logger import.
- **Shared setup limit:** it initializes only modules a file has loaded by its beforeAll. A file that first loads an init module later needs D-14's line after that load. Today's files are covered.

## Self-Check: PASSED

- All created files exist: src/infra/initErrors.ts, test/rails/initSetup.ts, test/rails/initChild.ts, test/unit/initGuards.test.ts, test/unit/fixtures/initLoggerChild.ts.
- All 8 commits (88a18c15, 815b1b75, e2b0e6f2, aec251b9, e85ad9d8, f6f00680, dae38d0f, 1f6ba262) are ancestors of HEAD.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
