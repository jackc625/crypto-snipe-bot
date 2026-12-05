---
phase: 24
review: 24-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "A boot failure after listeners and resume are live exits with no Telegram alert and no controlled shutdown; one failed anti-rug registration aborts the whole resume"
  - id: CR-02
    severity: critical
    disposition: fixed
    title: "Critical alerts embed raw error text in Telegram legacy Markdown and are rejected by Telegram (HTTP 400), so they never arrive"
  - id: CR-03
    severity: critical
    disposition: fixed
    title: "The deliberate buy's public leg signs and broadcasts without re-checking pause or the circuit breaker (D-26)"
  - id: CR-04
    severity: critical
    disposition: fixed
    title: "Nothing stops a new buy from being signed after a shutdown begins, including the controlled shutdown after an uncaught exception (D-63)"
  - id: CR-05
    severity: critical
    disposition: fixed
    title: "The V2 public fallback sells with amountOutMin 0 for every exit reason (D-250, T-24-11805)"
  - id: CR-06
    severity: critical
    disposition: fixed
    title: "The V2 public fallback floor uses the gross reserve quote, so a taxed token's fallback always reverts"
  - id: CR-07
    severity: critical
    disposition: fixed
    title: "With default settings, the 60 s exit watchdog makes the public fallback unreachable after a missed private sell"
  - id: CR-08
    severity: critical
    disposition: fixed
    title: "A force-sell or Emergency Sell All refused by the sell lock leaves the exit monitor cleared"
  - id: CR-09
    severity: critical
    disposition: fixed
    title: "The no-double-sell guard runs outside the wallet lock, so a concurrent transaction on the freed nonce skips the fallback and leaves the attempt unresolvable"
  - id: CR-10
    severity: critical
    disposition: fixed
    title: "Restart backfill covers only the first resumed position; every other position's downtime window is skipped"
  - id: CR-11
    severity: critical
    disposition: fixed
    title: "An `unknown` verdict (one RPC error) closes the rug event as handled-safe; the checkpoint moves past it and the rug is never re-evaluated"
  - id: CR-12
    severity: critical
    disposition: fixed
    title: "The confirm gate (ETH default `confirmBlocks = 1`) drops a confirmed rug when its re-read throws, and a `getBlockNumber` failure after `claim()` loses the event"
  - id: CR-13
    severity: critical
    disposition: fixed
    title: "The first WebSocket connection of each chain has no opening deadline; a boot-time connect that stalls before `open` silently disables anti-rug for that chain"
  - id: CR-14
    severity: critical
    disposition: fixed
    title: "The Flashbots anti-rug taker reports a lost race as landed-not-ours, so the anti-rug sell is never made"
  - id: CR-15
    severity: critical
    disposition: fixed
    title: "The D-57/D-58 takeover does not check the chain, so a settle on one chain lends its nonce and fee bid to an anti-rug op on another chain"
  - id: CR-16
    severity: critical
    disposition: fixed
    title: "The lost-race re-sign paths read the next nonce through ethers' 250 ms request cache and can sign on the nonce that was just consumed"
  - id: CR-17
    severity: critical
    disposition: fixed
    title: "The timing settings accept values that switch off exits: `WATCHDOG_BUDGET_MS` min 1 ms, `NONCE_LOCK_PRIORITY_WAIT_MS` min 1 s"
  - id: CR-18
    severity: critical
    disposition: fixed
    title: "`validateProofRecord` passes a \"finding\" proof record with no fix commit and no RED run"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "Honeypot bytecode gate reads only EIP-1967 proxies; minimal-proxy (EIP-1167) and beacon tokens pass unscanned, and an upgradeable proxy passes whenever its current implementation is clean"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "Snipe escalation attempts 2-4 and the deliberate private attempt 2 are signed without re-checking pause or Stop"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "The deliberate buy ignores the dashboard Stop"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "Arming a landed buy skips the exit monitor whenever the intent has no pool recorded (the deliberate buy whose pair read failed)"
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "A V3 alpha drop gives up at the first fee tier whose pool is below the minimum; other fee tiers and later DEXes are never checked"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "Snipes start before the boot reconciles intents and resumes positions, and SIGINT/SIGTERM handlers are installed only at the very end of boot"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "The V2 lock gate now queries GoPlus on every snipe with no wall-clock bound (and Mudra on BSC), so the safety bank can stall for tens of seconds"
  - id: WR-08
    severity: warning
    disposition: fixed
    title: "The exported `submitBuyTx` still has an intent-less signing branch with no write-ahead row, no held-token re-check and no risk re-check"
  - id: WR-09
    severity: warning
    disposition: deferred
    title: "Impossible-state guards — `isHoneypot` constant and `realHash ?? 'mev_bundle'` in the snipe handlers"
  - id: WR-10
    severity: warning
    disposition: fixed
    title: "Private sell attempts reuse one build with a 60 s swap deadline, so the second routine attempt is already expired"
  - id: WR-11
    severity: warning
    disposition: fixed
    title: "exit_failure_count is never reset, so the \"consecutive failures\" routine pause is cumulative"
  - id: WR-12
    severity: warning
    disposition: fixed
    title: "A promotion that arrives after the private leg leaves the fallback priced and floored as a routine sell"
  - id: WR-13
    severity: warning
    disposition: fixed
    title: "A second anti-rug dispatch joins a pending upgrade that carries the first dispatch's aborted signal"
  - id: WR-14
    severity: warning
    disposition: fixed
    title: "ensureApproval treats a taken-over reset-to-zero approval as approved"
  - id: WR-15
    severity: warning
    disposition: fixed
    title: "A partial sell that sells the whole remaining balance leaves the position open"
  - id: WR-16
    severity: warning
    disposition: fixed
    title: "The D-57 takeover approval skips the reset-first rule"
  - id: WR-17
    severity: warning
    disposition: fixed
    title: "computePublicMinOut guards slippage values that cannot reach it"
  - id: WR-18
    severity: warning
    disposition: fixed
    title: "The checkpoint advances on every heartbeat even when no rug-log subscription is live (for example, a failed re-attach after a reconnect), and nothing alerts"
  - id: WR-19
    severity: warning
    disposition: fixed
    title: "The reconnect backfill's upper bound is an HTTP head read before the new rug subscription is live, and the owner writes HTTP heads into `lastLiveBlock`; blocks in between are never read"
  - id: WR-20
    severity: warning
    disposition: fixed
    title: "Pending escapes and confirm gates live only in memory while the checkpoint has already passed their rug event; a restart drops a failing escape for good"
  - id: WR-21
    severity: warning
    disposition: fixed
    title: "The gap flag starts closed at boot, so a heartbeat before the first backfill can move the checkpoint over the whole downtime window"
  - id: WR-22
    severity: warning
    disposition: fixed
    title: "Every registration on a chain without a WebSocket starts another HTTP poller, and the fallback reports `connected` forever after one successful poll"
  - id: WR-23
    severity: warning
    disposition: fixed
    title: "Owner race: a reconnect socket that opens then closes before `#finishAttempt` runs leaves the chain on a dead socket with `isUp() === true` and no reconnect loop"
  - id: WR-24
    severity: warning
    disposition: fixed
    title: "The lock is released while the last transaction can still land at its nonce (bloXroute's final attempt; a passthrough broadcast that timed out)"
  - id: WR-25
    severity: warning
    disposition: fixed
    title: "A dead Flashbots takeover hash permanently turns off the lender's D-05 replacement ladder, with no stuck mark or alert"
  - id: WR-26
    severity: warning
    disposition: fixed
    title: "A failed replacement broadcast is retried silently every poll: the bid never rises, duplicate hashes pile up, and the write-ahead record grows"
  - id: WR-27
    severity: warning
    disposition: fixed
    title: "The consumed-nonce scan counts failed block reads as empty scans and can report our own mined transaction as `nonce-consumed`"
  - id: WR-28
    severity: warning
    disposition: fixed
    title: "The settle loop awaits Telegram alerts inside the wallet lock before its next money action (D-33)"
  - id: WR-29
    severity: warning
    disposition: deferred
    title: "Impossible-state guard: the \"promote a promoted ticket's routine waiter\" branch in `enqueue` can never run"
  - id: WR-30
    severity: warning
    disposition: fixed
    title: "`ANTIRUG_LP_REMOVAL_PCT` allows 100, which turns off anti-rug signal 1"
  - id: WR-31
    severity: warning
    disposition: fixed
    title: "The \"refuse an older schema\" path checkpoints the live database, so loading db.ts is not read-only"
  - id: WR-32
    severity: warning
    disposition: fixed
    title: "Schema 10 is not idempotent on its own. A re-run multiplies buy amounts by 10^18"
  - id: WR-33
    severity: warning
    disposition: fixed
    title: "A pending position with an unknown token total reads as zero exposure, so held capital is hidden from the caps"
  - id: WR-34
    severity: warning
    disposition: fixed
    title: "Five numeric MEV keys still bypass the strict parser (prefix parse, silent fallback to the default)"
  - id: WR-35
    severity: warning
    disposition: fixed
    title: "`.env.example` still says `MAX_TOTAL_EXPOSURE` adds ETH and BNB together, which contradicts D-21 and the code"
  - id: WR-36
    severity: warning
    disposition: fixed
    title: "One throwing position aborts the rest of Emergency Sell All, and can leave a zombie \"running\" job that answers every later press"
  - id: WR-37
    severity: warning
    disposition: fixed
    title: "A persistent stuck mark keeps the job running indefinitely; later presses reuse it and never select positions acquired since"
  - id: WR-38
    severity: warning
    disposition: fixed
    title: "`blockingMark` ignores the mark's chain, so a stuck transaction on one chain blocks emergency sells on every chain"
  - id: WR-39
    severity: warning
    disposition: fixed
    title: "\"Given up at budget\" is not final: a sell can still be signed after the job marks the position `failed-held: budget-expired`"
  - id: WR-40
    severity: warning
    disposition: fixed
    title: "A failed Emergency pause is never shown to the operator"
  - id: WR-41
    severity: warning
    disposition: fixed
    title: "The job panel can loop on \"retrying\" forever, cannot be closed, keeps polling after unmount, and is lost on reload"
  - id: WR-42
    severity: warning
    disposition: fixed
    title: "The Stop note states \"Anti-rug still protects N held positions\" without checking protection, before positions load, and with the wrong plural"
  - id: WR-43
    severity: warning
    disposition: fixed
    title: "ChainControls opens its own WebSocket, and `useWebSocket` reconnects after unmount, leaking a socket per visit"
  - id: WR-44
    severity: warning
    disposition: fixed
    title: "The Resume button stays disabled (\"Resuming...\") after its first successful use; a failure is shown only in the console"
  - id: WR-45
    severity: warning
    disposition: fixed
    title: "The dashboard discards GET /pause's fail-closed 503, so a DB read failure shows \"not paused\""
  - id: WR-46
    severity: warning
    disposition: fixed
    title: "Rejected WebSocket upgrades write to a socket with no 'error' listener (an unauthenticated crash-to-shutdown race)"
  - id: WR-47
    severity: warning
    disposition: fixed
    title: "Each position row resolves its trade id by token and chain, not by its own buy id"
  - id: WR-48
    severity: warning
    disposition: fixed
    title: "When the value is unavailable, the P&L column shows the realized P&L, which for an unsold position is the whole cost as a loss"
  - id: WR-49
    severity: warning
    disposition: fixed
    title: "The Anti-Rug Monitor's empty state always says \"Anti-rug monitoring is active\""
  - id: WR-50
    severity: warning
    disposition: fixed
    title: "The breaker banner headline says \"N triggers in last hour\" for a configurable window and for persisted trips"
  - id: WR-51
    severity: warning
    disposition: fixed
    title: "The \"24h P&L\" stat card sums the realized P&L of buys made in the last 24 h, counting every open position as a full loss"
  - id: WR-52
    severity: warning
    disposition: fixed
    title: "Start pressed while the chain's WebSocket is reconnecting leaves the DEX subscribers paused and starts an HTTP poller instead"
  - id: WR-53
    severity: warning
    disposition: fixed
    title: "The dashboard the bot serves predates Phase 24, and the build config keeps regenerating `.js` copies that shadow the reviewed `.tsx`"
  - id: WR-54
    severity: warning
    disposition: fixed
    title: "The flip gate ignores Vitest's exit status, so a run with unhandled errors passes as FLIPS OK"
  - id: WR-55
    severity: warning
    disposition: fixed
    title: "R9 on a multi-version range (the operator's real 7→17 upgrade) checks most tables by row count only"
  - id: WR-56
    severity: warning
    disposition: fixed
    title: "R9 and the R10 rehearsal never run the real `db:upgrade` sequence (outer `BEGIN EXCLUSIVE` plus `runLegacyDataUpgrade`)"
  - id: WR-57
    severity: warning
    disposition: fixed
    title: "Malformed `Ratifies:` lines are silently ignored, not reported as `ratification-invalid` (D-251 review of 34c1020d)"
  - id: IN-01
    severity: info
    disposition: deferred
    title: "Dead legacy imports and functions; the legacy lock check (edited this phase) hard-codes Sepolia"
  - id: IN-02
    severity: info
    disposition: deferred
    title: "Unreachable \"unverified chain\" branches in the anti-rug resume"
  - id: IN-03
    severity: info
    disposition: deferred
    title: "Orphaned and misplaced doc comments"
  - id: IN-04
    severity: info
    disposition: fixed
    title: "`wsPool.on('Mint', …)` is an un-awaited promise outside `contain`"
  - id: IN-05
    severity: info
    disposition: deferred
    title: "Buy-path unit/integration suites mock the whole tokenSafety module (with stale export names)"
  - id: IN-06
    severity: info
    disposition: fixed
    title: "`isKnownBadTokenForChain` fails open on an RPC error"
  - id: IN-07
    severity: info
    disposition: fixed
    title: "A Telegram alpha address is marked processed even when the buy handler returned without evaluating it"
  - id: IN-08
    severity: info
    disposition: fixed
    title: "`emitSnipeFailClean` hard-codes `attempts = 4`"
  - id: IN-09
    severity: info
    disposition: fixed
    title: "The counted 'lock-wait-ended' outcome is unreachable"
  - id: IN-10
    severity: info
    disposition: fixed
    title: "The close-pending path leaks in-memory state and can orphan exit_state"
  - id: IN-11
    severity: info
    disposition: fixed
    title: "On passthrough chains the anti-rug \"private\" 0-floor sell is a public send"
  - id: IN-12
    severity: info
    disposition: fixed
    title: "whenAntiRugUpgradeRequested waiters are never removed"
  - id: IN-13
    severity: info
    disposition: fixed
    title: "The Emergency fallback slippage can differ from the private Emergency floor"
  - id: IN-14
    severity: info
    disposition: fixed
    title: "Un-caught fire-and-forget alerts"
  - id: IN-15
    severity: info
    disposition: fixed
    title: "`TriggerEvent.pair` carries the removal's destination, not the pair"
  - id: IN-16
    severity: info
    disposition: deferred
    title: "Dead production code with weaker guarantees than its replacements"
  - id: IN-17
    severity: info
    disposition: fixed
    title: "The owner's backfill moves `lastLiveBlock` to the head even when a subscriber's backfill failed or was cut short"
  - id: IN-18
    severity: info
    disposition: fixed
    title: "Un-contained `httpProvider.on('block', …)` promises in the confirm gate and the V3 grace window"
  - id: IN-19
    severity: info
    disposition: fixed
    title: "Stale comment: the dashboard Stop no longer calls `removeAllListeners()`"
  - id: IN-20
    severity: info
    disposition: fixed
    title: "`release()` does a fallible env read before clearing the holder"
  - id: IN-21
    severity: info
    disposition: fixed
    title: "Settle-loop listeners pile up for the whole length of a settle"
  - id: IN-22
    severity: info
    disposition: fixed
    title: "The helper's `alert` parameter is a no-op at every call site"
  - id: IN-23
    severity: info
    disposition: fixed
    title: "A same-token approval re-sent by a taker is reported as \"nothing executed\""
  - id: IN-24
    severity: info
    disposition: fixed
    title: "The next taker of a returned unsettled grant does not see the first taker's hash"
  - id: IN-25
    severity: info
    disposition: fixed
    title: "bloXroute signs with a hardcoded chainId; the public fee tip is not capped by the leg's tip ceiling"
  - id: IN-26
    severity: info
    disposition: fixed
    title: "The DB owner is claimed at the first bot start, not at migration as D-08 states"
  - id: IN-27
    severity: info
    disposition: fixed
    title: "The schema 13 rebuild aborts the whole upgrade if any `exit_state` row has no trades row"
  - id: IN-28
    severity: info
    disposition: fixed
    title: "Redaction gaps: the private key without its `0x` prefix, and `*_API_KEY` values are never masked inside text"
  - id: IN-29
    severity: info
    disposition: fixed
    title: "No check that `STALE_WARN_SEC` is at most `STALE_ERROR_SEC`"
  - id: IN-30
    severity: info
    disposition: fixed
    title: "The probe's fallback opens the live database read-only directly"
  - id: IN-31
    severity: info
    disposition: deferred
    title: "Gas from reverted or never-recorded buys is not in the daily loss"
  - id: IN-32
    severity: info
    disposition: deferred
    title: "Dead code: `DELIBERATE_BUY_GAS_BUFFER_DEFAULT` and the production export `normalizeLegacyMainnetRows`"
  - id: IN-33
    severity: info
    disposition: deferred
    title: "Stale wording in `.env.example`"
  - id: IN-34
    severity: info
    disposition: deferred
    title: "Hard-coded machine lock folders can give a misleading refusal message"
  - id: IN-35
    severity: info
    disposition: deferred
    title: "Unused import and parameter in the upgrade handler"
  - id: IN-36
    severity: info
    disposition: fixed
    title: "The unauthenticated /health now exposes the stuck-wallet quarantine and each chain's anti-rug protection state"
  - id: IN-37
    severity: info
    disposition: deferred
    title: "Phantom requirement: an inline `asyncHandler` \"to avoid dependency on errorHandler middleware timing (parallel plan execution)\""
  - id: IN-38
    severity: info
    disposition: fixed
    title: "`exposureLimit.used` sums ETH and BNB into one number"
  - id: IN-39
    severity: info
    disposition: fixed
    title: "Stop marks the chain stopped before `pause('dex')`, and the stop does not survive a restart"
  - id: IN-40
    severity: info
    disposition: fixed
    title: "The live-value helper resolves the DEX by first match for legacy rows, and `valueWei` is derived from a float"
  - id: IN-41
    severity: info
    disposition: fixed
    title: "A job row reads \"selling\" while its sell acquisition waits for the wallet after the approval body ran"
  - id: IN-42
    severity: info
    disposition: fixed
    title: "A second Emergency press re-writes the pause time"
  - id: IN-43
    severity: info
    disposition: fixed
    title: "The dry-run panel trusts the stored JSON shape; a non-array `signals` crashes the whole page"
  - id: IN-44
    severity: info
    disposition: fixed
    title: "Dry-run panel polish (from UI-REVIEW, confirmed)"
  - id: IN-45
    severity: info
    disposition: deferred
    title: "No accessibility semantics on the new safety UI (UI-REVIEW top fix 1, confirmed)"
  - id: IN-46
    severity: info
    disposition: deferred
    title: "Job panel presentation (UI-REVIEW items 4 and Pillar 4, confirmed)"
  - id: IN-47
    severity: info
    disposition: deferred
    title: "Daily-loss gauge states and duplicated thresholds (UI-REVIEW top fix 3, partly confirmed)"
  - id: IN-48
    severity: info
    disposition: fixed
    title: "Banner wording and single-chain anti-rug surfaces"
  - id: IN-49
    severity: info
    disposition: fixed
    title: "Position table keying and badge edge cases"
  - id: IN-50
    severity: info
    disposition: fixed
    title: "REST hydration at connect can overwrite a newer push"
  - id: IN-51
    severity: info
    disposition: fixed
    title: "Overview Force Sell can be double-submitted, and its error shows at the bottom of the page"
  - id: IN-52
    severity: info
    disposition: deferred
    title: "A ratification can be added by any later behavior commit that shares any ID, with no tie to the recording change"
  - id: IN-53
    severity: info
    disposition: deferred
    title: "A stale comment says `probeExistingDb` copies into the OS temp folder"
  - id: IN-54
    severity: info
    disposition: fixed
    title: "A failed post-commit JSON rename is reported as \"uncaught error\", exit 2, after the upgrade has committed"
  - id: IN-55
    severity: info
    disposition: fixed
    title: "`headBody` reads git without the GIT_*-free environment"
  - id: IN-56
    severity: info
    disposition: deferred
    title: "The flip gate's `fixesOf` tests the ID without anchors"
  - id: IN-57
    severity: info
    disposition: fixed
    title: "A `v3RugTxs` pool that the receipt does not burn is silently ignored"
  - id: IN-58
    severity: info
    disposition: fixed
    title: "The work-folder sweep can delete a concurrent run's live folder"
  - id: IN-59
    severity: info
    disposition: deferred
    title: "Phantom requirement: `revert-proof --in-place` checks out and cleans the main repository for a fallback that 24-02 showed is not needed"
open: 0
total: 134
recorded: 2026-11-20T17:47:50.605Z
---

# Phase 24: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | AUD-BUY-043 (fix 19ee7da9) |
| CR-02 | critical | fixed | AUD-DB-027 (fix a3fa9134) |
| CR-03 | critical | fixed | AUD-BUY-044 (fix 00d17657) |
| CR-04 | critical | fixed | AUD-BUY-045 (fix 2be0ec81) |
| CR-05 | critical | fixed | AUD-EXIT-030 (fix 10c6d854) |
| CR-06 | critical | fixed | AUD-EXIT-031 (fix 10c6d854) |
| CR-07 | critical | fixed | AUD-EXIT-032 (fix 4af8da9f) |
| CR-08 | critical | fixed | AUD-EXIT-033 (fix 613e826d) |
| CR-09 | critical | fixed | AUD-EXIT-034 (fix d2660f2d) |
| CR-10 | critical | fixed | AUD-ANTIRUG-028 (fix cc6c050d) |
| CR-11 | critical | fixed | AUD-ANTIRUG-029 (fix 3cb206df) |
| CR-12 | critical | fixed | AUD-ANTIRUG-030 (fix 3cb206df) |
| CR-13 | critical | fixed | AUD-TX-033 (fix 148c5f0f) |
| CR-14 | critical | fixed | AUD-TX-036 (fix 335b76a9) |
| CR-15 | critical | fixed | AUD-TX-037 (fix 248eab01) |
| CR-16 | critical | fixed | AUD-TX-038 (fix ab33d93f) |
| CR-17 | critical | fixed | AUD-DB-028 (fix 4d6ce938) |
| CR-18 | critical | fixed | AUD-SCRIPTS-011 (fix c9299443) |
| WR-01 | warning | fixed | AUD-BUY-046 (fix b1c987d2) |
| WR-02 | warning | fixed | AUD-BUY-047 (fix 2be0ec81) |
| WR-03 | warning | fixed | AUD-BUY-048 (fix 00d17657) |
| WR-04 | warning | fixed | AUD-BUY-049 (fix 5c4077bb) |
| WR-05 | warning | fixed | AUD-BUY-052 (fix 8470dc88) |
| WR-06 | warning | fixed | AUD-BUY-050 (fix 19ee7da9) |
| WR-07 | warning | fixed | AUD-BUY-051 (fix 3fce18b8) |
| WR-08 | warning | fixed | AUD-BUY-053 (fix f762231e) |
| WR-09 | warning | deferred | Phase 29: impossible-state guards; no behaviour change (24-25 carried-item table) |
| WR-10 | warning | fixed | AUD-EXIT-035 (fix 8ec028df) |
| WR-11 | warning | fixed | AUD-EXIT-036 (fix abf2f4c4) |
| WR-12 | warning | fixed | AUD-EXIT-037 (fix 182aa4d6) |
| WR-13 | warning | fixed | AUD-EXIT-038 (fix 93be4b7d) |
| WR-14 | warning | fixed | AUD-EXIT-039 (fix 57860741) |
| WR-15 | warning | fixed | AUD-EXIT-040 (fix 98d12abc) |
| WR-16 | warning | fixed | AUD-EXIT-041 (fix 89ffec25) |
| WR-17 | warning | fixed | AUD-EXIT-030 (fixed with CR-05 by 10c6d854: the rewrite deletes the dead clamps; no register entry of its own, 24-27 carried-item table) |
| WR-18 | warning | fixed | AUD-ANTIRUG-031 (fix 69b7977a) |
| WR-19 | warning | fixed | AUD-ANTIRUG-032 (fix abf49c63) |
| WR-20 | warning | fixed | AUD-ANTIRUG-033 (fix 542545cc) |
| WR-21 | warning | fixed | AUD-ANTIRUG-034 (fix dd4d3f14) |
| WR-22 | warning | fixed | AUD-ANTIRUG-035 (fix 0f8c7d91) |
| WR-23 | warning | fixed | AUD-TX-034 (fix e91defea) |
| WR-24 | warning | fixed | AUD-TX-039 (fix 3ac51573) |
| WR-25 | warning | fixed | AUD-TX-040 (fix 3889f414) |
| WR-26 | warning | fixed | AUD-TX-041 (fix e604ea6a) |
| WR-27 | warning | fixed | AUD-TX-042 (fix 9aa1b52f) |
| WR-28 | warning | fixed | AUD-TX-043 (fix fce53c14) |
| WR-29 | warning | deferred | Phase 29: an `enqueue` branch that can never run (24-26 carried-item table) |
| WR-30 | warning | fixed | AUD-DB-029 (fix 17f6da03) |
| WR-31 | warning | fixed | AUD-DB-030 (fix 1c4e48e6) |
| WR-32 | warning | fixed | AUD-DB-031 (fix 5ac77450) |
| WR-33 | warning | fixed | AUD-DB-032 (fix 44b404d6) |
| WR-34 | warning | fixed | AUD-DB-033 (fix 2034f917) |
| WR-35 | warning | fixed | AUD-ROOT-012 (fix 8724c1c5) |
| WR-36 | warning | fixed | AUD-API-019 (fix 9b8979b9) |
| WR-37 | warning | fixed | AUD-API-020 (fix caaa4dd0) |
| WR-38 | warning | fixed | AUD-API-021 (fix 84dbf255) |
| WR-39 | warning | fixed | AUD-API-022 (fix abfb6fa2) |
| WR-40 | warning | fixed | AUD-DASH-012 (fix 695caca7) |
| WR-41 | warning | fixed | AUD-DASH-019 (fix b4ca708e) |
| WR-42 | warning | fixed | AUD-DASH-013 (fix 9feb0636) |
| WR-43 | warning | fixed | AUD-DASH-020 (fix c90b2368) |
| WR-44 | warning | fixed | AUD-DASH-021 (fix a82fd731) |
| WR-45 | warning | fixed | AUD-DASH-014 (fix a82fd731) |
| WR-46 | warning | fixed | AUD-API-023 (fix ded0ed06) |
| WR-47 | warning | fixed | AUD-API-024 (fix d051c217) |
| WR-48 | warning | fixed | AUD-DASH-015 (fix f3abf74e) |
| WR-49 | warning | fixed | AUD-DASH-016 (fix 1a19c6f1) |
| WR-50 | warning | fixed | AUD-DASH-017 (fix 1a19c6f1) |
| WR-51 | warning | fixed | AUD-API-025 (fix c770d13f) |
| WR-52 | warning | fixed | AUD-BUY-042 (fix 0d097190) |
| WR-53 | warning | fixed | AUD-DASH-018 (fix 03d30997) |
| WR-54 | warning | fixed | AUD-SCRIPTS-012 (fix 7cd5ee37) |
| WR-55 | warning | fixed | AUD-SCRIPTS-013 (fix e8a9111d) |
| WR-56 | warning | fixed | AUD-SCRIPTS-014 (fix a34cc6e6) |
| WR-57 | warning | fixed | AUD-SCRIPTS-015 (fix 5d6ce15f) |
| IN-01 | info | deferred | Phase 29: dead legacy code; no production caller (24-25 carried-item table) |
| IN-02 | info | deferred | Phase 29: unreachable branches since D-44 (24-25 carried-item table) |
| IN-03 | info | deferred | Phase 29: orphaned doc comments (24-25 carried-item table) |
| IN-04 | info | fixed | AUD-BUY-054 (fix 39202f53) |
| IN-05 | info | deferred | Phase 29: test mock hygiene; no production behaviour (24-25 carried-item table) |
| IN-06 | info | fixed | AUD-BUY-055 (fix aae34e5a) |
| IN-07 | info | fixed | AUD-BUY-056 (fix c4f427fe) |
| IN-08 | info | fixed | AUD-BUY-057 (fix 26c639f0) |
| IN-09 | info | fixed | AUD-EXIT-042 (fix e7e5876c) |
| IN-10 | info | fixed | AUD-EXIT-043 (fix b2ae8ab2) |
| IN-11 | info | fixed | AUD-EXIT-044 (fix 5e52c53a) |
| IN-12 | info | fixed | AUD-EXIT-029 (fix e7865c54) |
| IN-13 | info | fixed | AUD-EXIT-045 (fix a7a74616) |
| IN-14 | info | fixed | AUD-EXIT-046 (fix 9c04d2c5) |
| IN-15 | info | fixed | AUD-ANTIRUG-036 (fix 31af3fb3) |
| IN-16 | info | deferred | Phase 29: dead production code; nothing calls it (24-24 carried-item table) |
| IN-17 | info | fixed | AUD-TX-035 (fix 57894629) |
| IN-18 | info | fixed | AUD-ANTIRUG-037 (fix 3cb206df) |
| IN-19 | info | fixed | AUD-ANTIRUG-031 (fixed with WR-18 by 69b7977a: the stale comment sat over the check WR-18 replaces; no register entry of its own, 24-24 carried-item table) |
| IN-20 | info | fixed | AUD-TX-044 (fix c34239c9) |
| IN-21 | info | fixed | AUD-TX-045 (fix b840306e) |
| IN-22 | info | fixed | AUD-TX-046 (fix 44c73c11) |
| IN-23 | info | fixed | AUD-TX-047 (fix c7e27299) |
| IN-24 | info | fixed | AUD-TX-048 (fix 0dad3a71) |
| IN-25 | info | fixed | AUD-TX-049 (fix 06a42b80) |
| IN-26 | info | fixed | AUD-DB-034 (fix 33c2dedd) |
| IN-27 | info | fixed | AUD-DB-035 (fix b1d8787b) |
| IN-28 | info | fixed | AUD-DB-036 (fix fca93dab) |
| IN-29 | info | fixed | AUD-DB-037 (fix fb483f55) |
| IN-30 | info | fixed | AUD-DB-038 (fix 12243c64) |
| IN-31 | info | deferred | Phase 29: no existing row can hold reverted gas at two of its three sites (a reverted buy writes no trades row and buy_intents has no gas column; the passthrough public approval writes no row); D-260 allows no new table or step for it (24-23 carried-item table) |
| IN-32 | info | deferred | Phase 29: dead code (24-23 carried-item table) |
| IN-33 | info | deferred | Phase 29: stale wording; the bribe flag is read nowhere (24-23 carried-item table) |
| IN-34 | info | deferred | Phase 29: message only; fails closed (24-23 carried-item table) |
| IN-35 | info | deferred | Phase 29: unused import and parameter (24-28 carried-item table) |
| IN-36 | info | fixed | AUD-API-026 (fix 1cde0e76) |
| IN-37 | info | deferred | Phase 29: local `asyncHandler`; no behaviour change (24-28 carried-item table) |
| IN-38 | info | fixed | AUD-API-027 (fix c770d13f) |
| IN-39 | info | fixed | AUD-API-028 (fix 335230fa) |
| IN-40 | info | fixed | AUD-API-029 (fix 10dfa2af) |
| IN-41 | info | fixed | AUD-API-030 (fix 8478a91b) |
| IN-42 | info | fixed | AUD-API-031 (fix 1375433e) |
| IN-43 | info | fixed | AUD-DASH-022 (fix 1a19c6f1) |
| IN-44 | info | fixed | AUD-DASH-023 (fix f3abf74e); Phase 29: the `text-loss` token and sticky header (polish), 24-28 carried-item table |
| IN-45 | info | deferred | Phase 29: accessibility semantics; no behaviour change (24-28 carried-item table) |
| IN-46 | info | deferred | Phase 29: presentation only (24-28 carried-item table) |
| IN-47 | info | deferred | Phase 29: empty state and duplicated equal thresholds; no wrong figure (24-28 carried-item table) |
| IN-48 | info | fixed | AUD-DASH-024 (fix 1a19c6f1) |
| IN-49 | info | fixed | AUD-DASH-025 (fix f3abf74e); Phase 29: the dead `priceStale` declaration, 24-28 carried-item table |
| IN-50 | info | fixed | AUD-DASH-026 (fix d510350e) |
| IN-51 | info | fixed | AUD-DASH-027 (fix f3abf74e) |
| IN-52 | info | deferred | Phase 29: optional reporting; no gate passes wrongly (24-22 carried-item table) |
| IN-53 | info | deferred | Phase 29: stale comment (24-22 carried-item table) |
| IN-54 | info | fixed | AUD-SCRIPTS-016 (fix 0daac71f) |
| IN-55 | info | fixed | AUD-SCRIPTS-017 (fix 9839fa39) |
| IN-56 | info | deferred | Phase 29: fails closed either way; only reason text differs (24-22 carried-item table) |
| IN-57 | info | fixed | AUD-SCRIPTS-018 (fix a0540aec) |
| IN-58 | info | fixed | AUD-SCRIPTS-019 (fix 3125bea6) |
| IN-59 | info | deferred | Phase 29: mode never invoked since D-120 (24-22 carried-item table) |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
