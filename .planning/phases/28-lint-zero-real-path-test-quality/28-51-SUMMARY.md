---
phase: 28-lint-zero-real-path-test-quality
plan: 51
subsystem: testing
tags: [coverage, register, operator-decision, TEST-10, TEST-07]
status: complete
requires: [28-50]
provides:
  - the operator's answer to D-15 stop 2, verbatim (28-STOP2-LISTS.md) and as D-25 (28-CONTEXT.md)
  - 26 findings closed as operator won't-fix (AUD-TESTQ-005 to -029, AUD-SECRET-002)
  - scripts/coverage-unreachable.json with 396 approved arms
  - 22 more reachable rows in 28-COVERAGE.md, owned by 28-53
affects: [28-52, 28-53, 28-54, 28-55]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-STOP2-LISTS.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-CONTEXT.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-COVERAGE.md
    - scripts/coverage-unreachable.json
    - .planning/audit/findings/ (26 records)
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md
key-decisions:
  - "D-25 (operator, 2026-12-22): 396 of the 418 proposed unreachable arms are approved; the 22 for a failed rug-watcher block listener and the wallet-lock guards are tested in 28-53"
  - "D-25 (operator, 2026-12-22): AUD-TESTQ-005 to -029 and AUD-SECRET-002 are won't-fix; IN-95 keeps both names; the 3 unused honeypot sample files stay"
  - "D-25 (operator, 2026-12-22): 28-54 fixes AUD-ROOT-002, AUD-REAUDIT-003 and AUD-REAUDIT-004"
requirements-completed: []
coverage:
  - id: D1
    description: "Each approved won't-fix finding has its own phase-28 operator-wont-fix record naming D-25 (AC-24, AC-25)"
    requirement: TEST-07
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage: PASS, fail=0"
        status: pass
    human_judgment: false
  - id: D2
    description: "Only the 396 approved arms are left out of the coverage count; the 22 rejected ones are reachable rows for 28-53 (AC-37)"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "node scripts/check-coverage-floors.ts on the merged 28-50 report: 396 arms left out, no stale entry"
        status: pass
    human_judgment: false
actuals:
  tokens: 47000
  tasks: 3
  commits: 2
  plan_head_before: b7e95a0a829afe00ce2c27f665ec6d97c935b43a
  plan_head_after: 8781412eaaea9c99ef3af1dd3e2e795e61e6f36a
commits: 2
plan_head_before: b7e95a0a829afe00ce2c27f665ec6d97c935b43a
plan_head_after: 8781412eaaea9c99ef3af1dd3e2e795e61e6f36a
duration: 3min
completed: 2026-12-22
---

# Phase 28 Plan 51: Operator stop 2 Summary

**The operator approved 396 of the 418 unreachable branch arms and sent 22 back to be tested. 26 findings are closed as won't-fix, and three small fixes went to 28-54.**

## Performance

- Duration: about 3 min from the first edit to the last task commit. Tasks: 3. Commits: 2 plus the closing docs commits.

## What was done

**Task 1 (tracer), d3650cc2.** 28-STOP2-LISTS.md has a short top section: 29 and 418 items, what approving does, and the coverage per area with and without approval. All 25 open findings of the SPEC's 76 are on list 1, and all 418 arms have a reason. Open test findings on neither list are named with their owner.

**Task 2.** The operator had already answered through the orchestrator (2026-12-22), so there was no stop.

**Task 3, 8781412e.** The answer is recorded verbatim and as D-25. The 22 rejected rows were matched to their keys first (22 distinct keys, one match each), then removed from the approved list and turned into reachable rows.

## Coverage after approval (one run of the floors script on 28-50's report)

| Area | Covered / counted | Percent | Approved arms left out | Still needed for 90% | Reachable rows |
|---|---:|---:|---:|---:|---:|
| buy | 724 / 831 | 87.12% | 64 | 24 | 107 |
| exit | 1285 / 1357 | 94.69% | 90 | 0 | 72 |
| anti-rug | 715 / 833 | 85.83% | 117 | 35 | 118 |
| nonce | 264 / 289 | 91.35% | 33 | 0 | 25 |
| submission | 1221 / 1274 | 95.84% | 92 | 0 | 53 |

The script exits 1 for buy and anti-rug, as expected until 28-52 and 28-53 add their tests.

## What later plans own now

- **28-53:** the 22 rejected arms, with a scenario each in 28-COVERAGE.md. 12 are the rug watcher's refused block listener (`escape.ts`, `rugEvents.ts`, `confirmGate.ts`, `evaluate.ts`). 10 are wallet-lock guards (`nonceAuthority.ts`, `nonceLockQueue.ts`), tested directly on the real `withNonceLock`. Its reachable rows are now anti-rug 118, nonce 25 and submission 53.
- **28-54 Task 2:** three open findings to fix and close.
  - AUD-ROOT-002: the coverage exclude in `vitest.config.ts` names `src/dashboard/**`, a folder that does not exist. The floors part of the finding is 28-54 Task 1.
  - AUD-REAUDIT-003: add `process.getBuiltinModule` to the banned forms in `test/unit/rails/spawnSites.test.ts`.
  - AUD-REAUDIT-004: the same gate accepts `railsEntry: setup-fork` only in the rail proof test files.
- **IN-95:** closed with no change; 28-54 has no rename to do.

## Decisions Made

- The 12 rug-watcher rows are marked "(money)" because a refused listener can leave a held position without its rug exit. The 10 lock guards are not marked, since no bot code uses the lock that way.

## Deviations from Plan

1. **[Rule 3] Approved arms have status `approved`; the field is not dropped.** The gate script accepts only entries with status `approved` or `proposed`, so an entry without it would fail with exit 2.
2. **AUD-SECRET-002 is closed here too.** It was not on list 1; the operator ruled it in the same answer.
3. **28-COVERAGE.md changed as well.** The plan's action names it, its file list does not.
4. **Task 2 did not stop**, because the answer was already given. The tracer's checks were not run a second time (CLAUDE.md).

**What the gate accepts:** 396 named arms no longer count, by D-25. The rule itself (90% per area, a stale or covered entry fails) is unchanged.

## Issues Encountered

None.

## Checks run

- `check.ts --stage triage` after each task: PASS, fail=0.
- The floors script once: figures above, equal to the orchestrator's; no stale entry.
- Prettier on `scripts/coverage-unreachable.json`: clean. No tests ran; `src/` and `test/` are unchanged.

## Next Phase Readiness

- 28-52 can start: buy needs 24 more covered arms and has 107 reachable. The 28-50 blobs stay valid, because `src/` did not change.

## Self-Check: PASSED

- "Operator's answer" is in 28-STOP2-LISTS.md and D-25 is in 28-CONTEXT.md.
- 26 records have status `wont-fix`; `scripts/coverage-unreachable.json` holds 396 entries, all approved.
- Commits d3650cc2 and 8781412e are on the branch.
