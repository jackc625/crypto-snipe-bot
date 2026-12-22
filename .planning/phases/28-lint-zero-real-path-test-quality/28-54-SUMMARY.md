---
phase: 28-lint-zero-real-path-test-quality
plan: 54
subsystem: testing
tags: [coverage, ci, spawn-gate, case-counts, TEST-10, TEST-06, TEST-07]
status: complete
requires: [28-50, 28-51, 28-52, 28-53]
provides:
  - scripts/coverage-floors.json, the stored branch-coverage floor of each money-path area
  - the blocking CI step "Coverage floors (TEST-10, CI-02 part moved from Phase 31)" on one coverage run
  - AUD-ROOT-002, AUD-REAUDIT-003 and AUD-REAUDIT-004 fixed and closed
  - end counts per suite in 28-CASE-COUNTS.json and a tally in 28-PRUNE-LIST.md that balances
affects: [28-55, 28-56, 29, 31]
tech-stack:
  added: []
  patterns:
    - "Each CI suite step has its own coverage reports directory; the blobs lie outside all of them, in coverage/blobs/"
key-files:
  created:
    - scripts/coverage-floors.json
  modified:
    - scripts/check-coverage-floors.ts
    - .github/workflows/test.yml
    - vitest.config.ts
    - test/unit/rails/spawnSites.test.ts
    - docs/DEVELOPMENT.md
    - docs/TESTING.md
    - .planning/audit/findings/AUD-ROOT-002.json
    - .planning/audit/findings/AUD-REAUDIT-003.json
    - .planning/audit/findings/AUD-REAUDIT-004.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-CASE-COUNTS.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
key-decisions:
  - "28-54: coverage floors stored by D-18: buy 99, exit 99, anti-rug 98, nonce 100, submission 99; keyed by area folder, and the floors script now requires the file"
  - "28-54: each CI suite step writes its coverage report to its own folder, because Vitest empties the reports directory when a run starts and would delete the earlier blobs in coverage/"
  - "28-54: the spawn-site gate bans process.getBuiltinModule and accepts a railsEntry other than 'preload' only in the two rail proof test files (operator answer D-25)"
requirements-completed: [TEST-10, TEST-06, TEST-07]
coverage:
  - id: D1
    description: "Each money-path area has a stored floor and passes it on the merged report of 28-53"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "node scripts/check-coverage-floors.ts on the 28-53 merged report: exit 0"
        status: pass
    human_judgment: false
  - id: D2
    description: "CI runs the three suites once with coverage, merges their blobs and judges the floors in one blocking step"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "one local run of the CI commands with one test file per suite: three blobs kept, merge exit 0 with all three files"
        status: pass
    human_judgment: true
    rationale: "The full CI job (Linux, all tests, its duration) has not run yet; it runs on the push"
  - id: D3
    description: "The three findings of the operator's stop-2 answer are fixed and closed"
    verification:
      - kind: unit
        ref: "test/unit/rails/spawnSites.test.ts"
        status: pass
      - kind: other
        ref: "check.ts --stage triage and --stage phase24 --through-wave D: PASS"
        status: pass
    human_judgment: false
  - id: D4
    description: "No test finding open at the phase start is still open, every fake-list row has an outcome, and the case counts balance"
    requirement: TEST-07
    verification:
      - kind: unit
        ref: "test/unit/sourceTextGate.test.ts"
        status: pass
      - kind: other
        ref: "npm run check:realpath-mocks: 0 violations, 0 PENDING files"
        status: pass
    human_judgment: false
actuals:
  tokens: 20017
  tasks: 3
  commits: 7
commits: 7
plan_head_before: b2135bb84af63aad6ddc0b05c109513b7b28757d
plan_head_after: 197a3de5d480554e11ee96f76950b3c5eb59c6c0
duration: 21 min
completed: 2026-12-22
---

# Phase 28 Plan 54: Coverage floors in CI and closure checks Summary

**The five money-path areas have stored branch-coverage floors that block CI on one coverage run. The three findings the operator sent here are fixed, no test finding from the phase start is open, and the case counts balance for every suite. No file under `src/` changed.**

## Floors (AC-36, D-18)

| Area | Measured (28-53) | Floor |
|---|---:|---:|
| buy `src/execution/` | 99.6390% | 99 |
| exit `src/exit/` | 99.6315% | 99 |
| anti-rug `src/anti-rug/` | 98.9273% | 98 |
| nonce `src/infra/concurrency/` | 100% | 100 |
| submission `src/submission/` | 99.6863% | 99 |

## CI

Order in the `test` job: unit, integration, real-path (each once, with coverage and a blob), recordings compared (`--sole-run`), coverage floors, then the other gates as before. No step has an error-tolerance key.

**How the blobs survive.** The installed Vitest 5.1.2 deletes the whole coverage reports directory when a run starts (`clean()` in its coverage provider). With the default `./coverage`, each suite would have deleted the blobs before it. Each suite step now has its own reports directory (`coverage/unit`, `coverage/integration`, `coverage/realpath`), and the blobs go to `coverage/blobs/`.

**One-time demonstrations:**

- The CI commands with one test file per suite (timers, dbInit, flashbotsStrategy): three runs with exit 0 and three blobs still there. The merge exited 0 with "Test Files 3 passed (3), Tests 34 passed (34)". No source file had fewer covered branches or statements in the merge than in any one suite. Covered branches: unit 29, integration 82, real-path 940, merged 975. The floors script read the merged report and failed it, as expected for three files.
- A report with no `src/` file: exit 1, "no file of ... in the report" for each of the five areas (AC-38).
- No blob to merge: the merge command exits 1, so the step stops there.

**When each gate step was added (AC-38, ordering):**

| Step | Commit | Wave |
|---|---|---|
| Format check | 37ba38a9 (28-04) | W1 |
| Fake ban | 17f27458 (28-14) | W2 |
| Lint | e3f3ddff (28-43) | W3 |
| Type coverage | 3cd6a196 (28-44) | W3 |
| Coverage floors | 3be9bae6 (28-54) | W4 |

## Work from the stop-2 answer

No won't-fix finding was rejected and IN-95 keeps its names, so neither needed work. The answer gave this plan three findings:

| Finding | Fix | Commit |
|---|---|---|
| AUD-ROOT-002 | The coverage exclude no longer names `src/dashboard/**`, a folder that does not exist. Its floors part is 3be9bae6. | 0675230e |
| AUD-REAUDIT-003 | The spawn-site gate flags every use of `process.getBuiltinModule`. | c790ac6b |
| AUD-REAUDIT-004 | The same gate accepts a `railsEntry` other than the literal `'preload'` only in `childRails.test.ts` and `hardhatChildEnv.test.ts`. | 701bcbf7 |

The stricter gate flagged no existing file. The rails did not change.

## Closure checks

**Case counts (AC-27), by the 28-02 method:**

| Suite | Start | Deleted | Added | End |
|---|---:|---:|---:|---:|
| unit | 1335 | 378 | 43 | 1000 |
| integration | 280 | 163 | 0 | 117 |
| realpath | 1263 | 0 | 503 | 1766 |
| fork (static only) | 63 | 12 | 0 | 51 |

The tally said unit 985, realpath 1780 and fork 55. Comparing each plan's tally rows with its commits explains every difference:

- **Never added:** 28-08 (unit 15, realpath 4) and 28-31 (realpath 1).
- **Rows counted instead of cases:** `vitest list` counts an `it()` in a loop or an `it.each` once. 28-16, 28-17, 28-19, 28-52 and 28-53 counted each row, 19 too many in realpath. 28-30 added 4 fork cases that the start count already held.
- **Not an error:** the 1749 real-path and 1280 unit tests of the 28-50 run. A run counts every row, which is a different measure.

The fork count depends on one reading. The mode table in `honeypotChecker.fork.test.ts` moved from inline to a named array of 4 rows, and its rows are counted as at the start. To the letter of the method the count is 48. The same four cases exist either way.

**Findings (AC-24):** 76 were open at the phase start. 51 are fixed, each with its own fix commit carrying its `Fixes:` line, and 25 are won't-fix by the operator's ruling. None is open. AUD-TESTI-035, -036 and -037 were unconfirmed candidates at the start; they still are, and Phase 29 owns them.

**Lists (AC-23, AC-26):** all 83 fake-list files and all 51 cast-only files have an outcome, the `PENDING` map is empty, no test file has zero cases, and the source-text gate passes. One merged case had no row in the prune list (twoStageSigint, 28-19); its row is added.

## Task Commits

1. **Task 1:** 3be9bae6 (floors, script, CI steps, docs)
2. **Task 2:** 0675230e, c790ac6b, 701bcbf7 (fixes), d683e580, 9c5bafa0 (register records)
3. **Task 3:** 197a3de5 (counts and lists)

## Checks run

- Own tests, each passing: actionPins and workflowLimits, vitestProjectCoverage, spawnSites (once per change), sourceTextGate.
- `npm run typecheck` after each code change; ESLint on the changed files. `vitest.config.ts` is outside the ESLint config's files.
- `check:pins`, `check:realpath-mocks`, `check.ts --stage triage`, `check.ts --stage phase24 --through-wave D`: PASS.
- `vitest list` once per project. No full suite, no full coverage run, no fork run.

## Deviations from Plan

**1. [Plan text] The floors script now reads folder keys.** The plan's verify reads `src/execution/` and so on; the script expected area names. The script was adapted (3be9bae6).

**2. [Rule 2] A missing floors file now fails the floors script (exit 2).** Before, it fell back to 90% without a word. This makes the gate stricter.

**3. [Rule 1] The planned CI commands would have lost blobs.** Each suite step got its own reports directory, as described above.

**4. [Rule 1] docs/TESTING.md still called lint non-blocking.** It is a blocking step since 28-43. The line is corrected, and the format check and type coverage are named with it (3be9bae6).

**5. [Plan text] `grep -ci pending` on 28-FAKES-LIST.md is not 0.** The word is part of the gate's map name, of a function name and of descriptions such as "pending buys". No row has the outcome pending, which is what the criterion is for.

**6. The register records are in two commits.** `set-triage.ts --test-id` takes a finding ID, not a path, so two of the three calls were refused. d683e580 therefore holds only AUD-ROOT-002's record, although its subject names three. 9c5bafa0 holds the other two.

## Known Stubs

None.

## For the operator

- **CI has not run with this change.** The estimate is about 27 minutes against the 45-minute cap (D-19). If a run passes 35 minutes, splitting the job is your decision.
- **The coverage was measured on Windows; CI runs on Linux.** The nonce floor is 100%, so a single wallet-lock branch that one CI run does not reach fails the build. Lowering a floor needs your decision.
- **Still waiting for your answer:** the 21 rows 28-52 (8) and 28-53 (13) marked "not reached". They count as uncovered, and all floors pass with them.

## Next Phase Readiness

28-55 can run the wave gate. Its one full run is the first with all these tests together.

## Self-Check: PASSED

The created file exists, and all commits named above are in the branch history.
