---
phase: 27-domain-restructure-runtime-seams
plan: 09
subsystem: testing
tags: [wave-gate, restructure, vitest, knip, prettier, d-37]

requires:
  - phase: 27-domain-restructure-runtime-seams
    provides: "27-01 to 27-08: tools, placement and the foundation-domain moves and splits that this gate proves behavior-neutral"
provides:
  - "W1-GATE-RESULT.json: Wave 1 full gate, gate_fail 0 at 7c34d47c"
  - "27-VALIDATION.md Wave 1 rows green, wave_0_complete true"
  - "Five 27-09 fix commits for references the per-commit runs could not see (D-02)"
affects: [27-10, 27-14, 27-15]

actuals:
  tokens: 8200
  tasks: 2
  commits: 7
plan_head_before: a19e16abf89dc3bc7a1f1fc81633475e3f57e8c5
plan_head_after: 5536bf4f6272a71cfed8d1728e55356ae4140e38

tech-stack:
  added: []
  patterns:
    - "D-37 grouping applied to envSentinel: a parser table is read from the parser group's one declaring member"
    - "A split surface does not re-export a type nothing imports (knip); the declaration stays exported where it is used"

key-files:
  created:
    - .planning/phases/27-domain-restructure-runtime-seams/W1-GATE-RESULT.json
  modified:
    - .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md
    - test/integration/dbUpgradeNodeFloor.test.ts
    - test/unit/rails/envSentinel.test.ts
    - test/helpers/sourceGraph.ts
    - src/config/envNumber.ts
    - src/infra/providers/index.ts
    - src/submission/mev/flashbots.ts

key-decisions:
  - "W1 gate: three full runs, each after a fix commit (D-02). Run 1 failed 3 tests and knip, run 2 failed only format:check on this plan's own edit, and run 3 passed"
  - "envSentinel's scrub-coverage reader gets the D-37 test-only grouping (the same as envMatrix and envNumberScan in 27-07), with no assertion or error-text change"
  - "The type re-exports CrossKeyRule, WsSubscriberState and HeadWaitEnd, which the splits added to their surfaces and nothing imports, are dropped in a split(27-09) commit the judge accepts. The change is type-only"

patterns-established:
  - "The full suite surfaces missed references from the per-commit-scoped runs: a folder-prefix path (src/env/) and a declaring-module lookup (D-37)"

requirements-completed: [STRUCT-01, STRUCT-03]

coverage:
  - id: D1
    description: "Wave 1 moves and splits proven behavior-neutral by one passing full gate (suite, 158 recordings, invariant tests, census, commits, smoke, judge, deps, format, knip, cycles)"
    requirement: STRUCT-03
    verification:
      - kind: integration
        ref: "bash .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh W1 $TEMP/27-W1 -> GATE_FAIL=0 (W1-GATE-RESULT.json gate_fail 0, head 7c34d47c)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Wave 1 validation map rows marked green, File Exists set for the size tool, judge and deps wrapper, wave_0_complete true"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "grep -q 'wave_0_complete: true' 27-VALIDATION.md && grep -qE '^\\| 27-09-T1 .*✅ green' 27-VALIDATION.md; 26 rows green (>= 20)"
        status: pass
    human_judgment: false

duration: 58min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 09: W1 Full Gate Summary

**Wave 1 passed the full gate at 7c34d47c: 2709/2709 tests, 158/158 recordings matched, census 17 sites with floor 17, and every check including knip and format. It took three runs. Runs 1 and 2 found five problems the per-commit runs could not see: three missed references, three unused type re-exports and a formatting slip. Each was fixed in its own commit, and none changed behavior.**

## Performance

- **Duration:** 58 min (this continuation; the earlier attempt was stopped by the host, see below)
- **Started:** 2026-12-17T01:26:09Z
- **Completed:** 2026-12-17T02:24:36Z
- **Tasks:** 2
- **Files modified:** 8

## Gate result (run 3, the recorded one)

| Item | Value |
|------|-------|
| HEAD | `7c34d47cf4cbac81ada283ab4a8f29b4276ac16c` |
| Node | v26.15.0 |
| Run time | 2026-12-17T02:06:05Z to 02:24:06Z (18 min) |
| Suite | 479 files, 2709 tests, 2709 passed, 0 failed, 0 skipped |
| Recordings | tracked 158, compared 158: match 158, differs 0, absent 0, error 0 |
| Invariant tests | 7 baseline files (37 tests, measured at f7d80539), 0 with a problem |
| Census | `check-signing-census: 17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 53 by census; message-signing 1; files src 126, scripts 43; 0 problem(s)` |
| Floor history | 0 problems |
| check:commits / judge | pass / `check-restructure-commit --phase 27` pass |
| check:smoke | 43 of 43 entries |
| check.ts triage / phase24 through D | PASS / PASS |
| check:deps | 169 modules, 563 dependencies, 0 violations |
| format, knip, cycles | pass, pass, pass |
| Size steps | not run (W4 and W4R only, by design) |
| Tree clean | yes |
| Schema | `CURRENT_SCHEMA_VERSION = 18`, unchanged |

## Accomplishments

- Committed the W1 gate record with gate_fail 0. The recordings and the import smoke at this gate cover the order-blind split check's blind spot (SPEC R2 ordering): no recording differs.
- Fixed the five problems the full gate found, each in its own commit of the right type. The restructure judge passes all five (`--plan 27-09`: 5 judged, 0 failed).
- Marked the validation map for Wave 1.

## Task Commits

1. **Task 1: run the W1 gate and commit its record**
   - `a9eac74e` test(27-09): follow the env loaders' move in the db-upgrade Node floor test's ran-before-refusal filter
   - `a153ae43` test(27-09): read the env sentinel's parser tables from the parser group, not one module (D-37)
   - `811ba7a8` test(27-09): keep the source-graph moduleGroup helper file-local (knip unused export)
   - `5f5a3bd8` split(27-09): drop the three type re-exports the 27-07/27-08 splits added to their surfaces and nothing imports
   - `7c34d47c` style(27-09): wrap the env sentinel's parser-group ambiguity throw the way prettier does
   - `6d6e140d` docs(27-09): W1 gate record
2. **Task 2: mark the Wave 1 rows of the validation map**: `5536bf4f` docs(27-09): validation map after the W1 gate

## Files Created/Modified

- `.planning/phases/27-domain-restructure-runtime-seams/W1-GATE-RESULT.json`: the gate record (copy of `$TEMP/27-W1/GATE-RESULT.json`)
- `.planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md`: 26 task rows green, 3 File Exists cells, wave_0_complete true
- `test/integration/dbUpgradeNodeFloor.test.ts`: the ran-before-refusal filter names the three moved env loader files
- `test/unit/rails/envSentinel.test.ts`: the parser-table reader takes the parser group (D-37)
- `test/helpers/sourceGraph.ts`: `moduleGroup` no longer exported
- `src/config/envNumber.ts`, `src/infra/providers/index.ts`, `src/submission/mev/flashbots.ts`: one unused type re-export removed from each

## Decisions Made

- I treated every failure as a missed reference or tooling finding, never as a behavior change. The evidence: all 158 recordings matched in every run, the invariant tests passed, and the edits are test-only or type-only.
- I used `split(27-09)` for the re-export removal. That puts it under the split rule, which is stricter than an untyped commit: the statement and comment multisets must stay unchanged, and they did.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Folder-prefix path missed by move(27-06)**
- **Found during:** Task 1, gate run 1
- **Issue:** `dbUpgradeNodeFloor.test.ts` filtered its "modules that ran before the refusal" with `startsWith('src/env/')`. Move 53a55d22 took the three env loaders to `src/config/` and rewrote this file's file literals, but not this folder prefix. As a result `src/config/loadEnv.ts` and `src/config/loadLegacyLogOrder.ts` counted as unexpected modules.
- **Fix:** the filter now names the three moved files, exactly the old contents of `src/env/`. No assertion changes.
- **Verification:** the file alone, 2/2.
- **Committed in:** `a9eac74e`

**2. [Rule 3 - Blocking] D-37 declaring-module lookup in envSentinel**
- **Found during:** Task 1, gate run 1
- **Issue:** the two scrub-coverage tests read `CHAIN_ENV_NUMBER_SPECS` from the one module declaring `ENV_NUMBER_SPECS` (`config/envSpecs.ts`). Split 14f3fc8f put that table in `config/chainEnvSpecs.ts`. 27-07 applied D-37 to envMatrix and envNumberScan but did not reach this test.
- **Fix:** `parserTableKeys(files, group)` reads each table from the one member of the parser group that declares it (`moduleGroupExporting` over src/). The planted self-test keeps a group of one. No assertion or error-text changes.
- **Verification:** the file alone, 11/11. That is the same 11 tests; 9 passed in run 1.
- **Committed in:** `a153ae43`, plus the prettier wrap `7c34d47c` (gate run 2 found it)

**3. [Rule 3 - Blocking] knip: unused exports introduced by 27-07/27-08**
- **Found during:** Task 1, gate run 1
- **Issue:** knip flagged `moduleGroup` (test helper, exported in 27-07's D-37 commit, used only in its own file). It also flagged the type re-exports `CrossKeyRule` (envNumber surface, split 14f3fc8f), `WsSubscriberState` (providers surface, e4cce80a) and `HeadWaitEnd` (flashbots surface, 55682378). Before each split those types were declared and used in one file. After it, the surface re-export had no importer.
- **Fix:** the `export` keyword is dropped from `moduleGroup` (`811ba7a8`, test), and the three type re-exports are removed (`5f5a3bd8`, split; the judge passes it). The declarations stay exported in the fragments that use them.
- **Verification:** `npm run knip` 0, `npm run typecheck` 0, judge PASS.

**4. [Rule 1 - Bug, own edit] format:check on the envSentinel fix**
- **Found during:** Task 1, gate run 2 (every other step passed)
- **Fix:** prettier `--write`; the diff is one line wrap with no token change. Committed as `7c34d47c`.

---

**Total deviations:** 4 auto-fixed (3 blocking missed references or tooling findings from earlier plans, 1 formatting slip in my own fix)
**Impact on plan:** none of them changed behavior. All 158 recordings and the invariant tests were equal in every run. The fixes cost two extra full gate runs, each made only after a fix commit (D-02).

## Issues Encountered

- **Host memory stop (earlier attempt):** the host stopped the first executor for low memory partway into the full suite. node --version and typecheck had passed. There was no suite result, no GATE-RESULT.json and no commit, and HEAD stayed at a19e16ab. The operator closed other projects' test runs and answered on 2026-12-16: "I closed them, re-run". The orchestrator confirmed about 8.9 GB of 15.8 GB free with no other test runners. This continuation moved the stopped run's outdir aside to `$TEMP/27-W1-memstop-1` and re-ran the gate. No further memory stop happened.
- **Gate runs:**
  - Run 1, at a19e16ab: GATE_FAIL=1. The suite had 3 failures in 2 files, and knip failed.
  - Run 2, at 5f5a3bd8: GATE_FAIL=1 on format:check only.
  - Run 3, at 7c34d47c: GATE_FAIL=0.
  - The failed runs' outputs are kept at `$TEMP/27-W1-run1-fail` and `$TEMP/27-W1-run2-format`.
- I did not run `red-proof-conversions.ts --check-manifest` because it is not a gate step. The 17 pre-existing failing rows (Phase 29 HYG-03) are not re-measured here.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Wave 1 is closed and 27-10 (Wave 2: exit, anti-rug and the remaining domains) can start.
- Expect more of the same at the W2 gate. Per-commit runs cover only the changed code's own tests, so folder-prefix paths, D-37 single-module lookups and surface re-exports nothing imports only show up in the full suite, knip and format. Running `npm run knip` and `npm run format:check` on each split commit would catch the last two earlier.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*

## Self-Check: PASSED

All key files exist; all seven 27-09 commits are ancestors of HEAD; the plan verification (`grep -x GATE_FAIL=0 $TEMP/27-W1.log` and the record check) and both task verifies pass.
