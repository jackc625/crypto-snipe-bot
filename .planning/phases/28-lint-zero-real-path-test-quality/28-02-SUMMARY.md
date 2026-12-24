---
phase: 28-lint-zero-real-path-test-quality
plan: 02
subsystem: testing
tags: [case-counts, old-scripts, lint-scope, AC-27, AC-39]

requires:
  - phase: 28-01
    provides: card rulings and the register closure path (set-triage.ts, D-21)
provides:
  - phase-start case counts per suite and per file (28-CASE-COUNTS.json; unit 1335, integration 280, realpath 1263, fork 63 static)
  - the operator's answer to the ten finished scripts (28-OLD-SCRIPTS.md): delete 8, keep and lint-clean 2
affects: [28-03, 28-54, phase-29]

actuals:
  tokens: 10000
  tasks: 2
  commits: 2
plan_head_before: f71004cc93d9a62ba9e917f707c4fdde75d2be7f
plan_head_after: caeb114aa436f34393fef0da6392a904bb3a677e

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-CASE-COUNTS.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-OLD-SCRIPTS.md
  modified: []

key-decisions:
  - "D-15 stop 1 (AC-39) answered proposed-plus-red-proof: 28-03 deletes triage-report.ts, nac01-exact-value-check.ts, check-restructure-commit.ts, move-module.ts, red-proof-conversions.ts, red-proof-bot-wiring.ts, vitest.in-memory-mutant.config.ts, in-memory-mutant-overlay.cjs"
  - "revert-proof.ts and check-knownbug-flips.ts stay in scripts/ and are lint-cleaned under R1 (391 errors); no move to .planning/audit/tools/"

patterns-established: []

requirements-completed: [TEST-07]

duration: 2026-12-21 (two sessions across the checkpoint)
completed: 2026-12-21
status: complete
---

# Phase 28 Plan 02: Case counts and old-scripts answer Summary

**Phase-start case counts fixed before any test change (unit 1335, integration 280, realpath 1263, fork 63 by static count), and the operator ruled the ten finished scripts: 8 deleted in 28-03, revert-proof.ts and check-knownbug-flips.ts kept and lint-cleaned.**

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Phase-start case counts and the old-scripts list | ad6565a1 |
| 2 | Operator answers the old-scripts list (checkpoint:decision) | caeb114a |

## Operator answer (Task 2)

`proposed-plus-red-proof` (2026-12-21), recorded in 28-OLD-SCRIPTS.md under "Operator answer". Nothing in the ten files was changed or deleted in this plan; 28-03 carries out the deletions with the per-row edits and "readable at `f71004cc`" notes (AC-40). Lint effect: 484 errors leave `scripts/` (417 + 67); 391 stay to clean.

## Notes for 28-03

- `.planning/audit/tools/set-triage.ts:97` also imports `scripts/revert-proof.ts` (alongside `check.ts:165` and `d120.ts:28`). The file is kept, so no repointing is needed, but lint-cleaning it must keep those exports' signatures.
- `check.ts` refuses a finding whose named test file is missing (self-test 41). It matters only if a finding-named test is deleted; under this answer none is (AUD-SCRIPTS-011/-012/-017 tests stay with revert-proof.ts and check-knownbug-flips.ts).
- Once 28-03 deletes `red-proof-conversions.ts`, STATE.md's Phase 25 note (stale `find:` rows, for Phase 29 HYG-03) no longer applies and is removed; Phase 29 HYG-03 loses that tool by the operator's choice.

## Deviations from Plan

None. Doc-only plan; no test run per CLAUDE.md.

## Self-Check: PASSED

- 28-CASE-COUNTS.json, 28-OLD-SCRIPTS.md: present
- ad6565a1, caeb114a: ancestors of HEAD
