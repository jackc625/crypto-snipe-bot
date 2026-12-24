---
phase: 28-lint-zero-real-path-test-quality
plan: 49
subsystem: testing
tags: [mutation-testing, gasMath, strategyMath, sellFloor, TEST-09]
status: complete
requires: [28-47, 28-48]
provides:
  - a test or a written reason for each of the 220 open mutation rows of gasMath, strategyMath and sellFloor
  - the final Stryker scores of the six calculation modules (28-MUTATION.md, "Final run")
affects: [28-50]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - test/unit/mevStrategies/gasMath.test.ts
    - test/realpath/modules/submission/exitL1Fee.test.ts
    - test/realpath/modules/exit/sellFloor.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/reports/ (six <module>.final.report.json and .final.txt)
  modified:
    - test/unit/exitEngine.test.ts
    - test/realpath/modules/submission/gasPriceCeiling.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-MUTATION.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh
key-decisions:
  - "28-49: fee-market reads that the real-path fake node cannot answer (a negative or non-numeric gas price, no head block) are tested in the unit suite on a real JsonRpcProvider over the loopback node"
  - "28-49: the final mutation scores are minOut 88.33, amounts 90.08, affordability 98.48, gasMath 92.70, strategyMath 98.33, sellFloor 92.82; every remaining survivor has a written reason"
requirements-completed: [TEST-09]
coverage:
  - id: D1
    description: "Every gasMath, strategyMath and sellFloor row marked 'needs a test' is closed by a test the final run shows killing the change, or has a written reason (AC-33)"
    requirement: TEST-09
    verification:
      - kind: other
        ref: "stryker/reports/{gasMath,strategyMath,sellFloor}.final.report.json against the rows of 28-MUTATION.md"
        status: pass
    human_judgment: false
  - id: D2
    description: "One final Stryker run over the six modules, with the score per module in 28-MUTATION.md and nothing in CI (AC-32 to AC-34, OD-24)"
    requirement: TEST-09
    verification:
      - kind: other
        ref: "28-MUTATION.md, section Final run; grep -ci stryker .github/workflows/test.yml = 0"
        status: pass
    human_judgment: false
duration: 40 min
completed: 2026-12-22
estimate:
  tokens: 95000
  tasks: 3
actuals:
  tokens: 37200
  tasks: 3
  commits: 4
plan_head_before: 9c1fb5c961a4026a822e6102c474bd6baed59113
plan_head_after: f92d621cf31cd60e5a7a6ca2205305f41493bd36
---

# Phase 28 Plan 49: Mutation gaps of gasMath, strategyMath and sellFloor, and the final run Summary

21 new cases and added assertions in three existing cases close 219 of the 220 open rows. One row moved to a reason. The final Stryker run kills every change those rows describe, and lists no survivor without a written reason. `src/` is unchanged and no survivor showed wrong code.

| Module | Rows | By a new case | By an assertion added to an existing case | By an existing test | Moved to a reason | New cases | First score | Final score |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| strategyMath | 67 | 67 | 0 | 0 | 0 | 8 | 60.56 | 98.33 |
| gasMath | 87 | 50 | 37 | 0 | 0 | 6 | 60.58 | 92.70 |
| sellFloor | 66 | 65 | 0 | 0 | 1 | 7 | 59.49 | 92.82 |

The three modules of 28-48 in the same run: minOut 80.00 to 88.33, amounts 61.98 to 90.08, affordability 90.91 to 98.48. All 39 of their rows are killed.

## New cases

- **`test/unit/exitEngine.test.ts` (8, strategyMath):** the volatility sample edges, a tier at exactly its multiple, the refusal of a state known only by its buy intent, the optional decimals and sell tax, sold targets no longer configured, the legacy tier flag, and `markTargetsCompleted`.
- **`test/unit/mevStrategies/gasMath.test.ts` (4, new file):** a missing gas-price ceiling, the tip clamp, and the refused fee-market reads of a legacy and an EIP-1559 chain.
- **`test/realpath/modules/submission/exitL1Fee.test.ts` (2, new file):** the sell the Base L1 fee is priced for, and the text of the refusal.
- **`test/realpath/modules/exit/sellFloor.test.ts` (7, new file):** the amount quoted net of the sell tax, no quote of nothing, the refused floors, the alert texts of both streaks, forgetting a torn-down position, and the anti-rug upgrade of a public fallback.
- **`test/realpath/modules/submission/gasPriceCeiling.test.ts` (no new case):** three cases now also assert the exact refusal texts, a failed alert, and that a tip under its ceiling is not logged as capped.

## The row moved to a reason

`sellFloor.ts:124:13`, `e instanceof FloorRefused` → `true`: in the routine floor only `pctToBps(5)` and `floorFromQuote` can throw, and both throw `FloorRefused` alone. No other error reaches that catch, so the change has no effect.

## Final run

One run over the six modules at `a8518a0e`, 26 minutes, no re-run needed. Of the 259 first-run rows that needed a test, 258 are killed and the row above survives. The 57 changes the run still lists were all in the first run and each has its reason in 28-MUTATION.md. `run.sh` found no `.env` and no `data/` in the clone before each module (AC-34, T-28-67).

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 | fa038110 | test(28-49): strategyMath mutation gaps closed (TEST-09) |
| 2 | 55290bae | test(28-49): gasMath mutation gaps closed (TEST-09) |
| 2 | a8518a0e | test(28-49): sellFloor mutation gaps closed (TEST-09) |
| 3 | f92d621c | docs(28-49): final mutation scores (TEST-09, AC-33) |

## Deviations from Plan

1. **[CLAUDE.md] Narrower test runs.** The plan's verify commands name whole folders and four triage files. Each commit ran only the test files it changed, as CLAUDE.md requires.
2. **[Rule 3 - Blocking] Two fee-market cases are unit cases, not real-path ones.** The real-path fake node cannot answer a negative or non-numeric gas price or a missing head block. These cases use a real `JsonRpcProvider` on the loopback node (`test/helpers/loopbackRpc.ts`, the 28-40 pattern).
3. **`run.sh` now writes only the `.final` names.** The first-run reports stay as they are. Three new test files joined its lists. What the script accepts or refuses is unchanged.

No finding was registered.

## Checks

Per commit: the changed test files, `npm run typecheck`, ESLint on the changed files and `npm run check:realpath-mocks` (0 violations). All pass. The first version of the L1 refusal case failed because it passed a plain reason where the harness expects encoded revert data; it now uses the harness's `revertReason`.

## Known Stubs

None.

## Self-Check: PASSED
