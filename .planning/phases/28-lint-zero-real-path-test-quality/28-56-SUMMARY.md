---
phase: 28-lint-zero-real-path-test-quality
plan: 56
subsystem: testing
tags: [fork-run, validation, AC-43, D-FORK-REHEARSAL, UFV-05]
status: complete
requires:
  - phase: 28-55
    provides: W4 gate passed, validation map complete except the fork run
provides:
  - 28-FORK-RESULTS.json, the operator's fork run on the final code commit
  - 28-VALIDATION.md signed off (validated, nyquist_compliant)
affects: [29]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FORK-RESULTS.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md
    - .planning/WINDOWS.md
key-decisions:
  - "28-56: the fork run is compared with 54 expected cases, not the static 51: two for loops run 3 more cases than the static method counts; the static count stays as it is"
requirements-completed: [TEST-06, QUAL-03]
coverage:
  - id: D1
    description: "The operator's fork run passes on the final code commit with no failed or skipped case"
    requirement: TEST-06
    verification:
      - kind: other
        ref: "npm run test:fork at dafff142 (operator, 2026-12-23): 54 passed, 0 failed, 0 skipped"
        status: pass
    human_judgment: false
  - id: D2
    description: "The validation map is signed off"
    verification:
      - kind: other
        ref: "grep -q 'nyquist_compliant: true' .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md"
        status: pass
    human_judgment: false
actuals:
  tokens: 3038
  tasks: 3
  commits: 2
commits: 2
plan_head_before: a5be4c45e2c80f0086211aeb4a4ca9fe660725ba
plan_head_after: 6704c872c697f9268c3edb5a3a47a10daeeebe66
duration: 1 min
completed: 2026-12-23
---

# Phase 28 Plan 56: Operator fork run Summary

**The operator's fork run passed on the final code commit `dafff142`: 54 of 54 cases, none skipped, 43 of them talking to the fork node. The validation map is signed off.**

## Performance

- **Duration:** 1 min between the ledger entry and the last task commit (17:52:04 to 17:52:36 UTC); reading before that is not counted. The operator's run took 746 s.
- **Tasks:** 3 (Task 2 was the operator's)
- **Files:** 3 planning files; no change to `src/`, `test/` or `scripts/`

## Accomplishments

- `28-FORK-RESULTS.json` records run 2 on `dafff142` and the superseded run 1 (51 passed, 3 failed; test defects, fixed in `dafff142`).
- `28-VALIDATION.md` is `validated`, with the fork row filled and one line for the review fixes and their gate run (`315c060f`, 3364 of 3364 tests).
- `WINDOWS.md` entry 1 is fixed: UFV-05 passed in this run. The ledger has 0 open entries.

## The three extra cases

The static count is 51 and the run executed 54. The static method counts an `it()` in a `for` loop once:

- `test/fork/realLaunchReplay.fork.test.ts:257` runs one `it()` over 3 fixtures: 2 more.
- `test/fork/phase24/ufv09-price-probe.fork.test.ts:255` runs one `it()` over 2 fixtures: 1 more.

The static count is right by its own method, so `28-CASE-COUNTS.json` is unchanged.

## Zero-tests guard

`git diff a745c2bf..HEAD -- scripts/run-fork-suite.ts` changes two type annotations in `judgeForkReport` (`| null | undefined` added). The guard lines are unchanged.

## Task Commits

1. **Task 1: final code commit and readiness** - `eaadaa70` (docs)
2. **Task 2: operator fork run** - no commit
3. **Task 3: record the run, sign off validation** - `6704c872` (docs)

## Decisions Made

- The run is compared with 54 expected cases, with the two loops named in `28-FORK-RESULTS.json`.

## Deviations from Plan

**1. [Rule 1 - Bug] The plan's check wanted passed = static count**
- **Found during:** Task 3
- **Issue:** 54 passed against a static count of 51, for the reason above.
- **Fix:** the check compares `passed` with `expected_run.cases`, and that number with the static count plus the two loops. It passes.
- **Committed in:** `eaadaa70`, `6704c872`

**2. `data/` untouched is based on file times, not a verify-prod-untouched verdict (T-28-77)**
- `npm run test:fork`, the command the plan gave, prints no such verdict. The orchestrator checked after the run: nothing in `data/` modified since 2026-12-10, `bot.db` not since 2026-12-08. File times do not show reads. The two blocked accesses are the rail tests' own temp-folder probes.

**3. Task 1 was recorded after the operator's run, and its checks were not repeated**
- Typecheck, `check:vi-mock` and `check:realpath-mocks` had passed on exactly `dafff142` (run by the orchestrator).

**Total deviations:** 3. **Impact:** none on the code.

## Issues Encountered

The run log has three `mev.inclusion.recheck-failed` errors, all during `antiRugDetector.fork.test.ts`. Traced for the first: the case's buy was mined at 17:27:08, the next cases re-pinned the fork, and the recheck at 17:27:20 logged the buy as reorged out and read `balanceOf` on a token that no longer exists there (`0x`). The other two have the same log pattern. The refusal of the empty answer is the OD-20 behavior. This comes from re-pinning in the test; no case failed.

## User Setup Required

None.

## Next Phase Readiness

All 56 plans of Phase 28 are executed. Any later change to `src/` or the fork suite needs a new fork run (AC-43).

## Self-Check: PASSED

The three files exist and both task commits are in the branch history.
