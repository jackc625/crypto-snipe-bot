---
phase: 28-lint-zero-real-path-test-quality
plan: 35
subsystem: tooling
tags: [eslint, typescript, noUncheckedIndexedAccess, gates, scripts]
requires:
  - phase: 28-34
    provides: W2 gate passed; src/ at lint zero apart from no-unnecessary-condition
provides:
  - The gate and tooling scripts in scripts/ lint-clean (cond rule aside) and index-clean under --noUncheckedIndexedAccess
  - scripts/lib/must.ts, the scripts/ twin of test/helpers/must.ts
affects: [28-43, 28-45]
actuals:
  tokens: 41000
  tasks: 3
  commits: 16
plan_head_before: bb7fd2f748a375789ad8400a20ccd5534b405118
plan_head_after: e37194889f610c9a98b8c74e54de476996914084
tech-stack:
  added: []
  patterns:
    - "must(value, what) from scripts/lib/must.ts for index reads in scripts/: returns the value or throws naming what was missing"
    - "Values that are really unknown (SQLite cells, chain reads, parsed JSON) pass through a small helper that takes unknown (cellText, asText, toAddress, toBig, isNode/elements), never a widened parameter"
key-files:
  created:
    - scripts/lib/must.ts
  modified:
    - scripts/lint-report.ts
    - scripts/check-sizes.ts
    - scripts/check-commit-taxonomy.ts
    - scripts/check-recordings-compared.ts
    - scripts/check-signing-census.ts
    - scripts/check-vi-mock-paths.ts
    - scripts/check-action-pins.ts
    - scripts/check-empty-files-selftest.ts
    - scripts/update-recordings.ts
    - scripts/import-smoke.ts
    - scripts/verify-prod-untouched.ts
    - scripts/fork-capture.ts
    - scripts/fork-results-extract.ts
    - scripts/capture-baselines.ts
    - scripts/capture-launch.ts
    - scripts/check-mythril-report.ts
    - scripts/check-real-db-migration.ts
key-decisions:
  - "28-35: scripts/ index reads go through scripts/lib/must.ts (twin of test/helpers/must.ts); a missing value throws naming it, never a default"
  - "28-35: SQLite integer reads in check-real-db-migration are typed number | bigint and keep Number(); the String() calls the rule called unnecessary were not removed by dropping the conversion"
requirements-completed: [QUAL-01, QUAL-07]
duration: 22min
completed: 2026-12-22
status: complete
---

# Phase 28 Plan 35: Gate and tooling scripts lint- and index-clean Summary

**The 20 listed gate and tooling scripts now report no ESLint problem apart from no-unnecessary-condition and no --noUncheckedIndexedAccess error. Before the plan they had 321 ESLint problems and 147 index errors. Every gate still gives the same verdicts: census 17 at floor 17 with 0 problems, 0 commit-taxonomy violations, 0 vi-mock violations, and all action pins pass.**

## Performance

- **Duration:** 22 min (measured from the recorded start)
- **Completed:** 2026-12-22
- **Tasks:** 3 of 3
- **Files:** 17 modified, 1 created (`scripts/lib/must.ts`)

## Accomplishments

- **Task 1 (tracer):** made `lint-report.ts` and `check-sizes.ts` index-clean.
  - `lint-report.ts`: `folders` is now typed `Record<LintFolder, number>`, so the type refuses a missing or extra folder, and the `--out` value is read once. The JSON output does not change.
  - `check-sizes.ts`: the prefix table is read through a helper that throws and names the missing line index.
  - `check-deps.ts` and `scripts/lib` were already clean.
- **Task 2:** lint- and index-cleaned these gates:
  - commit-taxonomy: cited IDs go through one `citedIds()` helper, and `start`/`edit` are braced.
  - recordings-compared: each record line is narrowed with `in` checks and an `isOutcome` guard, so the accepted shape is unchanged.
  - signing census:
    - `ts.sys` methods are bound.
    - The manual inventory and the `--print` object are typed, with the same keys in the same order.
    - Comma expressions in the exceptions-file parser are now statements, with the same `bad()` calls in the same order.
  - vi-mock-paths: `isTypeOnly` is now read as `phaseModifier === TypeKeyword`.
  - Also cleaned: action-pins, empty-files self-test and update-recordings.
- **Task 3:** lint- and index-cleaned:
  - smoke check (`import-smoke`).
  - `verify-prod-untouched`: it still hashes data/ without opening it.
  - fork-capture: decoded addresses and integers go through `toAddress()`/`toBig()`.
  - fork-results-extract: reports are read as unknown JSON.
  - capture-baselines and capture-launch: `getEvent()`/`getFunction()` are what the ethers proxies call.
  - mythril-report.
  - real-db migration check: SQLite integers are typed `number | bigint` and keep `Number()`.
  - `run-fork-suite.ts` was already clean and was not touched. Its diff over the plan is empty, so the zero-tests guard (AC-43) is unchanged.

## Task Commits

1. Task 1: `92f01884` lint(28-35): lint-report, check-sizes, check-deps, scripts/lib
2. Task 2: `f4b2e149` check-commit-taxonomy (with scripts/lib/must.ts), `30400d48` check-recordings-compared, `f4c3aac4` check-signing-census, `6fe840af` check-vi-mock-paths, `baa04fc5` check-action-pins, `c6b7f62d` check-empty-files-selftest, `602dfb1f` update-recordings
3. Task 3: `6b4c663f` import-smoke, `613379e0` verify-prod-untouched, `3d2a102f` fork-capture, `5d484a21` fork-results-extract, `7737b3fb` capture-baselines, `209f7f99` capture-launch, `37787eb1` check-mythril-report, `e3719488` check-real-db-migration

## Checks run (each once)

- `npm run typecheck`: passed. The flagged tsc (`--noUncheckedIndexedAccess`) shows 0 errors in all 20 listed files.
- ESLint with the cond rule off and `--max-warnings=0` on every changed file: 0 problems. `npm run lint` (lint-report) ran: 3986 errors repo-wide, which is the report, not a failure.
- Gates on the tree, all passing:
  - `check:sizes -- --files`, `check:deps`, `check:vi-mock` (0 violations) and `check:pins` (PASS).
  - `check:census`: 17 sites, floor 17, 0 problems.
  - `check:commits`: 0 violations.
  - `check:smoke`: 36 of 36.
- Unit tests:
  - commitTaxonomyGate, signingCensusGate, recordingsComparedGate, updateRecordingsGate, viMockGate, checkEmptyFiles: 14 of 14 passed.
  - forkResultsExtract, forkCapture, manifest, forkKit: 72 of 72 passed.
- Realpath tests: AUD-SCRIPTS-013/014/018/019/023/024/025 and migrations.golden, 40 of 40 passed.
- Existing self-tests: fork-results-extract, verify-prod-untouched and check-real-db-migration all exited 0.
- Acceptance: `git diff a745c2bf..HEAD -- test/unit/commitTaxonomyGate.test.ts test/unit/signingCensusGate.test.ts` is empty.

## Deviations from Plan

**1. [Rule 3] Added `scripts/lib/must.ts`.** It is the scripts/ twin of `test/helpers/must.ts`, within the plan's `scripts/lib/` scope. Index reads in scripts/ go through it, so a missing value throws and names itself instead of getting a default. Committed with check-commit-taxonomy in `f4b2e149`.

**2. Ran more test files than the plan's `<verify>` lists.**
- Why: CLAUDE.md requires each changed script's own tests, and the orchestrator note asks for existing self-tests to run once.
- What: the realpath triage tests that import check-real-db-migration and fork-capture, forkKit (fork-results-extract), three existing `--self-test` runs, and `check:smoke`.
- The census and commit gates also ran on the tree for T-28-49.
- No new tests or self-test cases were added.

**3. Did not re-run the tracer gate after Task 1.** Its `<verify>` ran once on the final content before the commit. CLAUDE.md forbids repeated runs.

**4. Message text and refusal form changes. No gate accepts or refuses anything differently.**
- **check-signing-census message text:** the dead-finding problem message now prints a non-string `recommendation` as JSON instead of `[object Object]`. Strings, null and undefined print as before.
- **Errors where values are missing:** `must()` now throws a named Error where a TypeError would have come later.
- **fork-capture:** `toAddress`/`toBig` throw a TypeError for a non-address or non-integer decoded value, where `getAddress`/`BigInt` threw their own errors before. ethers v6 never decodes to such values.
- **capture-baselines:** a committed pre-rail file that lacks a project's count now throws instead of recording a NAC-04 failure.
- **verify-prod-untouched:** `runCommandStreamed` given an empty command now throws instead of resolving an error. This cannot happen: `main` refuses an empty command before either runner is reached.

**5. One inline suppression outside src/.** It is in the self-test of `check-recordings-compared.ts`, and it names the rule and the reason, as section 6 allows. The saved `process.stderr.write` is only put back, never called unbound.

## Fallback removals and money-path guards

None. The changes are in scripts/ only.

## Known Stubs

None.

## Self-Check: PASSED

- `scripts/lib/must.ts` exists, and all 16 commits are in history (`git rev-list --count bb7fd2f7..HEAD` gives 16 before this docs commit).
