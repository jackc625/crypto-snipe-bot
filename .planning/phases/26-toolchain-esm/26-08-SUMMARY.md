---
phase: 26-toolchain-esm
plan: 08
subsystem: testing
tags: [wave-gate, vitest-5, count-diff, knip, audit-ledger, fork-count]

requires:
  - phase: 26-toolchain-esm
    provides: "the Vitest 4 counts and Vitest 5 (26-01); the CommonJS tree ready for the module switch (26-02 to 26-07)"
provides:
  - "The Phase 26 wave gate script, for W1 and W2"
  - "A passing W1 gate on Node 26.15.0 and Vitest 5.1.2, at 743b8a15"
  - "Vitest 4 and 5 counts per project and file, with a cause for each difference, committed before type: module"
  - "The static fork count: 66 cases in 19 files"
affects: [26-09, 26-10, 26-12, 26-16]

actuals:
  tokens: 21664
  tasks: 2
  commits: 4
plan_head_before: 5efb4ddb7009e8959d9b1c1cd1cee3d8879ed179
plan_head_after: 28cf92c2bd0de0fb59c82c263fa732d70e7cda54

tech-stack:
  added: []
  patterns:
    - "A child fixture that a test starts by path is listed by name in knip.json"
    - "Deleting or renaming a file added after the audit base also removes its row under .planning/audit/ledger"

key-files:
  created:
    - .planning/phases/26-toolchain-esm/gate/wave-gate.sh
  modified:
    - .planning/phases/26-toolchain-esm/26-VITEST-COUNT-DIFF.json
    - knip.json
    - .planning/audit/ledger/TESTI.json

key-decisions:
  - "The audit ledger row of the deleted moduleScopeDb.cjs was removed, not renamed: the .ts file does not exist at the commit the row names as audited"

patterns-established:
  - "The quick gate steps run once before the long gate, so a cheap failure does not cost a suite run"

requirements-completed: [TOOL-01]

coverage:
  - id: D1
    description: "The W1 gate passes on the CommonJS tree: suite, recordings, mock gates, census, commits, register, format, knip, cycles"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "bash .planning/phases/26-toolchain-esm/gate/wave-gate.sh W1 at 743b8a15: GATE_FAIL=0"
        status: pass
    human_judgment: false
  - id: D2
    description: "No test was lost in the runner upgrade: every file has both counts and each of the three differences names its commit"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "comparison script over the gate's vitest.json and the committed Vitest 4 counts: 0 files missing, empty, failed or without a suite; 3 differences, 3 causes"
        status: pass
    human_judgment: false
  - id: D3
    description: "The fork cases are counted from the source and match the last operator run"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "vitest list --project fork --static-parse --json: 56 call sites in 19 files, 66 cases expanded, against 65 passed plus 1 skip"
        status: pass
    human_judgment: false

duration: 27min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 08: W1 Gate and Vitest Count Diff Summary

**The first full Vitest 5 run passes 2,700 tests in 477 files with all 158 recordings equal, and the three files whose counts differ from Vitest 4 each trace to a Phase 26 commit**

## Performance

- **Duration:** 27 min
- **Started:** 2026-12-14T22:55Z
- **Completed:** 2026-12-14T23:22Z
- **Tasks:** 2
- **Files modified:** 4

## The W1 gate

Passing run: commit `743b8a157ad5bf62112753d6ae43b8b7d3a1e620`, Node v26.15.0, output in `%TEMP%\26-W1` and `%TEMP%\26-W1.log`, last line `GATE_FAIL=0`.

| Step | Exit | Result |
|---|---|---|
| `node --version` | 0 | v26.15.0 |
| `tsc` on `tsconfig.json` | 0 | |
| `tsc` on `dashboard/tsconfig.json` | 0 | |
| Full railed suite | 0 | 2,700 passed, 0 failed, 0 skipped; 513 s; verdict `untouched`, ledger ok, run `vpu-20261214T231114-5308-c0172a` |
| Recordings compared | 0 | 158 of 158 match |
| Real-path mock gate | 0 | 0 violations |
| `vi.mock` path gate | 0 | 654 calls, 0 violations |
| Signing census | 0 | 17 sites, floor 17, 0 problems |
| Census floor history | 0 | 0 problems |
| Commit taxonomy | 0 | |
| `check.ts --stage triage` | 0 | `RESULT PASS` |
| `check.ts --stage phase24` | not run | W2 only |
| `format:check` | 0 | |
| `knip` | 0 | |
| `check:cycles` | 0 | |
| Code folders clean | 0 | |

The census is the same as at the Phase 25 W4 gate (17 sites, floor 17).

### Two gate runs

1. At `4996a665`: `GATE_FAIL=1`. The suite passed with the same counts and every other step passed. `check.ts --stage triage` failed on one audit ledger row (see Deviations).
2. At `743b8a15`: `GATE_FAIL=0`. The fixed step had passed on its own first.

The first run's output is in `%TEMP%\26-W1-run1`.

### Rails and fork order (AC-05)

- The rail ledger has one worker start per test file: unit 138, integration 37, real-path 302. Telegram and non-loopback connections allowed: 0.
- Vitest 5 resolves the fork project to one worker, and the other three to 11. This was read from the resolved config and the pool code. The fork project was not run.

## Vitest 5 against Vitest 4

| Project | Files, v4 | Files, v5 | Tests, v4 | Tests, v5 |
|---|---|---|---|---|
| unit | 137 | 138 | 1,331 | 1,342 |
| integration | 37 | 37 | 287 | 287 |
| realpath | 302 | 302 | 1,071 | 1,071 |
| **Total** | **476** | **477** | **2,689** | **2,700** |

Everything passed on both, with no skips. No file is missing, empty or without a suite.

| File | v4 | v5 | Cause |
|---|---|---|---|
| `test/unit/botNodeFloor.test.ts` | - | 5 | New file for the bot's Node floor, `89e43e4a` (26-03) |
| `test/unit/rails/childRails.test.ts` | 28 | 35 | Seven new refusal cases for the child spawner, `9e52e42e` (26-04) |
| `test/unit/guards/tsconfigCasing.test.ts` | 3 | 2 | The case for `tsconfig.bot.json` went with that file, `8bdefcc6` (26-07) |

The 50 title changes (42, 6 and 2 in `singleton`, `identity` and `sameBlock`) are recorded from the research, which compared both versions on the same sources. They were not measured again, because the baseline's full report is no longer on disk.

## Fork count

56 call sites in 19 files, 66 cases after expansion. The last operator run had 65 passed and 1 labelled skip, also 66.

| File | Expansion |
|---|---|
| `antiRugDetector` | 1 test over 5 modes |
| `honeypotChecker` | 1 test over 4 modes |
| `realLaunchReplay` | 1 test over 3 fixture files |
| `phase24/ufv09-price-probe` | 1 test over 2 fixture files |

## Tests that had not run since their inputs changed

All passed in both gate runs.

| File | Tests | Input changed in |
|---|---|---|
| `test/unit/api/antiRug.test.ts` | 15 | 26-05 |
| `test/realpath/buyShutdownDrain.test.ts` | 1 | 26-06 |
| `test/integration/wsReconnect.test.ts` | 9 | 26-07 |
| `test/realpath/env/envMatrix.test.ts` | 137 | 26-07 |
| `test/unit/env/entryEnvFirst.test.ts` | 6 | 26-02 to 26-04 |
| `test/unit/rails/spawnSites.test.ts` | 5 | 26-02 to 26-04 |
| `test/integration/processLock.test.ts` | 8 | 26-02 to 26-04 |

The changed Telegram mocks are in `test/realpath/harness/setup.ts`, which runs before every real-path test. All 302 real-path files passed.

## Task Commits

1. **Task 1 (tracer): the W1 gate** - `9d1b026d` (the script), `4996a665` (knip entries), `743b8a15` (audit ledger row)
2. **Task 2: complete the count diff** - `28cf92c2`

## Files Created/Modified

- `.planning/phases/26-toolchain-esm/gate/wave-gate.sh` - the gate
- `.planning/phases/26-toolchain-esm/26-VITEST-COUNT-DIFF.json` - Vitest 5 counts, differences, title changes and the fork count
- `knip.json` - three child fixtures
- `.planning/audit/ledger/TESTI.json` - one row removed

## Decisions Made

The ledger row was removed instead of renamed. Both pass the check, but a renamed row would claim that `moduleScopeDb.ts` was audited at a commit where it does not exist.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] knip reported three fixtures from 26-04 as unused**
- **Found during:** Task 1, in a quick run of the short steps before the gate
- **Issue:** `resolveDbPathChild.ts`, `dbPathAnchorChild.ts` and `ledgerRunChild.ts` are started by path, and `knip.json` lists such files by name. 26-04 did not add them.
- **Fix:** Added to the existing entry patterns.
- **Verification:** knip exits 0
- **Committed in:** `4996a665`

**2. [Rule 3 - Blocking] The audit register had a row for a deleted file**
- **Found during:** Task 1, first gate run
- **Issue:** 26-04 (`de5b754b`) replaced `moduleScopeDb.cjs` with a `.ts` file. The probe was added after the audit base, and the protocol allows a row for such a file only while it exists at HEAD.
- **Fix:** The row is gone. It recorded no finding, and its review stays in git history.
- **Verification:** `check.ts --stage triage` passed alone, then in the second gate run
- **Committed in:** `743b8a15`

**3. The short gate steps ran once before the gate**
- Commit taxonomy, format, knip, cycles, census and the 26-05 type check over `src/`, `test/` and `scripts/` (0 errors). Finding the knip failure there saved a gate run.

**4. The fork count has a fourth expansion**
- The plan names three. `ufv09-price-probe` also has a test in a loop over two files. Without it the count is 65, not 66.

**Total deviations:** 2 auto-fixed (both blocking), 2 small additions.
**Impact on plan:** None on scope. No test, assertion, recording, census floor or proof record changed.

## Issues Encountered

- The suite log shows "getBlockNumber is not a function" from stub providers in `gasMultiplier.test.ts`, as 26-05 and 26-07 recorded.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The count diff is committed and `package.json` still says `"type": "commonjs"`, so 26-09 can make the switch (AC-07).
- **For 26-10:** `duplicateLoadProbe.cjs` also has a row in `.planning/audit/ledger/TESTI.json`. When it becomes a `.ts` file, remove that row in the same commit, or `check.ts --stage triage` fails at W2.
- **For any plan that adds a child fixture outside `test/rails/probes/`:** add its name to `knip.json`.
- **For 26-12:** the gate type-checks `src/` and the dashboard only. `test/` and `scripts/` are covered once `npm run typecheck` replaces that loop.
- **For 26-16:** the fork run should show 19 files and 66 cases.
- `.planning/audit/AUDIT-FINDINGS.md` is a rendered view and still lists the removed row. It was already behind the register (OD-78, for one, is missing), so it was not rendered here.
- TOOL-01 stays open until 26-12 and 26-16 finish.
- No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
