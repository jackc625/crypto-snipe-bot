---
phase: 28-lint-zero-real-path-test-quality
plan: 44
subsystem: tooling
tags: [type-coverage, QUAL-06, AC-14, AC-15, AC-38, CI-01, D-18]
status: complete
requires: [28-43]
provides:
  - per-folder type-coverage gate scripts/check-type-coverage.ts (exported judge, --strict, unrounded)
  - stored floors scripts/type-coverage-floors.json (src 99.3, test 99.5, scripts 99.5, dashboard/src 99.6)
  - npm script check:type-coverage
  - blocking CI step "Type coverage (QUAL-06, CI-01 part moved from Phase 31)"
affects: [28-45]
tech-stack:
  added: []
  patterns:
    - "judge in whole numbers: correct*100 >= 99*total; floor f: correct*1000 >= round(f*10)*total"
    - "type-coverage file arguments use native path separators (it compares path.relative(cwd, file))"
key-files:
  created:
    - scripts/check-type-coverage.ts
    - scripts/type-coverage-floors.json
  modified:
    - package.json
    - scripts/lib/requireNodeFloor.ts
    - .github/workflows/test.yml
    - docs/DEVELOPMENT.md
decisions:
  - "28-44: test/ coverage includes the four dashboard render tests that test/unit/dashboard/tsconfig.json checks (the root tsconfig excludes them), measured by file name and added to test/'s counts"
  - "28-44: a missing floors file fails the gate (exit 2) from the floors commit on; nothing-measured is exit 1, a tool error or malformed floors file exit 2"
metrics:
  duration: 8m
  completed: 2026-12-22
estimate:
  tokens: 95000
  tasks: 3
actuals:
  tokens: 4570
  tasks: 3
  commits: 2
plan_head_before: e1f7f86d983468cb59ddcd2afa7f04444b9f3d27
plan_head_after: 3cd6a196144975e2b7e05e33acefd7aa8d8f911e
---

# Phase 28 Plan 44: Per-folder type coverage gate Summary

`npm run check:type-coverage` measures src/, test/, scripts/ and dashboard/src one at a time with type-coverage `--strict`. It judges each folder from correctCount / totalCount without rounding, against 99% and the folder's stored floor. CI runs it as a blocking step.

## What was done

- **Task 1 (tracer, `f7219bdc`):** wrote scripts/check-type-coverage.ts, modeled on lint-report.ts. The root runs always ignore `vitest.config.ts`, `.planning/**` and `dashboard/**`, plus the two root folders not being measured. dashboard/src runs on `-p dashboard/tsconfig.json`. Exit 0 means pass, 1 means a folder is below 99%, below its floor or measured nothing, and 2 means type-coverage failed or the floors file is bad. Also added the `check:type-coverage` npm script and a Node floor entry. Tracer gate: the task's automated verify passed (typecheck, ESLint, gate output has the dashboard/src line, exit 0), so expansion went ahead.
- **Task 2 (no commit):** every folder was already above 99% strict once the 28-39..28-43 lint and typing work was in, so no any-typed identifier needed replacing. No src/ file changed. The recordings are unchanged (`git diff --stat a745c2bf..HEAD -- test/realpath/recordings` prints nothing).
- **Task 3 (`3cd6a196`):** added the floors file and the CI step after Lint, with a comment naming what fails it and no error-tolerance key. Updated the CI line in DEVELOPMENT.md. The gate now fails when the floors file is missing.

## Type coverage, --strict, unrounded (before any raise; no raise was needed)

| Folder | correct / total | percent | stored floor |
|---|---|---|---|
| src | 72094 / 72555 | 99.3646 | 99.3 |
| test | 322504 / 324028 | 99.5297 | 99.5 |
| scripts | 58487 / 58752 | 99.5490 | 99.5 |
| dashboard/src | 7809 / 7835 | 99.6682 | 99.6 |

scripts/ was 58496 / 58761 (99.5490) at the Task 1 run. The count moved when Task 3 changed the gate script itself. The test/ row is the root run plus the four dashboard render tests (1857 / 1857).

## One-time demonstrations (AC-14, AC-38)

```
judge 99/100: []
judge 9899/10000: ["src: 98.9900% (9899 / 10000) is below 99%"]
all root folders ignored: tool exit 1 totalCount 0 error "No files were measured for type coverage. The resolved program matched no files - check the -p/--project path and any --files/--ignore-files patterns."
judge on it: ["src: nothing measured (totalCount 0)"]
```

The run with all three root folders ignored measuring nothing also shows that no other file (dashboard, .planning, vitest.config.ts) leaks into a root folder's count (T-28-60).

## Checks run

- Task 1: `npm run typecheck` pass; ESLint on check-type-coverage.ts and requireNodeFloor.ts pass (after one fix: `String(error)` → `JSON.stringify(error)` for no-base-to-string); gate exit 0.
- Task 3: `npm run typecheck` pass; ESLint on check-type-coverage.ts pass; test/unit/ci/{actionPins,rootFileGuard,workflowLimits}.test.ts 14/14 pass; gate exit 0 with floors.
- No full suite (W3 gate, 28-45).

## Deviations from Plan

1. **[Rule 2 - Correctness] test/ includes the dashboard render tests.** The root tsconfig.json excludes four test/unit/dashboard tests, which test/unit/dashboard/tsconfig.json type-checks instead. Measuring only the root program would leave them out of test/. The gate reads that tsconfig's include list, measures those files by name, and adds the counts to test/. An include entry that is not an existing file fails the gate (exit 2). Commit `f7219bdc`.
2. **[Rule 3 - Blocking] Prettier reformatted test.yml and DEVELOPMENT.md**, which are outside the format globs. The reformat broke 3 workflow tests. I discarded both reformats and re-applied only the intended edits. The tests then passed. Nothing was committed in the reformatted state.
3. **Task 2 produced no commit.** Every folder was already at or above 99%.
4. **The gate now refuses a missing floors file (exit 2).** The plan allowed a missing file only in the first commit. Task 3 makes the gate enforce that.
5. **Node floor entry** added to scripts/lib/requireNodeFloor.ts for the new tool, like the other gates (exit code 2).

**Change to what a gate accepts:** CI now has a new blocking step, and a folder below 99% or below its floor fails it.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: scripts/check-type-coverage.ts, scripts/type-coverage-floors.json
- FOUND: f7219bdc, 3cd6a196 (ancestors of HEAD)
