---
phase: 26-toolchain-esm
plan: 14
subsystem: planning-records
tags: [traceability, decision-index, spec-amendments, typescript-eslint, in-33]

requires:
  - phase: 26-toolchain-esm
    provides: "26-09 root @types/node 26.6.12 (9137b77c), the root half of IN-33; 26-CONTEXT rulings D-03..D-19"
provides:
  - "ROADMAP Operator Decision Index: OD-4, OD-5 and the OD-23 target recorded as ruled, each naming its decision, no card files (D-19)"
  - "26-SPEC notes beside every item in CONTEXT's traceability list; original requirement text unchanged"
  - "REQUIREMENTS TOOL-03 and TOOL-F1 name typescript-eslint issue #10940 (D-15)"
  - "25-REVIEW-DISPOSITION IN-33: fixed for the root by 26-09, contracts/ half re-owned to Phase 30"
affects: [26-13, 28, 29, 30, phase-26-verification]

actuals:
  tokens: 2700
  tasks: 1
  commits: 1
plan_head_before: 2658dd6d3df89fe884e01b1708973f481192beda
plan_head_after: 59a8c180dd331d963345329ee75e30b51a65271f

tech-stack:
  added: []
  patterns:
    - "A SPEC amendment is a short note beside the text it amends, naming the decision; the original text stays"
    - "A ruled Operator Decision Index row replaces its 'Needed by' cell with a bold 'Ruled in Phase N (D-xx; no card, D-19)' statement, as the OD-13 row does"

key-files:
  created: []
  modified:
    - .planning/phases/26-toolchain-esm/26-SPEC.md
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW-DISPOSITION.md

key-decisions:
  - "No new ruling: every note and row restates 26-CONTEXT (D-03, D-04, D-06, D-07, D-09, D-10, D-11, D-14, D-15, D-16, D-17, D-19) or the SPEC interview"
  - "D-06/D-07 notes for R9, R10, AC-45, AC-46, AC-48 and AC-51 are written conditional on the Ctrl+C proof; no outcome is stated, 26-13 records it"
  - "IN-33 uses the disposition 'fixed' (the review tooling reads only open/fixed/skipped/deferred in that cell); the Source cell carries 'root fixed by 26-09, contracts/ re-owned to Phase 30'"

patterns-established:
  - "SPEC note form: '*Note, D-xx (26-CONTEXT)[, conditional on ...|, reading]:* ...' as an indented bullet under the amended line"

requirements-completed: [TOOL-02, TOOL-03]

coverage:
  - id: D1
    description: "REQUIREMENTS, 26-SPEC and docs/DEVELOPMENT.md name typescript-eslint issue #10940 (AC-23 as amended by D-15)"
    requirement: TOOL-03
    verification:
      - kind: other
        ref: "grep -q 10940 .planning/REQUIREMENTS.md && grep -q 10940 .planning/phases/26-toolchain-esm/26-SPEC.md && grep -q 10940 docs/DEVELOPMENT.md"
        status: pass
    human_judgment: false
  - id: D2
    description: "OD-4, OD-5 and the OD-23 target are recorded as ruled in the ROADMAP Operator Decision Index, each naming its decision, with no card files (AC-14 as amended by D-19)"
    requirement: TOOL-02
    verification:
      - kind: other
        ref: "git status --short .planning/audit/decisions (empty); grep of the three ROADMAP rows"
        status: pass
    human_judgment: true
    rationale: "Whether each row's wording matches the operator's ruling is a reading judgment, not a mechanical check"
  - id: D3
    description: "26-SPEC carries a note beside the text each CONTEXT traceability item amends"
    verification:
      - kind: other
        ref: "grep -n 'Note,' .planning/phases/26-toolchain-esm/26-SPEC.md (31 notes; every D-xx in the list present)"
        status: pass
    human_judgment: true
    rationale: "Faithfulness of each note to 26-CONTEXT is a reading judgment"
  - id: D4
    description: "25-REVIEW IN-33 marked fixed for the root (26-09, 9137b77c) and re-owned to Phase 30 for contracts/ (AC-18 record half)"
    verification:
      - kind: other
        ref: "grep -n 'IN-33' .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW-DISPOSITION.md"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 14: Rulings Record Summary

**OD-4, OD-5 and the OD-23 target are ruled in the ROADMAP index without cards; 26-SPEC has notes beside each text that D-03 to D-19 amend; TOOL-03 and TOOL-F1 now name typescript-eslint #10940; IN-33 is fixed for the root and owned by Phase 30 for contracts/**

## Performance

- **Duration:** 4 min (measured from the plan ledger; the reading before it is not counted)
- **Started:** 2026-12-15T01:04:41Z
- **Completed:** 2026-12-15T01:08:24Z
- **Tasks:** 1
- **Files modified:** 4

## Accomplishments

- ROADMAP Operator Decision Index rows, as written:
  - `| OD-4 | Inline `eslint-disable` policy | **Ruled in Phase 26 (SPEC R2 and interview round 2, D-09, D-10; no card, D-19):** in `src/` inline config is off and unused directives are reported; a rule that clashes with a deliberate fail-closed guard is handled only by a config-level exception with a written reason, never by deleting the guard. In `test/`, `scripts/` and `dashboard/src` an inline disable is allowed only with a written reason (`// eslint-disable-next-line <rule> -- <reason>`), unused directives reported as in `src/` (D-09). D-10 exception: the plain-JS files in lint scope get only the untyped rules (typescript-eslint `disableTypeChecked` for `**/*.{cjs,mjs,js}`), because typed rules need `allowJs`, which the SPEC leaves to Phase 28. |`
  - `| OD-5 | `require-await` policy | **Ruled in Phase 26 (SPEC R2 and interview round 2; no card, D-19):** `require-await` is off in the config with the written reason "async marks the rejection channel"; `async` is never stripped where callers use `.catch`. |`
  - `| OD-23 | Strictness target and coverage floors | **Target ruled in Phase 26 (D-03; no card, D-19):** `strictTypeChecked`, with typescript-eslint pinned to an exact version. Phase 28 keeps the rest: `noUncheckedIndexedAccess`, type-coverage and the coverage floors. |`
- 26-SPEC notes, one beside each amended text (line numbers after the edit):
  - Defaults set by Claude (D-03, D-04, D-11): header note line 470; D-04 (1)-(4) at 472, 474, 476, 480; D-11 at 478; D-03 at 482
  - R9 (D-07, conditional): line 154. R10 (D-07, conditional): line 164
  - AC-45 (D-07, conditional): 310. AC-46 (D-06 pass rule): 312, and D-07 conditional re-run: 313. AC-48 (D-07, conditional): 319. AC-51 (D-07, conditional): 323
  - R12 (D-11): 184. AC-56 (D-11): 333
  - AC-14 (D-19): 260, and the matching R2 target line "recorded ... in cards" (D-19): 83
  - NAC-05 (OD-4 with D-09, OD-5, D-10): 349
  - AC-30 (D-14): 286. contracts/ out-of-scope line (D-14): 215
  - R4 (D-15, #10940): 105. AC-23 (D-15, #10940): 274
  - NAC-06 (D-16): 351
  - AC-61 (D-17 (1)): 341. AC-47 (D-17 (2)): 315. AC-27 (D-17 (3)): 281. AC-28 (D-17 (4)): 283
- REQUIREMENTS TOOL-03 (line 83) and TOOL-F1 (line 170) name issue #10940; #12518 is noted as closed and pointing there (D-15).
- 25-REVIEW-DISPOSITION IN-33 row: `| IN-33 | info | fixed | Root fixed by 26-09 (9137b77c, root `@types/node` 26.6.12); the `contracts/` half (still 22.19.15) is re-owned to Phase 30 (HH-02..HH-05). Was deferred: deferred-items.md, owner Phase 26 (needs npm install; 575603a7) |`, and its frontmatter entry `disposition: fixed`.

## Task Commits

1. **Task 1 (tracer): index rows, SPEC amendments and the tracked notes** - `59a8c180` (docs)

**Plan metadata:** recorded in the SUMMARY commit and the STATE/ROADMAP commit that follow.

## Files Created/Modified

- `.planning/phases/26-toolchain-esm/26-SPEC.md` - 28 added note lines; no original line changed or removed
- `.planning/ROADMAP.md` - OD-4, OD-5 and OD-23 rows marked ruled
- `.planning/REQUIREMENTS.md` - TOOL-03 and TOOL-F1 name #10940
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW-DISPOSITION.md` - IN-33 fixed for root, contracts/ to Phase 30

## Verification

- Plan verify (`grep -q 10940` over REQUIREMENTS, 26-SPEC and docs/DEVELOPMENT.md): exit 0, before the commit and again after it (tracer gate re-run).
- No file under `.planning/audit/decisions/` was added (`git status --short .planning/audit/decisions` empty; the commit touches only the four planned files).
- `npm run check:commits` on Node 26.15.0 by absolute path: `RESULT PASS`, 0 violations, exit 0.
- `git diff --stat` for the SPEC: 28 insertions, 0 deletions.

## Decisions Made

None beyond the plan: every note and row restates a ruling already in 26-CONTEXT or the SPEC interview. The D-06/D-07 notes state the rule conditionally and give no outcome; 26-13 records the outcome.

## Deviations from Plan

### Additions within the plan's scope

**1. [Rule 2 - Consistency] D-19 note also beside SPEC R2's "recorded ... in cards" target line**
- **Found during:** Task 1
- **Issue:** R2's target bullet (line 82) says the rulings are recorded "in the Decision Index and in cards", the same text AC-14 states. With a note only under AC-14, R2 would still call for cards that D-19 cut.
- **Fix:** added the same D-19 note beside that line. No new ruling: D-19's own words.
- **Files modified:** `.planning/phases/26-toolchain-esm/26-SPEC.md`
- **Committed in:** `59a8c180`

**2. [Rule 3 - Tool format] IN-33's disposition cell is the single word `fixed`**
- **Found during:** Task 1
- **Issue:** the GSD code-review disposition step reads the table's Disposition cell as one word from open/fixed/skipped/deferred; a split value such as "fixed (root); deferred (contracts/)" would be treated as an unparseable row.
- **Fix:** `fixed` in the cell and in the frontmatter entry; the Source cell says the root was fixed by 26-09 and the contracts/ half is re-owned to Phase 30.
- **Files modified:** `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW-DISPOSITION.md`
- **Committed in:** `59a8c180`

---

**Total deviations:** 2 (1 consistency addition, 1 tool-format choice)
**Impact on plan:** none on scope; both keep the records consistent with D-19 and readable by the review tooling.

## Issues Encountered

None.

## Notes for later readers

- The plan's `<verify>` also greps `docs/DEVELOPMENT.md`, which is not in this plan's `files_modified`. It already named #10940 (line 86, from an earlier plan), so it was not edited.
- ROADMAP Phase 26's "Operator decisions" paragraph (line 507) still says OD-4, OD-5 and OD-23 are needed before Wave 2. The plan scopes this task to the index rows, so it was left as it is.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 26-13's operator checkpoint (Ctrl+C proof) is still open. Its outcome decides which D-07 branch the SPEC notes point to.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*

## Self-Check: PASSED
