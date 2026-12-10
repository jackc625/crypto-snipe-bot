---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 21
subsystem: testing
tags: [wave-gate, audit-register, assertion-edit, knip, depcruise, prettier, recordings]

requires:
  - phase: 25-14
    provides: dead-code deletions carrying Fixes: AUD-TX-013, AUD-ANTIRUG-014, AUD-BUY-024, AUD-BUY-026, AUD-EXIT-012
  - phase: 25-17
    provides: anti-rug registry move (081e7eb2) whose rename changed AUD-ANTIRUG-008's proven assertion text
  - phase: 25-19
    provides: CLEAN-05 behavior commit 46011787 and AUD-BUY-009's Phase 25 record
  - phase: 25-20
    provides: knip at zero, check:cycles script, the entryEnvFirst timeout and the deferred spawn-site item
provides:
  - W3 closures recorded (AUD-TX-013, AUD-ANTIRUG-014, AUD-BUY-024, AUD-BUY-026, AUD-EXIT-012; AUD-BUY-009 confirmed)
  - AUD-ANTIRUG-008 assertion edit reviewed equivalent by the wave-W3 gate
  - W3 gate GATE_FAIL=0 at 3e76550c, record gate/W3-GATE-RESULT.json with census_note
affects: [25-22, 25-23, 25-24, 25-25, 25-26]

actuals:
  tokens: 8549
  tasks: 2
  commits: 6
plan_head_before: 50b71923634d4ffd37f2b7188b603dfdf2cfe912
plan_head_after: d0641741a602325960845819fdc3bb9053e4f8a6

tech-stack:
  added: []
  patterns:
    - "Phase 25 gate-waves record assertion edits with reviewed_by \"wave-W<N> gate\" (ASSERTION_EDIT_REVIEWER_RE in tools/lib.ts)"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W3-GATE-RESULT.json
  modified:
    - .planning/audit/findings/AUD-TX-013.json
    - .planning/audit/findings/AUD-ANTIRUG-014.json
    - .planning/audit/findings/AUD-BUY-024.json
    - .planning/audit/findings/AUD-BUY-026.json
    - .planning/audit/findings/AUD-EXIT-012.json
    - .planning/audit/findings/AUD-ANTIRUG-008.json
    - test/unit/env/fixtures/loadEnvProbe.ts
    - test/unit/rails/spawnSites.test.ts
    - test/integration/fixtures/loadedModulesProbe.ts
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md
    - .planning/audit/tools/lib.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/tools/check.ts
    - .planning/audit/PROTOCOL.md

key-decisions:
  - "25-21: AUD-ANTIRUG-008's renamed assertion (detector.getRegisteredPositions -> registry.getRegisteredPositions, 081e7eb2) is equivalent: the function moved byte-identical, reads the same positionRegistry Map and the harness holds one registry instance; recorded by the wave-W3 gate (3e76550c) with all four hashes recomputed at HEAD"
  - "25-21: the assertion-edit reviewer label accepts Phase 25 gate-waves W1-W4 (operator ruling 'Extend tools; I edit'; the orchestrator, not the W3 reviewer, changed the rule in 6e990fba)"
  - "25-21: AUD-BUY-024 recorded fixed with the W3 closures (cf065a54, pairDiscovery deletion carried Fixes: AUD-BUY-024 although the plan's list missed it)"

patterns-established:
  - "Gate record census_note: object with summary, W1 census line, current line, removed_in_w3 list and a file-count note"

requirements-completed: [CLEAN-02, CLEAN-03, CLEAN-04, CLEAN-05]

coverage:
  - id: D1
    description: "W3 findings recorded fixed (phase 25) with their fix commits; AUD-BUY-009 test_id AUD-BUY-009 (AC-19, AC-54 W3 part)"
    requirement: CLEAN-02
    verification:
      - kind: other
        ref: "Task 1 <automated>: check.ts --stage triage RESULT PASS fail=0; --stage phase24 --through-wave D RESULT PASS fail=0; register node check -> VERIFY_EXIT=0"
        status: pass
    human_judgment: false
  - id: D2
    description: "AUD-ANTIRUG-008 assertion edit recorded equivalent by the wave-W3 gate; phase24 stage back to fail=0"
    requirement: CLEAN-03
    verification:
      - kind: other
        ref: "check.ts --stage phase24 --through-wave D (Task 1 verify and the gate's own step): RESULT PASS fail=0 pending=0"
        status: pass
    human_judgment: false
  - id: D3
    description: "W3 gate GATE_FAIL=0 on Node 22.16.0: suite 472 files 2644/2644 untouched, recordings 158/158, census 17/floor 17 unchanged since W1, taxonomy 0 violations, knip, check:cycles and format:check pass (AC-07, AC-10, AC-12, AC-50, AC-51, AC-52, AC-55)"
    requirement: CLEAN-04
    verification:
      - kind: other
        ref: "Task 2 <automated>: GATE_FAIL=0 line in $TEMP/gate-25-W3.log; W3-GATE-RESULT.json gate_fail 0, knip/check:cycles/format:check exit 0, census_note present -> exit 0"
        status: pass
    human_judgment: false

duration: 58min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 21: W3 closures and W3 gate Summary

**Gate-wave W3 is closed. The W3 gate passed on its first run at 3e76550c with GATE_FAIL=0: 472 files, 2644/2644, data/ untouched, recordings 158 of 158 matched, census unchanged at 17 sites with floor 17, and knip, check:cycles and format:check all green. Six W3 findings are recorded fixed. The wave-W3 gate reviewed AUD-ANTIRUG-008's renamed proven assertion as equivalent, which brings `check.ts --stage phase24` back to fail=0.**

## Performance

- **Duration:** about 58 min (ledger 2026-12-09T22:43Z to 23:41Z, across a checkpoint)
- **Started:** 2026-12-09T22:43:00Z
- **Completed:** 2026-12-09T23:41:44Z
- **Tasks:** 2 of 2 (plus hand-offs 1 to 6)
- **Files modified:** 15

## Accomplishments

- **Register (Task 1):** AUD-TX-013 (b788a777), AUD-ANTIRUG-014 (e689c7f5), AUD-BUY-024 (cf065a54), AUD-BUY-026 (8647b965) and AUD-EXIT-012 (5a4ce074) are now phase-25 `fixed` records. Each was judged by set-triage against the exact `Fixes:` line in its fix commit. AUD-BUY-009 (46011787, test_id AUD-BUY-009) was already recorded by 25-19, and re-running set-triage on it produced no byte change.
- **AUD-ANTIRUG-008 assertion edit:** recorded as `equivalent` with reviewed_by `wave-W3 gate`, and the finding stays `verified`. I recomputed the four hashes at HEAD before recording: correct `ae7e9a9d…bcbf9eb` (unchanged), proof actual `bd59ebf4…bb3d91a4`, HEAD actual `4edf715f…c6d91`. The test file has not changed since 081e7eb2.
- **W3 gate (Task 2):** every step exited 0: tsc x3, the full railed suite (verdict untouched, ledger ok), recordings compared, both mock gates, census plus floor history, commit taxonomy, both register stages, format:check, knip, check:cycles (0 violations across 124 modules) and the clean-tree check. The record is `gate/W3-GATE-RESULT.json`. It adds `census_note` (unchanged since W1, and 25-14 removed no counted site) and `w3_checks`, which hold the AC-50/AC-55 evidence: the only `behavior:` commit on the branch is 46011787 (CLEAN-05), and no branch commit touches test/realpath/recordings.

## Task Commits

1. **Hand-off 4: spawn-site rail fix:** `1f979bdf` (test)
2. **Hand-off 4: deferred item resolved:** `fedcd62e` (docs)
3. **Task 1: W3 findings fixed (with hand-offs 1, 2):** `b1426755` (docs)
4. **Orchestrator: reviewer label accepts W1-W4:** `6e990fba` (chore; operator ruling, made by the orchestrator)
5. **Hand-off 3: AUD-ANTIRUG-008 assertion edit reviewed equivalent (wave-W3 gate):** `3e76550c` (docs)
6. **Task 2: W3 gate passed:** `d0641741` (docs)

**Plan metadata:** recorded in the final docs commit.

## Files Created/Modified

- `.planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W3-GATE-RESULT.json`: the W3 gate record, with census_note and w3_checks
- `.planning/audit/findings/AUD-{TX-013,ANTIRUG-014,BUY-024,BUY-026,EXIT-012}.json`: the Phase 25 closure records
- `.planning/audit/findings/AUD-ANTIRUG-008.json`: `triage.assertion_edits[0]`
- `test/unit/env/fixtures/loadEnvProbe.ts`: refuses any module path that is not a `.ts` file under src/
- `test/unit/rails/spawnSites.test.ts`: lists loadEnvProbe in COMPUTED_REQUIRE_FILES, with its reason
- `test/integration/fixtures/loadedModulesProbe.ts`: comment correction only
- `.planning/audit/tools/{lib,set-triage,check}.ts`, `.planning/audit/PROTOCOL.md`: the reviewer label rule (orchestrator commit 6e990fba)
- `deferred-items.md`: the loadEnvProbe item is resolved

## Decisions Made

- I hold AUD-ANTIRUG-008's renamed assertion to be `equivalent`, not `stricter`. The function body moved into src/anti-rug/registry.ts byte for byte. It reads the same exported positionRegistry Map that the detector writes in registerAntiRugPosition, and the harness graph loads the one registry instance (`registerSingleton('antiRugRegistry')` refuses a second). So the assertion reads the same state through the same function.
- I wrote census_note as an object, the way W1 did, and not as a bare string: summary, W1 line, current line, an empty removed_in_w3 list, and why the scripts file count is 34 where W1 had 35 (25-09 moved the deploy script into contracts/ in W2; no site count changed).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Hand-off 4: the spawn-site rail failed on loadEnvProbe.ts (inherited from 25-15)**
- **Found during:** pre-gate (deferred by 25-20)
- **Issue:** `test/unit/env/fixtures/loadEnvProbe.ts:40` does `require(id)` on argv paths with no path check, so `spawnSites.test.ts` failed.
- **Fix:** the probe now resolves each path against the repo root and exits 2 before loading anything unless the path is a `.ts` file under src/ (the same confinement loadedModulesProbe.ts has). It is listed in COMPUTED_REQUIRE_FILES with that reason. The rail itself is unchanged.
- **Files modified:** test/unit/env/fixtures/loadEnvProbe.ts, test/unit/rails/spawnSites.test.ts, test/integration/fixtures/loadedModulesProbe.ts (comment)
- **Verification:** spawnSites 5/5 and loadEnv 5/5 when it landed; both pass in the gate's full run.
- **Committed in:** 1f979bdf (deferred-items resolved in fedcd62e)

**2. [Rule 2 - Record completeness] Hand-offs 1 and 2: AUD-BUY-024 added; AUD-BUY-009 already recorded**
- **Found during:** Task 1
- **Issue:** the plan listed four W3 findings plus AUD-BUY-009. 25-14's pairDiscovery commit cf065a54 also carries `Fixes: AUD-BUY-024`, and AUD-BUY-009's record was already written by 25-19.
- **Fix:** AUD-BUY-024 was recorded with the others. AUD-BUY-009 went through the same set-triage merge with no byte change.
- **Committed in:** b1426755

**3. [Operator ruling] The assertion-edit reviewer label accepts Phase 25 gate-waves (6e990fba)**
- **Found during:** hand-off 3
- **Issue:** set-triage.ts and check.ts accepted only `wave-[A-D] gate`, so the W3 gate's review could not be recorded truthfully. I stopped at a decision checkpoint.
- **Fix:** the operator chose "Extend tools; I edit". The ORCHESTRATOR, not this reviewer, changed `ASSERTION_EDIT_REVIEWER_RE` to `/^wave-([A-D]|W[1-4]) gate$/` (check.ts self-test 153/153). The four-hash match and the stricter-or-equivalent rule are unchanged. I did not touch the audit tools.
- **Committed in:** 6e990fba

**4. [Hand-off 3] AUD-ANTIRUG-008 assertion edit reviewed and recorded**
- **Found during:** hand-off 3 (the blocker from 25-17)
- **Fix:** I reviewed the rename as above, re-checked the hashes at HEAD after 6e990fba (they were unchanged; that commit touches no test file), and ran `set-triage --id AUD-ANTIRUG-008 --phase 24 --outcome fixed --assertion-edit`.
- **Verification:** check.ts triage PASS fail=0; phase24 through D PASS fail=0 (Task 1 verify and the gate's own step)
- **Committed in:** 3e76550c

---

**Total deviations:** 4 (1 blocking rail fix, 1 record completeness, 1 operator-ruled tool change by the orchestrator, 1 planned hand-off review)
**Impact on plan:** no production code changed. Recordings, census and the money paths are untouched.

## Issues Encountered

- **Hand-off 5 (recording differences):** none. Recordings matched 158 of 158 (differs 0, written 0), so 25-18's dropped microtask turns, 25-15's env order and 25-17's anti-rug move left no trace difference. No D-STOP-THE-LINE.
- **Hand-off 6 (entryEnvFirst timeout):** none. It passed in the full run inside its 60 s suite timeout from e48ec88b (slowest case 7.0 s, then 3.2 s and 1.6 s).
- knip prints one configuration hint (`src/main.ts Remove redundant pattern from knip.json → entry`). It does not fail the run, exit is 0, and 25-20 kept the redundant pattern on purpose (its decision record says so). Not a gate problem.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- W3 is gated; W4 (25-22 to 25-26) may start. The STATE blocker from 25-17 (phase24 fail=1 on AUD-ANTIRUG-008) is resolved.
- The gate still runs on Node 22.16.0. From 25-24 on it takes the v26.14.0 node dir.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: gate/W3-GATE-RESULT.json, 25-21-SUMMARY.md
- FOUND commits: 1f979bdf, fedcd62e, b1426755, 6e990fba, 3e76550c, d0641741
