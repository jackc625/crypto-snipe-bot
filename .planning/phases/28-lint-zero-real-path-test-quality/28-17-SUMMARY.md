---
phase: 28-lint-zero-real-path-test-quality
plan: 17
subsystem: testing
tags: [real-path, exit-engine, balance-truth, no-double-sell, attempt-budget, exit-ops, vitest]
status: complete

requires:
  - phase: 28-16
    provides: the exit lock, watchdog and anti-rug rewrites; the PENDING map at 120 entries
provides:
  - test/realpath/modules/exit/attemptBudget.test.ts (the private attempt budget through the real loop)
  - test/realpath/modules/exit/failedExitBalanceTruth.test.ts (one case per false-returning branch of executeFullSell)
  - test/realpath/modules/exit/noDoubleSellReconcile.test.ts (the guard on the broadcast transaction)
  - test/realpath/modules/exit/exitLogOps.test.ts (renamed from opEnrichment)
  - AUD-TESTU-007 and AUD-TESTU-016 closed (phase-28 fixed records)
affects: [28-29 (AUD-TESTU-015), 28-34 (W2 gate)]

actuals:
  tokens: 43000
  tasks: 3
  commits: 5
plan_head_before: 516ad2cc95204064c47b0e714894f9ea5a68807b
plan_head_after: 3b5d21890618b17e87338567feb489dfaaf1474e

tech-stack:
  added: []
  patterns:
    - "A quote fault that spares the stored price probe, so a failed exit's re-armed poll can still price the position"
    - "A queued exit of a closed position: take the live monitor state from liveExitStates before a genuine close, then pass it as opts.monitor"

key-files:
  created:
    - test/realpath/modules/exit/attemptBudget.test.ts
    - test/realpath/modules/exit/failedExitBalanceTruth.test.ts
    - test/realpath/modules/exit/noDoubleSellReconcile.test.ts
    - test/realpath/modules/exit/exitLogOps.test.ts
  modified:
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-007.json
    - .planning/audit/findings/AUD-TESTU-016.json
  deleted:
    - test/unit/exitEngine/attemptBudget.test.ts
    - test/unit/exitEngine/failedExitBalanceTruth.test.ts
    - test/unit/exitEngine/noDoubleSellReconcile.test.ts
    - test/unit/exitEngine/opEnrichment.test.ts
    - test/helpers/exitSettleStub.ts

key-decisions:
  - "The attempt budget is tested on the ETH Flashbots route: with the real settle helper a passthrough send is held on its nonce until it settles and is never resubmitted, so a retry budget shows only on a private route"
  - "AUD-TESTU-016's branch list is taken from the code (executeFullSell, fullSellLocked and its steps), not from the plan's example list: 19 branches, 21 cases with the dust boundary's two sides"

duration: 19min
completed: 2026-12-21
---

# Phase 28 Plan 17: Exit attempt records, balance truth and reconcile tests on the real path Summary

Four exit test files (27 old cases) now run the real exit engine on the fake chain. The failed-exit file has one case per false-returning branch of executeFullSell. AUD-TESTU-007 and AUD-TESTU-016 are closed.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) attemptBudget | 0d687d9d | Real sendTxWithRetry, Flashbots strategy and reconcile loop on the ETH world. Retries 0 signs 1 attempt, retries 1 signs 2, and no explicit retries signs 4. Each run throws, with one budget-exhausted log |
| 2 failedExitBalanceTruth | 47582abb | 21 cases, one per false-returning branch (listed below). Each checks the exit_state row, the re-armed poll and the anti-rug registration of a held position, or the teardown of a closed one. `Fixes: AUD-TESTU-016` |
| 2 noDoubleSellReconcile | 72e2c4ad | Two exits at once. The guard finds the private sell landed late, so one sell is signed (the broadcast one), there is no fallback, and the second exit is refused at the sell lock. An anti-rug exit with inconclusive inclusion sends no fallback, the guard reconciled the broadcast hash and nonce, and the position stays failed-held, polled and registered |
| 3 exitLogOps (renamed opEnrichment) | e9915b08 | A landed full sell logs its submitted, executed and receipt-decoded ops with its hash. Three monitor-start cases: a working first quote (positive), a first quote that keeps failing (unbaselined, the renamed case), and a first quote that fails once (AUD-EXIT-002: baselines on the next good quote). `Fixes: AUD-TESTU-007` |
| 3 close | 3b5d2189 | AUD-TESTU-007 and AUD-TESTU-016 have phase-28 fixed records; `check.ts --stage triage` PASS |

The executeFullSell branches in failedExitBalanceTruth:
- **In executeFullSell:** the sell lock is held by another exit; an anti-rug upgrade is cancelled (its caller gave up); a queued exit's position closed first; routine retries are paused, plus the anti-rug bypass of the pause.
- **In fullSellLocked:** unknown DEX; no routine floor before signing; no floor after the exit-time approval.
- **In guardOrFallback:** private inclusion is inconclusive with the position held; the V2 fallback has no floor; the V3 fallback has no floor.
- **In closeAfterSell:** a sale left tokens.
- **In exitAfterError:** the anti-rug takeover preempted the exit; a dashboard sell was stopped by name; a lock wait ended before a signature; a lock wait ended after a signature; a thrown error where the balance re-read is 0 (torn down), still held (counted), or fails (assumed held); the dust boundary, at the threshold and one unit above it.

## Cases (27 old)

- **attemptBudget (7 old):**
  - 3 rewritten.
  - 1 merged: explicit retries=0 is the same call as the maxRetries 0 case.
  - 3 covered by exitInclusionLadder (anti-rug budget 1 and routine budget 2) and by submitWithReconciliation pins 715:4 (budget 0).
- **failedExitBalanceTruth (6 old):**
  - 5 rewritten, as 6 cases (the dust boundary is now two).
  - 1 merged: Test 5 into the thrown anti-rug case.
  - 15 branch cases are new.
- **noDoubleSellReconcile (4 old):**
  - 2 rewritten (the late land, now with the two concurrent triggers the plan names, and the anti-rug inconclusive case).
  - 1 merged (the broadcast-hash equality, now checked in both cases).
  - 1 covered (the routine inconclusive case, by failedExitBalanceTruth's inconclusive case).
- **opEnrichment (10 old), now exitLogOps:**
  - 2 rewritten (the full-sell ops, and the first-quote case renamed).
  - 2 new (the positive start, and AUD-EXIT-002).
  - 8 covered:
    - exit.full.failed by fullSellLocked 1319:8 (held);
    - zero-balance by fullSellLocked 509:8;
    - partial success by flashbots-v2-partial;
    - partial failure by executePartialSell 143:8;
    - resumed by AUD-BUY-002 failed-row-not-resumed-after-restart;
    - stop-loss by flashbots-v2-stop-loss;
    - trailing by pollExitStrategy 275:8 and flashbots-v2-trailing;
    - urgency by flashbots-v2-urgency.
- Every merged or covered case has its row in 28-PRUNE-LIST.md. Tally: unit 1251 (27 deleted), realpath 1331 (30 added).
- PENDING map: 120 → 116 entries.

## Checks run (once each per commit)

- **New test files, one run each:**
  - attemptBudget: 3/3.
  - failedExitBalanceTruth: 19/21 on the first run. The two dust cases timed out because the dust read was awaited without stepping the fake clock. After that fix, only those two cases were re-run: 2/2.
  - noDoubleSellReconcile: 2/2.
  - exitLogOps: 4/4.
- **On each commit:** `npm run typecheck` clean; `npm run check:realpath-mocks` with 0 violations and 0 stale entries; ESLint (no-unnecessary-condition off) clean on the new files and on test/realpath/modules/exit.
- **The plan's index-access typecheck** (`--noUncheckedIndexedAccess`): 0 errors in test/realpath/modules/exit/.
- **`check.ts --stage triage`:** PASS. Both closed findings are `fixed`, with phase-28 records.

## Findings

- **Closed:** AUD-TESTU-016 (fix commit 47582abb) and AUD-TESTU-007 (e9915b08).
- **New:** none. Every rewritten case passed on the real code.
- **Not closed here, as planned:** AUD-TESTU-015 (attemptBudget and failedExitBalanceTruth used to write process.env directly; the new files write none) closes in 28-29.

## Deviations from Plan

1. **attemptBudget runs on ETH (Flashbots), not Base (passthrough).** The old file faked settleUnderLock so a passthrough send could "miss" and be retried. With the real settle helper, a passthrough send is held on its nonce until it settles (mined, reverted or consumed) and is never resubmitted. So the budget shows only on a private route. The real-path file sends through the real Flashbots strategy and counts the signed bundles the relay received.
2. **Env through createScenario overrides, not vi.stubEnv** (the 28-16 precedent). The tests write no process.env: MEV_*_MAX_PRIORITY_FEE_GWEI, EXIT_ROUTINE_MAX_FAILURES and MEV_CONFIRM_WINDOW_MS go through the harness overrides.
3. **The AUD-TESTU-016 branch list comes from the code.** The plan's examples ("balance read fails, balance non-zero, row mismatch") are not all branches of executeFullSell, and there is no "row mismatch" return. The cases follow every `return false` of executeFullSell, fullSellLocked and their steps. That came to 21 cases, more than the old file's 6, because the finding asks for one per branch.
4. **noDoubleSellReconcile follows the plan's drive.** "Two concurrent sell triggers and a reconcile … one signed sell" is the first case. It also rewrites the old late-land case and carries the old broadcast-hash check.
5. **exitLogOps keeps the AUD-EXIT-002 cases** that test/realpath/triage/AUD-EXIT-002.test.ts also pins, because AUD-TESTU-007 names them (the rename, a positive case, an AUD-EXIT-002 case). The 8 other old op cases were deleted as covered (D-09).
6. **set-triage `--test-id` takes a finding ID, not a path.** It was left out, as in 28-16, and the test path is in the note.
7. **test/helpers/exitSettleStub.ts deleted** in the opEnrichment commit. It was the settle fake these exit tests shared, and no file used it after their deletion (the knip dead-file class). Not in the plan's file list.
8. **Task 2's verify:** only the two new files were run, not the whole test/realpath/modules/exit directory (CLAUDE.md: the changed code's own test files). The tracer gate was not re-run after Task 1's commit-time run (the 28-16 precedent).
9. **Gate script:** the only change to scripts/check-realpath-mocks.ts is the four PENDING entries removed.

No assertion was weakened to pass. No src/ file was changed.

## Notes for later plans

- test/unit/bot/noDoubleBuyReconcile.test.ts:7 still names the deleted test/unit/exitEngine/noDoubleSellReconcile.test.ts. It is a comment only and was left alone.
- The R16 cold-import item for noDoubleSellReconcile is resolved: its replacement imports no module cold in a test body.

## Self-Check: PASSED
