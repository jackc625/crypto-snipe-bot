---
phase: 24
review: 24-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: open
    title: "A boot failure after listeners and resume are live exits with no Telegram alert and no controlled shutdown; one failed anti-rug registration aborts the whole resume"
  - id: CR-02
    severity: critical
    disposition: open
    title: "Critical alerts embed raw error text in Telegram legacy Markdown and are rejected by Telegram (HTTP 400), so they never arrive"
  - id: CR-03
    severity: critical
    disposition: open
    title: "The deliberate buy's public leg signs and broadcasts without re-checking pause or the circuit breaker (D-26)"
  - id: CR-04
    severity: critical
    disposition: open
    title: "Nothing stops a new buy from being signed after a shutdown begins, including the controlled shutdown after an uncaught exception (D-63)"
  - id: CR-05
    severity: critical
    disposition: open
    title: "The V2 public fallback sells with amountOutMin 0 for every exit reason (D-250, T-24-11805)"
  - id: CR-06
    severity: critical
    disposition: open
    title: "The V2 public fallback floor uses the gross reserve quote, so a taxed token's fallback always reverts"
  - id: CR-07
    severity: critical
    disposition: open
    title: "With default settings, the 60 s exit watchdog makes the public fallback unreachable after a missed private sell"
  - id: CR-08
    severity: critical
    disposition: open
    title: "A force-sell or Emergency Sell All refused by the sell lock leaves the exit monitor cleared"
  - id: CR-09
    severity: critical
    disposition: open
    title: "The no-double-sell guard runs outside the wallet lock, so a concurrent transaction on the freed nonce skips the fallback and leaves the attempt unresolvable"
  - id: CR-10
    severity: critical
    disposition: open
    title: "Restart backfill covers only the first resumed position; every other position's downtime window is skipped"
  - id: CR-11
    severity: critical
    disposition: open
    title: "An `unknown` verdict (one RPC error) closes the rug event as handled-safe; the checkpoint moves past it and the rug is never re-evaluated"
  - id: CR-12
    severity: critical
    disposition: open
    title: "The confirm gate (ETH default `confirmBlocks = 1`) drops a confirmed rug when its re-read throws, and a `getBlockNumber` failure after `claim()` loses the event"
  - id: CR-13
    severity: critical
    disposition: open
    title: "The first WebSocket connection of each chain has no opening deadline; a boot-time connect that stalls before `open` silently disables anti-rug for that chain"
  - id: CR-14
    severity: critical
    disposition: open
    title: "The Flashbots anti-rug taker reports a lost race as landed-not-ours, so the anti-rug sell is never made"
  - id: CR-15
    severity: critical
    disposition: open
    title: "The D-57/D-58 takeover does not check the chain, so a settle on one chain lends its nonce and fee bid to an anti-rug op on another chain"
  - id: CR-16
    severity: critical
    disposition: open
    title: "The lost-race re-sign paths read the next nonce through ethers' 250 ms request cache and can sign on the nonce that was just consumed"
  - id: CR-17
    severity: critical
    disposition: open
    title: "The timing settings accept values that switch off exits: `WATCHDOG_BUDGET_MS` min 1 ms, `NONCE_LOCK_PRIORITY_WAIT_MS` min 1 s"
  - id: CR-18
    severity: critical
    disposition: open
    title: "`validateProofRecord` passes a \"finding\" proof record with no fix commit and no RED run"
  - id: WR-01
    severity: warning
    disposition: open
    title: "Honeypot bytecode gate reads only EIP-1967 proxies; minimal-proxy (EIP-1167) and beacon tokens pass unscanned, and an upgradeable proxy passes whenever its current implementation is clean"
  - id: WR-02
    severity: warning
    disposition: open
    title: "Snipe escalation attempts 2-4 and the deliberate private attempt 2 are signed without re-checking pause or Stop"
  - id: WR-03
    severity: warning
    disposition: open
    title: "The deliberate buy ignores the dashboard Stop"
  - id: WR-04
    severity: warning
    disposition: open
    title: "Arming a landed buy skips the exit monitor whenever the intent has no pool recorded (the deliberate buy whose pair read failed)"
  - id: WR-05
    severity: warning
    disposition: open
    title: "A V3 alpha drop gives up at the first fee tier whose pool is below the minimum; other fee tiers and later DEXes are never checked"
  - id: WR-06
    severity: warning
    disposition: open
    title: "Snipes start before the boot reconciles intents and resumes positions, and SIGINT/SIGTERM handlers are installed only at the very end of boot"
  - id: WR-07
    severity: warning
    disposition: open
    title: "The V2 lock gate now queries GoPlus on every snipe with no wall-clock bound (and Mudra on BSC), so the safety bank can stall for tens of seconds"
  - id: WR-08
    severity: warning
    disposition: open
    title: "The exported `submitBuyTx` still has an intent-less signing branch with no write-ahead row, no held-token re-check and no risk re-check"
  - id: WR-09
    severity: warning
    disposition: open
    title: "Impossible-state guards — `isHoneypot` constant and `realHash ?? 'mev_bundle'` in the snipe handlers"
  - id: WR-10
    severity: warning
    disposition: open
    title: "Private sell attempts reuse one build with a 60 s swap deadline, so the second routine attempt is already expired"
  - id: WR-11
    severity: warning
    disposition: open
    title: "exit_failure_count is never reset, so the \"consecutive failures\" routine pause is cumulative"
  - id: WR-12
    severity: warning
    disposition: open
    title: "A promotion that arrives after the private leg leaves the fallback priced and floored as a routine sell"
  - id: WR-13
    severity: warning
    disposition: open
    title: "A second anti-rug dispatch joins a pending upgrade that carries the first dispatch's aborted signal"
  - id: WR-14
    severity: warning
    disposition: open
    title: "ensureApproval treats a taken-over reset-to-zero approval as approved"
  - id: WR-15
    severity: warning
    disposition: open
    title: "A partial sell that sells the whole remaining balance leaves the position open"
  - id: WR-16
    severity: warning
    disposition: open
    title: "The D-57 takeover approval skips the reset-first rule"
  - id: WR-17
    severity: warning
    disposition: open
    title: "computePublicMinOut guards slippage values that cannot reach it"
  - id: WR-18
    severity: warning
    disposition: open
    title: "The checkpoint advances on every heartbeat even when no rug-log subscription is live (for example, a failed re-attach after a reconnect), and nothing alerts"
  - id: WR-19
    severity: warning
    disposition: open
    title: "The reconnect backfill's upper bound is an HTTP head read before the new rug subscription is live, and the owner writes HTTP heads into `lastLiveBlock`; blocks in between are never read"
  - id: WR-20
    severity: warning
    disposition: open
    title: "Pending escapes and confirm gates live only in memory while the checkpoint has already passed their rug event; a restart drops a failing escape for good"
  - id: WR-21
    severity: warning
    disposition: open
    title: "The gap flag starts closed at boot, so a heartbeat before the first backfill can move the checkpoint over the whole downtime window"
  - id: WR-22
    severity: warning
    disposition: open
    title: "Every registration on a chain without a WebSocket starts another HTTP poller, and the fallback reports `connected` forever after one successful poll"
  - id: WR-23
    severity: warning
    disposition: open
    title: "Owner race: a reconnect socket that opens then closes before `#finishAttempt` runs leaves the chain on a dead socket with `isUp() === true` and no reconnect loop"
  - id: WR-24
    severity: warning
    disposition: open
    title: "The lock is released while the last transaction can still land at its nonce (bloXroute's final attempt; a passthrough broadcast that timed out)"
  - id: WR-25
    severity: warning
    disposition: open
    title: "A dead Flashbots takeover hash permanently turns off the lender's D-05 replacement ladder, with no stuck mark or alert"
  - id: WR-26
    severity: warning
    disposition: open
    title: "A failed replacement broadcast is retried silently every poll: the bid never rises, duplicate hashes pile up, and the write-ahead record grows"
  - id: WR-27
    severity: warning
    disposition: open
    title: "The consumed-nonce scan counts failed block reads as empty scans and can report our own mined transaction as `nonce-consumed`"
  - id: WR-28
    severity: warning
    disposition: open
    title: "The settle loop awaits Telegram alerts inside the wallet lock before its next money action (D-33)"
  - id: WR-29
    severity: warning
    disposition: open
    title: "Impossible-state guard: the \"promote a promoted ticket's routine waiter\" branch in `enqueue` can never run"
  - id: WR-30
    severity: warning
    disposition: open
    title: "`ANTIRUG_LP_REMOVAL_PCT` allows 100, which turns off anti-rug signal 1"
  - id: WR-31
    severity: warning
    disposition: open
    title: "The \"refuse an older schema\" path checkpoints the live database, so loading db.ts is not read-only"
  - id: WR-32
    severity: warning
    disposition: open
    title: "Schema 10 is not idempotent on its own. A re-run multiplies buy amounts by 10^18"
  - id: WR-33
    severity: warning
    disposition: open
    title: "A pending position with an unknown token total reads as zero exposure, so held capital is hidden from the caps"
  - id: WR-34
    severity: warning
    disposition: open
    title: "Five numeric MEV keys still bypass the strict parser (prefix parse, silent fallback to the default)"
  - id: WR-35
    severity: warning
    disposition: open
    title: "`.env.example` still says `MAX_TOTAL_EXPOSURE` adds ETH and BNB together, which contradicts D-21 and the code"
  - id: WR-36
    severity: warning
    disposition: open
    title: "One throwing position aborts the rest of Emergency Sell All, and can leave a zombie \"running\" job that answers every later press"
  - id: WR-37
    severity: warning
    disposition: open
    title: "A persistent stuck mark keeps the job running indefinitely; later presses reuse it and never select positions acquired since"
  - id: WR-38
    severity: warning
    disposition: open
    title: "`blockingMark` ignores the mark's chain, so a stuck transaction on one chain blocks emergency sells on every chain"
  - id: WR-39
    severity: warning
    disposition: open
    title: "\"Given up at budget\" is not final: a sell can still be signed after the job marks the position `failed-held: budget-expired`"
  - id: WR-40
    severity: warning
    disposition: open
    title: "A failed Emergency pause is never shown to the operator"
  - id: WR-41
    severity: warning
    disposition: open
    title: "The job panel can loop on \"retrying\" forever, cannot be closed, keeps polling after unmount, and is lost on reload"
  - id: WR-42
    severity: warning
    disposition: open
    title: "The Stop note states \"Anti-rug still protects N held positions\" without checking protection, before positions load, and with the wrong plural"
  - id: WR-43
    severity: warning
    disposition: open
    title: "ChainControls opens its own WebSocket, and `useWebSocket` reconnects after unmount, leaking a socket per visit"
  - id: WR-44
    severity: warning
    disposition: open
    title: "The Resume button stays disabled (\"Resuming...\") after its first successful use; a failure is shown only in the console"
  - id: WR-45
    severity: warning
    disposition: open
    title: "The dashboard discards GET /pause's fail-closed 503, so a DB read failure shows \"not paused\""
  - id: WR-46
    severity: warning
    disposition: open
    title: "Rejected WebSocket upgrades write to a socket with no 'error' listener (an unauthenticated crash-to-shutdown race)"
  - id: WR-47
    severity: warning
    disposition: open
    title: "Each position row resolves its trade id by token and chain, not by its own buy id"
  - id: WR-48
    severity: warning
    disposition: open
    title: "When the value is unavailable, the P&L column shows the realized P&L, which for an unsold position is the whole cost as a loss"
  - id: WR-49
    severity: warning
    disposition: open
    title: "The Anti-Rug Monitor's empty state always says \"Anti-rug monitoring is active\""
  - id: WR-50
    severity: warning
    disposition: open
    title: "The breaker banner headline says \"N triggers in last hour\" for a configurable window and for persisted trips"
  - id: WR-51
    severity: warning
    disposition: open
    title: "The \"24h P&L\" stat card sums the realized P&L of buys made in the last 24 h, counting every open position as a full loss"
  - id: WR-52
    severity: warning
    disposition: open
    title: "Start pressed while the chain's WebSocket is reconnecting leaves the DEX subscribers paused and starts an HTTP poller instead"
  - id: WR-53
    severity: warning
    disposition: open
    title: "The dashboard the bot serves predates Phase 24, and the build config keeps regenerating `.js` copies that shadow the reviewed `.tsx`"
  - id: WR-54
    severity: warning
    disposition: open
    title: "The flip gate ignores Vitest's exit status, so a run with unhandled errors passes as FLIPS OK"
  - id: WR-55
    severity: warning
    disposition: open
    title: "R9 on a multi-version range (the operator's real 7→17 upgrade) checks most tables by row count only"
  - id: WR-56
    severity: warning
    disposition: open
    title: "R9 and the R10 rehearsal never run the real `db:upgrade` sequence (outer `BEGIN EXCLUSIVE` plus `runLegacyDataUpgrade`)"
  - id: WR-57
    severity: warning
    disposition: open
    title: "Malformed `Ratifies:` lines are silently ignored, not reported as `ratification-invalid` (D-251 review of 34c1020d)"
  - id: IN-01
    severity: info
    disposition: open
    title: "Dead legacy imports and functions; the legacy lock check (edited this phase) hard-codes Sepolia"
  - id: IN-02
    severity: info
    disposition: open
    title: "Unreachable \"unverified chain\" branches in the anti-rug resume"
  - id: IN-03
    severity: info
    disposition: open
    title: "Orphaned and misplaced doc comments"
  - id: IN-04
    severity: info
    disposition: open
    title: "`wsPool.on('Mint', …)` is an un-awaited promise outside `contain`"
  - id: IN-05
    severity: info
    disposition: open
    title: "Buy-path unit/integration suites mock the whole tokenSafety module (with stale export names)"
  - id: IN-06
    severity: info
    disposition: open
    title: "`isKnownBadTokenForChain` fails open on an RPC error"
  - id: IN-07
    severity: info
    disposition: open
    title: "A Telegram alpha address is marked processed even when the buy handler returned without evaluating it"
  - id: IN-08
    severity: info
    disposition: open
    title: "`emitSnipeFailClean` hard-codes `attempts = 4`"
  - id: IN-09
    severity: info
    disposition: open
    title: "The counted 'lock-wait-ended' outcome is unreachable"
  - id: IN-10
    severity: info
    disposition: open
    title: "The close-pending path leaks in-memory state and can orphan exit_state"
  - id: IN-11
    severity: info
    disposition: open
    title: "On passthrough chains the anti-rug \"private\" 0-floor sell is a public send"
  - id: IN-12
    severity: info
    disposition: open
    title: "whenAntiRugUpgradeRequested waiters are never removed"
  - id: IN-13
    severity: info
    disposition: open
    title: "The Emergency fallback slippage can differ from the private Emergency floor"
  - id: IN-14
    severity: info
    disposition: open
    title: "Un-caught fire-and-forget alerts"
  - id: IN-15
    severity: info
    disposition: open
    title: "`TriggerEvent.pair` carries the removal's destination, not the pair"
  - id: IN-16
    severity: info
    disposition: open
    title: "Dead production code with weaker guarantees than its replacements"
  - id: IN-17
    severity: info
    disposition: open
    title: "The owner's backfill moves `lastLiveBlock` to the head even when a subscriber's backfill failed or was cut short"
  - id: IN-18
    severity: info
    disposition: open
    title: "Un-contained `httpProvider.on('block', …)` promises in the confirm gate and the V3 grace window"
  - id: IN-19
    severity: info
    disposition: open
    title: "Stale comment: the dashboard Stop no longer calls `removeAllListeners()`"
  - id: IN-20
    severity: info
    disposition: open
    title: "`release()` does a fallible env read before clearing the holder"
  - id: IN-21
    severity: info
    disposition: open
    title: "Settle-loop listeners pile up for the whole length of a settle"
  - id: IN-22
    severity: info
    disposition: open
    title: "The helper's `alert` parameter is a no-op at every call site"
  - id: IN-23
    severity: info
    disposition: open
    title: "A same-token approval re-sent by a taker is reported as \"nothing executed\""
  - id: IN-24
    severity: info
    disposition: open
    title: "The next taker of a returned unsettled grant does not see the first taker's hash"
  - id: IN-25
    severity: info
    disposition: open
    title: "bloXroute signs with a hardcoded chainId; the public fee tip is not capped by the leg's tip ceiling"
  - id: IN-26
    severity: info
    disposition: open
    title: "The DB owner is claimed at the first bot start, not at migration as D-08 states"
  - id: IN-27
    severity: info
    disposition: open
    title: "The schema 13 rebuild aborts the whole upgrade if any `exit_state` row has no trades row"
  - id: IN-28
    severity: info
    disposition: open
    title: "Redaction gaps: the private key without its `0x` prefix, and `*_API_KEY` values are never masked inside text"
  - id: IN-29
    severity: info
    disposition: open
    title: "No check that `STALE_WARN_SEC` is at most `STALE_ERROR_SEC`"
  - id: IN-30
    severity: info
    disposition: open
    title: "The probe's fallback opens the live database read-only directly"
  - id: IN-31
    severity: info
    disposition: open
    title: "Gas from reverted or never-recorded buys is not in the daily loss"
  - id: IN-32
    severity: info
    disposition: open
    title: "Dead code: `DELIBERATE_BUY_GAS_BUFFER_DEFAULT` and the production export `normalizeLegacyMainnetRows`"
  - id: IN-33
    severity: info
    disposition: open
    title: "Stale wording in `.env.example`"
  - id: IN-34
    severity: info
    disposition: open
    title: "Hard-coded machine lock folders can give a misleading refusal message"
  - id: IN-35
    severity: info
    disposition: open
    title: "Unused import and parameter in the upgrade handler"
  - id: IN-36
    severity: info
    disposition: open
    title: "The unauthenticated /health now exposes the stuck-wallet quarantine and each chain's anti-rug protection state"
  - id: IN-37
    severity: info
    disposition: open
    title: "Phantom requirement: an inline `asyncHandler` \"to avoid dependency on errorHandler middleware timing (parallel plan execution)\""
  - id: IN-38
    severity: info
    disposition: open
    title: "`exposureLimit.used` sums ETH and BNB into one number"
  - id: IN-39
    severity: info
    disposition: open
    title: "Stop marks the chain stopped before `pause('dex')`, and the stop does not survive a restart"
  - id: IN-40
    severity: info
    disposition: open
    title: "The live-value helper resolves the DEX by first match for legacy rows, and `valueWei` is derived from a float"
  - id: IN-41
    severity: info
    disposition: open
    title: "A job row reads \"selling\" while its sell acquisition waits for the wallet after the approval body ran"
  - id: IN-42
    severity: info
    disposition: open
    title: "A second Emergency press re-writes the pause time"
  - id: IN-43
    severity: info
    disposition: open
    title: "The dry-run panel trusts the stored JSON shape; a non-array `signals` crashes the whole page"
  - id: IN-44
    severity: info
    disposition: open
    title: "Dry-run panel polish (from UI-REVIEW, confirmed)"
  - id: IN-45
    severity: info
    disposition: open
    title: "No accessibility semantics on the new safety UI (UI-REVIEW top fix 1, confirmed)"
  - id: IN-46
    severity: info
    disposition: open
    title: "Job panel presentation (UI-REVIEW items 4 and Pillar 4, confirmed)"
  - id: IN-47
    severity: info
    disposition: open
    title: "Daily-loss gauge states and duplicated thresholds (UI-REVIEW top fix 3, partly confirmed)"
  - id: IN-48
    severity: info
    disposition: open
    title: "Banner wording and single-chain anti-rug surfaces"
  - id: IN-49
    severity: info
    disposition: open
    title: "Position table keying and badge edge cases"
  - id: IN-50
    severity: info
    disposition: open
    title: "REST hydration at connect can overwrite a newer push"
  - id: IN-51
    severity: info
    disposition: open
    title: "Overview Force Sell can be double-submitted, and its error shows at the bottom of the page"
  - id: IN-52
    severity: info
    disposition: open
    title: "A ratification can be added by any later behavior commit that shares any ID, with no tie to the recording change"
  - id: IN-53
    severity: info
    disposition: open
    title: "A stale comment says `probeExistingDb` copies into the OS temp folder"
  - id: IN-54
    severity: info
    disposition: open
    title: "A failed post-commit JSON rename is reported as \"uncaught error\", exit 2, after the upgrade has committed"
  - id: IN-55
    severity: info
    disposition: open
    title: "`headBody` reads git without the GIT_*-free environment"
  - id: IN-56
    severity: info
    disposition: open
    title: "The flip gate's `fixesOf` tests the ID without anchors"
  - id: IN-57
    severity: info
    disposition: open
    title: "A `v3RugTxs` pool that the receipt does not burn is silently ignored"
  - id: IN-58
    severity: info
    disposition: open
    title: "The work-folder sweep can delete a concurrent run's live folder"
  - id: IN-59
    severity: info
    disposition: open
    title: "Phantom requirement: `revert-proof --in-place` checks out and cleans the main repository for a fallback that 24-02 showed is not needed"
open: 134
total: 134
recorded: 2026-11-20T17:47:50.605Z
---

# Phase 24: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | open | - |
| CR-02 | critical | open | - |
| CR-03 | critical | open | - |
| CR-04 | critical | open | - |
| CR-05 | critical | open | - |
| CR-06 | critical | open | - |
| CR-07 | critical | open | - |
| CR-08 | critical | open | - |
| CR-09 | critical | open | - |
| CR-10 | critical | open | - |
| CR-11 | critical | open | - |
| CR-12 | critical | open | - |
| CR-13 | critical | open | - |
| CR-14 | critical | open | - |
| CR-15 | critical | open | - |
| CR-16 | critical | open | - |
| CR-17 | critical | open | - |
| CR-18 | critical | open | - |
| WR-01 | warning | open | - |
| WR-02 | warning | open | - |
| WR-03 | warning | open | - |
| WR-04 | warning | open | - |
| WR-05 | warning | open | - |
| WR-06 | warning | open | - |
| WR-07 | warning | open | - |
| WR-08 | warning | open | - |
| WR-09 | warning | open | - |
| WR-10 | warning | open | - |
| WR-11 | warning | open | - |
| WR-12 | warning | open | - |
| WR-13 | warning | open | - |
| WR-14 | warning | open | - |
| WR-15 | warning | open | - |
| WR-16 | warning | open | - |
| WR-17 | warning | open | - |
| WR-18 | warning | open | - |
| WR-19 | warning | open | - |
| WR-20 | warning | open | - |
| WR-21 | warning | open | - |
| WR-22 | warning | open | - |
| WR-23 | warning | open | - |
| WR-24 | warning | open | - |
| WR-25 | warning | open | - |
| WR-26 | warning | open | - |
| WR-27 | warning | open | - |
| WR-28 | warning | open | - |
| WR-29 | warning | open | - |
| WR-30 | warning | open | - |
| WR-31 | warning | open | - |
| WR-32 | warning | open | - |
| WR-33 | warning | open | - |
| WR-34 | warning | open | - |
| WR-35 | warning | open | - |
| WR-36 | warning | open | - |
| WR-37 | warning | open | - |
| WR-38 | warning | open | - |
| WR-39 | warning | open | - |
| WR-40 | warning | open | - |
| WR-41 | warning | open | - |
| WR-42 | warning | open | - |
| WR-43 | warning | open | - |
| WR-44 | warning | open | - |
| WR-45 | warning | open | - |
| WR-46 | warning | open | - |
| WR-47 | warning | open | - |
| WR-48 | warning | open | - |
| WR-49 | warning | open | - |
| WR-50 | warning | open | - |
| WR-51 | warning | open | - |
| WR-52 | warning | open | - |
| WR-53 | warning | open | - |
| WR-54 | warning | open | - |
| WR-55 | warning | open | - |
| WR-56 | warning | open | - |
| WR-57 | warning | open | - |
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |
| IN-05 | info | open | - |
| IN-06 | info | open | - |
| IN-07 | info | open | - |
| IN-08 | info | open | - |
| IN-09 | info | open | - |
| IN-10 | info | open | - |
| IN-11 | info | open | - |
| IN-12 | info | open | - |
| IN-13 | info | open | - |
| IN-14 | info | open | - |
| IN-15 | info | open | - |
| IN-16 | info | open | - |
| IN-17 | info | open | - |
| IN-18 | info | open | - |
| IN-19 | info | open | - |
| IN-20 | info | open | - |
| IN-21 | info | open | - |
| IN-22 | info | open | - |
| IN-23 | info | open | - |
| IN-24 | info | open | - |
| IN-25 | info | open | - |
| IN-26 | info | open | - |
| IN-27 | info | open | - |
| IN-28 | info | open | - |
| IN-29 | info | open | - |
| IN-30 | info | open | - |
| IN-31 | info | open | - |
| IN-32 | info | open | - |
| IN-33 | info | open | - |
| IN-34 | info | open | - |
| IN-35 | info | open | - |
| IN-36 | info | open | - |
| IN-37 | info | open | - |
| IN-38 | info | open | - |
| IN-39 | info | open | - |
| IN-40 | info | open | - |
| IN-41 | info | open | - |
| IN-42 | info | open | - |
| IN-43 | info | open | - |
| IN-44 | info | open | - |
| IN-45 | info | open | - |
| IN-46 | info | open | - |
| IN-47 | info | open | - |
| IN-48 | info | open | - |
| IN-49 | info | open | - |
| IN-50 | info | open | - |
| IN-51 | info | open | - |
| IN-52 | info | open | - |
| IN-53 | info | open | - |
| IN-54 | info | open | - |
| IN-55 | info | open | - |
| IN-56 | info | open | - |
| IN-57 | info | open | - |
| IN-58 | info | open | - |
| IN-59 | info | open | - |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
