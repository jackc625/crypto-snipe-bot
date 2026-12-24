---
phase: 28-lint-zero-real-path-test-quality
plan: 34
subsystem: testing
tags: [wave-gate, vitest, real-path, fake-ban, recordings]

requires:
  - phase: 28-lint-zero-real-path-test-quality
    provides: "28-14..28-33 test rewrites (the 81 faking files), wave-gate.sh (28-04), the W1 record (28-13)"
provides:
  - "gate/W2-GATE-RESULT.json: the W2 wave gate passed on its first run (gate_fail 0)"
  - "28-VALIDATION.md W2 line and TEST-06 / TEST-07 rows with evidence"
affects: [28-37, 28-38, 28-39, 28-40, 28-41, 28-45, 28-54]

actuals:
  tokens: 2100
  tasks: 2
  commits: 2
plan_head_before: f6a4c45ff487085837fe00d13acaa939976b98d5
plan_head_after: 300e5ff53ed2c5bd36acf1919e6e58911b2f1b9a

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/gate/W2-GATE-RESULT.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md

key-decisions:
  - "W2 gate passed on the first run at f6a4c45f: 3112 of 3112 tests passed, 152 of 152 recordings match, census 17; no re-run"
  - "The fake-list check covers only the 83-file table above the '## Cast-only files' heading; the 48 cast-only PENDING files stay pending by design for 28-37..28-41 (W3)"

requirements-completed: [TEST-06, TEST-07]

duration: 13min
completed: 2026-12-22
status: complete
---

# Phase 28 Plan 34: W2 Wave Gate Summary

**The W2 wave gate passed on its first run after the test rewrite: 533 files and 3112 tests all passed, all 152 real-path recordings match, the signing census holds at 17, and no faking file is left pending.**

## Performance

- **Duration:** about 13 min (gate run 10:32:13Z to 10:43:12Z, 11 min)
- **Started:** 2026-12-22T10:32:12Z
- **Completed:** 2026-12-22T10:45Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- **W2 gate (one run, `wave-gate.sh W2 /c/Users/jackc/AppData/Local/Temp/csb-28-W2`), head `f6a4c45f`, Node v26.15.0:** `gate_fail` 0.
  - Suite (railed through `scripts/verify-prod-untouched.ts`): 533 files, 3112 tests, 3112 passed, 0 failed, 0 skipped. The W1 39-file allowance no longer applies; `gate/W1-ALLOWED-FAILURES.txt` stays as the W1 record.
  - Recordings compared: run `vpu-20261222T103228-13720-48c264`, match 152, written 0, differs 0, absent 0, error 0 (`RESULT PASS (tracked 152, compared 152)`).
  - Census: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; ... 0 problem(s)`.
  - Fake-ban gate: `0 violations, 98 more in 48 PENDING files, 0 stale PENDING entries`.
  - Every other step exit 0: typecheck, vi-mock paths, census floor history, check:commits, check:smoke, triage (`fail=0 pending=0`), check:deps, check:sizes (files and functions), format:check, lint (report mode until 28-43: 3985 errors reported, not blocking), CI checks (pins, .todo ban, root-docs ban, contracts tsc), clean tree. Type-coverage (28-44) and coverage floors (W4 only) were recorded as exit null, as designed.
- **Fake list:** no PENDING reason in `scripts/check-realpath-mocks.ts` starts with `'fake: '`, and no row of the 83-file table in 28-FAKES-LIST.md says pending. The 48 remaining PENDING entries are all cast-only (`cast` reasons), owned by 28-37..28-41.

## AC-27 midway check (case totals)

| Suite | 28-CASE-COUNTS.json start | PRUNE-LIST tally "Now" | `vitest list` at f6a4c45f | W2 run (vitest.json) |
|-------|---:|---:|---:|---:|
| unit | 1335 | 973 | 988 | 1268 |
| integration | 280 | 117 | 117 | 122 |
| realpath | 1263 | 1542 | 1542 | 1722 |

- Like for like (`vitest list`, the method 28-CASE-COUNTS.json names, collection only): integration and realpath match the tally exactly. Unit is 15 over, and that is exactly `test/unit/infra/contractRead.test.ts` (15 cases), which 28-08 added before 28-14 started the tally (the tally's unit "Added 1" does not include it). Nothing is unaccounted for.
- The run's counts are higher than `vitest list`'s. W1 shows the same gap (run 3353 against 2878 listed at the start), so it comes from the counting method, not a drift. 28-54 does the end reconciliation with the `vitest list` method.

## Task Commits

1. **Task 1 (tracer): run the W2 gate and check the fake list** - `ba0a7e72` (docs)
2. **Task 2: record W2 in the validation map** - `300e5ff5` (docs)

Tracer gate: the gate passed end to end, so no re-run was needed.

## Files Created/Modified

- `.planning/phases/28-lint-zero-real-path-test-quality/gate/W2-GATE-RESULT.json` - the W2 gate record, copied from the outdir
- `.planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md` - W2 line; TEST-06 (fake-ban step, 48 cast-only PENDING left) and TEST-07 (midway counts) rows

## Decisions Made

None beyond the plan, except for the scoping in the deviation below.

## Deviations from Plan

**1. [Orchestrator note 2] Fake-list verify scoped to the 83-file table**
- **Found during:** Task 1
- **Issue:** The plan's one-liner `grep -ci '| pending' 28-FAKES-LIST.md` also counts the 48 rows of the "## Cast-only files" section, which stay pending by design until W3 (28-37..28-41).
- **Fix:** The check ran as `awk '/^## Cast-only files/{exit} {print}' 28-FAKES-LIST.md | grep -ci '| pending'` (result 0), together with the plan's `'fake: '` grep (result 0) and the record check (pass).
- **Committed in:** n/a (no file change)

**2. One collection-only `vitest list` per suite (unit, integration, realpath)** for the AC-27 midway check: this is the plan's acceptance criterion, measured with the same instrument as 28-CASE-COUNTS.json. No tests ran. The output stayed in the scratchpad.

**Total deviations:** 2 (one verify-scope adaptation, one measurement for the acceptance criterion). No code change, and no extra test run.

## Issues Encountered

None. The gate passed on its first run.

## User Setup Required

None.

## Next Phase Readiness

- W3 (28-35..28-45) can start: the suite is green with no allowance, the recordings match, and the 48 cast-only PENDING files are the remaining TEST-06 work.

## Self-Check: PASSED

- FOUND: gate/W2-GATE-RESULT.json (wave W2, gate_fail 0, suite failed 0, tests 3112)
- FOUND: 28-VALIDATION.md W2 line
- FOUND: ba0a7e72, 300e5ff5 (ancestors of HEAD)

---
*Phase: 28-lint-zero-real-path-test-quality*
*Completed: 2026-12-22*
