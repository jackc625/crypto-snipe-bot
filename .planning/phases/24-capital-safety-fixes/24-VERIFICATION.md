---
phase: 24-capital-safety-fixes
verified: 2026-12-07T16:30:00Z
status: gaps_found
score: 1/7 must-haves verified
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
  - .planning/phases/24-capital-safety-fixes/24-22-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-22-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-23-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-23-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-24-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-24-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-25-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-25-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-26-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-26-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-27-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-27-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-28-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-28-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-29-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-29-SUMMARY.md
  - .planning/phases/24-capital-safety-fixes/24-30-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-30-SUMMARY.md
  - dashboard/src/App.tsx
  - dashboard/src/components/ChainStatusCard.tsx
  - dashboard/src/components/ConfirmDialog.tsx
  - dashboard/src/components/EmergencyConfirmDialog.tsx
  - dashboard/src/components/EmergencyJobPanel.tsx
  - dashboard/src/components/ErrorBoundary.tsx
  - dashboard/src/components/ExposureDonut.tsx
  - dashboard/src/components/PauseBanner.tsx
  - dashboard/src/components/PnLChart.tsx
  - dashboard/src/components/PositionTable.tsx
  - dashboard/src/components/RiskGauge.tsx
  - dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx
  - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
  - dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
  - dashboard/src/hooks/WebSocketContext.tsx
  - dashboard/src/hooks/useWebSocket.ts
  - dashboard/src/lib/antiRugSurfaces.ts
  - dashboard/src/lib/copyText.ts
  - dashboard/src/lib/currencyFigures.ts
  - dashboard/src/lib/dryRunRows.ts
  - dashboard/src/lib/emergencyJob.ts
  - dashboard/src/lib/forceSellDialog.ts
  - dashboard/src/lib/pauseState.ts
  - dashboard/src/lib/positionRows.ts
  - dashboard/src/lib/restHydration.ts
  - dashboard/src/lib/socketLoop.ts
  - dashboard/src/lib/stopNote.ts
  - dashboard/src/pages/ChainControls.tsx
  - dashboard/src/pages/Overview.tsx
  - dashboard/src/pages/RiskExposure.tsx
  - dashboard/src/types/api.ts
  - dashboard/tsconfig.json
  - docs/operations/anti-rug-tuning.md
  - docs/operations/going-live.md
  - package.json
  - scripts/check-commit-taxonomy.ts
  - scripts/check-knownbug-flips.ts
  - scripts/check-real-db-migration.ts
  - scripts/check-realpath-mocks.ts
  - scripts/check-signing-census.ts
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
  - src/utils/dbUpgrade.ts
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
  - src/utils/telegramMarkdown.ts
  - src/utils/tokenSafety.ts
  - src/utils/txManager.ts
  - src/utils/txSettle.ts
  - src/utils/walletNonceScan.ts
  - src/utils/withTimeout.ts
  - tsconfig.fork24.json
  - vitest.config.ts
covered_digest: "v4:sha256:40a4dc25887270e06a2309b56b9889f0fd5682d0663ff106fb4d7fa1f923ba6b"
behavior_unverified: 1
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 3/7
  gaps_closed:
    - "Round 1 criticals CR-01..CR-18 and the round-1 warning groups G1..G7 (WR-01..WR-57): 114 findings fixed, 20 deferred to Phase 29, 0 open (24-REVIEW-DISPOSITION.md). The five slices found each of plans 24-22..24-30 present and wired with 0 FAILED truths. Round 2 shows some of these fixes are weakened (see regressions)."
    - "T-24-11805 (V2 fallback sells with amountOutMin 0, D-250): closed by 10c6d854 (AUD-EXIT-030, CR-05); computePublicMinOut is gone, the fallback refuses with v2-fallback-no-floor (V6)."
    - "T-24-12002 (gate-tool review, D-251): closed; WR-57 fixed by 5d6ce15f (V6, review R7)."
    - "T-24-11711 and T-24-11214 (opened by the 2026-12-05 security re-check): closed by 24-30 (b1f370b8, d030327b), re-checked 2026-12-06 (24-SECURITY.md line 410)."
    - "T-24-11016 hard-kill variant (old behavior_unverified item): closed 2026-12-05 by 9bc87fac (24-25 Task 7)."
    - "WR-53 stale dashboard build and the four old human items: dashboard/dist is dated 2026-12-05, no .js shadows under dashboard/src; operator approved all 12 checks on 2026-12-05 (24-28 Task 10) (V6)."
    - "Old SC1 override (independent reviewer re-run): obsolete, ROADMAP SC1 was reworded by D-255 (ROADMAP.md line 309)."
  gaps_remaining:
    - "R1 buy path: 15 round-2 IDs plus V4 NEW-1 (D-380 ruling)"
    - "R2 exits: 13 round-2 IDs plus V5 NEW-1 (D-609 test)"
    - "T-24-11213 (critical, security gate blocked), siblings WR-66, WR-73, WR-75"
    - "R3 wallet lock, settle, relays: 14 round-2 IDs"
    - "R4 anti-rug and WebSocket owner: 11 round-2 IDs"
    - "R5 database, settings: 6 round-2 IDs (CR-27 must land before any live db:upgrade)"
    - "R6 API and dashboard: 18 round-2 IDs plus V3 NEW-1 and V3 NEW-2"
    - "R7 gate tools: 6 round-2 IDs"
    - "Close-out: census floor, SC1 wording, fork replay, register and R10 and security re-check, docs, CAP marks, info records"
  regressions:
    - "T-24-11213: introduced by 24-28 (AUD-API-022/032) and d030327b (24-30); re-opened 2026-12-06 after being absent from the first security pass"
    - "CR-22: d2660f2d (24-27 AUD-EXIT-034, the CR-09 fix) moved the no-double-sell guard under the wallet lock and broke the anti-rug priority lane"
    - "CR-23: AUD-TX-042 (the WR-27 fix) loops forever on an incomplete scan with the lock held"
    - "CR-25 and CR-26: AUD-ANTIRUG-029 (the CR-11 fix) still loses a rug through timing and through backfill chunk counting"
    - "CR-24: AUD-TX-051 (the CR-14 fix) repeats the CR-14 harm when a Flashbots fan-out throws"
    - "CR-21: the per-position retry added by AUD-BUY-043 (the CR-01 fix) leaves a resumed position out of the live subscription"
    - "CR-20: the CR-02 fix (D-363) escapes and resends alert text but never bounds or redacts it"
    - "CR-19: the D-256 proxy fix (AUD-BUY-046) trusts a decoy implementation slot"
    - "WR-70 (widened by 10c6d854), WR-85 (WR-23 fix incomplete), WR-88 and WR-89 (CR-17 fix incomplete), WR-92 (WR-48 defect moved to the card), WR-100 (WR-54 fix), WR-101 (WR-55 fix)"
gaps:
  # ---------------- R1 buy path (15 round-2 IDs + V4 NEW-1) ----------------
  - id: R1-a
    group: R1 buy path
    truth: "SC3 (CAP-17, AUD-BUY-014/AUD-BUY-046, D-256): the bytecode gate refuses an upgradeable or delegating token"
    status: failed
    ids: [CR-19, WR-58]
    reason: "CR-19 (critical): a token that writes a decoy clean address into the EIP-1967 slot and delegates its real logic elsewhere passes as immutable; the token's own DELEGATECALL check runs only when no implementation resolves. WR-58: the UUPS check scans only the implementation, so a proxy carrying its own upgrade function passes. V6 re-read CR-19 at HEAD: present."
    artifacts:
      - path: "src/utils/honeypot/bytecodeScan.ts"
        issue: "250-256, 271-286 (decoy slot trusted); 135-148 hasDelegatecall; 254-256, 280-283 (WR-58)"
    missing:
      - "fail closed on the token's own delegation unless it provably is the resolved proxy (review CR-19 fix); scan the proxy's own upgrade selectors (WR-58)"
      - "failing real-path test first: decoy slot plus real DELEGATECALL, and a proxy with its own upgrade function"
  - id: R1-b
    group: R1 buy path
    truth: "SC2 (CAP-05, D-01, D-63): the alert that says the bot stopped actually arrives and does not leak the RPC key"
    status: failed
    ids: [CR-20, IN-60, IN-61]
    reason: "CR-20 (critical): escalate and both process backstops send the raw unbounded ethers message (RPC URL with API key, whole HTTP body), so a BOT STOPPED alert on an RPC outage exceeds Telegram's limit and is lost, and the key goes to Telegram and the dashboard broadcast. IN-60: several alerts still embed raw errText. IN-61: escaped text is broadcast to the dashboard as is. V6 re-read CR-20 at HEAD: present."
    artifacts:
      - path: "src/bot.ts"
        issue: "5012-5019 escalate; 6060-6064 onUnhandledRejection; 6092-6096 onUncaughtException; 4504-4515 and 3928-3930 alertErrorText (capped 300, not redacted); IN-60 sites 1428-1454, 4621-4631, 4768, 4965-4996, 5321, 5511-5513"
      - path: "src/utils/notifier.ts"
        issue: "97-120 (no overall length bound), 131-136, 160-166 (IN-61)"
    missing:
      - "one helper that redacts then bounds every alert error text; a whole-message bound in the notifier as backstop (review CR-20 fix)"
      - "failing real-path test first: an RPC SERVER_ERROR message with a key in the URL produces a bounded, redacted alert"
  - id: R1-c
    group: R1 buy path
    truth: "SC4 last bullet (CAP-13, CAP-17, AUD-BUY-043): anti-rug stays armed for every held position after a restart"
    status: failed
    ids: [CR-21]
    reason: "CR-21 (critical): a resumed position whose registration is retried while the chain's resume arm is still backfilling is registered but never added to the live rug-log subscription, and the log reports success. V6 marks the SC4 bullet FAILED as written."
    artifacts:
      - path: "src/bot.ts"
        issue: "5420-5441 retryResumedRegistration; 5397-5400 armResumedChain; 5576-5585; 5612-5629"
      - path: "src/anti-rug/detector.ts"
        issue: "1043-1046, 1258-1294, 1411-1415"
    missing:
      - "a deferred registration that lands after the arm subscribed must refresh the subscription itself (review CR-21 fix)"
      - "failing real-path test first: a position whose first registration throws, retried during the arm backfill, then a rug log for it is acted on"
  - id: R1-d
    group: R1 buy path
    truth: "SC3 (CAP-01, CAP-17, D-26, D-13, AUD-BUY-044): a buy that should be refused is refused at signing, and a refused deliberate buy cannot stop the bot"
    status: partial
    ids: [WR-61, WR-62, WR-64, IN-63]
    reason: "WR-61: snipes ignore the anti-rug circuit breaker, so a chain whose exits are suppressed keeps buying (operator ruling needed, see Rulings). WR-62: the deliberate public leg checks Stop, pause, breaker and risk before several awaits, not right before it signs. WR-64: the deliberate buy's guard pre-check runs outside its containment; a throw shuts the whole bot down. IN-63: a public-leg refusal says no buy was sent although private attempts were broadcast."
    artifacts:
      - path: "src/bot.ts"
        issue: "821-826 refuseIfStoppedOrPaused, 2214 and 2602 reserveRiskBudget, 463 canSnipe (WR-61); 1889-1905 (WR-62); 3650, 4152-4155, 3906-3910 (WR-64); 743, 1889, 3671-3673 (IN-63)"
      - path: "src/riskManager.ts"
        issue: "354 onward: no breaker check (compare bot.ts:725-727, :782 for the deliberate buy)"
    missing:
      - "WR-61 after the operator ruling; WR-62 re-check immediately before sign; WR-64 move the guard check inside the try; IN-63 wording"
      - "failing real-path tests first for WR-61 (per the ruling), WR-62 (Stop flipped during the awaits), WR-64 (guard throws)"
  - id: R1-e
    group: R1 buy path
    truth: "SC3 (CAP-09 area, AUD-BUY-021, AUD-BUY-056): a transient or dust refusal of a Telegram alpha drop does not mark the address processed for good"
    status: partial
    ids: [WR-59, WR-60]
    reason: "WR-59: a dust V2 pair hides the token's real pool and the address is marked processed. WR-60: in-lock refusals (risk re-check, unresolved intent, Stop or pause at signing) and the entry-affordability refusal still return evaluated."
    artifacts:
      - path: "src/alphaDrop.ts"
        issue: "46-58, 57, 82"
      - path: "src/bot.ts"
        issue: "453, 458, 463-464, 2179, 2344-2347, 2409-2411, 2568, 2825-2827, 4940-4953"
      - path: "src/telegramListener.ts"
        issue: "254"
    missing:
      - "V2 dust-pair sibling of the round-1 WR-05 fix; skipped-transient for every in-lock refusal and the affordability refusal"
  - id: R1-f
    group: R1 buy path
    truth: "SC4 Stop bullet and CAP-05 (D-259, D-01): a failed Stop save can be retried, a port conflict is found before positions are armed, a saved Stop does not rescan stopped blocks"
    status: partial
    ids: [WR-63, WR-65, IN-62]
    reason: "WR-63: a second Stop answers already stopped, so a crash or restart resumes buying on that chain. WR-65: the dashboard port conflict is found only after positions are armed and snipes are live, then shuts the bot down through the uncaught-exception backstop (the operator's current .env collides with Docker Desktop on 8080). IN-62: first Start after a restart with a saved Stop rescans the stopped blocks."
    artifacts:
      - path: "src/chainStop.ts"
        issue: "108-126 (line 115)"
      - path: "src/api/routes/chains.ts"
        issue: "145-151"
      - path: "src/bot.ts"
        issue: "4020-4026, 4118-4121, 6084-6101 (WR-65); 3336-3348, 3195 (IN-62)"
      - path: "src/api/server.ts"
        issue: "214 server.listen with no error listener"
    missing:
      - "WR-63 retry the save; WR-65 bind the API port before arming and report the conflict; IN-62 rescan floor"
  - id: R1-g
    group: R1 buy path
    truth: "NEW (V4 NEW-1, low): D-380, one bounded attempt per GoPlus, Mudra and Unicrypt lock read, refuses more launches on a flaky API and has no operator ruling"
    status: partial
    ids: [V4-NEW-1]
    reason: "24-25 SUMMARY asks the operator to confirm D-380 at 24-29; 24-CONTEXT.md holds D-569 (D-376 only) and no D-380 ruling; D-385 is recorded only in the old 24-VERIFICATION.md (kept below in Carried records)."
    artifacts:
      - path: "src/utils/safetyProviders/goplus.ts"
        issue: "one bounded attempt (D-380)"
    missing:
      - "an operator ruling on D-380 (see Rulings needed before 24-31); record D-385 in 24-CONTEXT.md"
  # ---------------- R2 exits (13 round-2 IDs + V5 NEW-1) ----------------
  - id: R2-a
    group: R2 exits
    truth: "SC2 (CAP-11, CAP-10, OD-17, AC-24): an anti-rug sell waits at most one attempt window behind another op"
    status: failed
    ids: [CR-22]
    reason: "CR-22 (critical): after d2660f2d (AUD-EXIT-034) the no-double-sell guard reconciles the last attempt for the full confirm window (45 s, up to 105 s with RPC slack) while the routine sell still holds the wallet lock, so an anti-rug sell of another position waits behind every missed private sell. Re-read at HEAD: exitEngine.ts:2692-2696 awaits afterMiss under the lock. Operator ruling needed (D-466)."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "2692-2697 submitPrivateSell calls afterMiss under the lock; 3291-3304 afterMiss"
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "1245-1248, 1677-1700 (confirm bound)"
    missing:
      - "per the ruling: probe once (window 0) under the lock or release first with a step-aside (review CR-22 fix)"
      - "failing real-path test first: a missed routine sell does not hold an anti-rug sell of another position longer than one attempt window"
  - id: R2-b
    group: R2 exits
    truth: "SC4 (D-36, D-599, T-24-11711 class, AUD-EXIT-017/-048): a landed sale is recorded from chain truth and an unresolved attempt cannot block partial take-profits"
    status: partial
    ids: [WR-67, WR-68, WR-71]
    reason: "WR-67: decideExitAttempt identifies only the row's first nonce, so a full sell that stepped aside to a new nonce is resolved not-landed from another op's transaction. WR-68: created_block 0 is scanned from genesis, never resolves, and blocks that position's partial take-profits for good. WR-71: the chain-truth recorder skips 24-27's partial dust close and in-memory pending close."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "4107-4140, 3856-3890 (WR-67); 3786-3793, 4137, 4644 (WR-68); 3981-4054 (WR-71)"
      - path: "src/utils/walletNonceScan.ts"
        issue: "29-30"
    missing:
      - "identify every hash and nonce of the row; bound the scan start; apply the close rules in recordAttemptFromChain"
  - id: R2-c
    group: R2 exits
    truth: "SC4 (CAP-15, CAP-03, D-57, D-92): the public fallback's approvals and floors are correct and its give-up bound covers the whole anti-rug exit"
    status: partial
    ids: [WR-69, WR-70, WR-72, IN-64, IN-65]
    reason: "WR-69: the fallback's takeover approvals skip reset-first and a lost race reuses a stale allowance. WR-70: an upgraded fallback whose anti-rug rebuild has no floor releases the wallet lock with its sell pending (widened by 10c6d854). WR-72: the anti-rug give-up bound covers one ladder but an upgrade dispatch waits for the in-flight exit then runs its own ladder. IN-64: exitLadderBudgetMs omits the exit-time approval escalation and reset-first settle. IN-65: the fallback's approval is signed without the budget check right before signing."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "1361-1366, 1552-1557, 1356, 1375, 1549, 1559 (WR-69); 1455-1463, 1629-1637, 747-748, 782-794 (WR-70); 928-939, 2780-2786, 2867-2896 (WR-72); 3168-3184 (IN-64); 1381-1390, 1563-1572 (IN-65)"
      - path: "src/anti-rug/exitTrigger.ts"
        issue: "83-87, 336-344"
      - path: "src/utils/privateApproval.ts"
        issue: "136-139"
      - path: "src/utils/exitBudget.ts"
        issue: "136-143"
    missing:
      - "reset-first at the fallback approval sites; rebuild refusal must not release the lock with the sell pending; size the give-up bound for the upgrade wait; budget check before the approval is signed"
  - id: R2-d
    group: R2 exits
    truth: "CAP-11 (T-24-11213 sibling): a partial take-profit's fail-closed attempt recorder cannot stop an anti-rug taker"
    status: partial
    ids: [WR-66]
    reason: "WR-66: a takeover-tagged record reaching the take-profit's fail-closed recorder throws into the anti-rug taker, which then sends nothing."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "3896 (failClosed && a.cancel !== true), 4743, 4755"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "60-64"
    missing:
      - "takeover-tagged records must not be fail-closed against the taker; fix together with T-24-11213 (RT-1)"
  - id: R2-e
    group: R2 exits
    truth: "hygiene (necessity and stale comments): exit engine info items"
    status: partial
    ids: [IN-66, IN-67, IN-68]
    reason: "IN-66: V3 fallback still clamps slippage after D-461 removed the V2 clamps. IN-67: per-attempt maps never pruned. IN-68: stale comments name WATCHDOG_BUDGET_MS as the anti-rug bound."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "1514, 1633 (IN-66); 3933-3937, 4161-4180 (IN-67); 4248-4250 (IN-68)"
      - path: "src/anti-rug/exitTrigger.ts"
        issue: "322-325"
    missing:
      - "remove the clamp, prune the maps, correct the comments"
  - id: R2-f
    group: R2 exits
    truth: "NEW (V5 NEW-1, low to medium on BSC bloXroute): the exit-attempt side of the D-600 cancel tagging has behavioural evidence"
    status: partial
    ids: [V5-NEW-1]
    reason: "present and wired (exitEngine.ts:3281-3283 recorder tags a cancel, :3866-3871 hash tag, :4097-4101 cancels branch resolves not-landed reason cancelled, :4086-4094 takeover branch) but no test exercises it (D-609 records fixed in code with no dedicated test); AUD-TX-052 covers the buy intent only. D-623 already schedules this test for 24-31."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "3281-3283, 3866-3871, 4086-4101 untested"
    missing:
      - "a real-path case: a bloXroute-cancelled exit attempt resolves not-landed (cancelled), is never read as a landed sale"
  # ---------------- T-24-11213 (critical, R2/R3 takeover family) ----------------
  - id: RT-1
    group: R2/R3 takeover (security gate)
    truth: "SC2 and CAP-11 (D-57/D-58, T-24-11213): an anti-rug takeover of a budgeted lender's nonce still sells after the lender's budget expired"
    status: failed
    ids: [T-24-11213]
    reason: "T-24-11213 (critical, 24-SECURITY.md line 414, D-623): the lender's signed-hook runs budget.check() or beforeSend for every record except a cancel, takeover-tagged ones included, so an expired dashboard Force Sell or Emergency Sell All budget makes the taker (an anti-rug sell or the next emergency position) send nothing. Re-read at HEAD: exitEngine.ts:3283 exempts only a.cancel === true, :3287 budget?.check() runs for the rest; :1300 beforeSend likewise. Not in the audit register until 24-31's RED commit. Siblings fixed in the same change: WR-66 (R2-d), WR-73 and WR-75 (R3-c)."
    artifacts:
      - path: "src/exitEngine.ts"
        issue: "3283-3290 (full private sell hook), 1298-1302 (V2 fallback sellSigned), 1505-1508 (V3 fallback)"
    missing:
      - "takeover-tagged records skip the lender's budget check, beforeSend, markSigned and markSellSigned, as cancels already do (24-SECURITY.md fix direction)"
      - "register the finding in the audit register in the RED commit; failing real-path tests first on both routes (budgeted sell past its budget with an anti-rug exit queued, and an emergency position queued); re-check T-24-11213 to threats_open 0"
  # ---------------- R3 wallet lock, settle, relays (14 round-2 IDs) ----------------
  - id: R3-a
    group: R3 lock settle relays
    truth: "SC2 and CAP-10 (D-04, D-06): the wallet lock is never held without bound, a mark or an alert"
    status: failed
    ids: [CR-23, WR-81]
    reason: "CR-23 (critical): an incomplete consumed-nonce scan retries forever with the lock held (no emptyScans increment, no mark, no alert, no return), so queued anti-rug sells time out and re-queue each block. V6 re-read txSettle.ts:435-451 at HEAD: incomplete is returned and the caller only logs. WR-81: the consumer is classified by transaction shape only; a cancel's own relayed transaction or an undecided taker transaction falls through to nonce-consumed."
    artifacts:
      - path: "src/utils/txSettle.ts"
        issue: "435-451 findConsumer, 631-661 latest > nonce branch, 636, 638-654, 444-447"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "439, 508-511 (WR-81)"
    missing:
      - "bound attribution separately from settlement: once latest > nonce the nonce is decided, release the lock, attribute afterwards (review CR-23 fix); classify the consumer by hash"
      - "failing real-path test first: a block read that keeps failing cannot hold the lock past a bound; a stuck mark and alert appear"
  - id: R3-b
    group: R3 lock settle relays
    truth: "SC2 and CAP-11 (D-57/D-58, D-411): a late lender or takeover race never makes the anti-rug sell skip the public fallback"
    status: failed
    ids: [CR-24, WR-74, WR-82]
    reason: "CR-24 (critical): on a Flashbots takeover whose builder fan-out throws after sendBundle, the handle carries the takeover hash but not the lender's hashes, so the guard reads the lender's mining as landed-not-ours and skips the fallback (the CR-14 harm). WR-74: a lost race that surfaces as a broadcast or simulation refusal fails the sell instead of re-signing on the next nonce. WR-82: a takeover landing inside the helper's reconcile window never settles its grant taken; it is settled lost-race in the lender's name."
    artifacts:
      - path: "src/utils/mevStrategies/flashbots.ts"
        issue: "557-560, 576-590, 355-389, 482-499, 366-388"
      - path: "src/utils/txManager.ts"
        issue: "277-283"
      - path: "src/utils/mevStrategies/passthrough.ts"
        issue: "241-244"
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "1513-1523, 1646-1652"
      - path: "src/utils/nonceAuthority.ts"
        issue: "757-779"
    missing:
      - "write lender hashes to the handle when the takeover can reach the relay (review CR-24 fix, all three takers); re-sign on a refusal that proves a lost race; settle the grant taken"
      - "failing real-path test first: Flashbots taker, fan-out error after sendBundle, lender mined in the guard window must read lost-race and run the public fallback"
  - id: R3-c
    group: R3 lock settle relays
    truth: "CAP-11 (D-05, D-57): the takeover payload and the lender's replacement ladder stay correct across takers"
    status: partial
    ids: [WR-73, WR-75, WR-77, WR-78, IN-69, IN-70]
    reason: "WR-73: a taker hash that never reached the network keeps the lender's D-05 ladder off. WR-75 (T-24-11213 sibling): recordSigned passes any lender write-ahead failure to the taker. WR-77: previousBid is the lender's bid only, so the next taker's replacement is invalid. WR-78: bloXroute takeover retries ignore the attempt's own previous bid. IN-69: a grant passed to a second taker records that hash under the first taker's op. IN-70: the first tip is capped exactly at the ceiling so every replacement is below-bump on the tip."
    artifacts:
      - path: "src/utils/txSettle.ts"
        issue: "387-393, 569-574, 691 (WR-73); 569-573 (WR-75); 552-578, 681-686 (WR-77); 552, 681 (IN-69); 650-656, 729, 744 (IN-70)"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "293-314, 63-67, 195-201, 220-252, 267-277"
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "160-171"
      - path: "src/utils/nonceAuthority.ts"
        issue: "770-774"
    missing:
      - "fixes as written in 24-REVIEW.md for each ID; WR-75 together with RT-1"
  - id: R3-d
    group: R3 lock settle relays
    truth: "CAP-10 and D-33 (AC-22/23/24, D-426): alerts never delay a money action, failure alerts are truthful"
    status: partial
    ids: [WR-79, WR-80]
    reason: "WR-79: the below-bump alert is awaited inside the wallet lock before the bloXroute cancel and the fallback. WR-80: failure alerts say resubmit manually before the bloXroute cancel finds the relayed transaction actually landed."
    artifacts:
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "1497-1505 (and 120-126, 204-210, 307-313); 1175-1179, 1660-1699"
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "393-397, 471-487"
    missing:
      - "alertNoWait for the below-bump alert; send failure alerts after the cancel decides"
  - id: R3-e
    group: R3 lock settle relays
    truth: "CAP-11 (AC-40, D-58 b): an upgraded routine sell stuck behind its own bloXroute cancel has a takeover path"
    status: partial
    ids: [WR-76]
    reason: "WR-76: the bloXroute nonce cancel ignores the exit's anti-rug upgrade, so an upgraded routine sell at the routine ceiling has no takeover path."
    artifacts:
      - path: "src/utils/mevStrategies/bloxroute.ts"
        issue: "437, 444-458, 512-513"
      - path: "src/utils/txSettle.ts"
        issue: "308, 335, 662-675"
    missing:
      - "fix as written in 24-REVIEW.md WR-76"
  # ---------------- R4 anti-rug and WebSocket owner (11 round-2 IDs) ----------------
  - id: R4-a
    group: R4 anti-rug
    truth: "SC4 (D-40, CAP-13, CAP-17, AUD-ANTIRUG-029): a rug whose evaluation fails is retried within a bound, never closed as safe"
    status: failed
    ids: [CR-25, CR-26]
    reason: "CR-25 (critical): an evaluation still running when the next block arrives has its event closed handled-safe, so a later unknown cannot reopen it (CR-11 through timing, default ETH config, RPC timeout 15 s is longer than a block). CR-26 (critical): backfill and HTTP-poll chunk ends each count as a block toward the retry bound, so one transient error during a restart backfill closes the event unevaluated within seconds. V6 re-read CR-25 at HEAD: present."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "504-519 closeCompleteRugEvents, 430-432 markUnknown, 2474-2498 dispatchEvent, 3445-3450 (CR-25); 2145 runBackfill, 2308 HTTP poller, 546-571 retryRugEvent (CR-26)"
    missing:
      - "keep an event open while any evaluation is in flight and let a late unknown reopen it; count the retry bound from real chain heads only (review fixes)"
      - "failing real-path tests first: a slow evaluation that ends unknown; an ETH backfill of more than 25 chunks whose first chunk fails once still retries and acts"
  - id: R4-b
    group: R4 anti-rug
    truth: "CAP-13 (OD-11, D-44, AC-42, AC-43): reconnect re-arms every subscriber and health never claims coverage that is not there"
    status: partial
    ids: [WR-83, WR-84, WR-85, WR-86, WR-87]
    reason: "WR-83: an open gap short-circuits the coverage check, so a failing backfill blocks re-subscribe and a backfill that throws is never retried. WR-84: healthState connected overwrites a disconnected that arrived during the arm and suppresses the more-than-60 s alert. WR-85: the WR-23 fix does not cover a close during the re-attach; a stale reconnected clears the disconnect window. WR-86: a deferred arm never sets wsArmed so the chain reads starting all session. WR-87: each new registration drops the live rug-log subscription before the node acknowledges the replacement."
    artifacts:
      - path: "src/anti-rug/detector.ts"
        issue: "1922-1938, 2033-2049, 2156-2177 (WR-83); 1249-1264, 1277-1280, 1695-1697 (WR-84); 1750-1775 (WR-85); 1251-1265, 1350-1352, 1765 (WR-86); 1455-1479, 1582-1595 (WR-87)"
      - path: "src/utils/provider.ts"
        issue: "581-609, 502-514, 517-527 (WR-85)"
    missing:
      - "fixes as written in 24-REVIEW.md WR-83..WR-87; replace the subscription only after the new one is acknowledged"
  - id: R4-c
    group: R4 anti-rug
    truth: "hygiene: anti-rug and owner info items"
    status: partial
    ids: [IN-71, IN-72, IN-73, IN-74]
    reason: "IN-71 owed-window retry and reconnect backfill exclusive in one direction only; IN-72 bare httpProvider.off calls remain; IN-73 V3 grace fallback depends on a ticker whose failed install is recorded as installed; IN-74 blockListenerAlerted grows without bound."
    artifacts:
      - path: "src/utils/provider.ts"
        issue: "704-737, 641-684 (IN-71)"
      - path: "src/anti-rug/detector.ts"
        issue: "3427-3519 (IN-72); 488-496, 590-606 (IN-73); 3147-3155 (IN-74)"
    missing:
      - "fixes as written in 24-REVIEW.md"
  # ---------------- R5 database and settings (6 round-2 IDs) ----------------
  - id: R5-a
    group: R5 database
    truth: "SC6 and CAP-18 (AUD-TX-026, D-54): a second process on the same wallet is refused, including at the live schema upgrade"
    status: failed
    ids: [CR-27, IN-75, IN-76]
    reason: "CR-27 (critical, must land before any live db:upgrade): db:upgrade and the new boot take their process lock in the HEAD constant folder, while the schema-7 build locked in a different folder; in WAL mode BEGIN EXCLUSIVE does not conflict with an idle connection and the live copy had no exit_state rows to trip the changed-since-backup check, so the upgrade can commit under a running old bot. IN-75: db-upgrade header says the mainnet rewrite runs after the steps. IN-76: the owner-claim outcome is never reported."
    artifacts:
      - path: "scripts/db-upgrade.ts"
        issue: "17-22, 180-188, 202-214, 30-35 (IN-75), 248-254, 279-283 (IN-76)"
      - path: "src/utils/dbUpgrade.ts"
        issue: "60, 81-85"
      - path: "src/utils/processLock.ts"
        issue: "88-110 (HEAD folder) against 3b7f30c1:src/utils/processLock.ts:81-87"
      - path: "src/main.ts"
        issue: "244 (new boot uses the same folder)"
    missing:
      - "detect a running old-build bot (both lock folders) at db:upgrade and at the new boot (review CR-27 fix)"
      - "failing real-path test first: an old-folder lock holder blocks db:upgrade"
  - id: R5-b
    group: R5 settings
    truth: "SC3 parser bullet and SC2 bounded waits (CAP-06, CAP-10, D-22): a mis-unit timing value fails boot and the default lock-wait bounds cover a legitimate hold"
    status: partial
    ids: [WR-88, WR-89]
    reason: "WR-88: the CR-17 fix set fixed minimums on NONCE_LOCK_WAIT_MS (400000) and NONCE_LOCK_PRIORITY_WAIT_MS (120000) with no cross-key rule; even at defaults the anti-rug lane legitimate hold is about 156 s against a 150 s bound, so a waiter can be dropped. WR-89: MEV_CONFIRM_WINDOW_MS and MEV_CONFIRM_POLL_MS keep min 1 so 45 (seconds typed as ms) passes boot and preflight and every private send goes public. Operator ruling needed for the minimum."
    artifacts:
      - path: "src/utils/envNumber.ts"
        issue: "105-131, 1050-1081 (WR-88, no lock-wait rule in GLOBAL_CROSS_KEY_RULES); 311-335, 1056-1066 (WR-89)"
      - path: "src/utils/mevStrategies/reconciliation.ts"
        issue: "754-755 (reads the window)"
    missing:
      - "a cross-key rule tying the lock waits to the exit ladder; a MEV_CONFIRM_WINDOW_MS minimum per the ruling"
      - "failing real-path tests first: MEV_CONFIRM_WINDOW_MS=45 refused at boot and in preflight; defaults satisfy the cross-key rule"
  - id: R5-c
    group: R5 database
    truth: "hygiene: preflight probe copy retries like the boot probe (IN-30)"
    status: partial
    ids: [IN-77]
    reason: "IN-77: the preflight probe copy has no IN-30 retry."
    artifacts:
      - path: "src/utils/dbPath.ts"
        issue: "450-512 readPreflightDbFacts against 242-257"
    missing:
      - "add the retry"
  # ---------------- R6 API and dashboard (18 round-2 IDs + V3 NEW-1, NEW-2) ----------------
  - id: R6-a
    group: R6 API dashboard
    truth: "CAP-07 and 24-18 D-48 (AUD-API-004, AUD-API-019): Emergency Sell All counts and finishes truthfully and never leaves a position without an exit poll"
    status: partial
    ids: [WR-90, WR-91, IN-78, IN-79, IN-80, IN-81, IN-82]
    reason: "WR-90: summary counts skipped positions as not held (0 still held). WR-91 (capital path): the job clears a position's exit-monitor timers before computing its budget, so a throw leaves the position held with no exit poll. IN-78 presentation only. IN-79: a job reads finished while a given-up row's exit still holds the sell lock. IN-80 reused and addedCount ignored. IN-81 a job finished while the page was closed leaves no trace. IN-82 a 401 is retried forever."
    artifacts:
      - path: "src/api/emergencyJob.ts"
        issue: "205-207, 244-256 (WR-91); 188-191 (WR-90); 236-241, 41, 105-107 (IN-79); 145-147 (IN-81)"
      - path: "dashboard/src/lib/emergencyJob.ts"
        issue: "152-161 (WR-90); 130-138 (IN-80); 108-113 (IN-81); 184-190 (IN-82)"
      - path: "dashboard/src/components/EmergencyJobPanel.tsx"
        issue: "59-63, 47-55"
    missing:
      - "compute the budget before clearing timers or re-arm on a throw; count skipped as held; fixes as written for the info items"
  - id: R6-b
    group: R6 API dashboard
    truth: "24-28 AUD-DASH-015 (WR-48) and 24-09 AUD-DB-013: dashboard money figures are right"
    status: partial
    ids: [WR-92, WR-96, IN-85]
    reason: "WR-92: the Total P&L card adds each open position's realized P&L (whole cost as a loss). WR-96: 24h P&L and Total Exposure read +0.0000 and 0.0000 when /health answers 503 or fails. IN-85: the exposure donut sizes ETH and BNB slices against each other."
    artifacts:
      - path: "dashboard/src/lib/currencyFigures.ts"
        issue: "41-52, 20-32"
      - path: "dashboard/src/pages/Overview.tsx"
        issue: "77, 169, 23-25, 79-80"
      - path: "src/api/helpers/positions.ts"
        issue: "186"
      - path: "dashboard/src/components/ExposureDonut.tsx"
        issue: "62-77"
    missing:
      - "fixes as written in 24-REVIEW.md; show unavailable not zero"
  - id: R6-c
    group: R6 API dashboard
    truth: "CAP-12 display and 24-28 AUD-DASH-013 (WR-42): the dashboard tells the truth about anti-rug protection"
    status: partial
    ids: [WR-93, WR-94, WR-95, IN-84]
    reason: "WR-93: Stop note and dialog say anti-rug protects held positions while anti-rug is in dry-run (default) or halted by a tripped breaker. WR-94: chain anti-rug states are never re-read after a reconnect and /api/health/detail is read by nothing. WR-95: every 5 s positions_update wipes the per-position anti-rug badge. IN-84: a failed anti-rug health read shows starting (yellow) while the detector says unprotected (red)."
    artifacts:
      - path: "dashboard/src/lib/stopNote.ts"
        issue: "25-27"
      - path: "dashboard/src/hooks/useWebSocket.ts"
        issue: "79-121, 130-136, 178-190, 216-225"
      - path: "src/api/routes/health.ts"
        issue: "125-153, 138-142"
      - path: "dashboard/src/components/PositionTable.tsx"
        issue: "154-157, 196-202"
    missing:
      - "derive the note from dry-run and breaker state; re-read states after reconnect; keep badges across pushes"
  - id: R6-d
    group: R6 API dashboard
    truth: "24-18 D-48 force-sell and dashboard robustness (24-28 AUD-DASH-022)"
    status: partial
    ids: [WR-97, WR-98, WR-99, IN-83]
    reason: "WR-97: the Force Sell dialog cannot be dismissed while its unbounded sale runs and covers Emergency Sell All and Pause. WR-98: the one ErrorBoundary sits above the Layout and socket provider and is never reset on navigation. WR-99: impossible-state null guard on tradeId. IN-83: failure text says may still be open when the server reports closed."
    artifacts:
      - path: "dashboard/src/components/ConfirmDialog.tsx"
        issue: "42-62, 66-71, 104-111"
      - path: "dashboard/src/App.tsx"
        issue: "48-92"
      - path: "src/api/helpers/positions.ts"
        issue: "18, 94, 100"
    missing:
      - "fixes as written in 24-REVIEW.md; WR-97 depends on the V3 NEW-2 ruling (R6-f)"
  - id: R6-e
    group: R6 API dashboard
    truth: "NEW (V3 NEW-1, S3): Emergency Sell All and force-sell reach every monitored position, including one monitored under its buy-intent identity"
    status: partial
    ids: [V3-NEW-1]
    reason: "A landed buy whose trades row could not be written (24-10 AUD-BUY-002, persistent write fault) stays monitored and armed in memory with no trades row; Emergency Sell All and force-sell select trades rows only, so that position is silently omitted and the job reports none for it. Re-read at HEAD: controls.ts:90-95 selects from trades only. Exit monitor and anti-rug still protect it; harm is the operator's manual exit. No review ID covers it."
    artifacts:
      - path: "src/api/routes/controls.ts"
        issue: "90-95 getPendingTrade and getAllPendingTrades select trades rows only"
      - path: "src/api/emergencyJob.ts"
        issue: "44-51, 212 JobTradeRow and tradeRef(t.id) need a trades id"
    missing:
      - "include in-memory intent positions in the selection, or alert that N positions are not covered"
  - id: R6-f
    group: R6 API dashboard
    truth: "NEW (V3 NEW-2, S4): 24-18 truth force-sell is bounded the same way as the job"
    status: partial
    ids: [V3-NEW-2]
    reason: "POST /force-sell/:tradeId runs executeFullSell with no budget (controls.ts:137-150, re-read at HEAD). The code comment cites D-48; the slice found D-148 only in the 24-18 SUMMARY and hand-off, not in 24-CONTEXT.md and not as an operator ruling. WR-97 reports the UI consequence."
    artifacts:
      - path: "src/api/routes/controls.ts"
        issue: "137-150 no budget"
    missing:
      - "an operator ruling on the force-sell budget (see Rulings needed before 24-31), recorded in 24-CONTEXT.md"
  # ---------------- R7 gate tools (6 round-2 IDs) ----------------
  - id: R7-a
    group: R7 gate tools
    truth: "SC1 and CAP-17 (AUD-TX-037, AC-63/64, AC-70): the signing census catches a lock taken under the wrong chain"
    status: failed
    ids: [CR-28]
    reason: "CR-28 (critical): the census reads only the wallet half of the (chain, wallet) lock key (argument 1) and never argument 0, so a wrong-chain lock counts as locked and tied. Nothing is wrong at HEAD (every src/ site passes ctx.chain.name); the gate cannot catch a regression of AUD-TX-037."
    artifacts:
      - path: "scripts/check-signing-census.ts"
        issue: "302-307, 935-946, 766-768, 810, 993, 120-145 header; fixtures 2912-2915, 3251-3256"
    missing:
      - "compare the chain argument of withNonceLock with the site's chain (review CR-28 fix); self-test fixture with a wrong-chain lock must fail"
  - id: R7-b
    group: R7 gate tools
    truth: "SC1 (AC-06, AUD-SCRIPTS-012): the flip gate cannot hide a failure behind one named flip"
    status: partial
    ids: [WR-100]
    reason: "WR-100: any one failed test explains every other failure signal, so a named flip hides file-level hook errors, extra errors on the flipping test and non-banner exit failures. Dormant since D-120."
    artifacts:
      - path: "scripts/check-knownbug-flips.ts"
        issue: "125-156 classifyReport, 250-258 runExitFailure"
    missing:
      - "fix as written in 24-REVIEW.md WR-100"
  - id: R7-c
    group: R7 gate tools
    truth: "SC1 and CAP-17 (AC-56): R9 checks the real 7 to 18 range row by row and runs the real db:upgrade sequence"
    status: partial
    ids: [WR-101, IN-86, IN-87]
    reason: "WR-101 (must land before the live db:upgrade): R9 never compares trades.status and trades.amount_in row by row on the real range because the content-hash rule exempts trades. IN-86: single-step every-other-table checks compare against preTables before the mainnet rewrite. IN-87: R9 omits the owner claim and the in-hold check and entry 8 asserts a db_meta state the real upgrade never leaves."
    artifacts:
      - path: "scripts/check-real-db-migration.ts"
        issue: "862-874, 1097-1103, 486, 377-401, 409-425 (WR-101); 1055, 322-331 (IN-86); 1060, 348-354, 1462-1473 (IN-87)"
    missing:
      - "row-by-row check of status and amount_in; run the full upgrade sequence in R9"
  - id: R7-d
    group: R7 gate tools
    truth: "hygiene: realpath mock checker JSDoc"
    status: partial
    ids: [IN-88]
    reason: "IN-88: a JSDoc block in the realpath mock checker is detached from its function."
    artifacts:
      - path: "scripts/check-realpath-mocks.ts"
        issue: "280"
    missing:
      - "reattach the block"
  # ---------------- close-out group ----------------
  - id: C-1
    group: Close-out
    truth: "SC1 (CAP-17, AC-63/64, D-86): the signing-census floor equals the measured locked-site count"
    status: partial
    ids: [V1-NEW-1, V2-NEW-3, V3-NEW-3]
    reason: "scripts/signing-census-exceptions.json line 3 still reads floor 24 (re-read at HEAD) while gate run E measured 27 sites (locked 15, unlocked 12; gate C measured 28). Three or four locked sites could vanish with the census still passing, weakening SC1 to N = 24. Last ratchet 2f83f9cd (24-15). 24-21 declined it on slice note D-231. Separate from CR-28."
    artifacts:
      - path: "scripts/signing-census-exceptions.json"
        issue: "line 3 floor 24"
    missing:
      - "raise the floor to the measured locked count in 24-31's final gate, in a commit that removes no site"
  - id: C-2
    group: Close-out
    truth: "SC1 wording (V6 NEW-2, low): ROADMAP SC1 all under withNonceLock and cite finding and OD IDs match the rules applied"
    status: partial
    ids: [V6-NEW-2]
    reason: "ROADMAP.md line 309 still says the census is all under withNonceLock; 12 unlocked sites in scripts/addLiquidity.ts, scripts/deploySepoliaTest.ts and scripts/recover-sell-ladys.ts are escalated (AUD-SCRIPTS-002, ESC-SCRIPTS-01, OD-68, Phase 29 HYG-03) and none are in src/. D-255 reworded only the proof clause. Behavior commits: 252 since babd7e40, 251 cite an ID, 147 cite a finding ID and no OD ID; the taxonomy tool enforces at least one ID."
    artifacts:
      - path: ".planning/ROADMAP.md"
        issue: "line 309 SC1 census and ID clauses"
    missing:
      - "an operator ruling: reword SC1 with a carve-out for scripts/ per ESC-SCRIPTS-01 and the one-ID rule, or record an override. No override is added here."
  - id: C-3
    group: Close-out
    truth: "SC4 (D-EVIDENCE-BAR, OD-14, SPEC R8): the fork replay describes the sell path that ships"
    status: partial
    ids: [V6-NEW-3, V5-NEW-3]
    reason: "24-FORK-GAPFIX.json (2026-11-21) predates later sell-path edits. V5 found 82c7e43e, abfb6fa2, b1f370b8 and d030327b change no calldata, floors or quotes; V6 also names 10dfa2af and 8478a91b (24-28) which V5 did not list, and nobody diffed those two. 24-31 will edit the same code."
    artifacts:
      - path: ".planning/phases/24-capital-safety-fixes/24-FORK-GAPFIX.json"
        issue: "predates the 24-28 and 24-30 edits"
    missing:
      - "a fresh operator fork replay after 24-31 if it touches sell calldata, floors or quotes"
  - id: C-4
    group: Close-out
    truth: "SC5 and the phase goal (D-623, AC-60): the register and the gates show the round-2 findings closed"
    status: failed
    ids: [register, R10, security]
    reason: "T-24-11213 and CR-19..CR-28 are not in .planning/audit/findings/; 24-SECURITY.md is status draft with threats_open 1; the current R10 pass (24-R10-PREFLIGHT-GAPS.json operator_run_24_30, 2026-12-06) predates 24-31. The register tools pass on their letter (check.ts --stage phase24 and triage PASS fail=0, gate run E)."
    artifacts:
      - path: ".planning/audit/findings/"
        issue: "no record for T-24-11213 or CR-19..CR-28"
      - path: ".planning/phases/24-capital-safety-fixes/24-SECURITY.md"
        issue: "threats_open 1, status draft"
    missing:
      - "24-31's RED commit registers T-24-11213 and each confirmed round-2 critical (and capital-relevant warning) with a failing real-path test first"
      - "full gate run after the last behavior commit (suite, census, recordings, taxonomy), R10 preflight on the real .env (AC-60), one new seal, 24-SECURITY.md to threats_open 0"
  - id: C-5
    group: Close-out
    truth: "NEW (V2 NEW-1, low docs): docs match the fail-closed Telegram allowlist (24-11, CAP-09)"
    status: partial
    ids: [V2-NEW-1]
    reason: "docs/CONFIGURATION.md lines 99-100 still say empty TELEGRAM_ALLOWED_SENDERS and TELEGRAM_ALLOWED_CHANNELS mean allow all (re-read at HEAD) and the file never mentions TELEGRAM_ALLOW_MODE; since 24-11 an empty list denies everyone and boot refuses without the mode."
    artifacts:
      - path: "docs/CONFIGURATION.md"
        issue: "99-100"
    missing:
      - "correct both rows and document TELEGRAM_ALLOW_MODE"
  - id: C-6
    group: Close-out
    truth: "NEW info records (no failure scenario today)"
    status: partial
    ids: [V1-NEW-2, V1-NEW-3, V2-NEW-2, V3-NEW-4, V4-NEW-2, V4-NEW-3, V5-NEW-2, V6-NEW-1, V6-NEW-4]
    reason: "V1-NEW-2: D-34 V3 half never exercised on a real taxed V3 token (24-04 disclosed). V1-NEW-3: proof standard relaxed under D-61/D-120. V2-NEW-2: src/utils/db.ts:896 and :1552 still export the unused getTradeIdForPendingToken (re-read at HEAD; eleven test mocks list it). V3-NEW-4: test/.env.test unread by the verifier secret guard. V4-NEW-2: loose SPEC mappings for AUD-BUY-056. V4-NEW-3: 24-22 SUMMARY says AUD-DB-039 which does not exist (IN-31 was deferred). V5-NEW-2: AUD-API-021 has no failing-first proof (test after fix 248eab01, empty closing commit 84dbf255, D-507). V6-NEW-1: minOut 0 guarantee lives at the four call sites bot.ts:1515, :1820, :2378, :2768. V6-NEW-4: 24-SECURITY.md draft."
    artifacts:
      - path: "src/utils/db.ts"
        issue: "896, 1552 unused getTradeIdForPendingToken"
    missing:
      - "remove the dead statement or leave as a Phase 29 item; operator may accept the rest"
  - id: C-7
    group: Close-out
    truth: "REQUIREMENTS.md CAP marks (CAP-05, CAP-10, CAP-11, CAP-13, CAP-17 no longer hold; CAP-18 flagged on CR-27; CAP-06 watch on WR-88 and WR-89)"
    status: failed
    ids: [CAP-05, CAP-10, CAP-11, CAP-13, CAP-17, CAP-18, CAP-06]
    reason: "V6: CAP-05 (CR-20, WR-64, WR-65), CAP-10 (CR-23, WR-88), CAP-11 (T-24-11213, CR-22, CR-24, WR-66, WR-75, WR-76), CAP-13 (CR-21, WR-83, WR-85, WR-87), CAP-17 (T-24-11213, CR-19, CR-25, CR-26, CR-28) are no longer true; CAP-18 holds for same-build processes but CR-27 puts two signers at risk at the live upgrade; CAP-06 residual only. REQUIREMENTS.md lines 47, 52, 53, 55, 59, 60 and 222-235 still say Complete. This report does not edit REQUIREMENTS.md; the orchestrator reverts the marks."
    artifacts:
      - path: ".planning/REQUIREMENTS.md"
        issue: "checkboxes lines 47, 52, 53, 55, 59 and traceability lines 222, 227, 228, 230, 234 say Complete"
    missing:
      - "revert CAP-05, CAP-10, CAP-11, CAP-13, CAP-17 to Pending now; flag CAP-18; re-mark after 24-31 verifies"
deferred:
  - truth: "SC1 census wording: every signing site under withNonceLock (AUD-SCRIPTS-002: 12 unlocked sites in scripts/addLiquidity.ts, scripts/deploySepoliaTest.ts, scripts/recover-sell-ladys.ts; 0 in src/)"
    addressed_in: "Phase 29"
    evidence: "ESC-SCRIPTS-01 and OD-68; ROADMAP Phase 29 requirements include HYG-03 (ROADMAP.md line 499). Census at HEAD per gate run E: 27 sites, locked 15, unlocked 12 (all scripts/). The SC1 wording itself still needs an operator ruling (C-2)."
  - truth: "Round 1 findings deferred to Phase 29 (20): WR-09, WR-29, IN-01, IN-02, IN-03, IN-05, IN-16, IN-31, IN-32, IN-33, IN-34, IN-35, IN-37, IN-45, IN-46, IN-47, IN-52, IN-53, IN-56, IN-59"
    addressed_in: "Phase 29"
    evidence: "24-REVIEW-DISPOSITION.md: 20 rows disposition deferred (lines 919, 939, 1012-1070), none critical; reasons are impossible-state guards, dead code, wording, accessibility, mock hygiene, and IN-31 (gas of reverted public transactions, D-260 allows no new table or step)"
  - truth: "Only eth is enabled; base or arbitrum refuses boot (AUD-DB-041)"
    addressed_in: "Phase 29"
    evidence: "V6 Human verification table: carried setup note, AUD-DB-041 owned by Phase 29; confirm BSC/Base/Arbitrum gas ceilings before enabling those chains"
behavior_unverified_items:
  - truth: "V5 NEW-1 (24-30 D-600): a bloXroute-cancelled exit attempt resolves not-landed (reason cancelled) and is never read as a landed sale"
    test: "Run a real-path case: a full private sell on bloXroute whose nonce is cancelled by settleOpenNonce; read the exit_attempts row"
    expected: "the row resolves not-landed with reason cancelled; no phantom partial or sell row; a takeover consuming the nonce resolves preempted"
    why_human: "exitEngine.ts:3281-3283, :3866-3871, :4086-4101 are present and wired but no test exercises them (D-609); a state transition that grep cannot prove. 24-31 adds the case (D-623)."
behavior_unverified_closed:
  - truth: "T-24-11016 (24-10): a hard kill between a buy's closed intent and its trades row leaves exactly one tracked position after restart"
    closed_by: "9bc87fac (24-25 Task 7): the KP-closed-before-row kill point runs as a railed child killed with SIGKILL, then the real boot on the same database file"
    closed_note: "D-385: at this kill point the position has already been sold before the kill, so after the restart the right outcome is one sold buy row with its linked sell row, nothing left open or armed, the loss counted in daily loss, and no second buy of the same token (the 24-10 design). The test checks exactly that."
human_verification:
  - test: "Live npm run db:upgrade (schema 7 to 18, backup first, operator-run), only after CR-27 and WR-101 are fixed"
    expected: "backup verified, migration commits, R9 range passes, no old-build bot running"
    why_human: "operator-run on the live database; the live copy is still schema 7 and CR-27 means the tool cannot see a running old-build bot"
  - test: "R10 operator preflight on the real .env after 24-31's last behaviour commit (SPEC AC-60)"
    expected: "npm run preflight passes with no trade and no write"
    why_human: "the current pass (24-R10-PREFLIGHT-GAPS.json operator_run_24_30, 2026-12-06) predates 24-31; only the operator holds the real .env"
  - test: "DASHBOARD_PORT collision before a live start (WR-65): Docker Desktop holds 8080"
    expected: "the dashboard binds a free port, or the conflict is reported before positions are armed"
    why_human: "depends on the operator's machine and .env"
  - test: "A fresh operator fork replay if 24-31 touches sell calldata, floors or quotes (D-EVIDENCE-BAR)"
    expected: "24-FORK-GAPFIX-style record: runs byte-identical on the LADYS, PEPE, HORSE, AGI, DECIST, KEK and taxed-token fixtures"
    why_human: "needs the operator's mainnet fork RPC; 24-FORK-GAPFIX.json predates later sell-path edits"
  - test: "Dashboard visual re-check if 24-31 touches the dashboard (WR-90..WR-99, IN-78..IN-85)"
    expected: "dist rebuilt, no .js shadows under dashboard/src, the 12 checks of 24-28 Task 10 re-run on a seeded temp database"
    why_human: "visual and real-time behaviour"
---

# Phase 24: Capital-Safety Fixes Verification Report (round 2, consolidation of six slice verifiers)

**Phase Goal:** Every confirmed capital-safety finding is fixed on the current layout, with RED to GREEN real-path proof. After this phase: monitoring cannot be silently stopped and an anti-rug emergency sell never waits behind a buy; no buy can be lost, double-fired, submitted unprotected, triggered by an unauthorized source or sized against disabled limits; every held position is monitored with correct pricing and its sells are bounded and private; anti-rug survives a dashboard stop and WebSocket reconnects; no confirmed S0/S1 finding remains open before any move begins.
**Verified:** 2026-12-07T16:30:00Z
**Status:** gaps_found
**Re-verification:** Yes, after gap closure (24-22..24-30). Replaces the 2026-11-20 report (gaps_found, 3/7).
**Code state:** HEAD ee8f6d74. Nothing under src/, scripts/, test/ or dashboard/ changed since a090291e (per the brief); gate run E (443 files, 2538/2538) therefore covers the code as it stands.

## Verdict

The goal is not achieved. The gap round (24-22..24-30) closed every finding of the first review and both security re-opens of the phase gate; the suite, the register tools and the seal are green; SC6 holds. Six verifier slices (V1..V6) then checked every truth, artifact and key link of all 30 plans against the code at HEAD and found no FAILED plan truth, but 63 PARTIAL truths (V1 12, V2 12, V3 7, V4 15, V5 17; plus 20 SUPERSEDED). Every PARTIAL cites a round-2 review ID or T-24-11213. At phase level the damage is larger than any one plan truth: one confirmed critical in the security gate (T-24-11213, unregistered) and 10 criticals, 44 warnings and 29 infos from the second code review, all `open` in 24-REVIEW-DISPOSITION.md, sit in code the phase marks fixed. I re-read T-24-11213 (exitEngine.ts:3283-3290, :1298-1301), CR-22 (exitEngine.ts:2692-2696) and CR-23 (txSettle.ts:435-451) at HEAD and each is present; V6 re-read CR-19, CR-20 and CR-25 and found them present. The operator has ruled (D-623) that all of it is fixed in plan 24-31. Until 24-31 runs, SC2, SC3, SC4 and SC5 do not hold in substance, and CAP-05, CAP-10, CAP-11, CAP-13 and CAP-17 are no longer true.

The pattern is the one recorded after round 1: the success path of each mechanism is built and proven, the failure path (a slow evaluation, a throwing fan-out, a budget that expired, a block read that fails, a decoy storage slot) is not. The green suite does not see these because the tests mock the mechanism; 24-31's failing real-path tests first are the only proof that counts (D-120).

## Goal Achievement

### Observable Truths

The six ROADMAP success criteria are the contract (ROADMAP.md lines 308-329, SC1 as reworded by D-255); the goal sentence is the seventh row. Slice evidence: V6 (phase level), V1..V5 (plans).

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: every CAP item closes with proof (failing real-path test before the fix, one full railed run per gate); behavior commits cite IDs; the census reports at least N sites, all under withNonceLock | UNCERTAIN (WARNING, needs an operator ruling) | Closure rule VERIFIED: `check.ts --stage phase24 --through-wave D` and `--stage triage` PASS fail=0 pending=0 (gate run E logs); gate E 2538/2538, 13 steps exit 0; 251 of 252 behavior commits cite an ID, 53de0b6b ratified by 5d8be6e97dbd (D-499) (V6). Not literal: the census clause says all under withNonceLock but 12 unlocked scripts/ sites are escalated (AUD-SCRIPTS-002, ESC-SCRIPTS-01) and ROADMAP.md:309 has no carve-out (C-2); floor 24 against 27 measured (C-1, re-read: signing-census-exceptions.json:3); CR-28 (the census cannot see a wrong-chain lock); AUD-API-021 has no failing-first proof (V5 NEW-2, D-507) |
| 2 | SC2: monitoring cannot be silently stopped on the real lock (contained rejections plus global handler; re-entrant lock throws; bounded and alerted lock waits; anti-rug nonce authority ahead of a buy escalation) | FAILED (BLOCKER) | Mechanisms VERIFIED (bot.ts:6052, :6084, :6104-6106; nonceAuthority.ts:75, :79-80; globalRejection 8/8; AUD-TX-001/-003). Failure paths broken: CR-20 (alert lost and leaks the RPC key), CR-23 (unbounded lock hold, no mark, no alert), CR-22 (anti-rug waits a full confirm window behind a missed routine sell), CR-24, T-24-11213 (takeover refused after the lender's budget expired), WR-88 (default bounds shorter than a legitimate hold) |
| 3 | SC3: the buy path is safe for V2 and V3 (landed buy held and armed; no minOut 0; one chain:token one submission; strict env parser; fail-closed Telegram allowlist; no untracked position after a crash; dead approve paths deleted) | FAILED (BLOCKER on the headline) | Six of seven bullets VERIFIED: buy_intents dbSchema.ts:447, synchronous FULL db.ts:48, floorFromQuote at bot.ts:1515, :1820, :2378, :2768, claimBuy bot.ts:602, TELEGRAM_ALLOW_MODE telegramListener.ts:134-138, simulateSell and maybeApproveForChain gone. Parser bullet PARTIAL (WR-89: `45` for MEV_CONFIRM_WINDOW_MS passes boot and sends every private tx public; WR-88). Headline undercut by CR-19 (decoy slot passes the mutability gate, V6 re-read), WR-61 (snipes while the breaker is tripped), WR-62, WR-58, WR-59, WR-60 |
| 4 | SC4: the exit and anti-rug path is safe (OD-14 minOut with fork replay; monitors retry on a missing price; decimals-correct pricing; approvals fee-capped and private; Stop and reconnects leave anti-rug armed, one per-chain owner) | FAILED (BLOCKER on the last bullet) | VERIFIED: floors via sellQuoteForFloor and floorFromQuote exitEngine.ts:1048, :1088-1111, V2 fallback refuses a 0 floor (:2408, D-250), AUD-EXIT-001/-030/-031, AUD-EXIT-002/-003, probe amount and decimals stored (:99-138, :429-430), single WebSocketProvider at provider.ts:284, Stop pauses kind dex only (chains.ts:154-165). FAILED as written: anti-rug armed for every held position, by CR-21 (resumed position never added to the live subscription), CR-25 and CR-26 (a rug closed handled-safe or unevaluated), WR-83, WR-85, WR-87. Fork replay freshness caveat (C-3) |
| 5 | SC5: the register shows zero confirmed S0/S1 outside fixed/verified or an explicit operator escalation, none deferred automatically | FAILED (BLOCKER in substance) | The tools pass (check.ts phase24 and triage fail=0); but T-24-11213 (critical, confirmed) and CR-19..CR-28 (10 criticals, reviewer-reported) are in no register record; 24-SECURITY.md is draft with threats_open 1. Not an auto-deferral: D-623 is an operator-ordered sequence, so D-STOP-THE-LINE is not violated, but the register cannot show them closed until 24-31 (C-4) |
| 6 | SC6: a second bot process on the same wallet is refused whichever OS user or HOME/USERPROFILE it starts with (CAP-18) | VERIFIED (same-build processes) | processLock.ts:83-100 returns constants only (V6); CR-27 is a blind spot at the live upgrade, carried as R5-a, not a failure of the criterion's text |
| 7 | Goal: every confirmed capital-safety finding fixed on the current layout with RED to GREEN real-path proof; no confirmed S0/S1 open before any move | FAILED (BLOCKER) | T-24-11213 confirmed open; CR-19..CR-28 present where re-read; 83 round-2 findings `open` (24-REVIEW-DISPOSITION.md: 83 open, 114 fixed, 20 deferred) |

**Score:** 1/7 truths verified (SC6). 1 present-and-wired truth with no behavioural proof (V5 NEW-1) is carried in `behavior_unverified_items`. The drop from 3/7 is the SC1 override ceasing to be needed (D-255) and SC5 no longer holding in substance; no round-1 truth that held then has regressed except SC5.

### Slice results

| Slice | Plans | Truths | Verified | Partial | Superseded | Failed |
|---|---|---|---|---|---|---|
| V1 | 24-01..08 | about 140 | rest | 12 | 8 | 0 |
| V2 | 24-09..15 | 107 | 94 | 12 | 1 | 0 |
| V3 | 24-16..21 | 113 | 96 | 7 | 10 | 0 |
| V4 | 24-22..25 | 72 | 57 | 15 | 0 | 0 |
| V5 | 24-26..30 | 81 | 63 | 17 | 1 | 0 |
| V6 | phase level | SC1-5 PARTIAL by V6, SC6 VERIFIED | | | | |

V6 called SC1..SC5 PARTIAL; I resolved each to FAILED or UNCERTAIN because a bullet of SC2, SC3 and SC4 is observably broken at HEAD and an operator ruling decides SC1. Where a slice calls a plan truth PARTIAL the gap list above names the ID.

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|--------------|----------|
| 1 | The 12 unlocked scripts/ signing sites (AUD-SCRIPTS-002) against SC1's all under withNonceLock | Phase 29 | ESC-SCRIPTS-01, OD-68, HYG-03 (ROADMAP.md:499); census 27 sites, 12 unlocked, all scripts/ |
| 2 | 20 round-1 findings: WR-09, WR-29, IN-01, IN-02, IN-03, IN-05, IN-16, IN-31, IN-32, IN-33, IN-34, IN-35, IN-37, IN-45, IN-46, IN-47, IN-52, IN-53, IN-56, IN-59 | Phase 29 | 24-REVIEW-DISPOSITION.md rows deferred, each with a reason; none critical |
| 3 | Base or arbitrum refuses boot (AUD-DB-041); BSC/Base/Arbitrum ceilings unconfirmed | Phase 29 | V6 human table |

Not deferred, and must not be: T-24-11213 and every round-2 finding (D-623, D-STOP-THE-LINE).

### Required Artifacts (consolidated by subsystem)

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/utils/nonceAuthority.ts` | per-chain lock, re-entrancy throw, priority lane, bounded waits | VERIFIED with defect | per-chain key consistent (R3 review); bounds too short at defaults (WR-88) |
| `src/utils/txSettle.ts`, `mevStrategies/*` | lock held until decided, takeover, late-lender | PARTIAL | CR-23, CR-24, WR-73..WR-82, IN-69, IN-70 |
| `src/exitEngine.ts` | net-of-tax floors, bounded ladders, chain-truth attempts | PARTIAL | floors verified; CR-22, T-24-11213, WR-66..WR-72 |
| `src/anti-rug/detector.ts`, `src/utils/provider.ts` | rug evaluation with retry, checkpoint, one owner per chain | PARTIAL | single owner verified; CR-21, CR-25, CR-26, WR-83..WR-87 |
| `src/bot.ts` | write-ahead intents, claim, signing gates, boot order | PARTIAL | intent machinery sound (R1 trace); CR-20, CR-21, WR-59..WR-65 |
| `src/utils/honeypot/bytecodeScan.ts` | immutable-token gate | PARTIAL | CR-19, WR-58 |
| `src/utils/notifier.ts`, `telegramMarkdown.ts` | alerts that arrive | PARTIAL | plain-text resend present; unbounded text (CR-20) |
| `src/utils/envNumber.ts` | one strict parser, cross-key rules | PARTIAL | WR-88, WR-89 |
| `scripts/db-upgrade.ts`, `src/utils/dbUpgrade.ts`, `processLock.ts` | guarded live upgrade; one process per wallet | PARTIAL | constants-only lock verified; CR-27 |
| `src/api/emergencyJob.ts`, `routes/controls.ts` | bounded job, force sell | PARTIAL | WR-91, V3 NEW-1, V3 NEW-2 |
| `dashboard/src/**` and `dashboard/dist` | truthful UI; built Phase 24 UI | PARTIAL | dist dated 2026-12-05, no shadows (VERIFIED); WR-92..WR-98 |
| `scripts/check-signing-census.ts`, `check-knownbug-flips.ts`, `check-real-db-migration.ts`, `revert-proof.ts`, `check-commit-taxonomy.ts` | gates that cannot pass wrongly | PARTIAL | CR-18 and WR-57 fixed (R7 review); CR-28, WR-100, WR-101 |
| `.planning/phases/24-capital-safety-fixes/proofs/wave-A..E` | proof records and GATE-RESULT.json | VERIFIED | gate run E at a090291e (20087c0c), waves A-C and gate run D (V6) |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| lender's signed-hook (full sell and V2/V3 fallback) | takeover-tagged records | skip budget check and beforeSend | NOT_WIRED | T-24-11213: exitEngine.ts:3283 exempts only cancels; :1300 likewise (re-read) |
| submitPrivateSell | no-double-sell guard | afterMiss after the lock is released | NOT_WIRED | CR-22: awaited under the lock, exitEngine.ts:2696 (re-read) |
| settle loop, incomplete consumed-nonce scan | bound, stuck mark, alert | emptyScans, mark() | NOT_WIRED | CR-23: txSettle.ts:435-451 returns incomplete, caller only logs |
| Flashbots takeover handle | lender hashes | broadcast.lenderHashes before fan-out | NOT_WIRED | CR-24 |
| closeCompleteRugEvents | in-flight evaluation, late unknown | event stays open | NOT_WIRED | CR-25, CR-26 |
| retryResumedRegistration | live rug-log subscription | refresh after the arm | NOT_WIRED | CR-21 |
| EIP-1967 slot | token's own DELEGATECALL | reachability check | NOT_WIRED | CR-19 |
| alert text | redact and bound | one helper, notifier backstop | NOT_WIRED | CR-20 (escalate, backstops) |
| db:upgrade and new boot | old-build process lock | both lock folders | NOT_WIRED | CR-27 |
| census | chain half of the lock key | argument 0 of withNonceLock | NOT_WIRED | CR-28 |
| Emergency Sell All, force-sell | positions under a buy-intent identity | trades-only selection | NOT_WIRED | V3 NEW-1: controls.ts:90-95 (re-read) |
| global unhandledRejection handler | alert plus controlled shutdown | bot.ts:6052, :6084 | WIRED | present; alert delivery open (CR-20) |
| Stop route | kind dex pause only | chains.ts:154-165 | WIRED | anti-rug keeps its subscription |
| buy sites | floorFromQuote | bot.ts:1515, :1820, :2378, :2768 | WIRED | no assertion at the broadcaster (V6 NEW-1) |
| processLock | constant folder | processLock.ts:83-100 | WIRED | cross-build blind spot CR-27 |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| Total P&L card | per-position realized P&L | positions.ts:186 | wrong for open positions | FLOWING, wrong figure (WR-92) |
| 24h P&L and Total Exposure cards | /health body | health.ts | 0 on 503 | HOLLOW on failure (WR-96) |
| Stop note and dialog | anti-rug state | chainWsHealth, dry-run, breaker | claims protects when dry-run or tripped | STATIC claim (WR-93, WR-94) |
| per-position anti-rug badge | positions_update push | useWebSocket.ts | wiped every 5 s | FLOWING, then dropped (WR-95) |
| Emergency job summary | skipped rows | emergencyJob.ts:188-191 | counted as not held | FLOWING, wrong figure (WR-90) |
| exposure donut | ETH and BNB figures | ExposureDonut.tsx | mixed currencies | FLOWING, wrong basis (IN-85) |

### Behavioral Spot-Checks

Step 7b SKIPPED by instruction: this run may only read code and run the two gsd-tools queries. Regression evidence used instead: gate run E at a090291e, 443 files, 2538/2538, 0 failed, skipped, todo or unhandled (`proofs/wave-D/gate-run-E-a090291e/`, commit 20087c0c), and the observation that nothing under src/, scripts/, test/ or dashboard/ changed since. The behavior-dependent truth V5 NEW-1 has no test and is carried as PRESENT_BEHAVIOR_UNVERIFIED.

### Probe Execution

Step 7c SKIPPED: the phase declares no `scripts/*/tests/probe-*.sh` and no probe was run.

### Requirements Coverage

All 18 IDs CAP-01..CAP-18 appear in the plans; REQUIREMENTS.md maps exactly CAP-01..CAP-18 to Phase 24 and marks all 18 Complete (traceability lines 218-235, set by 24-29 and D-586). No orphaned requirement. Verdict at HEAD (V6, with V1..V5 rows):

| Requirement | Complete mark | Status | Evidence |
|-------------|---------------|--------|----------|
| CAP-01 | holds | SATISFIED | intent and arming machinery traced sound by round-2 R1; CR-21 is resume time and is charged to CAP-13 |
| CAP-02 | holds | SATISFIED | floorFromQuote at four buy sites; AUD-BUY-003, -006, minOut.test |
| CAP-03 | holds as written | SATISFIED (caveat) | minOut holds; fork replay freshness (C-3); T-24-11213, CR-22, CR-24 affect whether a sell is sent, not its floor |
| CAP-04 | holds | SATISFIED | claimBuy bot.ts:602; buyClaim, AUD-BUY-004 |
| CAP-05 | NO LONGER TRUE | BLOCKED | CR-20 (alert lost, RPC key leaks), WR-64, WR-65 |
| CAP-06 | holds, residual | SATISFIED (watch) | WR-89, WR-88: mis-unit timing values still pass boot; not a mark reversal |
| CAP-07 | holds | SATISFIED | AUD-EXIT-002/-003; WR-91 is a separate exit-poll gap in the job |
| CAP-08 | holds | SATISFIED | D-30, D-60 honoured |
| CAP-09 | holds | SATISFIED | telegramListener.ts:134-138; docs gap C-5 |
| CAP-10 | NO LONGER FULLY TRUE | BLOCKED | CR-23, WR-88, WR-79 |
| CAP-11 | NO LONGER TRUE | BLOCKED | T-24-11213, CR-22, CR-24, WR-66, WR-75, WR-76 |
| CAP-12 | holds | SATISFIED | chains.ts:154-165; WR-93, WR-94 are display defects |
| CAP-13 | NO LONGER TRUE | BLOCKED | CR-21, WR-83, WR-85, WR-87 (the owner is single, VERIFIED) |
| CAP-14 | holds | SATISFIED | db.ts:48, dbSchema.ts:447; kill-point tests; T-24-11016 closed |
| CAP-15 | holds (D-92 exception) | SATISFIED | WR-69 is approval correctness |
| CAP-16 | holds | SATISFIED | no simulateSell or maybeApproveForChain in src/ outside comments |
| CAP-17 | NO LONGER TRUE | BLOCKED | T-24-11213, CR-19, CR-21..CR-26, CR-28: failure-path defects in findings marked fixed; gate that cannot see a wrong-chain lock |
| CAP-18 | holds for the text, at risk | SATISFIED (flagged) | processLock.ts:83-100; CR-27 at the live upgrade |

Marks to revert (orchestrator, not done here): CAP-05, CAP-10, CAP-11, CAP-13, CAP-17. Flag CAP-18 (CR-27). Watch CAP-06.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| src/exitEngine.ts | 3283-3290, 1300 | takeover-tagged record passes through budget.check() | Blocker | T-24-11213 |
| src/exitEngine.ts | 2696 | guard awaited under the wallet lock | Blocker | CR-22 |
| src/utils/txSettle.ts | 435-451, 631-661 | loop with no bound, mark or alert | Blocker | CR-23 |
| src/utils/honeypot/bytecodeScan.ts | 250-286 | decoy slot trusted | Blocker | CR-19 |
| src/bot.ts | 5012-5019, 6060-6064, 6092-6096 | raw unbounded error text in alerts | Blocker | CR-20 |
| src/anti-rug/detector.ts | 504-519, 2145, 2308 | event closed while evaluation in flight; chunk ends counted as blocks | Blocker | CR-25, CR-26 |
| debt markers TBD, FIXME, XXX | n/a | none in src/, scripts/ or dashboard/src (grep run in this consolidation) | none | no debt-marker blocker |

### Human Verification Required

1. **Live `npm run db:upgrade`** (schema 7 to 18, backup first, operator-run), only after CR-27 and WR-101 are fixed. Expected: backup verified, migration commits, no old-build bot running.
2. **R10 preflight on the real `.env`** after 24-31's last behaviour commit (AC-60). The current pass predates 24-31.
3. **DASHBOARD_PORT collision** before a live start: Docker Desktop holds 8080 (WR-65).
4. **Fresh fork replay** if 24-31 touches sell calldata, floors or quotes.
5. **Dashboard visual re-check** if 24-31 touches the dashboard (WR-90..WR-99); rebuild `dashboard/dist` and re-run the 12 checks of 24-28 Task 10.

Status stays gaps_found: gaps take precedence over human items (Step 9 rule 1).

## Rulings needed before 24-31

Listed, not decided. No override is added by this report.

1. **WR-61, snipes while a chain's anti-rug breaker is tripped.** The deliberate buy refuses on a tripped breaker (bot.ts:725-727, :782); snipes do not (refuseIfStoppedOrPaused bot.ts:821-826; canSnipe riskManager.ts:354 onward has no breaker check), so a chain whose anti-rug exits are suppressed (exitTrigger.ts:286-296) keeps buying. Question: should a tripped breaker refuse new snipes on that chain, and does it also stop Telegram alpha buys?
2. **CR-22, the no-double-sell guard's window under the wallet lock versus D-466.** D-466 (24-27 SUMMARY decisions D-446..D-488) recorded that the guard waits the confirm window; the review says it did not consider the anti-rug lane. Under the lock the private attempt and the fallback share a nonce, so they cannot both mine. Question: keep the 45 s (up to 105 s) window and accept an anti-rug sell of another position waiting behind it, probe once (window 0) under the lock, or release the lock and step aside first. I did not establish whether D-466 was an operator ruling or an executor decision.
3. **WR-89, the MEV_CONFIRM_WINDOW_MS minimum** (envNumber.ts:311-335, min 1 for it and for MEV_CONFIRM_POLL_MS). The operator sets the minimum (a value below it is refused at boot and preflight). Together with WR-88: whether the nonce-lock wait minimums should be tied by a cross-key rule to the exit ladder (default anti-rug lane hold about 156 s against a 150 s bound).
4. **V3 NEW-2, the force-sell budget.** Force-sell runs executeFullSell with no budget (controls.ts:137-150). The code comment cites D-48; the 24-18 SUMMARY names D-148, an executor decision with no entry in 24-CONTEXT.md. Question: record the unbounded force-sell as the operator's ruling, or give it a bound that does not cut off the public fallback. WR-97 (dialog locked while the sale runs) depends on the answer.
5. **V4 NEW-1, D-380.** One bounded attempt per GoPlus, Mudra and Unicrypt lock read refuses more launches on a flaky API. 24-25 SUMMARY asks for confirmation; D-569 covers D-376 only. D-385 (T-24-11016 outcome is sold, not armed) should be recorded as a ruling too; its text is preserved above in `behavior_unverified_closed`.
6. **V6 NEW-2, ROADMAP SC1 wording.** Reword the census clause with a scripts/ carve-out per ESC-SCRIPTS-01 (and the one-ID rule the taxonomy tool enforces), or record an override. The old override is not carried (below).
7. Smaller items where the record shows only an executor decision: V3 NEW-1 (should Emergency Sell All and force-sell cover intent-identity positions; default is fix in 24-31); V5 NEW-1 (D-609: accept as is or add the test; D-623 already schedules the test); V5 NEW-2 (D-507, AUD-API-021 closed by an empty commit without a failing-first proof).

## Overrides and Suggestions

The 2026-11-20 override ("a separate reviewer re-runs that proof independently", resting on D-61, D-120, D-252) is **not carried**: ROADMAP.md line 309 was reworded by D-255 to say a failing real-path test before the fix commit, one full railed run per gate and no independent re-run of each proof, so the must-have it matched no longer exists. The process cuts stay on record as accepted risks AR-24-01 and AR-24-02 (24-SECURITY.md lines 431-432). The remaining SC1 mismatch is a different clause (census, ID wording); it needs the operator's ruling (item 6 above), so no override is suggested or applied. `overrides_applied: 0`.

## Gaps Summary

42 gap entries in the frontmatter, grouped the way D-623 slices plan 24-31:

| Group | Entries | Round-2 IDs | Other |
|-------|---------|-------------|-------|
| R1 buy path | R1-a..R1-g | 15 (CR 3, WR 8, IN 4) | V4 NEW-1 |
| R2 exits | R2-a..R2-f | 13 (CR 1, WR 7, IN 5) | V5 NEW-1 |
| R2/R3 takeover (security) | RT-1 | 0 | T-24-11213 (siblings WR-66, WR-73, WR-75) |
| R3 wallet lock, settle, relays | R3-a..R3-e | 14 (CR 2, WR 10, IN 2) | |
| R4 anti-rug and WebSocket owner | R4-a..R4-c | 11 (CR 2, WR 5, IN 4) | |
| R5 database and settings | R5-a..R5-c | 6 (CR 1, WR 2, IN 3) | CR-27 before any live db:upgrade |
| R6 API and dashboard | R6-a..R6-f | 18 (WR 10, IN 8) | V3 NEW-1, V3 NEW-2 |
| R7 gate tools | R7-a..R7-d | 6 (CR 1, WR 2, IN 3) | |
| Close-out | C-1..C-7 | 0 | census floor, SC1 wording, fork replay, register and gates and R10 and security, docs, info records, CAP marks |

Capital-relevant warnings the reviewers and V6 single out: WR-61, WR-62, WR-66, WR-67, WR-70, WR-75, WR-83, WR-85, WR-87, WR-88, WR-89, WR-91. Order inside 24-31 suggested by the facts: CR-27 and WR-101 before any live db:upgrade; RT-1 with WR-66, WR-73, WR-75 as one change; CR-22 after its ruling; the RED commit registers T-24-11213 and each confirmed critical.

## Round-2 coverage check

Each row: ID, severity, group and gap entry, then the truth, SC or CAP it affects (plan truths named by plan and AUD ID where a slice cites them) or standalone.

| ID | Sev | Gap entry | Affects |
|----|-----|-----------|---------|
| CR-19 | critical | R1-a | SC3 headline, CAP-17; 24-11 AUD-BUY-014; 24-25 AUD-BUY-046 |
| CR-20 | critical | R1-b | SC2, CAP-05; 24-06 AC-19; 24-25 AUD-DB-027 |
| CR-21 | critical | R1-c | SC4 last bullet, CAP-13, CAP-17; 24-07 AC-42; 24-24 AC-42; 24-25 AUD-BUY-043 |
| CR-22 | critical | R2-a | SC2, CAP-11, CAP-10; 24-27 AUD-EXIT-034; 24-26 AC-24 |
| CR-23 | critical | R3-a | SC2, CAP-10, CAP-17; 24-12 stuck-wallet truth; 24-26 AUD-TX-042, AUD-TX-039 |
| CR-24 | critical | R3-b | SC2, CAP-11; 24-12 D-58(b) proof; 24-26 AUD-TX-036 |
| CR-25 | critical | R4-a | SC4, CAP-13, CAP-17; 24-19 checkpoint truth; 24-24 AUD-ANTIRUG-029 |
| CR-26 | critical | R4-a | SC4, CAP-13, CAP-17; 24-07 chunked backfill; 24-19; 24-24 AUD-ANTIRUG-029 |
| CR-27 | critical | R5-a | SC6 and CAP-18 (live upgrade); 24-14 D-54 truth |
| CR-28 | critical | R7-a | SC1 census, CAP-17; 24-08 AC-63/64; 24-16 AC-70; 24-26 AC-63/64 |
| WR-58 | warning | R1-a | SC3; 24-25 AUD-BUY-046 |
| WR-59 | warning | R1-e | SC3; 24-11 routing truth, AUD-BUY-021 |
| WR-60 | warning | R1-e | SC3; 24-25 AUD-BUY-056; 24-11 routing truth |
| WR-61 | warning | R1-d | SC3 headline; ruling item 1 |
| WR-62 | warning | R1-d | SC3; 24-13 signing-time guards; 24-25 AUD-BUY-044 |
| WR-63 | warning | R1-f | SC4 Stop bullet; 24-28 AUD-API-028 (D-259) |
| WR-64 | warning | R1-d | CAP-05; 24-13 D-13; 24-06 D-01 |
| WR-65 | warning | R1-f | CAP-05; 24-06 D-01; human item 3 |
| WR-66 | warning | R2-d | CAP-11; T-24-11213 sibling; 24-12 D-57 |
| WR-67 | warning | R2-b | SC4; 24-17 attempt identity; 24-30 AUD-EXIT-048 |
| WR-68 | warning | R2-b | SC4; 24-17 attempt identity; 24-30 AUD-EXIT-048 |
| WR-69 | warning | R2-c | CAP-15; 24-27 AUD-EXIT-041 |
| WR-70 | warning | R2-c | SC4, CAP-11; 24-05 upgraded dispatch truth |
| WR-71 | warning | R2-b | SC4; 24-17 AUD-EXIT-017 (D-36) |
| WR-72 | warning | R2-c | SC2, SC4; 24-05 dispatch truth; 24-27 AUD-EXIT-032 |
| WR-73 | warning | R3-c | CAP-11; T-24-11213 family; 24-12 D-57 |
| WR-74 | warning | R3-b | CAP-11; 24-26 AUD-TX-036 (D-411) |
| WR-75 | warning | R3-c | CAP-11; T-24-11213 sibling |
| WR-76 | warning | R3-e | CAP-11; 24-26 AUD-TX-039; AC-40 |
| WR-77 | warning | R3-c | CAP-11; 24-12 D-57 |
| WR-78 | warning | R3-c | CAP-11; 24-12 D-57 |
| WR-79 | warning | R3-d | CAP-10; 24-26 AUD-TX-043 (AC-22/23/24) |
| WR-80 | warning | R3-d | 24-26 AUD-TX-039; D-426 |
| WR-81 | warning | R3-a | 24-12 D-57 outcome from chain truth |
| WR-82 | warning | R3-b | 24-12 D-57 outcome; 24-26 AUD-TX-036 |
| WR-83 | warning | R4-b | CAP-13; 24-07; 24-24 AUD-ANTIRUG-031 |
| WR-84 | warning | R4-b | CAP-13; 24-07 duties truth; 24-24 AUD-TX-033 |
| WR-85 | warning | R4-b | CAP-13; 24-07; 24-24 AUD-TX-034 |
| WR-86 | warning | R4-b | CAP-13; 24-07 D-44 truth; 24-24 |
| WR-87 | warning | R4-b | SC4, CAP-13; 24-07 AC-42; 24-24 AUD-ANTIRUG-031 |
| WR-88 | warning | R5-b | SC2, SC3 parser bullet, CAP-06, CAP-10; 24-05 AC-22; 24-23 AUD-DB-028 |
| WR-89 | warning | R5-b | SC3 parser bullet, CAP-06; 24-09 D-22; 24-23 AUD-DB-028; ruling item 3 |
| WR-90 | warning | R6-a | 24-18 D-48 job truth |
| WR-91 | warning | R6-a | CAP-07 (V6); 24-28 AUD-API-019; 24-18 |
| WR-92 | warning | R6-b | 24-28 AUD-DASH-015 |
| WR-93 | warning | R6-c | CAP-12 display; 24-28 AUD-DASH-013 |
| WR-94 | warning | R6-c | 24-28 AUD-DASH-013 stop-note truth |
| WR-95 | warning | R6-c | standalone |
| WR-96 | warning | R6-b | standalone |
| WR-97 | warning | R6-d | 24-18 D-48 force-sell truth; V3 NEW-2 |
| WR-98 | warning | R6-d | 24-28 AUD-DASH-022 |
| WR-99 | warning | R6-d | standalone (necessity) |
| WR-100 | warning | R7-b | CAP-17; 24-02 AC-06; 24-22 AUD-SCRIPTS-012 |
| WR-101 | warning | R7-c | CAP-17; 24-02 AC-56; blocks live db:upgrade |
| IN-60 | info | R1-b | CAP-05 alert text (with CR-20); 24-25 AUD-DB-027 |
| IN-61 | info | R1-b | CAP-05 alert text (with CR-20); 24-25 AUD-DB-027 |
| IN-62 | info | R1-f | standalone |
| IN-63 | info | R1-d | standalone |
| IN-64 | info | R2-c | 24-27 AUD-EXIT-032 |
| IN-65 | info | R2-c | 24-28 AUD-API-022 |
| IN-66 | info | R2-e | standalone |
| IN-67 | info | R2-e | standalone |
| IN-68 | info | R2-e | standalone |
| IN-69 | info | R3-c | standalone |
| IN-70 | info | R3-c | 24-26 AUD-TX-049 |
| IN-71 | info | R4-c | standalone |
| IN-72 | info | R4-c | standalone |
| IN-73 | info | R4-c | standalone |
| IN-74 | info | R4-c | standalone |
| IN-75 | info | R5-a | 24-14 D-54 (db-upgrade header) |
| IN-76 | info | R5-a | 24-14 D-54 (owner claim) |
| IN-77 | info | R5-c | standalone |
| IN-78 | info | R6-a | standalone |
| IN-79 | info | R6-a | 24-18 job truth |
| IN-80 | info | R6-a | standalone |
| IN-81 | info | R6-a | standalone |
| IN-82 | info | R6-a | standalone |
| IN-83 | info | R6-d | standalone |
| IN-84 | info | R6-c | standalone |
| IN-85 | info | R6-b | 24-09 AUD-DB-013 (display only) |
| IN-86 | info | R7-c | 24-02 AC-56 |
| IN-87 | info | R7-c | 24-02 AC-56; 24-14 |
| IN-88 | info | R7-d | standalone |

Security gate: T-24-11213 (critical) | RT-1 | SC2, SC5, CAP-11, CAP-17; 24-12 D-57 takeover truth; 24-18 D-58(a) truth. Present.

### NEW items (20 slice-level entries, 12 clusters)

| NEW item | Severity as the slice gave it | Gap entry |
|----------|-------------------------------|-----------|
| V1 NEW-1 census floor 24 against 27 | low (S4) | C-1 |
| V1 NEW-2 D-34 V3 half unexercised | info | C-6 |
| V1 NEW-3 proof standard relaxed (D-61, D-120) | info | C-6 |
| V2 NEW-1 docs/CONFIGURATION.md:99-100 | low (docs) | C-5 |
| V2 NEW-2 getTradeIdForPendingToken unused export | info | C-6 |
| V2 NEW-3 census floor | info | C-1 |
| V3 NEW-1 intent-identity positions omitted by Emergency Sell All | S3 | R6-e |
| V3 NEW-2 force-sell has no budget | S4 | R6-f |
| V3 NEW-3 census floor never ratcheted (28 at gate C) | S4 | C-1 |
| V3 NEW-4 test/.env.test unread | info | C-6 |
| V4 NEW-1 D-380 and D-385 have no operator ruling | low | R1-g |
| V4 NEW-2 loose SPEC mappings | info | C-6 |
| V4 NEW-3 stale 24-22 SUMMARY wording (AUD-DB-039) | info | C-6 |
| V5 NEW-1 D-600 exit-attempt side untested (D-609) | low to medium (BSC) | R2-f |
| V5 NEW-2 AUD-API-021 no failing-first proof | info | C-6 |
| V5 NEW-3 fork replay predates later sell-path edits | info | C-3 |
| V6 NEW-1 minOut 0 guarantee at call sites only | info | C-6 |
| V6 NEW-2 ROADMAP SC1 wording | low | C-2 |
| V6 NEW-3 fork replay staleness | warning | C-3 |
| V6 NEW-4 24-SECURITY.md draft, threats_open 1 | info | C-4 and C-6 |

### Counts

- CR 10/10 (CR-19..CR-28)
- WR 44/44 (WR-58..WR-101)
- IN 29/29 (IN-60..IN-88)
- total 83/83
- T-24-11213 present (RT-1; table row above)
- NEW items 20/20 slice-level entries (V1 3, V2 3, V3 4, V4 3, V5 3, V6 4), all mapped above to R1-g, R2-f, R6-e, R6-f, C-1, C-2, C-3, C-4, C-5 or C-6

The counts were checked by counting the table rows of this file after writing it: CR 10, WR 44, IN 29, 83 rows, no duplicate ID. Per group (gap-entry prefix of each row): R1 15, R2 13, R3 14, R4 11, R5 6, R6 18, R7 6 = 83. The frontmatter holds 42 gap entries.

## Differences between slices and sources

- **IN-04.** V6 writes that IN-04 (un-awaited `wsPool.on('Mint')`) is deferred to Phase 29. 24-REVIEW-DISPOSITION.md line 1015 says IN-04 is fixed (AUD-BUY-054, 39202f53), and the round-2 R1 review lists the deferred round-1 rows as WR-09 and IN-01, IN-02, IN-03, IN-05. I follow the disposition file: IN-04 is not deferred.
- **Census measurement.** V3 says 28 sites at gate C; V1, V2 and V6 say 27 at gate E (locked 15, unlocked 12). Both are true at their gate; the floor is 24 either way (re-read at HEAD).
- **Fork replay commits.** V5 checked 82c7e43e, abfb6fa2, b1f370b8 and d030327b; V6 also names 10dfa2af and 8478a91b (24-28). Nobody diffed those two; C-3 stays open.
- **V6 versus V1..V5 on SC1..SC5.** V6 PARTIAL; resolved above to FAILED or UNCERTAIN with the reasons given.
- **Force-sell decision number.** The code comment at controls.ts:137 cites D-48; V3 NEW-2 cites D-148 from the 24-18 SUMMARY. The ruling is the same question either way.

## Carried records

- **D-385** (kept from the old report): at the T-24-11016 kill point the position is already sold before the kill, so after restart the right outcome is one sold buy row with its linked sell row, nothing open or armed, the loss counted in daily loss and no second buy of the same token.
- **Accepted risks** AR-24-01 (no independent re-run of each proof; no proof records after 24-17; D-61, D-120, D-252) and AR-24-02 (no DASHBOARD-CHECKS.md; the operator ran the checks on 2026-12-05).
- **Judgment-tier prohibitions:** none found in the phase plans (V6); no must_haves.prohibitions to route.
- **Gate state for reference:** full suite gate run E 443 files 2538/2538; register `check.ts --stage triage` and `--stage phase24 --through-wave D` PASS fail=0; SEAL-24c sealed at 6ec834d3 (SEAL VALID); Nyquist validated (3571f6c3); UI review 18/24 code-only, warnings only; security draft with threats_open 1 (T-24-11213).

## Read Log

Files read by this consolidating verifier (full unless a range is given):

- `.planning/phases/24-capital-safety-fixes/orchestrator/verify-2026-12-07/INDEX.md` (1-25), `verify-brief.md` (1-33), `V6.md` (1-231, full).
- `V1.md`, `V2.md`, `V3.md`, `V4.md`, `V5.md`: not read in full. Read through shell filters: every row whose status is PARTIAL (line numbers, first columns, the gap-ref column; the full text of the long rows in V1 and V2), and the complete `## NEW gaps` section of each file. Line counts V1 249, V2 235, V3 231, V4 181, V5 173, V6 230. Truth rows marked VERIFIED or SUPERSEDED were not re-opened.
- `.planning/phases/24-capital-safety-fixes/24-VERIFICATION.md` (previous report): 1-439 and 440-699 in full.
- `24-REVIEW.md`: 300-515 (Round 2 how it was run, summary by slice R1..R7), 3910-4110 (Round 2 ID Map and R1-R3 read logs), heading list (`## `/`### ` lines 1-80 of the match output), and via filters: the File and Issue lines of CR-19..CR-28 (lines 937-1216) and the File line of every WR-58..WR-101 and IN-60..IN-88 finding.
- `24-SECURITY.md` 400-449 (Open at the Block Threshold, Open Below, Accepted Risks).
- `24-REVIEW-DISPOSITION.md`: frontmatter head (1-40); filtered: all deferred rows, IN-04, IN-06, IN-14, IN-18, IN-39 rows; counts of disposition open (83), deferred (20) and fixed (114).
- `24-CONTEXT.md` 248-261 ("Rulings at the phase gates", D-569..D-571, D-598..D-623).
- `.planning/ROADMAP.md` 299-343 (Phase 24 section, SC1..SC6); grep Phase 24 and HYG-03 (line 499).
- `.planning/REQUIREMENTS.md`: grep CAP-05/10/11/13/17/18 (lines 47, 52, 53, 55, 59, 60, 222-235, 306-313).

Code read at HEAD:

- `src/exitEngine.ts` 1294-1305, 2686-2699, 3278-3295.
- `src/utils/txSettle.ts` 432-453.
- `src/api/routes/controls.ts` 86-153.
- `scripts/signing-census-exceptions.json` grep (line 3 `floor: 24`).
- `docs/CONFIGURATION.md` grep (lines 99-100).
- `src/utils/db.ts` grep for getTradeIdForPendingToken (lines 896, 1552).
- Debt-marker grep (TBD, FIXME, XXX) over `src/`, `scripts/` and `dashboard/src/`: no matches.

Code claims for CR-19, CR-20, CR-25 and the others not listed rest on V6's re-read and the review text, not on my reading.

Commands run: `gsd-tools query verification.fingerprint` over the 119 files of `orchestrator/verify-2026-12-07/covered-files.txt` (output redirected to a scratchpad file, then copied into the frontmatter verbatim; covered_digest `v4:sha256:40a4dc25...ba6b`), then `verification.status` (result in the final message). Not opened: `.env`, `data/`. No test, build, script or bot was run; no git command was run.

---

_Verified: 2026-12-07T16:30:00Z_
_Verifier: Claude (gsd-verifier), consolidation of slices V1..V6_
