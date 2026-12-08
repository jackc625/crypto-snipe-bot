---
phase: 24-capital-safety-fixes
plan: 18
subsystem: dashboard-controls
tags: [dashboard, chain-stop, emergency-sell, exit-engine, nonce-lock, takeover, budget]
requires:
  - phase: 24-17
    provides: handleNonClosingExit and the enumerated no-signature outcomes, exit attempts, stored-DEX resolution
  - phase: 24-16
    provides: sellQuoteForFloor, floorFromQuote, exitLegForReason, approve-at-buy
  - phase: 24-12
    provides: settleUnderLock takeover (D-57/D-58), TAKEOVER_ELIGIBLE_OPS, stuck marks (takeoverBlocked)
  - phase: 24-05
    provides: priority lane, nonceLockOptsForExit, lock-wait bounds
provides:
  - dashboard Stop pauses only the chain's DEX subscribers; anti-rug stays armed (AUD-API-002)
  - a stopped chain buys nothing from any source, checked again inside the nonce lock (AUD-BUY-011, src/chainStop.ts)
  - force-sell and Emergency Sell All bypass the routine pause and report why a sell did not run (AUD-EXIT-008)
  - Emergency Sell All pauses buying first (AUD-API-015)
  - Emergency Sell All as one bounded, idempotent background job with progress, at anti-rug speed (AUD-API-004)
  - the job's per-position budget covers the private attempt, the no-double-sell guard and one public settle
affects: [24-20, 29]
actuals:
  tokens: 51500
  tasks: 6
  commits: 26
plan_head_before: 6666cbc66fe666a620b5414a2d6607543484b0b4
plan_head_after: aaad159b5994025690071d0af8cdf0a25d80d969
key-files:
  created: [src/chainStop.ts, src/api/emergencyJob.ts, src/utils/exitBudget.ts, src/utils/exitAbort.ts, dashboard/src/lib/emergencyJob.ts, dashboard/src/components/EmergencyJobPanel.tsx]
  modified: [src/api/routes/controls.ts, src/api/routes/chains.ts, src/api/server.ts, src/bot.ts, src/telegramListener.ts, src/exitEngine.ts, src/utils/txSettle.ts, src/utils/nonceAuthority.ts, src/utils/txManager.ts, src/utils/mevStrategies/reconciliation.ts, src/utils/mevStrategies/flashbots.ts, dashboard/src/pages/ChainControls.tsx, dashboard/src/components/PauseBanner.tsx, dashboard/src/components/ChainStatusCard.tsx]
key-decisions:
  - "D-154: the emergency budget counts each private attempt's own confirm window and the no-double-sell guard's, each at reconcileInclusion's longest run"
  - "D-155: D-152's PUBLIC_TX_WAIT_MS 180000 workaround in AUD-EXIT-007 removed"
requirements-completed: [CAP-12, CAP-13, CAP-17]
status: complete
completed: 2026-11-20
---

# Phase 24 Plan 18: Dashboard controls and Emergency Sell All Summary

Stop leaves anti-rug armed and stops every buy source; dashboard sells bypass the routine pause and say why
they did not run; Emergency Sell All pauses buying, then runs one bounded, idempotent background job at anti-rug
speed (15% floor, anti-rug leg and ceiling, priority lane, D-58 takeover) whose budget reaches its own public
fallback.

Commit counts: `commits` is `git rev-list --count` from plan_head_before to plan_head_after. It includes two
orchestrator commits (639d6b62 chore(24), 97cbbc83 docs(24)) and leaves out this SUMMARY and the slice-3 hand-off.

## Findings fixed (D-120: recorded with set-triage, `check.ts --stage triage` RESULT PASS after each)

| Finding | Failing test | Fix commit |
| --- | --- | --- |
| AUD-API-002 | Phase 23 knownBug claims (AUD-API-002.test.ts) | bbabe8a2 |
| AUD-BUY-011 | 67428554 | f81e09e9 |
| AUD-EXIT-008 | Phase 23 knownBug claims (AUD-EXIT-008.test.ts) | d786f56f |
| AUD-API-015 | de5aac2d | f2b2a5bf |
| AUD-API-004 | 54569a21 (ten claims) | 35a405ba |

Registered: AUD-API-018 (S3 candidate, no capital impact): the SPA catch-all answers unknown /api paths with
200 and the index page (100b3064).

Budget fix (slice 3, 0d318375, `Pinned-by: test/realpath/triage/AUD-API-004.test.ts`). The old budget was
target blocks x block time + RPC_TIMEOUT_MS + PUBLIC_TX_WAIT_MS (111 s on eth). It ended inside the
no-double-sell guard's confirm window on default settings: the private attempt took 64.4 s, the guard waited
45 s, and the job read failed-held budget-expired with no public sell. With the fix, the public fallback goes
out at 112.7 s and the position sells. The new budget is attempts x (target blocks x block time + RPC_TIMEOUT_MS
+ R) + (R + RPC_TIMEOUT_MS) + PUBLIC_TX_WAIT_MS. R is MEV_CONFIRM_WINDOW_MS, read through buildReconcileConfig as
the guard reads it, plus 4 x RPC_TIMEOUT_MS. That makes 336 s on eth and 306 s on base with the test env. RED
check: the new case failed on the old exitBudget.ts (no public sell) and passes with the fix.

## Decisions
- D-135: onRestart queues resume('dex'), plus a register for any missing DEX, before its first await. A Stop pressed during Start wins.
- D-136: owner-less contexts (unit stubs only) remove no listeners on Stop; the stopped flag blocks their buys.
- D-137: under D-120, Task 3's named-mutation RED runs and the flip-gate steps were not run.
- D-138: src/chainStop.ts (registerSingleton) holds the only copy of the stopped state; server.ts no longer keeps its own Set.
- D-139: the in-lock re-check covers the chain stop and the global pause, after submitBuyTx's last await, on both intent paths.
- D-140: a restarted HTTP poller reads from its restart head and never rescans below it.
- D-141: Telegram drops for a stopped chain are neither routed nor marked processed. Residual: a Stop pressed during the factory reads marks that address processed on that chain.
- D-142: deliberate buys (a separate operator script) do not read the per-chain stop.
- D-143: the real reason travels in a FullSellReport out-parameter plus the sell lock's holder name.
- D-144: Emergency Sell All always writes the pause row (paused_by emergency-sell). A failed write is reported and never holds the sells back.
- D-145: the budget's body check runs in withNonceLock's atBody hook. An approval body starts the clock only through ensureApproval's beforeSign.
- D-146: the emergency floor is quoted before the lock and again in the swap body before signing.
- D-147: ExitAbort ('budget-expired' | 'no-sell-quote') counts as a failure only when the attempt signed something.
- D-148 (deviation): force-sell has no job budget. Every step is already bounded, and a budget cut off its public fallback.
- D-149: the job is in memory and sequential with no lock of its own. waiting-for-wallet is computed on read; blocked positions are retried every 1 s; 20 finished jobs are kept.
- D-150: a position reads settling once any sell was signed.
- D-151 (deviation, claims): no-per-position-budget uses one position. no-job-progress and budget-expiry-after-broadcast-final saw no job record (200 from the SPA catch-all) where the plan expected a 404.
- D-152: superseded by D-155.
- D-153 (deviation, case j): run 1 ends no-sell-quote, not budget-expired, because every RPC call is cut at RPC_TIMEOUT_MS, which is shorter than the budget.
- D-154: the budget counts the guard's confirm window (orchestrator direction) and also each private attempt's own confirm window, because the measured attempt (64 s) was longer than its old 51 s term. Each window counts at reconcileInclusion's longest run (reconcileInclusionBoundMs). This goes further than "add the guard window", in the same direction: the job can reach its own fallback. What is sold and at what price do not change.
- D-155: AUD-EXIT-007's emergency V3 case runs on the default PUBLIC_TX_WAIT_MS again.
- D-156: the budget is now longer than NONCE_LOCK_PRIORITY_WAIT_MS (150 s). The two claims whose swap waits past the budget (no-per-position-budget, budget-runs-from-first-acquisition) raise that bound above the budget so the budget ends the wait.
- D-157: cases (a), (b), (c) and (e) use settleTestTx: a test op's transaction settled by the real settleUnderLock stands in for the anti-rug sell or public buy. (a)/(b) use one position (D-151's reason). (c) runs on base (passthrough) at a 6 gwei base fee, above BASE_MAX_GAS_PRICE_GWEI, instead of eth.

## Deviations
- Slice 1: the AC-42 test commit 82d2fa9d carries a `Pinned-by` trailer, which is meant for behavior commits only. Harmless; not amended.
- Slice 1: D-140. After Start, an HTTP-polled chain does not buy pairs launched while it was stopped (this matches the WS side).
- Slice 2: D-148, D-151, D-152 (superseded), D-153.
- Slice 3: D-154 (budget term beyond the literal direction), D-156, D-157. The integration controls test's mock eth context now has a tip schedule, because the budget calls buildReconcileConfig.
- Not done under D-120: named-mutation RED runs for cases (a) to (j), revert proofs, the flip gate, the full realpath suite.

## Flags
- The budget is a cap. A position whose exit stalls now holds the sequential job for up to 336 s (eth, default keys) before the next position starts. Each step of the exit is still bounded on its own.
- After its approval was signed, a swap whose lock wait hits NONCE_LOCK_PRIORITY_WAIT_MS reads `exit-error: withNonceLock wait timeout ... held by <op>` in the job, not `wallet-busy (<op>)`. It counts once (the approval was signed). Only the wording is affected.

## Test files
- New: test/realpath/triage/AUD-API-015.test.ts, test/realpath/triage/AUD-API-004.test.ts (10 claims, plain cases a to j, the budget case), test/realpath/triage/fixtures/AUD-API-004-emergency.ts, test/unit/emergencyJob.test.ts.
- Converted (fixedBug): AUD-API-002.test.ts, AUD-BUY-011.test.ts, AUD-EXIT-008.test.ts, AUD-API-015.test.ts, AUD-API-004.test.ts.
- Changed: test/realpath/wsOwner.test.ts (AC-42 c, d), AUD-API-001.test.ts, AUD-EXIT-007.test.ts, test/realpath/txSettle.test.ts, test/integration/api/chains.test.ts, test/integration/api/controls.test.ts, test/integration/killswitchCheckpoints.test.ts.
- Slice 3 runs: AUD-API-004.test.ts 20 tests, 0 failed, 0 unhandled. AUD-API-004, AUD-EXIT-007, AUD-API-001, AUD-API-015: 4 files, 28 tests (the 2 claim failures fixed by D-156, then AUD-API-004 re-run green). unit+integration 166 files, 1524 tests: 3 controls failures fixed by the tip schedule, then controls.test.ts 11/11. tsc clean.

## User Setup (carried to 24-20's operator checklist)
1. Before the dashboard visual check, delete the stale, git-ignored `.js` build copies next to the `.tsx` files in dashboard/src. Vite resolves `.js` first, so the old components would render. There are 38 (list with `git ls-files --others --ignored --exclude-standard dashboard/src`): App.js, main.js; components/ ChainBadge, ChainStatusCard, ConfirmDialog, EmergencyConfirmDialog, EventFeed, ExposureDonut, FilterChips, Layout, LoginForm, PauseBanner, PnLChart, PositionTable, RiskGauge, Sidebar, StatCard, StatusDot, TimeRangeSelector, TradeTable (.js); components/anti-rug/ AntiRugExitDetailModal, AntiRugMonitorTile, AntiRugStateBadge, CircuitBreakerBanner, CircuitBreakerResetModal, FrontrunDistributionPanel, GapDetectedBanner, WsHealthIndicator (.js); hooks/ WebSocketContext, useApi, useWebSocket (.js); pages/ ChainControls, Login, Overview, RiskExposure, TradeHistory (.js); types/api.js; utils/formatters.js.
2. Dashboard visual check: the Stop/Start note ("Stopped: no new buys. Anti-rug still protects N held positions."), the pause banner ("Paused by Emergency Sell All at <time>; press Resume to buy again"), and the Emergency Sell All job panel (queued, waiting-for-wallet, blocked, settling, "sold (late)", one job on a second press, a summary only at finished).

## Self-Check: PASSED
