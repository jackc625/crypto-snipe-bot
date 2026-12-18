---
phase: 27-domain-restructure-runtime-seams
plan: 33
subsystem: infra
status: complete
tags: [ci, size-gates, check-sizes, wave-gate, w4, audit-register, triage, knownBug, d-13, d-43]

requires:
  - phase: 27-25..27-32
    provides: "every src/ file at or under 400 code lines and every function at or under 120 (the break-ups)"
  - phase: 27-24
    provides: "the AC-16 characterization pins, including the three D-13 knownBug proofs F27-API-001, F27-BUY-001, F27-TX-001"
  - phase: 27-02
    provides: "scripts/check-sizes.ts (--files, --functions) and the wave gate with its size steps"
provides:
  - "Blocking CI steps 'File size gate (STRUCT-02)' and 'Function size gate (STRUCT-06)' in .github/workflows/test.yml (no continue-on-error)"
  - "W4-GATE-RESULT.json: GATE_FAIL=0 at 3454b919, 515 files 3263/3263 passed, 152/152 recordings equal, invariant tests 37/37, register checks pass"
  - "D-43 recorded; findings AUD-API-041 (alias F27-API-001), AUD-BUY-069 (alias F27-BUY-001), AUD-TX-068 (alias F27-TX-001) registered, triaged confirmed, owner Phase 27, for 27-34 to rule"
  - "knownBug proofs in test/realpath/triage/AUD-API-041.test.ts, AUD-BUY-069.test.ts, AUD-TX-068.test.ts; the pin cases keep plain assertions of today's values"
  - "27-VALIDATION.md: rows 27-23-T1..27-33-T3 and the STRUCT-02 / STRUCT-06 rows green"
affects: [27-34, 27-35]

actuals:
  tokens: 14932
  tasks: 3
  commits: 8
plan_head_before: a082866a634ddce29054db4b457fd56d8e021c62
plan_head_after: 881281cf22e1b45411a1033d04e4f51ed4f3eb3c

tech-stack:
  added: []
  patterns:
    - "A D-13 finding proven inside a characterization pin is registered as AUD-<AREA>-NNN; its knownBug proof lives in test/realpath/triage/<AUD-ID>.test.ts and the pin case keeps a plain toStrictEqual of the same actual expression against the same observed value"
    - "A finding registered after Phase 24 that keeps a knownBug gets set-triage.ts --phase 24 --outcome confirmed --test-id <ID> (the only confirmed-record form check.ts accepts without a Phase 23 run-evidence tuple; phase 25/27 records are closure only), with the reason in the record's note"

key-files:
  created:
    - .planning/phases/27-domain-restructure-runtime-seams/W4-GATE-RESULT.json
    - .planning/audit/findings/AUD-API-041.json
    - .planning/audit/findings/AUD-BUY-069.json
    - .planning/audit/findings/AUD-TX-068.json
    - test/realpath/triage/AUD-API-041.test.ts
    - test/realpath/triage/AUD-BUY-069.test.ts
    - test/realpath/triage/AUD-TX-068.test.ts
  modified:
    - .github/workflows/test.yml
    - test/realpath/characterization/controlRoutes.test.ts
    - test/realpath/characterization/deliberateBuyBody.test.ts
    - test/realpath/characterization/settleUnderLock.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "D-43 (operator, 2026-12-18): register the three 27-24 D-13 findings in the audit register (answer: \"Register them (Recommended)\"; wording and label the orchestrator's). Each knownBug proof moves to test/realpath/triage/<AUD-ID>.test.ts; each pin case keeps a plain assertion of today's value; 27-34 rules the findings"
  - "IDs AUD-API-041, AUD-BUY-069, AUD-TX-068: the next free number of each area after the range 24-31-PLAN.md pre-assigned (AUD-API up to 040, AUD-BUY up to 068, AUD-TX up to 067, some still unregistered), each grepped across .planning, src, test and scripts first"
  - "Grades by the 27-33 executor (no severity interrupts): AUD-API-041 S3, AUD-BUY-069 S2, AUD-TX-068 S3, all capital none; status confirmed, owner_phase and found_phase 27"
  - "The triage records use set-triage.ts --phase 24 confirmed, the confirmed form check.ts accepts without a Phase 23 run-evidence tuple; no checker change (NAC-4)"

patterns-established:
  - "A wave gate's register-check steps are the first run to see a knownBug outside the evidence zone (CI and per-plan fast checks do not run check.ts); a plan that adds a knownBug runs check.ts --stage triage once itself"

requirements-completed: [STRUCT-02, STRUCT-06]

coverage:
  - id: D1
    description: "Both size checks pass on src/ and block in CI (STRUCT-02 AC-11/12, STRUCT-06 AC-13/14)"
    requirement: "STRUCT-02"
    verification:
      - kind: other
        ref: "npm run check:sizes -- --files (255 files, 0 over 400) and -- --functions (0 over 120), W4 gate steps exit 0"
        status: pass
      - kind: other
        ref: ".github/workflows/test.yml steps 'File size gate (STRUCT-02)' and 'Function size gate (STRUCT-06)', no continue-on-error (b5296a87)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The W4 gate passed once with every recording equal (AC-9, AC-17, AC-47..AC-49)"
    requirement: "STRUCT-06"
    verification:
      - kind: integration
        ref: "bash .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh W4 $TEMP/27-W4b (GATE_FAIL=0, W4-GATE-RESULT.json)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The three D-13 findings registered (D-43) with their knownBug proofs in the evidence zone; register checks pass"
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage; --stage phase24 --through-wave D (both RESULT PASS fail=0, standalone and in the gate)"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-API-041.test.ts, AUD-BUY-069.test.ts, AUD-TX-068.test.ts and the three pin files (one railed run: 6 files, 49/49)"
        status: pass
    human_judgment: false
  - id: D4
    description: "27-VALIDATION.md rows for 27-23..27-33 and STRUCT-02/STRUCT-06 green"
    verification:
      - kind: other
        ref: "grep -cE '^\\| 27-(2[3-9]|3[0-3])-T[0-9]+ .*✅ green' 27-VALIDATION.md = 33"
        status: pass
    human_judgment: false

duration: about 1h 40m (two agents)
completed: 2026-12-18
---

# Phase 27 Plan 33: Size Gates in CI and the W4 Gate Summary

**Both size limits are now blocking CI steps (0 of 255 files over 400 code lines, 0 functions over 120), the W4 gate passed on its second run (515 files, 3263/3263, 152/152 recordings equal), and the three 27-24 D-13 findings are registered as AUD-API-041, AUD-BUY-069 and AUD-TX-068 with their knownBug proofs in the triage evidence zone (D-43).**

## Performance

- **Duration:** about 1h 40m over two agents. The first agent's start was not recorded; its commits run from 13:15:50Z to 13:44:51Z, and its gate ran from 13:22:12Z. The continuation ran from 2026-12-18T13:55:09Z to 14:42Z, including the 22-minute gate (14:18:22Z to 14:40:06Z).
- **Completed:** 2026-12-18
- **Tasks:** 3 of 3
- **Files:** 14 (7 created, 7 modified)

## Accomplishments

- **Task 1 (first agent, `b5296a87`):** CI has "File size gate (STRUCT-02)" and "Function size gate (STRUCT-06)" after the dependency rules gate. Both block, and neither has continue-on-error. 0 of 255 files are over 400 code lines, 0 functions are over 120, and src has no `eslint-disable max-lines`.
  - **ESLint cross-check (one run):** ESLint agrees, 0 and 0. The largest file is 393 in both tools (`txSettle.steps.replace.ts`), and the largest function is 115 in both (`createHttpPoller`).
  - The only real count difference is one empty line inside an SQL template literal: `dbSchema.steps.ts` 178 vs 177, `migrateToVersion5` 28 vs 27. check-sizes counts the line because the template covers it, and ESLint's skipBlankLines drops it. The other mismatches come from ESLint's reporting style: it lists only items over its limit, and it reports arrow functions at the `=>` line.
- **First W4 gate run** (`$TEMP/27-W4` at `b5296a87`, not committed): GATE_FAIL=1. Only `check.ts --stage triage` and `check.ts --stage phase24 --through-wave D` failed, each with the same 3 errors. The `knownBug` calls `F27-API-001` (controlRoutes.test.ts:101), `F27-BUY-001` (deliberateBuyBody.test.ts:654) and `F27-TX-001` (settleUnderLock.test.ts:700) are outside the evidence zone `test/realpath/triage/**/<finding ID>.test.ts`. They came in with 27-24, after the W3 gate. Every other step passed: suite 512 files, 3260/3260; recordings 152/152; invariant tests 37/37; census 17; judge 468/0; smoke 43/43. Recorded for the operator in `ec3acfc0`.
- **D-43** (`b63ad09f`): the operator ruled "Register them (Recommended)". It is recorded in 27-CONTEXT.md after D-42.
- **Registered** (`64bd7250`). Each finding records its F27 ID as an alias in the title and tags, and its evidence is at `b63ad09f`:

  | AUD ID | Alias | Severity | Capital | What |
  |---|---|---|---|---|
  | AUD-API-041 | F27-API-001 | S3 | none | A bodyless POST /api/controls/pause answers 500 and does not pause |
  | AUD-BUY-069 | F27-BUY-001 | S2 | none | On BSC, the deliberate buy's public leg is signed on the cancelled private nonce and refused; nothing is bought |
  | AUD-TX-068 | F27-TX-001 | S3 | none | The settle's consumed-nonce scan ends nonce-consumed with no TAKEN OVER alert when the taker's transaction read fails |

- **Proofs moved** (`66632401`). Each knownBug now lives in `test/realpath/triage/<AUD-ID>.test.ts` with the same harness, setup, claim and correct/observed values, citing the AUD ID.
  - Each pin case keeps its title and all its other assertions. Its knownBug call became `expect(<same actual>).toStrictEqual(<same observed>)`, with the AUD and F27 IDs in a comment.
  - Pin case counts are unchanged: controlRoutes 3, deliberateBuyBody 24, settleUnderLock 19.
  - One railed run of the 6 files passed 49/49 (verdict untouched, ledger ok).
- **Triage records** (`3454b919`): `set-triage.ts --phase 24 --outcome confirmed --test-id <ID>` was run for each finding, moving its status from candidate to confirmed. deferred-items.md maps each F27 ID to its AUD ID and marks the "From 27-33" blocker resolved.
- **Fast checks** (once, before the gate): typecheck, format:check, knip, check:vi-mock, check:realpath-mocks, check:cycles, check:deps, check:census and check:commits all passed. The restructure judge passed (473 judged, 0 failed). Both size checks reported 0. check.ts triage and phase24 through D both passed with fail=0.
- **W4 gate, second run** (`$TEMP/27-W4b` at `3454b919`, record `13c526bf`): GATE_FAIL=0, and every one of the 22 steps exited 0.
  - Suite: 515 files, 3263/3263, 0 failed, 0 skipped.
  - Recordings: 152 of 152 match. Invariant tests: 7 files, 37 tests, 0 problems.
  - Census 17 (15 locked, 2 unlocked, 0 unknown) with floor history ok. check:commits PASS. Judge 473/0. Smoke 43/43.
  - Register checks: triage and phase24 through D both PASS with fail=0.
  - Sizes 0/0. deps, format, knip and cycles pass, and the tree is clean.
- **Task 3** (`881281cf`): 27-VALIDATION.md has rows 27-23-T1..27-33-T3 green (33 rows) and STRUCT-02 plus both STRUCT-06 rows green.

## Task Commits

1. **Task 1: blocking size steps in CI** - `b5296a87` (ci)
2. Gate failure record for the operator - `ec3acfc0` (docs)
3. D-43 - `b63ad09f` (docs); register - `64bd7250` (docs); proofs moved - `66632401` (test); triage records - `3454b919` (docs)
4. **Task 2: W4 gate record** - `13c526bf` (docs)
5. **Task 3: validation map** - `881281cf` (docs)

## Files Created/Modified

- `.github/workflows/test.yml`: the two blocking size steps
- `.planning/audit/findings/AUD-API-041.json`, `AUD-BUY-069.json`, `AUD-TX-068.json`: the registered findings with their confirmed triage records
- `test/realpath/triage/AUD-API-041.test.ts`, `AUD-BUY-069.test.ts`, `AUD-TX-068.test.ts`: the knownBug proofs
- `test/realpath/characterization/controlRoutes.test.ts`, `deliberateBuyBody.test.ts`, `settleUnderLock.test.ts`: plain assertions in place of the knownBug calls, and the header notes point to the AUD IDs
- `27-CONTEXT.md` (D-43), `deferred-items.md` (aliases, blocker resolved), `W4-GATE-RESULT.json`, `27-VALIDATION.md`

## Decisions Made

See key-decisions.
- **The triage record's phase "24" label.** The register checker requires a triage record for any finding that a knownBug in the zone cites. It accepts `confirmed` only on a phase-"23" record (which also needs a Phase 23 run-evidence tuple) or a phase-"24" record. A phase-"25"/"27" record is closure only (outcome fixed). The record's note states that "24" is a form choice, not the finding's phase; `found_phase` stays "27". No checker or protocol change was made.

## Deviations from Plan

**1. [Operator ruling D-43] The W4 gate ran twice.** Found during Task 2. The first run failed only on the register checks: three knownBug calls from 27-24 used F27 IDs outside the evidence zone. This was not caused by 27-33. It was returned as a decision checkpoint, the operator ruled D-43, and the fix took four commits (`b63ad09f`, `64bd7250`, `66632401`, `3454b919`). After it, the fast checks and the register checks ran once, and the gate ran once more and passed. No assertion was weakened: each pin asserts the same value the knownBug recorded. No recording, checker or invariant file was touched.

**2. [Rule 1 - own text] AUD-TX-068 sibling note corrected before the triage commit.** The note said the bloXroute settle "has its own takeover handling", which had not been checked. It now says the bloXroute settle does not go through `consumerOutcome` (confirmed by grep) and was not examined for this path. Committed in `3454b919`.

**Total deviations:** 2 (1 operator-ruled fix path, 1 text correction). **Impact on plan:** none on scope. Nothing was fixed in src/; the three findings and the 27-34 hypotheses are left for 27-34.

## Issues Encountered

- `check.ts --stage phase24` takes about 10 minutes standalone, as it does inside the gate.
- AUD-BUY-069's sibling note leaves one question for 27-34: whether a sell's public fallback after a cancelled bloXroute sell pins to the cancelled nonce the same way. It was not traced here.

## User Setup Required

None.

## Next Phase Readiness

- 27-34 (the D-13 findings batch) now has AUD-API-041, AUD-BUY-069 and AUD-TX-068 alongside the untested possible-capital hypotheses in deferred-items.md. A fix lands in `behavior(27-findings)`: its knownBug becomes a fixedBug, its pin case's plain assertion changes with it, and its triage record becomes a phase-27 closure (`--phase 27 --outcome fixed --fix-commit`).
- Free memory was about 7.2 GB before the gate.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*

## Self-Check: PASSED

All 7 created files exist; all 8 plan commits (b5296a87, ec3acfc0, b63ad09f, 64bd7250, 66632401, 3454b919, 13c526bf, 881281cf) are in HEAD's history. Task 2 verify (GATE_FAIL=0, record wave W4, gate_fail 0, suite.failed 0) and Task 3 verify (27-33-T2 green; 33 W4 rows green) pass.
