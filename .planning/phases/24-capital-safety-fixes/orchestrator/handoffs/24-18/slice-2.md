# 24-18 slice 2 hand-off (Tasks 4-6): the five findings fixed; Task 6 plain cases partly done; no SUMMARY yet

Stopped at a clean committed point. All three tasks' findings are fixed and recorded; Task 6's plain cases
(d), (i), (j) are in; cases (a), (b), (c), (e), (f), (g), (h) and the plan SUMMARY are left for a slice 3.

## Commits (slice 2)
- d786f56f behavior(24-18): dashboard sells bypass the routine retry pause and report the real reason a sell did not run (Fixes: AUD-EXIT-008)
- f7d116d6 docs(24-18): record AUD-EXIT-008 fixed
- de5aac2d test(24-18): AUD-API-015 RED emergency-sell-keeps-buying
- 1758bda8 docs(24-18): record AUD-API-015 confirmed
- f2b2a5bf behavior(24-18): Emergency Sell All pauses buying before it sells (Fixes: AUD-API-015)
- 58bb4d93 docs(24-18): record AUD-API-015 fixed
- 54569a21 test(24-18): AUD-API-004 RED ten claims
- c80843ec docs(24-18): record AUD-API-004 confirmed
- 35a405ba behavior(24-18): Emergency Sell All is one bounded, idempotent background job with progress, at anti-rug speed (Fixes: AUD-API-004)
- f1969233 docs(24-18): record AUD-API-004 fixed
- f094a588 test(24-18): Emergency Sell All plain cases (d), (i), (j)
- 100b3064 docs(24-18): register AUD-API-018 (S3 candidate)
- (this file) docs(24-18): slice 2 hand-off
`check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after every record.

## Findings fixed
- AUD-EXIT-008 (fix d786f56f; failing test = the Phase 23 knownBug claims, converted).
- AUD-API-015 (RED and fix f2b2a5bf).
- AUD-API-004 (RED 54569a21, fix 35a405ba; ten claims).
- New: AUD-API-018 (S3 candidate, no capital): unknown /api paths are answered 200 with the dashboard index page by
  the SPA catch-all (seen in the AUD-API-004 RED run: GET /api/controls/jobs/x answered 200 HTML).

## What the code does now
- Reasons operator-sell (force-sell) and operator-emergency (Emergency Sell All); neither is skipped by the routine
  pause; both take the sell lock and the nonce lock. executeFullSell fills an optional FullSellReport {sold, reason,
  why, heldBy, txHash}; the sell lock records its holder. Force-sell answers 409 `Force sell did not sell the
  position: <reason>`.
- Emergency Sell All: sets the global pause (paused_by emergency-sell, fsynced, broadcast with pausedAt) before it
  selects positions; then src/api/emergencyJob.ts runs one job (POST answers {jobId, reused, positionCount, paused} at
  once; GET /api/controls/jobs/:jobId). operator-emergency = anti-rug speed: 1 private attempt, anti-rug gas
  multiplier, 15% floor (floorFromQuote(sellQuoteForFloor, pctToBps(MEV_SELL_ANTIRUG_SLIPPAGE_PCT))) taken before the
  lock and again in the swap body right before signing, leg antirug-sell (approval and sell), priority lane ops
  operator.emergency-approve / operator.emergency-sell, both in TAKEOVER_ELIGIBLE_OPS.
- Budget (src/utils/exitBudget.ts): targetBlocks x blockTime + RPC_TIMEOUT_MS, plus PUBLIC_TX_WAIT_MS (eth 111 s, base
  81 s). Started by ensureApproval's beforeSign (allowance short) or the first sell/fallback body; checked in every
  body (withNonceLock atBody) and in the sell build; an expired check throws ExitAbort (re-thrown by
  escalatePrivateSell) -> handleNonClosingExit 'budget-expired' / 'no-sell-quote', countsAsFailure = signedAny.
- AUD-TX-032 hold (D-93/D-94): covered. Emergency acquisitions are priority-lane with the run's ticket, so the run hold
  keeps the wallet between the approval and the swap (log `nonce.lock.run-hold`: "the exit run of
  operator.emergency-approve keeps wallet ...").
- Dashboard: dashboard/src/lib/emergencyJob.ts (pure; startOrReuse, nextPoll, rowLabel), EmergencyJobPanel.tsx,
  ChainControls.tsx polls every second; PauseBanner shows "Paused by Emergency Sell All at <time>; press Resume to
  buy again".

## Tests run
- Task 4: realpath AUD-EXIT-008, AUD-API-001, AUD-EXIT-007, AUD-EXIT-013: 4 files, 19 tests, 0 failed, 0 unhandled;
  unit+integration 165 files, 1513 tests, 0 failed.
- Task 5: AUD-API-015 RED (knownBug matched), then after the fix AUD-API-015 + the 4 files above: 19 tests, 0 failed;
  unit+integration 165 / 1513, 0 failed; dashboard tsc clean.
- Task 6: RED 10/10 knownBug matched. After the fix: realpath AUD-API-004, AUD-API-015, AUD-EXIT-008, AUD-EXIT-007,
  AUD-API-001, txSettle, AUD-TX-002: 7 files, 69 tests, 0 failed; nonceLock, AUD-EXIT-004/011/024/026/013/014/001,
  AUD-TX-003: 9 files, 66 tests, 0 failed; unit+integration 166 files, 1524 tests, 0 failed, 0 unhandled;
  check-signing-census 0 problems; tsc (root and dashboard) clean. Plain cases: 3 tests pass; final AUD-API-004,
  AUD-API-015, AUD-EXIT-008, txSettle: 4 files, 35 tests, 0 failed.

## New and converted test files
- New: test/realpath/triage/AUD-API-015.test.ts, test/realpath/triage/AUD-API-004.test.ts (10 claims + cases d, i,
  j), test/realpath/triage/fixtures/AUD-API-004-emergency.ts, test/unit/emergencyJob.test.ts.
- Converted: AUD-EXIT-008.test.ts (2 claims fixedBug + a held-sell-lock reason case).
- Changed: AUD-EXIT-007.test.ts, AUD-API-001.test.ts (new replies; emergency cases read the job record),
  test/integration/api/controls.test.ts (job tests), test/realpath/txSettle.test.ts (eligibility covers
  operator-emergency).

## Decisions (D-143 onward)
- D-143: the FullSellReport out-parameter and the sell lock's holder name carry the real reason; no return-type change.
- D-144: Emergency Sell All always writes the pause row (paused_by emergency-sell), even over an existing pause; a failed
  pause write is reported and never holds the sells back.
- D-145: the budget's body check is withNonceLock's new atBody(op) hook (after the grant, before the body's first
  statement) rather than a line after each body's takeoverGrant() read; that read has no side effect, so the order is
  equivalent; an approval body starts the clock only through ensureApproval's beforeSign (allowance short).
- D-146: the emergency floor is quoted before the lock (no-sell-quote before any approval is signed) and again in the
  swap body before signing; the post-approval routine re-quote is skipped for operator-emergency.
- D-147: ExitAbort ('budget-expired' | 'no-sell-quote') is the one no-signature stop; counted only when the attempt
  signed something (an approval), once.
- D-148 (deviation): force-sell gets no job budget. With a budget its public fallback (the guaranteed exit) was cut off
  in the AUD-API-001 real-path run; each of its steps is already bounded (RPC timeouts, the settle wait, lock waits).
  It does send operator-sell and report reasons.
- D-149: the job is in memory and sequential, with no lock of its own; waiting-for-wallet is computed on read (selling,
  no body entered yet, wallet lock held); blocked positions are retried every 1 s once the takeoverBlocked mark clears;
  20 finished jobs kept. A position whose budget expired before broadcast is final failed-held while its exit finishes
  in the background (it signs nothing more).
- D-150: settling means a sell was signed (private, or the public fallback; the fallback's own approval signature also
  sets it).
- D-151 (deviation, claims): no-per-position-budget uses one position (the second-launch fixture has no sell path) and
  asserts the job finishing while the wallet is held; no-job-progress and budget-expiry-after-broadcast-final observe
  "no job record" (the route did not exist and the SPA catch-all answered 200) instead of a 404; the routine-settings
  claim measures up to the end of the private escalation.
- D-152: AUD-EXIT-007's emergency V3 case runs with PUBLIC_TX_WAIT_MS 180000: on its drive no block is mined once the
  bundle stops being due, so the no-double-sell guard waits its whole confirm window and the 111 s budget would end
  before the V3 fallback the case is about.
- D-153 (deviation, case j): run 1's held sell quote ends no-sell-quote, not budget-expired: every RPC call is cut at
  RPC_TIMEOUT_MS, which is shorter than the budget. A budget-expired outcome with nothing signed cannot be reached
  with one held call; the plan's premise for run 1 does not hold.

## Flags for the orchestrator / operator
- The D-48 budget formula does not include the no-double-sell guard's wait between the private attempt and the public
  fallback. When that wait is long, the budget stops the fallback: the position reads failed-held budget-expired and
  the routine monitor keeps it armed. Plan truth kept as written; worth an operator look.
- Gitignored, stale dashboard/src/**/*.js build outputs sit beside the .tsx files; Vite's default resolution picks .js
  first. Delete them before the dashboard visual check (24-20's operator checklist), or the old components render.

## What slice 3 needs (finish Task 6 and the plan)
- Plain cases still to write (plan Task 6 action): (a) takeoverBlocked stuck mark -> remaining positions blocked with
  nonce and owner op, no budget spent; (b) they sell once the mark clears; (c) a public buy stuck at the routine
  ceiling (takeoverBlocked false): nothing blocked, the job's sell takes the nonce over; (e) budget expired before a
  takeover body: signs nothing, grant left unsettled, the settling tx keeps its nonce; (f) AC-24 anti-rug settling:
  T waiting-for-wallet naming antirug.sell, never blocked, signs on the next nonce; (g) AC-24 mirror (anti-rug U
  dispatched while the emergency sell settles); (h) emergency approval wrap on a granted nonce (approve-at-buy ends
  preempted-by-antirug). Helpers: fixtures/AUD-API-004-emergency.ts (drivePublic, holdWalletLock, emergencyJobDriven,
  readJob), AUD-EXIT-004.test.ts (dispatchAntiRug, the base passthrough setups), fixtures/AUD-TX-002-two-tokens.ts.
  Note D-153: a single held RPC call cannot outlast the budget; build expiries from lock holds after a signed step.
- Then the plan SUMMARY (.planning/phases/24-capital-safety-fixes/24-18-SUMMARY.md): findings AUD-API-002 (bbabe8a2),
  AUD-BUY-011 (f81e09e9), AUD-EXIT-008 (d786f56f), AUD-API-015 (f2b2a5bf), AUD-API-004 (35a405ba); decisions D-135..;
  slice 1's deviations (the Pinned-by trailer on 82d2fa9d; D-140 after Start an HTTP-polled chain does not buy pairs
  launched while stopped) and this slice's; User Setup: the dashboard visual check (Stop/Start note, pause banner,
  Emergency Sell All job panel incl. settling and "sold (late)") goes to 24-20's operator checklist.
