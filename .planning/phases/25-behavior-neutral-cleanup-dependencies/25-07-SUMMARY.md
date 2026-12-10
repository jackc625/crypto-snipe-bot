---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 07
subsystem: scripts
tags: [signing-census, d-07, legacy-scripts, audit-register, od-70, aud-scripts-001]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 Phase 25 closure record (set-triage --phase 25, d120.ts judgePhase25Fix)"
provides:
  - "scripts/addLiquidity.ts and scripts/deploySepoliaTest.ts deleted (D-07), with their triage test AUD-SCRIPTS-001.test.ts"
  - "Signing census: 17 transaction-signing sites (locked 15, unlocked 2), floor 17; floor history passes (3653e509 names AUD-SCRIPTS-001 and AUD-SCRIPTS-002)"
  - "signing-sites.json removed_after_audit[] {id, file, enclosing, api, removed_in, ruling, finding} for SIG-001..SIG-011"
  - "OD-70 / proposed SCRIPTS-03 record D-07; the card stays open for recover-sell-ladys.ts (Phase 29)"
  - "AUD-SCRIPTS-001 recorded fixed (phase 25, fix_commit 3653e509)"
affects: [25-08, 25-09, 29]

actuals:
  tokens: 7400
  tasks: 2
  commits: 2
plan_head_before: f8fc702ec994ddb4690072115e65b6ad6900897f
plan_head_after: dea2c1082407d85c56e0d7973fcc3f7ff3f6d772

tech-stack:
  added: []
  patterns:
    - "Census row removal keeps the exception file's layout: text-level block removal, not a JSON re-serialize (JSON.stringify reflows the inline decision_ref arrays and the empty dead array)"

key-files:
  created: []
  modified:
    - scripts/signing-census-exceptions.json
    - README.md
    - docs/ARCHITECTURE.md
    - .planning/audit/census/signing-sites.json
    - .planning/audit/decisions/OD-70.json
    - .planning/audit/decisions/proposed/SCRIPTS-03.json
    - .planning/audit/findings/AUD-SCRIPTS-001.json
  deleted:
    - scripts/addLiquidity.ts
    - scripts/deploySepoliaTest.ts
    - test/realpath/triage/AUD-SCRIPTS-001.test.ts

key-decisions:
  - "AUD-SCRIPTS-001 recorded fixed in 25-07, not left for 25-08: once its test was deleted, its confirmed triage record failed check.ts --stage partial (the plan expected that only at --stage triage). Same set-triage command 25-08 runs; a same-outcome re-run merges, so 25-08's step still runs"
  - "docs/ARCHITECTURE.md: the src/ tree's 'scripts/' line removed rather than reworded; src/scripts/ does not exist and the line only named the two deleted scripts"
  - "README.md FakeToken line now names its real user (test/fork/phase24/forkKit.ts deploys it) instead of the deleted Sepolia bootstrap"

patterns-established:
  - "removed_after_audit[] in signing-sites.json: one entry per audited SIG id that a later ruling removed, with the removing commit"

requirements-completed: [HYG-01]

coverage:
  - id: D1
    description: "The two legacy scripts and their triage test are gone; no path reference to them remains in src, scripts, test, package.json, README.md or docs (D-07)"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "Task 1 <automated>: test ! -e on both scripts; git grep path pattern over src scripts test package.json README.md docs -> 0 hits"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-SCRIPTS-002.test.ts (2/2 pass after the deletion; it pins the legacy scripts only while they exist)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Signing census 17 sites (locked 15, unlocked 2), floor 17, 0 problems; floor drop 24 -> 17 named by AUD-SCRIPTS-001 / AUD-SCRIPTS-002 (AC-52)"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "npm run check:census -> '17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17 ... 0 problem(s)'"
        status: pass
      - kind: other
        ref: "check-signing-census.ts --check-floor-history -> 12 commits, ...3653e5096b6c:17; 0 problem(s)"
        status: pass
    human_judgment: false
  - id: D3
    description: "OD-70 / SCRIPTS-03 record D-07 and stay open for recover-sell-ladys.ts; signing-sites.json names SIG-001..SIG-011 as removed; AUD-SCRIPTS-001 fixed"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "Task 2 <automated>: check.ts --stage partial PASS (fail 0, pending 0); render.ts to a temp dir exit 0; node assertion on OD-70 and removed_after_audit exit 0"
        status: pass
      - kind: other
        ref: "check.ts --stage triage -> RESULT PASS stage=triage fail=0 pending=0 warn=0"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 07: Delete the legacy signing scripts (D-07) Summary

**scripts/addLiquidity.ts and scripts/deploySepoliaTest.ts deleted with their 10 unlocked signing sites; census now 17 sites (locked 15, unlocked 2) at floor 17, OD-70 records D-07, and AUD-SCRIPTS-001 is recorded fixed at 3653e509**

## Performance

- **Duration:** 7 min
- **Started:** 2026-12-09T08:11:40Z
- **Completed:** 2026-12-09T08:18:17Z
- **Tasks:** 2
- **Files modified:** 10 (3 deleted, 7 modified)

## Accomplishments

- D-07 carried out. The two scripts could only load from stale, gitignored build output. If loaded, they would sign with the bot's PRIVATE_KEY on ALCHEMY_URL. Both are deleted, along with AUD-SCRIPTS-001.test.ts, which tested only them.
- The census exception file loses 6 unlocked rows (counts sum 10) and 1 excluded row, and the floor drops from 24 to 17. The 2 unlocked rows left are both recover-sell-ladys.ts (Phase 29).
- The commit body names every removed site: SIG-001..SIG-005 (addLiquidity: mint, deposit, approve x2, addLiquidity), SIG-007..SIG-011 (deploySepoliaTest: ContractFactory.deploy x4, createPair) and the excluded view call SIG-006 (getPair). The body ends `Fixes: AUD-SCRIPTS-001`.
- OD-70 and proposed/SCRIPTS-03 record the D-07 ruling and stay `open` / `decided: null` for recover-sell-ladys.ts.
- signing-sites.json gains `removed_after_audit` (SIG-001..SIG-011, removed_in 3653e509, ruling D-07, finding AUD-SCRIPTS-001).

## Task Commits

1. **Task 1 (tracer): delete the two scripts, their triage test and census rows; floor 24 to 17**: `3653e509` (chore)
2. **Task 2: record D-07 on OD-70 / SCRIPTS-03, name the removed sites, record AUD-SCRIPTS-001 fixed**: `dea2c108` (docs)

Tracer gate: interactive run, `end-of-phase`, automated-only verify. It was re-run after the Task 1 commit (the floor history needs the commit) and passed, so the plan continued to Task 2.

## Files Created/Modified

- `scripts/addLiquidity.ts`, `scripts/deploySepoliaTest.ts`: deleted (D-07)
- `test/realpath/triage/AUD-SCRIPTS-001.test.ts`: deleted (it tested only the two scripts)
- `scripts/signing-census-exceptions.json`: floor 17; the seven rows for the two files removed
- `README.md`: the scripts/ line no longer presents the two scripts; the FakeToken line names the fork tests as its user
- `docs/ARCHITECTURE.md`: the nonexistent `src/scripts/` line that named the two scripts removed
- `.planning/audit/census/signing-sites.json`: `removed_after_audit[]`
- `.planning/audit/decisions/OD-70.json`, `.planning/audit/decisions/proposed/SCRIPTS-03.json`: `default` and `needed_by` record D-07
- `.planning/audit/findings/AUD-SCRIPTS-001.json`: status fixed, triage `{outcome fixed, phase "25", note, fix_commit 3653e509...}`

## Decisions Made

See key-decisions in the frontmatter. In short:
- AUD-SCRIPTS-001 was recorded fixed here instead of in 25-08, because the deletion broke `check.ts --stage partial` (see Deviations).
- The ARCHITECTURE.md line was removed, not reworded, because `src/scripts/` does not exist.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] AUD-SCRIPTS-001 recorded fixed in 25-07 so `check.ts --stage partial` passes**
- **Found during:** Task 2 (verify)
- **Issue:** The plan expected `check.ts --stage partial` to exit 0, with AUD-SCRIPTS-001 showing PENDING until 25-08. It actually exited 1 with 2 FAILs on AUD-SCRIPTS-001. Its confirmed triage record names `test_id AUD-SCRIPTS-001`, and partial checks the triage evidence zone just as `--stage triage` does. Task 1's deletion of that test caused it. The plan's note anticipated this failure only under `--stage triage`.
- **Fix:** Ran the exact command 25-08 Task 1 specifies: `set-triage.ts --id AUD-SCRIPTS-001 --phase 25 --outcome fixed --fix-commit 3653e5096b6c726894679bd882d7106bd7df9d5b --note "..."`. judgePhase25Fix accepted the commit. set-triage merges a same-outcome re-run (set-triage.ts:230), so 25-08's call still runs and its verify still passes. 25-08 can overwrite the note.
- **Files modified:** .planning/audit/findings/AUD-SCRIPTS-001.json
- **Verification:** `check.ts --stage partial` and `--stage triage` both `RESULT PASS fail=0 pending=0 warn=0`
- **Committed in:** dea2c108

**2. [Rule 1 - Stale doc] README FakeToken line**
- **Found during:** Task 1
- **Issue:** README.md:457 said FakeToken.sol is "used for Sepolia bootstrap". That bootstrap was the two deleted scripts. FakeToken's live user is test/fork/phase24/forkKit.ts.
- **Fix:** The line now names the fork tests.
- **Files modified:** README.md
- **Committed in:** 3653e509

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 stale doc)
**Impact on plan:** No scope added beyond D-07. For 25-08, AUD-SCRIPTS-001 is already fixed when its Task 1 runs; the set-triage call is idempotent.

## Issues Encountered

- The first attempt at the census edit used `JSON.stringify`, which reflowed untouched rows (the inline `decision_ref` arrays, the empty `dead` array). I reverted it and removed the rows at text level, so the diff now shows only the floor change and the removed blocks.
- Left as is: docs/ARCHITECTURE.md:135 still lists `UniswapV2Factory` among `contracts/` fixtures, which was already stale before this plan. That section belongs to the contracts relocation (25-09), so I did not change it.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- Ready for 25-08 (W1 gate). For the gate record: the census is 17/floor 17, and AUD-SCRIPTS-001 is already fixed at 3653e509.
- 25-09 (relocation) can now remove the root `artifacts/` with no script importing from it.

## Self-Check: PASSED

- 3653e509 and dea2c108 are ancestors of HEAD
- scripts/addLiquidity.ts, scripts/deploySepoliaTest.ts and test/realpath/triage/AUD-SCRIPTS-001.test.ts are absent
- Task 1 and Task 2 `<automated>` verifies exit 0, and every acceptance criterion passes

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
