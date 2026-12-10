---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 02
subsystem: testing
tags: [wave-gate, verify-prod-untouched, signing-census, recordings-compared, spec-traceability]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01: merge-aware AC-14 chain, so check.ts --stage phase24 --through-wave D passes on this branch"
provides:
  - "gate/wave-gate.sh <W1|W2|W3|W4> <outdir> [node dir]: the Phase 25 wave gate (SPEC Constraints), unrun; 25-08 runs it first (W1)"
  - "GATE-RESULT.json contract: keys wave, head, node, started, finished, steps[{name,command,exit}], suite{files,tests,passed,failed,skipped}, census, gate_fail"
  - "25-SPEC.md: D-07 Boundaries move (the two legacy scripts in scope) and the D-11 note under AC-13"
affects: [25-08, 25-13, 25-21, 25-24, 25-26]

actuals:
  tokens: 3800
  tasks: 2
  commits: 2
plan_head_before: 567f6085eeaa5970d95950ba0fdf016884e67c15
plan_head_after: a11e54e4ee411a0e8c4cb0379dca43dbf500ddca

tech-stack:
  added: []
  patterns:
    - "Phase 25 gate: step() writes name/command/exit to <outdir>/steps.tsv; a script not yet in package.json is recorded with exit null and one 'not yet present' line"
    - "The gate refuses an <outdir> that resolves inside the repo (checked before mkdir and again after), so it writes only outside it"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/wave-gate.sh
  modified:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-SPEC.md

key-decisions:
  - "Wave gate refuses an <outdir> inside the repo (usage exit 2), compared case-insensitively on Windows-form paths, so a gate run can never dirty the tree its own clean check reads"
  - "GATE-RESULT.json gate_fail is forced to 1 when any recorded step exited non-zero, the suite report is unreadable or shows a failure, or the census summary line is missing; the shell takes that value back, so the record and the GATE_FAIL line always agree"
  - "Suite counts come from vitest.json testResults[].assertionResults[].status (the counting the Phase 24 write-gate-result.cjs used), files = testResults.length"
  - "A third argument must name a directory holding a node executable, else usage exit 2; a C:/ form is converted with cygpath"

patterns-established:
  - "Phase 25 gate plans run: bash .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/wave-gate.sh <W> \"$TEMP/gate-25-<W>\" [node dir]"

requirements-completed: [CLEAN-04, HYG-01]

coverage:
  - id: D1
    description: "Phase 25 wave gate script with every SPEC Constraints step, the GATE-RESULT.json keys, a usage failure that exits 2 with a final GATE_FAIL=1, and a node-dir parameter defaulting to v22.16.0"
    verification:
      - kind: other
        ref: "Task 1 <automated>: bash -n, grep of every step and record key, no-argument run exits 2 with last line GATE_FAIL=1 (run twice: after writing and as the tracer gate)"
        status: pass
      - kind: other
        ref: "argument checks: W5 -> exit 2; outdir ./gate-out-test and C:\\...\\crypto-snipe-bot\\tmpx\\y -> refused, exit 2, nothing created; node dir /c/nope -> exit 2; four arguments -> exit 2"
        status: pass
      - kind: other
        ref: "inline GATE-RESULT writer run on fake steps.tsv/vitest.json in the scratchpad: keys and counts as specified, exit null kept, gate_fail forced to 1 by a failing step"
        status: pass
    human_judgment: true
    rationale: "The full gate is deliberately not run here (D-02; 25-08 is its first run), so its end-to-end behaviour on the real suite is first proven by 25-08"
  - id: D2
    description: "25-SPEC.md carries the D-07 in-scope bullet, the reworded Phase 29 bullet, and the D-11 note under AC-13; ROADMAP Phase 29 and REQUIREMENTS HYG-03 name neither script"
    verification:
      - kind: other
        ref: "Task 2 <automated> (grep of the new lines, the old wording gone, Phase 29 / HYG-03 text extracted and free of both script names)"
        status: pass
    human_judgment: false

duration: 3min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 02: Phase 25 Wave Gate and SPEC Traceability Summary

**One bash wave gate for Phase 25 (tsc x3, full railed suite under verify-prod-untouched with the rails ledger, recordings-compared on that run, mock gates, census plus floor history, commit taxonomy, check.ts triage and phase24 D, format/knip/cycles once they exist, clean-tree check) writing GATE-RESULT.json outside the repo; plus the D-07 and D-11 edits to 25-SPEC.md**

## Performance

- **Duration:** about 3 min
- **Started:** 2026-12-09T04:38:49Z
- **Completed:** 2026-12-09T04:41:17Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments
- `gate/wave-gate.sh <W1|W2|W3|W4> <outdir> [node dir]` runs the SPEC Constraints gate in one script, in the order the plan gives, with every step's command and exit code in `<outdir>/steps.tsv` and none non-blocking. Last line is `GATE_FAIL=<0|1>`, and the exit code is the same value. A usage error exits 2.
- The full suite runs as `verify-prod-untouched.ts --require-ledger --expect-projects unit,integration,realpath --report <outdir>/vitest.json -- vitest run ...` with no `--manifest`. The wrapper still compares the raw-byte hashes of data/ before and after the run, and it never opens data/ (T-25-04). `check-recordings-compared --run-log` reads the log of that same run (T-25-05, AC-51).
- `GATE-RESULT.json` has exactly the keys 25-08, 25-13, 25-21 and 25-26 read: `wave, head, node, started, finished, steps, suite, census, gate_fail`.
- 25-SPEC.md now matches CONTEXT for D-07 (the two legacy scripts are in scope; the Phase 29 bullet names only the scripts audit and `recover-sell-ladys.ts`) and D-11 (the note under AC-13).

## Task Commits

1. **Task 1 (tracer): the Phase 25 wave gate script** - `6fa34d87` (chore)
2. **Task 2: SPEC traceability edits (D-07 Boundaries, D-11 note on AC-13)** - `a11e54e4` (docs)

## Files Created/Modified
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/gate/wave-gate.sh` - the Phase 25 wave gate (usage in lines 1-30, which the gate plans read)
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-SPEC.md` - one in-scope bullet added, the Phase 29 out-of-scope bullet reworded, and the D-11 note under AC-13

## Decisions Made
- **Outdir must be outside the repo.** The gate refuses an outdir inside the repo, both before it creates the folder and after resolving it. This is the must-have "writes only to an output folder outside the repo" turned into a check, so a gate run can never leave files that its own clean-tree step or a later commit picks up.
- **gate_fail cannot disagree with the steps.** The record forces `gate_fail` to 1 if a recorded step failed, the suite report is missing or shows a failure, or the census line is missing. The shell then uses the value the record holds.
- **Optional scripts.** `format:check`, `knip` and `check:cycles` are recorded with `exit: null` and the name suffix "(not yet present)" while package.json lacks them. A package.json that cannot be read fails the gate.
- No edit to ROADMAP or REQUIREMENTS was needed. The ROADMAP Phase 29 section, the ROADMAP phase-list line for Phase 29, and the REQUIREMENTS HYG-03 line and traceability row do not name `addLiquidity.ts` or `deploySepoliaTest.ts` (Task 2 verify, 2026-12-09). The only ROADMAP line naming them is the Phase 25 plan-list entry for 25-07 (ROADMAP.md:427), which describes this phase's deletion and is correct as it stands.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Outdir-inside-repo refusal and node-dir validation**
- **Found during:** Task 1
- **Issue:** The plan's must-have says the gate writes only outside the repo, but the action text did not say to enforce it. An outdir inside the repo would put files into the tree that the gate's own `git status --porcelain` step checks. A wrong third argument would make the gate run whatever `node` comes next on PATH.
- **Fix:** The gate now exits 2 with the usage message when the outdir resolves inside the repo, when the node dir has no node executable, or when there are more than three arguments.
- **Files modified:** gate/wave-gate.sh
- **Verification:** The argument checks in coverage D1 passed, and no folder was created inside the repo.
- **Committed in:** 6fa34d87

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** These checks enforce a must-have the plan already states. The step list and the record keys are exactly as the plan specifies.

## Issues Encountered
None.

## Known Stubs
None.

## User Setup Required
None - no external service configuration required.

## Next Phase Readiness
- 25-08 runs the gate first, for W1: `bash .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/wave-gate.sh W1 "$TEMP/gate-25-W1"`.
- Before 25-24, the third argument must stay at its Node 22.16.0 default. `scripts/verify-prod-untouched.ts` (lines 69-72) and the other ABI-127 guards refuse any other Node, so on Node 26 the suite step would fail until 25-24 replaces those guards with `scripts/lib/nodeFloor.ts`, as that plan already specifies. After 25-24, pass `/c/Users/jackc/AppData/Local/nvm/v26.14.0`.
- `check-signing-census --check-floor-history` needs full git history. It refuses a shallow clone with exit 2. This local checkout is a full clone, so the check can pass here; a shallow CI checkout would need fetch-depth 0.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED
- FOUND: gate/wave-gate.sh, 25-SPEC.md
- FOUND: 6fa34d87, a11e54e4 (ancestors of HEAD); no deletions in either commit
