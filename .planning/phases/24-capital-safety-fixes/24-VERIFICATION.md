---
phase: 24-capital-safety-fixes
verified: 2026-11-20T18:30:00Z
status: gaps_found
score: 3/7 must-haves verified
covered_files:
  - .env.example
  - .planning/phases/24-capital-safety-fixes/24-01-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-01-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-02-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-02-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-03-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-03-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-04-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-04-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-05-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-05-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-06-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-06-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-07-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-07-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-08-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-08-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-09-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-09-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-10-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-10-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-11-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-11-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-12-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-12-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-13-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-13-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-14-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-14-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-15-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-15-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-16-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-16-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-17-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-17-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-18-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-18-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-19-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-19-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-20-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-20-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-21-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-21-SUMMARY.md
  - dashboard/src/components/ChainStatusCard.tsx
  - dashboard/src/components/EmergencyConfirmDialog.tsx
  - dashboard/src/components/EmergencyJobPanel.tsx
  - dashboard/src/components/PauseBanner.tsx
  - dashboard/src/components/PositionTable.tsx
  - dashboard/src/components/RiskGauge.tsx
  - dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx
  - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
  - dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
  - dashboard/src/hooks/WebSocketContext.tsx
  - dashboard/src/hooks/useWebSocket.ts
  - dashboard/src/lib/emergencyJob.ts
  - dashboard/src/pages/ChainControls.tsx
  - dashboard/src/pages/Overview.tsx
  - dashboard/src/pages/RiskExposure.tsx
  - dashboard/src/types/api.ts
  - package.json
  - scripts/check-commit-taxonomy.ts
  - scripts/check-knownbug-flips.ts
  - scripts/check-real-db-migration.ts
  - scripts/db-upgrade.ts
  - scripts/deliberate-buy.ts
  - scripts/fork-capture.ts
  - scripts/fork-results-extract.ts
  - scripts/preflight.ts
  - scripts/red-proof-conversions.ts
  - scripts/revert-proof.ts
  - scripts/signing-census-exceptions.json
  - scripts/verify-prod-untouched.ts
  - src/alphaDrop.ts
  - src/anti-rug/allowlist.ts
  - src/anti-rug/circuitBreaker.ts
  - src/anti-rug/detector.ts
  - src/anti-rug/dryRunOutcomes.ts
  - src/anti-rug/events.ts
  - src/anti-rug/exitTrigger.ts
  - src/anti-rug/health.ts
  - src/anti-rug/lpBaseline.ts
  - src/anti-rug/types.ts
  - src/api/emergencyJob.ts
  - src/api/helpers/positions.ts
  - src/api/routes/antiRug.ts
  - src/api/routes/chains.ts
  - src/api/routes/controls.ts
  - src/api/routes/health.ts
  - src/api/routes/risk.ts
  - src/api/server.ts
  - src/api/ws/handler.ts
  - src/bot.ts
  - src/chainRegistry.ts
  - src/chainStop.ts
  - src/config.ts
  - src/exitEngine.ts
  - src/main.ts
  - src/preflight.ts
  - src/riskManager.ts
  - src/telegramListener.ts
  - src/utils/abis.ts
  - src/utils/amounts.ts
  - src/utils/boundedRequest.ts
  - src/utils/db.ts
  - src/utils/dbPath.ts
  - src/utils/dbSchema.ts
  - src/utils/envNumber.ts
  - src/utils/exitAbort.ts
  - src/utils/exitBudget.ts
  - src/utils/exitManager.ts
  - src/utils/exitWatchdog.ts
  - src/utils/honeypot/bytecodeScan.ts
  - src/utils/logRange.ts
  - src/utils/mevStrategies/bloxroute.ts
  - src/utils/mevStrategies/flashbots.ts
  - src/utils/mevStrategies/passthrough.ts
  - src/utils/mevStrategies/reconciliation.ts
  - src/utils/mevStrategies/types.ts
  - src/utils/minOut.ts
  - src/utils/nativeCurrency.ts
  - src/utils/nonceAuthority.ts
  - src/utils/notifier.ts
  - src/utils/positionDex.ts
  - src/utils/positionRef.ts
  - src/utils/privateApproval.ts
  - src/utils/processLock.ts
  - src/utils/provider.ts
  - src/utils/redact.ts
  - src/utils/safetyProviders/goplus.ts
  - src/utils/safetyProviders/lockShare.ts
  - src/utils/safetyProviders/mudra.ts
  - src/utils/safetyProviders/unicrypt.ts
  - src/utils/tokenSafety.ts
  - src/utils/txManager.ts
  - src/utils/txSettle.ts
  - src/utils/withTimeout.ts
covered_digest: "v4:sha256:6ddbba49d5a9198e4c853d841f6905082246d5627bf226a2940974c1d19e88c3"
behavior_unverified: 0
overrides_applied: 1
overrides:
  - must_have: "Every CAP item closes with proof: a real-path test written RED before the fix goes GREEN after it, and a separate reviewer re-runs that proof independently"
    reason: "Operator rulings D-61 option 4 (2026-11-16, author proves once, wave gates validate records, no independent re-run of every proof), D-120 (2026-11-20, the failing test(NN) commit before the Fixes: commit is the proof for Wave B/C fixes after 24-17 Task 9) and D-252 (the removed process checks recorded as accepted risks in 24-SECURITY.md, T-24-10801, T-24-11501, T-24-12001, T-24-12004). The ROADMAP wording was never amended to match; the override records that gap. Confirm this override is the operator's wish before relying on it."
    accepted_by: "operator (rulings D-61, D-120, D-252 in 24-CONTEXT.md)"
    accepted_at: "2026-11-20T00:00:00Z"
gaps:
  # ---- the 18 code-review criticals (24-REVIEW.md CR-01..CR-18; verdict and reachability from 24-REVIEW-VERIFY.md) ----
  - truth: "SC2 (CAP-05, D-01/D-63): monitoring cannot be silently stopped; a boot failure after the listeners start alerts and shuts down in a controlled way"
    status: failed
    reason: "CR-01 (NARROWER; critical). resumeAntiRugMonitoring at bot.ts:3653 and the per-position registerAntiRugPosition at bot.ts:5040 are not contained. Any throw after the DEX listeners start (step 4) goes to escalateStartupFailure (main.ts:124): stderr line, process.exit(1), no Telegram alert, no controlled shutdown, positions unmonitored. Reachable on the ETH WS path only on a DB error or unexpected throw (RPC failures in registration are caught). Confirmed present at HEAD (bot.ts:3653 is a bare await)."
    artifacts:
      - path: "src/bot.ts"
        issue: "lines 3653, 5040-5047, 5084: anti-rug resume has no per-position or per-chain containment; post-listener boot failures use the startup path, not onUnhandledRejection"
      - path: "src/main.ts"
        issue: "lines 124-128, 212: escalateStartupFailure exits at once"
    missing:
      - "try/catch per registration at bot.ts:5040 and around :3653 with a per-block retry and an alert (as the exit resume at 3638-3644 is contained)"
      - "once step 4 has run, route any boot failure to alert + beginControlledShutdown, not escalateStartupFailure"
  - truth: "SC2 (CAP-05, D-01, D-ALERTS): the alert that says the bot stopped / positions are unmonitored actually arrives"
    status: failed
    reason: "CR-02 (NARROWER; critical). notifier.ts:98-104 and :135-141 send every alert with parse_mode Markdown and only log a failure. An alert whose raw error text has an odd count of _ (ethers code=CALL_EXCEPTION etc.), unpaired * or backtick, or is over 4096 chars gets HTTP 400 and is lost. The escalate, BOT STOPPED, alertAntiRugNotArmed and BUY LANDED bookkeeping alerts all embed raw err.message. Confirmed at HEAD (notifier.ts:98-106 has no 400 fallback). No test can see it (the rail refuses axios.post under Vitest)."
    artifacts:
      - path: "src/utils/notifier.ts"
        issue: "no plain-text retry on a 400 parse failure; both send paths"
      - path: "src/bot.ts"
        issue: "escalate (4597), 5509-5511, 5540-5542, 1162, 3622, 4561, 4578, 1304 pass raw error text"
    missing:
      - "on HTTP 400 resend without parse_mode (or escape interpolated reasons) in both notifier send paths"
      - "pass error text through sanitizeReason in escalate, onUnhandledRejection, onUncaughtException, alertAntiRugNotArmed"
      - "a unit test that drives the notifier's 400 branch with a stubbed axios (the rail currently hides it)"
  - truth: "SC3 (D-26, CAP-17 AUD-BUY-001): a deliberate buy is refused at signing time by pause or the circuit breaker, on both its private and public legs"
    status: failed
    reason: "CR-03 (CONFIRMED; critical). The only signing-time guard is refuseDeliberateAtSign at bot.ts:1452 (private leg). The public leg's locked body (bot.ts:1746-1779) checks no pause, no circuit breaker, no Stop. Plan 24-13's own truth says executeDeliberateBuy re-runs every guard inside the lock before signing; that holds for the first leg only. Reachable when a deliberate buy runs and Pause is pressed or the breaker trips during the private leg (about 2-3 minutes): the full deliberate amount is bought on the public mempool. Confirmed at HEAD (code read: bot.ts:1746-1779)."
    artifacts:
      - path: "src/bot.ts"
        issue: "public leg lock body at 1746-1779 has no refuseDeliberateAtSign / isChainStopped"
    missing:
      - "refuseDeliberateAtSign + isChainStopped (throw DeliberateBuyRefused) at the top of the public-leg lock body, with excludeReservation so the buy's own intent is not counted"
      - "real-path test: Pause or breaker trip during the private leg, assert nothing public is sent"
  - truth: "SC3 (CAP-01, D-63): after a shutdown begins no new buy is signed, so no landed buy is left unmonitored"
    status: failed
    reason: "CR-04 (NARROWER; critical). isShuttingDown() is read only by the watchers and holdWhileBuyCanLand; claimBuy (bot.ts:510), refuseIfStoppedOrPaused (bot.ts:672) and the deliberate legs never read it, and runShutdownCleanup does not stop the HTTP pollers or the Telegram handler. A snipe already past claimBuy when a waiting shutdown begins can sign inside the grace window (up to about 6 s) and land with no exit monitor or anti-rug. Narrow on the operator's setup (pollers off with WS; Telegram allowlists empty): one 0.001 ETH snipe; the intent row lets the next start reconcile."
    artifacts:
      - path: "src/bot.ts"
        issue: "claimBuy 510-525, refuseIfStoppedOrPaused 672-675, runShutdownCleanup 5444-5487: no shutdown refusal"
    missing:
      - "isShuttingDown() refusal in refuseIfStoppedOrPaused, claimBuy and both deliberate legs"
      - "runShutdownCleanup stops every registered HTTP poller before waiting on drains"
  - truth: "SC4 (CAP-03, OD-14, D-250, T-24-11805): the V2 public fallback refuses a 0 floor like V3 and never sells with amountOutMin 0"
    status: failed
    reason: "CR-05 (NARROWER; critical; the D-250 item). computePublicMinOut returns 0n for a 0 quote (exitEngine.ts:957, code read: line 955-956 'if (expectedOut <= 0n) return 0n') and for a floor that rounds to 0 (:962-963). executePublicFallbackSell uses it at three sites (:1258, :1326, :1374) and the D-57 takeover send reuses the floor (:1342). The caller at :3157-3165 has no !sent branch. Every exit reason reaches it, including Emergency Sell All where D-48 says never 0. Reachable only for a dashboard force-sell or Emergency Sell All of a V2 position after a missed private sell into a drained pool; at most 1 wei of proceeds exposed and a drained-pool swap usually fails gas estimation. Confirmed at HEAD."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "computePublicMinOut 941-966 and callers 1258, 1326, 1374; no refusal branch at 3157-3165"
    missing:
      - "sellQuoteForFloor + floorFromQuote with refusal (return { sent:false, cause }), add 'v2-fallback-no-floor' to NonClosingReason and nonClosingAlertText, handle !sent at 3157-3165 and in rebuildAntiRug"
      - "delete computePublicMinOut's two return 0n branches"
      - "real-path test: V2 fallback into a drained pool signs nothing for every reason; then a fork replay re-run, because the post-fix replay (24-FORK-POSTFIX) predates 24-17 to 24-19 edits and this change"
  - truth: "SC4 (CAP-03): the V2 public fallback floor is executable on a taxed token (net-of-tax quote, as 24-16 made for the private floors)"
    status: failed
    reason: "CR-06 (NARROWER; critical). The fallback calls router.getAmountsOut(heldBalance, path) on the gross amount at exitEngine.ts:1255, :1325, :1373, not sellQuoteForFloor (:1031-1060). For a V2 token taxed above about 5% (buy gate allows 10%) every routine public fallback reverts with INSUFFICIENT_OUTPUT_AMOUNT and counts as exit-error toward the routine pause. Only the guaranteed exit is broken; private sells use the net quote. Confirmed at HEAD (getAmountsOut at 1255/1325/1373)."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "gross quote at 1255, 1325, 1373"
    missing:
      - "same change as CR-05: thread the position ref into executePublicFallbackSell and use sellQuoteForFloor"
      - "real-path test: a 7% taxed V2 token's fallback floor is executable"
  - truth: "SC2 and SC4 (CAP-03, D-EXIT-INCLUSION): after a missed private sell the guaranteed public fallback is reachable on the anti-rug and routine-worker paths"
    status: failed
    reason: "CR-07 (CONFIRMED; critical). executeFullSell passes the caller's give-up signal into every acquisition including the fallback (exitEngine.ts:2572). The watchdog is WATCHDOG_BUDGET_MS 60000 (envNumber.ts:294-302) for both the worker and exitTrigger (:84-86, :330-338). A missed private attempt reaches the fallback at about 100 s (anti-rug, 1 attempt) or about 160 s (routine, 2 attempts); withNonceLock rejects at once on an aborted signal (nonceAuthority.ts:508), so the fallback never signs and the exit is counted exit-error. The guaranteed exit therefore runs only for dashboard sells."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "2572, 3079-3083, 1287/1336/1460/1505: signal aborts at 60 s before the fallback's acquisitions"
      - path: "src/anti-rug/exitTrigger.ts"
        issue: "84-86, 330-338: antiRugBudgetMs is the flat 60 s setting"
      - path: "src/utils/envNumber.ts"
        issue: "WATCHDOG_BUDGET_MS min 1, description 'must exceed one 45 s confirm window plus margin'"
    missing:
      - "size each exit's watchdog from its own ladder (dashboardSellBudgetMs / exitBudget.ts:98 plus margin) for the worker and antiRugBudgetMs()"
      - "boot and preflight check refusing WATCHDOG_BUDGET_MS below that bound (links CR-17)"
      - "real-path test: a missed private anti-rug sell still signs the public fallback; the D-93 run-hold reuse of WATCHDOG_BUDGET_MS (nonceAuthority.ts:315) checked"
  - truth: "SC4 (every held position is monitored): a force-sell or Emergency Sell All refused by the sell lock leaves the exit monitor armed"
    status: failed
    reason: "CR-08 (NARROWER; critical). controls.ts:124 and emergencyJob.ts:184 clear the position's timers, then call executeFullSell; when tryAcquireSellLock fails because a partial sell holds the lock, exitEngine.ts:2592-2595 returns false and re-arms nothing, and executePartialSell's finally re-arms only on upgrade-cancelled. Stop-loss, trailing and the 30-minute urgency exit stay off until restart; anti-rug stays. Reachable only once partial-sell tiers are configured (PARTIAL_SELL_TARGETS empty today). Confirmed at HEAD (exitEngine.ts:2589-2595 has no rearm)."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "2592-2595 refusal branch; 4485-4495 partial-sell finally"
    missing:
      - "rearmPollIfHeld in the refusal branch for non-anti-rug reasons; backstop in executePartialSell's finally"
  - truth: "SC4 (CAP-03, D-04): the no-double-sell guard cannot misread a concurrent transaction as the exit having landed"
    status: failed
    reason: "CR-09 (NARROWER; critical). submitPrivateSell releases the wallet lock when the escalation returns; the guard's 45 s reconcile (exitEngine.ts:3079-3137) runs outside the lock. Another transaction that takes the freed nonce (a buy or approval) makes the guard read landed-not-ours, skips the fallback and counts a failure; decideExitAttempt (:3794-3822) recognises only own exit hashes so the attempt stays open forever and hasUnresolvedExitAttempt (:4282) blocks every partial take-profit for the position, with a permanent EXIT UNRESOLVED alert. A timing race on today's setup."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "3079-3138 guard outside the lock; 3794-3822 decideExitAttempt; 4282-4285 partial gate"
    missing:
      - "treat latest > nonce with every own hash past lastTargetBlock and no own receipt as not-landed (nonce-used-by-other); run the guard inside the lock or drop it"
  - truth: "SC4 (CAP-13, CAP-17 AUD-ANTIRUG-005): after a restart every held position's downtime window is backfilled for rug logs"
    status: failed
    reason: "CR-10 (CONFIRMED; critical). resumeAntiRugMonitoring registers positions one at a time and each registration awaits startChainAntiRugListener, which awaits backfillSinceLastSeen with an address filter holding only the positions registered so far (detector.ts:849, :1078, :1647) and then moves the checkpoint to the head (:1671). Every position after the first loses its downtime window; a rug while the bot was off is never evaluated and nothing alerts. Reachable with at least 2 open positions at restart and downtime of 7,200 blocks or less. The AUD-ANTIRUG-005 tests use a single position."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "849, 1076-1079, 1600, 1647-1672"
      - path: "src/bot.ts"
        issue: "5040-5047 (Step 3), 5084 (Step 4)"
    missing:
      - "register all positions with a deferArm option and run one backfill per chain in Step 4, or backfill each address from the boot checkpoint"
      - "real-path test with two positions where the rug is on the second"
  - truth: "SC4 (D-40, CAP-17 AUD-ANTIRUG-003/-004/-021): a rug whose evaluation fails is retried, not closed as safe"
    status: failed
    reason: "CR-11 (CONFIRMED; critical). An unknown verdict (one RPC error) leaves the event open; closeCompleteRugEvents (detector.ts:406-421, code read: sets closed-safe at 419) then closes it at the next block, the heartbeat moves the checkpoint past it, nothing retries or alerts. Backfill and HTTP-poll close and checkpoint at once; a V3 Burn whose grace evaluation is unknown is deleted from pendingV3Burn first (:2755). A partial liquidity pull is never exited. Reachable whenever the single evaluation of a rug's logs hits an RPC error, on any chain."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "399-423, 1666-1671, 1806-1812, 2611-2624, 2687-2701, 2755"
    missing:
      - "treat unknown as not evaluated: keep the event open, hold the checkpoint, re-evaluate within retryBlocks, alert once if the bound is exhausted; re-queue a V3 Burn on unknown"
      - "real-path test: one injected RPC error at evaluation, rug still acted on or alerted"
  - truth: "SC4 (D-40, AC-43): a confirmed rug stays pending and is retried each block within a bound; an RPC error cannot drop it"
    status: failed
    reason: "CR-12 (CONFIRMED; critical). ANTIRUG_CONFIRM_BLOCKS is at least 1 so every live exit uses scheduleConfirmBlocksGate. The gate's re-read throwing logs 'aborting dispatch (fail-closed)' and returns (detector.ts:2444-2455, code read), with the event already claimed unsafe; and getBlockNumber at :2411 after claim() rejecting leaves the event claimed with no gate. A confirmed three-signal rug is dropped for good on one RPC error."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "2411, 2416, 2444-2455, 2587-2602, 2666-2678"
    missing:
      - "keep the gate armed on a re-read error within a bound, alert when exhausted; compute the confirm block inside the handler or release the claim on a throw"
  - truth: "SC4 (CAP-13, OD-11): each chain's first WebSocket connection recovers if its handshake stalls"
    status: failed
    reason: "CR-13 (CONFIRMED conditional; critical). The opening deadline exists only in #awaitOpen (reconnects). create() builds the first socket and calls #watch(..., null) with no timer (provider.ts:266-275, code read); a boot-time handshake that stalls after TCP accept never emits close, so no reconnect, no lifecycle event, no alert; anti-rug and the DEX listeners are dead for the session while health reads starting. Reachable only if the first handshake stalls after accept (refused, reset and timeout paths reconnect)."
    artifacts:
      - path: "src/utils/provider.ts"
        issue: "266-275 create(), 428-453 #watch with settle=null, 545-564 #awaitOpen"
    missing:
      - "opening deadline in create() (RPC_TIMEOUT_MS, terminate, enter the reconnect loop); anti-rug reads owner.reconnecting / isUp at registration and arms its 60 s timer and gap flag"
  - truth: "SC2 (CAP-11, D-57/D-58): an anti-rug takeover of a settling transaction on Flashbots still sells when the lender mines one or two blocks later"
    status: failed
    reason: "CR-14 (NARROWER; critical). The Flashbots taker checks for a lost race once, right after signAndSubmit (flashbots.ts:342-352, :567); when the lender mines at the first target block +1/+2 the shared helper's reconcile (reconciliation.ts:1466-1481) reports landed-not-ours and throws (:1526-1531); the exit's guard 2a repeats it and skips the public fallback (exitEngine.ts:3096-3137). The anti-rug attempt ends unsold; the next retry cannot sell until about 105 s after dispatch. Delayed, not never. No test drives a lender mining after the taker signed."
    artifacts:
      - path: "src/utils/mevStrategies/flashbots.ts"
        issue: "342-352, 567"
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "1466-1481, 1526-1531"
    missing:
      - "in submit(), keep polling priorHashMined until waitUntilCannotLand passes, then re-sign on an uncached nonce; or pass priorHashes into submitWithReconciliation"
      - "real-path test: Flashbots taker, lender mined at first target block +1"
  - truth: "SC2 (CAP-11, CAP-10): the takeover of a settling nonce is lent only to an op of the same chain"
    status: failed
    reason: "CR-15 (NARROWER; critical). The lock key is the wallet address only and every chain signs with one PRIVATE_KEY, so a settle on chain A lends its nonce, previousBid and ceilings to a chain-B anti-rug op (nonceAuthority.ts:809; txSettle.ts:128 isTakeoverEligibleOp tests the op name only, :296, :529); payload.chain is set but never read by a taker (exitEngine.ts:608-618). With equal nonces on two chains the chain-B sell fails (legacy vs EIP-1559 replacementBid throws) or is capped at chain A's ceiling and the lender stops replacing. Stuck marks are also address-only. Not reachable on an ETH-only setup; fires once a second chain is enabled. No ruling covers cross-chain takeover."
    artifacts:
      - path: "src/utils/nonceAuthority.ts"
        issue: "809 key by address; 415-423 stuck marks keyed by address"
      - path: "src/utils/txSettle.ts"
        issue: "128, 296, 423-444, 510-533"
    missing:
      - "carry chain on the waiter, filter in eligibleWaiter and lendToPriorityFor, refuse a grant whose payload.chain differs; key stuck marks by chain:wallet; or record a ruling that one lock across chains is intended"
  - truth: "SC2 (CAP-11): a lost-race re-sign signs on the uncached next nonce"
    status: failed
    reason: "CR-16 (NARROWER; critical). passthrough.ts:268, flashbots.ts:347 and bloxroute.ts:197 call provider.getTransactionCount(wallet.address, 'latest'), answered from ethers' 250 ms request cache; the code documents the hazard itself (reconciliation.ts:1238-1243, exitEngine sendAsTakeover). A re-sign can land on the just-consumed nonce and fail. Rare on ETH; the attempt retries next block. Confirmed at HEAD (all three lines present)."
    artifacts:
      - path: "src/utils/mevStrategies/passthrough.ts"
        issue: "268"
      - path: "src/utils/mevStrategies/flashbots.ts"
        issue: "347"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "197"
    missing:
      - "export freshNonce from reconciliation.ts (:1211) and use it at all three sites"
  - truth: "SC3 (CAP-06, D-22): a mistyped timing setting refuses boot instead of switching off exits"
    status: failed
    reason: "CR-17 (NARROWER; critical). WATCHDOG_BUDGET_MS has min 1 (envNumber.ts:294-302, code read), NONCE_LOCK_PRIORITY_WAIT_MS min 1000 (:119-127) and NONCE_LOCK_WAIT_MS min 1000 (:109-117), while their own descriptions say they must exceed 45 s or about 120 s or about 384 s. WATCHDOG_BUDGET_MS=60 (seconds typed as ms) is accepted and abandons every anti-rug and worker exit; collectEnvProblems and the R10 preflight pass it. Only on misconfiguration; settings are at defaults today."
    artifacts:
      - path: "src/utils/envNumber.ts"
        issue: "109-127, 290-302; no cross-key check"
    missing:
      - "raise each lower bound to the invariant its comment states and add a cross-key rule (WATCHDOG_BUDGET_MS greater than MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS) in assertEnvNumbers and collectEnvProblems"
  - truth: "SC1 (CAP-17): a finding closes as fixed only with a real fix commit and a RED run on record"
    status: failed
    reason: "CR-18 (CONFIRMED; critical; not a runtime path). validateProofRecord accepts a kind 'finding' record with fixCommits [] and no provedAt: the want, ancestor, claims, test-file hash, assertion and RED-run checks all sit behind conditions that are skipped (revert-proof.ts:484-514, code read). check.ts p24Closure (check.ts:1247-1269) closes pre-D-120 fixed entries only through that validator. No committed record exploits it. Gate-tool hole, no direct money impact."
    artifacts:
      - path: "scripts/revert-proof.ts"
        issue: "470-523"
      - path: ".planning/audit/tools/check.ts"
        issue: "1122-1136, 1247-1269"
    missing:
      - "kind finding requires at least one fix commit and a 40-hex provedAt; self-test case: fixCommits [] with no provedAt and two GREEN runs must be INVALID"
  # ---- warnings with money impact, grouped by subsystem for the gap-closure plans (full ID table in the report body) ----
  - truth: "G1 anti-rug detector and WebSocket owner (CAP-13, CAP-12, OD-11, D-41/D-44): checkpoint, reconnect and health never claim coverage that is not there"
    status: failed
    reason: "Warnings WR-18, WR-19, WR-20, WR-21, WR-22, WR-23, WR-52 (with CR-10..CR-13). Checkpoint advances with no live rug-log subscription and no alert (WR-18); reconnect backfill bound races the new subscription so a block can go unread (WR-19); pending escapes and confirm gates are memory-only while the checkpoint passed their event, so a restart drops a failing escape (WR-20); gap flag starts closed so a heartbeat before the first backfill can skip the whole downtime (WR-21); N HTTP pollers per chain and health stuck at connected (WR-22); an owner open-then-close race leaves a dead socket with isUp true (WR-23); Start during a reconnect leaves the DEX subscribers paused and starts an HTTP poller (WR-52)."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "1010-1023, 1036-1079, 1409-1432, 1494-1557, 1728-1778, 2476"
      - path: "src/utils/provider.ts"
        issue: "397-404, 445-458, 517-543, 589, 681-683"
      - path: "src/bot.ts"
        issue: "3692-3701 onRestart branches on ctx.wsProvider, null mid-reconnect"
    missing:
      - "fixes as written in 24-REVIEW.md WR-18..WR-23 and WR-52; one real-path test per item in the same plan as CR-10..CR-13"
  - truth: "G2 exits (CAP-03, CAP-15, D-03/D-31/D-57): every held position's sells are bounded and not blocked by bookkeeping"
    status: failed
    reason: "Warnings WR-10, WR-11, WR-12, WR-13, WR-14, WR-16 (with CR-05..CR-09). Private sell attempt 2 reuses one build with a 60 s deadline and is already expired (WR-10); exit_failure_count never resets so the 'consecutive' pause is cumulative and disables stop-loss (WR-11); a promotion after the private leg leaves the fallback priced and floored as routine (WR-12); a second anti-rug dispatch joins a pending upgrade carrying the first dispatch's aborted signal (WR-13); ensureApproval treats a taken-over reset-to-zero approval as approved (WR-14); the D-57 takeover approval skips reset-first and burns the lent nonce for nothing (WR-16)."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "541-602, 830-835, 2353-2409, 3048"
      - path: "src/utils/exitManager.ts"
        issue: "94-160"
      - path: "src/utils/privateApproval.ts"
        issue: "126-174"
    missing:
      - "fixes as written in 24-REVIEW.md WR-10..WR-14 and WR-16, in the same plan as CR-05..CR-09 (same lines in exitEngine.ts)"
  - truth: "G3 wallet lock, settle and relays (D-04, D-05, D-33, D-57/D-58): the lock is held until the nonce is decided, stuck wallets are marked and alerted, alerts never delay a money action"
    status: failed
    reason: "Warnings WR-24, WR-25, WR-26, WR-27, WR-28 (with CR-14..CR-16). The lock is released while the last bloXroute attempt or a timed-out passthrough broadcast can still land (WR-24); a dead Flashbots takeover hash permanently switches off the lender's replacement ladder with no stuck mark or alert (WR-25); a failed replacement broadcast is retried silently every poll with duplicate hashes and a growing intent record (WR-26); failed block reads count as empty scans and can report our own mined transaction as nonce-consumed (WR-27); the settle loop awaits Telegram alerts inside the wallet lock before the next money action, against D-33 (WR-28)."
    artifacts:
      - path: "src/utils/txSettle.ts"
        issue: "311, 331, 336-392, 435-440, 486-509, 530-541"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "322-324 with reconciliation.ts:1533-1565"
      - path: "src/utils/mevStrategies/passthrough.ts"
        issue: "207-224"
    missing:
      - "fixes as written in 24-REVIEW.md WR-24..WR-28, in the same plan as CR-14..CR-16"
  - truth: "G4 buy path, boot and alerts (CAP-01, CAP-14, D-12, D-14, D-26, D-46, D-63): a buy that should be refused is refused, and a landed buy is always armed"
    status: failed
    reason: "Warnings WR-01, WR-02, WR-03, WR-04, WR-06, WR-07 (with CR-01..CR-04). The honeypot bytecode gate reads only EIP-1967 proxies, so EIP-1167 clones and beacon proxies pass unscanned (WR-01; the upgradeability residual also goes back to the operator per D-STOP-THE-LINE); snipe escalation attempts 2-4 and the deliberate private attempt 2 sign without re-checking pause or Stop (WR-02); the deliberate buy ignores the dashboard Stop because a null claim is ignored (WR-03); arming a landed buy skips the exit monitor when the intent has no pool recorded (WR-04, the plan's own comment at bot.ts:1972-1975 promises otherwise); snipes start before intents are reconciled and SIGINT/SIGTERM handlers are installed only at the end of boot (WR-06); GoPlus and Mudra lock reads have no wall-clock bound, a stall of 47 s or more on every ETH V2 snipe, which leaves the AUD-BUY-016 fix incomplete (WR-07)."
    artifacts:
      - path: "src/utils/honeypot/bytecodeScan.ts"
        issue: "145-164"
      - path: "src/bot.ts"
        issue: "349-365, 626-641, 3218-3221, 3535-3537, 3773, 4229-4232, 4282-4286"
      - path: "src/utils/safetyProviders/goplus.ts"
        issue: "46-53 (and mudra.ts:37-41, tokenSafety.ts:249-286)"
    missing:
      - "fixes as written in 24-REVIEW.md WR-01..WR-04, WR-06, WR-07; operator question on upgradeable proxies"
  - truth: "G5 settings, DB and risk (CAP-06, D-19/D-21/D-22/D-54): settings that disable a safety signal are refused, risk figures are right, the live database is not rewritten by a refused load"
    status: failed
    reason: "Warnings WR-30, WR-31, WR-32, WR-33, WR-34, WR-35 (with CR-17). ANTIRUG_LP_REMOVAL_PCT allows 100 which makes signal 1 unable to fire (WR-30; envNumber.ts:534-542 max 100, code read); the refuse-older-schema path closes a read-write WAL connection and checkpoints the live database, breaking D-54 and the verify-prod-untouched proofs (WR-31; db.ts:40-49, code read); schema 10 is not idempotent and a re-run multiplies buy amounts by 10^18, safe today only because db:upgrade wraps it (WR-32; dbSchema.ts:296-309, code read); a pending position with an unknown token total reads as zero exposure so held capital is hidden from the caps (WR-33); five MEV keys still parse with parseInt/parseFloat and silently fall back (WR-34; reconciliation.ts:1642/1648, code read); .env.example still says MAX_TOTAL_EXPOSURE sums ETH and BNB (WR-35; .env.example:65-66, code read)."
    artifacts:
      - path: "src/utils/envNumber.ts"
        issue: "534-542"
      - path: "src/utils/db.ts"
        issue: "40-49 (and dbPath.ts:356-358)"
      - path: "src/utils/dbSchema.ts"
        issue: "296-309, 646-648"
      - path: "src/riskManager.ts"
        issue: "91-96, 140-149"
      - path: ".env.example"
        issue: "65-66"
    missing:
      - "fixes as written in 24-REVIEW.md WR-30..WR-35; the schema-10 guard must land before the operator's real 7 to 17 db:upgrade"
  - truth: "G6 API and dashboard (CAP-12, D-44, D-46, D-48): Emergency Sell All completes, and the dashboard tells the operator the truth about protection, pause and P&L"
    status: failed
    reason: "Warnings WR-36 to WR-40, WR-42, WR-45 to WR-51, WR-53. One throwing position aborts the rest of Emergency Sell All and can leave a zombie running job (WR-36); a persistent stuck mark keeps the job alive so later presses never select newer positions (WR-37); blockingMark ignores the chain (WR-38); a sell can be signed after the job marks it budget-expired (WR-39); a failed Emergency pause is never shown (WR-40); the Stop note claims anti-rug protection without checking it (WR-42); the 503 fail-closed pause answer is discarded (WR-45); rejected WebSocket upgrades have no socket error listener, an unauthenticated crash-to-shutdown race (WR-46); position rows resolve the trade id by token and chain so Force Sell can post the wrong id (WR-47); an unavailable value shows the whole cost as a loss (WR-48); the Anti-Rug tile always says monitoring is active (WR-49); breaker headline says last hour for any window (WR-50); the 24h P&L card counts open positions as full losses (WR-51); the served dashboard build is from 2026-05-27 and predates Phase 24, and tsc -b regenerates .js copies that shadow the .tsx (WR-53; verified: dashboard/dist dated May 27, 38 ignored .js copies, no noEmit in dashboard/tsconfig.json)."
    artifacts:
      - path: "src/api/emergencyJob.ts"
        issue: "134-137, 208-233, 244-261"
      - path: "src/api/ws/handler.ts"
        issue: "47-87"
      - path: "src/api/helpers/positions.ts"
        issue: "88-89"
      - path: "dashboard/src/pages/ChainControls.tsx"
        issue: "116-155"
      - path: "dashboard/tsconfig.json"
        issue: "no noEmit"
    missing:
      - "fixes as written in 24-REVIEW.md for the IDs above; rebuild dashboard/dist and delete the shadow .js copies before the operator dashboard checks"
  - truth: "G7 tooling (CAP-17, SC1, T-24-12002): the gates that close findings cannot pass wrongly"
    status: failed
    reason: "CR-18 plus warnings WR-54, WR-55, WR-56, WR-57. The flip gate ignores Vitest's exit status (WR-54, dormant since D-120); R9 on the real 7 to 17 range checks most tables by row count only (WR-55); R9 and the R10 rehearsal never run the real db:upgrade sequence of BEGIN EXCLUSIVE plus runLegacyDataUpgrade (WR-56); malformed Ratifies lines are silently ignored instead of reported ratification-invalid, which is the one silent-ignore gap of the D-251 review of 34c1020d and the item T-24-12002 closes on (WR-57; check-commit-taxonomy.ts:100, code read). The D-251 review found both gate-tool commits (34c1020d, 822b5fb8) sound otherwise."
    artifacts:
      - path: "scripts/check-knownbug-flips.ts"
        issue: "218-283"
      - path: "scripts/check-real-db-migration.ts"
        issue: "949-992, 956-980"
      - path: "scripts/check-commit-taxonomy.ts"
        issue: "100, 382-388, header 22-26"
    missing:
      - "fixes as written in 24-REVIEW.md WR-54..WR-57 and CR-18"
  # ---- register and traceability ----
  - truth: "SC5 and the phase goal: no confirmed S0/S1 finding remains open before any move begins, and the register and REQUIREMENTS.md say so truthfully"
    status: failed
    reason: "check.ts --stage phase24 passes (fail 0, pending 0) and the register is clean except the escalated AUD-SCRIPTS-002, but the seven confirmed-as-written criticals (CR-03, CR-07, CR-10, CR-11, CR-12, CR-13, CR-18) and the eleven narrower ones are capital-safety defects in code the phase marked fixed and none is in the audit register. D-STOP-THE-LINE says a confirmed capital-safety finding is re-surfaced and registered (the operator has chosen fix plans). REQUIREMENTS.md marks only CAP-05, CAP-11 and CAP-18 Complete and leaves the other 15 Pending although all 21 SUMMARYs list requirements-completed; CAP-05 and CAP-11 are marked Complete while CR-01, CR-02, CR-14 and CR-15 break them."
    artifacts:
      - path: ".planning/audit/findings/"
        issue: "no record for CR-03/05/07/10/11/12/13 (and the narrower criticals)"
      - path: ".planning/REQUIREMENTS.md"
        issue: "lines 43-60 and 218-235: checkboxes and traceability not reconciled with the gaps"
    missing:
      - "register the confirmed criticals as findings owned by the gap-closure plans so check.ts --stage phase24 fails until each is fixed with a RED-first real-path test"
      - "reconcile CAP checkboxes after closure; reopen CAP-05 and CAP-11 now"
deferred:
  - truth: "SC1 census wording: every signing site is under withNonceLock (AUD-SCRIPTS-002: 12 unlocked sites in scripts/addLiquidity.ts, scripts/deploySepoliaTest.ts, scripts/recover-sell-ladys.ts; 0 in src/)"
    addressed_in: "Phase 29"
    evidence: "Operator escalation ESC-SCRIPTS-01 ('Acknowledge. Decide in phase 29'); ROADMAP Phase 29 requirements include HYG-03 (scripts audited, signing scripts go through the nonce lock or are guarded by the process lock); SC5 allows an explicit operator escalation"
behavior_unverified_items: []
# Closed 2026-12-05 (plan 24-29), kept for the record:
behavior_unverified_closed:
  - truth: "T-24-11016 (24-10): a hard kill between a buy's closed intent and its trades row leaves exactly one tracked position after restart"
    test: "Run the AC-33 KP-closed-before-row kill point as a railed child process killed with SIGKILL (24-10 deviation 5 left this variant unbuilt), then restart on the same database"
    expected: "selectClosedBeforeRowIntents at boot reconciles the intent into one trades row; the position is armed; no duplicate buy"
    why_human: "The invariant is exercised only in-process; the code mitigation and its mutation RED are present, but a real kill of a child process is the form the invariant needs and no test runs it"
    closed_by: "9bc87fac (24-25 Task 7): the KP-closed-before-row kill point runs as a railed child killed with SIGKILL, then the real boot on the same database file; the case passes"
    closed_note: "D-385: the expected text above was off. At this kill point the position has already been sold before the kill, so after the restart the right outcome is one sold buy row with its linked sell row, nothing left open or armed, the loss counted in daily loss, and no second buy of the same token (the 24-10 design). The test checks exactly that."
human_verification:
  - test: "Prerequisite for the dashboard checks: delete the 38 stale git-ignored .js copies in dashboard/src (git ls-files --others --ignored --exclude-standard dashboard/src) and rebuild dashboard/dist"
    expected: "Vite resolves the .tsx components and the served build contains the Phase 24 dashboard; today dashboard/dist is dated 2026-05-27 and the old UI shows nothing after an Emergency Sell All press (WR-53)"
    why_human: "Operator-run build and visual check; 24-20 SUMMARY checklist item 1"
  - test: "24-18 dashboard check: stop and start a chain, press Emergency Sell All twice"
    expected: "Stop note reads 'Stopped: no new buys. Anti-rug still protects N held positions.'; the pause banner reads 'Paused by Emergency Sell All at <time>; press Resume to buy again'; the job panel shows queued, waiting-for-wallet, blocked, settling and 'sold (late)'; a second press gives one job; the summary appears only at finished. Read WR-40, WR-42, WR-44, WR-45 and WR-41 first: several of these states have known defects"
    why_human: "Visual and real-time behaviour; 24-20 SUMMARY item 2; the proofs/wave-C/DASHBOARD-CHECKS.md record was dropped under D-120 and accepted in D-252"
  - test: "24-19 circuit-breaker banner on a seeded test database with a tripped breaker, local dashboard only"
    expected: "Banner shows the chain and when it tripped; the reset dialog clears it; a restart starts the chain untripped with no alert. Read WR-50: the headline says 'last hour' for any window"
    why_human: "Visual check; 24-20 SUMMARY item 3"
  - test: "24-19 dry-run review panel on a seeded test database with recorded events, local dashboard at 127.0.0.1"
    expected: "Seven columns and the counts strip; no placeholder charts, no inert filter, no live-switch advice. IN-43 (a non-array signals crashes the page) and IN-44 apply"
    why_human: "Visual check; 24-20 SUMMARY item 4"
---

# Phase 24: Capital-Safety Fixes Verification Report

**Phase Goal:** Every confirmed capital-safety finding is fixed on the current layout, with RED to GREEN real-path proof. After this phase: monitoring cannot be silently stopped and an anti-rug emergency sell never waits behind a buy; no buy can be lost, double-fired, submitted unprotected, triggered by an unauthorized source or sized against disabled limits; every held position is monitored with correct pricing and its sells are bounded and private; anti-rug survives a dashboard stop and WebSocket reconnects; no confirmed S0/S1 finding remains open before any move begins.
**Verified:** 2026-11-20T18:30:00Z
**Status:** gaps_found
**Re-verification:** No, initial verification (no earlier 24-VERIFICATION.md).

## Verdict

The phase built the mechanisms it promised. Every one of the 18 requirements has a mechanism in the code (re-entrancy throw, priority lane, global rejection handler, write-ahead buy intents, machine-wide process lock, single WebSocket owner, floorFromQuote on every buy, net-of-tax sell quote, shared env parser, allowlist fail-closed, dead approve paths deleted), and the full railed suite passed 2363/2363 at the Wave C gate head 4fd260b8 with no suite-read file changed since. But the goal is not achieved. The code review (24-REVIEW.md) and its independent verification (24-REVIEW-VERIFY.md: 7 confirmed as written, 11 real but narrower, 0 refuted) found failure-path defects in exactly the places the goal names, and I re-read the cited lines at HEAD for CR-01, 02, 03, 05, 06, 08, 10, 11, 12, 13, 16, 17 and 18 (CR-04, CR-07 and CR-15 by grep of the call sites and settings): each defect is present. I did not independently re-read CR-09 or CR-14 at HEAD; for those I rely on the reviewers and the three verifier agents. The green suite did not see them because the tests mock the mechanism or drive a single position, a single RPC success, or a lender that mines before the taker signs (the same pattern recorded in project memory). The seven capital-relevant confirmed criticals (CR-03, CR-07, CR-10, CR-11, CR-12, CR-13 and the D-250 item CR-05) each lose or expose money or protection on a path the operator's ETH setup can reach; the bot stays OFF for v7.0, so none has cost money yet.

## Goal Achievement

### Observable Truths

The six ROADMAP success criteria are the contract; the goal sentence is the seventh row. PLAN-level truths that the code contradicts are named in the Evidence column.

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: every CAP item closes with proof (RED test first, then GREEN, separate reviewer re-run, or NOT-A-BUG with evidence); decision-trace changes only in `behavior:` commits citing finding and OD IDs; the census reports at least N sites, all under `withNonceLock` | PASSED (override) | check.ts --stage phase24 PASS at cc9ce1ef (fail 0, pending 0); 103 proof records validated (A 28, B 58, C 16, D 1); GATE-RESULT.json A (e8cc1a7), B (94e7de2), C (4fd260b) all exit 0 including check-commit-taxonomy and check-signing-census (28 sites, floor 24). The independent re-run was removed by operator rulings D-61 option 4, D-120 and D-252 (override above). Open parts: 12 unlocked signing sites in scripts/ are escalated to Phase 29 (AUD-SCRIPTS-002, deferred below); CR-18 is a hole in the validator the closure relies on (gap), though no committed record exploits it |
| 2 | SC2: monitoring cannot be silently stopped on the real lock (rejected handler contained plus global unhandledRejection handler with controlled shutdown; re-entrant acquisition throws and waits are bounded and alerted; an anti-rug sell gets nonce authority ahead of a buy escalation) | FAILED | Mechanisms present: onUnhandledRejection installed (bot.ts:5500, :5550), NONCE_LOCK_REENTRANT (nonceAuthority.ts:69, :825), priority lane (nonceAuthority.ts:511, :589). Broken on the failure paths: CR-01 (boot failure after listeners exits with no alert), CR-02 (the alert is rejected by Telegram on odd underscores), CR-07 (anti-rug fallback abandoned at 60 s), CR-14, CR-15, CR-16 (takeover and re-sign defects), CR-17 (lock waits and watchdog accept values that switch exits off), WR-24, WR-28, WR-46 |
| 3 | SC3: the buy path is safe for V2 and V3 (landed buy always held and armed; no minOut 0 reaches the broadcaster; one chain:token one submission; invalid numeric env fails boot through one parser; Telegram allowlist fail-closed; crash between submission and trade row leaves no untracked position; dead approve paths deleted) | FAILED | Verified in code: floorFromQuote on every buy (bot.ts:1385, :1685); claimBuy (bot.ts:510); buy_intents write-ahead table (dbSchema.ts:419) and synchronous=FULL (db.ts:57); TELEGRAM_ALLOW_MODE required (bot.ts:3459, telegramListener.ts:134); simulateSell and maybeApproveForChain gone (only comments remain). Broken: CR-03 (deliberate public leg signs after Pause or breaker, contradicting plan 24-13's truth that every guard re-runs inside the lock), CR-04 (buy signed after shutdown begins, lands unmonitored), CR-17 and WR-34 (parser accepts values that disable exits; five MEV keys bypass it), WR-02, WR-03, WR-04 (landed buy not armed when pool unknown), WR-06 |
| 4 | SC4: the exit and anti-rug path is safe (private sells carry the OD-14 minOut confirmed by fork replay; exit monitors retry on a missing initial price; decimals-correct pricing and entry price 0 cannot disable stops; approvals fee-capped and private; dashboard stop and WS reconnects leave anti-rug armed for every held position under a single per-chain owner) | FAILED | Verified: private floors via floorFromQuote and the net-of-tax quote (exitEngine.ts:1031-1060), post-fix production-sell fork replay recorded twice (24-FORK-POSTFIX.json, forkBlock 17216118, 11 items identical), exit_state nullable entry price (24-17 truths), pause('dex') only on Stop (chains.ts:149-155). Broken: CR-05 and CR-06 (V2 fallback 0 floor, gross quote), CR-07, CR-08, CR-09, CR-10, CR-11, CR-12, CR-13, WR-10 to WR-16, WR-18 to WR-23 |
| 5 | SC5: the register shows zero confirmed S0/S1 outside fixed/verified or an explicit operator escalation, and none was deferred automatically | PASSED | Final check.ts --stage phase24 PASS (fail 0, pending 0, warn 0); 113 of 114 population entries verified or fixed; the one other, AUD-SCRIPTS-002, carries ESC-SCRIPTS-01 with the operator's words; AUD-ANTIRUG-011 and AUD-CENSUS-002 are duplicates of verified S1s (ESC-EXIT-01, ESC-CENSUS-01). Caveat recorded as a gap: the register does not hold the confirmed review criticals |
| 6 | SC6: a second bot process on the same wallet is refused whichever OS user or HOME/USERPROFILE it starts with, or a decision records why not (CAP-18, AUD-TX-026) | VERIFIED | processLock.ts:83-100 defaultLockDir returns constants only (C:\ProgramData\crypto-snipe-bot\locks, /run/lock, /Users/Shared); grep for process.env, homedir, USERPROFILE, userInfo in processLock.ts finds none; the header comment was corrected (lines 30-33) |
| 7 | Goal: every confirmed capital-safety finding is fixed on the current layout with RED to GREEN real-path proof, and no confirmed S0/S1 remains open | FAILED | 7 critical defects confirmed as written and 11 narrower (24-REVIEW-VERIFY.md), re-checked in code at HEAD; none was caught by the phase's proofs. D-STOP-THE-LINE applies: the operator chose "Verify, then fix plans" |

**Score:** 3/7 truths verified (SC1 as PASSED (override), SC5, SC6); 0 present-and-wired-but-behavior-unproven counted among them. 1 sub-claim (T-24-11016 hard-kill variant) is carried as behavior-unverified.

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|--------------|----------|
| 1 | The 12 unlocked signing sites in scripts/ (AUD-SCRIPTS-002, S1) against SC1's "all under withNonceLock" | Phase 29 | ESC-SCRIPTS-01 "Acknowledge. Decide in phase 29"; Phase 29 requirement HYG-03 |

Not deferred, and must not be: every review critical and money-impact warning. D-STOP-THE-LINE forbids auto-deferral and the operator chose gap-closure plans.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/utils/nonceAuthority.ts` | re-entrancy throw, bounded waits, priority lane, takeover primitive | VERIFIED (exists, substantive, wired) | codes at :69, :825; lane at :511-593; takeover keyed by address only (CR-15) |
| `src/utils/provider.ts` `ChainWsOwner` | single per-chain owner | VERIFIED with defect | class at :180; only creator of WebSocketProvider (grep: no other `new WebSocketProvider` in src); first-connection deadline missing (CR-13) |
| `src/utils/processLock.ts` | machine-wide lock | VERIFIED | see truth 6 |
| `src/utils/envNumber.ts` | one shared strict parser | PARTIAL | present and used; ranges too loose (CR-17, WR-30), five keys outside it (WR-34) |
| `src/exitEngine.ts` | net-of-tax floors, V2 fallback refusing 0 | PARTIAL | private floors correct; V2 fallback not (CR-05, CR-06) |
| `src/anti-rug/detector.ts` | registry, claim, confirm gate, checkpoint, backfill | PARTIAL | present and wired; CR-10, CR-11, CR-12, WR-18 to WR-22 |
| `src/utils/notifier.ts` | alerts that arrive | PARTIAL | sends; drops Markdown-invalid alerts (CR-02) |
| `src/bot.ts` | buy intents, claim, boot, shutdown | PARTIAL | intent machinery holds (R1 traced it); CR-01, CR-03, CR-04, WR-02..WR-06 |
| `scripts/revert-proof.ts` `validateProofRecord` | rejects a finding record with no fix commit | STUB-LEVEL HOLE | CR-18 |
| `.planning/phases/24-capital-safety-fixes/proofs/wave-{A,B,C,D}/` | proof records and GATE-RESULT.json | VERIFIED | A 30 files, B 60, C 17, D 2; Wave B/C fixes after the D-120 commit have no record by ruling |
| `dashboard/dist` | built Phase 24 dashboard | FAILED | dated 2026-05-27, predates Phase 24 (WR-53) |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| deliberate public leg | pause / breaker / Stop | refuseDeliberateAtSign in the lock | NOT_WIRED | CR-03: only the private leg calls it (bot.ts:1452) |
| buy path (claimBuy, refuseIfStoppedOrPaused) | shutdown state | isShuttingDown() | NOT_WIRED | CR-04 |
| executeFullSell fallback acquisitions | watchdog budget | signal sized to the ladder | PARTIAL | signal wired but sized 60 s, shorter than the ladder (CR-07) |
| V2 public fallback | sellQuoteForFloor / FloorRefused | floor derivation | NOT_WIRED | CR-05, CR-06 |
| resumeAntiRugMonitoring | per-position containment and one backfill | try/catch, deferArm | NOT_WIRED | CR-01, CR-10 |
| rug evaluation `unknown` verdict | retry within retryBlocks | closeCompleteRugEvents | NOT_WIRED | CR-11 |
| confirm gate re-read error | re-arm within a bound | blockHandler catch | NOT_WIRED | CR-12 |
| ChainWsOwner.create | opening deadline | #awaitOpen reuse | NOT_WIRED | CR-13 |
| takeover grant | taker's chain | payload.chain check | NOT_WIRED | CR-15 |
| lost-race re-sign | uncached nonce read | freshNonce | NOT_WIRED | CR-16 (3 sites) |
| Telegram notifier | plain-text retry on 400 | catch branch | NOT_WIRED | CR-02 |
| global unhandledRejection handler | alert + controlled shutdown | bot.ts:5500, :5550 | WIRED | present; the alert itself can be dropped (CR-02) |
| Stop route | `wsOwner.pause('dex')` only | chains.ts:149-155 | WIRED | anti-rug keeps its subscription |
| processLock | machine-wide folder | defaultLockDir | WIRED | |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| PositionTable P&L cell | `unrealizedPnl ?? pnl` | getPnL via positions helper | wrong on quote failure (whole cost as loss) | HOLLOW for the null case (WR-48) |
| Overview "24h P&L" card | health.ts getPnL by buy timestamp | db | wrong basis (WR-51) | FLOWING, wrong figure |
| ChainControls Stop note | page-local useWebSocket positions | REST hydrate | empty until loaded, claims protection unchecked | STATIC claim (WR-42) |
| AntiRugMonitorTile empty state | constant sentence | none | no data source | DISCONNECTED (WR-49) |
| `position.tradeId` in positions helper | getTradeIdForPendingToken(token, chain) | db | wrong row with two open rows of a token | FLOWING, wrong key (WR-47) |
| riskManager openPositionExposures | positionCostShares | db | zero when token total unknown | FLOWING, wrong figure (WR-33) |

### Behavioral Spot-Checks

Step 7b SKIPPED by instruction: this run may not run tests or scripts. Regression evidence used instead: the Wave C full railed suite at 4fd260b8 passed 2363/2363 (GATE-RESULT.json), and `git diff --stat 4fd260b HEAD` over src, test, scripts, dashboard, package files, vitest/tsconfig and .env.example is empty. Code-level checks above were grep and line reads at HEAD 1fc79b69.

### Probe Execution

Step 7c SKIPPED: the phase declares no `scripts/*/tests/probe-*.sh` (none exist) and this run may not execute scripts.

### Requirements Coverage

All 18 IDs (CAP-01 to CAP-18) appear in at least one PLAN `requirements:` field and in the matching SUMMARY `requirements-completed` field; REQUIREMENTS.md maps exactly CAP-01..CAP-18 to Phase 24. No orphaned requirement.

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|--------------|-------------|--------|----------|
| CAP-01 | 24-10, 24-13, 24-15 | landed buy never recorded failed; arm exit monitor and anti-rug | PARTIAL | intent/arming machinery holds (R1 trace); CR-03, CR-04, WR-04 |
| CAP-02 | 24-11, 24-15 | no buy with minOut 0 | SATISFIED | floorFromQuote at bot.ts:1385, :1685; R1 traced V2 and V3 |
| CAP-03 | 24-04, 24-16, 24-20 | private sells carry OD-14 minOut; no unbounded 0 except as decided | PARTIAL | private floors right; V2 public fallback 0 and gross floor (CR-05, CR-06), fallback unreachable (CR-07), CR-09 |
| CAP-04 | 24-10, 24-15 | one chain:token one submission, atomic reservation | SATISFIED | claimBuy (bot.ts:510) before the first await; D-13 re-check in the lock; no review finding contradicts (IN-07 is info) |
| CAP-05 | 24-05, 24-06, 24-07, 24-08 | rejection cannot silently take down monitoring; global handler alerts and shuts down | PARTIAL | handler wired; CR-01, CR-02, WR-46; IN-04, IN-14, IN-18 are un-contained promises that this requirement's own wording covers. REQUIREMENTS.md says Complete: reopen |
| CAP-06 | 24-02, 24-09, 24-14, 24-15, 24-21 | invalid numeric env fails boot; one validated parser | PARTIAL | parser exists; CR-17, WR-30, WR-34 |
| CAP-07 | 24-17, 24-20 | exit monitor retries on a missing initial price, with alert | SATISFIED | bot.ts:4832 comment and 24-17 Task 1; entry_price NULL until first good quote; no finding contradicts. CR-08 breaks monitoring differently and is carried there |
| CAP-08 | 24-04, 24-17, 24-20 | decimals-correct pricing; entry price 0 cannot disable stops | SATISFIED | probe amount and token_decimals persisted (exitEngine.ts:97-98, :415-429, :487-519); no finding contradicts (IN-40 is info) |
| CAP-09 | 24-11, 24-15, 24-21 | allowlist fail-closed with defined AND/OR | SATISFIED | TELEGRAM_ALLOW_MODE required, boot refusal (bot.ts:3459, :3764; telegramListener.ts:134-138); R10 recorded TELEGRAM_ALLOW_MODE=both |
| CAP-10 | 24-05, 24-12, 24-15 | re-entrancy throws; lock waits bounded with alert | PARTIAL | NONCE_LOCK_REENTRANT present; bounds can be configured to 1 s (CR-17); WR-24, WR-28 |
| CAP-11 | 24-05, 24-12 | anti-rug sell never blocked behind a buy escalation | PARTIAL | priority lane and D-57/D-58 takeover present; CR-14, CR-15, CR-16, CR-09. REQUIREMENTS.md says Complete: reopen |
| CAP-12 | 24-18, 24-20 | dashboard Stop does not disarm anti-rug | SATISFIED | Stop pauses kind 'dex' only (chains.ts:149-155); anti-rug subscription stays. Carried warnings WR-42 (false claim in the note), WR-52 |
| CAP-13 | 24-07, 24-08, 24-18, 24-19, 24-20 | single WS owner; reconnect re-arms every subscriber | PARTIAL | one owner is the only WebSocketProvider creator; CR-13, CR-10, WR-18 to WR-23 |
| CAP-14 | 24-02, 24-10, 24-15 | write-ahead intent row, boot reconciliation, synchronous=FULL | SATISFIED | buy_intents (dbSchema.ts:419-442), synchronous = FULL (db.ts:57); R1 traced the reconcile-vs-snipe races as safe. Carried: WR-06, T-24-11016 hard-kill variant |
| CAP-15 | 24-16, 24-20 | approvals fee-capped and private (or a decision records why not) | PARTIAL | privateApproval.ts and D-92 (public capped fallback approval, operator exception recorded); WR-14, WR-16 break the takeover and reset-first paths |
| CAP-16 | 24-11, 24-15 | dead approve paths removed | SATISFIED | grep: simulateSell and maybeApproveForChain appear only in comments. WR-08 (an exported intent-less submitBuyTx branch) is a separate leftover, carried |
| CAP-17 | 24-01 to 24-04, 24-06 to 24-15, 24-17 to 24-21 | every other S0/S1 fixed with RED-then-GREEN real-path test or escalated | PARTIAL | register PASS and escalations in order; code review shows fixed findings still failing (CR-03, CR-07, CR-10..CR-12, CR-14), and a validator hole (CR-18) |
| CAP-18 | 24-01, 24-06, 24-08 | second process refused whatever OS user or HOME | SATISFIED | see truth 6 |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| src/exitEngine.ts | 955-966 | `return 0n` floor on a 0 quote and on floor-zero | Blocker | CR-05 |
| src/utils/envNumber.ts | 294-302 | `min: 1` on a value whose own description needs about 100 s | Blocker | CR-17 |
| src/anti-rug/detector.ts | 419 | event set closed-safe at the next block regardless of an unknown verdict | Blocker | CR-11 |
| src/utils/notifier.ts | 98-106 | catch logs and drops, no 400 fallback | Blocker | CR-02 |
| all phase-modified production files | n/a | TBD, FIXME, XXX, TODO, HACK markers | none found | grep over the 94 changed production files returned nothing |

### Human Verification Required

1. **Prerequisite: rebuild the dashboard.** Delete the 38 ignored `.js` copies in `dashboard/src` and rebuild `dashboard/dist`. Expected: the served UI is the Phase 24 UI. Why human: operator-run build (WR-53; 24-20 SUMMARY item 1).
2. **24-18 dashboard check.** Stop/Start a chain and press Emergency Sell All twice. Expected: the Stop note, pause banner and job panel states listed in the frontmatter. Why human: visual and real-time (24-20 SUMMARY item 2). Several states have known defects (WR-40, WR-41, WR-42, WR-44, WR-45).
3. **24-19 circuit-breaker banner** on a seeded test database. Expected: chain and trip time shown, reset dialog clears, restart starts untripped with no alert (24-20 SUMMARY item 3; WR-50).
4. **24-19 dry-run review panel** on a seeded test database at 127.0.0.1. Expected: seven columns, counts strip, no placeholder charts, no inert filter, no live-switch advice (24-20 SUMMARY item 4; IN-43, IN-44).

Carried setup notes (not checks): run `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` before the next start (the live database is still schema 7 and the code is 17), after WR-32 and WR-31 are fixed; confirm BSC/Base/Arbitrum gas ceilings and tip floor/step before enabling those chains (CR-15 also applies then).

## Code Review Gaps

### The 18 criticals (24-REVIEW.md; verdict and reach from 24-REVIEW-VERIFY.md)

| ID | Verdict | Breaks | Reachable on the operator's ETH setup | Group |
|----|---------|--------|----------------------------------------|-------|
| CR-01 | NARROWER | CAP-05, SC2 | mechanism yes; needs a DB error or unexpected throw after listeners start | G4 boot/alerts |
| CR-02 | NARROWER | CAP-05, SC2 (D-ALERTS) | yes; Telegram is the alert channel | G4 boot/alerts |
| CR-03 | CONFIRMED | CAP-17 (AUD-BUY-001, D-26), SC3 | yes, if Pause or the breaker trips during the private leg of a deliberate buy | G4 buy path |
| CR-04 | NARROWER | CAP-01, SC3 (D-63) | narrow: a snipe past claimBuy when a waiting shutdown begins | G4 buy path |
| CR-05 | NARROWER | CAP-03, SC4 (D-250, T-24-11805) | only force-sell or Emergency Sell All of a V2 position into a drained pool | G2 exits |
| CR-06 | NARROWER | CAP-03, SC4 | V2 token taxed above about 5% | G2 exits |
| CR-07 | CONFIRMED | CAP-03, SC2, SC4 | yes: every anti-rug and worker exit whose Flashbots bundle misses | G2 exits |
| CR-08 | NARROWER | CAP-07 area, SC4 (every held position monitored) | no today (partial tiers empty); yes once tiers are set | G2 exits |
| CR-09 | NARROWER | CAP-03, SC4 | timing race on a freed nonce | G2 exits |
| CR-10 | CONFIRMED | CAP-13, CAP-17 (AUD-ANTIRUG-005), SC4 | yes, 2 or more positions at restart, downtime up to about 24 h | G1 anti-rug/WS |
| CR-11 | CONFIRMED | CAP-17 (AUD-ANTIRUG-003/-004/-021), SC4 (D-40) | yes, any RPC error at evaluation | G1 anti-rug/WS |
| CR-12 | CONFIRMED | CAP-17 (AUD-ANTIRUG-004), SC4 (D-40) | yes, ANTIRUG_CONFIRM_BLOCKS is at least 1 | G1 anti-rug/WS |
| CR-13 | CONFIRMED (conditional) | CAP-13, SC4 (OD-11) | only if the first handshake stalls after TCP accept | G1 anti-rug/WS |
| CR-14 | NARROWER | CAP-11, SC2 (D-57/D-58) | yes, anti-rug queued behind a settling same-wallet public tx; delayed about 105 s, not never | G3 lock/settle |
| CR-15 | NARROWER | CAP-11, CAP-10, SC2 | no (ETH only); fires with a second chain | G3 lock/settle |
| CR-16 | NARROWER | CAP-11, SC2 | rare, via passthrough and Flashbots | G3 lock/settle |
| CR-17 | NARROWER | CAP-06, CAP-10, SC3 (D-22) | no (defaults); on misconfiguration only | G5 settings |
| CR-18 | CONFIRMED | CAP-17, SC1 | not a runtime path | G7 tooling |

Suggested grouping for a small number of large gap-closure plans (same files, same lines, so one plan each): G2 exits (CR-05..CR-09, WR-10..WR-14, WR-16: all in exitEngine.ts, exitManager.ts, privateApproval.ts, and the V2 fallback fork replay must be re-run after it); G1 anti-rug and WS owner (CR-10..CR-13, WR-18..WR-23, WR-52); G3 wallet lock and relays (CR-14..CR-16, WR-24..WR-28); G4 buy path, boot and alerts (CR-01..CR-04, WR-01..WR-04, WR-06, WR-07); G5 settings, DB and risk (CR-17, WR-30..WR-35; schema-10 and refuse-path fixes before the operator's real db:upgrade); G6 API and dashboard (WR-36..WR-40, WR-42, WR-45..WR-51, WR-53); G7 tooling (CR-18, WR-54..WR-57). CR-07 and CR-17 share one boot check (watchdog bound); CR-05 and CR-06 are one change (D-250 says fix with the review fixes, one test run, one re-seal).

### The 57 warnings

Recorded as gaps (money impact: position left unmonitored or unsold, a buy that should be refused, a wrong figure the operator acts on, held capital hidden from a limit, a lost alert, a gate that can pass wrongly). 48 IDs:

| Group | IDs | Impact classes |
|-------|-----|----------------|
| G1 anti-rug and WS | WR-18, WR-19, WR-20, WR-21, WR-22, WR-23, WR-52 | unmonitored position; lost alert; false protection claim; paused DEX subscribers after Start |
| G2 exits | WR-10, WR-11, WR-12, WR-13, WR-14, WR-16 | position left unsold (expired attempt 2, cumulative pause, routine pricing on an upgraded exit, aborted-signal join, allowance missing, takeover approval burns the lent nonce) |
| G3 lock and relays | WR-24, WR-25, WR-26, WR-27, WR-28 | two signers on one nonce; stuck wallet unalerted; silent replacement loop; sale reported as failure; money action delayed by an alert |
| G4 buy path | WR-01, WR-02, WR-03, WR-04, WR-06, WR-07 | buy that should be refused (unscanned proxy, escalation after Pause/Stop, deliberate buy after Stop); landed buy not armed; boot window; late buy |
| G5 settings, DB, risk | WR-30, WR-31, WR-32, WR-33, WR-34, WR-35 | signal switched off; live DB rewritten by a refusal; 10^18 amount corruption on a re-run; hidden capital; parser bypass; wrong cap note |
| G6 API and dashboard | WR-36, WR-37, WR-38, WR-39, WR-40, WR-42, WR-45, WR-46, WR-47, WR-48, WR-49, WR-50, WR-51, WR-53 | Emergency Sell All aborts or never covers new positions; blocked across chains; premature give-up; failed pause hidden; false protection statements; hidden 503; unauthenticated crash race; wrong trade id; wrong P&L figures; stale served build |
| G7 tooling | WR-54, WR-55, WR-56, WR-57 | gates that can pass wrongly; WR-57 is the T-24-12002 item (D-251 found both gate-tool commits sound except this silent-ignore gap) |

Carried, not gaps (9 warnings, none with direct money impact; fold into the plan that touches the same lines where cheap):

- WR-05 (V3 alpha drop gives up at the first dust fee tier: missed buy, not capital loss)
- WR-08 (exported `submitBuyTx` intent-less signing branch with no production caller; D-ROLLBACK says no second signing path stays, delete it with G4)
- WR-09 (impossible-state guards: `isHoneypot` constant, `?? 'mev_bundle'`; necessity)
- WR-15 (partial sell of the whole balance leaves the position open: over-counts exposure, fail-safe; fold into G2)
- WR-17 (computePublicMinOut dead clamps; disappears with CR-05)
- WR-29 (dead promote branch in `enqueue`; necessity)
- WR-41 (job panel loops on 404, cannot be closed, polls after unmount, lost on reload)
- WR-43 (ChainControls second WebSocket and reconnect after unmount; resource leak)
- WR-44 (Resume button stays disabled after first use; failure only in console)

### The 59 info items (all carried, none dropped; all open in 24-REVIEW-DISPOSITION.md)

IN-01, IN-02, IN-03, IN-04, IN-05, IN-06, IN-07, IN-08, IN-09, IN-10, IN-11, IN-12, IN-13, IN-14, IN-15, IN-16, IN-17, IN-18, IN-19, IN-20, IN-21, IN-22, IN-23, IN-24, IN-25, IN-26, IN-27, IN-28, IN-29, IN-30, IN-31, IN-32, IN-33, IN-34, IN-35, IN-36, IN-37, IN-38, IN-39, IN-40, IN-41, IN-42, IN-43, IN-44, IN-45, IN-46, IN-47, IN-48, IN-49, IN-50, IN-51, IN-52, IN-53, IN-54, IN-55, IN-56, IN-57, IN-58, IN-59.

Verifier note for the planner (does not change their grading, which is the reviewers'): after reading them I would pull these into the plan that already touches the same lines, because they are the same failure class as a gap: IN-04, IN-14 and IN-18 (un-contained promises; CAP-05's own wording says every un-awaited entry point is contained, and an escaped rejection becomes a controlled shutdown that leaves positions unmonitored, so they pair with CR-01), IN-06 (the one fail-open gate in the safety bank; fix is `return true`), IN-31 (gas of reverted public transactions missing from daily loss), IN-39 (a chain Stop does not survive a restart and silently resumes buying), IN-38 (published exposure sums ETH and BNB). IN-26 (DB owner claimed at first start, D-08 says at migration) and IN-28 (private key without 0x prefix not redacted) should be read together with G5.

### Other carried items

- **T-24-12002** (open, medium, D-251): R7 reviewed 34c1020d and 822b5fb8 and found both sound; the single gap is WR-57 (malformed `Ratifies:` lines ignored). Caveat from R7: none of the six re-pointed mutant rows was re-run RED after the move (D-120), so "still targets the behavior" is a reading. Closes when WR-57 is fixed.
- **T-24-11805** (open, medium, D-250): is CR-05; closes with it.
- **T-24-11016 railed-child kill-point variant** (24-10 left the SIGKILL child-process version unbuilt; the in-process kill point and `selectClosedBeforeRowIntents` mitigation are present): carried as behavior-unverified above. **Closed 2026-12-05:** 9bc87fac (24-25 Task 7) runs it as a SIGKILL of a railed child and it passes; the outcome checked is one sold buy row with its linked sell row, nothing armed, the loss counted, no re-buy (D-385: the position is already sold at that kill point).
- **Fork replay freshness:** 24-FORK-POSTFIX.json (2026-11-19/20, 24-16) predates the 24-17 to 24-19 edits to exitEngine.ts, and the 24-20 gate dropped its precondition under D-120. The CR-05/CR-06/CR-07 fix changes the V2 public fallback and must be followed by a new operator fork replay (calldata and accounting only, D-EVIDENCE-BAR).
- **Dropped records accepted by D-252:** no Wave C proof records (18 of 34 Wave C entries closed by the D-120 rule), no `proofs/wave-C/DASHBOARD-CHECKS.md`. T-24-10801, T-24-11501, T-24-12001, T-24-12004 are recorded accepted risks.
- **24-UI-REVIEW.md** scored 17/24, code-only; its items are folded into WR-41..WR-53 and IN-43..IN-51.
- **24-VALIDATION.md** (Nyquist): validated, nyquist_compliant true, wave_0_complete true. **24-SECURITY.md:** 263 threats, 0 open at or above high; T-24-11805 and T-24-12002 open below threshold with rulings D-250 and D-251; T-24-11912 closed by operator acceptance D-249.

## Overrides and Suggestions

One override is applied and needs the operator's confirmation, because the ROADMAP still reads "a separate reviewer re-runs that proof independently" and the phase did not do that after 24-06:

```yaml
overrides:
  - must_have: "Every CAP item closes with proof ... a separate reviewer re-runs that proof independently"
    reason: "D-61 option 4, D-120, D-252 (operator rulings); closure for post-D-120 fixes is the failing test commit before the Fixes: commit"
    accepted_by: "operator (rulings D-61, D-120, D-252 in 24-CONTEXT.md)"
    accepted_at: "2026-11-20T00:00:00Z"
```

Verifier observation, not a finding to re-litigate: the two process cuts the operator chose are the same cuts under which 18 criticals passed (a green suite that mocks the mechanism). The gap-closure plans should keep failing-test-first on the real path and add the multi-position, single-RPC-error and late-lender cases the reviewers named, rather than rely on the suite count.

## Gaps Summary

The goal is not achieved yet. Seven requirements are satisfied outright by evidence (CAP-02, 04, 07, 08, 09, 16, 18) plus CAP-12 and CAP-14 with carried warnings, and nine are partial (CAP-01, 03, 05, 06, 10, 11, 13, 15, 17). Every partial traces to a review critical or a money-impact warning whose cited lines are still in the code. The pattern is consistent: the success path of each mechanism is built and proven, the failure path (an RPC error, a stalled handshake, a restart with two positions, a lender mining one block late, a 60 s timer, a Telegram parse error) is not. Of the 18 criticals, 7 are confirmed as written (CR-03, CR-07, CR-10, CR-11, CR-12, CR-13, CR-18) and 11 are real but narrower on the ETH-only setup, none refuted. Beyond the criticals, 48 warnings have money impact and are grouped for seven subsystem plans; 9 warnings and all 59 info items are carried by ID. The operator's choice, "Verify, then fix plans", fits: Phase 24 stays open until the gap-closure plans pass, REQUIREMENTS.md CAP-05 and CAP-11 should be reopened now, and the confirmed criticals should be registered so the closure check fails until each is fixed. SC1's independent-reviewer clause passes only through the override above, and SC1's all-sites-locked clause rests on the Phase 29 deferral of AUD-SCRIPTS-002.

## Read Log

Planning and gate documents read (full unless a range is given): 24-REVIEW.md lines 112-1496 in full (slice summaries, 18 criticals, 57 warnings) and the info entries IN-04, IN-06, IN-14, IN-18, IN-31, IN-38, IN-39 plus all 59 info titles through the disposition file; 24-REVIEW-VERIFY.md; 24-REVIEW-DISPOSITION.md; ROADMAP.md lines 296-340 (Phase 24 goal, criteria, waves, plans) and the Phase 29 and Phase 25 requirement lines; REQUIREMENTS.md CAP-01..CAP-18 rows and the traceability table; 24-20-SUMMARY.md and 24-21-SUMMARY.md; 24-CONTEXT.md paragraphs D-61, D-62..D-70, D-92, D-93, D-120, D-249..D-252; 24-SECURITY.md lines for T-24-11016, T-24-11805, T-24-11912, T-24-12002; proofs/wave-D/RERUN.md; proofs/wave-A, B, C GATE-RESULT.json (first 60 lines each); 24-FORK-POSTFIX.json and 24-FORK-RESULTS.json headers; 22-VERIFICATION.md and 23-VERIFICATION.md headers (regression check: Phase 22's one behavior-unverified item, the UFV-01..05 fork run, was closed by 24-04's operator run recorded in 24-FORK-RESULTS.json; Phase 23's 5/5 is covered by the Wave C suite).

Plans: the `requirements:` field of all 21 plans; the full frontmatter of 24-01, 24-02, 24-03; the `must_haves.truths` of 24-04 through 24-21 (each line read, cut at 210-330 characters). Plan bodies (task text) were not read. SUMMARYs: the `requirements-completed` field of all 21; 24-20 and 24-21 in full. The other 19 SUMMARY bodies were not read and none of their claims is used as evidence. Not read in full: 24-RESEARCH.md, 24-SPEC.md, 24-FIX-PROTOCOL.md, 24-REVIEWS.md, 24-PATTERNS.md, 24-DISCUSSION-LOG.md, 24-UI-REVIEW.md (taken from the run's stated results), 24-VALIDATION.md (header only).

Code read at HEAD 1fc79b69 (all read-only): src/exitEngine.ts 939-966, 1031-1060, 1255, 1325, 1373, 2575-2598, 3150-3168; src/utils/envNumber.ts 290-304, 534-543; src/anti-rug/detector.ts 404-424, 2406-2458; src/utils/provider.ts 262-280; src/bot.ts 3650-3655, 5036-5048, 1740-1782 and grep hits for isShuttingDown, unhandledRejection, claimBuy, floorFromQuote, TELEGRAM_ALLOW; src/utils/notifier.ts 94-106; src/utils/nonceAuthority.ts and txSettle.ts grep hits; src/utils/mevStrategies passthrough/flashbots/bloxroute getTransactionCount hits; scripts/revert-proof.ts 478-495; scripts/check-commit-taxonomy.ts 100, 387; src/utils/db.ts 40-57; src/utils/dbSchema.ts 296-300, 419-442; src/api/helpers/positions.ts 6, 88-89; src/utils/processLock.ts 83-100 and an env/home grep; src/api/routes/chains.ts grep; .env.example 60-69, 285; dashboard/dist listing, the ignored `.js` copy count and dashboard/tsconfig.json grep. A debt-marker grep (TBD, FIXME, XXX, TODO, HACK) over the 94 phase-modified production files returned nothing. Not opened: data/, .env. No test, script, server or bot was run.

Fingerprint: computed with `verification.fingerprint` over the 94 changed production files, covered_files and covered_digest copied verbatim from its output.

---

_Verified: 2026-11-20T18:30:00Z_
_Verifier: Claude (gsd-verifier)_
