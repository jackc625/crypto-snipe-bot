---
phase: 24-capital-safety-fixes
plan: 29
subsystem: audit
tags: [gap-closure, seal, register, r9, r10, preflight, secret-scan]

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-22..24-28 gap fixes (register entries with fix commits), SEAL-24 (cc9ce1ef)"
provides:
  - "Gap round closed: gate run D pass, final R9 (7 -> 18) pass, R10 rehearsal and the operator's R10 run pass"
  - "Documents once: ROADMAP/REQUIREMENTS D-255 rule, CAP-01..CAP-18 Complete, 24-SECURITY.md 263/263 closed, 0 open disposition rows"
  - "ESC-SECRET-05 (operator ruling) and SEAL-24b chained to SEAL-24, verified"
affects: [phase-24-verification, phase-29]

actuals:
  tokens: 146834
  tasks: 3
  commits: 21
plan_head_before: 91c896aaa4aa08eaf274635ee8a88d59f7a9f0e7
plan_head_after: 7e1b8d0842f9ce110b9f5ed4a03dcca38f862882

tech-stack:
  added: []
  patterns:
    - "A committed .planning/intel/.last-refresh.json always raises one generic-api-key hit (the api-map.json sha256) that needs an exact-location operator ruling before a seal"

key-files:
  created:
    - .planning/audit/escalations/ESC-SECRET-05.json
    - .planning/audit/inputs/phase-scan-24b-pre-ruling.json
    - .planning/audit/inputs/phase-scan-24b.json
    - .planning/audit/SEAL-24b.json
    - .planning/phases/24-capital-safety-fixes/24-R10-PREFLIGHT-GAPS.json
    - .planning/phases/24-capital-safety-fixes/r9/24-29-final-7-to-current.json
    - .planning/phases/24-capital-safety-fixes/r9/24-29-preflight-rehearsal.json
  modified:
    - .planning/audit/tools/seal-verify.ts
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/audit/OPERATOR-DECISIONS.md
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md
    - .planning/STATE.md
    - .planning/phases/24-capital-safety-fixes/24-SECURITY.md
    - .planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md
    - .planning/phases/24-capital-safety-fixes/24-VERIFICATION.md
    - .planning/intel/API-SURFACE.md

key-decisions:
  - "D-572..D-592 (slices 1-3) and D-593..D-597 (slice 4), one line each below"

requirements-completed: [CAP-01, CAP-02, CAP-03, CAP-04, CAP-05, CAP-06, CAP-07, CAP-08, CAP-09, CAP-10, CAP-11, CAP-12, CAP-13, CAP-14, CAP-15, CAP-16, CAP-17, CAP-18]

duration: 13h (four slices, one operator stop for the R10 run, one for ESC-SECRET-05)
completed: 2026-12-05
status: complete
---

# Phase 24 Plan 29: Gap-round close and SEAL-24b Summary

**The Phase 24 gap round closes: gate run D passes (441 files, 2526/2526), the final R9 takes schema 7 to 18 on a backup copy, the operator's R10 preflight passes, every review row is fixed or deferred to Phase 29, and SEAL-24b (sealed at 5725fe50, chained to SEAL-24) verifies.**

## Performance

- **Started:** 2026-12-05T06:42Z (base 91c896aa)
- **Completed:** 2026-12-05T19:45Z
- **Tasks:** 3 of 3 (Task 2 was the operator's R10 run, done by the orchestrator at the operator's request)
- **Files changed:** 43 (91c896aa..7e1b8d08)

## What was done

- **Register truth (slice 1):** AUD-ANTIRUG-007 recorded as a duplicate of AUD-ANTIRUG-035, closed through that finding's fix 0f8c7d91 (96bcd30d). AUD-BUY-037 gets a note saying AUD-BUY-057 fixed the attempt count, while the message text, stats pointer and remediation stay open (121303cb).
- **Gate run D, first try (slice 1, HEAD 121303cb):** the suite passed (441 files, 2526/2526, 0 unhandled), but the phase24 check failed with fail=12. The cause: 24-28's eight findings had no Phase 24 population additions rows, so their fixedBug claims cited nothing. This was registered as AUD-TESTI-044 (S4, 5921e790).
- **24-28 placements (slice 2, 34705826):** AUD-API-032 (OD-65/D-48), AUD-API-033 (OD-58/D-21), AUD-DASH-028 (OD-50/D-43) and AUD-TESTI-039..-043 (OD-75/D-120) each got an od_ref, a wave D additions row and a card findings entry. AUD-TESTI-044 is recorded as fixed by that commit (5a5ab2dd).
- **Gate run D, second try (HEAD 5a5ab2dd):** tsc x3 ok; the full railed suite passed 441 files and 2526/2526 tests (unit 1231, integration 284, realpath 1011) with 0 failed and 0 unhandled. verify-prod-untouched returned untouched (ledger vpu-20261205T072927-17256-31870a). All gate tools were ok, triage and phase24 passed, and the run ended GATE_FAIL=0.
- **Final R9 (b50f98af):** R9 PASS, schema 7 -> 18 on a copy of the baseline backup, pre_user_version 7, verdict untouched. "risk facts equal false" is by design (steps 9-11).
- **R10 rehearsal (de8db5e3):** result pass on a schema-7 copy, pending note "7 → 18", copy unchanged, 0 secret values. Preflight exited 1 because the railed child has no network (same cause as 24-21).
- **New finding AUD-DB-041 (9a083b83, S4, capital none, owner Phase 29):** `npm run preflight` passes a base or arbitrum configuration that the boot refuses (D-258).
- **R10 run (9ce13b39, 24-R10-PREFLIGHT-GAPS.json status pass):** passed 2026-12-05. The orchestrator ran it at the operator's request on the real .env, which only preflight read. Every setting was valid; ETH 6/6 checks; "Preflight passed: 7 checks across 2 chains"; exit 0; data/ untouched; the 17-entry backup equals the 2026-11-14 baseline.
- **Documents (cfdd1b50, dcf22eca):**
  - ROADMAP SC1 and REQUIREMENTS' CAP rule rewritten to D-255.
  - CAP-01..CAP-18 marked Complete.
  - ROADMAP plan list 29/29; Phase 29 carries 20 review IDs plus AUD-DB-041.
  - STATE notes that the live db:upgrade is now safe.
  - 24-SECURITY.md closes T-24-11805 (10c6d854, AUD-EXIT-030) and T-24-12002 (D-251 review plus 5d6ce15f, AUD-SCRIPTS-015).
  - 24-REVIEW-DISPOSITION.md: 114 fixed, 20 deferred, 0 open.
  - 24-VERIFICATION.md: the T-24-11016 item closed by 9bc87fac (D-385).
- **Intel refresh (0b9a0d80, D-571):** API-SURFACE.md was regenerated from api-map.json, which gained 6 routes/CLI and 3 updated descriptions. file-roles.json exports were checked with the TypeScript parser (21 entries corrected, 27 files added).
- **ESC-SECRET-05 (632aed89):** that refresh committed .planning/intel/.last-refresh.json, and the phase scan flagged line 4 (the api-map.json sha256) as non-public. The operator ruled "Not a secret (Recommended)". The ruling record holds the question and the answer word for word. seal-verify.ts REVIEWED_HITS gains that one exact location, and the self-test counts it (RESULT PASS). The pre-ruling scan record is committed.
- **Renders (5725fe50):** AUDIT-FINDINGS.md and OPERATOR-DECISIONS.md were re-rendered. They were last rendered at 24-21's close (326 findings, 27 escalation records) and now show 454 and 37. The pinned scanner reports 0 hits in both.
- **SEAL-24b (7e1b8d08):**
  - sealed_sha 5725fe50, previous_seal SEAL-24.
  - Scan of cc9ce1ef..5725fe50: 550 commits, 113 hits, 0 non-public, 112 public-address, 1 reviewed-inert.
  - phase24 and triage both PASS at the sealed sha; 186 audit paths changed since SEAL-24.
  - Task 3 verify: `seal-verify.ts --scan --seal SEAL-24b.json` reports SEAL VALID, and triage PASS.

## Findings fixed

- AUD-TESTI-044, fixed by 34705826 (register data; recorded in fixed_by / red_proof form, D-578).
- Register changes that are not fixes: AUD-ANTIRUG-007 is a duplicate of -035; AUD-BUY-037 got its note; AUD-DB-041 is new and open, owner Phase 29.

## Operator rulings of the close

- D-569: the UUPS refusal is kept.
- D-570: a deliberate buy may still go public after a BSC cancel.
- D-571: API-SURFACE.md may be regenerated.
- ESC-SECRET-05: the .last-refresh.json digest at 0b9a0d80 line 4 col 6 is not a secret.

## Decisions

- D-572: AUD-ANTIRUG-007 closed as duplicate_of AUD-ANTIRUG-035 (set-triage refuses a fix commit that does not name it).
- D-573: AUD-BUY-037's change recorded as appended evidence plus one recommendation sentence; title kept.
- D-574: AUD-TESTI-044 graded S4, capital none, class C19.
- D-575: slice 1 stopped after the gate failure; R9/R10 not run there.
- D-576: AUD-API-032 placed under OD-65 with ruling D-48 (the notes' D-06 is not on that card).
- D-577: AUD-TESTI-039..-043 placed under OD-75 / D-120 (gate reliability), not OD-14.
- D-578: AUD-TESTI-044 recorded in fixed_by / red_proof form (no test possible); no additions row needed.
- D-579: one placement commit for the eight IDs, then a separate AUD-TESTI-044 commit.
- D-580: slice 1's gate output moved aside before the re-run.
- D-581: AUD-DB-041 registered S4, owner Phase 29 (fail-safe mismatch, no stop).
- D-582: R9 "risk facts equal false" diagnosed as by design before calling it a pass.
- D-583: rehearsal preflightExit 1 accepted after checking its cause (no network in the railed child).
- D-584: the rehearsal report committed as r9/24-29-preflight-rehearsal.json.
- D-585: the intel refresh commits file-roles.json and .last-refresh.json with API-SURFACE.md and api-map.json.
- D-586: CAP-01..CAP-18 set Complete (every CAP gap ID maps to a fixed register entry).
- D-587: disposition Source cells name the register ID and short fix sha.
- D-588: 24-SECURITY.md keeps the "Open Below the Block Threshold" table with a "Closed by" column.
- D-589: in 24-VERIFICATION.md only the T-24-11016 item was closed; the rest is left for re-verification.
- D-590: the R10 GAPS record does not repeat 24-21's confirm_keys survey.
- D-591: ROADMAP's Phase 24 status stays "In Progress" until the phase gates run.
- D-592: STOP before SEAL-24b on the one non-public hit (operator ruling required).
- D-593: AUDIT-FINDINGS.md and OPERATOR-DECISIONS.md re-rendered before the seal, so SEAL-24b's render hashes pin current renders (the 24-21 close re-rendered too, 33e3acaf); this moved the sealed sha from 632aed89 to 5725fe50, and triage, phase24 and the scan were re-run there.
- D-594: the seal-verify.ts self-test's "whole list accepted" fixture also supplies an ESC-SECRET-05 record. Without it the self-test fails (it refuses an entry whose ruling record is missing), so this is the second line changed beyond the entry and the count.
- D-595: SEAL-24b written with a copy of slice 3's generator (scratchpad tools/seal24b-s4.js), identical except the decision text. The original said "112 gap findings" and "regenerated renders" without checking; the copy names the counted path groups (131 findings, 37 cards, 9 escalations, 4 inputs, 1 sweep, 1 tool, 3 top-level).
- D-596: ESC-SECRET-05 follows ESC-SECRET-04's shape, with the orchestrator's question verbatim in presented_at; its recorded_at is the time this executor wrote it.
- D-597: the SUMMARY and the last hand-off are committed after the sealed sha, outside covers (the SEAL-24 precedent); a later `seal-verify.ts --scan --seal SEAL-24b.json` scans them.

## Deviations from Plan

- Gate run D failed once (AUD-TESTI-044, a missing bookkeeping step), so the gate ran twice.
- The secret scan stopped the seal once (ESC-SECRET-05). Slice 3 committed .last-refresh.json without checking that the scanner flags its digest.
- The seal-verify.ts change goes beyond "one entry plus the count": D-594's fixture line was needed too.
- The renders were re-rendered (D-593); the plan did not name this step.

## Known Stubs

None (no code changed in this plan).

## Test files

- New: none. Converted: none. The only test run was gate run D's full railed suite (441 files, 2526 tests, 0 failed, 0 unhandled); slice 4 ran no Vitest.

## User Setup Required

- **Live database upgrade:** `npm run db:upgrade` (schema 7 -> 18, including IN-39's chain_stop step) is now safe to run with the bot stopped. It takes a fresh backup first (`-- --backup-root C:/Users/jackc/crypto-snipe-bot-backups`).
- **Dashboard port:** Docker Desktop holds 127.0.0.1:8080, and the operator's .env sets DASHBOARD_PORT=8080. Before a live start, change DASHBOARD_PORT to a free port or quit Docker Desktop. Otherwise the pause/resume tools send their login, API key included, to Docker.
- **API shape changes from 24-28:** anything outside the dashboard that calls the API must handle them. Emergency-sell now answers with a job id (poll /api/controls/jobs/:jobId). Other new routes: /api/health/detail, /api/controls/jobs/current, /api/anti-rug/circuit-breaker and /api/anti-rug/dry-run-events/:chain.
- **Base and Arbitrum:** the bot still refuses to boot with base or arbitrum in ENABLED_CHAINS, and preflight does not say so (AUD-DB-041, Phase 29).

## Self-Check: PASSED

- Files exist: ESC-SECRET-05.json, phase-scan-24b-pre-ruling.json, phase-scan-24b.json, SEAL-24b.json, 24-R10-PREFLIGHT-GAPS.json, r9/24-29-final-7-to-current.json, r9/24-29-preflight-rehearsal.json.
- Commits are ancestors of HEAD: 96bcd30d, 121303cb, 5921e790, 34705826, 5a5ab2dd, b50f98af, de8db5e3, 9a083b83, 9ce13b39, cfdd1b50, dcf22eca, 0b9a0d80, 632aed89, 5725fe50, 7e1b8d08.
