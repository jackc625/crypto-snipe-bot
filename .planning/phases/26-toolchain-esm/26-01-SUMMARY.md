---
phase: 26-toolchain-esm
plan: 01
subsystem: testing
tags: [vitest, vitest-5, coverage-v8, test-baseline, lockfile]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "Node 26.15.0, npm 11.21.3 and a lockfile that installs without --legacy-peer-deps"
provides:
  - "26-VITEST-COUNT-DIFF.json: Vitest 4.1.2 counts per project and per file at the phase-start commit 9bc382f3"
  - "vitest and @vitest/coverage-v8 pinned exactly at 5.1.2"
  - "The four tests that change outcome under Vitest 5 fixed with no assertion change"
affects: [26-08, 26-12, 26-16]

actuals:
  tokens: 27336
  tasks: 2
  commits: 2
plan_head_before: 9bc382f3e14b54dfe4ac9841aceafa2f3c8ad328
plan_head_after: 7bced70b0fd996c804d658543c636bd213a5eed2

tech-stack:
  added: []
  patterns:
    - "A test that fakes performance.now() with a fixed sequence imports the module under test before it installs the spy"

key-files:
  created:
    - .planning/phases/26-toolchain-esm/26-VITEST-COUNT-DIFF.json
  modified:
    - package.json
    - package-lock.json
    - .gitignore
    - test/unit/exitEngine/partialSellDecoupled.test.ts
    - test/unit/exitEngine/pollTelemetry.test.ts
    - test/unit/rails/vitestEnvFile.test.ts

key-decisions:
  - "26-VITEST-COUNT-DIFF.json has one top-level key, vitest4 {version, commit, totals, projects.<project>.<file> = {passed, skipped, failed}}; 26-08 adds its Vitest 5 counts beside it"

patterns-established:
  - "Vitest 5 inline projects inherit the root config unless they set extends: false"

requirements-completed: [TOOL-01]

coverage:
  - id: D1
    description: "Vitest 4 counts per project and per file, taken at the phase-start sources and committed before any dependency or test change"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "verify-prod-untouched run vpu-20261214T211633-21096-4faa6f: 476 files, 2,689 tests passed, verdict untouched, exit 0; listed file set equals git ls-files (476)"
        status: pass
    human_judgment: false
  - id: D2
    description: "vitest and @vitest/coverage-v8 pinned exactly at 5.1.2; dependencies and every non-dev lockfile entry unchanged"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "git diff of package.json, and a comparison of the non-dev package set (version and integrity) in package-lock.json before and after"
        status: pass
    human_judgment: false
  - id: D3
    description: "The four tests that change outcome under Vitest 5 pass, with no expect line changed"
    requirement: TOOL-01
    verification:
      - kind: unit
        ref: "vitest run --project unit test/unit/exitEngine/partialSellDecoupled.test.ts test/unit/exitEngine/pollTelemetry.test.ts test/unit/rails (19 files, 159 tests passed)"
        status: pass
    human_judgment: false

duration: 14min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 01: Vitest 4 Baseline and Vitest 5 Summary

**Vitest 4.1.2 counts committed for all 476 test files (2,689 tests, all passing), then the runner moved to exactly 5.1.2 with four test fixes and no assertion change**

## Performance

- **Duration:** 14 min
- **Started:** 2026-12-14T21:16:30Z
- **Completed:** 2026-12-14T21:30Z
- **Tasks:** 2
- **Files modified:** 7

## Accomplishments

- The Vitest 4 baseline is in git, taken from the repo itself at 9bc382f3 before any dependency or test change.
- `vitest` and `@vitest/coverage-v8` are exact pins at 5.1.2 (D-18).
- The four tests that change outcome under Vitest 5 are fixed.

Vitest 4.1.2 baseline, run `vpu-20261214T211633-21096-4faa6f`, verdict `untouched`, ledger ok, 567 s:

| Project | Files | Tests | Passed | Skipped | Failed |
|---|---|---|---|---|---|
| unit | 137 | 1,331 | 1,331 | 0 | 0 |
| integration | 37 | 287 | 287 | 0 | 0 |
| realpath | 302 | 1,071 | 1,071 | 0 | 0 |
| **Total** | **476** | **2,689** | **2,689** | **0** | **0** |

The three failures in the research baseline came from its clone being inside `%TEMP%`. They do not occur in the repo, as the plan expected.

Causes of the four outcome changes (AC-06). None is a money path.

| Test | Cause | Fix |
|---|---|---|
| `partialSellDecoupled.test.ts`, first test | Vitest 5 calls `performance.now()` while importing, which used up the first faked value | Import the engine before installing the spy |
| `pollTelemetry.test.ts`, first test | Same | Same, in `runOnePollCycle` |
| `vitestEnvFile.test.ts`, two cases | Vitest 5 inline projects inherit the root config by default, so the control project got `envDir: false` | `extends: false` on the control project only |

The causes and the four-test list come from the research run. This plan did not run the unfixed tests on Vitest 5. The inheritance rule was confirmed in the installed Vitest source.

## Task Commits

1. **Task 1 (tracer): run Vitest 4 once and commit its counts** - `7b80ef42` (test)
2. **Task 2: Vitest 5 with its four test fixes** - `7bced70b` (chore)

## Files Created/Modified

- `.planning/phases/26-toolchain-esm/26-VITEST-COUNT-DIFF.json` - Vitest 4 counts per project and file
- `package.json`, `package-lock.json` - the two exact pins and their dev dependencies
- `.gitignore` - `.vitest/`
- `test/unit/exitEngine/partialSellDecoupled.test.ts`, `test/unit/exitEngine/pollTelemetry.test.ts` - import before the spy
- `test/unit/rails/vitestEnvFile.test.ts` - control project `extends: false`; the header comment now states the Vitest 5 inheritance rule

## Decisions Made

The count file has one top-level key, `vitest4`, so 26-08 can add its own beside it.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

- `npm install` also moved transitive dev packages, among them vite 8.4.2 to 8.4.3 and postcss 8.5.34 to 8.5.35. Vite is now a peer of vitest instead of a dependency, which adds `peer` flags to the rolldown and lightningcss entries. No non-dev package changed version or integrity.
- npm reported 12 vulnerabilities. All are in dev packages this plan did not touch (the ESLint and typescript-eslint trees, ts-node's `diff`, and `cross-spawn`, rated critical). `npm audit --omit=dev` reports 0.
- Both Vitest versions print a Vite warning that `vitest.config.ts` uses ESM syntax in a CommonJS package. It is not new, and its own text names `"type": "module"` as the remedy.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 26-08 compares its Vitest 5 counts with `vitest4.projects`. Research found 50 changed test titles in three files, so match on file and count, not on title.
- The full suite and the type check have not been run on Vitest 5 here; they belong to the W1 gate, 26-08.
- TOOL-01 stays open until 26-08, 26-12 and 26-16 finish.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
