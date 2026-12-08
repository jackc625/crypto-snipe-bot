---
phase: 24-capital-safety-fixes
plan: 30
subsystem: exits, relays, audit
tags: [phase-gate-regression, nonce, flashbots, bloxroute, gate-run, r10, preflight, seal]

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-29 close-out (gate run D, R10, SEAL-24b at 5725fe50); the phase-gate security re-check's T-24-11711, T-24-11214 and T-24-10515 (24-SECURITY.md), rulings D-598..D-601"
provides:
  - "AUD-EXIT-048 fixed: an exit attempt whose nonce is used with no visible receipt is decided from the wallet's transaction found on chain at that nonce"
  - "AUD-TX-052 fixed: the bloXroute nonce cancel records an anti-rug taker's hash and its own transfer, tagged, so neither becomes landed-not-ours or a trades row"
  - "T-24-10515: a real-path case asserts the exit poll is re-armed after the anti-rug watchdog gives up an upgrade"
  - "Gate run E pass (443 files, 2538/2538), R10 preflight pass after the last behaviour commit, SEAL-24c chained to SEAL-24b"
affects: [phase-24-gates, phase-24-verification]

actuals:
  tokens: 54400
  tasks: 6
  commits: 18
plan_head_before: 98856b180dd0df5e30b392676ee128a2bbfd2184
plan_head_after: 90de1a701402a38a6fb66858b77a3502adc1b4d6

tech-stack:
  added: []
  patterns:
    - "One bounded, resumable wallet-nonce block scan (src/utils/walletNonceScan.ts) decides both buy intents and exit attempts when the nonce is used and no own receipt is visible"
    - "Cancel and takeover hashes are recorded tagged; readers that treat a hash as the buy or the sale use only own hashes (ownIntentHashes)"

key-files:
  created:
    - src/utils/walletNonceScan.ts
    - test/realpath/triage/AUD-EXIT-048.test.ts
    - test/realpath/triage/AUD-TX-052.test.ts
    - .planning/audit/findings/AUD-EXIT-048.json
    - .planning/audit/findings/AUD-TX-052.json
    - .planning/audit/SEAL-24c.json
    - .planning/audit/inputs/phase-scan-24c.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-D/gate-run-E-a090291e/
    - .planning/phases/24-capital-safety-fixes/r9/24-30-preflight-rehearsal.json
  modified:
    - src/exitEngine.ts
    - src/bot.ts
    - src/utils/db.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/types.ts
    - test/realpath/triage/AUD-EXIT-034.test.ts
    - test/realpath/triage/AUD-EXIT-014.test.ts
    - .planning/audit/decisions/OD-54.json
    - .planning/audit/inputs/phase24-population.json
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/audit/OPERATOR-DECISIONS.md
    - .planning/phases/24-capital-safety-fixes/24-R10-PREFLIGHT-GAPS.json
    - .planning/ROADMAP.md
    - .planning/STATE.md

key-decisions:
  - "D-602..D-610 (slice 1), D-612..D-615 (slice 2), D-616..D-622 (slice 3), one line each below"

requirements-completed: [CAP-07, CAP-14, CAP-17]

duration: 8h45m wall (three slices, 2026-12-05 16:14 to 2026-12-06 01:01 local, one operator stop for the R10 run)
completed: 2026-12-06
status: complete
---

# Phase 24 Plan 30: Phase-gate regressions (AUD-EXIT-048, AUD-TX-052), gate run E, R10 and SEAL-24c Summary

**The exit side now decides a used nonce from the wallet's transaction found on chain, as the buy side already did, so a landed Flashbots sell with a slow receipt is no longer closed "not landed" and sold again. A bloXroute nonce cancel now records its own transfer and any anti-rug takeover, tagged, so neither one turns into a false "someone else used our nonce" result or a trades row. The full suite passed (2538/2538), the real-.env preflight passed after the last fix, and SEAL-24c verifies.**

## Findings fixed

| ID | Threat | Grade | Failing test (RED) | Fix | Record |
|----|--------|-------|--------------------|-----|--------|
| AUD-EXIT-048 | T-24-11711 (from d2660f2d, AUD-EXIT-034) | S2 / LOSS | a9ced62a | b1f370b8 | 98bcd56a |
| AUD-TX-052 | T-24-11214 (from 3ac51573, AUD-TX-039) | S3 / none | 34001ad6 | d030327b | d898067a |

- T-24-10515 (D-601): the case `watchdog-gave-up-upgrade-rearms-poll` was added in 1e83722d (Pinned-by AUD-EXIT-014.test.ts). It needed no behaviour change and is not a finding (D-610).

## Gates and operator runs

- **Gate run E** (20087c0c, record proofs/wave-D/gate-run-E-a090291e/): all 13 steps exit 0. 443 files, 2538 tests (unit 1231, integration 284, realpath 1023); 0 failed, 0 skipped, 0 todo, 0 unhandled. Recordings 158/158 matched. Census: 27 sites, 0 problems. Ledger vpu-20261206T000247-15400-f059f1, verdict untouched. GATE_FAIL=0.
- **R10 rehearsal** (fe2ed81c): run on a schema-7 copy. Result pass, copy unchanged, 0 secret values. Pending note 7 → 18. Preflight exit 1 is expected: the railed child has no network.
- **R10 operator run** (recorded 91e7b932 in 24-R10-PREFLIGHT-GAPS.json `operator_run_24_30`): the operator ran it after d030327b (SPEC AC-60), on 2026-12-06 at 01:53Z, run vpu-20261206T015343-6068-6855c1. Every setting is valid. ETH 6/0, and GLOBAL 1/0 with the db-schema 7 → 18 note. "Preflight passed: 7 checks across 2 chains", exit 0. data/ untouched (verdict untouched, manifest equal). The fresh backup 2026-12-05-2 was cross-checked read-only: its 17/17 entries equal the baseline.
- **SEAL-24c** (90de1a70, sealed_sha 6ec834d3, chained to SEAL-24b 5725fe50): the phase scan found 26 commits and 0 hits. Triage and phase24 through D both PASS at the sealed sha. The Task 6 verify passed: SEAL VALID, triage PASS, phase24 PASS.

## Decisions

- D-602: Between registration and fix, the phase24 check failed only on the new entry's own expected rules; it read PASS after each fix.
- D-603: AUD-EXIT-048 graded S2/LOSS (as AUD-EXIT-017), AUD-TX-052 S3/none (T-24-11214 found no money path); additions rows cite D-04 and D-57.
- D-604: The nonce scan is shared (src/utils/walletNonceScan.ts); bot.ts keeps its own cursor map, so buy behaviour is unchanged.
- D-605: AUD-EXIT-034.test.ts also asserts that the outcome's hash is B's buy.
- D-606: AUD-EXIT-048.test.ts uses only existing harness capabilities (no harness change).
- D-607: AUD-TX-052 dispatches the anti-rug exit after U's last relayed attempt, so the anti-rug exit takes the nonce over. The RED was proven on the pre-fix source without stash.
- D-608: AUD-TX-052 has three claims: live takeover, takeover at boot, and the cancel itself.
- D-609: The exit-attempt side of AUD-TX-052 is fixed in code with no dedicated test.
- D-610: Task 3 is reachable on today's code; the case asserts the observed re-arm, not which call armed it.
- D-612: Gate run E counted 2538 tests, not 2531, because the 7 extra come from a928d5b1 (Nyquist tests); I explained each one by comparing the per-file digest.
- D-613: The log noise in run E equals run D's: each warning comes from a test that injects a failure on purpose.
- D-614: The gate record is named after the gate head a090291e (code = 1e83722d).
- D-615: The operator line is unchanged; backup-state.ts picks a new folder (2026-12-05-2).
- D-616: The R10 record adds `operator_run_24_30`, `rehearsal_24_30`, `data_check.runs[1]` and `runs_index`, keeping the 24-29 keys its readers cite.
- D-617: The R10 record leaves out data/ file digests; the cross-check proves 17/17 entries equal the baseline.
- D-618: STATE progress 92/84; ROADMAP Phase 24 30/30, still In Progress.
- D-619: The renders were re-rendered before the seal (D-593), so the sealed sha is 6ec834d3.
- D-620: SEAL-24c's generator is a copy of SEAL-24b's; its decision groups are computed from the paths, with a coverage assert.
- D-621: reviewed_ruling uses the "none applied" wording (0 of 35 matched).
- D-622: The SUMMARY and the last hand-off land after the sealed sha, outside covers.

## Deviations from Plan

- D-607: the first RED draft read the cancel as the "taker". The fix run caught this before the RED commit, and I redrafted it.
- D-612: the expected test count in slice 1's hand-off was 7 short; the gap is explained above and was not a failure.
- Nothing else; no STOP besides the plan's own Task 5 checkpoint.

## Test files

- New: test/realpath/triage/AUD-EXIT-048.test.ts (fixedBug lagging-receipt-flashbots-partial-resold); test/realpath/triage/AUD-TX-052.test.ts (fixedBug takeover-read-landed-not-ours, takeover-read-landed-not-ours-at-boot, cancel-read-landed-not-ours).
- Changed: test/realpath/triage/AUD-EXIT-034.test.ts (outcome hash assertion); test/realpath/triage/AUD-EXIT-014.test.ts (new case watchdog-gave-up-upgrade-rearms-poll).
- Runs: slice 1 pinned set 69 files 245/245, scenarios 22/22, unit+integration 165 files 1515/1515. Gate run E 443 files 2538/2538. All with 0 failed and 0 unhandled.

## User Setup Required

Unchanged from 24-29:
- Run the live `npm run db:upgrade` (schema 7 → 18) with the bot stopped; it takes a fresh backup first.
- Before a live start, set DASHBOARD_PORT to a free port or quit Docker Desktop, because Docker Desktop holds 127.0.0.1:8080 and the .env has DASHBOARD_PORT=8080.
- `base` or `arbitrum` in ENABLED_CHAINS still refuses boot and preflight does not say so (AUD-DB-041, owner Phase 29). The current .env enables eth only.

## Next

Phase gates resume: the security re-check of T-24-11711 and T-24-11214, code review, the regression gate and the verifier. The phase is not marked complete.

## Self-Check: PASSED

- Files: SEAL-24c.json, inputs/phase-scan-24c.json, 24-R10-PREFLIGHT-GAPS.json (with `operator_run_24_30`), the gate-run-E record, r9/24-30-preflight-rehearsal.json, both new test files and walletNonceScan.ts are present.
- Commits a9ced62a, b1f370b8, 98bcd56a, 34001ad6, d030327b, d898067a, 1e83722d, 20087c0c, fe2ed81c, 91e7b932, e51cee15, 6ec834d3 and 90de1a70 are ancestors of HEAD.
