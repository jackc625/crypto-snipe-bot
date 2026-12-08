---
phase: 24-capital-safety-fixes
verified: 2026-12-08T17:46:39Z
status: human_needed
score: "7/7 roadmap truths verified (SC1..SC6 and the goal); plan 24-31's own truths 20/21 verified, 1 present-and-wired but behavior-unverified (IN-67)"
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
  - .planning/phases/24-capital-safety-fixes/24-31-PLAN.md
  - .planning/phases/24-capital-safety-fixes/24-31-SUMMARY.md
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
covered_digest: "v4:sha256:b8ddd4858bd09000b47b034a79df71a08532fe394c5174925aa91601382df5b0"
behavior_unverified: 1
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 1/7
  gaps_closed:
    - "All 10 round-2 criticals: CR-19 (d607dade), CR-20 (a3bb16f6), CR-21 (97ed73a4), CR-22 (1d8fa40d, 6e809131), CR-23 (eab440b7), CR-24 (5288c95f), CR-25 (4e87a768), CR-26 (a11daff4), CR-27 (4c401619), CR-28 (7730c155). Each holds in the round-3 review (24-REVIEW.md 'Round 3: Fixes confirmed'), and I read the cited code at HEAD."
    - "T-24-11213 (RT-1): not reachable at HEAD (D-635); live cases WR-66 and WR-75 fixed (0911b807, AUD-EXIT-049) with the takeover backstop; 24-SECURITY.md status verified, threats_open 0 (0f74bd57)."
    - "Fixed before D-669: WR-66, WR-67, WR-68, WR-71, WR-73, WR-75, WR-101, IN-67, IN-75, IN-76, IN-86, IN-87 (commits in the disposition table)."
    - "R1-g (D-629, D-630 recorded), R2-f (V5 NEW-1 exit-side cases, 99f04a16), C-2 (SC1 reworded by D-631, ROADMAP.md line 309), C-3 (no sell calldata, floor or quote change since 483cc30b), C-4 (register records, disposition 0 open, SECURED, R10 operator run after 7730c155, SEAL-24d)."
  gaps_remaining: []
  regressions:
    - "None confirmed. Two side effects of 24-31 fixes are named by the round-3 review and carried under D-670, not gaps: WR-102 (CR-23 fix: on a passthrough chain, Base or Arbitrum, an attribution failure of 60 s returns nonce-consumed with no lender hashes, so the anti-rug public fallback can be deferred one poll; graded warning, harm class of CR-24, not on the operator's enabled chain, R10 shows enabledChains eth) and IN-92 (CR-26 fix: on a chain whose rug-event ticker failed to install, an owed evaluation re-runs at every poll chunk and never reaches the evaluation-failed alert)."
gaps: []
deferred:
  - truth: "R1 buy path, round-2 warnings and infos not fixed: WR-58 (UUPS check scans the implementation only), WR-59/WR-60 (dust V2 pair and in-lock refusals mark an alpha drop processed), WR-61 (snipes ignore the anti-rug breaker; ruling D-624), WR-62 (deliberate public leg checks Stop before several awaits), WR-63 (second Stop answers already stopped), WR-64 (deliberate-buy guard pre-check outside its containment), WR-65 (dashboard port conflict found after positions are armed), IN-60/IN-61 (raw error text in other alerts, dashboard broadcast), IN-62, IN-63"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; 24-REVIEW-DISPOSITION.md rows 'deferred | Phase 29 (D-669)'; ROADMAP.md Phase 29 'Carried from Phase 24' (line 520). Round-3 additions: IN-89 (more raw-text alert sites) extends IN-60; IN-90 (an EIP-1967 token that writes the implementation slot from its own code still passes the gate) extends WR-58 (D-670)."
  - truth: "R2 exits, not fixed: WR-69, WR-70, WR-72, IN-64, IN-65 (public fallback approvals, floor and give-up bound), IN-66 (V3 slippage clamp), IN-68 (stale comments)"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669); ROADMAP.md line 520"
  - truth: "R3 lock, settle, relays, not fixed: WR-74, WR-82 (lost-race refusal and grant settle), WR-76 (upgraded sell behind its own bloXroute cancel), WR-77, WR-78, IN-69, IN-70 (replacement bid chain; ruling D-634), WR-79, WR-80 (alerts inside the lock, failure alert wording), WR-81 (consumer classified by shape)"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669). Round-3 addition WR-102 (D-670), same area, passthrough chains only."
  - truth: "R4 anti-rug and WebSocket owner, not fixed: WR-83, WR-84, WR-85, WR-86, WR-87 (reconnect re-arm, health claims, subscription swap), IN-71, IN-72, IN-73, IN-74"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669). Round-3 addition IN-92 (D-670)."
  - truth: "R5 settings, not fixed: WR-88 (lock-wait bounds against a legitimate hold; ruling D-627), WR-89 (MEV_CONFIRM_WINDOW_MS=45 passes boot; ruling D-626), IN-77 (preflight probe copy retry)"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669). Round-3 addition IN-93 (os.userInfo throws on a host with no passwd entry, availability only, D-670)."
  - truth: "R6 API and dashboard, not fixed: WR-90, WR-91, IN-78..IN-82 (Emergency Sell All summary and exit-poll re-arm), WR-92, WR-96, IN-85 (money figures), WR-93, WR-94, WR-95, IN-84 (anti-rug display truth), WR-97, WR-98, WR-99, IN-83 (dialog, error boundary), V3 NEW-1 (intent-identity position missed by Emergency Sell All; D-633), V3 NEW-2 (force-sell budget; D-628)"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669); ROADMAP.md line 520 lists V3 NEW-1..4. 24-31 changed no dashboard file; dashboard/dist is dated 2026-12-05 and dashboard/ has no commit after d3d4a381 (2026-12-05)."
  - truth: "R7 gate tools, not fixed: WR-100 (flip gate hides failures behind a named flip; dormant since D-120), IN-88 (detached JSDoc)"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-669; disposition rows deferred | Phase 29 (D-669)"
  - truth: "Close-out items 24-31 skipped because D-669 cut them: C-1 census floor raise (scripts/signing-census-exceptions.json:3 still floor 24; gate run F measured 27 sites, locked 15, unlocked 12), C-5 docs/CONFIGURATION.md (fail-closed Telegram allowlist, TELEGRAM_ALLOW_MODE), C-6 info records (V1 NEW-1..3, V2 NEW-1..3 incl. the unused getTradeIdForPendingToken export, V3 NEW-3..4, V4 NEW-2..3, V5 NEW-2, V6 NEW-1, V6 NEW-4)"
    addressed_in: "Phase 29"
    evidence: "D-669 (24-CONTEXT.md line 279): 'Not run: ... C-1 (census floor raise; the census passes at floor 24) and C-5 (docs)'; ROADMAP.md line 520 carries the V-items. Plan tasks D-669 cut and did not run: 5, 7, 8, 11, 12, 14-20, 23 (Tasks 6, 9, 10, 13, 21 ran only for their criticals)."
  - truth: "Rulings that only the carried items carry out: D-624 (WR-61), D-626 (WR-89), D-627 (WR-88), D-628 dialog half (WR-97, V3 NEW-2), D-633 (V3 NEW-1), D-634 (IN-70)"
    addressed_in: "Phase 29"
    evidence: "24-31-SUMMARY.md 'Findings fixed' bullet 4; ROADMAP.md line 520"
  - truth: "Round-3 code review items: WR-102, IN-89, IN-90, IN-91, IN-92, IN-93"
    addressed_in: "Phase 29"
    evidence: "operator ruling D-670 (24-CONTEXT.md line 280); disposition rows 1124-1129 'deferred | Phase 29 (D-670)'; ROADMAP.md line 520"
  - truth: "20 round-1 findings (WR-09, WR-29, IN-01, IN-02, IN-03, IN-05, IN-16, IN-31..IN-35, IN-37, IN-45, IN-46, IN-47, IN-52, IN-53, IN-56, IN-59) and AUD-DB-041 (preflight passes a Base or Arbitrum config that boot refuses)"
    addressed_in: "Phase 29"
    evidence: "unchanged from round 2; 24-REVIEW-DISPOSITION.md rows deferred; ROADMAP.md line 520"
behavior_unverified_items:
  - truth: "24-31 R2-e / IN-67 (card OD-54): a resolved or ended exit attempt's per-attempt entries (unresolved-since head, alert keys, per-nonce scan cursors) are deleted, so they neither grow for the life of the process nor leak a stale value into a later re-decision of the same id"
    test: "Resolve or end a watched exit attempt, then read exitAttemptUnresolvedSince, exitAttemptAlerted and exitAttemptScanCursor in src/exitEngine.ts for that attempt id (module-private maps)"
    expected: "no entry remains for the id after done() or after the watch ends"
    why_human: "forgetExitAttemptState (exitEngine.ts:4034-4039) is called at 4208, 4337 and 4342 and the round-3 reviewer confirmed it by code read, but no test exercises it: 24-VALIDATION.md line 114 records it manual-only because the maps are module-private and no real path re-decides a resolved attempt. A cleanup invariant that grep cannot prove."
human_verification:
  - test: "IN-67 ruling: accept the per-attempt map pruning as manual-only, or ask for a test"
    expected: "Exact question for the operator: 'IN-67 (plan 24-31, commit 5648934d) deletes an exit attempt's three in-memory map entries when the attempt resolves or its watch ends. It is a memory-growth hygiene fix with no capital effect. The code is in place and wired, the round-3 reviewer confirmed it by reading it, and the Nyquist step recorded it manual-only because the maps cannot be read from a real path. Do you accept it as manual-only (recommended; the phase then closes as passed), or do you want a test added first?'"
    why_human: "The verifier rule leaves a present-and-wired cleanup invariant with no behavioral test as human_needed, never as VERIFIED on presence. Facts: forgetExitAttemptState at exitEngine.ts:4034-4039; callers 4208, 4337, 4342; src/ never deletes exit_attempts rows so ids are not reused (24-VALIDATION.md line 114); no capital path reads these maps."
operator_steps_before_live:
  - "Live npm run db:upgrade (operator only, no agent). Round 2 made CR-27 and WR-101 conditions of it; both are fixed. First confirm no bot of any version runs for this wallet and close any database viewer (D-636: the boot and db:upgrade refuse while any process has data/bot.db open). Command: npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups. The live copy is still schema 7 (R10 note: 7 -> 18); R9 on a copy passed (r9/24-31-7-to-current.json). Not a Phase 24 success criterion; STATE.md HOLD owns it."
  - "DASHBOARD_PORT collision (WR-65, deferred): the operator's .env collides with Docker Desktop on 127.0.0.1:8080; set a free port or quit Docker Desktop before a live start. Operator-machine setting, not a code verification."
---

# Phase 24: Capital-Safety Fixes Verification Report

## Round 3 (2026-12-08)

**Phase Goal:** Every confirmed capital-safety finding is fixed on the current layout, with RED to GREEN real-path proof. After this phase: monitoring cannot be silently stopped and an anti-rug emergency sell never waits behind a buy; no buy can be lost, double-fired, submitted unprotected, triggered by an unauthorized source or sized against disabled limits; every held position is monitored with correct pricing and its sells are bounded and private; anti-rug survives a dashboard stop and WebSocket reconnects; no confirmed S0/S1 finding remains open before any move begins.
**Verified:** 2026-12-08T17:46:39Z
**Status:** human_needed (one low-stakes item, IN-67; no gap)
**Re-verification:** Yes, after plan 24-31 (round 3, narrow scope). Replaces the round-2 report (gaps_found, 1/7), kept below as history.
**Code state:** HEAD f6f29d29. No src/, scripts/ or dashboard/ file changed since 2ea3b6d4 (`git diff --stat 2ea3b6d4..HEAD -- src scripts dashboard` is empty); later commits touch only tests and planning documents. Gate run F at 2ea3b6d4 therefore covers the code as it stands.

### Verdict

The phase goal is achieved under the operator's rulings D-669 and D-670. Every one of the ten round-2 criticals (CR-19..CR-28) is fixed, and for each I read the fix at HEAD (file:line in the table below); the round-3 reviewer independently confirmed each as holding and found no new critical. T-24-11213 is closed (not reachable at HEAD, D-635; its live cases WR-66 and WR-75 fixed; backstop proven by a direct hook test). Each of the 19 register findings 24-31 filed has status fixed in `.planning/audit/findings/`, with a failing real-path test that passed in gate run F. The register tools pass, the security gate is SECURED with threats_open 0, the R10 operator preflight ran after the last behavior commit (7730c155) and passed, and SEAL-24d exists, chained to SEAL-24c. All 42 round-2 gap entries are accounted for: 0 are open. 21 are closed (14 in full, 7 with a carried remainder) and 21 are carried to Phase 29 under D-669 or D-670.

I found no new S0 or S1 in code. I did look at the three round-3 items nearest to capital: WR-102 needs a passthrough chain (Base or Arbitrum; R10 records enabledChains ["eth"] and boot refuses those chains) and a 60 s receipt-read outage, and defers the fallback by one poll rather than losing the sell; IN-90 extends WR-58 (a token whose own code writes the implementation slot still passes the bytecode gate; the reviewer graded it info and it is deferred under D-670); IN-92 needs a failed ticker install on top of a failed evaluation and leaves the event open rather than closing it safe. None is a confirmed new S0/S1, so none is a gap under D-670. They are residual risks the operator accepted by ruling and are listed under `deferred` so they are not forgotten.

The one open point is IN-67: a cleanup invariant (per-attempt map pruning) that is present and wired but has no behavioral test, so by the verifier rule it routes to human verification instead of counting as verified. It carries no capital effect. Everything else a person must do is operator-run before going live, not a verification of this phase (see `operator_steps_before_live`).

Evidence limits, stated plainly: I ran no tests and no gate tools, per the brief. Test status comes from the recorded gate run F (`proofs/wave-D/gate-run-F-2ea3b6d4/vitest-per-file.json`, 466 files). The committed `GATE-RESULT.json` verdict is `fail` because the full suite had 3 failing tests (2582 of 2585); all three were stale tests (AUD-API-004 and AUD-ANTIRUG-038 asserted the confirm window D-625 removed, AUD-EXIT-051 hit its real-time limit under full load), fixed test-only in 1d89ecfb and re-run green, 3 files and 22 of 22 tests (RERUN.md), a re-run recorded by the orchestrator that I did not repeat. The other 463 files passed at 2ea3b6d4 and no src/ change followed. SEAL-24d's "valid" result is likewise taken from the 24-31 SUMMARY and the seal file (`sealed_sha` 3024efa0, chained to 6ec834d3), not re-run by me.

### Truth table (the seven roadmap truths)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: every CAP item closes with proof; behavior commits cite IDs; the census reports at least N sites, every src/ site under withNonceLock, the 12 scripts/ sites escalated | VERIFIED | The operator reworded the census clause by D-631 and ROADMAP.md line 309 now carries it, so round 2's wording question is answered, not open. Census at gate run F: 27 sites, locked 15, unlocked 12, unknown 0, 0 problems; `scripts/signing-census-exceptions.json` lists 8 unlocked rows, all in scripts/addLiquidity.ts, deploySepoliaTest.ts and recover-sell-ladys.ts, none in src/. CR-28 is fixed: `wantChain` (check-signing-census.ts:912) and `compareAtLock` (:989) tie the chain half of the lock key to the signer. `check.ts --stage triage` and `--stage phase24 --through-wave D` both RESULT PASS fail=0 pending=0 (gate run F logs); commit taxonomy PASS. Carried: C-1 (floor 24 against 27 measured, D-669), V5 NEW-2 (AUD-API-021 no failing-first, D-507 recorded deviation). |
| 2 | SC2: monitoring cannot be silently stopped on the real lock (contained rejections plus global handler; re-entrant throw; bounded and alerted lock waits; anti-rug nonce authority ahead of a buy escalation) | VERIFIED | Round-2 mechanisms stand. The failure paths round 2 found broken are fixed: CR-23 (txSettle.ts:685-697 bounds attribution by elapsed time from the first consumed read and releases the lock with a null hash; AUD-TX-054 2/2), CR-22 (exitEngine.ts:3286-3311 waits only until the last target block has passed, bounded by elapsed time, then one window-0 reconcile; AUD-EXIT-050 2/2, AUD-EXIT-034 1/1 with the buy-first case restored in 6e809131), CR-24 (flashbots.ts:388, 541, 582 put the lender hashes on the handle before the fan-out; AUD-TX-056), CR-20 (bot.ts:5070-5075 escalate, 3978, 6168 and 6201 BOT STOPPED all go through alertErrorText, bot.ts:4572 redacts then bounds then escapes; notifier.ts:102-114 bounds every alert at 4000 characters; AUD-DB-042 2/2), T-24-11213 (exitEngine.ts:3806-3818 and 3827-3832 backstop hooks; txSettle.ts:575-615 recordSigned catches a lender failure and lets the taker send; AUD-EXIT-049 3/3, exitTakeoverBackstop 2/2). Carried residual: WR-88 (default lock-wait bounds against a legitimate hold, D-627), WR-70, WR-72, WR-74, WR-76, WR-79..WR-82. |
| 3 | SC3: the buy path is safe for V2 and V3 | VERIFIED | The six bullets round 2 verified are untouched (no src change outside 24-31's list). The headline hole, CR-19, is fixed: bytecodeScan.ts:244 `delegatesOnlyToImplementationSlot` requires the token's own delegation to target sload(IMPL), :295 refuses CALLCODE, :516-526 adds the marker when an EIP-1967 slot is set and the token's own code delegates elsewhere (AUD-BUY-059 1/1). CR-21's buy-side half and CR-20 are in rows 2 and 4. Carried residual, all operator-ruled warnings: WR-58 and IN-90 (a proxy or token with its own upgrade path or slot write), WR-59/WR-60, WR-61 (snipes while the breaker is tripped), WR-62, WR-64, WR-89 (MEV_CONFIRM_WINDOW_MS=45 passes boot, ruling D-626). |
| 4 | SC4: the exit and anti-rug path is safe (minOut with fork replay; monitors retry; decimals-correct; approvals fee-capped and private; Stop and reconnects leave anti-rug armed, one owner per chain) | VERIFIED | Round-2 floors and approvals stand. The three FAILED parts are fixed: CR-21 (bot.ts:5500-5545 `retryResumedRegistration` waits for the arm, refreshes the subscription with `startChainAntiRugListener`, alerts armed late, retries every block; AUD-BUY-061 1/1), CR-25 (detector.ts:431-441 `markUnknown` reopens a closed-safe event; :525 `closeCompleteRugEvents` keeps an event open while `ev.evaluating` is above 0; :2502-2528 counts it; AUD-ANTIRUG-039 1/1), CR-26 (detector.ts:505-537 and :567-582 `replay` chunk ends neither count nor move lastBlock; :2171 and :2335 pass `replay: true`; AUD-ANTIRUG-040 1/1). Fork replay (C-3): `git diff 483cc30b..HEAD` over src/exitEngine.ts changes only the hook argument of two `sendAsTakeover` calls (`rec?.onSigned` to `sellSigned`); minOut.ts, positionDex.ts and amounts.ts are unchanged, so no calldata, floor or quote changed and no new fork replay is owed. Timing did change (D-625: the fallback signs 45-105 s sooner after a missed private sell), which is the intended CR-22 fix. Carried residual: WR-83, WR-85, WR-87 (reconnect re-arm and subscription swap), IN-92. |
| 5 | SC5: zero confirmed S0/S1 outside fixed/verified or an explicit operator escalation; none deferred automatically | VERIFIED | All 19 register records of 24-31 read at HEAD, each status fixed (S1: AUD-TX-054, AUD-TX-056, AUD-BUY-061, AUD-DB-042, AUD-ANTIRUG-039, AUD-ANTIRUG-040; the other 13 are S2 to S4); the escalation records ESC-TX-06, ESC-BUY-07, ESC-DB-03, ESC-ANTIRUG-07 and ESC-ANTIRUG-08 exist in .planning/audit/escalations/. 24-SECURITY.md: status verified, threats_open 0, T-24-11213 CLOSED (line 254). 24-REVIEW-DISPOSITION.md: 0 rows open, 61 round-2 IDs `deferred` under D-669 (each with the ruling as its reason), WR-102 and IN-89..IN-93 under D-670. The deferrals are operator-ordered (D-669, D-670), not automatic, and none is a confirmed S0/S1. |
| 6 | SC6: a second bot process on the same wallet is refused whichever OS user or HOME it starts with (CAP-18) | VERIFIED | Round-2 constants-only lock stands. CR-27's blind spot at the live upgrade is closed: db-upgrade.ts:240 `refuseIfLegacyPerUserLockHeld(legacyPerUserLockDirs(), wallet)`, the single exclusive-mode connection from before the backup to after the commit (header lines 21-60), main.ts:272 runs `refuseIfDatabaseOpenElsewhere(opts.dbPath)`; AUD-SCRIPTS-020 6/6, AUD-DB-043 passes. Carried: IN-93 (availability only). |
| 7 | Goal: every confirmed capital-safety finding fixed with RED to GREEN real-path proof; no confirmed S0/S1 open before any move | VERIFIED | Rows 1-6; every 24-31 fix has a failing-first real-path test in test/realpath/triage/ and passed in gate run F (the per-file results listed in the 24-31 truth table). No confirmed S0/S1 is open. Carried warnings and infos are the operator's explicit scope (D-669, D-670). |

**Score:** 7/7 roadmap truths verified. Plan 24-31's own truths: 20 of 21 verified, 1 present-and-wired but behavior-unverified (IN-67).

### Plan 24-31 truths (fixed IDs only; truths of tasks D-669 cut are carried)

| # | 24-31 truth | Status | Evidence |
|---|-------------|--------|----------|
| 1 | RT-1: a lender write-ahead failure on a takeover-tagged record never stops the anti-rug taker; a hash that never reached the network is withdrawn (WR-66, WR-75, WR-73, T-24-11213) | VERIFIED | 0911b807; txSettle.ts:575-624; exitEngine.ts:3806-3832; AUD-EXIT-049 3/3, AUD-TX-053 1/1, exitTakeoverBackstop 2/2 |
| 2 | R1-a (CR-19) decoy slot refused | VERIFIED | d607dade; bytecodeScan.ts:244, 295, 516-526; AUD-BUY-059 1/1. The WR-58 half (proxy's own upgrade function) is carried |
| 3 | R1-b (CR-20) alert text redacted then bounded | VERIFIED | a3bb16f6; bot.ts:4572, 5070, 3978, 6168, 6201; notifier.ts:102; AUD-DB-042 2/2. IN-60, IN-61 carried |
| 4 | R1-c (CR-21) resumed position in the live subscription | VERIFIED | 97ed73a4; bot.ts:5500-5545; AUD-BUY-061 1/1 |
| 5 | R1-g: D-629 and D-630 recorded, code unchanged | VERIFIED | 24-CONTEXT.md lines 267-268; 24-31-SUMMARY.md "Findings fixed" |
| 6 | R2-a (CR-22) guard does not hold the lock for a second confirm window | VERIFIED | 1d8fa40d, 6e809131; exitEngine.ts:3286-3311; AUD-EXIT-050 2/2, AUD-EXIT-034 1/1 |
| 7 | R2-b (WR-67, WR-68, WR-71) exit attempt decided per own nonce, never scanned from genesis, dust close recorded | VERIFIED | 84fd641d; exitEngine.ts:4005-4023 (binary search on nonce-at-block, 256-block bound), 4192 `decideExitAttempt`, 2073 `beginPendingClose`; AUD-EXIT-051 (passed alone at 2ea3b6d4; its one full-suite failure was the 300 s real-time limit under load, limit raised to 600 s in 1d89ecfb, re-run green), AUD-EXIT-052 2/2, AUD-EXIT-053 1/1 |
| 8 | R2-e (IN-67) per-attempt maps pruned when the attempt resolves | PRESENT_BEHAVIOR_UNVERIFIED | 5648934d; exitEngine.ts:4034-4039, callers 4208, 4337, 4342; no test (see human_verification) |
| 9 | R2-f (V5 NEW-1) a bloXroute-cancelled exit attempt resolves not-landed (cancelled); a takeover resolves preempted | VERIFIED | 99f04a16: AUD-TX-052.test.ts cases `exit-sell-cancel-resolves-cancelled` (line 251) and `exit-sell-takeover-resolves-preempted` (line 289); 5/5 green in gate run F. Closes round 2's `behavior_unverified_items` entry |
| 10 | R3-a (CR-23) attribution bounded, lock released | VERIFIED | eab440b7; txSettle.ts:685-697; AUD-TX-054 2/2. WR-81 carried; side effect WR-102 carried |
| 11 | R3-b (CR-24) Flashbots handle carries lender hashes | VERIFIED | 5288c95f; flashbots.ts:388, 541, 582; AUD-TX-056 1/1. WR-74, WR-82 carried |
| 12 | R4-a (CR-25, CR-26) evaluation in flight keeps the event open; chunk ends do not count | VERIFIED | 4e87a768, a11daff4; detector.ts:431-441, 505-537, 567-582, 2171, 2335, 2502-2528; AUD-ANTIRUG-039 1/1, -040 1/1. Side effect IN-92 carried |
| 13 | R5-a (CR-27, IN-75, IN-76) live upgrade refuses a running old-build bot; header order; owner claim read back | VERIFIED | 4c401619, 02169aaf, be109e10; db-upgrade.ts:21-60, 240; processLock.ts legacyPerUserLockDirs; AUD-SCRIPTS-020 6/6, AUD-DB-043 |
| 14 | R7-a (CR-28) census ties both halves of the lock key | VERIFIED | 7730c155; check-signing-census.ts:912, 989; AUD-SCRIPTS-021 1/1; census 0 problems |
| 15 | R7-c (WR-101, IN-86, IN-87) R9 checks trades row by row | VERIFIED | a1e7d9de; check-real-db-migration.ts:40 header and capture of status and amount_in rows; AUD-SCRIPTS-023, -024, -025 each 1/1; r9/24-31-7-to-current.json pass 7 to 18 |
| 16 | C-2: SC1 reworded | VERIFIED | D-631 (24-CONTEXT.md line 269); ROADMAP.md line 309 |
| 17 | C-3: no sell calldata, floor or quote change | VERIFIED | my own diff check, row 4 above |
| 18 | C-4: register, 0 open dispositions, security re-check | VERIFIED | register JSON for all 19 IDs read (each fixed); 24-SECURITY.md status verified, threats_open 0; disposition 0 open |
| 19 | One full railed suite after the last behavior commit | VERIFIED (recorded, not re-run by me) | gate run F, 2582 of 2585, three stale tests fixed test-only and re-run 22/22 green; all other gate steps exit 0 (tsc x3, recordings, mock gates, census, manifest, taxonomy, both register checks, verify-prod-untouched) |
| 20 | R10 preflight on the real .env after the last behavior commit (AC-60) | VERIFIED | 24-R10-PREFLIGHT-GAPS.json `operator_run_24_31`: after 7730c155, overall_exit 0, GLOBAL 1/0, ETH 6/0, every setting valid, wrapper verdict untouched |
| 21 | SEAL-24d chains to SEAL-24c | VERIFIED (recorded) | .planning/audit/SEAL-24d.json sealed_sha 3024efa0, phase_start_sha 6ec834d3, phase scan 0 non-public hits; SUMMARY states seal-verify prints SEAL VALID |

### Disposition of the 42 round-2 gap entries

Legend: **closed** = every ID of the entry is fixed or the entry's ruling is recorded; **closed + carried** = the part that made the entry a failure (critical or fixed ID) is fixed and the named remainder is carried; **carried** = the whole entry is `deferred | Phase 29` under D-669 (disposition row cited). Open: none.

| # | Entry | IDs | Disposition | Evidence |
|---|-------|-----|-------------|----------|
| 1 | R1-a | CR-19, WR-58 | closed + carried | CR-19 d607dade, bytecodeScan.ts:244, 295, 516-526, round-3 "holds"; WR-58 carried D-669 (IN-90 extends it, D-670) |
| 2 | R1-b | CR-20, IN-60, IN-61 | closed + carried | CR-20 a3bb16f6, bot.ts:4572, 5070, notifier.ts:102, round-3 "holds"; IN-60, IN-61 carried D-669 (IN-89 extends IN-60) |
| 3 | R1-c | CR-21 | closed | 97ed73a4, bot.ts:5500-5545, round-3 "holds" |
| 4 | R1-d | WR-61, WR-62, WR-64, IN-63 | carried | D-669 (rulings D-624); disposition rows deferred |
| 5 | R1-e | WR-59, WR-60 | carried | D-669 |
| 6 | R1-f | WR-63, WR-65, IN-62 | carried | D-669; WR-65 is also an operator pre-live step (port) |
| 7 | R1-g | V4 NEW-1 | closed | D-629 and D-630 recorded (24-CONTEXT.md 267-268), SUMMARY, code unchanged |
| 8 | R2-a | CR-22 | closed | 1d8fa40d + 6e809131, exitEngine.ts:3286-3311, round-3 "holds" |
| 9 | R2-b | WR-67, WR-68, WR-71 | closed | 84fd641d, exitEngine.ts:4005-4023, 4192, 2073, round-3 "holds" |
| 10 | R2-c | WR-69, WR-70, WR-72, IN-64, IN-65 | carried | D-669 |
| 11 | R2-d | WR-66 | closed | 0911b807, exitEngine.ts:3806-3818, round-3 "holds" |
| 12 | R2-e | IN-66, IN-67, IN-68 | closed + carried | IN-67 5648934d, exitEngine.ts:4034 (behavior-unverified, see human_verification); IN-66, IN-68 carried D-669 |
| 13 | R2-f | V5 NEW-1 | closed | 99f04a16, AUD-TX-052.test.ts:251, 289, 5/5 in gate run F |
| 14 | RT-1 | T-24-11213 | closed | D-635 not reachable (only createExitBudget( caller is emergencyJob.ts:207, settles on the never-lent antirug-sell leg, txSettle.ts:321); WR-66, WR-75 fixed 0911b807; 24-SECURITY.md line 254 CLOSED, threats_open 0 |
| 15 | R3-a | CR-23, WR-81 | closed + carried | CR-23 eab440b7, txSettle.ts:685-697, round-3 "holds" (side effect WR-102 carried D-670); WR-81 carried D-669 |
| 16 | R3-b | CR-24, WR-74, WR-82 | closed + carried | CR-24 5288c95f, flashbots.ts:388, 541, 582, round-3 "holds"; WR-74, WR-82 carried D-669 |
| 17 | R3-c | WR-73, WR-75, WR-77, WR-78, IN-69, IN-70 | closed + carried | WR-73, WR-75 0911b807, txSettle.ts:575-624, round-3 "holds"; WR-77, WR-78, IN-69, IN-70 carried D-669 (D-634) |
| 18 | R3-d | WR-79, WR-80 | carried | D-669 |
| 19 | R3-e | WR-76 | carried | D-669 |
| 20 | R4-a | CR-25, CR-26 | closed | 4e87a768, a11daff4, detector.ts:431-441, 505-582, round-3 "holds" (side effect IN-92 carried D-670) |
| 21 | R4-b | WR-83..WR-87 | carried | D-669 |
| 22 | R4-c | IN-71..IN-74 | carried | D-669 |
| 23 | R5-a | CR-27, IN-75, IN-76 | closed | 4c401619, 02169aaf, be109e10, db-upgrade.ts:21-60, 240, round-3 "holds" |
| 24 | R5-b | WR-88, WR-89 | carried | D-669 (rulings D-626, D-627 carried with them) |
| 25 | R5-c | IN-77 | carried | D-669 |
| 26 | R6-a | WR-90, WR-91, IN-78..IN-82 | carried | D-669 (WR-91 is the one capital-path item: a throw computing a budget leaves a position without an exit poll; operator-ruled warning) |
| 27 | R6-b | WR-92, WR-96, IN-85 | carried | D-669 |
| 28 | R6-c | WR-93, WR-94, WR-95, IN-84 | carried | D-669 |
| 29 | R6-d | WR-97, WR-98, WR-99, IN-83 | carried | D-669 (D-628 dialog half, D-633) |
| 30 | R6-e | V3 NEW-1 | carried | D-669 (D-633) |
| 31 | R6-f | V3 NEW-2 | carried | D-669 (D-628 dialog half) |
| 32 | R7-a | CR-28 | closed | 7730c155, check-signing-census.ts:912, 989, round-3 "holds" |
| 33 | R7-b | WR-100 | carried | D-669 (dormant since D-120) |
| 34 | R7-c | WR-101, IN-86, IN-87 | closed | a1e7d9de, check-real-db-migration.ts:40, round-3 "holds"; r9/24-31-7-to-current.json |
| 35 | R7-d | IN-88 | carried | D-669 |
| 36 | C-1 | V1 NEW-1, V2 NEW-3, V3 NEW-3 | carried | D-669 "Not run: C-1 (census floor raise; the census passes at floor 24)"; floor still 24, measured 27 |
| 37 | C-2 | V6 NEW-2 | closed | D-631; ROADMAP.md line 309 carries the reworded SC1 |
| 38 | C-3 | V6 NEW-3, V5 NEW-3 | closed | my diff check since 483cc30b: no calldata, floor or quote change |
| 39 | C-4 | register, R10, security | closed | register JSON fixed; disposition 0 open; 24-SECURITY.md SECURED; R10 operator_run_24_31; SEAL-24d |
| 40 | C-5 | V2 NEW-1 | carried | D-669 "Not run: C-5 (docs)" |
| 41 | C-6 | V1 NEW-2/3, V2 NEW-2, V3 NEW-4, V4 NEW-2/3, V5 NEW-2, V6 NEW-1, V6 NEW-4 | carried | D-669; ROADMAP.md line 520 |
| 42 | C-7 | CAP-05, -06, -10, -11, -13, -17, -18 | closed + carried | The criticals that falsified the marks are fixed. The marks stay Gaps Found until the orchestrator edits REQUIREMENTS.md (this report does not). Residual carried warnings behind each mark: CAP-05 WR-64, WR-65; CAP-06 WR-88, WR-89; CAP-10 WR-88; CAP-11 WR-76; CAP-13 WR-83, WR-85, WR-87; CAP-17 WR-58 |

**Counts:** closed 14 in full; closed + carried 7; carried 21; open 0. Taken as "the failure that made the entry a gap is fixed", closed is 21 and carried is 21.

### Operator steps before going live (not verification items)

1. Live `npm run db:upgrade` (operator only): confirm no bot of any version is running and no database viewer has data/bot.db open, then run it with the backup root; the live copy is still schema 7.
2. Set a free DASHBOARD_PORT or quit Docker Desktop (127.0.0.1:8080) before a live start; the busy-port refusal (WR-65) is deferred.
3. The round-2 items "fork replay if 24-31 touches sell calldata" and "dashboard visual re-check" are void: it did not (row 4 above) and 24-31 changed no dashboard file.

### Human verification required

1. **IN-67 ruling.** Question: IN-67 (commit 5648934d) deletes an exit attempt's three in-memory map entries when it resolves or its watch ends. It is a memory-growth hygiene fix, no capital effect. The code is present and wired (exitEngine.ts:4034-4039, called at 4208, 4337, 4342), the round-3 reviewer confirmed it by reading it, and the Nyquist step recorded it manual-only because the module-private maps cannot be read from a real path. Accept it as manual-only (recommended; the phase then closes as passed), or ask for a test first?

---

# Round 2 (2026-12-07), kept as history

The report below is the round-2 consolidation, unchanged. Its frontmatter (the 42 gap entries with artifact and missing lists, `behavior_unverified_items` and the five round-2 human items) is in git history: `git show 2adec319:.planning/phases/24-capital-safety-fixes/24-VERIFICATION.md`. Round 3's dispositions of those 42 entries are in the table above; where this older body says a finding is open, the round-3 table supersedes it.

## Round 2 body: Phase 24: Capital-Safety Fixes Verification Report (round 2, consolidation of six slice verifiers)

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
