---
phase: 26-toolchain-esm
plan: 03
subsystem: infra
tags: [shutdown, sigint, node-floor, closeDb, contracts-logger, esm-prep]

requires:
  - phase: 26-toolchain-esm
    provides: "Vitest 5.1.2 on the CommonJS tree (26-01); inert scripts and the script Node floor (26-02)"
  - phase: 24-capital-safety-fixes
    provides: "the one boot shutdown object and its cleanup in src/bot.ts (24-06, 24-25)"
provides:
  - "src/twoStageShutdown.ts: the two-stage SIGINT/SIGTERM state machine, loadable without the bot"
  - "src/guards/nodeFloor.ts: the bot refuses Node below 26.15.0, as the first import of src/main.ts"
  - "src/bot.ts closes the database through its static import, so in-process boot tests see the whole shutdown"
  - "contracts/scripts/deploy-honeypot-checker.ts loads nothing from the root src/"
affects: [26-08, 26-09, 26-10, 26-11, 26-12, 26-13, phase-30]

actuals:
  tokens: 12938
  tasks: 3
  commits: 5
plan_head_before: 465728710577f74ca89ea6a65743913c38267653
plan_head_after: 265208cb9b18c1e96bac6e3058cff8ea4e1eb129

tech-stack:
  added: []
  patterns:
    - "A module in src/guards/ that must run first is a side-effect import of src/main.ts and uses Node built-ins only"
    - "src/ modules reach src/utils/db only through a static import; createRequire would load a second copy under Vitest"

key-files:
  created:
    - src/twoStageShutdown.ts
    - src/guards/nodeFloor.ts
    - test/unit/botNodeFloor.test.ts
  modified:
    - src/bot.ts
    - src/main.ts
    - src/preflight.ts
    - contracts/scripts/deploy-honeypot-checker.ts
    - docs/operations/going-live.md
    - scripts/red-proof-conversions.ts
    - test/realpath/ordering/boot.test.ts
    - test/realpath/triage/fixtures/AUD-API-002-restart.ts
    - test/unit/mainEntry.test.ts
    - test/unit/env/entryEnvFirst.test.ts

key-decisions:
  - "The bot's Node floor refuses a pre-release build (26.15.0-nightly) as well as an unreadable version"
  - "src/guards/nodeFloor.ts exports BOT_NODE_FLOOR and isAtBotNodeFloor; the source tests find the module by BOT_NODE_FLOOR"

patterns-established:
  - "src/main.ts order: Node floor, env loader, everything else"

requirements-completed: [TOOL-05, TOOL-06]

coverage:
  - id: D1
    description: "The two-stage state machine is in src/twoStageShutdown.ts character for character, and its own tests pass unedited"
    requirement: TOOL-06
    verification:
      - kind: other
        ref: "diff of src/bot.ts lines 6673-6820 at 154e85a8 against src/twoStageShutdown.ts: empty"
        status: pass
      - kind: unit
        ref: "test/unit/bot/twoStageSigint.test.ts (5 tests; file unchanged since 154e85a8)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The shutdown cleanup runs to its end in the in-process boot tests: database closed, shutdown.complete, exit 0"
    requirement: TOOL-05
    verification:
      - kind: integration
        ref: "ordering/boot, wsOwner, AUD-API-002, AUD-BUY-008, AUD-BUY-042, AUD-BUY-050 and twoStageSigint (7 files, 29 tests passed)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The bot refuses Node below 26.15.0 before anything else loads, with one line naming 26.15.0 and exit 1"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "test/unit/botNodeFloor.test.ts, test/unit/mainEntry.test.ts, test/unit/env/entryEnvFirst.test.ts (3 files, 19 tests passed)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The contracts deploy script builds its own logger before dotenv runs; the preflight reasons and the guide say deploys wait for Phase 30"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "cd contracts && node node_modules/typescript/bin/tsc --noEmit (exit 0); type-checked only, never run"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 03: Shutdown Module, Bot Node Floor and Contracts Logger Summary

**The two-stage shutdown is its own module, moved character for character, the bot refuses Node below 26.15.0 as its first import, and the in-process boot tests now see the shutdown close the database and exit 0**

## Performance

- **Duration:** 7 min
- **Started:** 2026-12-14T21:42Z
- **Completed:** 2026-12-14T21:49Z
- **Tasks:** 3
- **Files modified:** 13

## Accomplishments

- `src/twoStageShutdown.ts` is lines 6673-6820 of `src/bot.ts` at 154e85a8. The diff is empty. `bot.ts` imports what it uses and re-exports the function and its three types.
- `closeAndExit` uses `closeDb` from the static import. The cleanup used to stop at a `require` that a Vitest worker could not resolve.
- `src/guards/nodeFloor.ts` runs as the first import of `src/main.ts`, before the env loader.
- The contracts deploy script has its own pino logger, created before `dotenv.config()`. It was type-checked only.

Test results, all on Node 26.15.0:

| Task | Files | Tests | Failed |
|---|---|---|---|
| 1 | 7 | 29 | 0 |
| 2 | 3 | 19 | 0 |
| 3 | type check of `contracts/` | - | 0 errors |

The root type check (`tsc --noEmit`) also passed after each task.

### Tests whose assertions changed (AC-06)

After the static import, ten tests in exactly five files failed, each with "TEST-ENVIRONMENT LIMIT LIFTED" and exit calls `[0]`: `ordering/boot.test.ts` (3), `wsOwner.test.ts` (2), `AUD-API-002.test.ts` (2), `AUD-BUY-008.test.ts` (2) and `AUD-BUY-042.test.ts` (1). The pins are in two files, `boot.test.ts` and the shared `fixtures/AUD-API-002-restart.ts`. The other four test files did not need an edit.

| Was asserted | Now asserted |
|---|---|
| The cleanup ends with the caught "Cannot find module './utils/db'" error | The cleanup logs `shutdown.db`, "Database connection closed" and `shutdown.complete` with exit code 0 |
| No `process.exit` call | Exactly one, with 0, also after the microtasks drain |
| The database is still open (the harness teardown closes it) | The database is closed by the cleanup |

Everything else those two helpers assert is the same. No title and no `fixedBug` call changed.

### TDD record (Task 2)

- **RED** (`89e43e4a`): the module was a skeleton that accepts every Node. Six tests failed, all on their assertions: four in `botNodeFloor`, `mainEntry` (4) and `entryEnvFirst` (a). The evidence check returned `RED_EVIDENCE_OK` for the target test "refuses a version below 26.15.0 by major, minor or patch, and accepts 26.15.0 and later". It failed because 24.18.0 and 26.14.9 were accepted, which is the planned reason.
- **GREEN** (`1b5b9f11`): the real floor and the import order.
- **REFACTOR:** none.

## Task Commits

1. **Task 1 (tracer): move the two-stage shutdown and close the database through a static import** - `8666263f` (the move), `4f36578a` (the static import and the tests)
2. **Task 2: the bot's Node floor** - `89e43e4a` (test), `1b5b9f11` (feat)
3. **Task 3: the contracts deploy script's own logger** - `265208cb`

## Files Created/Modified

- `src/twoStageShutdown.ts` - the state machine
- `src/guards/nodeFloor.ts` - `BOT_NODE_FLOOR`, `isAtBotNodeFloor` and the check on load
- `src/bot.ts` - import and re-export; `closeDb` in the static import
- `src/main.ts` - the floor import first; comments
- `src/preflight.ts`, `docs/operations/going-live.md` - the command stays, with a note that contract deploys wait for Phase 30; the guide no longer says the deployer imports the root logger
- `contracts/scripts/deploy-honeypot-checker.ts` - its own logger
- `scripts/red-proof-conversions.ts` - three rows name the new file
- `test/unit/botNodeFloor.test.ts` - the versions, the `.nvmrc` pin, and a load below and at the floor
- `test/unit/mainEntry.test.ts`, `test/unit/env/entryEnvFirst.test.ts` - the new order, for `src/main.ts` only
- `test/realpath/ordering/boot.test.ts`, `test/realpath/triage/fixtures/AUD-API-002-restart.ts` - the whole shutdown

## Decisions Made

- A pre-release build such as 26.15.0-nightly is below the floor, as the research recommended.
- The source tests find the floor module by its export `BOT_NODE_FLOOR`, like the other modules they look up.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Pointed three red-proof rows at the new module**
- **Found during:** Task 1
- **Issue:** The rows `sigint-not-registered`, `sigterm-not-registered` and `second-signal-no-force` in `scripts/red-proof-conversions.ts` find their text in `src/bot.ts`, and that text moved.
- **Fix:** The three rows name `src/twoStageShutdown.ts`. The mutations are the same.
- **Files modified:** scripts/red-proof-conversions.ts
- **Verification:** Type check. The runner was not run (no mutation checks).
- **Committed in:** `8666263f`

**2. [Rule 1 - Stale record] Closed the Phase 23 deferred item about this limit**
- **Found during:** Task 1
- **Issue:** The Phase 23 `deferred-items.md` entry "In-process boot tests cannot reach `shutdown.complete`" was open with Phase 28 as owner. It names a static import of `closeDb` as the fix.
- **Fix:** Marked resolved, with the commit.
- **Files modified:** .planning/phases/23-test-safety-net-harness-triage-characterization/deferred-items.md
- **Committed in:** the plan metadata commit

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 stale record)
**Impact on plan:** None on scope.

## Issues Encountered

- The RED evidence check refused Vitest's TAP output because the test rails print their own lines on the same stream. The target file was run once more with the JUnit reporter writing to a file, and that report was accepted.
- The tracer check was not repeated after its commit. The passing run was on the committed content.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The Ctrl+C proof entry can import `createTwoStageShutdown` from `src/twoStageShutdown.ts` without the bot.
- `test/unit/bot/twoStageSigint.test.ts` still imports from `src/bot` and is unchanged. Its comment at line 181 says the cleanup stops at `require('./utils/db')`, which is no longer true. Correct it when a later plan edits that file's import path.
- `README.md` line 274 says `src/main.ts` imports the env loader first. It is second now. 26-09 edits that file.
- 26-09 still has these CommonJS forms to convert here: `require.main` and `require('./bot')` in `src/main.ts`, `require.main` in `src/bot.ts` and `src/guards/directEntry.ts`, and `__dirname` in `test/unit/botNodeFloor.test.ts`. `mainEntry` (4) counts the `require` call in `src/main.ts`.
- The contracts edit makes the contracts CI jobs run on this phase's PR (D-14).
- The full suite, the signing census and the format check were not run here. They belong to the W1 gate, 26-08.
- No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
