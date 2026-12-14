---
phase: 26-toolchain-esm
plan: 05
subsystem: testing
tags: [typescript, type-check, position-ref, sell-path, fixtures, esm-prep]

requires:
  - phase: 26-toolchain-esm
    provides: "the test children and their fixtures in the node file.ts form (26-04)"
  - phase: 24-fix-wave
    provides: "PositionRef as the identity every exit link carries (24-10)"
provides:
  - "test/unit, test/integration, test/fork, test/rails and test/fixtures type-check, except one call held for a ruling"
  - "22 sell and anti-rug test calls send the PositionRef production sends"
  - "createMockChainConfig returns a whole ChainConfig with ETH's shipped defaults"
affects: [26-06, 26-07, 26-08, 26-09]

actuals:
  tokens: 11731
  tasks: 2
  commits: 3
plan_head_before: 45ca9aa8f168e3d754ee4b3233e86decedf048ec
plan_head_after: 553a3eceedce46d60c9a5a418b536fa566414c38

tech-stack:
  added: []
  patterns:
    - "A test that needs a ChainConfig calls createMockChainConfig with its own overrides"

key-files:
  created: []
  modified:
    - test/unit/exitEngine/exitInclusionLadder.test.ts
    - test/unit/anti-rug/exitTrigger.test.ts
    - test/unit/exitEngine/antiRugBounded.test.ts
    - test/unit/exitEngineSell.test.ts
    - test/fixtures/api.fixtures.ts
    - test/unit/guards/singleton.test.ts

key-decisions:
  - "exitTrigger Test 10 keeps its bare number: correcting it needs an edit to its assertion, which the operator's rules for this plan forbid, so it waits for a ruling"
  - "The canSnipe stubs in botWiring, pauseFlow and inclusionReconciliation compare the amount with the cap they are given, and the reservation forwards to them"

patterns-established:
  - "A casing alias is imported through a specifier built at run time, so the compiler never sees one file under two names"

requirements-completed: [TOOL-04]

coverage:
  - id: D1
    description: "22 of the 23 sell and anti-rug calls send { kind: 'trade', tradeId }"
    requirement: TOOL-04
    verification:
      - kind: unit
        ref: "exitInclusionLadder, exitTrigger, antiRugBounded and exitEngineSell (4 files, 22 tests passed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "No type error in test/ outside test/realpath"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "the plan's compiler command: one error left, test/unit/anti-rug/exitTrigger.test.ts(207,13)"
        status: fail
    human_judgment: true
    rationale: "The last fix changes an assertion's expected value, which needs a ruling"
  - id: D3
    description: "Three risk-budget stubs answer from the arguments the buy passes"
    requirement: TOOL-04
    verification:
      - kind: integration
        ref: "the plan's Task 2 command (53 files, 461 tests passed)"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 05: Type Errors Outside test/realpath Summary

**The tests outside `test/realpath` type-check except for one call held for a ruling, and 22 sell and anti-rug test calls now send the `PositionRef` production sends instead of a bare number**

## Open item: one call needs a ruling (closed 2026-12-14, commit 23c32c21)

**Closed by the orchestrator.** D-12 covers the correction (the test's intent is clear), and NAC-02 forbids weakening an assertion, not editing one; the ban on any edit came from the dispatch prompt. Test 10 now passes `{ kind: 'trade', tradeId: 44 }` and asserts with `toBe` that the same object reaches `executeFullSell`, as strict as before. The file passes (6 tests), and no type error is left in `test/` outside `test/realpath`. The text below is the state before that commit.

`test/unit/anti-rug/exitTrigger.test.ts` Test 10 still passes the number 44 (line 207), so one type error remains and the plan's "no error in `test/` outside `test/realpath`" is not met.

With the corrected input, the test fails at line 223, `expect(args[5]).toBe(44)`. The cause is in the test. The trigger passes the position on unchanged, and the assertion compares it with the literal the test sent. Nothing in `src/` is wrong.

The fix is two lines:

- line 207: `44` becomes `{ kind: 'trade', tradeId: 44 }`
- line 223: `toBe(44)` becomes `toEqual({ kind: 'trade', tradeId: 44 })`

The second line edits an assertion so that a corrected test passes. The operator's rules for this plan forbid that, so it was not done. 26-09 or any blocking type check needs it settled first.

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-14T22:07Z
- **Completed:** 2026-12-14T22:15Z
- **Tasks:** 2 (Task 1 short by the call above)
- **Files modified:** 21

## Type errors

The plan's compiler command, before and after:

| | Before | After |
|---|---|---|
| Total | 108 | 52 |
| `test/realpath` (26-06) | 48 | 48 |
| `test/` outside `test/realpath` | 57 | 1 |
| `scripts/` | 3 | 3 |

The three in `scripts/` are outside this plan's acceptance criteria: `check-signing-census.ts:167` (`import x = require`) and `vitest.in-memory-mutant.config.ts:161` and `:165`.

## Test results

| Run | Files | Tests | Failed |
|---|---|---|---|
| Task 1, 23 inputs corrected, no assertion touched | 4 | 22 | 1 (Test 10, above) |
| Task 1 as committed | 4 | 22 | 0 |
| Task 2 command, type fixes only | 53 | 461 | 0 |
| `test/integration/txManager.test.ts` | 1 | 14 | 0 |
| Task 2 command, with the three stubs corrected | 53 | 461 | 0 |

The two fork tests are type changes only and were not run.

## D-12 corrections

A bare number has no `kind`. The exit engine therefore read it as neither a trade nor an intent: it skipped the saved exit state, keyed the position `intent:undefined`, and recorded the sell with no buy trade id.

| Test | Checked before | Checks now |
|---|---|---|
| `exitInclusionLadder` Tests 1-6, AUD-EXIT-024, AUD-EXIT-011 (10 calls) | The inclusion ladder for a position with no identity | The same assertions for a trade position |
| `exitEngineSell`, both full-sell receipt tests and the stop-loss test (3 calls) | The sell row for a position with no identity | The same assertions for a trade position |
| `exitTrigger` Tests 8, 9, 11, 12, 13 (6 calls) | The bridge given a bare number | The bridge given the reference the detector sends |
| `antiRugBounded`, all three tests (3 calls) | The time bound, with a bare number and an evaluation the detector cannot produce (no `reason`, `allowlistHit: 'miss'`) | The time bound, with a reference and a valid unsafe evaluation |
| `botWiring`, `pauseFlow`, `inclusionReconciliation` risk stubs | The reservation always allowed the buy and ignored the chain, amount and cap. It did not forward to the `canSnipe` stub as its comment says | The reservation and `canSnipe` share one stub that allows a buy only when its amount fits the cap. A buy that passes neither is refused |

No assertion changed in any of them.

## Suppressions and casts under test/

| | Before | After |
|---|---|---|
| `@ts-ignore` / `@ts-nocheck` | 0 / 0 | 0 / 0 |
| `@ts-expect-error` | 19 | 19 |
| `as any` | 172 | 172 |
| `as unknown as` | 510 | 510 |
| `as never` | 210 | 210 |
| `eslint-disable` | 47 | 47 |

These count text matches, comments included. No non-null assertion and no exclusion was added.

## Task Commits

1. **Task 1 (tracer): PositionRef in place of a number** - `29d355ef` (test, D-12)
2. **Task 2: the remaining errors** - `b6400d26` (test, type fixes), `553a3ece` (test, D-12 stubs)

## Decisions Made

- The gas values in the completed fixture come from `test/helpers/strategyChain.ts`, which already holds the shipped ETH settings.
- `chainPriorityWei: 0n` was added where three calls left it out. The engine picks the scheduled tip for both a missing value and 0, so those tests run the same path.

## Deviations from Plan

**1. Task 1 corrects 22 of 23 calls**
- See "Open item" above.

**2. [Rule 3 - Blocking] The evaluation in antiRugBounded was completed**
- **Found during:** Task 1
- **Issue:** The compiler reports one bad argument per call, so the number had hidden three more errors behind it.
- **Fix:** `reason: 'three-signal-trigger'` and `allowlistHit: 'unsafe'`.
- **Committed in:** `29d355ef`

**3. [Rule 1 - Bug] A comment in test/integration/txManager.test.ts was corrected**
- **Found during:** Task 2
- **Issue:** It said the mock chain sets no confirmation depth or block time. The completed fixture sets 3 and 12000, the same as the defaults the test expects.
- **Fix:** The comment only. The file is not in the plan's list; it ran and passed.
- **Committed in:** `b6400d26`

**Total deviations:** 1 item held, 2 auto-fixed.
**Impact on plan:** One type error is left for a ruling.

## Issues Encountered

- The tracer check was not repeated after its commit. The Task 2 command includes all four files and passed twice.
- Both Task 2 runs print warnings such as "getBlockNumber is not a function" and "socket hang up". They come from stub providers in `gasMultiplier.test.ts` and `waitPastTargetBlock.test.ts`, which this plan did not change.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **For 26-08:** `test/unit/api/antiRug.test.ts` also uses the completed fixture. It is not in this plan's test list, so it was not run here.
- **For 26-09:** the alias specifiers in `singleton.test.ts` already end in `.ts` and are built at run time, so the specifier conversion has nothing to change there.
- The three `scripts/` errors still need an owner before the type check can block.
- No finding ID was raised, and nothing under `src/` or `test/realpath/` changed.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED

The modified files and the three commits exist. The one unmet criterion is the open item above.
