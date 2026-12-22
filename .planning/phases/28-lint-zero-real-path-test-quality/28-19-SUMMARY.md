---
phase: 28-lint-zero-real-path-test-quality
plan: 19
subsystem: testing
tags: [real-path, wiring, restart-resume, two-stage-sigint, periodic-checks, positions, chain-restart, vitest]
status: complete

requires:
  - phase: 28-18
    provides: the buy-path rewrites; the PENDING map at 111 entries
provides:
  - test/realpath/wiring/ (D-08) with inProcessBoot.ts, the in-process boot driver that hands the test the signal listeners the boot added
  - test/realpath/wiring/exitFailedHeldResume.test.ts (failed-held resume on two V2 DEXes over a temp DB, restartGraph, the real boot)
  - test/realpath/wiring/twoStageSigint.test.ts (the two-stage stop of the whole bot)
  - test/realpath/modules/app/chainRestart.test.ts (the real onRestart through the booted dashboard Start)
  - test/realpath/modules/app/periodicChecks.test.ts (MEV, mid-run wallet and WebSocket health loops on the real path)
  - test/realpath/modules/api/positionsHelper.test.ts (buildPositionsWithLivePrices with the real queryPrice and database)
  - AUD-TESTU-005 and AUD-TESTU-020 closed (phase-28 fixed records)
affects: [28-34 (W2 gate), 28-23 (test/integration/api/positions.test.ts still uses test/fixtures/api.fixtures.ts createMockBscMultiDexContext)]

actuals:
  tokens: 16800
  tasks: 3
  commits: 7
plan_head_before: 7dba496fedb4a9c9d1c06c433d379aecf15e659d
plan_head_after: d62b7ebc6596bfcb9699db1f45ebaafde52f89c8

tech-stack:
  added: []
  patterns:
    - "A wiring test boots the real startMultiChainBot in process (inProcessBoot.ts withBootedBot) and ends it itself through the SIGINT/SIGTERM listeners the boot added; process.exit is the permitted spy, typed without a stand-in cast"
    - "An unhealthy MEV relay on the real path: BSC's bloXroute relay refuses the bot's key once vi.stubEnv changes the header the harness relay checks (the bot keeps the one it loaded)"
    - "A relay that does not answer: the scenario relay route's handler is wrapped so the health-check ping is answered 504 only after the request's own axios timeout; RPC_TIMEOUT_MS below it makes the loop's bound the one that ends the tick"
    - "A tick that rejects on the real path: the strategies and the wallet check catch their own errors, so the rejection comes from the tick's alert failing (failAlerts)"

key-files:
  created:
    - test/realpath/wiring/inProcessBoot.ts
    - test/realpath/wiring/exitFailedHeldResume.test.ts
    - test/realpath/wiring/twoStageSigint.test.ts
    - test/realpath/modules/app/chainRestart.test.ts
    - test/realpath/modules/app/periodicChecks.test.ts
    - test/realpath/modules/api/positionsHelper.test.ts
  modified:
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-005.json
    - .planning/audit/findings/AUD-TESTU-020.json
  deleted:
    - test/unit/chainRestart.test.ts
    - test/unit/bot/exitFailedHeldResume.test.ts
    - test/unit/bot/twoStageSigint.test.ts
    - test/unit/app/periodicChecks.test.ts
    - test/unit/positionsHelper.test.ts

key-decisions:
  - "chainRestart: the one case not already covered (an unhealthy relay) runs on BSC, whose bloXroute check is an HTTP ping; the throw case is deleted because the real strategies never throw from healthCheck, so the real onRestart's catch has no trigger"
  - "exitFailedHeldResume marks both real positions failed-held (the S-1 branch on two DEXes) and adds a position sold after a failed exit; the plain pending resume and the zero-balance close are already pinned by ordering/boot.test.ts and triage/AUD-DB-003.test.ts"
  - "exit.failed-held.resumed is logged once by the exit resume and once by the anti-rug resume per position; the wiring test asserts both, split by the pool-type field"
  - "The WebSocket skip-in-flight case raises RPC_TIMEOUT_MS to 60000 (above the 36 s check interval; WATCHDOG_BUDGET_MS 105000 to keep its cross-key rule), since at the default 15 s bound a check can never overlap the next"

duration: 24min
completed: 2026-12-22
---

# Phase 28 Plan 19: Startup, resume, periodic-check, chain-restart and positions rewrites Summary

**The 35 cases of five fake-heavy unit files are now real-path tests: the restart resume and the two-stage stop drive the whole bot from outside through a new in-process boot driver, the dashboard Start runs the real onRestart, the periodic loops run with the real strategy, wallet check and WebSocket owner, and the position values use the real queryPrice. AUD-TESTU-005 and AUD-TESTU-020 are closed.**

## Performance

- **Duration:** about 24 min
- **Completed:** 2026-12-22
- **Tasks:** 3
- **Files:** 6 created, 5 modified, 5 deleted

## Accomplishments

- **Task 1 (tracer), chainRestart (AUD-TESTU-020):** test/realpath/modules/app/chainRestart.test.ts. A real BSC boot through the AUD-API-002 fixture `withRealBoot`. Dashboard Stop, then the relay refuses the key, then Start. The real `restartChainListeners` answers 200 `running` with `['MEV service unreachable']` after one relay ping, logs the warning, and resumes each DEX listener once on the one socket. Of the old cases, 3 are covered by wsOwner.test.ts AC-42 c/d. 1 (the throw) is deleted because it tested its own copy of the code.
- **Task 2, wiring (AUD-TESTU-005):**
  - **test/realpath/wiring/exitFailedHeldResume.test.ts:**
    - **Setup:** two real snipes, on uniswap-v2 and sushiswap-v2. Both are marked failed-held by the bot's own statement. A position sold after a failed exit is written by the bot's statements. The bot then restarts on the same temp file with `ETH_SNIPE_AMOUNT` 0.002 and runs the real `startMultiChainBot`.
    - **Results:** each held position resumes (exit monitor, timer, anti-rug registration) on its own DEX. Its first quotes go to that DEX's router, and its first quote is its stored probe. The sold position is not resumed, and nothing reaches the node for it. The run ends through the real SIGINT with exit 0.
  - **test/realpath/wiring/twoStageSigint.test.ts:**
    - The first SIGINT runs the real cleanup once and arms the one `shutdown.grace` backstop.
    - A second SIGINT, and then a SIGTERM, each exit 130 with no second cleanup and no new timer.
    - The backstop exits 1 at SIGINT_GRACE_MS (1234), not at 1233.
  - The 4 floating-promise sites of the old exitFailedHeldResume file (28-PROMISE-SITES.md rows 68 to 71) are gone with the file.
- **Task 3:**
  - **test/realpath/modules/app/periodicChecks.test.ts (8 cases):**
    - **MEV loop (BSC relay):** a held unreachable alert makes the next tick skip (`mev.health.skipped-in-flight`). A failed alert is escalated. A relay that does not answer within RPC_TIMEOUT_MS 2000 is escalated at the bound.
    - **Wallet check:** a held balance read makes the next tick skip. An undercut whose pause alert fails pauses the bot and is escalated. A read that never answers ends at 15 s with today's failed-read pause.
    - **WebSocket owner health check:** a held head read makes the next check skip. A read that never answers gives `ws.health.check-failed` at the bound.
    - **After each case:** the next tick or check runs again.
  - **test/realpath/modules/api/positionsHelper.test.ts (6 cases):**
    - Two open positions are each quoted for their own held amount, and a closed position is left out.
    - A position on a chain with no context, and one on an unconfigured DEX, show no value (quote-failed) and are never quoted.
    - After a real partial sell, `unrealizedPnl` is net of the cost, the buy gas and the sell gas.
    - BSC V3 positions are quoted on the pancakeswap-v3 and uniswap-v3 quoter they name.
  - Of the old cases, 4 are covered (exitPricing, amountReaders, AUD-API-016, AUD-API-029) and 1 is merged.
  - AUD-TESTU-005 and AUD-TESTU-020 are closed per section 9.

## Cases accounted (35)

| Old file | Cases | Rewritten into new cases | Merged | Covered (D-09) | Deleted with reason |
|---|---:|---:|---:|---:|---:|
| chainRestart | 5 | 1 | 0 | 3 | 1 |
| exitFailedHeldResume | 6 | 1 | 3 | 2 | 0 |
| twoStageSigint | 5 | 3 into 2 | 2 | 0 | 0 |
| periodicChecks | 8 | 8 | 0 | 0 | 0 |
| positionsHelper | 11 | 6 into 6 | 1 | 4 | 0 |

PRUNE-LIST tally after this plan: unit 1335 start, 148 deleted, now 1187. realpath 1263 start, 106 added, now 1369.

## Task Commits

1. **Task 1:** `b1c01141` test(28-19): chainRestart on the real onRestart (`Fixes: AUD-TESTU-020`)
2. **Task 2:** `86cc21eb` test(28-19): twoStageSigint as a wiring test; `bec1872b` test(28-19): exitFailedHeldResume as a wiring test (`Fixes: AUD-TESTU-005`)
3. **Task 3:** `22efc200` test(28-19): periodicChecks on the real path; `50f73709` test(28-19): positionsHelper on the real path; `91c1e649` typing(28-19): index-clean reads in the new wiring and periodic-check tests; `d62b7ebc` docs(28-19): close AUD-TESTU-005, AUD-TESTU-020

## Checks run (once each per commit)

- **New test files:** chainRestart 1/1, twoStageSigint 2/2, exitFailedHeldResume 1/1, periodicChecks 8/8, positionsHelper 6/6. After the index fixes, the changed files ran once more together: 17/17.
- **`npm run typecheck`:** exit 0 at every commit.
- **`npm run check:realpath-mocks`:** 0 violations and 0 stale entries at every commit. PENDING went from 111 to 106 entries.
- **ESLint** (`--max-warnings=0`, no-unnecessary-condition off) on test/realpath/wiring, modules/app and modules/api: 0 problems.
- **`tsc --noUncheckedIndexedAccess`:** 0 errors in test/realpath/(wiring|modules/app|modules/api).
- **`check.ts --stage triage`:** `RESULT PASS stage=triage fail=0 pending=0 warn=0`. Both records have status `fixed` with a phase-28 triage record.

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A new wiring boot driver instead of `withRealBoot`**
- **Found during:** Task 2
- **Issue:** The fixture `withRealBoot` asserts that no position is resumed at boot, and it sends the SIGINT itself. That rules it out for the resume test and for the two-stage test.
- **Fix:** Added test/realpath/wiring/inProcessBoot.ts (`withBootedBot`), the boot.test.ts recipe that leaves the ending to the test. Its process.exit spy is typed without a function-literal cast, because the gate flagged the `as never` form (D-10).
- **Commit:** `86cc21eb`

**2. [Rule 3 - Blocking] Real triggers for the periodic loops' "rejects" cases**
- **Found during:** Task 3
- **Issue:** The real strategies and the real wallet check never reject: each catches its own error.
- **Fix:** The tick's rejection comes from its alert failing (`failAlerts`), which is the real path to the escalation. The not-answering relay is answered 504 only after the request's own axios timeout, because the harness axios ignores `timeout`. RPC_TIMEOUT_MS 2000 is below that timeout, so the loop's bound is what ends the tick, as it would in production.
- **Commit:** `22efc200`

**3. [Rule 1 - Test fact] exit.failed-held.resumed is logged twice per position**
- **Found during:** Task 2
- **Issue:** Both the exit resume and the anti-rug resume log the op. The first assertion expected one entry per position.
- **Fix:** The test asserts each resume's entries separately. This is correct behavior, not a weakened assertion.

**4. [Rule 3] The WebSocket check reads again only after another full silent window**
- **Found during:** Task 3
- **Issue:** The answered head read refreshes the owner's last sign of life, so the next read comes within two intervals of the release, not one.
- **Fix:** The case steps two intervals.

**5. [Process] Tracer gate**
- **Found during:** Task 1
- **Issue:** The Task 1 `<verify>` checks would have had to run again for the tracer gate.
- **Fix:** They ran once on the committed state. Per CLAUDE.md (no repeated runs), that one run counts as the tracer gate.

**6. [Process] Index fixes after the earlier commits**
- **Found during:** Task 3
- **Issue:** The plan's `noUncheckedIndexedAccess` typecheck in Task 3 found 6 indexed reads in the new files, 4 of them in files committed earlier.
- **Fix:** Each became `must()`. They are committed separately as `typing(28-19)`, and the changed files ran once more.
- **Commit:** `91c1e649`

## Issues Encountered

None beyond the deviations above. No rewritten test failed on the real code, so no new finding was raised.

## Next Phase Readiness

- PENDING is at 106 entries. The W2 gate (28-34) runs the full suites and compares the recordings.
- The orchestrator should know about one comment: scripts/check-realpath-mocks.ts line 214 still names test/unit/app/periodicChecks.test.ts as the example of a logger spy. That file is now deleted, and the comment was left as it is because a gate change beyond PENDING was out of scope.
- test/fixtures/api.fixtures.ts `createMockBscMultiDexContext` stays, because test/integration/api/positions.test.ts (28-23) still uses it.

## Self-Check: PASSED

- The 6 created files exist and the 5 old files are gone.
- Commits b1c01141, 86cc21eb, bec1872b, 22efc200, 50f73709, 91c1e649 and d62b7ebc are on HEAD.
