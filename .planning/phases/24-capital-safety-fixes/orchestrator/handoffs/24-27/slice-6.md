# 24-27 slice 6 hand-off (Tasks 5-6 and the repeated sell-alert item)

Executor: sequential, main working tree, Node 22.16.0. Base 5255e8fb.

## Commits (5255e8fb..)

- daba1a26 test(24-27): AUD-EXIT-035 RED (triage confirmed)
- 8ec028df behavior(24-27): every later attempt of a sell escalation is rebuilt when signed, with its own swap deadline (Fixes: AUD-EXIT-035)
- ae50f975 docs(24-27): AUD-EXIT-035 triage fixed
- 49511976 test(24-27): AUD-EXIT-037 RED (triage confirmed)
- 182aa4d6 behavior(24-27): a routine exit promoted to anti-rug during its public fallback sells it as an anti-rug sell (Fixes: AUD-EXIT-037)
- 7bc7d97f docs(24-27): AUD-EXIT-037 triage fixed
- 6f437a42 test(24-27): AUD-EXIT-038 RED (triage confirmed)
- 93be4b7d behavior(24-27): a pending anti-rug upgrade whose requester gave up takes the live requester's handoff and signal (Fixes: AUD-EXIT-038)
- 7b6fc5a8 docs(24-27): AUD-EXIT-038 triage fixed
- 45f9a1da test(24-27): AUD-EXIT-039 RED (triage confirmed)
- 57860741 behavior(24-27): an exit whose reset-to-zero approval an anti-rug op took over is cancelled as preempted (Fixes: AUD-EXIT-039)
- 15f74e8b docs(24-27): AUD-EXIT-039 triage fixed
- d2d06a2c test(24-27): AUD-EXIT-041 RED (triage confirmed)
- 89ffec25 behavior(24-27): a takeover approval over a short non-zero allowance that does not estimate resets to 0 on the lent nonce, then approves the amount on the next nonce (Fixes: AUD-EXIT-041)
- f4bbd9d3 docs(24-27): AUD-EXIT-041 triage fixed
- d383693c test(24-27): harness failAlerts (additive, self-tested)
- 5c57f4cd test(24-27): AUD-EXIT-046 RED (triage confirmed)
- 9c04d2c5 behavior(24-27): the five fire-and-forget exit alerts go through alertNoWait (Fixes: AUD-EXIT-046)
- 15b49bcd docs(24-27): AUD-EXIT-046 triage fixed
- e44e28ca test(24-27): AUD-EXIT-047 RED (registered: finding S3, OD-40, phase24 addition wave D; triage confirmed)
- 70f75075 test(24-27): AUD-TX-029's deadline pin reads each attempt's own deadline (the AUD-EXIT-035 sibling)
- 94800291 behavior(24-27): a missed private exit sell is alerted once per failure streak by the exit (Fixes: AUD-EXIT-047)
- 1a27dbf8 docs(24-27): AUD-EXIT-047 triage fixed
- 1b0dd242 test(24-27): the sendTxWithRetry handle pins carry `rebuild` (the AUD-EXIT-035 sibling)

## Findings fixed

AUD-EXIT-035 (8ec028df), AUD-EXIT-037 (182aa4d6), AUD-EXIT-038 (93be4b7d), AUD-EXIT-039 (57860741),
AUD-EXIT-041 (89ffec25), AUD-EXIT-046 (9c04d2c5), and the extra item, registered as AUD-EXIT-047 (94800291).
Triage printed RESULT PASS after each one and at the end. All 17 of the plan's findings are fixed now, plus
AUD-ANTIRUG-038 and AUD-EXIT-047. `grep -c "void sendCtxAlert(" src/exitEngine.ts` prints 0.

## What the next slice needs

1. Slice 7 = Task 7 (the fork replay) and the plan's SUMMARY. HEAD is this hand-off's commit.
2. New on the sell path in this slice:
   - `sendTxWithRetry` sets `BroadcastHandle.rebuild = txBuilder` on every send that brings no rebuild of its own.
     The exit's private sell, a partial sell and an approval each rebuild every later attempt (an approval rebuilds
     the same calldata).
   - `escalatePrivateSell` sets `missAlertByCaller: true`. The helper records a ceiling-hit or budget-exhausted end in
     `BroadcastHandle.missed`, and `PrivateSellResult.missed` carries it. fullSellLocked alerts it through
     `privateMissAlert` (op `exit.private.missed`, key `<routine|anti-rug>:private-miss` in the non-closing streak
     set).
   - New helper `adoptFallbackUpgrade` runs in both fallback swap bodies. New ops: `exit.fallback.public.upgraded`,
     `exit.fallback.public.upgrade-requote-failed`, `exit.antirug.upgrade-rejoined`, `exit.private.missed`.
   - `approvePrivatelyLocked` takeover branch: `approval.reset-first` with `takeover: true`, then
     `approval.private.taken-over` with amount 0, then the amount on the next nonce through `sendOneApproval`.
   - Harness: `failAlerts()` in test/realpath/harness/capture.ts (state field `alertFail`). Self-test:
     test/realpath/harnessAlertFail.test.ts.

### For slice 7 (the fork replay)

How the sell path changed in 24-26 and 24-27, by step of a full exit (src/exitEngine.ts fullSellLocked):
- Routine floor (24-16, D-28/D-32): it comes from a fresh sell quote before anything is signed, and is taken again
  after an exit-time approval. With no usable floor nothing is sent.
- The private sell (`submitPrivateSell`, then `escalatePrivateSell`, then `sendTxWithRetry`):
  - Every later attempt is rebuilt when signed and carries its own 60 s deadline (AUD-EXIT-035, this slice). On
    the fork, attempt 2's calldata differs from attempt 1's only in the deadline. A replay that compares the two
    signed sells byte for byte needs updating.
  - A missed escalation no longer sends the helper's alert. The exit sends `[... private sell not included]`
    once per streak (AUD-EXIT-047).
- No-double-sell guard (24-27 slice 5, AUD-EXIT-034): it runs inside the private sell's wallet-lock hold, as
  `submitPrivateSell`'s last positional parameter `afterMiss(missed)`. The lock is kept up to one more confirm
  window (45 s). `decideExitAttempt` resolves a used nonce whose own hashes are all bundles past their last target
  block as `not-landed` / `nonce-used-by-other`.
- bloXroute cancel (24-26 slice 6, AUD-TX-039): on BSC, when the private sell ends with its last relayed
  transaction open, it is cancelled under the lock before the fallback. That adds about one block (3 s); D-05
  replaces the cancel if it does not mine within PUBLIC_TX_WAIT_MS.
- V2 public fallback (24-27 slice 4, AUD-EXIT-030/031, D-250):
  - The floor is `floorFromQuote(sellQuoteForFloor(held), the reason's slippage)`. The quote is net of the
    position's measured sell tax, or of the chain maximum tax when none was measured.
  - It is never 0, for every reason. A failed or 0 quote, or a floor that rounds to 0, refuses the fallback (op
    `exit.sell.no-floor`, nonClosing `v2-fallback-no-floor`, counted when something was signed). The function now
    returns `{ sent: true, hash } | { sent: false, cause }` like the V3 one. `computePublicMinOut` is deleted.
  - Since this slice (AUD-EXIT-037), the swap body adopts a promotion. When the ticket was promoted it takes the
    floor again at the anti-rug slippage and prices the swap on `exitSettleLeg` (the anti-rug leg), in both
    fallbacks. fullSellLocked calls `adoptUpgrade()` again right before each fallback.
- Per-exit watchdog (24-27 slice 1, AUD-EXIT-032): the worker watchdog and the anti-rug dispatch give up at
  `exitGiveUpMs(ctx, reason)` = max(WATCHDOG_BUDGET_MS, exitLadderBudgetMs(ctx, attempts) + margin), not at
  60 s. That is 657 s on ETH and 843 s on BSC at the test/.env.test values. A replay that waited for a 60 s
  give-up now sees the fallback sign.
- Approvals: `ensureApproval` now throws `ExitPreemptedByAntiRug('approval')` on a `preempted-by-antirug` result
  (AUD-EXIT-039). The takeover approval resets first when the token needs it (AUD-EXIT-041).

Fork test files that call functions whose signature changed: only
test/fork/phase24/production-sell-replay.fork.test.ts calls the sell path.
- At line ~354 it calls `nonceAuthority.withNonceLock(ctx.chain.name, wallet.address, fn, opts)`, which is the
  current `withNonceLock(chain, walletAddress, op, opts)`.
- At line ~359 it calls `ee.ensureApproval(token, spender, amount, wallet.address, ctx, takeover, tokenAddress,
  { reason })`. `ExitSettleOpts.ticket` is optional, so this compiles.
- At line ~395 it calls `ee.submitPrivateSell(ctx, txBuilder, attempts, gasMultiplier, onFinality, lockOpts,
  undefined, leg)`. The later positional parameters (`onSigned`, `onTakeover`, `afterMiss`) are optional. With no
  `afterMiss` the replay runs no guard inside the lock, so it does not exercise slice 5's guard. Pass one if the
  replay should.
- `executePublicFallbackSell` and its V3 counterpart are not exported, and no fork file calls them.
- The other fork files (antiRugDetector, captureRehearsal, exitStatePersistence, ufv09-price-probe,
  realLaunchReplay) do not call these functions; antiRugDetector mocks src/exitEngine.
- `tsc -p tsconfig.fork24.json --noEmit` gives 0 errors at this HEAD, so the fork tests compile now. What slice 7
  must check is behaviour: the deadline rebuild, the absent helper alert, the watchdog bound, the guard's lock
  hold when `afterMiss` is passed, and the `{ sent, ... }` return of the V2 fallback if a replay reads it through
  executeFullSell. No fork test was run in this slice.

## Decisions and deviations

- D-474 (AUD-EXIT-035): the rebuild applies to every send without its own rebuild, not only sell escalations.
  A partial sell signs up to four attempts from one build, so it had the same expired deadline (a sibling). An
  approval rebuilds identical calldata. The exit attempt recorder records each hash's deadline at signing, so
  the rebuilt deadline is recorded. `sellDeadlineSec` and `partialDeadlineSec`, set after landing as now + 60, are
  still later than the real deadline (conservative).
- D-475 (AUD-EXIT-037): since slice 5 the guard runs before the existing `adoptUpgrade()`, so the review's exact
  window (a promotion during the guard reconcile) was already covered. The window that was still open is the
  fallback itself: its quote, its allowance read, its approval settle and its lock wait. The RED triggers the
  promotion at the fallback's allowance read. The fix adopts the promotion inside the swap body, before the
  takeover check. A failed requote at the anti-rug slippage keeps the routine floor and still sells on the
  anti-rug leg, with a log line: a usable floor beats no sale.
- D-476 (AUD-EXIT-038): only an aborted pending requester is replaced, and only by one that is not aborted. The
  promise is kept, so every requester gets the handoff's result. A live first requester keeps its handoff, as
  before.
- D-477 (AUD-EXIT-039): the RED is on Base (passthrough). T's leftover allowance is 1 raw unit, and one approve
  estimate fails, which forces reset-first. U's anti-rug exit takes the reset approval's nonce. The fake router
  does not check allowances, so under the bug T's sell over the short allowance mined in the harness. The claim
  counts the signed sell, not a revert.
- D-478 (AUD-EXIT-041): the takeover branch uses the same reset-first rule as the normal path. The new
  `needsResetCheck(current, amount)` is shared by both: non-zero and short, or unknown. Under the bug the
  passthrough pre-send simulation refused approve(amount) on the lent nonce, so nothing was sent and the nonce
  came back unused. The anti-rug exit failed, counted. The review's "reverts on chain" would need a relay without
  that simulation. The RED records `lentNonceApproves: 'none'`.
- D-479 (AUD-EXIT-046): the RED needs a notifier that throws, which the harness did not have. I added
  `failAlerts()` as an additive, self-tested harness capability in its own commit (d383693c), as the card
  allows. Its promises reject when a caller first attaches a handler. A promise discarded unhandled never rejects
  in the worker, so Vitest records no unhandled error, and it is counted as unobserved. The claim is on the
  decimals-unknown site, reached through a no-floor exit. The other four sites change the same way.
- D-480 (AUD-EXIT-047): registration.
  - Graded S3, capital none: misleading telemetry and an alert flood; no sale changes. Area EXIT, card OD-40
    (D-35, truthful exit alerts once per streak), additions row wave D.
  - The helper still logs and throws as before. It only skips the alert when the caller set
    `missAlertByCaller`, and only the exit's private escalation sets it.
  - The exit alerts the miss once per failure streak in the same set as the non-closing alerts. A landed sale or a
    close ends the streak.
  - The text names the no-double-sell check and the public fallback, and says nothing needs to be sent by hand.
  - Siblings left as they are: the partial sell's helper alert (no fallback follows, so "resubmit manually" is not
    contradicted) and the helper's other alerts (each reports a distinct fault).
- D-481 (D-59 sibling corrections, from the AUD-EXIT-035 rebuild):
  - AUD-TX-029 pinned both private attempts to one deadline. It now reads each attempt's own deadline, the
    second later, each sent inside its own.
  - test/integration/txManager.test.ts's three handle pins now include `rebuild: txBuilder`.
- Deviation: the AUD-EXIT-035 fix commit left AUD-TX-029 and the three integration pins red until 70f75075 and
  1b0dd242. Under D-260 those projects run at the end, and I did not run AUD-TX-029 with 035's siblings. I found
  them through 047's sibling run and the end-of-slice unit + integration run.
- Deviation (process, nothing committed): during the AUD-EXIT-039 debug I briefly overwrote the uncommitted test
  file with a stale file from the scratchpad, and restored it from my own backup before the RED run. The backup
  was in /tmp and is deleted.

## New and converted test files

- New, RED by knownBug first, then converted to fixedBug, all under test/realpath/triage/:
  - AUD-EXIT-035.test.ts: second-private-attempt-expired
  - AUD-EXIT-037.test.ts: promotion-during-fallback-priced-routine
  - AUD-EXIT-038.test.ts: live-dispatch-joins-aborted-upgrade
  - AUD-EXIT-039.test.ts: reset-leg-preempted-read-as-approved
  - AUD-EXIT-041.test.ts: takeover-approval-skips-reset-first
  - AUD-EXIT-046.test.ts: discarded-alert-rejection-unhandled
  - AUD-EXIT-047.test.ts: private-miss-alert-every-poll
- New harness self-test: test/realpath/harnessAlertFail.test.ts (3 tests).
- Changed: test/realpath/triage/AUD-TX-029.test.ts and test/integration/txManager.test.ts (pins). Harness:
  capture.ts, chain.ts, setup.ts and world.ts (failAlerts, additive).
- New register entries: .planning/audit/findings/AUD-EXIT-047.json, OD-40's `findings`, and a
  phase24-population.json `additions` row.

## Tests run (Node 22.16.0)

- Each RED ran once after its last edit, at its RED commit: 7 files, 7 claims, every knownBug observed.
- Each fix ran its own file plus close siblings, all green:
  - 035 with BUY-018, EXIT-032, -034, -007; unit mevStrategies and exitEngine
  - 037 with EXIT-014, -030, -031, -007, -010, TX-019, -037, -038
  - 038 with EXIT-014, ANTIRUG-003, -004; the 18 unit files that mock exitManager
  - 039 with EXIT-004, -024
  - 041 with TX-002, EXIT-024, -004, TX-036, -037, EXIT-039; unit exitInclusionLadder
  - 046 with EXIT-022, -021
  - 047 with TX-046, -029, EXIT-035, BUY-002, DB-003, TX-010, TX-018, EXIT-032, -034
  - The unit exit set after each fix that touches src/exitEngine.ts.
- Harness self-tests: harnessAlertFail, harnessAlertHold and harness.test.ts, 60/60.
- Pinned exit set: 75 realpath files, 210/210, 0 unhandled. The set: every AUD-EXIT, every AUD-API,
  AUD-ANTIRUG-002/-003/-004/-018/-038, exitAttemptKillPoints, the AUD-TX takeover set that exists (-002, -032,
  -036..-051), and the privateApproval files (AUD-EXIT-004, -024, -039, AUD-TX-002).
- test/realpath/scenarios alone: 4 files, 22/22. No recording changed, so nothing was re-recorded.
- unit + integration once: 165 files, 1511/1514. The 3 failures were the integration txManager handle pins
  (D-481), fixed in 1b0dd242; that file then passed 14/14. 0 unhandled.
- Whole realpath project, in the background with no other Vitest run: 238 files, 961/961, 0 unhandled (328 s). That is 230 + 7 new triage files + 1 harness self-test, and 951 + 7 + 3 tests.
- tsc on tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json: 0 errors. check-realpath-mocks: 0 violations.
  Triage: RESULT PASS stage=triage fail=0 pending=0.
- No fork test was run. No background run of mine is left running.
