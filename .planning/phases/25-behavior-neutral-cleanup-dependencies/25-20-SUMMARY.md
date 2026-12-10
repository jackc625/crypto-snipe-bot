---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 20
subsystem: tooling-dead-code
tags: [CLEAN-02, DEPS-04, HYG-02, knip, AC-10, AC-11, AC-38, AC-39, AC-56, dead-code, package-json]

requires:
  - phase: 25-14
    provides: "dead code deleted (legacy tokenSafety, gasManager, pairDiscovery, raceTelemetry); left retry.ts with no caller and the dead tokenSafety mock keys (deferred to 25-20)"
  - phase: 25-17
    provides: "cycles at 0 (check:cycles), the module graph knip reads"
  - phase: 25-19
    provides: "CLEAN-05 builders module-local, so knip has no unused exported type there"
provides:
  - "knip.json: $schema, entry, project only (AC-56); RESEARCH Pattern 4 entries plus the child scripts and gate inputs tests start or read by path, each named"
  - "npm script knip (\"knip\": \"knip\"); npm run knip exits 0 with no issue of any kind (AC-10)"
  - "src/utils/safetyProviders/types.ts, src/utils/retry.ts, test/fixtures/chainConfig.ts, test/fork/teardown.ts deleted after the AC-11 search"
  - "every unused export unexported or, with no use at all, deleted (src and test); one duplicate export alias removed"
  - "AUD-BUY-032's dynamic import of the deleted honeypotIs module is an fs.existsSync absence check (fixedBug call byte-identical)"
  - "package.json without main, pino-pretty, @types/uuid, and with @types/express only in devDependencies; lock synced (10 packages removed, none added)"
affects: [25-21, 25-24, 25-25, 25-26, phase-28, phase-29]

actuals:
  tokens: 11180
  tasks: 2
  commits: 3
plan_head_before: 466df0a5eea026a09d675aafa418546f2b57b0a3
plan_head_after: 4a66e71569693f90c9ab2cab39cbc405eb547d4b

tech-stack:
  added: []
  patterns:
    - "knip entry points name each child script or gate input a test starts or reads by path, one by one (no fixture-directory glob), so an imported fixture module's unused exports stay visible"
    - "A runtime reader of a module (Module._compile, a dynamic import returned through an object) is invisible to knip: before dropping an export, search for `.<name>` member access and quoted names outside the file"

key-files:
  created:
    - knip.json
  modified:
    - package.json
    - package-lock.json
    - README.md
    - src/anti-rug/events.ts
    - src/utils/provider.ts
    - src/api/ws/broadcaster.ts
    - src/chainStop.ts
    - src/utils/positionDex.ts
    - src/utils/envNumber.ts
    - scripts/check-recordings-compared.ts
    - test/realpath/triage/AUD-BUY-032.test.ts
    - test/realpath/harness/setup.ts
    - test/integration/wsReconnect.test.ts
    - test/unit/guards/singleton.test.ts
    - test/unit/env/entryEnvFirst.test.ts
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md

key-decisions:
  - "knip entries go beyond RESEARCH Pattern 4: knip 6.55 on today's tree reported 59 unused files, 55 of them child scripts and gate inputs reached by path (spawned children, the vi-mock gate's fixture inputs, the seeded-dashboard operator config). They are declared as entry points (AC-56 allows entry points), each by name, not ignored and not deleted"
  - "src/main.ts stays in entry as RESEARCH gives it; knip prints a configuration hint (redundant with the start script), which is not an issue and does not change the exit code; keeping it declares the production entry independent of the npm start script that 25-24 changes"
  - "src/utils/retry.ts deleted (new since RESEARCH's list: its last callers went in 25-14); singleton.test.ts's doMock + resetModules case now doMocks src/utils/logger, a module every guarded module imports"
  - "Deleted rather than unexported when nothing used them: removeWsProvider and ChainWsOwner.release (dead since 24-07), findWsOwner and destroyWsOwner (never called since 24-07 added them; shutdown destroys each ctx.wsOwner directly, bot.ts:6954), removeClient (addClient already drops a socket on close), stoppedChainNames, _resetPositionDexForTesting, four anti-rug event fragments"
  - "The anti-rug event fragments' signatures and notes move onto the topic constants; the Collect note is corrected to what the code does (decodeDestination reads owner, topics[1], per D-V3-ALLOWLIST; the old note said recipient)"
  - "COMPARED_RECORD_DIRNAME: its only reader was check-recordings-compared's self-test, through the compiled serializer's exports (invisible to knip). The self-test now reads the constant from serializer.ts's declaration (AST), the same equality check without the export; a static import is impossible (serializer.ts uses import.meta.url, which the self-test shims)"
  - "The dead tokenSafety mock keys 25-14 deferred are removed here with the removeClient/removeWsProvider keys (same files, same kind); folded into the Task 1 commit because the hunks share files"
  - "pino-pretty (A7): nothing in the code enables it; anyone who pipes logs through it can use `npx pino-pretty`. For 25-26 to record in STATE. README's two 'enabled in dev' lines corrected to say this"

patterns-established:
  - "An absence check of a deleted module is fs.existsSync over the files its old import would resolve to, not a dynamic import in try/catch (knip: no unresolved import)"

requirements-completed: [CLEAN-02, DEPS-04, HYG-02]

coverage:
  - id: D1
    description: "AC-10: knip at the root reports no unused file, export, type, duplicate, dependency or unresolved import"
    requirement: "CLEAN-02"
    verification:
      - kind: other
        ref: "npm run knip -> exit 0 (only a configuration hint); npx knip --include files,exports,types,unresolved -> exit 0"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-56 / P2: knip.json keys are exactly $schema, entry, project; no ignore entry of any kind"
    requirement: "CLEAN-02"
    verification:
      - kind: other
        ref: "Task 1 verify node -e key check on knip.json -> exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-11: deletions only after a search of src/, scripts/, test/ incl. vi.mock strings; check:vi-mock passes"
    requirement: "CLEAN-02"
    verification:
      - kind: other
        ref: "npm run check:vi-mock -> 664 mock calls in 610 files, 0 violations; test ! -e src/utils/safetyProviders/types.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Dropping export keywords and deleting dead symbols changes no behaviour: touched modules' tests pass, no recording changes, census and cycles unchanged"
    requirement: "CLEAN-02"
    verification:
      - kind: unit
        ref: "vitest unit+integration, 122 files of touched modules: 120 pass; the 2 failures diagnosed (entryEnvFirst timeout fixed in e48ec88b; spawnSites pre-existing from 25-15, deferred)"
        status: pass
      - kind: integration
        ref: "vitest targeted realpath (31 files) + re-run of the 9 edited unit/integration files: 40 files, 293 tests pass; git status test/realpath/recordings clean"
        status: pass
      - kind: other
        ref: "check:cycles 0 violations; check:census 17 sites, floor 17, 0 problems; format:check clean; check:commits PASS; tsc root, bot, fork24 pass"
        status: pass
    human_judgment: false
  - id: D5
    description: "AUD-BUY-032 absence check replaces the unresolved dynamic import; the proven fixedBug assertion is unchanged"
    requirement: "CLEAN-02"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-BUY-032.test.ts 1/1 pass; check.ts --stage phase24 --through-wave D -> fail=1, only the known AUD-ANTIRUG-008 baseline"
        status: pass
    human_judgment: false
  - id: D6
    description: "AC-38 (part) / AC-39 (part): no main; pino-pretty and @types/uuid gone; @types/express only in devDependencies; knip script"
    requirement: "DEPS-04"
    verification:
      - kind: other
        ref: "Task 2 verify: npm run knip && node -e manifest check -> TASK2_VERIFY_PASS; tsc passes without @types/uuid (uuid 13 ships types); better-sqlite3 loads on Node 22.16.0"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 20: knip at zero Summary

**knip exits 0 at the root with an entry-points-only knip.json. Unused exports are unexported or deleted (src/ and test/), four dead files are deleted after the AC-11 search, AUD-BUY-032's import of a deleted module becomes an absence check, and package.json loses `main`, pino-pretty and @types/uuid, with @types/express kept in devDependencies only.**

## Performance

- **Duration:** 35 min
- **Started:** 2026-12-09T22:02:46Z
- **Completed:** 2026-12-09T22:37:51Z
- **Tasks:** 2 (tracer + manifest)
- **Files modified:** 78 (214 insertions, 697 deletions, lock included)

## Accomplishments

- **knip.json (AC-56):** `$schema`, `entry` and `project` only. `entry` has RESEARCH Pattern 4's five patterns plus, by name, every child script or gate input a test starts or reads by path: the vi-mock gate's fixtures, 10 integration fixtures, 5 real-path fixtures, 23 triage fixtures plus `launcherForwardSeam.cjs`, the seeded-dashboard operator trio, `loadEnvProbe.ts` and `verifyProdRedactChild.ts`. Nothing is ignored.
- **Code side at zero:** the baseline was 59 unused files, 90 unused exports, 25 unused exported types and 1 duplicate. Now it is 0 of each, with no unresolved import.
  - 36 src/ exports and 60 test/ exports or types lost the `export` keyword because their module still uses them.
  - 18 symbols with no use at all were deleted, plus 2 test helpers that only a deleted one used, plus `ChainWsOwner.release()`, whose only caller was the deleted `removeWsProvider`.
  - Deleted files: `src/utils/safetyProviders/types.ts`, `src/utils/retry.ts`, `test/fixtures/chainConfig.ts`, `test/fork/teardown.ts`.
- **Runtime readers handled:** a search for `.<name>` member access and quoted names found one reader knip can't see, the `check-recordings-compared` self-test reading `COMPARED_RECORD_DIRNAME`. It now reads that constant from the declaration. `DELETED_ENV_KEYS` is looked up by AST with no export check, and `refuseIfDirectEntry` keeps its export because the newly declared fixture entries import it.
- **AUD-BUY-032:** `fs.existsSync` over the files the old `honeypotIs` import would resolve to. The `fixedBug` call is byte-identical to HEAD, and check.ts phase24 shows no new failure.
- **Inert mock keys removed:** `removeClient` and `removeWsProvider` in 14 test files plus the harness broadcaster stub. The dead tokenSafety keys, with the `isBlacklistedTokenForChainMock` variables and their reset lines, in 8 files (the deferred 25-14 item, now resolved). The `retry` mock site in `isLiquidityLockedForChain.test.ts`.
- **Manifest (DEPS-04, HYG-02):** `main` removed. pino-pretty and @types/uuid removed. @types/express is now only in devDependencies. Script `knip` added. `npm install --no-audit --no-fund` removed 10 packages and added none. `npm run knip` exits 0.

## Task Commits

1. **Task 1 (tracer): knip config, unused exports and files** - `15dfae8a` (refactor). The tracer gate re-ran the task's `<verify>` end to end and it passed.
2. **Deviation fix: entryEnvFirst explicit timeout** - `e48ec88b` (test)
3. **Task 2: root dependencies, no main, knip script** - `4a66e715` (chore)

**Plan metadata:** the docs commit that follows this SUMMARY

## Files Created/Modified

- `knip.json` - entry points and project globs only
- `package.json`, `package-lock.json` - pruned manifest, knip script
- `README.md` - pino-pretty lines match the code (A7)
- `src/anti-rug/events.ts` - event fragments removed; full signatures documented on the topics
- `src/utils/provider.ts` - `findWsOwner`, `removeWsProvider`, `destroyWsOwner` and `ChainWsOwner.release` removed; WS constants and `WsDetach` module-local
- `src/api/ws/broadcaster.ts`, `src/chainStop.ts`, `src/utils/positionDex.ts` - dead functions removed
- `src/utils/envNumber.ts`, `dbPath.ts`, `dbSchema.ts`, `notifier.ts`, `redact.ts`, `honeypot/bytecodeScan.ts`, `honeypot/types.ts`, `amounts.ts`, `walletNonceScan.ts`, `safetyProviders/unicrypt.ts`, `safetyProviders/lockShare.ts`, `telegramListener.ts`, `api/emergencyJob.ts`, `api/routes/controls.ts` - export keywords dropped
- `scripts/check-recordings-compared.ts` - self-test reads the serializer's record-folder constant from its declaration
- `test/realpath/triage/AUD-BUY-032.test.ts` - absence check
- test harness, fixtures and helpers (chain.ts, world.ts, serializer.ts, capture.ts, fixedBug.ts, knownBug.ts, sentinelWalletMutex.ts, recordingsScan.ts, scenarios/driver.ts, setup.ts and 13 fixtures/helpers) - export keywords dropped or dead helpers deleted
- `test/unit/env/entryEnvFirst.test.ts` - explicit 60 s suite timeout

## Decisions Made

See `key-decisions` in the frontmatter. In short:
- Child scripts become named entry points rather than ignores.
- Dead WS and broadcaster helpers are deleted, after checking that shutdown and close handling don't need them.
- The gate self-test reads the serializer constant by AST.
- The tokenSafety mock-key cleanup is folded into Task 1.
- pino-pretty: use `npx pino-pretty` to read logs (for 25-26 to record in STATE).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] knip.json entries beyond RESEARCH Pattern 4**
- **Found during:** Task 1
- **Issue:** with Pattern 4 exactly, knip 6.55 reported 59 unused files, not the 2 RESEARCH measured. 55 were live child scripts and gate inputs that tests reach by path; the other 4 were dead.
- **Fix:** declared the 55 as entry points by name (still keys `$schema`/`entry`/`project` only, AC-56) and deleted the 4 dead files after the AC-11 search.
- **Files modified:** knip.json, and the 4 deletions
- **Verification:** knip reports 0 unused files. Task 1's key check passes.
- **Committed in:** 15dfae8a

**2. [Rule 3 - Blocking] A gate self-test read an export at run time**
- **Found during:** Task 1
- **Issue:** `scripts/check-recordings-compared.ts` read `ser.COMPARED_RECORD_DIRNAME` from the compiled serializer, a reader knip can't see. Dropping the export would have broken the self-test.
- **Fix:** the self-test reads the declared constant from serializer.ts's syntax tree. It is the same equality check.
- **Files modified:** scripts/check-recordings-compared.ts, test/realpath/harness/serializer.ts
- **Verification:** `test/unit/recordingsComparedGate.test.ts` passes (in the 122-file batch).
- **Committed in:** 15dfae8a

**3. [Rule 1 - Bug, doc] Wrong Collect note in events.ts**
- **Found during:** Task 1, while moving the event-fragment notes onto the topics
- **Issue:** the removed `POOL_COLLECT_EVENT` doc said the allowlist check evaluates `recipient`. `decodeDestination` reads `owner` (D-V3-ALLOWLIST).
- **Fix:** the note on `POOL_COLLECT_TOPIC` now states what the code does. The code itself is unchanged.
- **Committed in:** 15dfae8a

**4. [Rule 3 - Blocking] entryEnvFirst timeout under a parallel batch**
- **Found during:** Task 1's run of the touched modules' tests
- **Issue:** the case that builds the src/ and scripts/ program (3.3 s alone) passed Vitest's 5 s default in the 122-file batch. It passes alone, and nothing in 25-20 makes the program larger (files were only removed). The gap is a missing timeout that predates 25-20, and it would likely trip the W3 gate's full run.
- **Fix:** `describe(..., { timeout: 60_000 }, ...)`, as mainEntry.test.ts does for its program-building cases. No assertion changed.
- **Verification:** 6/6 pass in the second batch.
- **Committed in:** e48ec88b

**5. [Rule 2 - Docs] README pino-pretty claims**
- **Found during:** Task 2
- **Issue:** README said pino-pretty is "enabled in dev". No code enables it (A7), and it is no longer a dependency.
- **Fix:** both lines now say that and point at `npx pino-pretty`.
- **Committed in:** 4a66e715

---

**Total deviations:** 5 auto-fixed (3 blocking, 1 doc bug, 1 doc correctness)
**Impact on plan:** every fix was needed to reach knip zero without ignores, or to keep a gate or a doc truthful. No behaviour changed and no recording changed.

## Issues Encountered

- **The spawn-site gate fails at HEAD, and that predates 25-20.** `test/unit/rails/spawnSites.test.ts` flags `test/unit/env/fixtures/loadEnvProbe.ts:40 require with a non-literal specifier`. 25-15 (2b1d3e92) added the probe, and neither file is in 25-20's diff. The fix is a SAFE-02 rails decision: the probe needs a src/-only path check before it can join `COMPUTED_REQUIRE_FILES`, as `loadedModulesProbe.ts` has. So it is not fixed here; it is recorded in deferred-items.md with two fix candidates. **The W3 gate (25-21) will show this failure.** Its fix round, or a 25-15 follow-up, owns it.
- **check.ts --stage phase24 --through-wave D:** RESULT FAIL with fail=1, which is only the known AUD-ANTIRUG-008 baseline from 25-17 (the gate reviewer records its `assertion_edits`). 25-20 changed no other proven assertion, so there are no new hashes to report.
- **Already-dead locals and imports** found by a `tsc --noUnusedLocals` pass over the touched files (knip reports exports only): 7 entries, all present at HEAD before the plan, recorded in deferred-items.md for Phase 28.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- knip is a zero-issue gate step from W3 on (`npm run knip`).
- For 25-21 (W3 gate): expect the spawnSites failure above and the AUD-ANTIRUG-008 `assertion_edits` review. Recordings, census (17/17), cycles (0) and format are unchanged and clean.
- For 25-24: `main` is gone. `Fixes: AUD-ROOT-007` belongs to 25-24's commit (engines, packageManager), as planned. For 25-26: record the pino-pretty note (A7) in STATE.

## Self-Check: PASSED

- FOUND: knip.json, package.json, scripts/check-recordings-compared.ts, test/realpath/triage/AUD-BUY-032.test.ts
- GONE (deleted as planned): src/utils/safetyProviders/types.ts, src/utils/retry.ts, test/fixtures/chainConfig.ts, test/fork/teardown.ts
- FOUND commits: 15dfae8a, e48ec88b, 4a66e715

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
