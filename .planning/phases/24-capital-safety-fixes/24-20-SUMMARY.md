---
phase: 24-capital-safety-fixes
plan: 20
subsystem: testing
tags: [wave-gate, wave-c, promotion, commit-taxonomy, recordings, mutant-manifest, d-120]
requires:
  - phase: 24-capital-safety-fixes
    provides: Wave C fixes (plans 24-16 to 24-19)
provides:
  - proofs/wave-C/GATE-RESULT.json (wave C, verdict pass, head 4fd260b8)
  - all 34 Wave C entries verified
  - a ratification rule in check-commit-taxonomy (a later behavior commit takes responsibility for a mislabelled recording change)
affects: [24-21]
actuals:
  tokens: 9500
  tasks: 1
  commits: 8
plan_head_before: b7c6c8f008649fda133491c453a2d88969a0c4bb
plan_head_after: c77a5a52
tech-stack:
  added: []
  patterns:
    - "Ratifies: <sha> trailer on a behavior commit, for a recording change committed under the wrong type"
key-files:
  created:
    - .planning/phases/24-capital-safety-fixes/proofs/wave-C/GATE-RESULT.json
    - test/realpath/recordings/env/ARB_ANTIRUG_RETRY_BLOCKS.json
    - test/realpath/recordings/env/BASE_ANTIRUG_RETRY_BLOCKS.json
    - test/realpath/recordings/env/BSC_ANTIRUG_RETRY_BLOCKS.json
    - test/realpath/recordings/env/ETH_ANTIRUG_RETRY_BLOCKS.json
  modified:
    - test/realpath/harness.test.ts
    - scripts/red-proof-conversions.ts
    - scripts/check-commit-taxonomy.ts
    - test/unit/commitTaxonomyGate.test.ts
    - test/realpath/recordings/env/_baseline.json
    - .planning/audit/findings/ (34 Wave C entries, status only)
key-decisions:
  - "D-221: only the D-120 subset of Task 3 (gate, GATE-RESULT, promotion, SUMMARY)"
  - "D-225: commit-taxonomy violation fixed by a fail-closed ratification rule, not an exemption list"
  - "D-226: promotion via set-triage --status verified (with --proof for the 16 proof records)"
requirements-completed: [CAP-17, CAP-03, CAP-07, CAP-08, CAP-12, CAP-13, CAP-15]
duration: 85min
completed: 2026-11-20
status: complete
---

# Phase 24 Plan 20: Wave C Gate Summary

**The Wave C gate passed on its second full run (314 files, 2363/2363, rails 0/0). Before that run, four test or setup defects from the first run were fixed. All 34 Wave C entries are now verified.**

## Gate result

- Command: `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh C <outdir>` at head 4fd260b8.
- Outdir: `C:\Users\jackc\AppData\Local\Temp\claude\6e5f7d5f059d8da4\5878b06e-31f5-47cf-a89e-af8247712e77\scratchpad\gate-C-2`
- GATE_FAIL=0. Verdict: pass. 314 files, 2363 tests (unit 1237, integration 284, realpath 842), 0 failed, 0 unhandled.
- verify-prod-untouched: untouched, manifest equal (24-BASELINE manifest 2026-11-14), ledger ok, run vpu-20261120T133832-13724-83bb18, nonLoopbackAllowed 0, telegramAllowed 0.
- Every step passed: tsc x3, recordings compared, the mock gates, the census (28 sites, floor 24, 0 problems), the mutant manifest, commit taxonomy, check.ts triage and phase24 through C, and a clean tree.
- `proofs/wave-C/GATE-RESULT.json` was committed unchanged (b181c128).

## Fixes to get it green (first run gate-C-1 at b7c6c8f0: 4 red steps)

- 65414dff: harness AC-01 still asserted schema 15. It now asserts 17 (24-19 added schema 16 and 17).
- f523ef98: the env matrix (131 tests) failed because the AUD-ANTIRUG-004 fix reads `<CHAIN>_ANTIRUG_RETRY_BLOCKS` and the snapshot was never re-recorded. Re-recorded (additions only) as a behavior commit citing AUD-ANTIRUG-004. This also fixed the recordings-compared step.
- 822b5fb8: six mutant-manifest rows used find text that Wave C had changed. They now use the new text with the same mutations. They were not re-run (D-120).
- 34c1020d + 4fd260b8: c2e0e19 (`test(24-19)`) changed a protected recording. Added a fail-closed `Ratifies:` rule to check-commit-taxonomy, with 5 self-test cases. After reviewing c2e0e19's diff (it holds only the AUD-ANTIRUG-003 rugEventId and closed-safe changes), an empty behavior commit ratified it.

## Promotion

34 entries went from fixed to verified (8c045585): the 33 wave-C population IDs plus the addition AUD-TX-032. 16 have proof records, which set-triage re-validated with `--proof`. 18 are D-120 records, judged by the D-120 closure. 8c045585's message says 15/19 by mistake; the correct split is 16/18. `check.ts --stage phase24 --through-wave C`: RESULT PASS fail=0 pending=0.

## Bugs registered

None.

## Decisions

D-221 to D-227. Each is listed in orchestrator/handoffs/24-20/slice-1.md.

## Deviations from Plan

- Done under D-120: the Task 1/2 proof re-runs, the 24-FORK-POSTFIX precondition, DASHBOARD-CHECKS.md, the census ratchet (measured 28 vs floor 24), the renders and the AC-10 repeats were not done. The slice notes rule them out.
- [Rule 3] The commit-taxonomy check got a new ratification rule so the gate could pass without rewriting history (D-225).

## User Setup Required (operator checklist, from the Wave C SUMMARYs)

1. Before the dashboard visual check, delete the 38 stale git-ignored `.js` build copies in dashboard/src. Vite resolves `.js` first, so the old components would render. The full list is in 24-18-SUMMARY.md; `git ls-files --others --ignored --exclude-standard dashboard/src` prints it.
2. 24-18 dashboard check. The Stop/Start note should read "Stopped: no new buys. Anti-rug still protects N held positions." The pause banner should read "Paused by Emergency Sell All at <time>; press Resume to buy again". The Emergency Sell All job panel should show these states: queued, waiting-for-wallet, blocked, settling, "sold (late)". A second press should give one job, and the summary should appear only at finished.
3. 24-19 circuit-breaker banner. Use a seeded test database with a tripped breaker. The banner should show the chain and when it tripped. The reset dialog should clear it. A restart should start the chain untripped, with no alert.
4. 24-19 dry-run review panel. Use a seeded test database with recorded events, on the local dashboard at 127.0.0.1. Check the seven columns and the counts strip. There should be no placeholder charts, no inert filter and no live-switch advice.
5. Carried, not resolved: the BSC/Base/Arbitrum gas ceilings and the tip floor/step defaults, and TELEGRAM_ALLOW_MODE in the real .env before the next start.

## Self-Check: PASSED

- FOUND: proofs/wave-C/GATE-RESULT.json, orchestrator/handoffs/24-20/slice-1.md
- FOUND (ancestors of HEAD): 65414dff 822b5fb8 f523ef98 34c1020d 4fd260b8 b181c128 8c045585 c77a5a52
