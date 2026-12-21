---
phase: 28-lint-zero-real-path-test-quality
plan: 01
subsystem: audit-register
tags: [decision-cards, set-ruling, set-triage, register, traceability]
status: complete

requires:
  - phase: 27-domain-restructure-runtime-seams
    provides: set-ruling.ts card ruling path, the Phase 27 closure record (CLOSURE_RECORD_PHASES)
provides:
  - Decided cards OD-20 (typed-checked), OD-23 (strict-floors), OD-24 (calc-modules-once) that behavior commits can cite
  - Ruling paragraphs D-22, D-23, D-24 in 28-CONTEXT.md
  - Phase 28 closure record and the operator won't-fix outcome in the register tools (D-21), PROTOCOL.md section 13
  - SPEC dated notes, ROADMAP and REQUIREMENTS traceability for the moves from Phases 29 and 31
affects: [28-08 behavior commit citing OD-20, every Phase 28 plan that closes a finding, 28-51 won't-fix list]

actuals:
  tokens: 15798
  tasks: 3
  commits: 3
plan_head_before: 144ea86d8aad7bedf02b1aed305647fb77dc06b5
plan_head_after: a7a9614d6612e8fc14209967994ade9d368934a7

tech-stack:
  added: []
  patterns:
    - "Phase 28 closure records use set-triage.ts --phase 28 (fixed with fix_commit, or operator-wont-fix with ruling)"

key-files:
  created:
    - .planning/audit/decisions/OD-20.json
    - .planning/audit/decisions/OD-23.json
    - .planning/audit/decisions/OD-24.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-CONTEXT.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-SPEC.md
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/audit/findings/AUD-TESTI-031.json
    - .planning/audit/findings/AUD-TESTI-032.json
    - .planning/audit/findings/AUD-TESTI-033.json
    - .planning/audit/findings/AUD-TESTI-034.json
    - .planning/audit/tools/lib.ts
    - .planning/audit/tools/check.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/PROTOCOL.md
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md

key-decisions:
  - "Card ruling IDs are in 28-CONTEXT.md order (set-ruling.ts requires it): OD-20 D-03,D-04,D-05,D-06,D-22; OD-23 D-18,D-23; OD-24 D-14,D-24"
  - "The operator won't-fix record stores the operator's answer in a new triage key `ruling` (free text); `ruling_ref` keeps meaning a reviews/<ID>.json record"

requirements-completed: []

duration: 8min
completed: 2026-12-21
---

# Phase 28 Plan 01: Card rulings and register closure path Summary

OD-20, OD-23 and OD-24 are now decided cards, written by set-ruling.ts from the new D-22 to D-24 paragraphs. set-triage.ts and check.ts now accept a Phase 28 fixed closure record and an operator won't-fix record (status `wont-fix`). A won't-fix record must name the operator's ruling or it is refused.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 44c69fac | D-22 paragraph, card OD-20 decided `typed-checked`, ruling-map entry |
| 2 | 2cf57731 | D-23/D-24, cards OD-23 `strict-floors` and OD-24 `calc-modules-once`; 7 SPEC dated notes; ROADMAP Phase 28/29/31 and Decision Index; REQUIREMENTS CI-01/CI-02 notes; AUD-TESTI-031..034 owner_phase 28 |
| 3 | a7a9614d | lib.ts, set-triage.ts, check.ts Phase 28 closure and `operator-wont-fix`; PROTOCOL.md section 2 and new section 13 |

## Checks run

- `node .planning/audit/tools/check.ts --stage triage`: `RESULT PASS stage=triage fail=0 pending=0 warn=0` after each task.
- `node .planning/audit/tools/check.ts --self-test`: `SELF-TEST: PASS 153/153`.
- `npm run typecheck`: exit 0. ESLint on lib.ts, check.ts and set-triage.ts: the lint config ignores all three ("File ignored because of a matching ignore pattern"), so there was nothing to lint.
- Acceptance greps: D-22 bullet 1; `"OD-20"` in map 1; `> Amended 2026-12-21` in SPEC 7; `OD-20.*D-22` in ROADMAP 2; `Phase 28 delivers` in REQUIREMENTS 2; `CLOSURE_RECORD_PHASES = ['25', '27', '28']` 1; `operator-wont-fix` in lib.ts 4; `## 13.` 1.
- One-time demonstration of D-21, run once on a throwaway copy of `.planning/audit` (`--root`), then deleted:
  - `--phase 28 --outcome operator-wont-fix` with no `--ruling` → exit 2 "needs --ruling, the operator's answer that rules won't-fix".
  - `--phase 27 --outcome operator-wont-fix` → exit 2. With `--fix-commit` → exit 2 "refused: --fix-commit".
  - Valid call → exit 0, `status wont-fix`, triage `{"outcome":"operator-wont-fix","phase":"28","note":"demo won't-fix","ruling":"28-STOP2-LISTS.md, operator answer 2026-12-21 (demo)"}`, and `--stage triage` PASS.
  - The same record with `ruling` removed → `FAIL ... triage.ruling: a phase-28 operator-wont-fix record needs ruling`.

## Deviations from Plan

**1. [Rule 3 - Blocking] Ruling IDs in document order**
- **Found during:** Task 1
- **Issue:** The plan's order (`D-22,D-03,...`) was refused by set-ruling.ts: "--ruling-ids must follow the order of 28-CONTEXT.md (D-03 comes before D-22 there)". The tool contract also binds check.ts.
- **Fix:** I used document order for the map entries and set-ruling: OD-20 `D-03,D-04,D-05,D-06,D-22`, OD-23 `D-18,D-23`, OD-24 `D-14,D-24`. Task 1's verify was run with that order. The ID sets are the ones the plan names.
- **Commits:** 44c69fac, 2cf57731

**2. [Rule 3 - Blocking] Self-test case 46 fixture key**
- **Found during:** Task 3
- **Issue:** Case 46 used `ruling` as its example of an unknown triage key. The plan makes `ruling` a real key.
- **Fix:** The fixture now uses `ruling_note`, and the expected message is "unknown triage key ruling_note". The plan allows this kind of update where the new list changes an expectation. No case was added.
- **Commit:** a7a9614d

**3. Note on `requirements-completed`**
This plan records decisions and the closure path. It does not deliver QUAL-03, QUAL-06, QUAL-07, TEST-09 or TEST-10, which later plans build, so none is marked complete here.

## Notes for later plans

- check.ts re-extracts each decided card's ruling paragraphs from 28-CONTEXT.md on every run. Editing D-03, D-04, D-05, D-06, D-14, D-18, D-22, D-23 or D-24 text there will fail `--stage triage` until the card is re-ruled with set-ruling.ts.
- `p24Closure` (`--stage phase24`) and the S0/S1 open-status list count `wont-fix` as closed. render.ts has no open/closed logic. Its lifecycle line (lib.ts `LIFECYCLE_TEXT`) is unchanged, so the generated AUDIT-FINDINGS.md is not stale.
- A won't-fix on a finding that keeps a `knownBug` call makes that call an orphan in `--stage triage`. 28-51 will have to remove or convert such a test along with the won't-fix record.

## Self-Check: PASSED

- FOUND: .planning/audit/decisions/OD-20.json, OD-23.json, OD-24.json; PROTOCOL.md section 13.
- FOUND commits in HEAD: 44c69fac, 2cf57731, a7a9614d.
