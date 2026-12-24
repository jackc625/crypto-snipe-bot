---
phase: 28-lint-zero-real-path-test-quality
plan: 48
subsystem: testing
tags: [mutation-testing, minOut, amounts, affordability, TEST-09]
status: complete
requires: [28-47]
provides:
  - a test for each of the 39 open mutation rows of minOut, amounts and affordability
  - test/unit/infra/amounts.test.ts, in the amounts list of stryker/run.sh
affects: [28-49]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - test/unit/infra/amounts.test.ts
  modified:
    - test/unit/minOut.test.ts
    - test/realpath/modules/preflight/exitAffordability.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-MUTATION.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh
key-decisions:
  - "28-48: a listed case can catch a change that Stryker reports as survived when an earlier case already loaded the module; a static import of the module in a listed unit file makes Stryker run every listed case for it"
requirements-completed: [TEST-09]
coverage:
  - id: D1
    description: "Every minOut, amounts and affordability row marked 'needs a test' names a test case that asserts the result it changes (AC-33)"
    requirement: TEST-09
    verification:
      - kind: unit
        ref: "test/unit/minOut.test.ts, test/unit/infra/amounts.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/modules/preflight/exitAffordability.test.ts"
        status: pass
      - kind: other
        ref: "the final Stryker run of 28-49, which shows whether each case catches its change"
        status: unknown
    human_judgment: true
    rationale: "The cases pass on the real code. That each one fails under its change was reasoned, not run; 28-49's final run shows it."
duration: 3 min
completed: 2026-12-22
estimate:
  tokens: 90000
  tasks: 3
actuals:
  tokens: 8400
  tasks: 3
  commits: 3
plan_head_before: 0ad5e7447a987587abf5b0572514600f02efa78a
plan_head_after: fc392d11f318708be073ecba3460b09feeca788c
---

# Phase 28 Plan 48: Mutation gaps of minOut, amounts and affordability Summary

Six new cases and two added assertions cover the 39 open rows of the three modules. No row was moved to a reason, no survivor showed wrong code, and `src/` is unchanged.

The cases pass on the real code. That each fails under its change was reasoned from the code, not run. The final run in 28-49 is the check.

| Module | Rows | By a new case | By an assertion added to an existing case | By an existing case | Moved to a reason |
|---|--:|--:|--:|--:|--:|
| minOut | 5 | 5 | 0 | 0 | 0 |
| amounts | 30 | 28 | 0 | 2 | 0 |
| affordability | 4 | 2 | 2 | 0 | 0 |

## New cases

- **`test/unit/minOut.test.ts` (1):** `v2QuoteOut` returns the second element of a `getAmountsOut` answer and refuses an answer without one as `quote-zero`.
- **`test/unit/infra/amounts.test.ts` (4, new file):**
  - a fail row's cost, and the refusal of a fail or buy row without an amount
  - amounts that were not recorded (NULL or a missing column)
  - a sell row given to the two buy-only readers
  - a configured limit of 0, below 1 wei, and negative
- **`test/realpath/modules/preflight/exitAffordability.test.ts` (1):** the affordability module refuses to load when `EXIT_GATE_SELL_GAS_BUFFER` has no numeric default. The case sets the real spec's default to null in a fresh copy of the modules, then drops that copy.

Test 3b in the same file (a failed fee read) now also asserts the check name and the pointer to `docs/operations/going-live.md`.

## What 28-49 should know

Both `INTEGER_RE` rows of amounts were already caught by the `'0.01'` assertion in `test/realpath/amountReaders.test.ts`. Stryker did not run that case for them, because an earlier case in the file had already loaded the module. The new unit file imports amounts at the top, so Stryker treats the regex as static and runs every listed case. The same effect may explain other survivors on module-level constants.

## Task Commits

1. **Task 1 (minOut):** `d1b5c4d0`
2. **Task 2 (amounts):** `f649a235`
3. **Task 3 (affordability):** `fc392d11`

## Checks

- `npm run typecheck`: exit 0 for each task.
- Vitest: minOut and its property file 13 passed, amounts 4 passed, exitAffordability 16 passed.
- ESLint on each changed test file: 0 problems.
- `npm run check:realpath-mocks` for Tasks 2 and 3: 0 violations.

## Deviations from Plan

1. **Fewer test files run than the plan's verify commands list.** Only changed test files ran, plus the minOut property file (CLAUDE.md, per-commit checks). `amountReaders`, AUD-API-033, `modules/buy`, `riskAndFees` and `deliberateBuyBody` did not run: neither they nor `src/` changed. The tracer's verify command was not run a second time.
2. **The amounts cases are in a unit file, not on the real path.** The open rows are in readers of trades rows and number conversion, which need no chain answers.
3. **The affordability case is in `modules/preflight`, not `modules/buy`.** The rewritten gate test is there.

No gate or checker accepts anything new. `stryker/run.sh` gained one test file in its amounts list.

## Issues Encountered

None.

## Next Phase Readiness

Ready for 28-49: gasMath, strategyMath, sellFloor and the final run. The duration above counts from the first edit; reading time before it was not recorded.

## Self-Check: PASSED

The created file exists, the three commits are on the branch, and no row of 28-MUTATION.md owned by 28-48 still says "needs a test".
