---
phase: 28-lint-zero-real-path-test-quality
plan: 50
subsystem: testing
tags: [coverage, vitest, v8-coverage, ci-gate, TEST-10, TEST-06]
status: complete
requires: [28-49]
provides:
  - scripts/check-coverage-floors.ts, the per-area branch-coverage gate (AC-35, AC-36)
  - the one branch-coverage measurement on the rewritten suites, with every uncovered arm classified (28-COVERAGE.md)
  - 418 keyed proposals of unreachable arms (scripts/coverage-unreachable.json, status proposed)
  - the two operator lists for D-15 stop 2 (28-STOP2-LISTS.md)
affects: [28-51, 28-52, 28-53, 28-54, 28-55]
tech-stack:
  added: []
  patterns:
    - "A branch arm is named by file, function, branch text and arm index, never by line and column"
key-files:
  created:
    - scripts/check-coverage-floors.ts
    - scripts/coverage-unreachable.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-COVERAGE.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-STOP2-LISTS.md
  modified:
    - vitest.config.ts
    - package.json
    - scripts/lib/requireNodeFloor.ts
    - test/unit/env/entryEnvFirst.test.ts
    - test/unit/domainLayout.test.ts
    - test/unit/rails/dotenvSrcSkip.test.ts
    - docs/TESTING.md
    - docs/DEVELOPMENT.md
key-decisions:
  - "28-50: the coverage gate matches the report's branches to the source by type and order, because the report's columns can be off by a parenthesis; a report that does not fit the source fails with exit 2"
  - "28-50: a file the report lists twice under another letter case (Windows) counts once, with the arms either copy covered"
  - "28-50: measured branch coverage is buy 80.89, exit 88.80, anti-rug 75.26, nonce 81.99, submission 89.39 percent; 353 of the 771 uncovered arms are reachable and 418 are proposed unreachable"
requirements-completed: []
coverage:
  - id: D1
    description: "One gate judges branch arms per money-path area from a merged report: 90% unrounded, each area alone, an empty area fails (AC-35, AC-36, AC-38)"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "one-time demonstration below: 90/100 passes, 8999/10000 fails, a report without the nonce folder fails with exit 1"
        status: pass
    human_judgment: false
  - id: D2
    description: "Branch coverage is measured once on the rewritten suites and each of the 771 uncovered arms has one row: reachable with its scenario, or proposed unreachable with a reason (AC-37)"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "28-COVERAGE.md rows (771) equal the merged report's uncovered count (771)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The won't-fix list and the unreachable list are ready for the operator (AC-25, AC-37)"
    requirement: TEST-06
    verification: []
    human_judgment: true
    rationale: "The operator reads and answers both lists in 28-51"
actuals:
  tokens: 96000
  tasks: 3
  commits: 4
  plan_head_before: 446fa51c3d3e27347101653c1438aa935e8c8757
  plan_head_after: 795292bfa0176ea3d644822d0d01689facd62242
commits: 4
plan_head_before: 446fa51c3d3e27347101653c1438aa935e8c8757
plan_head_after: 795292bfa0176ea3d644822d0d01689facd62242
duration: 29min
completed: 2026-12-22
---

# Phase 28 Plan 50: Coverage gate, measurement and stop-2 lists Summary

**A per-area branch-coverage gate replaces the global 70% floor. The rewritten suites measure 75% to 89% per area, each of the 771 uncovered branch arms is classified, and both operator lists are ready.**

## Performance

- Duration: about 29 min, 12.6 of them the measuring run. Tasks: 3. Commits: 4 plus this closing docs commit.

## What was done

**Task 1 (tracer), 62d6e1a0 and a94373ae.** `scripts/check-coverage-floors.ts` reads one merged `coverage-final.json` and judges the five areas alone. It subtracts only entries with status `approved`, and it fails on any list entry, proposed or approved, that matches no branch or whose arm is covered. It reads `scripts/coverage-floors.json` once 28-54 creates it. The global 70% block is gone from `vitest.config.ts`; `include` and `exclude` are unchanged. `test:coverage` runs the three projects, and `check:coverage-floors` is new.

**Task 2, 51fca427.** 28-COVERAGE.md holds one row per uncovered arm, grouped so that arms one test covers stand together. The scenarios nearest to money are marked.

**Task 3, 795292bf.** 28-STOP2-LISTS.md holds 29 won't-fix items and 418 unreachable proposals in 7 groups, and shows what the answer does to each area.

## The measurement

| Area | Arms | Covered | Percent | Proposed unreachable | Percent if approved | Reachable gaps | Needed for 90% (if approved) |
|---|---:|---:|---:|---:|---:|---:|---:|
| buy | 895 | 724 | 80.89% | 64 | 87.12% | 107 | 82 (24) |
| exit | 1447 | 1285 | 88.80% | 90 | 94.69% | 72 | 18 (0) |
| anti-rug | 950 | 715 | 75.26% | 129 | 87.09% | 106 | 140 (24) |
| nonce | 322 | 264 | 81.99% | 43 | 94.62% | 15 | 26 (0) |
| submission | 1366 | 1221 | 89.39% | 92 | 95.84% | 53 | 9 (0) |

The full run: 547 test files, 3151 tests, 3149 passed, 2 failed, 12.6 min (unit 110 s, integration 41 s, realpath 603 s). It ran once.

**The two failures, diagnosed.** `domainLayout.test.ts` AC-3 and the `src/` case of `dotenvSrcSkip.test.ts` passed the unit project's 5 s limit. Both parse all of `src/` as text. They took 2.4 s and about 4 s in the W3 gate, and 4.2 s and 4.1 s when run nearly alone with coverage on, so coverage under full load pushed them over. They run no `src/` code, so the measurement is complete and was not repeated. Each now has a 30 s limit, and both passed with coverage on. Without this, 28-54's CI run with coverage would have failed the same way.

## One-time demonstrations (AC-35, AC-36, AC-38)

```
judge 90/100      -> []
judge 8999/10000  -> ["nonce: 89.9900% (8999 / 10000) is below 90%"]
report without src/infra/concurrency/ -> FAIL nonce: no file of src/infra/concurrency/ in the report (exit 1)
```

## Decisions Made

- The gate finds a branch by its type and its order in the file, and checks that the counts match and that lines agree within one. The report's start columns were off for 23 branches, so positions alone did not find them.
- On Windows, `singleton.test.ts` imports six modules under another letter case, and the report lists those files twice, the second time with nothing covered. The gate counts each file once.

## Deviations from Plan

1. **[Rule 1] Time limits of two unit tests** (62d6e1a0), as above. No assertion changed.
2. **[Rule 3] Lists every new script needs:** a row in `ENV_FREE_SCRIPTS` (`entryEnvFirst.test.ts`) and in `scripts/lib/requireNodeFloor.ts` (exit code 2 below the Node floor).
3. **[Rule 1] docs/TESTING.md and docs/DEVELOPMENT.md** described the 70% floor and a two-project coverage run. They now describe the gate.
4. **[CLAUDE.md] No tracer re-run.** Task 1's checks ran once on the committed code.
5. **One Phase 27 approval judged again:** `confirmGate.ts` "the same block number arrives twice" is listed as reachable, because a node whose block number goes back by one causes it.

**What the gate accepts:** the old floor was 70% over all of `src/` on unit and integration. The new one is 90% per money-path area on all three suites. Code outside the five areas has no coverage floor any more, as TEST-10 asks for the five areas only.

## Issues Encountered

- **A suspected bug, not proven by a test (would be S3).** When a position held in memory gets its trades row while its exit runs, the exit keeps the old identity. Read from the code, a failing exit then starts a second price poll, and a successful one leaves the trades row `pending`. It needs a refused trades write that clears in the middle of an exit. 28-COVERAGE.md names the lines. 28-52's scenario for `monitor.ts`, `nonClosing.ts` covers it and registers it if the test shows it.
- **Two functions nothing calls:** `classifyWaitError` (`bids.ts:62`) and `clearExitMonitor` (`exitManager.ts:349`), 27 arms. The operator can approve them as unreachable or have them deleted.

## Open test findings

All 25 open AUD-TESTQ findings (005 to 029) are on the won't-fix list. No other finding of the SPEC's 76 is open. Seven more records in the test area are open and outside the 76:

- AUD-TESTI-035, -036 and -037: owner Phase 29.
- AUD-SECRET-008: its recommendation names Phase 29.
- AUD-REAUDIT-003 and -004, and AUD-SECRET-002 (its recommendation is "None required"): no plan names them.

AUD-ROOT-002 is also open. Its floors part ends with 28-54. Its other part, the coverage exclude `src/dashboard/**` that names a folder which does not exist, is untouched because this plan keeps `exclude`. No plan names this finding either.

## Checks run (each once; output to files)

- The measuring run above; the merge without re-running tests; the gate on the merged report.
- `entryEnvFirst`, `domainLayout`, `dotenvSrcSkip` with coverage: 23 passed. `nodeFloor`: 5 passed.
- `npm run typecheck`: exit 0. ESLint on the changed script and test files: 0 problems. `npm run check:type-coverage`: PASS, scripts 99.5535% (floor 99.5%).
- The three tasks' verify commands: pass.

## Next Phase Readiness

- 28-51 can ask the operator. 28-52 and 28-53 find the blobs, the merge command and the scenarios in 28-COVERAGE.md. The blobs are in `C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/`, a temp folder: if it is cleaned, the measuring run is needed again.
- Without approvals, anti-rug and nonce cannot reach 90% from reachable arms.
- A change to `src/` makes the blobs unusable.

## Self-Check: PASSED

- Created files exist: `scripts/check-coverage-floors.ts`, `scripts/coverage-unreachable.json`, `28-COVERAGE.md`, `28-STOP2-LISTS.md`.
- Commits exist on the branch: 62d6e1a0, a94373ae, 51fca427, 795292bf.
