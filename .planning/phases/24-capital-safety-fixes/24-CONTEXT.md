# Phase 24: Capital-Safety Fixes - Context

**Gathered:** 2026-11-13
**Status:** Ready for planning

<domain>
## Phase Boundary

Close every entry of the frozen 107-entry Phase 24 population on the current file layout. Each entry ends in exactly one state: `fixed` with a RED→GREEN real-path proof re-run by an agent that did not write the fix, `NOT-A-BUG` with evidence, `duplicate_of` a closed entry, or a recorded operator escalation. The phase includes the first real mainnet-fork run (UFV-01..09 and the OD-14 replay), real-DB-copy proofs for stored-data changes, and the operator's closing `npm run preflight` on the real `.env`. The bot stays OFF.

This discussion recorded the operator's ruling on all 45 open decision cards the SPEC handed over, plus a call on each of the 14 card-less entries, and OD-9/OD-10 for Phase 25.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**13 requirements are locked.** See `24-SPEC.md` for full requirements, boundaries, and acceptance criteria (AC-01 to AC-75, plus the edge and prohibition tables).

Downstream agents MUST read `24-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- Every fix, triage, and closure for the 107 population entries, on the current layout
- The revert-proof script and the per-wave independent re-run with committed output
- A Phase 24 population file and a register check that judges it
- Registering the temp-copy finding (group H)
- The first real fork run: UFV-01..09 and the OD-14 replay, with Phase 25 criterion 6 and the UFV owner fields moved to Phase 24
- Real-DB-copy checks for schema and stored-data changes
- The operator `npm run preflight` step on the real `.env`, and `.env.example` updates
- Census floor changes, the AUD-API-002 restart-fixture replacement, and re-recording golden masters through `behavior:` commits
- New cards for card-less fixes that have alternatives, ruled in discuss-phase
- Updating STATE.md (the deliberate-buy interim rule) and ROADMAP/REQUIREMENTS traceability to match this scope

**Out of scope (from SPEC.md):**
- AUD-SCRIPTS-002 and cards OD-68 and OD-70 (script exclusion, broken scripts) — Phase 29 by operator ruling ESC-SCRIPTS-01
- Confirmed S2–S4 findings with no Phase 24 card and no link to a Phase 24 fix — Phase 29 (AUDIT-07)
- OD-57's log audit and key rotation — Phase 29 unless ruled in (not ruled in, see D-50)
- OD-63 typed env schema (AUD-DB-011, -016, -020) — Phase 27; CAP-06's shared parser covers only the risk, config and dashboard numeric keys (widened here to exit and anti-rug keys by D-19/D-22, which their own cards OD-46/OD-53 require)
- Implementing OD-9 and OD-10 — Phase 25 (OD-10 moves to Phase 29, D-53); ruled here
- OD-66 dashboard trust boundary and OD-56 / AUD-TX-006 (getBundleStatsV2) — Phase 29
- Any live claim (relay inclusion, a mainnet transaction) — Phase 32 (D-EVIDENCE-BAR)
- File moves and splits, formatting, lint burn-down, and dependency bumps — Phases 25–28
- Enabling BSC, Base or Arbitrum — deferred; non-ETH-path findings are still fixed and proven on the harness
- ETH checker redeploy — Phase 30
- The Phase 22 audit-ledger refresh (`check.ts --stage final` bookkeeping FAILs)

</spec_lock>

<decisions>
## Implementation Decisions

Every card ruling below is the operator's choice in this discussion (2026-11-13), recorded in `24-DISCUSSION-LOG.md`. A ruling is applied to all the code the card covers. Each fix commit is a `behavior:` commit citing every finding it closes and the card ID (AC-48). A ruling marked **provisional** depends on the fork run; see D-49.

Card files are `.planning/audit/decisions/OD-<n>.json`. Each still reads `"status": "open"` and `"decided": null`. Recording these rulings in the cards (and OPERATOR-DECISIONS.md) before each card's wave is a plan task (AC-45: no fix commit before its card's ruling commit).

### Wave A: nonce lock and crash containment

- **D-01 (OD-6, fixed by CAP-05): contain-plus-global.** Every un-awaited entry point gets its own fail-closed containment (startup, listener and arming paths escalate, not just log), plus a process-level `unhandledRejection` handler that alerts (D-ALERTS) and starts the existing controlled shutdown once. Each crash finding (AUD-ANTIRUG-002, AUD-API-008, AUD-TX-009, AUD-BUY-005) is fixed at its source and passes with the global handler removed (AC-19). The shutdown alert says positions are now unmonitored and gives the restart command. Automatic restart is deferred (see Deferred Ideas).
- **D-02 (OD-17): priority lane + throw on nested acquire + the buy escalation stops and is dropped.** Lock ownership is tracked per wallet. A nested acquire anywhere down an awaited call chain throws an error naming re-entrancy (CAP-10; research says Node `AsyncLocalStorage` is the standard tool). Anti-rug emergency sells are served from a priority lane inside the lock, in arrival order, ahead of every waiting routine op (AC-24, AC-70). A buy escalation holding the lock when an anti-rug sell arrives finishes its current attempt only until that attempt can no longer land (a Flashbots bundle is valid only for its target block). It then gives up, alerts, and releases the claim and reservation from D-13. The anti-rug sell is signed before any further buy attempt.
- **D-03 (OD-45): escalate-in-flight + short lock holds for sell escalations.** A routine sell escalation (stop-loss, trailing, urgency, partial) steps aside between attempts when an anti-rug sell waits: it releases after its current attempt can no longer land, the anti-rug sell goes first, then the routine sell continues with a re-read nonce. When anti-rug fires on the same token during an in-flight routine exit, that exit switches to anti-rug settings (one attempt, wider slippage, gas multiplier) instead of the anti-rug sell being refused (AUD-EXIT-014, AUD-ANTIRUG-004).
- **D-04 (OD-54): bounded-wait-reconcile.** Every `wait()` and every RPC and relay call has a timeout (`RPC_TIMEOUT_MS` wired to every provider and relay call). After a wait times out, the op checks the receipt and the nonce and keeps the lock until the nonce is confirmed used or replaced. `wait()` errors are classified, so a replacement receipt is used. A per-chain confirmation depth applies before teardown. This also closes AUD-BUY-025 and AUD-EXIT-009, whose commits cite OD-54.
- **D-05 (stuck public transaction, follows D-04): automatic replacement within the ceiling.** When a public transaction (fallback sell, approval, deliberate public buy) is still unmined at the wait bound, the bot resends on the same nonce with a higher fee, capped by the ruled ceiling (D-17), and alerts. If the ceiling blocks a valid replacement, it alerts and keeps the lock.
- **D-06 (lock waits): a timed-out waiter is removed.** A waiter that reaches the lock-wait bound fails clean with an alert (dotted `op`, remediation pointer), never proceeds without the lock, and is removed from the queue, so it never runs later after its caller gave up. This closes AUD-TX-003's "left queued" part. Wallet A's lock never delays wallet B (AC-23).
- **D-07 (AUD-TX-026 / CAP-18; card-less with real alternatives, so a new card records this ruling): the process lock is machine-wide, keyed by wallet.** The single-instance lock moves from the per-user home folder to one fixed machine-wide location, independent of OS user, `HOME`, `USERPROFILE` and working directory, and still keyed by wallet. A second process that cannot open it (for example another OS user without write access) is refused with a clear message: it fails closed, as today (NAC-07). The SQLite exclusive-lock mechanism, the STL-5 pin and the force-kill recovery (AC-26) are unchanged. The `src/utils/processLock.ts` header comment is corrected in the same change.
- **D-08 (OD-59; applies only if AUD-DB-015 is confirmed by triage): owner check.** The database records its owning wallet and the bot refuses to start with a different wallet. The existing database takes the configured wallet as owner at migration. — **Reversibility:** one-way — a schema migration; the Phase 22 newer-schema guard then refuses older builds.

### Wave B: buy path

- **D-09 (OD-15): fail-closed.** A snipe whose quote fails, quotes 0, or computes a `minOut` of 0 is skipped at once with an alert. There is no retry. Slippage math moves to integer basis points, so no setting can produce a 0 floor (AC-28).
- **D-10 (OD-16): fail-closed-explicit-mode.** Telegram intake needs an explicit mode key (for example `TELEGRAM_ALLOW_MODE` = `sender` | `channel` | `both` | `either`). An empty allowlist denies (AC-32). Nothing is inferred from which lists happen to be set. The key goes in `.env.example` with a description; the operator's real `.env` needs it, and R10 preflight names it if missing (AC-61). The `.env.example` comments "empty = allow all" are corrected. — **Reversibility:** costly — the operator's `.env` gains a required key.
- **D-11 (OD-31): per-address-robust.** Per-address cooldown instead of one global cooldown; an address is marked processed only after routing succeeds; the processed set is bounded; V3 alpha drops get a current-liquidity check. Applied after D-10.
- **D-12 (OD-18 fixed by CAP-14, + OD-27): intent row first + chain-truth reconciliation.** Before the first submission a write-ahead intent row is written (token, chain, nonce, signed hashes). At boot, intents are reconciled against the chain, and a landed one becomes a tracked, armed position with an alert (AC-33). Settings: `synchronous=FULL`. The first shutdown signal waits up to `SIGINT_GRACE_MS` for in-flight buys to write their row. On any throw after submission starts, the outcome is decided from chain truth (token balance change and nonce), never as a clean zero-spend failure. Every later link uses the inserted row id (AUD-BUY-020), and the post-buy writes go in one transaction where possible. The deliberate buy (D-24) uses the same path. — **Reversibility:** one-way — schema 7→8 (or later, see Claude's Discretion); proven on a real-DB copy (R9).
- **D-13 (OD-28): sync-claim-and-reserve.** Before the first `await`, a handler claims `chain:token` (address normalized, so checksummed and lowercase are the same token) and reserves its risk budget (open-position slot, exposure). Both are re-checked inside the nonce lock and released on every skip, failure or drop path. One `chain:token` gives exactly one submission; k+1 concurrent events at a cap of k give exactly k buys (AC-29, AC-30). The HTTP pollers get an in-flight guard so one event is never dispatched twice (TH-BUY-10). The same token on two chains gives two submissions.
- **D-14 (OD-30): fix-each-gate where it can work, remove-dead-gates where it cannot.**
  - Fix: a real V3 depth check against the configured per-chain `<PREFIX>_MIN_LIQUIDITY` (AUD-BUY-015; provisional on UFV-07); filter factory events and pools to wrapped-native pairs (AUD-BUY-027); the LP lock share (D-15, AUD-BUY-028); the GoPlus query on the token, not the pair, reading `is_locked` as the string `"1"` per the GoPlus docs, plus a Unicrypt timeout (AUD-BUY-016, which re-records `public-v2-buy` through a `behavior:` commit, AC-49); proxy implementation reading if AUD-BUY-014 is confirmed.
  - Remove: the anti-bot selector scan and the always-empty blocklist (AUD-BUY-013; stripping the `0x` prefix would block every token, since `allowance` is in every ERC20), and the unused honeypot adapters (AUD-BUY-032). Alerts and logs say "not checked" where those gates were.
- **D-15 (AUD-BUY-028): minimum locked share 80%.** The V2 liquidity-lock gate passes only if at least 80% of the LP supply is locked or burned, summed across lock providers. Burn addresses count as locked, as GoPlus does. The threshold is a setting with default 80 and a description in `.env.example`.
- **D-16 (OD-32 + OD-33): rebuild-per-attempt + head-plus-rescan.** Each private attempt rebuilds the transaction with a fresh deadline (with the TX-slice change that reconciles every broadcast hash). Factory events are still acted on at the head, and each poll rescans the last few blocks, de-duplicated by pair.
- **D-17 (OD-55 + AUD-TX-019): leg-aware fee model, real base fee, separate total ceilings.**
  - Strategies receive the leg: sells use the sell tip ceiling and reserve no gas for a further sell. Affordability uses the real latest base fee, not `maxFeePerGas − maxPriorityFeePerGas` (which is 2× base). There is a per-chain tip escalation step and floor, and each retry is a valid replacement bid (AUD-TX-018 if confirmed). Alert texts name knobs that actually work.
  - `MEV_MAX_PRIORITY_FEE_GWEI` is deleted; preflight flags it if the real `.env` still sets it.
  - New per-chain total gas-price ceiling (base + tip) for buys and routine sells, and a separate, higher one for anti-rug sells, so an emergency sell can still land in a spike block. Defaults and descriptions go in `.env.example`.
  - The fee ceiling also applies to approvals (D-31).
- **D-18 (AUD-TX-027; card-less with real alternatives, so a new card records this ruling): one gas basis, the chain `maxGasLimit`.** A buy's gas limit is capped at `ctx.chain.gas.maxGasLimit`; a buy whose estimate exceeds it is skipped with an alert. The strategies reserve sell gas at `maxGasLimit`, matching the entry gate (`preflight.ts checkEntryExitAffordability`). This settles AUD-TX-007's gas basis as STATE 23-05 required.

### Risk limits and settings

- **D-19 (empty-value rule, AC-31): empty = unset = documented default.** For every numeric risk, config, dashboard, exit and anti-rug key, `KEY=` with nothing after it behaves exactly like a missing key. The default applies and is shown in the preflight summary. Values like `abc`, `ten`, `10abc`, `NaN`, `Infinity` and out-of-range values fail boot through the one shared parser. This replaces anti-rug's "empty becomes 0" (AUD-ANTIRUG-017) and matches the existing `MAX_POSITION_SIZE` documentation. It is recorded in the env snapshot (`behavior:` commit).
- **D-20 (OD-25): align-one-parser, defaults unchanged.** One typed parser and one default per key, used by `riskManager`, config, preflight and the dashboard routes (AUD-DB-001, AUD-API-003). The dashboard asks the enforcing risk manager instead of re-parsing. Default values are not changed.
- **D-21 (OD-58): wei-lifecycle-and-chain-cap.**
  - Every stored amount is in wei.
  - Open positions are counted by exit lifecycle, which with D-23 means `pending` (failed-held included).
  - Daily loss is computed per position on cost basis: a partial sell is charged its share of cost, and buy gas is recorded and counted.
  - Totals are kept per currency, never ETH plus BNB.
  - Per-chain `<PREFIX>_MAX_CAPITAL` is enforced in `canSnipe` as a deployed-per-chain cap, as `.env.example` already documents ("Max ETH deployment"), and stays the daily-loss base.
  - The dashboard value and daily-loss gauge are fixed to match (AUD-API-016, -017).
  - Existing rows get a units migration. — **Reversibility:** one-way — a stored-data migration; proven on a real-DB copy (R9, AC-56..59).
- **D-22 (OD-46 + OD-53): fail-loud range checks.** Every exit and anti-rug numeric setting is range-checked at boot and the bot refuses to start on a bad value. 0 is rejected where it is meaningless, `GAS_MULTIPLIER` gets a ceiling, and durations are parsed strictly (no `60s` read as 60). Empty still means default (D-19). The dust threshold scales to the token's decimals, not a fixed 1000 raw units (AUD-EXIT-022).
- **D-23 (OD-64): status-lifecycle, the single meaning of "open".** A position the wallet still holds stays `trades.status = 'pending'`, including after a failed exit. `failed` is used only for buys that never landed. The exit failure is shown from `exit_state`. Risk limits, the dashboard position list, the open/closed label, Emergency Sell, Force Sell and resume then all see failed-held positions with no per-query union (AUD-API-001, ESC-PRE-04). Existing failed-held rows are migrated. — **Reversibility:** one-way — a stored-data migration; proven on a real-DB copy.

### Deliberate buy

- **D-24 (OD-26, the S0): the deliberate buy runs inside the main bot.** `scripts/deliberate-buy.ts` no longer signs and arms in its own short-lived process. The operator starts the main bot with a one-shot deliberate-buy instruction: chain, token and amount as command-line arguments, never stored in `.env` or config, so a later plain restart can never buy again. The bot takes its normal locks, boots, resumes and arms every open position, then shows the banner and asks for typed confirmation (D-26). It buys through `executeDeliberateBuy` under its own nonce lock and the D-12 intent row, and keeps monitoring. If the bot is already running, the operator stops it first; the machine-wide lock (D-07) refuses a second process. The old script becomes a thin launcher or is deleted (D-ROLLBACK: no second signing path stays). This satisfies AC-27 for AUD-BUY-001. Together with the AUD-ANTIRUG-025 fix, it lets AC-35 update the STATE.md rule "no deliberate buy until AUD-BUY-001 and AUD-ANTIRUG-025 are fixed". — **Reversibility:** costly — the operator's run command and runbook change; the script path goes away.
- **D-25 (OD-34): pin-nonce.** The deliberate public buy is sent on the private attempt's nonce, so a late private landing makes the public buy fail instead of buying twice. Re-reading "latest" through the bot's ethers provider is not enough (STATE 23-05: the 250 ms identical-request cache can miss the late landing).
- **D-26 (OD-69): guards-and-confirmation.** A deliberate buy runs the bot's buy guards: the risk gate (max position size, open positions, exposure, cooldown, daily loss), the circuit breaker and the pause. Before signing, the operator types a confirmation that replaces the 5-second Ctrl+C window. When a guard refuses, the operator may type a per-buy override naming that guard. The override is logged and applies to that one buy only; it is never a standing switch (AC-69).
- **D-27 (deliberate private leg floor): refuse on quote failure.** The private leg no longer sends `minOut = 0` when its quote fails (`src/bot.ts:527-543`, IN-03). It refuses with a clear message, the same rule as D-09. No `minOut = 0` transaction reaches the broadcaster anywhere (CAP-02, AC-28).

### Wave C: exit path

- **D-28 (OD-14; provisional on the LADYS/rug fork replay): bounded-routine-zero-antirug.** Every routine private sell (trailing, stop-loss, urgency, partial; V2 and V3) carries a floor from a fresh **sell quote for the held amount**, not the price probe, with the reason-aware slippage, rounded down and never above its quote (AC-36, AC-37). Anti-rug private sells keep `amountOutMin = 0`, the only path the ruling allows. If the replay shows the anti-rug private sell would not land as ruled, this returns to the operator before the fix (AC-54). Before BSC, Base or Arbitrum is enabled (where the "private" route is a plain sequencer submission), the anti-rug 0 must be revisited (deferred note).
- **D-29 (OD-35): arm-unbaselined.** An exit monitor whose first quote fails saves `exit_state` with no entry price and starts its interval. The first good quote sets the baseline, the urgency exit counts from the buy time, and an alert fires after N consecutive null quotes. The monitor is never left absent (AC-38).
- **D-30 (OD-36; provisional on UFV-09): decimals-aware probe.** The price probe reads decimals once and quotes a fixed small fraction of the held position, persisted with the entry. A 0 or non-finite baseline is rejected and re-probed, so stop-loss and trailing still fire (AC-39), and the urgency exit fires even on a null quote. Threshold equality keeps today's comparison.
- **D-31 (OD-37): approve-at-buy.** Right after a buy lands, the bot sends one approval for the received token balance, only to the router the position will sell through (from the stored DEX, D-37). It goes privately through `withNonceLock` under the fee ceiling (D-17). Any approval still needed at exit time (allowance missing or short) also goes private and capped (CAP-15, AC-41). The operator asked whether Permit2 or EIP-2612 `permit` could remove the approval. Neither does with the routers in use: Permit2 still needs one on-chain approve per token (Uniswap FAQ), and the V2 router has no swap-with-permit. Not deferred.
- **D-32 (OD-43): requote-after-approve,** for any exit-time approval that remains after D-31. The floor is computed from a fresh quote right before the swap.
- **D-33 (OD-38): harden.** Skip a poll tick while one is in flight; bound the quote with `withTimeout`; never `await` an alert before a money action; give the notifier (`axios.post`) a timeout; install the watchdog before any monitor.
- **D-34 (OD-39; AUD-EXIT-006 triaged first, then a fork check on a real taxed token): supporting-variant + refuse-taxed-v3.** Every V2 sell (private, partial, fallback) uses `swapExactTokensForETHSupportingFeeOnTransferTokens`. The bot refuses to buy taxed tokens on V3; Uniswap documents that fee-on-transfer tokens do not work with its V3 routers.
- **D-35 (OD-40): uniform-failed-held + V3 public fallback.** Every non-closing exit result (V3 with no fallback, unknown DEX, paused) goes through the balance-truth handling: it is saved as `exit_failed_held`, re-armed, and alerted truthfully. V3 gains a public fallback (`exactInputSingle` with a bounded floor).
- **D-36 (OD-42): crash-safe-records, all of it in Phase 24** (the SPEC applies each ruling to all the code it covers, so the card's "tier part now, rest in Phase 29" split does not apply). Tier completion and sell rows are saved from chain truth (tx hash, receipt) before slow steps; teardown runs in one transaction; the balance is re-checked after a few blocks before teardown.
- **D-37 (OD-44): stored-dex.** Resume and dashboard sells use the stored `dex_name` and alert loudly when it is missing or not configured. The R9 real-DB check reports whether any existing row lacks `dex_name`; if any does, that comes back to the operator before the fix.

### Anti-rug and WebSocket

- **D-38 (OD-11, fixed by CAP-13): single-owner.** One per-chain connection owner alone creates, health-checks, reconnects (with backoff, an `error` listener, and backfill from the last live block) and destroys the WebSocket provider. DEX listeners and anti-rug register as subscribers and are re-attached after every reconnect. After N forced reconnects each chain has exactly one live provider, and listener counts match the Phase 23 baseline (AC-42). This also fixes AUD-ANTIRUG-025 (re-arm goes through the owner, with no un-awaited `off()`/`on()` of the same filter), AUD-ANTIRUG-002 and AUD-BUY-008.
- **D-39 (OD-51, fixed by CAP-12): stop-keeps-antirug.** Dashboard Stop pauses only the chain's DEX subscribers; anti-rug keeps monitoring every held position. The AUD-API-002 mirror fixture is replaced by the real dashboard Start path and removed from the source-text gate allow list (AC-44).
- **D-40 (OD-47; provisional on UFV-06): dedupe-retry-count-per-position.** One in-flight anti-rug action per position. An unsafe verdict stays pending and is retried each block, within a bound, until a successful exit or a genuine close (AUD-ANTIRUG-004). The circuit breaker counts once per position per rug event, not per matching log (AUD-ANTIRUG-003). AUD-ANTIRUG-021 (LP Transfer `to` used as the withdrawal destination) is fixed under this card if triage confirms it.
- **D-41 (OD-48): exit-if-held after a fresh live re-read.** A backfill that finds an unsafe verdict for a still-held position re-reads live state and exits only if it is still unsafe. A rug log emitted while the socket was down is acted on exactly once after reconnect (AC-43). The backfill window is measured from the last live block (`last_seen_block` advanced from the live stream), and already-handled windows are not replayed. One shared chunked `eth_getLogs` range helper is used by the anti-rug HTTP poller (AUD-ANTIRUG-018) and the DEX HTTP poller (AUD-BUY-036), sized to provider log-range limits (Alchemy free tier: 10 blocks, per the 23-10 fixture).
- **D-42 (OD-49; candidates AUD-ANTIRUG-006, -019, -020 triaged first): fix-units-drop-signal2-v3.** V3 signal 3 becomes a real sell-impact quote in one unit; V3 signal 2 (lock suppression) is dropped, documented as "V3 has no lock suppression"; a Collect is matched to its Burn's owner and range; repeated Burns cannot extend the grace window past a bound from the first Burn. If the fork replay shows locked V3 positions are common among the bot's targets, this returns to the operator (D-49).
- **D-43 (OD-50): persist-and-alert.** A circuit-breaker trip and its trigger events are persisted and restored at boot; only the dashboard reset clears them; a Telegram alert fires at boot for every chain that starts tripped. — **Reversibility:** one-way — a schema addition.
- **D-44 (OD-52): monitor-all-alert.** When the boot allowlist check fails because of an RPC failure (a genuinely bad entry with no code already exits the process, `src/anti-rug/allowlist.ts:135-148`), every resumed and new position on that chain is monitored with the merged list, a Telegram alert fires, and the check is retried in the background. The rest of AUD-ANTIRUG-008 is fixed under this card: "connected" is shown only when a rug-log subscription actually exists, the reconnect-failure and >60 s alerts can fire, and skipped registrations alert.
- **D-45 (OD-67): persisted-evidence.** Every anti-rug dry-run detection is recorded on the server with its signals and later outcome; the dashboard review panel loads that record; placeholder charts and the dead filter are removed; the panel no longer tells the operator when to flip `<PREFIX>_ANTIRUG_LIVE_EXECUTE`. That flip is decided by OD-19 at Phase 32. — **Reversibility:** one-way — a schema addition.

### Dashboard controls

- **D-46 (OD-29): stop-means-no-new-buys.** Every buy entry point (WS listeners, HTTP pollers, Telegram alpha routing for that chain) checks the chain's stopped state; Stop clears the pollers; Start can be pressed twice safely. Anti-rug is unaffected (D-39).
- **D-47 (OD-41): operator-reason.** Dashboard sells carry their own reason that bypasses the routine retry pause (still under the sell lock and nonce lock), and the real reason is reported whenever a sell does not run. Decided with the ESC-PRE-04 selection fix (D-23).
- **D-48 (OD-65 + manual sell settings): job-pause-first.** Emergency Sell All first sets the global pause, then runs one background job with an id. A second request returns the running job (idempotent). The job has a wall-clock budget per position and reports per-position progress and reasons. **Sell settings:** Emergency Sell All uses anti-rug speed (one attempt, anti-rug gas multiplier and the anti-rug total ceiling from D-17) with a bounded floor at `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` (15%), never 0 (OD-14 allows 0 only for anti-rug). A single dashboard sell uses routine settings.

### Process, leftovers, card-less calls

- **D-49 (fork-dependent rulings): stand unless contradicted.** D-14's V3 depth check (UFV-07), D-28 (OD-14 replay), D-30 (UFV-09), D-34 (taxed-token fork check), D-40 (UFV-06), D-42 (V3 lock prevalence) and AUD-BUY-033 (UFV-08) stand when the fork result agrees with their premise. Any result that contradicts a ruling's premise is re-surfaced to the operator before that fix lands (AC-54 extended to all of them). The fork run (R8) precedes all of these fixes. Operator prerequisite: a mainnet RPC URL with **archive access** (needed for pinned blocks, AC-53), supplied as the shell-only `ETH_FORK_RPC_URL`.
- **D-50 (OD-57): redact-only at the two sites, in Phase 24.** AUD-DB-009 (the bot token in logs via `err.config.url` on a failed alert) and AUD-DB-010 (the RPC URL and its key in the preflight fatal log and Telegram message) are fixed at their sites before the R10 operator step, covering every encoding in AC-66/AC-67. Logger-level redaction, the log check and key rotation stay in Phase 29 (operator chose this over the recommended logger-level redaction now). Other sibling sites, including AUD-TX-014 (bloXroute header, BSC only), may still log secrets until Phase 29.
- **D-51 (group H, the DB probe temp copy; registered as a new finding, with real alternatives, so a new card records this ruling): the copy lives beside the database.** `readSchemaFactsNoTouch` (`src/utils/dbPath.ts:176-200`) copies into a probe folder in the database's own directory instead of `os.tmpdir()`. Any leftover probe folder is removed at every start, before the probe. The OS temp folder holds no probe file after return, throw, or force-kill and restart (AC-65). The live `bot.db`, `-wal` and `-shm` are still only read.
- **D-52 (card-less, "one obvious fix", cite the finding ID only; AC-47 applies if an executor finds real alternatives):**
  - AUD-ANTIRUG-025: re-arm through the OD-11 owner (D-38). Lands with or before AUD-BUY-001's fix.
  - AUD-API-008: parse the Host inside a try; answer a malformed upgrade with 400 and close the socket.
  - AUD-BUY-007: delete `tokenSafety.simulateSell` and `maybeApproveForChain` and every import (CAP-16, AC-34). The same commit removes the `src/utils/tokenSafety.ts` census exception row and lowers the floor to 22, citing AUD-BUY-007 (AC-63).
  - AUD-BUY-025, AUD-EXIT-009: closed by D-04 (cite OD-54).
  - AUD-BUY-033: add `refundETH()` to the same SwapRouter02 multicall as `exactInputSingle` (Uniswap's standard pattern); proven by UFV-08 on the fork.
  - AUD-BUY-036: the shared chunked range helper (D-41).
  - AUD-BUY-038: await the exit-monitor resume before starting the anti-rug resume.
  - AUD-TX-028: build HTTP providers with a static network (ethers `staticNetwork`), so one stalled `eth_chainId` cannot stall every call.
  - AUD-TX-029: log and alert "attempt budget exhausted" correctly instead of `mev.escalation.ceiling`.
  - AUD-TX-030: the Flashbots legacy-fee branch sends the helper's clamped fee.
- **D-53 (OD-9 and OD-10, for later phases):** OD-9 is **delete-after-audit**: `raceTelemetry.ts` and its test are deleted in the Phase 25 dead-code wave, unless the Phase 32 OD-19 discussion wants it rebuilt. OD-10 is **honor-after-redaction**. Because D-50 puts logger-level redaction in Phase 29, honouring `LOG_LEVEL` from `.env` moves from Phase 25 to Phase 29, right after its logger redaction. Phase 24 records this roadmap edit: the `LOG_LEVEL` part of CLEAN-04 and Phase 25 success criterion 1 move to Phase 29.

### Rulings after research (plan-phase, 2026-11-13)

Research (`24-RESEARCH.md` corrections C3 and C6, Open Questions 1–3) found two premises that needed the operator. Both were put to the operator in plain language during `/gsd-plan-phase 24` and ruled as below.

- **D-54 (preflight writes the live database; new finding with real alternatives, so a new card records this ruling): make preflight not write.** `npm run preflight` imports `src/preflight.ts`, which imports `src/utils/db.ts`. At import that opens `data/bot.db` read-write, sets the WAL pragmas and runs `migrateSchema`, which writes `user_version` every time (`src/utils/dbSchema.ts:216`). Evidence: the Phase 23 UAT test 1 "read-only preflight" (2026-11-13 00:10) added a page-1 frame to the live `data/bot.db-wal`. All six tables were unchanged, checked on file copies against the SAFE-01 backup. Phase 24 registers this as a new finding with a new card recording this ruling, and fixes it before the R10 operator step. Preflight must open the live database without any write (no pragma write, no `user_version` write, no migration). It reports a pending schema upgrade instead of applying it. The live database is upgraded only by a deliberate, separate step that takes a fresh backup first, never as a side effect of a check. R10 is then a true read-only check. — **Reversibility:** costly — the operator's preflight command changes meaning, and a new upgrade step joins the runbook.
- **D-55 (no V3 rug sample for the OD-14 replay): capture a V3 rug first.** `test/fork/fixtures/rugs/eth-v3-CANDIDATE.json` has null token, pool and fork block, and only `eth-v2-horse.json` is filled. Before the OD-14 replay, a task finds a real Uniswap V3 liquidity-removal rug on mainnet and records it as a fixture. The replay then covers the V2 HORSE rug, the V3 rug and the LADYS position. If no usable V3 rug can be found, a plain-language gap notice goes to the operator before the D-28 fix lands (the D-49 rule). Any step that needs the archive RPC URL (`ETH_FORK_RPC_URL`, shell only, holds an API key) is run by the operator in their own shell, never by an agent.
- **D-56 (R2 proof mechanism; SPEC amended 2026-11-13): prove each fix at its own commit.** The operator rejected the first plan set (64 plans) as far too much machinery for bugs already known to exist, and changed R2. The proof script reverses only that finding's fix changes in `src/` (and `scripts/` or `dashboard/` where the fix lives) at the finding's own last fix commit. The test fails on its labelled correct-behavior assertion there. At the fix commit as committed, it passes. The full railed suite at the wave-gate head shows every fix still holds. A finding with several fix commits keeps them consecutive. The independent per-wave re-run (AC-15) is unchanged. This replaces "revert on the wave-gate tree", so later commits no longer have to keep earlier fixes revertible. There are no ordering constraints for revertibility, no three-way-merge revert, and no revert check after every commit. The constraint that a converted test reaches its assertion through code that already exists at the fix's parent stays: it is still what makes the RED run fail on the label and not on an import error. Amended text: SPEC R2 target, AC-11, AC-14.
- **D-57 (operator, 2026-11-13; resolves the D-05 / D-02 conflict found in the plan check): anti-rug takes over a ceiling-stuck public nonce.** When an anti-rug sell is queued behind a public transaction that D-05 keeps holding because the fee ceiling blocks a valid replacement, the bot signs the anti-rug sell on that stuck nonce, bidding at least 12.5% above the stuck transaction's fees and within the anti-rug gas ceiling. That replaces the stuck transaction, which then never happens: a stuck deliberate public buy, approval or fallback sell is cancelled by the takeover. If the stuck transaction is the approval this same sell needs, that approval is re-sent on the stuck nonce at the anti-rug fee first, and the sell follows on the next nonce. D-05 otherwise stands. This keeps D-02 / AC-24: an anti-rug sell never waits behind a buy. — **Reversibility:** costly — a confirmed deliberate public buy or a routine transaction can be cancelled by an anti-rug takeover.
- **D-58 (operator, 2026-11-13; extends D-57 after the second plan check): the takeover covers Emergency Sell All and any settling public transaction.** (a) An Emergency Sell All sell gets the same nonce takeover as an anti-rug sell. (b) The takeover no longer waits for the fee ceiling: as soon as an anti-rug or Emergency Sell All sell is queued behind a public buy, approval or fallback sell that is still settling, it takes that transaction's nonce, bidding at least 12.5% above the stuck transaction's fees and within the anti-rug gas ceiling; the settle reacts to the queued sell on every wait, not only once the ceiling blocks a replacement. The taken-over transaction is cancelled and never happens. A transaction that is itself an anti-rug or Emergency Sell All sell is never taken over, which keeps arrival order (AC-24). D-57's same-token-approval rule, outcome handling and alerts apply unchanged. — **Reversibility:** costly — a public transaction that would have landed shortly can be cancelled by an anti-rug or emergency sell.
- **Plan shape (operator, 2026-11-13):** few large plans grouped by subsystem or work area. The planner decides the number and the boundaries. Risk is isolated at commit level: one `behavior:` commit per fix. A plan is not split to fit a per-plan token estimate. Executors have a 1M-token window, and an interrupted executor resumes from its last commit.
- **Open Question 3 (existing open positions under D-30), informational, no ruling needed:** on 2026-11-13 a file copy of the live database holds 2 trades, both `sold`, and 0 `exit_state` rows, so no open position needs D-30 re-baselining today. The R9 real-DB check still reports any open position at fix time; if one exists, it is re-baselined as an unbaselined monitor (D-29) with an alert that its stop-loss history resets.

### Traceability edits this phase must make (SPEC in-scope list)
- ROADMAP: Phase 25 criterion 6 no longer lists UFV-01..09, and each UFV owner reads Phase 24 (AC-55). The `LOG_LEVEL` / OD-10 item moves from Phase 25 (criterion 1, Wave 3, Operator decisions) to Phase 29 (D-53).
- REQUIREMENTS: the CLEAN-04 `LOG_LEVEL` clause maps to Phase 29 (D-53).
- STATE.md: the deliberate-buy interim rule is updated once AUD-BUY-001 and AUD-ANTIRUG-025 are `fixed` with R2 proofs (AC-35); D-24 changes how a deliberate buy is run.
- New cards are created and recorded as ruled for AUD-TX-026 (D-07), AUD-TX-027 (D-18), group H (D-51) and the preflight database write (D-54).
- Every ruled card file and OPERATOR-DECISIONS.md record its ruling before its wave (AC-45).

### Claude's Discretion
The operator was told these go to the planner's judgment. They were not discussed as choices, so nothing here is an operator decision.
- **Wave layout.** (Plan count and boundaries: see "Plan shape" under Rulings after research; the operator wants few large plans and leaves the number to the planner.) Start from ROADMAP Waves A (nonce/containment), B (buy), C (exit/anti-rug) and D (CAP-17 sweep). Place the population file, register check, revert-proof script, candidate triage (R3, before any fix touching a candidate), group-H registration, and the fork run (R8, before every D-49 fix) where the SPEC's ordering rules require. The AUD-DB-009/010 fix (D-50) lands before the R10 preflight step. Every card is ruled-and-recorded before its wave. Operator preference: few large waves, with risk isolated at plan and commit level.
- **Schema versions.** The rulings add several stored-data changes: intent row (D-12), DB owner (D-08), status lifecycle (D-23), wei units (D-21), breaker persistence (D-43), dry-run evidence (D-45). They may be split across versions 8, 9 and so on, so each finding's fix stays separately revertible for the R2 proof. Each version is proven on a real-DB copy (R9) and refused by an older build.
- **Bounds and defaults.** The lock-wait bound, the anti-rug retry bound, N failed quotes before the D-29 alert, the confirmation depth, the per-chain tip step and floor, the per-chain total gas ceilings, the backfill rescan depth and the chunk size. Size them from research (for example, the lock-wait bound from attempts × confirm window). Every new key goes in `.env.example` with a default and a one-line description (AC-62, D-ENV-EXAMPLE).
- **Mechanics.** Revert-proof script details, the population file format, and which agent type does each wave's independent re-run (any agent that wrote none of that wave's fixes, in a clean checkout, AC-15). The exact machine-wide lock path per OS (D-07). The deliberate-buy argument syntax (D-24). The name of the Telegram mode key (D-10).

### Rulings after the fork run
- **D-59 (OD-14; fork re-ruling, 2026-11-15):** Operator's words: "1". Fork fact: after the real HORSE removal (the pair held 1 wei ETH, sell quote 0) and after each of the three captured V3 rug removals (AGI, DECIST, KEK; zero liquidity left) the anti-rug sell at amountOutMin 0 reverted (HORSE: TransferHelper: TRANSFER_FROM_FAILED; V3: no reason string), and on HORSE the floored and the plain sells reverted the same way; the LADYS routine floored sell (fresh-quote floor, rounded down) executed. The reply selects option 1 as presented to the operator: "Keep D-28 as written (recommended)."
- **D-60 (OD-36; fork re-ruling, 2026-11-15):** Operator's words: "1". Fork fact: on the three real tokens the fork could test, all 18-decimal (LADYS and BOBO on V2, PEPE on V3), today's fixed 10^16 raw-unit probe tracked the real price after scripted 25 % and 50 % drops to within 0.005 percentage points (largest gap LADYS 0.499607 vs real 0.49956 at the 50 % drop; BOBO 0 at both; PEPE -0.000001 and -0.000002), with no saturation and no coarse quotes; no captured fixture is a low-decimal token, so the decimals case was not tested. The reply selects option 1 as presented to the operator: "Keep D-30 as written (recommended)."

### Rulings on test runs
- **D-61 (test-run economy; operator, 2026-11-16, between plans 24-06 and 24-07):** Fact: plan 24-05 ran the full realpath suite about 20 times (8 agents, about 6 h). The orchestrator asked "Which test runs should be cut from 24-07 onward?" and the operator selected all four options. The option labels and descriptions were the orchestrator's, quoted here verbatim:
  1. "My duplicate post-plan gate" — "Stop re-running the full suite after a plan when the executor just ran the identical full gate and only docs or comments changed since. I'd check its recorded result instead. Saves about 10 minutes per plan and loses nothing."
  2. "Re-verify runs in briefs" — "Continuation agents trust the gate results already recorded at the current commit instead of re-running suites at start-up. They re-run only if the code changed since. Loses nothing."
  3. "Flip gate per task, not per commit" — "After each fix commit, run only that bug's tests and the tests covering the changed code. Run the full real-path flip check once per task. Cuts about 18 runs per plan to about 5. Trade-off: if a fix secretly fixes a different bug, it's found a few commits later, and the protocol's 'redo the latest commit' repair no longer reaches it. A follow-up commit would have to name that bug instead, which changes the proof rule."
  4. "Author proof only once" — "The executor runs each bug's revert proof once, and the batch-closing plans (24-08, 24-15, 24-20) don't re-run every proof independently. Saves the re-runs later. Trade-off: loses the independent re-check that spec AC-15 requires, so AC-15 would need your ruling."

  Options 1 and 2 change only orchestrator behavior. Options 3 and 4 amend, from 24-07 on:
  - **SPEC AC-15 (R2), its independent re-run.** The author's proof record is the one that counts: written once by `revert-proof.ts` in a fresh worktree at the finding's own last fix commit, and committed. The wave gate no longer re-runs every proof. Its fresh agent validates every committed record of its wave (`revert-proof.ts --validate` and `check.ts --stage phase24`) and re-runs a proof only when its record is missing or does not validate. The gate's other steps stay: the full railed suite at the gate head (AC-11), the census floor ratchet and the register promotion. This option 4 ruling is the operator's answer to "AC-15 would need your ruling".
  - **24-FIX-PROTOCOL.md section 3 step 6 (the AC-06 flip gate).** After each fix commit only the finding's own test files and the tests that pin the changed code run. The flip gate runs once per task, after the task's last fix commit, over every `Fixes:` trailer of the task (`check-knownbug-flips.ts --head --since <task base sha>`). The HEAD redo still applies when the commit that flipped the other finding is HEAD. Otherwise the late-flip rule below applies.
  - **Section 3 steps 5 and 7, and section 10 (who writes and commits proof records).** The author writes each finding's record once, right after its last fix commit (`proofs/wave-<W>/<ID>.json`), validates it, and commits it alone in a `docs(24-NN)` commit after the fix commit. A containment commit's record works the same way (`proofs/wave-<W>/pinned-<short sha>.json`). The wave gate validates the records and no longer writes them, except as a re-run for a missing or invalid record.
  - **The late-flip proof rule (option 3's "changes the proof rule").** When the commit X whose code fixed finding B is no longer HEAD, a follow-up commit F converts B's test, records B, and carries `Fixes: B` plus one `Fix-code-in: <full sha of X>` trailer line per code commit. X must be a non-merge commit in `<frozen_at_sha>..F` that changes `src/`, `scripts/` or `dashboard/`, and must not be F or another of B's fix commits. B's proof reverses B's own fix diff (often empty) and then each named code commit's diff (`X^..X`, newest first) at L, B's last `Fixes:` commit. The tests run as committed at L, RED twice and GREEN twice, as today. A reversal that does not apply cleanly at L fails the proof, with no fallback. B's own `Fixes:` commits stay consecutive. The named code commit is the one stated exception to AC-14's "consecutive" rule. This replaces the old protocol sentence that a follow-up commit naming B "could never fail RED".

### Rulings mid-phase
- **D-62 (OD-11; owner of the new S1 AUD-ANTIRUG-026; operator, 2026-11-16, during plan 24-07):** Fact: the 24-07 executor registered AUD-ANTIRUG-026 (S1, STRAND; ESC-ANTIRUG-05; RED test committed in f231b3f) under D-STOP-THE-LINE: after a WebSocket reconnect the anti-rug heartbeat pings a socket that is still CONNECTING 30 s later, the ws library throws inside the timer callback, and the uncaught exception ends the process. The orchestrator asked "New S1 AUD-ANTIRUG-026 (the anti-rug heartbeat pings a WebSocket that hasn't finished opening; the throw kills the bot and strands every open position). Who fixes it?" and the operator selected "Own fix now in 24-07 (Recommended)": "Registers it in Phase 24 (card OD-11, ruling D-38, wave A) and fixes it in its own commit before Task 3: the heartbeat never pings a socket that isn't open. It gets its own proof, and its failing test is already committed. The rest of the WebSocket owner work keeps that rule. Money: the crash is closed before any other reconnect work lands; trading behavior doesn't change." The question, the option label and its description were the orchestrator's, quoted verbatim; the "(Recommended)" label is the orchestrator's recommendation, not the operator's. So AUD-ANTIRUG-026 is a Phase 24 population addition (wave A, card OD-11, ruling D-38), fixed by 24-07 in its own `behavior(24-07)` commit before Task 3, and Task 4's WebSocket owner keeps the rule that the heartbeat pings only an open socket. Recorded in ESC-ANTIRUG-05 and `.planning/audit/reviews/HEARTBEAT-REVIEW-01.json`.
- **D-63 (OD-6; amends D-01; operator, 2026-11-16, during plan 24-07):** Fact: D-01's process-level net (24-06, `src/bot.ts` `onUnhandledRejection`) covers only `unhandledRejection`; a throw from a timer or event-handler callback, such as AUD-ANTIRUG-026's, is an `uncaughtException`, which still ends the process with no alert. The orchestrator asked "The 24-06 safety net alerts 'positions UNMONITORED' and shuts down cleanly only for rejected promises. A thrown error in a timer or event handler, like AUD-ANTIRUG-026, still kills the bot silently. Should the same alert-and-shutdown also cover uncaught exceptions?" and the operator selected "Yes, cover them too (Recommended)": "Widens ruling D-01: an uncaught exception also alerts that positions are UNMONITORED with the restart instruction, then runs the same one-time controlled shutdown, instead of the process just dying. It lands in 24-07 as its own small commit with a test. Every crash-class test still has to pass with this net removed, so fixes stay at the source. Money: if any missed throw ever kills the bot, you're told right away instead of finding out later." The question, the option label and its description were the orchestrator's, quoted verbatim; the "(Recommended)" label is the orchestrator's recommendation, not the operator's. D-01 is amended accordingly: the process-level net covers `uncaughtException` as well as `unhandledRejection`, with the same one-time shutdown state, the same UNMONITORED alert with the restart command (`npm start`), the same controlled shutdown and the same coverage window; the bot never resumes normal operation after an uncaught exception (Node's guidance); AC-19 is unchanged (every crash-class finding passes its real-path test with the net removed). It lands in 24-07 as one containment commit (`behavior(24-07)`, no `Fixes:` trailer, `Pinned-by:` its test) with its own pinned proof.
- **D-64 (rail test scrub coverage; operator, 2026-11-16, during plan 24-09):** Fact: `test/unit/rails/envSentinel.test.ts` "scrub coverage (D-02)" finds the settings the rails must wipe by scanning `src/` and `scripts/` for literal `process.env.KEY` reads and asserts `keys.size > 40`; plan 24-09 moves those reads into the one shared parser (`src/utils/envNumber.ts`, `readEnvNumber`/`readChainEnvNumber`), so the literal count fell 61 -> 47 (after Task 3) -> 39 (with the Task 4 fix) and the rail test failed, while the rails themselves (`test/rails/core.cjs` deletes every non-essential key) were unchanged. The 24-09 executor stopped (a rail-file change is a STOP). The orchestrator asked the operator and the operator selected "Teach it the parser (Recommended)": "The rail test also counts every setting listed in the shared parser's tables, so all the moved settings are checked again and the count goes well above 40. One edit to the rail test, in its own commit with its own test. The rail check gets stronger, not weaker. Money: no effect on trading; test runs stay sealed off from real settings." The option label and its description were the orchestrator's, quoted verbatim; the "(Recommended)" label is the orchestrator's recommendation, not the operator's. This authorizes exactly one rail-file edit: the scrub-coverage key set becomes the union of the literal-read scan and every setting name in the shared parser's tables (read from the parser module's source text, found by a directory walk), with the > 40 threshold and every other assertion unchanged, plus a self-check that fails if a parser-table key is missing from the set or the table read finds no keys, in its own commit before the AUD-EXIT-016 fix. Any other rail or rail allow-list change is still a STOP. Recorded in `.planning/audit/reviews/ENVSENTINEL-REVIEW-01.json`.
- **D-65 (OD-42; AUD-EXIT-017's claim `sold-position-resumed-as-failed`; operator, 2026-11-16, during plan 24-09):** Fact: plan 24-09 Task 6 (AUD-DB-003, D-23, schema 9) closes a landed position whose balance is zero at resume as `sold` with one zero-proceeds placeholder sell row (`close_kind 'zero-balance'`, no transaction hash) and an alert, which made AUD-EXIT-017's claim `sold-position-resumed-as-failed` (S2, wave C, card OD-42, D-36, owned by 24-17; `correct` was only "the position reads sold") read "looks fixed", although after a crash right after the bot's own sell landed the sale's proceeds are still not recorded, the alert says the tokens left outside the bot, daily loss counts the whole cost and P&L is wrong; its other two claims still reproduce. The 24-09 executor stopped. The orchestrator asked the operator and the operator selected "Stricter test (Recommended)": "Option A. The test's 'correct' becomes: reads 'sold' AND the landed sale is recorded from the chain with its transaction hash and real proceeds, not a zero-proceeds placeholder. That's stricter than today's wording, so it keeps failing honestly until 24-17 fixes it. It's one test-only commit before the Task 6 fix, recorded as D-65. Money: no trading change; the crash case under-records proceeds until 24-17, and the test keeps showing that." The option label and its description were the orchestrator's, quoted verbatim; the "(Recommended)" label is the orchestrator's recommendation, not the operator's. This authorizes exactly one test-only edit, in its own `test(24-09)` commit before the AUD-DB-003 fix: the claim keeps its name and its knownBug-first place, its `correct` becomes "the position reads `sold` AND a sell row carries the landed sell's transaction hash and its real on-chain proceeds", and every other AUD-EXIT-017 claim stays byte-identical. AUD-EXIT-017 stays confirmed, S2, OD-42, owned by 24-17. Recorded in `.planning/audit/reviews/EXIT017-REVIEW-01.json`.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase contract
- `.planning/phases/24-capital-safety-fixes/24-SPEC.md` — Locked requirements (13), AC-01..AC-75, frozen 107-entry population table. MUST read before planning.
- `.planning/ROADMAP.md` §"Phase 24" — goal, Waves A–D, conventions, research flag; §"Phase 25" (criterion 6 UFV move, OD-10 move per D-53); §"Phase 29" (receives OD-10 / LOG_LEVEL, OD-57 logger redaction and rotation)
- `.planning/REQUIREMENTS.md` §Capital-Safety Fixes (CAP-01..CAP-18); CLEAN-04 (D-53)

### Decision cards and register
- `.planning/audit/decisions/OD-<n>.json` — the 45 in-scope cards plus OD-9 and OD-10; each card's options, risk text and findings. Rulings are in D-01..D-53 above.
- `.planning/audit/OPERATOR-DECISIONS.md` — the rendered cards; rulings are recorded here too
- `.planning/audit/findings/AUD-*.json` — per-finding evidence, sibling sites and status (the entries in the SPEC population table)
- `.planning/audit/AUDIT-FINDINGS.md` — the rendered register
- `.planning/audit/PROTOCOL.md` — register rules
- `.planning/audit/tools/check.ts` — the register checker; the Phase 24 register check (R1) extends it
- `.planning/audit/escalations/` — ESC-BUY-05 (AUD-BUY-033), ESC-API-01 (AUD-API-008), ESC-PRE-02 (AUD-BUY-025, AUD-EXIT-009), ESC-PRE-04 (AUD-API-001), ESC-CENSUS-01 (AUD-BUY-007), ESC-ANTIRUG-03/-04, ESC-SCRIPTS-01 (AUD-SCRIPTS-002, out of scope)
- `.planning/audit/reviews/TRIAGE-REVIEW-01.json` — operator acknowledgement of the 44 S0/S1 and the deliberate-buy interim rule (D1)
- `.planning/audit/inputs/unrun-fork-verifications.json` — UFV-01..09 (owner moves to Phase 24)

### Prior phase decisions (binding conventions)
- `.planning/phases/23-test-safety-net-harness-triage-characterization/23-CONTEXT.md` — knownBug proof rule (D-07/D-08), one file per root cause (D-10), recording format and commit check (D-12..D-18), census (D-20), register enforcement (D-21)
- `.planning/phases/22-safety-rails-audit/22-CONTEXT.md` — rails, `spawnRailedChild`, escalation tiers, Node 22.16.0 by absolute path (D-21)
- `.planning/phases/22-safety-rails-audit/22-SECURITY.md` — the DB-probe temp-copy issue (group H, D-51)
- `.planning/milestones/v6.17-phases/21-exit-engine-live-runtime-hardening/21-CONTEXT.md` — D-STOP-THE-LINE, D-ROLLBACK
- `.planning/milestones/v6.17-phases/21.2-calm-gas-sell-inclusion-exit-engine-robustness/21.2-CONTEXT.md` — D-NONCE-AUTHORITY-ALL, D-TEST-BOTH
- `.planning/STATE.md` §Blockers, §Operating Notes, §Decisions (Phase 23 entries 23-05, 23-10, 23-12, 23-17, 23-19, 23-22, 23-24, 23-32 carry Phase 24 hand-offs)

### Gates and harness
- `test/realpath/triage/` — the `knownBug` RED tests (one per root cause); `test/realpath/triage/fixtures/AUD-API-002-restart.ts` (replaced, D-39)
- `test/realpath/recordings/` — golden masters with `SUSPECT(...)` tags; `public-v2-buy.jsonl` re-recorded for AUD-BUY-016
- `scripts/check-signing-census.ts`, `scripts/signing-census-exceptions.json` — census and floor (AC-63/64)
- `scripts/check-commit-taxonomy.ts` — the `behavior:` citation gate
- `scripts/verify-prod-untouched.ts` — wraps every full run and the fork run
- `test/fork/setup.ts` — fork globalSetup (first real run, R8)

### External docs (from research during discussion)
- Uniswap v3 unsupported tokens — https://developers.uniswap.org/docs/protocols/v3/concepts/unsupported-tokens (fee-on-transfer not supported, D-34)
- Uniswap Permit2 overview — https://developers.uniswap.org/docs/protocols/permit2/overview (one approve per token still needed, D-31)
- GoPlus response details — https://docs.gopluslabs.io/reference/response-details (`lp_holders` `percent`, `is_locked` as `"1"`, D-14/D-15)
- Node.js async context tracking — https://nodejs.org/api/async_context.html (`AsyncLocalStorage`, D-02)
- Node.js `unhandledRejection` — https://nodejs.org/api/process.html#event-unhandledrejection (D-01)

### Do not rely on
- `.planning/codebase/*.md` — dated 2026-03-19 and badly stale (flagged in 23-CONTEXT). Read the code.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/utils/nonceAuthority.ts` `withNonceLock` (87 lines): a per-wallet promise chain with no owner tracking or bound. D-02/D-03/D-04/D-06 rebuild its internals and keep the call signature used at about 10 `src/` sites.
- `src/utils/processLock.ts` (`defaultLockDir()` at :81 uses `os.homedir()`): the mechanism stays; only the location changes (D-07).
- `src/exitEngine.ts:474-485` `computePublicMinOut` and `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` (default 15): the single slippage helper for D-09, D-27, D-28 and D-48 floors (moving to basis points).
- `src/utils/dbPath.ts:160-200` `isWalMode` / `readSchemaFactsNoTouch`: the probe to re-home (D-51).
- `src/utils/dbSchema.ts` `migrateSchema`, `CURRENT_SCHEMA_VERSION`: where schema 8+ lands; the Phase 22 newer-schema guard refuses older builds.
- `src/bot.ts` `executeDeliberateBuy` (:~500-760) and `recordAndArmDeliberateBuy` (:820-863): kept and invoked from the main bot under D-24.
- Phase 23 real-path harness (fake JSON-RPC node, fake relay, fake broadcaster, real SQLite migrations, fixed clock) and the `knownBug` claims, which turn into GREEN assertions without weakening (AC-68).

### Established Patterns
- `process.env.X || 'default'` in `src/riskManager.ts:28-32` and elsewhere: today `''` already means default for risk keys (D-19 makes it the rule everywhere).
- Anti-rug is dry-run by default (`<PREFIX>_ANTIRUG_LIVE_EXECUTE=false`): anti-rug exits are proven on the harness; the live flip is OD-19 at Phase 32.
- Per-chain defaults come from `src/chainRegistry.ts` templates (`defaultMinLiquidityThreshold`: eth 0.5, bsc 1.0, base/arb 0.1).
- `src/utils/safetyProviders/goplus.ts:24-25, 64-69` types `is_locked` as a number and never reads `percent` (D-14/D-15).
- `src/anti-rug/allowlist.ts:135-148`: a no-code entry already exits the process (D-44 premise).

### Integration Points
- `src/api/routes/chains.ts` (Stop/Start, D-39/D-46), the dashboard sell routes (D-47/D-48), the risk routes (D-20/D-21).
- `src/utils/mevStrategies/{flashbots,passthrough,bloxroute,reconciliation}.ts` (D-17, D-18, AUD-TX-030).
- `src/utils/provider.ts` (`staticNetwork`, AUD-TX-028; RPC timeouts, D-04).
- `src/utils/notifier.ts:80-84` (`axios.post` with no timeout, D-33; token redaction, D-50).
- `src/preflight.ts` (AUD-DB-010 redaction, the stale-key flag for `MEV_MAX_PRIORITY_FEE_GWEI`, new required keys).
- `.env.example` (D-ENV-EXAMPLE): new and changed keys for D-06, D-10, D-15, D-17, D-19..D-22; delete `MEV_MAX_PRIORITY_FEE_GWEI`; fix "empty = allow all".

</code_context>

<specifics>
## Specific Ideas

- The operator prefers the recommended, safer option at almost every card and accepted batch confirmations for single-compliant-option cards. Two exceptions: OD-57, where they chose the smaller two-site redaction over logger-level redaction now, and the resulting OD-10 move to Phase 29.
- On OD-37 the operator asked whether existing technology (Permit2, permits) could avoid the approval. The answer: the private relay the bot already uses fixes the leak, and Permit2 and EIP-2612 do not remove the per-token approval with these routers. Explain mechanisms by what they do (carried from Phase 22/23).
- Anything that comes back to the operator (D-49 contradictions, D-37 rows missing `dex_name`, AC-47 alternatives found on a "one obvious fix") is a plain-language notice with the facts, not a grading question (standing instruction 2026-11-11).

</specifics>

<deferred>
## Deferred Ideas

- **Automatic restart supervisor** after an OD-6 controlled shutdown, so positions are not unmonitored until the operator restarts (new capability; operator asked to note it). Candidate: Phase 32 live-readiness or a later ops phase.
- **V2 liquidity gate threshold:** the V2 check compares reserves with a hard-coded 1 native coin, not the configured per-chain `<PREFIX>_MIN_LIQUIDITY` (ETH configured 0.5; threshold row TH-BUY-09). Not a population finding; for the Phase 29 threshold review.
- **Minimum remaining LP-lock duration:** today any future unlock time passes the lock gate (a lock ending in minutes counts). Not part of AUD-BUY-028; for the Phase 29 threshold review.
- **Anti-rug 0 floor on non-ETH chains:** revisit D-28 before enabling BSC, Base or Arbitrum (deferred chain rollout, HONEY-04 / ANTIRUG-15).
- **Logger-level redaction, log audit and key rotation** (OD-57 remainder, including AUD-TX-014): Phase 29, followed by OD-10 `LOG_LEVEL` (D-53).

</deferred>

---

*Phase: 24-capital-safety-fixes*
*Context gathered: 2026-11-13*
