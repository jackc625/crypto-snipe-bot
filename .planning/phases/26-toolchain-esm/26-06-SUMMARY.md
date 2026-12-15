---
phase: 26-toolchain-esm
plan: 06
subsystem: testing
tags: [typescript, type-check, realpath-harness, esm-prep]

requires:
  - phase: 26-toolchain-esm
    provides: "the test children in the node file.ts form (26-04) and the type-check command (26-05)"
provides:
  - "test/realpath type-checks with no error"
  - "v2Dex(), which narrows a scenario's DEX to V2 and throws on any other type"
  - "AlertEntry.message typed as a string"
affects: [26-07, 26-08, 26-09]

actuals:
  tokens: 8488
  tasks: 2
  commits: 2
plan_head_before: e3fa24f8fbfce02855a9950906565a2f8efcba35
plan_head_after: 14eeef8e95a70ef588560b8fb093f539b112bbc1

tech-stack:
  added: []
  patterns:
    - "A real-path test that reads a V2 router address from a plain Scenario goes through v2Dex(sc.dex)"

key-files:
  created:
    - test/realpath/harness/v2Dex.ts
  modified:
    - test/realpath/harness/chain.ts
    - test/realpath/harness/setup.ts
    - test/realpath/harnessCapture.test.ts
    - test/realpath/fixtures/globalRejectionChild.ts

key-decisions:
  - "v2Dex() imports only types from src/chainRegistry.ts, so using it never loads a bot module early"
  - "The capture test keeps its 2^53+1 bigint: the real upsert is given a wider parameter type instead of a smaller value"

patterns-established:
  - "A DEX fixture of the wrong type fails with the DEX's name instead of reading an undefined address"

requirements-completed: [TOOL-04]

coverage:
  - id: D1
    description: "The strict type check reports no error in test/realpath"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "the compiler command of 26-05-PLAN.md: 3 errors left, all under scripts/"
        status: pass
    human_judgment: false
  - id: D2
    description: "Recorded alerts and V2 router reads are typed, and the tests that use them pass"
    requirement: TOOL-04
    verification:
      - kind: integration
        ref: "the plan's Task 1 command (107 files, 514 tests passed)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The remaining real-path files are typed and pass"
    requirement: TOOL-04
    verification:
      - kind: integration
        ref: "the plan's Task 2 command (8 files, 62 tests passed)"
        status: pass
    human_judgment: false
  - id: D4
    description: "No fixedBug or knownBug call text changed"
    verification:
      - kind: other
        ref: "parser comparison with e3fa24f8: 66 calls in the 26 changed files, all identical"
        status: pass
    human_judgment: false

duration: 11min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 06: Type Errors Under test/realpath Summary

**`test/realpath` type-checks with no error: recorded alert text is a string, V2 router reads go through a helper that throws on a V3 DEX, and no proof text changed**

## Performance

- **Duration:** 11 min
- **Started:** 2026-12-14T22:18Z
- **Completed:** 2026-12-14T22:29Z
- **Tasks:** 2
- **Files modified:** 26 (1 new)

## Type errors

| | Before | After Task 1 | After Task 2 |
|---|---|---|---|
| Total | 51 | 17 | 3 |
| `test/realpath` | 48 | 14 | 0 |
| `scripts/` (26-07) | 3 | 3 | 3 |

## Test results

| Run | Files | Tests | Failed |
|---|---|---|---|
| Task 1 command | 107 | 514 | 0 |
| Task 2 command | 8 | 62 | 0 |

## Proof text

Every `fixedBug(` and `knownBug(` call in the 26 changed files was read with the TypeScript parser and compared with its text at e3fa24f8. All 66 are identical. No proof record, hash or recording was touched, and no assertion-edit record was needed.

## D-12 check

No test needed a D-12 correction.

- **AUD-BUY-011:** the queued-buy tests check that the handler settles without signing. They never use its return value, so typing it as `BuyHandlerOutcome` leaves the intent and the assertions as they were.
- **AUD-TX-037:** the compiler did not follow an assignment made in a callback. Only the two declarations changed.

Two `expect` lines changed (AUD-BUY-002 and AUD-EXIT-006). They compare with the same router address, now read through `v2Dex()`.

## Suppressions and casts under test/

| | e3fa24f8 | After |
|---|---|---|
| `@ts-` directives | 19 | 19 |
| `as any` | 172 | 172 |
| `as unknown as` | 510 | 510 |
| `as never` | 210 | 210 |
| `eslint-disable` | 47 | 47 |

These count text matches, comments included. No non-null assertion and no exclusion was added. Two function casts were removed (AUD-EXIT-004 and preflightDbChild). AUD-TX-037 gained two plain `null as X | null` declarations, which widen a type and hide nothing.

## Task Commits

1. **Task 1 (tracer): the two causes with one fix each** - `665a53ca` (test)
2. **Task 2: the remaining real-path errors** - `14eeef8e` (test)

## Changes that reach run time

Most edits are erased with the types. These are not:

- `v2Dex()` throws when a V2-only test is given a V3 DEX.
- `globalRejectionChild.ts` stops with `CHILD_ERROR` if it gets no WebSocket provider. Before, it would have gone on with null.
- One row in `harnessCapture.test.ts` stores `priceAtAction: null`, which is what production buys store, in place of the number 0, which the column's type does not allow. No assertion reads it.
- `logLevelOrder.ts` has an `export {}`.

## Decisions Made

- `v2Dex()` sits in its own file and imports types only, so a test can use it before the bot's modules load.
- `harnessCapture.test.ts` proves that an integer above 2^53 is captured whole, so its bigint stays. The real upsert is assigned to a variable whose parameter type also allows a bigint. This is a plain assignment the compiler checks, not a cast.

## Deviations from Plan

**1. The alert type is in chain.ts, not capture.ts**
- **Found during:** Task 1
- **Issue:** The plan names `capture.ts`. `AlertEntry` is declared in `harness/chain.ts`, and the alerts are recorded in `harness/setup.ts`.
- **Fix:** Both were typed there. `capture.ts` did not change.
- **Committed in:** `665a53ca`

**2. The tracer check was not repeated after its commit**
- The Task 1 command passed on exactly the tree that was committed, so the five-minute run was not done twice.

**Total deviations:** 2, neither changing scope.
**Impact on plan:** None.

## Issues Encountered

- Prettier needed two passes on `AUD-BUY-011.test.ts`: its first output was not its own final form. The second pass joined one function signature onto one line, after the Task 2 test run. `prettier --check` passes on the committed file.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **For 26-07:** the three errors left are `scripts/check-signing-census.ts:167` and `scripts/vitest.in-memory-mutant.config.ts:161` and `:165`.
- **For 26-08:** `harness/setup.ts` runs before every real-path test, and Task 2 changed how it reads the process listeners. The files outside the Task 2 list have not run since. `buyShutdownDrain.test.ts` also uses `buyKillChild.ts`, where only a type changed.
- **For 26-09:** `harness/v2Dex.ts` and the type imports added to AUD-BUY-011 and harnessCapture have extensionless specifiers for the conversion to pick up.
- No finding ID was raised, and nothing under `src/` changed.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED

The new file, the modified files and both commits exist, and every acceptance criterion was checked.
