---
phase: 27-domain-restructure-runtime-seams
plan: 04
subsystem: architecture
tags: [placement, dependency-cruiser, matrix, restructure, d-10]

requires:
  - phase: 27-01
    provides: decision cards and D-24 to D-26 rulings
  - phase: 27-02
    provides: check-sizes counter, signing census --print, 27-INVARIANT-BASELINE.json
  - phase: 27-03
    provides: move codemod (--dry-run reference counts), split and composition-list judges
provides:
  - Approved 27-PLACEMENT.md (placement of all 92 src/ files, split map, state ownership, registration homes, surfaces and test impact, matrix M1-M13, D-03 fence, D-23 signer set, import-time exceptions E1-E7, move order)
  - 27-CONTEXT.md D-27 to D-36 (the D-10 approval and the nine section 9 sub-rulings)
  - 27-SPEC.md amendment notes under AC-20, the Constraints Behavior line, AC-21 and AC-44
affects: [27-05, 27-06, 27-07, 27-08, 27-10, 27-11, 27-12, 27-13, 27-14, 27-19, 27-32]

actuals:
  tokens: 38068    # chars/4 over the added lines of the three changed documents (152,270 chars)
  tasks: 3
  commits: 2       # measured: git rev-list --count e6feca55..HEAD at SUMMARY write
plan_head_before: e6feca5591b2d667e8b48be565c064b99639e204
plan_head_after: 72c4f5abb90b551fd75d6825b7325ae1b4ef1a4b

tech-stack:
  added: []
  patterns:
    - "Surfaces instead of domain barrels: each split file keeps its own surface; no exit/index.ts or anti-rug/index.ts (D-33)"
    - "Late-bound monitor re-arm binding bindExitMonitorArm, second after bindAntiRugArm (D-32)"
    - "D-03 fence in two-part form: <name>.steps.ts and <name>.steps.<part>.ts (D-36)"
    - "test/helpers/botModules.ts loadBotModules() with a restructure-composition-list as the test-side view of bot.ts (D-29)"

key-files:
  created:
    - .planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md
  modified:
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-SPEC.md

key-decisions:
  - "D-27: 27-PLACEMENT.md approved as committed in 8a562631 with no changes (operator: \"Approve all (Recommended)\")"
  - "D-28: one 27-13 commit changes only the start-command text to src/app/main.ts, citing OD-79 (SPEC notes under AC-20 and Constraints Behavior)"
  - "D-29: test-only botModules.ts helper commit before the first bot.ts split, plus one commit adding the risk/affordability.ts mock to the six F6 tests"
  - "D-31: operator says nothing outside the repository starts src/main.ts; the stale dist/ question was not put separately and no answer is recorded"
  - "D-32: REFACTOR R1 late-bound monitor re-arm (E5) in 27-10 before the exit splits; fails loudly if unregistered"
  - "D-33: no exit/index.ts or anti-rug/index.ts; exit/exitEngine.ts and anti-rug/detector.ts stay the surfaces, overriding 27-10/27-11 wording"
  - "D-36: a signing call moved into its own function's .steps helper keeps its signer-set row while locked"

patterns-established:
  - "Later plans follow 27-PLACEMENT.md where their wording differs; an unforeseen forbidden edge is a new operator stop (D-10)"

requirements-completed: [STRUCT-01, STRUCT-05]

coverage:
  - id: D1
    description: "27-PLACEMENT.md places every one of the 92 src/ files exactly once, with split map, matrix differences, fence pattern, registration homes and every AC-47 baseline file covered"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "27-04-PLAN.md Task 1 <automated> completeness check (git ls-files 'src/*.ts' each once as a table row; M8, steps.ts, Registration homes present; every 27-INVARIANT-BASELINE.json file named), re-run after the Task 3 edit"
        status: pass
    human_judgment: false
  - id: D2
    description: "The operator's D-10 approval and the nine section 9 sub-rulings are recorded as D-27 to D-36, with SPEC amendment notes, before any move commit"
    requirement: STRUCT-05
    verification:
      - kind: other
        ref: "27-04-PLAN.md Task 3 <automated> (Approved by the operator on ... in 27-PLACEMENT.md; ^- **D-27 in 27-CONTEXT.md) and acceptance: git log --name-only --grep='(27-04)' -- src test scripts prints nothing"
        status: pass
    human_judgment: false

duration: about 15h wall-clock, almost all of it the D-10 checkpoint wait
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 04: Placement, Split Map and Dependency Matrix Summary

**The operator approved 27-PLACEMENT.md (92 files into 13 domains, 16-file split map, matrix M1-M13, D-03 two-part fence, 15-site signer set, import-time exceptions E1-E7) unchanged at the D-10 checkpoint, with the recommended answer to every sub-ruling recorded as D-27 to D-36.**

## Performance

- **Duration:** about 15h wall-clock, almost all of it the D-10 checkpoint wait (Task 1 committed 2026-12-16T06:30:21Z; the continuation finished at about 2026-12-16T21:35Z). The original Task 1 start time was not carried into the continuation.
- **Tasks:** 3 of 3 (Task 1 tracer, Task 2 checkpoint:decision, Task 3 record)
- **Files modified:** 3 (all under `.planning/`; no `src/`, `test/` or `scripts/` file)

## Accomplishments

- 27-PLACEMENT.md (956 lines): every current `src/` file placed once, with kind, plan and reason; the split map with measured code-line counts; state ownership; the six registration homes; surfaces and the `vi.mock` impact; the dependency-direction matrix and its differences from ARCHITECTURE.md §4.1; the rules in words (fence, R-SIGN, R-PRIVATE-SNIPE, R-API-LEAF, R-ENV); import-time exceptions; move order; section 9 sub-ruling items. Findings F1 to F13 record where the live tree differs from RESEARCH and later plans' wording (for example F1: the exit engine cannot be split without a late-bound seam).
- D-10 approval recorded: status line "Approved by the operator on 2026-12-16 (D-27)", approved text pinned to commit `8a562631`.
- Sub-rulings D-28 to D-36 recorded in 27-CONTEXT.md with the operator's answers verbatim, including that the question wording and the "(Recommended)" labels were the orchestrator's.
- 27-SPEC.md amendment notes (dated 2026-12-16): AC-20 and the Constraints Behavior line (D-28, start-command text under OD-79), AC-21 (D-32 E5; D-27 E4, E6, E7), AC-44 (D-36, the `.steps` signer rule).

## Task Commits

1. **Task 1 (tracer): write 27-PLACEMENT.md from the live tree, with a completeness check** - `8a562631` (docs)
2. **Task 2: D-10 checkpoint** - no commit (the operator's decision; answered 2026-12-16: "Approve all (Recommended)" and, for (d), "No, nothing outside")
3. **Task 3: record the approval and the sub-rulings** - `72c4f5ab` (docs)

## Files Created/Modified

- `.planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md` - the approved placement, split map and matrix document (created in Task 1; status line and section 9 ruling note in Task 3)
- `.planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md` - new "### D-10 checkpoint rulings" section, D-27 to D-36
- `.planning/phases/27-domain-restructure-runtime-seams/27-SPEC.md` - five dated amendment notes

## Decisions Made

- D-27: the approval of 27-PLACEMENT.md as committed in `8a562631`, sections 0 to 8.
- D-28 (a): start-command text changed to `src/app/main.ts` in one text-only 27-13 commit citing OD-79, with the four tests' expected text.
- D-29 (b): `test/helpers/botModules.ts` `loadBotModules()` in one test-only commit before the first bot.ts split (all 32 files point at it); one test-only commit adds the `risk/affordability.ts` mock to the six F6 tests. No AC-47 file is repointed.
- D-30 (c): the judgment placements as written.
- D-31 (d): nothing outside the repository starts the bot. The `dist/` half was not asked separately; no answer is invented. `dist/` is git-ignored, untracked and stale; its handling is left to 27-13's plan text, which has none today.
- D-32 (e): R1, the late-bound monitor re-arm (`bindExitMonitorArm`, E5).
- D-33 (f): no `exit/index.ts` or `anti-rug/index.ts`; overrides 27-10 Tasks 1-2 and 27-11 wording.
- D-34 (g): state one module below its guarded home accepted.
- D-35 (h): shared collections keep their sibling writers, listed in section 3.
- D-36 (i): two-part `.steps` naming; a moved signing call keeps its signer-set row while locked.

## Deviations from Plan

**1. [Documentation] Ruling note under 27-PLACEMENT.md section 9 and a D-NN disambiguation line**
- **Found during:** Task 3
- **Issue:** The plan's Task 3 sets only the status line in 27-PLACEMENT.md. A reader of section 9 would otherwise see each item still phrased as an open question. Also, 27-CONTEXT.md D-26 quotes an earlier "D-33 skip rule", which could be confused with this phase's new D-33.
- **Fix:** A one-paragraph "Ruled 2026-12-16" note under the section 9 heading pointing to D-28 to D-36, and one sentence in the new CONTEXT section saying the quoted "D-33 skip rule" is an earlier decision. No approved content was changed; D-27 records that the commit changes 27-PLACEMENT.md only in those two places.
- **Committed in:** `72c4f5ab`

**Total deviations:** 1 (documentation only). **Impact:** none on the approved content.

## Issues Encountered

- The `dist/` sub-question of 9 (d) was not presented to the operator as its own question. It is recorded as unasked in D-31 rather than given an answer.

## Known Stubs

None. This plan changes no code.

## User Setup Required

None. The operator said nothing outside the repository starts `src/main.ts` (D-31), so there is nothing to update outside the repo when the entry moves.

## Next Phase Readiness

- Ready for 27-05 (infra moves). Every destination, split boundary and dependency rule is fixed and approved before the first move.
- 27-10 and 27-11 must follow D-33 and 27-PLACEMENT.md section 5 where their own wording names `exit/index.ts` or `anti-rug/index.ts`.
- 27-12 starts with the two D-29 test-only commits; 27-10 starts with the D-32 R1 REFACTOR after the exitEngine move.

## Self-Check: PASSED

- FOUND: 27-PLACEMENT.md, 27-CONTEXT.md, 27-SPEC.md
- FOUND: `8a562631`, `72c4f5ab` (ancestors of HEAD)
- Task 1 completeness check re-run after the Task 3 edit: pass. Task 3 verify: pass. Acceptance: `grep -c "^- \*\*D-27 "` = 1; `git log --name-only --grep="(27-04)" -- src test scripts` prints nothing.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
