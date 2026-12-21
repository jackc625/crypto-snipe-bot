---
phase: 27-domain-restructure-runtime-seams
plan: 01
subsystem: audit-register
tags: [decision-cards, set-ruling, set-triage, check.ts, traceability]

requires:
  - phase: 26-toolchain-esm
    provides: the decided-card shape (OD-79) and the Phase 25 closure-record contract (PROTOCOL.md section 11)
provides:
  - "Card OD-12 decided: decompose (D-24)"
  - "Card OD-80 (poll overlap) decided: skip-in-flight (D-26), findings [AUD-API-012]"
  - "Card OD-63 decided: typed-schema (D-25)"
  - "27-CONTEXT.md D-24, D-25, D-26 ruling paragraphs"
  - "27-SPEC.md dated amendment notes for D-10, D-13, D-14, D-15, D-17, D-18, D-19, D-21, D-23"
  - "set-triage.ts / check.ts --phase 27 closure record (lib.ts CLOSURE_RECORD_PHASES), PROTOCOL.md section 12"
affects: [27-17, 27-19, 27-21, "every Phase 27 behavior: commit citing OD-12, OD-63 or OD-80"]

actuals:
  tokens: 11950
  tasks: 3
  commits: 3
plan_head_before: 312b251d990163ab9b201db2f4bdeb59a04aa71b
plan_head_after: 1fa1539d8aa95718c5987fd050be75f42d7239f8

tech-stack:
  added: []
  patterns:
    - "Closure-record phases come from one list (lib.ts CLOSURE_RECORD_PHASES) that both the writer (set-triage.ts) and the judge (check.ts) read"
    - "Phase-templated messages keep the phase-25 text byte-identical, so the existing self-test cases still match"

key-files:
  created:
    - .planning/audit/decisions/OD-12.json
    - .planning/audit/decisions/OD-80.json
  modified:
    - .planning/audit/decisions/OD-63.json
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-SPEC.md
    - .planning/ROADMAP.md
    - .planning/audit/tools/lib.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/tools/check.ts
    - .planning/audit/PROTOCOL.md

key-decisions:
  - "OD-12 decided decompose (D-24), OD-63 decided typed-schema (D-25), poll-overlap card OD-80 decided skip-in-flight for the four loops including the WebSocket health check (D-26); all through set-ruling.ts, no hand-edited decided block"
  - "The closure-record phase list lives in lib.ts (CLOSURE_RECORD_PHASES ['25','27'], TRIAGE_PHASES, closureSection), lib.ts being the existing home of the shared triage constants; judgePhase25Fix reused unchanged"

patterns-established:
  - "A Phase 27 fix is recorded with set-triage.ts --phase 27 --outcome fixed --fix-commit <40-hex> --note, and the fix commit carries a 'Fixes: <ID>' line"

requirements-completed: [STRUCT-06, QUAL-04, QUAL-05]

coverage:
  - id: D1
    description: "OD-12 decided on decompose by D-24, extracted by set-ruling.ts; ROADMAP index row updated"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage (RESULT PASS) && node -e OD-12 decided/decompose/D-24 check"
        status: pass
    human_judgment: false
  - id: D2
    description: "OD-80 (skip-in-flight, D-26) and OD-63 (typed-schema, D-25) decided; SPEC amendment notes; ROADMAP Phase 27 operator line and OD-63/OD-80 index rows"
    requirement: QUAL-05
    verification:
      - kind: other
        ref: "check.ts --stage triage RESULT PASS; node -e OD-80/OD-63 decided check; grep counts (12 SPEC notes, AC-47 note within 6 lines, OD-80 x4 in ROADMAP); git diff 73deafb9 shows no removed SPEC line"
        status: pass
    human_judgment: false
  - id: D3
    description: "set-triage.ts and check.ts record and judge a phase-27 closure record by the Phase 25 contract; PROTOCOL.md section 12"
    requirement: QUAL-04
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --self-test (SELF-TEST: PASS 153/153) && check.ts --stage triage (RESULT PASS); set-triage.ts --phase 26 prints '--phase must be 23, 24, 25 or 27'"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 01: Rulings on Record and Phase 27 Closure Records Summary

**Cards OD-12 (decompose), OD-63 (typed-schema) and the new poll-overlap card OD-80 (skip-in-flight, four loops) are decided through set-ruling.ts from 27-CONTEXT.md D-24 to D-26. The SPEC carries dated notes for every CONTEXT amendment, and the register tools now accept a `--phase 27` closure record under the Phase 25 contract.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-16T05:00:57Z
- **Completed:** 2026-12-16T05:10Z
- **Tasks:** 3 of 3
- **Files modified:** 11 (2 created)

## Accomplishments
- 27-CONTEXT.md gains the section "Rulings recorded from the SPEC interview (2026-12-15)" with D-24 (OD-12), D-25 (OD-63) and D-26 (OD-80). Each paragraph quotes its 27-SPEC.md Interview Log row word for word. No existing decision text changed.
- The cards are decided by `set-ruling.ts`, which extracted the ruling text and its sha256. OD-12 → `decompose` (sha256 c4b146d1…), OD-80 → `skip-in-flight` (c64a7a7b…), OD-63 → `typed-schema` (bf83cb13…). The map entries `OD-12: [D-24]`, `OD-63: [D-25]` and `OD-80: [D-26]` sit in numeric order in `phase24-ruling-map.json`, and its `source` string names them.
- 27-SPEC.md has 12 dated `> Amended 2026-12-15 by 27-CONTEXT.md D-NN:` notes, under AC-10, the Behavior constraint, AC-21 (D-15 and D-21), AC-22, R9, AC-33, AC-42, AC-43, AC-44 (D-19 and D-23) and AC-47. No original line was removed or reworded.
- ROADMAP.md: the OD-12 index row is ruled, there are new OD-63 and OD-80 index rows after OD-25, and the Phase 27 "Operator decisions" line now gives the decided state.
- `lib.ts` gains `CLOSURE_RECORD_PHASES = ['25', '27']`, `TRIAGE_PHASES` and `closureSection`. `set-triage.ts --phase 27` accepts only `--outcome fixed --fix-commit <40-hex> --note` (with an optional `--test-id`) and is judged by `judgePhase25Fix`, which is unchanged. `check.ts --stage triage` applies the phase-25 fixed-record rules to phase "27". PROTOCOL.md has a new section 12.

## Task Commits

1. **Task 1 (tracer): OD-12 decided end to end:** `0f0a808e` (docs)
2. **Task 2: OD-80 and OD-63 decided; SPEC notes; ROADMAP:** `79ce9e15` (docs)
3. **Task 3: `--phase 27` closure record:** `1fa1539d` (chore)

## Verification (commands run, results)
- `node .planning/audit/tools/check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` before the first edit, after each task's changes, and on the final tree.
- The Task 1 node check (OD-12 decided on `decompose` by `D-24`) exited 0. `ruling_ref` is the 27-CONTEXT.md path and `ruling_sha256` is 64 hex characters. `grep -c "^- \*\*D-24 (OD-12"` returned 1.
- Tracer gate (end-of-phase mode, automated-only verify): Task 1's verify ran again on the committed tree and exited 0, so the plan continued to Task 2.
- The Task 2 node check (OD-80 `skip-in-flight`, OD-63 `typed-schema`) exited 0. The SPEC note count is 12 (8 or more needed). The AC-47 `-A6` window holds D-14 (1). `OD-80` appears 4 times in ROADMAP.md (2 or more needed). `git diff 73deafb9 -- 27-SPEC.md` removes no line (12 insertions, 0 deletions).
- `node .planning/audit/tools/check.ts --self-test` printed `SELF-TEST: PASS 153/153`, with no cases added. `set-triage.ts --id AUD-API-011 --phase 26 --outcome fixed` printed `set-triage: --phase must be 23, 24, 25 or 27, got 26` and wrote nothing.
- `git show --stat --format= 1fa1539d -- .planning/audit/findings` printed nothing, so the task changed no finding file.

## Decisions Made
- **Where the shared constant lives:** `lib.ts`. It already holds the shared triage constants (`TRIAGE_OUTCOMES`, `PHASE24_ONLY_OUTCOMES`, `TRIAGE_KEYS`), and both tools import from it. See deviation 1.
- **check.ts `triage.phase` message:** it now reads `must be the string "23", "24" or "25" (the phase that recorded the outcome) or "27" (a Phase 27 closure record)`. That keeps the old text as a prefix, so self-test case 148 (`hasFail(unknownPhase, 'must be the string "23", "24" or "25"')`) still matches with no edit. This follows the plan's "run the existing self-test unchanged". The other phase-25 messages are templated on the phase, so their phase-25 text is byte-identical.
- The OD-80 card lists `findings: ["AUD-API-012"]`, as the plan says. The OD-12 card lists none. OD-63 keeps its card fields; only `status` and `decided` were written, by set-ruling.ts.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The shared constant goes in `lib.ts`, a file not in the plan's file list**
- **Found during:** Task 3
- **Issue:** The plan asks for "a shared constant of closure-record phases" used by both `set-triage.ts` and `check.ts`, but `files_modified` doesn't name a shared module. A constant defined in only one tool would not be shared, and `check.ts` importing from `set-triage.ts` would break the existing pattern, where shared register constants come from `lib.ts`.
- **Fix:** Added `CLOSURE_RECORD_PHASES`, `TRIAGE_PHASES` and `closureSection` to `.planning/audit/tools/lib.ts`, next to `PHASE24_ONLY_OUTCOMES`. Both tools import them.
- **Files modified:** .planning/audit/tools/lib.ts
- **Verification:** check.ts --self-test 153/153, and --stage triage passes.
- **Committed in:** 1fa1539d

---

**Total deviations:** 1 auto-fixed (Rule 3). **Impact:** none on behavior. Only the register tooling changed, and no `src/` file changed.

## Issues Encountered
- `d120.ts judgePhase25Fix` is reused unchanged (threat register T-27-02), so its problem texts still say "(Phase 25 closure record)" when they judge a phase-27 record. The prefix `set-triage.ts` adds names the right phase (`fix_commit refused (Phase 27 closure record): …`). This is a cosmetic wording point, not a defect, and is recorded here only.
- No anomalies. Every check printed the expected PASS line or count.

## Known Stubs
None.

## User Setup Required
None.

## Next Phase Readiness
- Every `behavior:` commit in this phase can now cite OD-12, OD-63 and OD-80, because the cards are decided in the tree (RESEARCH Open Question 11).
- 27-17 (AUD-DB-011, AUD-DB-016), 27-19 and 27-21 (AUD-API-011, AUD-API-012) can record fixes with `set-triage.ts --phase 27`. The first real phase-27 record exercises the phase-27 path through `--stage triage`.
- STRUCT-06, QUAL-04 and QUAL-05 are shared with later Phase 27 plans, so `requirements.ready-ids` left them unmarked. They stay open until the last plan that declares them is done.

## Self-Check: PASSED
- FOUND: .planning/audit/decisions/OD-12.json, OD-80.json, OD-63.json
- FOUND: 0f0a808e, 79ce9e15, 1fa1539d (ancestors of HEAD)

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
