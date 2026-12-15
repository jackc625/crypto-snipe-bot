---
phase: 26-toolchain-esm
plan: 02
subsystem: infra
tags: [scripts, main-guard, node-floor, dynamic-import, createRequire, esm-prep]

requires:
  - phase: 26-toolchain-esm
    provides: "Vitest 5.1.2 on the CommonJS tree (26-01)"
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "scripts/lib/nodeFloor.ts and the env loader as each entry's first import"
provides:
  - "All 32 command scripts run only under a main guard; 15 of them export runCli()"
  - "scripts/lib/requireNodeFloor.ts: the script Node floor as a side-effect import"
  - "Script modules loaded with await import() or createRequire, which work in CommonJS and as ES modules"
affects: [26-08, 26-09, 26-10, 26-11, 26-12]

actuals:
  tokens: 18865
  tasks: 3
  commits: 4
plan_head_before: e2db699b3d3dab8ebd834b17c7947171d1027f42
plan_head_after: 0127bd6d362112b0e102083d3b6c2a9d32f32897

tech-stack:
  added: []
  patterns:
    - "A CLI's closing block lives in an exported runCli(), called only under the main guard; a fixture that loads the CLI calls runCli()"
    - "Code that must run before other modules is its own side-effect import, never a call between imports"
    - "await import() of a TypeScript module sits inside a function, never at the top level"

key-files:
  created:
    - scripts/lib/requireNodeFloor.ts
  modified:
    - scripts/recover-sell-ladys.ts
    - scripts/preflight.ts
    - scripts/db-upgrade.ts
    - scripts/check-recordings-compared.ts
    - scripts/check-real-db-migration.ts
    - scripts/lib/nodeFloor.ts
    - .planning/audit/tools/lib.ts
    - test/integration/fixtures/loadedModulesProbe.ts
    - test/integration/fixtures/dbUpgradeOldNodeChild.ts
    - test/integration/dbUpgradeNodeFloor.test.ts

key-decisions:
  - "requireNodeFloor names the tool from process.argv[1]; a program that is not in its table is refused under its own name with exit code 1"
  - "signing-census has a table row although it had no floor call: it gets the floor through lib.ts, and the row keeps its old refusal line ('audit lib', exit 2)"
  - "loadedModulesProbe --run exits 3 when the module exports no runCli(), so it cannot pass with nothing run"

patterns-established:
  - "New command script: main(), exported runCli(), then `if (require.main === module) runCli();`"
  - "New script that needs the floor: import './lib/requireNodeFloor' first (second after the env loader) and add a table row"

requirements-completed: [TOOL-05]

coverage:
  - id: D1
    description: "Importing any of the 32 command scripts runs nothing; recover-sell-ladys.ts was guarded first, in its own commit"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "grep for a top-level `if (require.main === module)` in every scripts/*.ts: only vitest.in-memory-mutant.config.ts (a config module) has none"
        status: pass
      - kind: integration
        ref: "the 15 CLI test files named in Task 1 (15 files, 78 tests passed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "preflight.ts loads its stage 2 modules with await import(), and its settings stage still stops before any runtime module loads"
    requirement: TOOL-05
    verification:
      - kind: integration
        ref: "test/realpath/preflightKeys.test.ts, test/integration/preflightCli.test.ts, test/realpath/triage/AUD-DB-010.test.ts, test/unit/recordingsComparedGate.test.ts (4 files, 12 tests passed)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every script and audit tool refuses Node below 26 through its first import, with the same line and exit code as before"
    requirement: TOOL-05
    verification:
      - kind: integration
        ref: "test/integration/dbUpgradeNodeFloor.test.ts and test/unit/nodeFloor.test.ts (2 files, 7 tests passed)"
        status: pass
      - kind: other
        ref: "throwaway comparison of the 33 call sites at 484c057f with the table in requireNodeFloor.ts: 0 differences"
        status: pass
    human_judgment: false

duration: 12min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 02: Inert Scripts and the Floor Import Summary

**Every command script is inert on import, with the mainnet-selling recover-sell-ladys.ts guarded first, and the Node 26 floor is now a side-effect import that keeps working once ES modules hoist imports**

## Performance

- **Duration:** 12 min
- **Started:** 2026-12-14T21:30:47Z
- **Completed:** 2026-12-14T21:43Z
- **Tasks:** 3
- **Files modified:** 54

## Accomplishments

- The 15 scripts that acted on import now export `runCli()` and call it under a main guard. `recover-sell-ladys.ts` went first, alone. It was edited as text and never loaded or run.
- The fixtures that start a CLI by loading it call `runCli()`, so they cannot pass with nothing run.
- The scripts' lazy loads use `await import()` or `createRequire`.
- `scripts/lib/requireNodeFloor.ts` replaces the 33 import-and-call pairs (22 scripts, 11 audit tools).

Test results, all on Node 26.15.0:

| Task | Files | Tests | Failed |
|---|---|---|---|
| 1 | 15 | 78 | 0 |
| 2 | 4 | 12 | 0 |
| 3 | 2 | 7 | 0 |

A type check of the scripts, the audit tools and the eight fixtures also passed (`tsc --noEmit`, exit 0).

## Task Commits

1. **Task 1 (tracer): guard the 15 unguarded scripts** - `ac6f5d87` (recover-sell-ladys alone), `2580be61` (the other 14 and the fixtures)
2. **Task 2: load script modules with import() or createRequire** - `484c057f`
3. **Task 3: the script Node floor as a first import** - `0127bd6d`

## Files Created/Modified

- `scripts/lib/requireNodeFloor.ts` - checks the floor on load, with each tool's refusal and exit code
- `scripts/lib/nodeFloor.ts` - header comment; `NodeFloorOptions` is exported
- 15 scripts - `runCli()` and the main guard
- `scripts/preflight.ts` - async helpers and crash handler
- `scripts/check-recordings-compared.ts`, `scripts/check-real-db-migration.ts` - the self-tests and mains are async, because one case in each loads a TypeScript module
- `scripts/forensic-db.ts`, `scripts/nac01-exact-value-check.ts`, `scripts/red-proof-bot-wiring.ts`, `scripts/red-proof-conversions.ts` - `createRequire(__filename)`
- 33 scripts and audit tools - the floor import
- 8 fixtures and `test/integration/dbUpgradeNodeFloor.test.ts`

## Decisions Made

- A program that is not in the floor's table is refused under its own name with exit code 1, so a missing row still refuses.
- `signing-census` has a table row even though it had no floor call of its own. It reaches the floor through `lib.ts`, and the row keeps its old line and exit code.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Updated the preflight row in red-proof-conversions.ts**
- **Found during:** Task 2
- **Issue:** The `preflight-imports-bot` row finds its place by the exact text of the logger `require` that this task replaced.
- **Fix:** The row's find and replace text use the new `await import()` line. The mutation is the same.
- **Files modified:** scripts/red-proof-conversions.ts
- **Verification:** The find text matches the new line in preflight.ts. The runner itself was not run (no mutation checks).
- **Committed in:** `484c057f`

---

**Total deviations:** 1 auto-fixed (1 blocking)
**Impact on plan:** None on scope. The file was already in Task 2's list.

## Issues Encountered

- The rail ledger of the Task 1 run shows 5 blocked reads of the real env file. The children's env loader tries it and the rails refuse it, as designed. The 26-01 baseline run shows 19 of the same kind.
- The plan gives eight fixtures to Task 1. Seven changed there. `dbUpgradeOldNodeChild.ts` loads `dbUpgradeChild.ts`, which now calls `runCli()`, so it needed only its Task 3 change.

## Not Run

- The self-tests of `check-real-db-migration.ts`, `forensic-db.ts` and `nac01-exact-value-check.ts`, and the two red-proof runners. Task 2 changed how they load modules, no test in the suite runs them, and the plan names none of them. They are type-checked only. `check-real-db-migration.ts` changed most: its `--preflight-rehearsal` and `--self-test` paths are now async.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 26-09 still has these CommonJS forms to convert in `scripts/`: `require.main === module`, `__filename` and `__dirname` (the `createRequire(__filename)` calls included), `require.resolve` in `db-upgrade.ts` and `forensic-db.ts`, `import fsModule = require('fs')` in `check-signing-census.ts`, and `loadSerializer` in `check-recordings-compared.ts`.
- The import smoke can load every `scripts/*.ts` file. It must still use the inert env.
- The floor reads `process.argv[1]`. A test that imitates an old Node has to set it to the tool's path, as `dbUpgradeOldNodeChild.ts` does.
- `entryEnvFirst`, `spawnSites`, `processLock` and the other suites that read scripts or fixtures were not run here. They run in the W1 gate, 26-08.
- No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
