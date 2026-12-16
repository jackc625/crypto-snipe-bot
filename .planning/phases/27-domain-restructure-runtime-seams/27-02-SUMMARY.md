---
phase: 27-domain-restructure-runtime-seams
plan: 02
subsystem: infra
tags: [size-gate, dependency-cruiser, wave-gate, typescript-ast, invariant-tests]

requires:
  - phase: 26-toolchain-esm
    provides: "wave-gate.sh template, gate-script contract (requireNodeFloor, exit 0/1/2), TS 6 alias for the compiler API"
provides:
  - "scripts/check-sizes.ts: AST size counter (--files 400, --functions 120, --print, --root); npm run check:sizes"
  - "scripts/check-deps.ts: dependency-cruiser wrapper refusing zero/undersized cruises and failing on any violation; npm run check:deps"
  - "gate/wave-gate.sh: Phase 27 wave gate for W1, W2, W3, W4 and W4R with invariant-tests, check:deps, check:sizes and check-restructure-commit steps"
  - "27-INVARIANT-BASELINE.json: AC-47/AC-48 baseline, 7 files, 37 tests"
affects: [27-09, 27-14, 27-22, 27-33, 27-34, decomposition plans, layout/dependency-rule plans]

actuals:
  tokens: 10550
  tasks: 3
  commits: 3
plan_head_before: 2ee89eb9fb4813bc35196c9246604fd5f268646b
plan_head_after: 3748c3aba3056cff2e4e144df286b63a63cc8d69

tech-stack:
  added: []
  patterns:
    - "Size counting on the TS AST: a line counts when a non-comment, non-JSDoc leaf token covers it; a function's span is getStart..getEnd with nested functions included"
    - "Gate wrapper around a third-party checker that exits 0 on an empty scan: parse its JSON, refuse zero or below a floor with exit 2"

key-files:
  created:
    - scripts/check-sizes.ts
    - scripts/check-deps.ts
    - .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh
    - .planning/phases/27-domain-restructure-runtime-seams/27-INVARIANT-BASELINE.json
  modified:
    - package.json
    - scripts/lib/requireNodeFloor.ts

key-decisions:
  - "A whitespace-only line inside a multi-line template or string counts as a code line (AC-11; reproduces the SPEC's dbSchema.ts 512 and migrateSchemaSteps 417)"
  - "The AC-47/AC-48 invariant set is 7 files: boot, sameBlock and identity under test/realpath/ordering/, wsOwner, AUD-ANTIRUG-026, AUD-API-023 (its fixedBug pins errorListenersAtWrite: 1) and wsReconnectBackfill; 37 tests"
  - "check-deps also fails when a known-violations baseline hides violations (summary.ignore > 0), so no baseline exemption can pass (NAC-4)"
  - "The phase24 register check and its compiler step run at every Phase 27 wave (Phase 26 ran them at W2 only because W1 predated the ES module toolchain)"

patterns-established:
  - "Phase 27 gate steps that cannot run yet are recorded with exit null and do not fail the gate (check-restructure-commit until it exists, check:sizes before W4)"

requirements-completed: [STRUCT-02, STRUCT-05, STRUCT-06]

coverage:
  - id: D1
    description: "AST size counter enforcing 400 code lines per file and 120 per function, with the AC-11/AC-13 counting rule"
    requirement: "STRUCT-05"
    verification:
      - kind: other
        ref: "Task 1 <automated> verify (fixtures under $TEMP/27-02-sizes, empty folder, today's tree: 16 files, 29 functions)"
        status: pass
    human_judgment: false
  - id: D2
    description: "dependency-cruiser wrapper that refuses a zero-module or undersized cruise and fails on any violation"
    requirement: "STRUCT-02"
    verification:
      - kind: other
        ref: "npm run check:deps -> check-deps: 133 modules, 455 dependencies cruised, 0 violations (exit 0)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Phase 27 wave gate script (W1..W4, W4R) and the AC-48 invariant-test baseline"
    requirement: "STRUCT-06"
    verification:
      - kind: other
        ref: "Task 3 <automated> verify (bash -n + baseline shape check); invariant-tests step run once on the baseline run's report: 7 files, 0 with a problem"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 02: Size, dependency and wave gates Summary

**A TypeScript-AST size counter that reproduces the SPEC's 16 files and 29 functions, a dependency-cruiser wrapper that refuses an empty or undersized cruise, the Phase 27 wave gate (W1 to W4R) and a 7-file, 37-test invariant baseline**

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-16T05:11:35Z
- **Completed:** 2026-12-16T05:18:23Z
- **Tasks:** 3
- **Files:** 6 (4 created, 2 modified)

## Accomplishments

- `scripts/check-sizes.ts` counts on the AST exactly as AC-11 and AC-13 define. Its output on today's tree matches 27-RESEARCH Live Measurements 1 and 2 for every file, function, count and line number.
- `scripts/check-deps.ts` makes the dependency gate unable to pass on nothing. It exits 2 on zero modules or fewer than `--min-modules` (default 100), and exits 1 on any violation of any severity or on violations hidden by a baseline.
- `gate/wave-gate.sh` keeps every Phase 26 step and adds `invariant-tests`, `check-restructure-commit --phase 27`, `check:deps` and the W4/W4R size steps. `GATE-RESULT.json` gains `invariant_tests`.
- `27-INVARIANT-BASELINE.json` records the AC-47 files at the phase-start test tree.

## Task Commits

1. **Task 1 (tracer): size counter** - `10d0b07f` (feat)
2. **Task 2: dependency-cruiser wrapper** - `f7d80539` (feat)
3. **Task 3: wave gate and invariant baseline** - `3748c3ab` (chore)

## Edge cases shown once (CONTEXT D-02: a one-time demonstration, not a permanent test)

The fixtures were generated under `C:\Users\jackc\AppData\Local\Temp\27-02-sizes\`, outside the repository, by `C:\Users\jackc\AppData\Local\Temp\claude\s\711565351850\scratchpad\make-27-02-fixtures.mjs`. Contents:
- `f400.ts`, `f401.ts`: 400 and 401 top-level code lines.
- `edge-template.ts`: 398 code lines plus a 3-line template whose middle line is whitespace only, so the file reaches 401 only if that line counts.
- `edge-trailing.ts`: 400 code lines plus one code line with a trailing `//` comment (401).
- `edge-comments.ts`: 400 code lines, plus line comments, a JSDoc block, single-line and multi-line block comments and blank lines (416 physical lines).
- `fn120.ts`, `fn121.ts`: functions of 120 and 121 code lines.
- `edge-iife.ts`: an IIFE of 121 code lines.
- `edge-nested.ts`: `outerFn`, with 70 lines of its own around the 60-line `innerFn`.

`node scripts/check-sizes.ts --files --root $TEMP/27-02-sizes` (exit 1):
```
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/edge-template.ts: 401 code lines (limit 400)
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/edge-trailing.ts: 401 code lines (limit 400)
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/f401.ts: 401 code lines (limit 400)
check-sizes: 9 files scanned, 3 files over 400 code lines
```

`node scripts/check-sizes.ts --functions --root $TEMP/27-02-sizes` (exit 1):
```
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/edge-nested.ts:1 outerFn: 130 code lines (limit 120)
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/edge-iife.ts:1 <anonymous>: 121 code lines (limit 120)
C:/Users/jackc/AppData/Local/Temp/27-02-sizes/fn121.ts:1 fn121: 121 code lines (limit 120)
check-sizes: 9 files scanned, 3 functions over 120 code lines
```

`--print` on the same fixtures (exit 0) shows the counts that pass: `f400.ts: 400`, `edge-comments.ts: 400`, `fn120: 120`, `edge-nested.ts:36 innerFn: 60`.

`node scripts/check-sizes.ts --files --root $TEMP/27-02-empty` (exit **2**):
```
check-sizes: no .ts, .mts or .cts files under C:\Users\jackc\AppData\Local\Temp\27-02-empty; the scan checked nothing
```

### Today's tree (base 2ee89eb9; src/ is unchanged by this plan)

`node scripts/check-sizes.ts --files` (exit 1):
```
src/bot.ts: 4697 code lines (limit 400)
src/exitEngine.ts: 4534 code lines (limit 400)
src/anti-rug/detector.ts: 2244 code lines (limit 400)
src/utils/mevStrategies/reconciliation.ts: 1152 code lines (limit 400)
src/utils/db.ts: 1051 code lines (limit 400)
src/utils/envNumber.ts: 932 code lines (limit 400)
src/utils/txSettle.ts: 771 code lines (limit 400)
src/utils/provider.ts: 741 code lines (limit 400)
src/chainRegistry.ts: 692 code lines (limit 400)
src/preflight.ts: 644 code lines (limit 400)
src/utils/nonceAuthority.ts: 636 code lines (limit 400)
src/utils/dbSchema.ts: 512 code lines (limit 400)
src/config.ts: 493 code lines (limit 400)
src/utils/mevStrategies/bloxroute.ts: 458 code lines (limit 400)
src/utils/mevStrategies/flashbots.ts: 438 code lines (limit 400)
src/utils/honeypot/bytecodeScan.ts: 413 code lines (limit 400)
check-sizes: 92 files scanned, 16 files over 400 code lines
```

`node scripts/check-sizes.ts --functions` (exit 1):
```
src/exitEngine.ts:3424 fullSellLocked: 722 code lines (limit 120)
src/utils/txSettle.ts:306 settleUnderLock: 619 code lines (limit 120)
src/utils/mevStrategies/reconciliation.ts:1199 submitWithReconciliation: 469 code lines (limit 120)
src/bot.ts:1724 deliberateBuyBody: 431 code lines (limit 120)
src/exitEngine.ts:5589 executePartialSell: 417 code lines (limit 120)
src/utils/dbSchema.ts:33 migrateSchemaSteps: 417 code lines (limit 120)
src/utils/mevStrategies/flashbots.ts:201 FlashbotsMevStrategy.sendTransaction: 323 code lines (limit 120)
src/bot.ts:2979 snipeNewV3Pool: 281 code lines (limit 120)
src/exitEngine.ts:1416 executePublicFallbackSell: 250 code lines (limit 120)
src/bot.ts:2531 snipeNewPair: 243 code lines (limit 120)
src/exitEngine.ts:1732 executePublicFallbackSellV3: 224 code lines (limit 120)
src/utils/mevStrategies/passthrough.ts:73 PassthroughMevStrategy.sendTransaction: 222 code lines (limit 120)
src/utils/mevStrategies/bloxroute.ts:159 BloxrouteMevStrategy.sendTransaction: 193 code lines (limit 120)
src/utils/mevStrategies/flashbots.ts:409 signAndSubmit: 184 code lines (limit 120)
src/api/routes/chains.ts:44 chainRoutes: 179 code lines (limit 120)
src/chainRegistry.ts:715 buildChainRegistry: 179 code lines (limit 120)
src/bot.ts:4960 decideIntent: 177 code lines (limit 120)
src/bot.ts:4580 bootFromResume: 161 code lines (limit 120)
src/api/routes/controls.ts:89 controlRoutes: 157 code lines (limit 120)
src/bot.ts:3780 createHttpPoller: 157 code lines (limit 120)
src/exitEngine.ts:6214 pollExitStrategy: 157 code lines (limit 120)
src/utils/mevStrategies/passthrough.ts:159 signAndSettle: 155 code lines (limit 120)
src/anti-rug/detector.ts:2882 scheduleConfirmBlocksGate: 146 code lines (limit 120)
src/utils/mevStrategies/bloxroute.ts:491 BloxrouteMevStrategy.settleOpenNonce: 143 code lines (limit 120)
src/exitEngine.ts:5049 decideExitAttempt: 137 code lines (limit 120)
src/utils/honeypot/bytecodeScan.ts:306 delegatesOnlyToImplementationSlot: 134 code lines (limit 120)
src/exitEngine.ts:4843 recordAttemptFromChain: 133 code lines (limit 120)
src/anti-rug/exitTrigger.ts:205 dispatchAntiRugExit: 124 code lines (limit 120)
src/api/routes/trades.ts:44 tradeRoutes: 121 code lines (limit 120)
check-sizes: 92 files scanned, 29 functions over 120 code lines
```

## Invariant baseline (AC-47, AC-48)

The invariant files were run once, with nothing else (`vitest run` on the 7 files, JSON reporter). Result: 7 files and 37 tests passed in 9 s, with nothing skipped or todo. The test tree is identical at 9053be73, 2ee89eb9 and f7d80539 (`git diff --stat 9053be73 HEAD -- test` is empty), so these are the phase-start counts.

| File | Tests | Why it qualifies |
|---|---:|---|
| test/realpath/ordering/boot.test.ts | 7 | CHAR-04 boot, resume and arm order with the AUD-BUY-038 pins; also asserts SIGINT/SIGTERM listener counts |
| test/realpath/ordering/sameBlock.test.ts | 2 | same-block ordering |
| test/realpath/ordering/identity.test.ts | 7 | singleton identity |
| test/realpath/wsOwner.test.ts | 10 | `expect(await provider.listenerCount()).toBe(0)` and per-step listener facts |
| test/realpath/triage/AUD-ANTIRUG-026.test.ts | 1 | asserts process `uncaughtException`/`unhandledRejection` listener counts |
| test/realpath/triage/AUD-API-023.test.ts | 1 | its `fixedBug` comparison pins `errorListenersAtWrite: 1` (a listener count), so it qualifies |
| test/integration/anti-rug/wsReconnectBackfill.test.ts | 9 | asserts `listenerCount('pong'/'close') > 0`; stays on the baseline when 27-18 gives it D-14's init line |

The measured set matches the list in the plan. The `listenerCount` hits that are not on the baseline are not test files: `test/integration/fixtures/startupFailureChild.ts`, `test/realpath/fixtures/globalRejectionChild.ts`, `test/realpath/harness/chain.ts` and four `test/realpath/triage/fixtures/*.ts`.

The gate's `invariant-tests` checker was run once on this run's own report (no tests re-run): `invariant-tests: 7 baseline files (37 tests, measured at f7d80539), 0 with a problem`, exit 0. Called with wave `W5`, the gate prints its usage, then `GATE_FAIL=1`, and exits 2.

## Files Created/Modified

- `scripts/check-sizes.ts`: the size gate.
- `scripts/check-deps.ts`: the dependency gate wrapper.
- `.planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh`: the Phase 27 wave gate.
- `.planning/phases/27-domain-restructure-runtime-seams/27-INVARIANT-BASELINE.json`: the AC-48 baseline.
- `package.json`: adds the `check:sizes` and `check:deps` scripts. `check:cycles` is unchanged.
- `scripts/lib/requireNodeFloor.ts`: adds `check-sizes` and `check-deps` to the tool map, each with exit code 2.

## Decisions Made

- See key-decisions in the frontmatter. Where the plan left a choice:
  - `--print` also accepts an optional `--files` or `--functions` to limit what it lists.
  - Paths outside the repository print in absolute form.
  - A class member is named `Class.member`; a class property holding an arrow is also `Class.member`.
  - `--functions` refuses a scan that finds no function, with exit 2.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Node-floor tool entries for the two new gates**
- **Found during:** Task 1
- **Issue:** `scripts/lib/requireNodeFloor.ts` refuses a below-floor Node with exit code 1 for any tool not in its map. The gate-script contract says a wrong Node exits 2, so without entries the two gates would break that contract.
- **Fix:** Added `['check-deps', { exitCode: 2 }]` and `['check-sizes', { exitCode: 2 }]`. This file was not in the plan's files_modified.
- **Files modified:** `scripts/lib/requireNodeFloor.ts`
- **Commit:** `10d0b07f`

**2. [Rule 2 - Missing critical] check-deps fails on a known-violations baseline**
- **Found during:** Task 2
- **Issue:** A dependency-cruiser known-violations baseline moves violations into `summary.ignore` and out of `violations[]`. That would be an exemption, which NAC-4 forbids.
- **Fix:** `ignore > 0` counts as a failure (exit 1) and prints a line saying so.
- **Files modified:** `scripts/check-deps.ts`
- **Commit:** `f7d80539`

### Notes (not deviations)

- **Module count:** the plan text says 131 modules today. The cruise counted 132 after `check-sizes.ts` was added and 133 after `check-deps.ts`. Both scripts are modules under `scripts/`, so this is expected, and it is well above the floor of 100.
- **Baseline commit:** `measured_at` is `f7d80539`, the parent of the Task 3 commit, as its acceptance criterion requires. The plan's "base commit" (2ee89eb9) and phase-start commit (9053be73) have identical test trees, so the counts are the same.
- **Extra checks:** `npm run typecheck` (exit 0) and `prettier --check` on the new and changed scripts (clean) were each run once. The plan's verify does not name them; they guard the wave gate's typecheck and format steps.

**Total deviations:** 2 auto-fixed (2 missing critical). **Impact:** both make the gates stricter. Neither changes `src/` or trading behavior.

## Issues Encountered

None.

## Known Stubs

None.

## Next Phase Readiness

- 27-09 (W1) can run `wave-gate.sh W1 <outdir>`. The restructure-commit step reads exit null until `scripts/check-restructure-commit.ts` exists.
- 27-14 shows check-deps's zero-module and floor refusals once, on fixtures, when the layer rules exist.
- The CI steps for `check:sizes` and `check:deps` are still to be added: the size steps at the end of the decomposition wave, the dependency step when the layout is complete.

## Self-Check: PASSED

- FOUND: scripts/check-sizes.ts, scripts/check-deps.ts, gate/wave-gate.sh, 27-INVARIANT-BASELINE.json
- FOUND commits on this branch: 10d0b07f, f7d80539, 3748c3ab
- No permanent tool tests: `git ls-files test/unit/checkSizesGate.test.ts test/unit/checkDepsGate.test.ts` prints nothing
