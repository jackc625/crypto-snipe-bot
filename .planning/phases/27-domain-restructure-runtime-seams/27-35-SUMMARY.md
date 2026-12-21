---
phase: 27-domain-restructure-runtime-seams
plan: 35
subsystem: testing
status: complete
tags: [fork-suite, ac-50, ac-51, validation-sign-off, nyquist, verify-prod-untouched, operator-run, phase-close]

requires:
  - phase: 27-34
    provides: "the final code (last code commit 6fd2a1f6) and the W4R gate, GATE_FAIL=0 at abf54431"
  - phase: 27-18
    provides: "test/rails/initSetup.ts in the fork project's setupFiles"
  - phase: 26-16
    provides: "the wrapped fork command (verify-prod-untouched --redact-fork-url) and the run it is compared with"
provides:
  - "27-FORK-RESULTS.json: the operator's fork run of 2026-12-20 on final code commit 6fd2a1f6: 65 passed, 1 skipped, 0 failed (66 = the static count), verdict untouched (AC-50)"
  - "27-VALIDATION.md: status validated, nyquist_compliant true, every row green, the four manual-only results recorded"
affects: [27-verification, 28, 32]

actuals:
  tokens: 5788
  tasks: 3
  commits: 2
plan_head_before: cf1d2fd0671b12bc4cd41237c883e3a6a6ba2a97
plan_head_after: f36c298b5629907ab5fea996b05097ee4bc98613

tech-stack:
  added: []
  patterns:
    - "The operator runs the fork suite through verify-prod-untouched --redact-fork-url; a bare npm run test:fork prints no untouched verdict"

key-files:
  created:
    - .planning/phases/27-domain-restructure-runtime-seams/27-FORK-RESULTS.json
  modified:
    - .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md

key-decisions:
  - "The one skip is recorded as matched by count, not read from the output: the pasted lines say only '1 skipped', and the static count names the honeypotChecker V3 fixture (Phase 28, AUD-TESTI-021) as the one expected skip"
  - "The validation sign-off rests on the SUMMARYs, the gate records and the fork run; no test or gate was re-run for it (D-02)"

patterns-established: []

requirements-completed: [STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04, STRUCT-05, STRUCT-06, QUAL-04, QUAL-05]

coverage:
  - id: D1
    description: "The operator's fork run passes on the phase's final code commit, after all break-ups and the D-13 fixes, with data/ untouched (AC-50)"
    verification:
      - kind: manual_procedural
        ref: "operator run 2026-12-20: node scripts/verify-prod-untouched.ts --redact-fork-url -- npm run test:fork; 19 files passed, 65 passed + 1 skipped = 66; verdict untouched (run vpu-20261220T155140-21044-ac4b3f)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The zero-tests guard of the fork runner is unchanged since the phase base, and this run executed 54 node-talking tests (AC-51)"
    verification:
      - kind: other
        ref: "git log --format=%h 73deafb9..HEAD -- scripts/run-fork-suite.ts (empty, 69bd22e9); run line 'fork run: executed 54 node-talking tests'"
        status: pass
    human_judgment: false
  - id: D3
    description: "27-VALIDATION.md signed off from records: validated, nyquist_compliant, every row green, the manual-only results filled in"
    verification:
      - kind: other
        ref: "the plan's Task 3 verify (27-FORK-RESULTS.json failed 0, passed > 0, data_untouched true; grep 'nyquist_compliant: true' 27-VALIDATION.md), exit 0"
        status: pass
    human_judgment: false

duration: "about 3 min (Task 1) + 11 min 49 s (operator run) + the continuation (start not recorded)"
completed: 2026-12-20
---

# Phase 27 Plan 35: Operator Fork Run and Validation Sign-Off Summary

**The operator's fork suite passed on the restructured bot's final code commit `6fd2a1f6` (65 passed, 1 skipped, 0 failed, which is the static count of 66; data/ untouched), and 27-VALIDATION.md is signed off from the phase's records.**

## Performance

- **Duration:** Task 1 took about 3 minutes, measured between commits `cf1d2fd0` and `69bd22e9` on 2026-12-18. The operator's run took 709.01 s on 2026-12-20. The continuation agent's start was not recorded.
- **Completed:** 2026-12-20
- **Tasks:** 3 of 3 (Task 1 by the first agent, Task 2 by the operator, Task 3 by the continuation agent)
- **Files modified:** 2, plus this SUMMARY. All are under `.planning/`.

## Accomplishments

### Task 1: fork run preparation (tracer, `69bd22e9`)

- Final code commit recorded: `6fd2a1f62373ecacf94232e4cd5a723dbef55450`, the last commit touching src/, test/ or scripts/.
- Static fork count: 66 cases in 19 files, so 65 passed and 1 labelled skip were expected, with 54 node-talking tests executed.
- `npm run typecheck` and `npm run check:vi-mock` passed (680 mock calls, 0 violations). The fork project's setupFiles include `test/rails/initSetup.ts`.
- `scripts/run-fork-suite.ts` has no commit since the phase base `73deafb9`, so AC-51's zero-tests guard is unchanged.

### Task 2: the operator's fork run (AC-50)

Run on 2026-12-20, starting 10:51:41 local time. The fork URL was typed at a hidden prompt and is not recorded anywhere.

| Item | Result | Expected |
|---|---|---|
| Test files | 19 passed (19) | 19 |
| Tests | 65 passed, 1 skipped, 0 failed (66) | 65 + 1 = 66 |
| Node-talking tests executed | 54 | 54 |
| Verdict | untouched, child exit 0, manifest not checked, ledger not required | untouched |
| Run ID | `vpu-20261220T155140-21044-ac4b3f` | |
| Duration | 709.01 s | 703.30 s in 26-16 |

- **Rail counts:** data-access-blocked 1, db-tripwire 1, fork-shell-key 38, net-allow 131, notifier-refused 21, worker-start 19.
- **Ledger summary, read by the orchestrator** (counts, test-file names and the two totals only): nonLoopbackAllowed 0, telegramAllowed 0, unparseable lines 0. The only triggering test file is `test/fork/rails/forkRails.fork.test.ts`, the rails' own self-test.
- **The skip:** the pasted lines say only "1 skipped". The label comes from the static count: the V3 honeypot fixture in `test/fork/honeypotChecker.fork.test.ts`, unpinned and owned by Phase 28 (AUD-TESTI-021). It is matched by count, not read from the output.
- **After the run:** the tree was clean at `69bd22e9` and the last code commit was still `6fd2a1f6`, so no code commit follows the run.

### Task 3: the record and the validation sign-off (`f36c298b`)

- 27-FORK-RESULTS.json holds the run: counts, skip label and its source, verdict, run ID, rail counts and the command form.
- 27-VALIDATION.md is `status: validated` and `nyquist_compliant: true`.
  - The 6 rows of 27-34 and 27-35 and the 13 requirement rows still pending are green.
  - The requirement rows rest on the W4R gate (GATE_FAIL=0 at `abf54431`, 517 files, 3267/3267). Its Vitest report was read to confirm that each named test file passed. src/, test/ and scripts/ have not changed since `6fd2a1f6`, which that gate covered.
  - The manual-only results are filled in: D-10 (D-27), AC-15 (D-39, amended by D-40), D-13 (D-44 to D-49) and AC-50 (this run).
  - Every sign-off item had a record, so none is left open. Two carry a note: D-14's own commit covers 34 files where the map says 37 (27-18-SUMMARY.md explains the rest), and the CI steps have no recorded CI run yet.

## Task Commits

1. **Task 1: fork run preparation** - `69bd22e9` (docs)
2. **Task 2: the operator's fork run** - no commit (recorded in Task 3)
3. **Task 3: fork results and validation sign-off** - `f36c298b` (docs)

## Files Created/Modified

- `.planning/phases/27-domain-restructure-runtime-seams/27-FORK-RESULTS.json`: the preparation checks and the operator's run
- `.planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md`: the signed-off validation map

## Decisions Made

See key-decisions. Neither changes code or tests.

## Deviations from Plan

**1. [Orchestrator's change to Task 2] The operator ran the wrapped command, not the plan's bare `npm run test:fork`.**
- **Issue:** the plan asks for the verify-prod-untouched verdict, but a bare `npm run test:fork` does not print one.
- **Change:** the operator was given the Phase 26 form, `node scripts/verify-prod-untouched.ts --redact-fork-url -- npm run test:fork`, with a hidden URL prompt. The suite is the same; the wrapper adds the data/ check.
- **Effect:** `data_untouched: true` has the wrapper's verdict behind it.

**Total deviations:** 1 (command form). **Impact on plan:** none on scope.

## Issues Encountered

- **net-allow is 131, against 132 in the 26-16 run.** Every other rail count is equal. The cause was not traced. The ledger summary shows 0 allowed non-loopback connections in this run.

## Known Stubs

None added. The skipped V3 fixture case is already entry 2 in `.planning/WINDOWS.md` (open, owner Phase 28).

## User Setup Required

None.

## Next Phase Readiness

- All 35 plans have a SUMMARY. The phase is not marked complete: its code review and verifier come next.
- **AC-50 limit:** a code change from those gates (src/, test/ or scripts/) makes this fork run stale and needs a new operator run.
- A fork proves the wiring, not private inclusion (D-FORK-REHEARSAL). The live proof belongs to Phase 32.
- The dependency and size steps in `.github/workflows/test.yml` passed locally in the W4R gate. Their first CI run is still to be observed.

## Self-Check: PASSED

- 27-FORK-RESULTS.json and 27-VALIDATION.md exist, and the plan's Task 3 verify exits 0.
- Commits `69bd22e9` and `f36c298b` are in HEAD's history.
- `final_code_commit` equals `git log -1 --format=%H -- src test scripts`.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-20*
