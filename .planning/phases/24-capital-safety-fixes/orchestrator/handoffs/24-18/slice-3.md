# 24-18 slice 3 hand-off: budget fix, cases (a) (b) (c) (e) (f) (g) (h), SUMMARY. PLAN COMPLETE

## Commits (slice 3)
- 0d318375 behavior(24-18): the Emergency Sell All budget covers the private attempt's and the no-double-sell guard's confirm windows (Pinned-by: test/realpath/triage/AUD-API-004.test.ts)
- aaad159b test(24-18): Emergency Sell All plain cases (a) blocked, (b) retried, (c) takeover of a stuck buy, (e) expired takeover body, (f) and (g) AC-24 both ways, (h) approval wrap on a granted nonce
- (next) docs(24-18): plan SUMMARY and this hand-off

No finding fixed in this slice and nothing changed in the register. `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0.

## Budget fix
- RED: the new plain case "budget covers the miss confirmation" (eth V2, every bundle misses) failed on the old exitBudget.ts. The private attempt took 64.4 s (its first target block, then its own 45 s confirm window), the guard's 45 s window ran past the 111 s budget, the job read failed-held budget-expired, and no public sell went out (`expect(pub).toHaveLength(1)` got 0). With the fix it passes: the public fallback goes out at 112.7 s (deterministic fake clock), mines, and the position is sold, late false.
- Formula: attempts x (target blocks x block time + RPC_TIMEOUT_MS + R) + (R + RPC_TIMEOUT_MS) + PUBLIC_TX_WAIT_MS. R = reconcileInclusionBoundMs(confirm window) = MEV_CONFIRM_WINDOW_MS (read through buildReconcileConfig, sell leg, as the guard reads it) + 4 x RPC_TIMEOUT_MS. That makes 336 s on eth and 306 s on base with the test env (it was 111 / 81).
- The D-152 workaround is reverted: AUD-EXIT-007's emergency V3 case passes on the default PUBLIC_TX_WAIT_MS.

## Decisions and deviations (D-154 onward)
- D-154: besides the guard's window (the orchestrator's direction), the budget also counts each private attempt's own confirm window, because the measured attempt (64 s) was longer than its old 51 s term. This goes further than the literal direction, in the same direction, and changes nothing about what is sold or at what price.
- D-155: D-152's PUBLIC_TX_WAIT_MS 180000 override is removed.
- D-156: the budget (336 s) is now longer than NONCE_LOCK_PRIORITY_WAIT_MS (150 s). The two AUD-API-004 claims whose swap waits past the budget raise that bound above it (SWAP_WAIT_OUTLASTS_BUDGET). The fixedBug claims themselves are unchanged.
- D-157: (a), (b), (c) and (e) use the new fixture settleTestTx: a test op's plain public transaction settled by the graph's own settleUnderLock stands in for the anti-rug sell or the public buy. (a)/(b) use one position (D-151). (c) runs on base at a 6 gwei base fee (above BASE_MAX_GAS_PRICE_GWEI 5, below the anti-rug 15).
- test/integration/api/controls.test.ts: the mock eth context gets a tip schedule, because the budget calls buildReconcileConfig.
- Flag: after its approval was signed, a swap whose lock wait hits the priority bound reads `exit-error: withNonceLock wait timeout ... held by <op>` in the job, not `wallet-busy (<op>)`. Wording only; it counts once because the approval was signed. Not changed.
- Flag: a stalled position can now hold the sequential job for up to 336 s before the next position starts.

## Tests run
- Budget: the RED and GREEN runs above. Then AUD-API-004, AUD-EXIT-007, AUD-API-001, AUD-API-015: 4 files, 28 tests, 2 failed (the D-156 claims ended at the 150 s lock wait); after D-156, AUD-API-004 14/14. unit+integration: 166 files, 1524 tests, 3 failed (controls.test.ts: the mock context had no tip schedule, so buildReconcileConfig threw); fixed, controls.test.ts 11/11. tsc (tsconfig.json) clean.
- Cases: (a) (e) (f) (g) (h) passed on the first run. (c) failed twice in setup (the test send's nonce, then the test transaction mined before it was held); fixed in the test. Final AUD-API-004.test.ts: 1 file, 20 tests, 0 failed, 0 unhandled.

## New and changed test files
- test/realpath/triage/AUD-API-004.test.ts: the budget case, cases (a)/(b), (c), (e), (f), (g), (h); budget constants updated.
- test/realpath/triage/fixtures/AUD-API-004-emergency.ts: settleTestTx.
- test/realpath/triage/AUD-EXIT-007.test.ts: the D-152 override removed.
- test/integration/api/controls.test.ts: tip schedule on the mock context.

## What the next step needs
- The plan is complete: 24-18-SUMMARY.md is written. STATE.md and ROADMAP are not touched (D-120).
- Operator: the stale dashboard/src/**/*.js files (38, listed in the SUMMARY) must be deleted before 24-20's dashboard visual check.
