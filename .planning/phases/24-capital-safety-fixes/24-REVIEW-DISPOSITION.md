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
  - id: CR-19
    severity: critical
    disposition: fixed
    title: "The bytecode gate trusts a \"decoy\" EIP-1967 implementation slot; the token's own DELEGATECALL is never checked once an implementation resolves"
  - id: CR-20
    severity: critical
    disposition: fixed
    title: "Escalation and BOT STOPPED alerts still carry the raw, unbounded ethers message (RPC URL with API key, full HTTP body), so they exceed Telegram's limit and are lost, and they leak the RPC key"
  - id: CR-21
    severity: critical
    disposition: fixed
    title: "A resumed position whose anti-rug registration is retried while the chain's resume arm is still backfilling is registered but never added to the live rug-log subscription"
  - id: CR-22
    severity: critical
    disposition: fixed
    title: "The no-double-sell guard reconciles for a full confirm window under the routine sell's wallet lock, so anti-rug sells of other positions wait behind it (priority lane broken; the window buys no safety)"
  - id: CR-23
    severity: critical
    disposition: fixed
    title: "An incomplete consumed-nonce scan is retried forever with the wallet lock held: no bound, no stuck mark, no alert, anti-rug blocked"
  - id: CR-24
    severity: critical
    disposition: fixed
    title: "A Flashbots takeover whose builder fanout throws leaves the lender's hashes off the handle, so the no-double-sell guard reads the lender's mining as landed-not-ours and skips the public fallback"
  - id: CR-25
    severity: critical
    disposition: fixed
    title: "An evaluation still running when the next block arrives has its rug event closed as handled-safe; a later `unknown` cannot reopen it, so a timed-out rug read is lost (CR-11 regression through timing)"
  - id: CR-26
    severity: critical
    disposition: fixed
    title: "Backfill and HTTP-poll chunk boundaries count as blocks toward the event retry bound, so a transient error during a restart backfill closes the rug event \"unevaluated\" within seconds"
  - id: CR-27
    severity: critical
    disposition: fixed
    title: "db:upgrade (and the new boot) cannot detect a running bot of the build that wrote the schema-7 database, so the upgrade can commit under it"
  - id: CR-28
    severity: critical
    disposition: fixed
    title: "The signing census checks only the wallet half of the `(chain, wallet)` lock key, so a lock under the wrong chain passes as locked and tied"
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
  - id: WR-58
    severity: warning
    disposition: deferred
    title: "The UUPS/upgrade check scans only the implementation; an EIP-1967 proxy that carries its own upgrade function with the owner outside the admin slot passes"
  - id: WR-59
    severity: warning
    disposition: deferred
    title: "A dust V2 pair still hides a token's real pool from a Telegram alpha drop, and the address is then marked processed for good (the V2 sibling of round-1 WR-05)"
  - id: WR-60
    severity: warning
    disposition: deferred
    title: "AUD-BUY-056 is incomplete: refusals inside the lock (risk re-check, unresolved intent, Stop or pause at signing) and the entry-affordability refusal still return `'evaluated'`, so the alpha address is marked processed"
  - id: WR-61
    severity: warning
    disposition: deferred
    title: "Snipes ignore the anti-rug circuit breaker: a chain whose anti-rug exits are suppressed keeps buying new positions"
  - id: WR-62
    severity: warning
    disposition: deferred
    title: "The deliberate public leg checks Stop, pause, breaker and risk before several awaits, not right before it signs (AUD-BUY-044's TOCTOU window)"
  - id: WR-63
    severity: warning
    disposition: deferred
    title: "A Stop whose save failed can never be saved: a second Stop answers \"already stopped\", and a crash or restart then resumes buying on that chain"
  - id: WR-64
    severity: warning
    disposition: deferred
    title: "The deliberate buy's guard check runs outside its containment; a throw there now shuts the whole fully-started bot down"
  - id: WR-65
    severity: warning
    disposition: deferred
    title: "A dashboard port conflict is found only after positions are armed and DEX listeners are live, and it then shuts the bot down through the uncaught-exception backstop (the operator's current `.env` collides)"
  - id: WR-66
    severity: warning
    disposition: fixed
    title: "The partial take-profit's fail-closed attempt recorder throws a takeover-tagged record into the anti-rug taker, so the anti-rug sell sends nothing (T-24-11213 sibling)"
  - id: WR-67
    severity: warning
    disposition: fixed
    title: "decideExitAttempt identifies only the row's first nonce, so a full-sell row that stepped aside to a new nonce is resolved not-landed from the other op's transaction (T-24-11711 class)"
  - id: WR-68
    severity: warning
    disposition: fixed
    title: "An attempt whose created_block fell back to 0 is scanned from genesis, so it never resolves and blocks the position's partial take-profits for good"
  - id: WR-69
    severity: warning
    disposition: deferred
    title: "The public fallback's takeover approvals still skip reset-first, and a lost race re-uses a stale allowance (AUD-EXIT-041/WR-16 sibling sites)"
  - id: WR-70
    severity: warning
    disposition: deferred
    title: "An upgraded fallback whose anti-rug rebuild has no floor releases the wallet lock with its own sell still pending (widened by 10c6d854)"
  - id: WR-71
    severity: warning
    disposition: fixed
    title: "The chain-truth recorder skips 24-27's close rules (the partial dust close and the in-memory pending close)"
  - id: WR-72
    severity: warning
    disposition: deferred
    title: "The anti-rug give-up bound covers one anti-rug ladder, but an upgrade dispatch waits for the in-flight exit and then runs its own handoff ladder"
  - id: WR-73
    severity: warning
    disposition: fixed
    title: "A taker hash that never reached the network keeps the lender's D-05 ladder off for the rest of the settle (WR-25's harm on the bloXroute and public takers)"
  - id: WR-74
    severity: warning
    disposition: deferred
    title: "A lost takeover race that surfaces as a broadcast or simulation refusal fails the anti-rug sell instead of re-signing it on the next nonce (late-lender family, D-411)"
  - id: WR-75
    severity: warning
    disposition: fixed
    title: "T-24-11213 sibling: `recordSigned` passes any lender write-ahead failure to the taker, and a take-profit's fail-closed recorder throws on takeover-tagged records"
  - id: WR-76
    severity: warning
    disposition: deferred
    title: "The bloXroute nonce cancel ignores the exit's anti-rug upgrade: an upgraded routine sell stuck behind its own cancel at the routine ceiling has no takeover path (AC-40, D-58 (b))"
  - id: WR-77
    severity: warning
    disposition: deferred
    title: "The takeover payload's `previousBid` is the lender's bid only, so the next taker of a nonce bids no valid replacement over an earlier taker's still-live transaction"
  - id: WR-78
    severity: warning
    disposition: deferred
    title: "bloXroute takeover retries at the lent nonce ignore the attempt's own previous bid, and since AUD-EXIT-035's per-attempt rebuild a retry is a different transaction at the same price, so it is no valid replacement"
  - id: WR-79
    severity: warning
    disposition: deferred
    title: "The below-bump alert is awaited inside the wallet lock on the raw finality alert, before the bloXroute cancel and the exit's fallback (D-33, an AUD-TX-043/046 gap)"
  - id: WR-80
    severity: warning
    disposition: deferred
    title: "The helper's failure alerts (\"resubmit manually\", \"failing loudly\") are sent before the bloXroute cancel finds that the relayed transaction actually landed (D-426: \"reported as landed, not failed\")"
  - id: WR-81
    severity: warning
    disposition: deferred
    title: "The settle's consumed-nonce scan classifies the consumer by transaction shape only: a cancel's own relayed transaction and an undecided taker transaction both fall through to `nonce-consumed`"
  - id: WR-82
    severity: warning
    disposition: deferred
    title: "A takeover that lands in the helper's reconcile window never settles its grant 'taken': the grant passes to the next priority waiter for a consumed nonce, which settles it 'lost-race' in the lender's name"
  - id: WR-83
    severity: warning
    disposition: deferred
    title: "An open gap short-circuits the coverage check: while a backfill keeps failing nothing re-subscribes or reports the live gap, and a backfill that throws outside its handled paths is never retried"
  - id: WR-84
    severity: warning
    disposition: deferred
    title: "`startChainAntiRugListener` sets `healthState = 'connected'` after its awaits, which overwrites a `disconnected` that arrived meanwhile and suppresses the [WS DISCONNECTED >60s] alert (the CR-13 scenario)"
  - id: WR-85
    severity: warning
    disposition: deferred
    title: "The WR-23 fix covers a close before `#finishAttempt` but not a close during its re-attach: the stale `reconnected` is emitted after the new `disconnected` and clears anti-rug's disconnect window"
  - id: WR-86
    severity: warning
    disposition: deferred
    title: "A deferred arm (owner reconnecting at boot, the CR-13 path) never sets `wsArmed`, so the chain reports `starting` all session and masks `unprotected` and `disconnected`"
  - id: WR-87
    severity: warning
    disposition: deferred
    title: "Each new registration drops the live rug-log subscription before the node has acknowledged the replacement; a refused or slow `eth_subscribe` uncovers every position already held"
  - id: WR-88
    severity: warning
    disposition: deferred
    title: "The fix for CR-17 set fixed minimums on the nonce-lock wait keys, derived from other keys' defaults, with no cross-key rule; even at the defaults the repo's own arithmetic gives a legitimate hold longer than the bound"
  - id: WR-89
    severity: warning
    disposition: deferred
    title: "`MEV_CONFIRM_WINDOW_MS` moved onto the strict parser but keeps min 1 ms, so the seconds-for-milliseconds mistake CR-17 named (`45`) still passes boot and preflight"
  - id: WR-90
    severity: warning
    disposition: deferred
    title: "The Emergency Sell All summary counts `skipped` positions as not held: \"0 of 3 sold, 0 still held, 3 skipped\""
  - id: WR-91
    severity: warning
    disposition: deferred
    title: "The job clears a position's exit-monitor timers before computing its budget; a throw there leaves the position held with no exit poll"
  - id: WR-92
    severity: warning
    disposition: deferred
    title: "The rebuilt \"Total P&L\" card still adds each open position's realized P&L, which for an unsold position is its whole cost as a loss"
  - id: WR-93
    severity: warning
    disposition: deferred
    title: "The Stop note and the Stop dialog say anti-rug \"protects\" held positions while anti-rug is in dry-run (the default) or halted by a tripped breaker"
  - id: WR-94
    severity: warning
    disposition: deferred
    title: "The chains' anti-rug states are never re-read after a reconnect, so a missed push leaves \"connected\" and \"protects\" on screen indefinitely; the new `/api/health/detail` is read by nothing"
  - id: WR-95
    severity: warning
    disposition: deferred
    title: "Every 5 s `positions_update` push wipes each position's anti-rug badge, so \"exit FAILED\", \"halted\" and \"would-have-sold\" vanish and read \"unmonitored\""
  - id: WR-96
    severity: warning
    disposition: deferred
    title: "The 24h P&L card reads \"+0.0000\" whenever `/health` answers 503 (any chain's RPC degraded) or a request fails; Total Exposure reads \"0.0000\" the same way"
  - id: WR-97
    severity: warning
    disposition: deferred
    title: "The Force Sell dialog cannot be dismissed while its unbounded sale runs, and it covers the whole dashboard, Emergency Sell All and Pause included"
  - id: WR-98
    severity: warning
    disposition: deferred
    title: "The only page-level ErrorBoundary wraps all routes above the Layout and the socket provider and is never reset on navigation"
  - id: WR-99
    severity: warning
    disposition: deferred
    title: "Impossible-state guard: `LivePosition.tradeId` is typed `number | null` and null-checked, but it is now always the row's `buy_id`"
  - id: WR-100
    severity: warning
    disposition: deferred
    title: "In the flip gate, one failed test explains every other failure signal, so a named flip hides file-level hook errors, extra errors on the flipping test, and non-banner exit failures"
  - id: WR-101
    severity: warning
    disposition: fixed
    title: "On the real 7 to 18 range, R9 never checks the `trades` columns `status` and `amount_in` row by row, because the new content-hash rule exempts `trades` and the per-version entries judge those columns only in aggregate"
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
  - id: IN-60
    severity: info
    disposition: deferred
    title: "Several alerts still embed raw `errText(err)` instead of `alertErrorText` (D-363 applied unevenly)"
  - id: IN-61
    severity: info
    disposition: deferred
    title: "Escaped alert text (`code=CALL\\_EXCEPTION`) is broadcast to the dashboard as is"
  - id: IN-62
    severity: info
    disposition: deferred
    title: "After a restart with a saved Stop, the HTTP poller's first Start rescans blocks from while the chain was stopped (D-46 versus D-259)"
  - id: IN-63
    severity: info
    disposition: deferred
    title: "A public-leg refusal reports \"no buy was sent\" although the private attempts were broadcast"
  - id: IN-64
    severity: info
    disposition: deferred
    title: "exitLadderBudgetMs omits the exit-time approval escalation and the fallback's reset-first settle"
  - id: IN-65
    severity: info
    disposition: deferred
    title: "The fallback's approval (and its reset approve(0)) is signed without the budget check right before signing"
  - id: IN-66
    severity: info
    disposition: deferred
    title: "Already-defended-elsewhere: the V3 fallback still clamps its slippage after D-461 removed the V2 clamps"
  - id: IN-67
    severity: info
    disposition: fixed
    title: "The per-attempt maps are never pruned when an attempt resolves"
  - id: IN-68
    severity: info
    disposition: deferred
    title: "Stale comments still name WATCHDOG_BUDGET_MS as the anti-rug exit's bound"
  - id: IN-69
    severity: info
    disposition: deferred
    title: "A grant passed to a second taker records that taker's hash under the first taker's op"
  - id: IN-70
    severity: info
    disposition: deferred
    title: "`publicFeeOverrides` caps the first tip exactly at the leg's tip ceiling, so every later replacement of that send is below-bump on the tip (IN-25's second half only partly fixed)"
  - id: IN-71
    severity: info
    disposition: deferred
    title: "The owed-window retry and the reconnect backfill are mutually exclusive in one direction only"
  - id: IN-72
    severity: info
    disposition: deferred
    title: "Bare `httpProvider.off('block', ...)` calls remain in the V3 grace and Collect paths"
  - id: IN-73
    severity: info
    disposition: deferred
    title: "The V3 grace watcher's failure fallback depends on the rug-event ticker, whose own failed install is recorded as installed, never retried and never alerted"
  - id: IN-74
    severity: info
    disposition: deferred
    title: "`blockListenerAlerted` grows without bound"
  - id: IN-75
    severity: info
    disposition: fixed
    title: "The db-upgrade header still says the `'mainnet'` rewrite runs after the schema steps"
  - id: IN-76
    severity: info
    disposition: fixed
    title: "The owner claim's outcome is never checked or reported, so an upgrade of a database another wallet owns, or one whose `db_meta` row is missing, prints success"
  - id: IN-77
    severity: info
    disposition: deferred
    title: "The preflight probe copy has no IN-30 retry, while the boot's probe now does"
  - id: IN-78
    severity: info
    disposition: deferred
    title: "UI-REVIEW item 19 (a failed-held job row looks like a sold row): judged; presentation only, no false statement"
  - id: IN-79
    severity: info
    disposition: deferred
    title: "A job reads finished while a given-up row's exit is still running and holding the token's sell lock; a press in that window fails that position"
  - id: IN-80
    severity: info
    disposition: deferred
    title: "The dashboard ignores `reused` and `addedCount` from the Emergency Sell All answer"
  - id: IN-81
    severity: info
    disposition: deferred
    title: "A job that finished while the page was closed or reloading leaves no trace in the dashboard"
  - id: IN-82
    severity: info
    disposition: deferred
    title: "Job polling treats an expired session (401) as a network blink and retries forever"
  - id: IN-83
    severity: info
    disposition: deferred
    title: "Force Sell's failure text says \"The position may still be open\" when the server reports it closed (`closed: true`) or already closed (404)"
  - id: IN-84
    severity: info
    disposition: deferred
    title: "`/api/health/detail` reports a failed anti-rug health read as `starting` (yellow), while the detector reports the same failure as `unprotected` (red)"
  - id: IN-85
    severity: info
    disposition: deferred
    title: "The exposure donut sizes ETH and BNB slices against each other"
  - id: IN-86
    severity: info
    disposition: fixed
    title: "R9's single-step \"every other table unchanged\" checks compare against `preTables` before the 'mainnet' rewrite, so a single-step copy holding 'mainnet' rows fails falsely on `trades`"
  - id: IN-87
    severity: info
    disposition: fixed
    title: "R9 still does not run all of db:upgrade's sequence: the owner claim and the in-hold check are left out, and entry 8 asserts a `db_meta` state the real upgrade never leaves"
  - id: IN-88
    severity: info
    disposition: deferred
    title: "A JSDoc block in the realpath mock checker is now detached from its function"
  - id: WR-102
    severity: warning
    disposition: deferred
    title: "After the CR-23 time bound, a passthrough (Base/Arbitrum) anti-rug takeover whose lender mined passes no lender hashes, so both reconciles read the lender as landed-not-ours and the public fallback waits a poll"
  - id: IN-89
    severity: info
    disposition: deferred
    title: "Two alert sites outside IN-60's list still embed raw RPC error text (exitEngine.ts rearmPollOrAlert, bot.ts sanitizeReason); the alertErrorText doc comment overstates its coverage"
  - id: IN-90
    severity: info
    disposition: deferred
    title: "The EIP-1967 proxy proof treats SSTORE as plain, so a token whose own code rewrites its implementation slot still passes (extends WR-58)"
  - id: IN-91
    severity: info
    disposition: deferred
    title: "boundAlertText cuts at 4000 UTF-16 code units and can split a surrogate pair, so Telegram may refuse both sends of that alert"
  - id: IN-92
    severity: info
    disposition: deferred
    title: "With the CR-26 replay rule, a chain whose rug-event ticker failed to install never reaches retryBlocks, so an owed evaluation reruns forever and never alerts"
  - id: IN-93
    severity: info
    disposition: deferred
    title: "legacyPerUserLockDirs calls os.userInfo(), which throws for a user with no passwd entry, so the boot and db:upgrade refuse permanently"
open: 0
total: 223
recorded: 2026-12-07T14:04:57.802Z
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
| CR-19 | critical | fixed | AUD-BUY-059 (fix d607dade) |
| CR-20 | critical | fixed | AUD-DB-042 (fix a3bb16f6) |
| CR-21 | critical | fixed | AUD-BUY-061 (fix 97ed73a4) |
| CR-22 | critical | fixed | AUD-EXIT-050 (fix 1d8fa40d) |
| CR-23 | critical | fixed | AUD-TX-054 (fix eab440b7) |
| CR-24 | critical | fixed | AUD-TX-056 (fix 5288c95f) |
| CR-25 | critical | fixed | AUD-ANTIRUG-039 (fix 4e87a768) |
| CR-26 | critical | fixed | AUD-ANTIRUG-040 (fix a11daff4) |
| CR-27 | critical | fixed | AUD-SCRIPTS-020 (fix 4c401619) |
| CR-28 | critical | fixed | AUD-SCRIPTS-021 (fix 7730c155) |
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
| WR-58 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-59 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-60 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-61 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-62 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-63 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-64 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-65 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-66 | warning | fixed | AUD-EXIT-049 (fix 0911b807) |
| WR-67 | warning | fixed | AUD-EXIT-051 (fix 84fd641d) |
| WR-68 | warning | fixed | AUD-EXIT-052 (fix 84fd641d) |
| WR-69 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-70 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-71 | warning | fixed | AUD-EXIT-053 (fix 84fd641d) |
| WR-72 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-73 | warning | fixed | AUD-TX-053 (fix 0911b807) |
| WR-74 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-75 | warning | fixed | AUD-EXIT-049 (fix 0911b807) |
| WR-76 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-77 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-78 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-79 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-80 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-81 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-82 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-83 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-84 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-85 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-86 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-87 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-88 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-89 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-90 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-91 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-92 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-93 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-94 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-95 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-96 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-97 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-98 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-99 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-100 | warning | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-101 | warning | fixed | AUD-SCRIPTS-023 (fix a1e7d9de) |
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
| IN-60 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-61 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-62 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-63 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-64 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-65 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-66 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-67 | info | fixed | plain commit 5648934d (no register entry: the per-attempt maps are pruned when an attempt resolves; no runtime decision changes) |
| IN-68 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-69 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-70 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-71 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-72 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-73 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-74 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-75 | info | fixed | plain commit 02169aaf (no register entry: a comment-only rewrite of the db-upgrade.ts header, steps 4 and 7) |
| IN-76 | info | fixed | AUD-DB-043 (fix be109e10) |
| IN-77 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-78 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-79 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-80 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-81 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-82 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-83 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-84 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-85 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| IN-86 | info | fixed | AUD-SCRIPTS-024 (fix a1e7d9de) |
| IN-87 | info | fixed | AUD-SCRIPTS-025 (fix a1e7d9de) |
| IN-88 | info | deferred | Phase 29: operator ruling D-669 (24-31 fixes only the open round-2 criticals) |
| WR-102 | warning | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |
| IN-89 | info | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |
| IN-90 | info | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |
| IN-91 | info | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |
| IN-92 | info | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |
| IN-93 | info | deferred | Phase 29: operator ruling D-670 (phase gates after 24-31 fix only new criticals) |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
