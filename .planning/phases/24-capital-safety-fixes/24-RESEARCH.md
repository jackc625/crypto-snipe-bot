# Phase 24: Capital-Safety Fixes - Research

**Researched:** 2026-11-13
**Domain:** Capital-safety remediation of a Node 22 / ethers v6 / better-sqlite3 MEV snipe bot: nonce authority, crash containment, write-ahead buy records, WebSocket ownership, exit floors, fork replay, and mechanical revert-proof
**Confidence:** HIGH for the code facts and mechanics (read this session); MEDIUM for library and protocol behavior (official docs and installed sources); LOW for the numeric defaults (sized by formula, marked [ASSUMED])

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Every card ruling below is the operator's choice in this discussion (2026-11-13), recorded in `24-DISCUSSION-LOG.md`. A ruling is applied to all the code the card covers. Each fix commit is a `behavior:` commit citing every finding it closes and the card ID (AC-48). A ruling marked **provisional** depends on the fork run; see D-49.

Card files are `.planning/audit/decisions/OD-<n>.json`. Each still reads `"status": "open"` and `"decided": null`. Recording these rulings in the cards (and OPERATOR-DECISIONS.md) before each card's wave is a plan task (AC-45: no fix commit before its card's ruling commit).

#### Wave A: nonce lock and crash containment

- **D-01 (OD-6, fixed by CAP-05): contain-plus-global.** Every un-awaited entry point gets its own fail-closed containment (startup, listener and arming paths escalate, not just log), plus a process-level `unhandledRejection` handler that alerts (D-ALERTS) and starts the existing controlled shutdown once. Each crash finding (AUD-ANTIRUG-002, AUD-API-008, AUD-TX-009, AUD-BUY-005) is fixed at its source and passes with the global handler removed (AC-19). The shutdown alert says positions are now unmonitored and gives the restart command. Automatic restart is deferred (see Deferred Ideas).
- **D-02 (OD-17): priority lane + throw on nested acquire + the buy escalation stops and is dropped.** Lock ownership is tracked per wallet. A nested acquire anywhere down an awaited call chain throws an error naming re-entrancy (CAP-10; research says Node `AsyncLocalStorage` is the standard tool). Anti-rug emergency sells are served from a priority lane inside the lock, in arrival order, ahead of every waiting routine op (AC-24, AC-70). A buy escalation holding the lock when an anti-rug sell arrives finishes its current attempt only until that attempt can no longer land (a Flashbots bundle is valid only for its target block). It then gives up, alerts, and releases the claim and reservation from D-13. The anti-rug sell is signed before any further buy attempt.
- **D-03 (OD-45): escalate-in-flight + short lock holds for sell escalations.** A routine sell escalation (stop-loss, trailing, urgency, partial) steps aside between attempts when an anti-rug sell waits: it releases after its current attempt can no longer land, the anti-rug sell goes first, then the routine sell continues with a re-read nonce. When anti-rug fires on the same token during an in-flight routine exit, that exit switches to anti-rug settings (one attempt, wider slippage, gas multiplier) instead of the anti-rug sell being refused (AUD-EXIT-014, AUD-ANTIRUG-004).
- **D-04 (OD-54): bounded-wait-reconcile.** Every `wait()` and every RPC and relay call has a timeout (`RPC_TIMEOUT_MS` wired to every provider and relay call). After a wait times out, the op checks the receipt and the nonce and keeps the lock until the nonce is confirmed used or replaced. `wait()` errors are classified, so a replacement receipt is used. A per-chain confirmation depth applies before teardown. This also closes AUD-BUY-025 and AUD-EXIT-009, whose commits cite OD-54.
- **D-05 (stuck public transaction, follows D-04): automatic replacement within the ceiling.** When a public transaction (fallback sell, approval, deliberate public buy) is still unmined at the wait bound, the bot resends on the same nonce with a higher fee, capped by the ruled ceiling (D-17), and alerts. If the ceiling blocks a valid replacement, it alerts and keeps the lock.
- **D-06 (lock waits): a timed-out waiter is removed.** A waiter that reaches the lock-wait bound fails clean with an alert (dotted `op`, remediation pointer), never proceeds without the lock, and is removed from the queue, so it never runs later after its caller gave up. This closes AUD-TX-003's "left queued" part. Wallet A's lock never delays wallet B (AC-23).
- **D-07 (AUD-TX-026 / CAP-18; card-less with real alternatives, so a new card records this ruling): the process lock is machine-wide, keyed by wallet.** The single-instance lock moves from the per-user home folder to one fixed machine-wide location, independent of OS user, `HOME`, `USERPROFILE` and working directory, and still keyed by wallet. A second process that cannot open it (for example another OS user without write access) is refused with a clear message: it fails closed, as today (NAC-07). The SQLite exclusive-lock mechanism, the STL-5 pin and the force-kill recovery (AC-26) are unchanged. The `src/utils/processLock.ts` header comment is corrected in the same change.
- **D-08 (OD-59; applies only if AUD-DB-015 is confirmed by triage): owner check.** The database records its owning wallet and the bot refuses to start with a different wallet. The existing database takes the configured wallet as owner at migration. — **Reversibility:** one-way — a schema migration; the Phase 22 newer-schema guard then refuses older builds.

#### Wave B: buy path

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

#### Risk limits and settings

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

#### Deliberate buy

- **D-24 (OD-26, the S0): the deliberate buy runs inside the main bot.** `scripts/deliberate-buy.ts` no longer signs and arms in its own short-lived process. The operator starts the main bot with a one-shot deliberate-buy instruction: chain, token and amount as command-line arguments, never stored in `.env` or config, so a later plain restart can never buy again. The bot takes its normal locks, boots, resumes and arms every open position, then shows the banner and asks for typed confirmation (D-26). It buys through `executeDeliberateBuy` under its own nonce lock and the D-12 intent row, and keeps monitoring. If the bot is already running, the operator stops it first; the machine-wide lock (D-07) refuses a second process. The old script becomes a thin launcher or is deleted (D-ROLLBACK: no second signing path stays). This satisfies AC-27 for AUD-BUY-001. Together with the AUD-ANTIRUG-025 fix, it lets AC-35 update the STATE.md rule "no deliberate buy until AUD-BUY-001 and AUD-ANTIRUG-025 are fixed". — **Reversibility:** costly — the operator's run command and runbook change; the script path goes away.
- **D-25 (OD-34): pin-nonce.** The deliberate public buy is sent on the private attempt's nonce, so a late private landing makes the public buy fail instead of buying twice. Re-reading "latest" through the bot's ethers provider is not enough (STATE 23-05: the 250 ms identical-request cache can miss the late landing).
- **D-26 (OD-69): guards-and-confirmation.** A deliberate buy runs the bot's buy guards: the risk gate (max position size, open positions, exposure, cooldown, daily loss), the circuit breaker and the pause. Before signing, the operator types a confirmation that replaces the 5-second Ctrl+C window. When a guard refuses, the operator may type a per-buy override naming that guard. The override is logged and applies to that one buy only; it is never a standing switch (AC-69).
- **D-27 (deliberate private leg floor): refuse on quote failure.** The private leg no longer sends `minOut = 0` when its quote fails (`src/bot.ts:527-543`, IN-03). It refuses with a clear message, the same rule as D-09. No `minOut = 0` transaction reaches the broadcaster anywhere (CAP-02, AC-28).

#### Wave C: exit path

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

#### Anti-rug and WebSocket

- **D-38 (OD-11, fixed by CAP-13): single-owner.** One per-chain connection owner alone creates, health-checks, reconnects (with backoff, an `error` listener, and backfill from the last live block) and destroys the WebSocket provider. DEX listeners and anti-rug register as subscribers and are re-attached after every reconnect. After N forced reconnects each chain has exactly one live provider, and listener counts match the Phase 23 baseline (AC-42). This also fixes AUD-ANTIRUG-025 (re-arm goes through the owner, with no un-awaited `off()`/`on()` of the same filter), AUD-ANTIRUG-002 and AUD-BUY-008.
- **D-39 (OD-51, fixed by CAP-12): stop-keeps-antirug.** Dashboard Stop pauses only the chain's DEX subscribers; anti-rug keeps monitoring every held position. The AUD-API-002 mirror fixture is replaced by the real dashboard Start path and removed from the source-text gate allow list (AC-44).
- **D-40 (OD-47; provisional on UFV-06): dedupe-retry-count-per-position.** One in-flight anti-rug action per position. An unsafe verdict stays pending and is retried each block, within a bound, until a successful exit or a genuine close (AUD-ANTIRUG-004). The circuit breaker counts once per position per rug event, not per matching log (AUD-ANTIRUG-003). AUD-ANTIRUG-021 (LP Transfer `to` used as the withdrawal destination) is fixed under this card if triage confirms it.
- **D-41 (OD-48): exit-if-held after a fresh live re-read.** A backfill that finds an unsafe verdict for a still-held position re-reads live state and exits only if it is still unsafe. A rug log emitted while the socket was down is acted on exactly once after reconnect (AC-43). The backfill window is measured from the last live block (`last_seen_block` advanced from the live stream), and already-handled windows are not replayed. One shared chunked `eth_getLogs` range helper is used by the anti-rug HTTP poller (AUD-ANTIRUG-018) and the DEX HTTP poller (AUD-BUY-036), sized to provider log-range limits (Alchemy free tier: 10 blocks, per the 23-10 fixture).
- **D-42 (OD-49; candidates AUD-ANTIRUG-006, -019, -020 triaged first): fix-units-drop-signal2-v3.** V3 signal 3 becomes a real sell-impact quote in one unit; V3 signal 2 (lock suppression) is dropped, documented as "V3 has no lock suppression"; a Collect is matched to its Burn's owner and range; repeated Burns cannot extend the grace window past a bound from the first Burn. If the fork replay shows locked V3 positions are common among the bot's targets, this returns to the operator (D-49).
- **D-43 (OD-50): persist-and-alert.** A circuit-breaker trip and its trigger events are persisted and restored at boot; only the dashboard reset clears them; a Telegram alert fires at boot for every chain that starts tripped. — **Reversibility:** one-way — a schema addition.
- **D-44 (OD-52): monitor-all-alert.** When the boot allowlist check fails because of an RPC failure (a genuinely bad entry with no code already exits the process, `src/anti-rug/allowlist.ts:135-148`), every resumed and new position on that chain is monitored with the merged list, a Telegram alert fires, and the check is retried in the background. The rest of AUD-ANTIRUG-008 is fixed under this card: "connected" is shown only when a rug-log subscription actually exists, the reconnect-failure and >60 s alerts can fire, and skipped registrations alert.
- **D-45 (OD-67): persisted-evidence.** Every anti-rug dry-run detection is recorded on the server with its signals and later outcome; the dashboard review panel loads that record; placeholder charts and the dead filter are removed; the panel no longer tells the operator when to flip `<PREFIX>_ANTIRUG_LIVE_EXECUTE`. That flip is decided by OD-19 at Phase 32. — **Reversibility:** one-way — a schema addition.

#### Dashboard controls

- **D-46 (OD-29): stop-means-no-new-buys.** Every buy entry point (WS listeners, HTTP pollers, Telegram alpha routing for that chain) checks the chain's stopped state; Stop clears the pollers; Start can be pressed twice safely. Anti-rug is unaffected (D-39).
- **D-47 (OD-41): operator-reason.** Dashboard sells carry their own reason that bypasses the routine retry pause (still under the sell lock and nonce lock), and the real reason is reported whenever a sell does not run. Decided with the ESC-PRE-04 selection fix (D-23).
- **D-48 (OD-65 + manual sell settings): job-pause-first.** Emergency Sell All first sets the global pause, then runs one background job with an id. A second request returns the running job (idempotent). The job has a wall-clock budget per position and reports per-position progress and reasons. **Sell settings:** Emergency Sell All uses anti-rug speed (one attempt, anti-rug gas multiplier and the anti-rug total ceiling from D-17) with a bounded floor at `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` (15%), never 0 (OD-14 allows 0 only for anti-rug). A single dashboard sell uses routine settings.

#### Process, leftovers, card-less calls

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

#### Traceability edits this phase must make (SPEC in-scope list)
- ROADMAP: Phase 25 criterion 6 no longer lists UFV-01..09, and each UFV owner reads Phase 24 (AC-55). The `LOG_LEVEL` / OD-10 item moves from Phase 25 (criterion 1, Wave 3, Operator decisions) to Phase 29 (D-53).
- REQUIREMENTS: the CLEAN-04 `LOG_LEVEL` clause maps to Phase 29 (D-53).
- STATE.md: the deliberate-buy interim rule is updated once AUD-BUY-001 and AUD-ANTIRUG-025 are `fixed` with R2 proofs (AC-35); D-24 changes how a deliberate buy is run.
- New cards are created and recorded as ruled for AUD-TX-026 (D-07), AUD-TX-027 (D-18) and group H (D-51).
- Every ruled card file and OPERATOR-DECISIONS.md record its ruling before its wave (AC-45).

### Claude's Discretion
The operator was told these go to the planner's judgment. They were not discussed as choices, so nothing here is an operator decision.
- **Wave layout.** Start from ROADMAP Waves A (nonce/containment), B (buy), C (exit/anti-rug) and D (CAP-17 sweep). Place the population file, register check, revert-proof script, candidate triage (R3, before any fix touching a candidate), group-H registration, and the fork run (R8, before every D-49 fix) where the SPEC's ordering rules require. The AUD-DB-009/010 fix (D-50) lands before the R10 preflight step. Every card is ruled-and-recorded before its wave. Operator preference: few large waves, with risk isolated at plan and commit level.
- **Schema versions.** The rulings add several stored-data changes: intent row (D-12), DB owner (D-08), status lifecycle (D-23), wei units (D-21), breaker persistence (D-43), dry-run evidence (D-45). They may be split across versions 8, 9 and so on, so each finding's fix stays separately revertible for the R2 proof. Each version is proven on a real-DB copy (R9) and refused by an older build.
- **Bounds and defaults.** The lock-wait bound, the anti-rug retry bound, N failed quotes before the D-29 alert, the confirmation depth, the per-chain tip step and floor, the per-chain total gas ceilings, the backfill rescan depth and the chunk size. Size them from research (for example, the lock-wait bound from attempts × confirm window). Every new key goes in `.env.example` with a default and a one-line description (AC-62, D-ENV-EXAMPLE).
- **Mechanics.** Revert-proof script details, the population file format, and which agent type does each wave's independent re-run (any agent that wrote none of that wave's fixes, in a clean checkout, AC-15). The exact machine-wide lock path per OS (D-07). The deliberate-buy argument syntax (D-24). The name of the Telegram mode key (D-10).

### Deferred Ideas (OUT OF SCOPE)

- **Automatic restart supervisor** after an OD-6 controlled shutdown, so positions are not unmonitored until the operator restarts (new capability; operator asked to note it). Candidate: Phase 32 live-readiness or a later ops phase.
- **V2 liquidity gate threshold:** the V2 check compares reserves with a hard-coded 1 native coin, not the configured per-chain `<PREFIX>_MIN_LIQUIDITY` (ETH configured 0.5; threshold row TH-BUY-09). Not a population finding; for the Phase 29 threshold review.
- **Minimum remaining LP-lock duration:** today any future unlock time passes the lock gate (a lock ending in minutes counts). Not part of AUD-BUY-028; for the Phase 29 threshold review.
- **Anti-rug 0 floor on non-ETH chains:** revisit D-28 before enabling BSC, Base or Arbitrum (deferred chain rollout, HONEY-04 / ANTIRUG-15).
- **Logger-level redaction, log audit and key rotation** (OD-57 remainder, including AUD-TX-014): Phase 29, followed by OD-10 `LOG_LEVEL` (D-53).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description (REQUIREMENTS.md) | Research Support |
|----|-------------------------------|------------------|
| CAP-01 | A landed buy is never recorded as failed; post-submit errors still arm exit and anti-rug (V2, V3) | Pattern 4 (intent row + chain-truth outcome), plan B3; BUY-002 test claims |
| CAP-02 | Quote failure or uncomputable slippage skips the buy; never `minOut = 0` (OD-15) | Pattern 9 (basis-point floor helper), plan B5; D-27 deliberate leg at `src/bot.ts:543` |
| CAP-03 | Private sells use the OD-14 minOut; 0 only where allowed | Pattern 9, plan C1; fork replay (Pattern 8) precedes it |
| CAP-04 | Two detection events for one token cannot both buy; atomic reservation before submission | Pattern 5 (sync claim + reserve, re-check in lock), plan B4 |
| CAP-05 | Per-handler containment + global `unhandledRejection` that alerts and shuts down once (OD-6) | Pattern 3 (shutdown once-guard), plan A3; Pitfall 2 (second-signal path forces exit) |
| CAP-06 | Invalid numeric env fails boot; one shared parser for risk, config, dashboard | Pattern 10 (shared parser), infra in W0, consumers in plan B1 |
| CAP-07 | Exit monitor without initial price retries with alert | D-29, plan C2; schema step for nullable `entry_price` |
| CAP-08 | Decimals-correct exit pricing; entry price 0 cannot disable stops | D-30, plan C2; UFV-09 first |
| CAP-09 | Telegram allowlist explicit AND/OR, empty denies (OD-16) | D-10 key `TELEGRAM_ALLOW_MODE`, plan B4; current code `src/telegramListener.ts:77-78` |
| CAP-10 | Re-entrant `withNonceLock` throws; bounded, alerted waits (OD-17) | Pattern 1 (ALS lock rebuild), plan A1 |
| CAP-11 | Anti-rug sell never blocked behind an in-flight buy escalation (OD-17) | Pattern 1 priority lane + Pattern 2 (preemption at "can no longer land"), plan A1 |
| CAP-12 | Dashboard Stop does not disarm anti-rug (OD-11/OD-51) | D-39 on top of the WS owner, plan C4 |
| CAP-13 | Single per-chain WS owner; reconnect re-arms every subscriber, no leaks (OD-11) | Pattern 6 (WS owner), moved to Wave A (plan A5) because BUY-001 needs ANTIRUG-025 |
| CAP-14 | Crash between submission and trade row cannot leave untracked position (OD-18) | Pattern 4, plan B3; `synchronous=FULL` only matters for OS crash (SQLite docs) |
| CAP-15 | Approvals fee-capped and private (or ruling records why not) | D-31/D-32, plan C1, after the fee model (B6) |
| CAP-16 | Delete `tokenSafety.simulateSell` and `maybeApproveForChain` | Plan B5; census floor 24 → 22 (two rows, both AUD-BUY-007) |
| CAP-17 | Every other confirmed S0/S1 fixed or escalated, none auto-deferred | Population→wave map (all 43 group-A entries assigned to A–C); Wave D is the closer |
| CAP-18 | Second process refused whatever OS user / HOME / USERPROFILE | Pattern 7 (machine-wide lock path), plan A4; ProgramData ACL verified |
</phase_requirements>

## Project Constraints (from CLAUDE.md and binding operator rules)

There is no `./CLAUDE.md` and no project skills directory. These binding rules come from the operator's standing instructions, STATE.md and the SPEC:

- Run Node 22.16.0 by absolute path (`export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH";`). Never `nvm use`. The global Node (v24.18.0 on this machine, observed this session) cannot load better-sqlite3.
- Never boot `src/main.ts` or `src/bot.ts` on the real `.env`. There is no dry-run mode. `npm run preflight` is the only operator command on the real `.env`. **See Open Question 1: preflight migrates the live database.**
- Do not touch the real `.env` or `data/`. Every full test run and the fork run go through `scripts/verify-prod-untouched.ts`.
- Every operator-run command is a single line.
- No file moves, renames, reformatting or dependency bumps (layout freeze until Phase 25).
- `.planning/codebase/*.md` is stale; read the code.
- Executors grade, register and continue; a new S0/S1 is re-surfaced as a plain notice (D-STOP-THE-LINE), not a grading question. Small, well-understood findings may be fixed inline.
- A green unit suite is not evidence for money-path changes: real-path, RED-proven tests only (STATE "Green suite caveat").
- `commit` of a file means the whole file as-is. Do not amend GSD-tool commits to add trailers. One push at ship.
- Conventions cited by every plan: D-STOP-THE-LINE, D-NONCE-AUTHORITY-ALL, D-ROLLBACK, D-EVIDENCE-BAR, D-FORK-REHEARSAL, D-ALERTS, D-ENV-EXAMPLE [USER-BINDING], D-TEST-BOTH.

## Summary

Phase 24 is a remediation phase on a fully instrumented codebase. Phase 23 left a RED real-path test (`knownBug`) for almost every confirmed S0/S1, a harness with a fake node, relay and broadcaster, a signing census, a commit-taxonomy gate and a register checker. No new libraries are needed: every mechanism the rulings call for is a Node built-in (`AsyncLocalStorage`, `util.parseArgs`, `readline`), an option of the installed ethers 6.16.0 (`staticNetwork`, `FetchRequest.timeout`, a `WebSocketProvider` creator function), or a pragma of the installed better-sqlite3 12.8.0.

The hard parts are ordering and revertibility, not technology. Three of the CONTEXT's natural groupings conflict with dependencies found in the code: (1) the single WebSocket owner (D-38, CAP-13) must land before AUD-BUY-001's deliberate-buy fix (D-52 says AUD-ANTIRUG-025 lands with or before it), so CAP-13 moves from Wave C to Wave A; (2) D-05's stuck-transaction replacement is capped by D-17's ceilings, and AUD-TX-002's own test says a timeout that only releases the lock reads "the failure changed", so the OD-54 closures (AUD-TX-002, AUD-BUY-025, AUD-EXIT-009) must come after the fee model; (3) the R2 revert proof runs on the wave-gate tree, so a finding whose fix is later built upon cannot be reverted cleanly unless each fix is a small `behavior:` commit wired on top of separate, behavior-neutral infrastructure commits.

Several SPEC and CONTEXT premises are stale or need a decision before planning: AC-44 is already satisfied by Phase 23 plan 23-32; the census floor is 24, not 23 (the 22 target still holds because AUD-BUY-007 removes two rows); `npm run preflight` imports `src/utils/db.ts`, which runs `migrateSchema` on the live database, so the R10 operator step would apply every new schema version to the real `data/bot.db`; the only V3 rug fixture has null addresses, so the OD-14 replay can only cover V2 rugs today; and the D-24 change to `scripts/deliberate-buy.ts` changes an assertion in the out-of-scope AUD-SCRIPTS-002 triage test.

**Primary recommendation:** Run a Wave 0 of non-behavior work first (rulings recorded, population file, register check, group-H registration, revert-proof script with a cheap `--check` mode, candidate triage, shared env parser, operator-run fork run), then Waves A, B and C with each fix as a minimal `behavior:` commit on behavior-neutral infrastructure, and Wave D as the closer (R9 consolidation, R10 operator preflight, final register check).

## Corrections to SPEC and CONTEXT premises (found this session)

| # | Premise in SPEC/CONTEXT | What the code says | Impact on planning |
|---|------------------------|--------------------|--------------------|
| C1 | AC-44 / D-39: "the AUD-API-002 mirror fixture is replaced ... and removed from the allow list" is future work | Already done by Phase 23 plan 23-32: the fixture runs the real boot (`withRealBoot`) and `test/unit/sourceTextGate.test.ts:105-112` `ALLOW_LIST` holds only the three dashboard tests [VERIFIED: test/unit/sourceTextGate.test.ts:105-112; STATE.md 23-32 entry] | AC-44 becomes a verification task (assert the allow list and fixture), not a rewrite |
| C2 | SPEC Background: "floor 23", AC-63 "lowers the floor to 22" | `"floor": 24,` [VERIFIED: scripts/signing-census-exceptions.json:3]; live census: "24 transaction-signing sites (locked 10, unlocked 13, unknown 0, dead 1), floor 24" (run this session). The `dead` row is `src/bot.ts` `contract.approve` (maybeApproveForChain, AUD-BUY-007) and there is an `excluded` row `src/bot.ts maybeApproveForChain contract.allowance` | The AUD-BUY-007 commit removes the `unlocked` tokenSafety row, the `dead` bot.ts row and the `excluded` bot.ts row; 24 − 2 = 22 still matches AC-63 |
| C3 | R10: preflight is read-only | `src/preflight.ts:49` imports `./utils/db`; `src/utils/db.ts:30-41` opens the DB read-write and calls `migrateSchema(db)` at import | The operator's R10 run applies every Phase 24 migration to the live DB (see Open Question 1) |
| C4 | Wave grouping: CAP-13 (D-38) in Wave C | D-52: "AUD-ANTIRUG-025: re-arm through the OD-11 owner (D-38). Lands with or before AUD-BUY-001's fix"; AUD-BUY-001 is a buy-path (Wave B) fix | Move the WS owner and its findings (ANTIRUG-001, -002, -025, BUY-008) to Wave A |
| C5 | D-05 listed under Wave A | D-05 is "capped by the ruled ceiling (D-17)"; AUD-BUY-025's triage note: "a timeout that only releases the lock reads the failure changed" | AUD-TX-002/BUY-025/EXIT-009 close after the D-17 fee model (Wave B) |
| C6 | OD-14 replay of "the LADYS position and rug fixtures" | `test/fork/fixtures/rugs/eth-v3-CANDIDATE.json` has `"tokenAddress": null`, `"poolAddress": null`, `"forkBlockNumber": null`; only `eth-v2-horse.json` is populated | The replay covers V2 rugs only unless a V3 rug is captured first; re-surface per D-49 if V3 coverage is needed |
| C7 | AC-52: missing fork URL must fail, never skip green | `test/fork/antiRugDetector.fork.test.ts:795` logs "hardhat_reset failed (archive RPC required) ... — skipping" | The fork plan must turn that skip into a failure for the replays Phase 24 depends on |
| C8 | D-14: "reading `is_locked` as the string `"1"` per the GoPlus docs" | GoPlus docs write `"1"`/`"0"` but show an unquoted `1` in one example; `percent` is a fraction ("1 means 100%"); the docs do not say burn addresses are flagged `is_locked` [CITED: docs.gopluslabs.io/reference/response-details] | Accept both `"1"` and `1`; compare the summed share to 0.80, not 80; count burn addresses (0x0, 0x…dEaD) as locked in our own code (D-15) rather than trusting a GoPlus flag |
| C9 | D-24: "the old script becomes a thin launcher or is deleted" | `test/realpath/triage/AUD-SCRIPTS-002.test.ts` (an escalated, Phase 29 finding) asserts `summary('deliberate-buy')` equals `['main:delegated:executeDeliberateBuy']` and that deliberate-buy is a walked live signing script | The D-24 commit must also update that test's script rows (a recorded, non-weakening edit citing AUD-SCRIPTS-002 and AUD-BUY-001), or the gate fails with "the failure changed" |
| C10 | AUD-TX-009 crash fix "at its source" | The Flashbots library's `wait()` registers an async `'block'` handler that throws `Unable to get block` (node_modules/@flashbots/ethers-provider-bundle/build/index.js:385-405) | The source fix is to stop calling `bundle.wait()` and wait for the last target block with our own bounded poll (D-04), not to catch around it |
| C11 | D-41 asks for a new chunk-size setting | Per-chain `<PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS` already exists (ETH 10, others 500) [VERIFIED: src/chainRegistry.ts:149,223,287; src/config.ts:90,103] | Reuse it for the shared chunked `eth_getLogs` helper used by both pollers; no new key |

## Architectural Responsibility Map

All tiers are inside one Node process plus the chain. "Browser" is the dashboard SPA.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Nonce authority, priority lane, re-entrancy guard | Backend: `src/utils/nonceAuthority.ts` | Strategies (`reconciliation.ts`) consult the lock scope at attempt boundaries | Signing serialization must be in-process and per wallet (D-NONCE-AUTHORITY-ALL) |
| Single-instance exclusion | OS file lock (`processLock.ts`) | `src/main.ts` | Cross-process, must hold before any stateful import |
| Crash containment and controlled shutdown | Backend: `src/bot.ts` boot + `src/main.ts` | Notifier (alert) | Process-level handlers and the existing two-stage shutdown live here |
| Write-ahead buy intent, boot reconciliation | Database (`dbSchema.ts`, `db.ts`) | Chain (receipts, nonce, balanceOf) | Durable record before broadcast; chain truth decides the outcome |
| Per-chain WebSocket lifecycle | Backend: provider layer (`src/utils/provider.ts`) | DEX listeners and anti-rug as subscribers | One owner prevents the three-writer race on `ctx.wsProvider` |
| Buy claim, risk reservation | Backend: `src/bot.ts` handlers + `src/riskManager.ts` | Database (sniped check) | Must be synchronous before the first await |
| Exit floors, approvals | Backend: `src/exitEngine.ts` | Chain (quotes) | Floors come from fresh on-chain sell quotes |
| Env parsing and range checks | Backend: `src/config.ts` (shared parser) | Preflight, dashboard routes | One parser, one default per key (D-20) |
| Dashboard Stop/Start, sells, review panel | API (`src/api/routes/*`) | Browser (dashboard SPA, D-45 panel) | The API asks the enforcing modules; the SPA renders server records |
| Fork replay evidence | Test tier (`test/fork/`, Hardhat 2 node) | Operator shell (archive RPC URL) | Calldata and accounting only (D-EVIDENCE-BAR) |
| Revert proof, register check | Tooling (`scripts/`, `.planning/audit/tools/`) | Git | Mechanical evidence, never part of the bot |

## Standard Stack

### Core (already installed; no additions)
| Library | Version | Purpose | Why standard |
|---------|---------|---------|--------------|
| Node.js | 22.16.0 (by absolute path) | Runtime; `node:async_hooks` `AsyncLocalStorage`, `node:util` `parseArgs`, `node:readline` | `AsyncLocalStorage` is "Stability: 2 - Stable" and the documented, optimized way to carry per-async-chain context [CITED: nodejs.org/api/async_context.html]; `util.parseArgs` present in 22.16.0 [VERIFIED: `node -e` this session printed `function v22.16.0`] |
| ethers | 6.16.0 | Providers, signing | Installed [VERIFIED: node_modules/ethers/package.json]. `JsonRpcProvider(url \| FetchRequest, network, { staticNetwork })`, `FetchRequest.timeout` (default 300000), `WebSocketProvider(url \| creator, network)` [VERIFIED: node_modules/ethers/lib.commonjs/providers/provider-jsonrpc.js:335-345, utils/fetch.js:402, provider-websocket.js] |
| better-sqlite3 | 12.8.0 | SQLite (WAL, transactions, `user_version`) | Installed [VERIFIED: package.json in node_modules] |
| ws | 8.20.0 | Underlying WebSocket of ethers | Installed; an `'error'` event with no listener is thrown by Node's EventEmitter (the AUD-ANTIRUG-002 crash, proven on the real path in 23-12) |
| @flashbots/ethers-provider-bundle | 1.0.0 | Bundle signing, simulate, send | Installed; its `wait()` is the AUD-TX-009 crash source (C10) |
| vitest | 4.1.1 | Test runner (unit, integration, realpath, fork projects) | Installed [VERIFIED] |
| hardhat | 2.26.0 | Mainnet fork node for R8 | Installed [VERIFIED]; per-test pinning with `hardhat_reset` `{ forking: { jsonRpcUrl, blockNumber } }` is already used in `test/fork/captureRehearsal.fork.test.ts:336-337` |

### Supporting (in-repo tools to reuse)
| Tool | Purpose | When to use |
|------|---------|-------------|
| `test/realpath/harness/*` (fake node, relay, broadcaster, `createScenario`, `expectStillPending`, `stepUntil`) | Real-path tests | Every RED→GREEN proof |
| `test/realpath/triage/fixtures/crashRun.ts`, `loopbackChain.ts`, `spawnRailedChild` | Railed child processes for crash, kill-point and process-lock tests | AC-19, AC-20, AC-25, AC-26, AC-33, AC-65 |
| `scripts/verify-prod-untouched.ts` | Wraps every full run, the fork run and R9 | Every gate |
| `scripts/backup-state.ts --verify <folder>` | Re-hashes the SAFE-01 backup manifest | Start of every R9 check (AC-56) |
| `.planning/audit/tools/set-triage.ts`, `check.ts`, `render.ts` | Register writes and checks | R1, R3, closures |
| `npm run recordings:update` | Re-records golden masters and the env snapshot | Only inside `behavior:` commits |
| `src/utils/withTimeout.ts` | Bounded awaits | D-04, D-33 |

### Alternatives Considered
| Instead of | Could use | Tradeoff |
|------------|-----------|----------|
| `AsyncLocalStorage` holder tracking | Pass an explicit lock token through every call | Changes ~12 call signatures and every intermediate function; the ruling asks to keep the signature |
| Own bounded wait for the last target block | Library `bundle.wait()` with its `timeout` argument | The library's async block handler can still throw (C10); a timeout does not remove the crash source |
| Flashbots `eth_cancelBundle` to preempt a buy | Wait until the attempt can no longer land (D-02) | Cancel needs replacement UUIDs this code never sets and is best-effort; D-02 rules the wait |
| A new dependency for CLI parsing (commander, yargs) | `node:util` `parseArgs` | No dependency bumps allowed this phase; `parseArgs` is built in |

**Installation:** none. This phase installs no packages.

## Package Legitimacy Audit

No external packages are installed or upgraded in this phase (layout and dependency freeze). Every recommendation uses Node built-ins or already-installed packages at their installed versions.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | No install |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram (data flow after Phase 24)

```
 factory log (WS) ─┐                          ┌── Telegram alpha drop ──(TELEGRAM_ALLOW_MODE gate)──┐
 factory log (HTTP poll, chunked + rescan) ─┤                                                        │
                                            v                                                        v
                         [ per-chain WS OWNER ] ──subscriber──> DEX handler ──> sync CLAIM chain:token + RESERVE risk
                          create/health/reconnect/                │                    │ (released on every skip/fail)
                          backfill from last live block            │                    v
                                │                                   │            safety gates (fixed / removed)
                                └──subscriber──> anti-rug detector  │                    │
                                                  (kept on Stop)    │                    v
                                                        │           │        quote > 0 → bps floor > 0, else SKIP+alert
                                                        │           │                    │
                                                        │           v                    v
                                                        │     withNonceLock(wallet, op, {lane:'routine'})
                                                        │        re-check claim + reservation inside lock
                                                        │        WRITE-AHEAD intent row (sync, synchronous=FULL)
                                                        │        per attempt: sign → append hash → send → own bounded wait
                                                        │        attempt boundary: priority waiting? buy → give up; sell → step aside
                                                        │                    │
                                                        │       chain truth (receipt, nonce, balanceOf)
                                                        │                    │
                                                        │       trades row (by inserted id) → approve-at-buy (private, capped)
                                                        │                    │
                                                        │       arm exit monitor (unbaselined allowed) + anti-rug subscription
                                                        v
                                 unsafe verdict → withNonceLock(wallet, op, {lane:'priority'})
                                                  anti-rug private sell (minOut 0 per OD-14) → public fallback (bounded)

 boot: process lock (machine-wide) → DB probe (copy beside DB) → migrate → reconcile intents vs chain
       → resume exit monitors (awaited) → resume anti-rug → watchdog before monitors → deliberate-buy instruction (optional, typed confirm)
 any escaped rejection → global handler → alert "positions unmonitored, restart with ..." → controlled shutdown ONCE
```

### Recommended wave and plan layout

The operator prefers few large waves with risk isolated at plan and commit level. This layout keeps four fix waves plus a setup wave and respects every ordering rule in the SPEC and the dependencies found in the code. Plan names are suggestions; the planner may merge plans inside a wave.

**Wave 0 — setup, no `src/` behavior change**
- **W0-1 Register and decisions:** commit the population file (107 IDs, see Pattern 11); extend `check.ts` with a Phase 24 stage reading it; register group H (suggested ID `AUD-DB-025`, the DB slice owns `src/utils/dbPath.ts` [VERIFIED: .planning/audit/slices.json:299]); create the three new cards for D-07, D-18 and D-51 (next free numbers after `OD-70`); record every ruling D-01..D-53 in the card files and OPERATOR-DECISIONS.md; ROADMAP/REQUIREMENTS traceability edits (Phase 25 criterion 6, UFV owner fields in `.planning/audit/inputs/unrun-fork-verifications.json`, OD-10/`LOG_LEVEL` move). Every later `behavior:` commit needs its IDs present in its own tree [VERIFIED: scripts/check-commit-taxonomy.ts header], so this plan precedes all fixes.
- **W0-2 Proof tooling:** the revert-proof script (Pattern 12) with a `--check` mode; the `knownBug`-flip gate for AC-06; the `fixedBug` conversion helper (Pattern 13); the shared env parser module with no consumers yet (Pattern 10), so Wave A's new keys use it from the start.
- **W0-3 Candidate triage (R3):** all 14 group-C candidates get a `knownBug` RED test or NOT-A-BUG evidence through `set-triage.ts`. AUD-DB-015 decides whether D-08 applies; AUD-TX-020 sits on OD-54; the rest feed Waves B and C.
- **W0-4 First real fork run (R8):** operator-run (Pitfall 9). UFV-01..05 first (AC-51), then UFV-06..09, the OD-14 replay, the D-34 taxed-token check and the D-42 V3-lock prevalence check, each pinned with `hardhat_reset` and committed against its ID. Any contradiction of a D-49 premise is re-surfaced before the dependent fix.

**Wave A — nonce authority, containment, process lock, WebSocket owner** (ruling commits for OD-6, OD-11, OD-17, OD-45, OD-54, OD-59, D-07, D-51 precede it)
- **A1 Lock rebuild (OD-17, OD-45):** AUD-TX-001, AUD-TX-003, AUD-EXIT-014. Three separate `behavior:` commits: throw on nested acquire; bounded wait with waiter removal; priority lane with buy give-up and sell step-aside (Pattern 1, Pattern 2).
- **A2 Timeouts and wait classification (OD-54, card-less TX-028/029):** AUD-TX-008, AUD-TX-028, AUD-TX-011, AUD-TX-012, AUD-TX-020 (if confirmed), AUD-TX-029. `RPC_TIMEOUT_MS` wired through `FetchRequest.timeout`, `staticNetwork`, replacement-receipt classification, per-chain confirmation depth.
- **A3 Crash containment (OD-6, card-less API-008):** AUD-BUY-005, AUD-TX-009, AUD-API-008, then the global handler (Pattern 3).
- **A4 Process lock, DB owner, probe copy (D-07, OD-59, D-51):** AUD-TX-026, AUD-DB-015 (only if confirmed; one schema step), group H.
- **A5 WebSocket owner (OD-11, card-less ANTIRUG-025):** AUD-ANTIRUG-001, AUD-ANTIRUG-002, AUD-BUY-008, AUD-ANTIRUG-025 (Pattern 6).

**Wave B — buy path** (ruling commits for OD-15, -16, -18, -25..-34, -55, -57, -58, -64, -69, D-18)
- **B1 Settings parser consumers (OD-25, OD-46, OD-53):** AUD-DB-001, AUD-API-003, AUD-ANTIRUG-017, AUD-EXIT-016, AUD-EXIT-022; env snapshot re-recorded in the `behavior:` commits.
- **B2 Risk data and lifecycle (OD-58, OD-64):** AUD-DB-002, -003, -013, -014, AUD-API-016, -017, AUD-API-001; two schema steps (D-23 status, D-21 units), each with an R9 run.
- **B3 Intent row and chain-truth outcome (OD-18, OD-27):** AUD-DB-004, AUD-DB-021, AUD-BUY-002; one schema step (Pattern 4).
- **B4 Claim, reservation, intake (OD-28, OD-16, OD-31):** AUD-BUY-004, -010, AUD-EXIT-018 (if confirmed), AUD-BUY-006, -017, -021.
- **B5 Floors and gates (OD-15, OD-30, card-less BUY-007/033):** AUD-BUY-003 (+ D-27), -013, -014 (if confirmed), -015 (UFV-07), -016 (re-record `public-v2-buy`), -027, -028, -032, -033 (UFV-08), -007 (census rows).
- **B6 Fee model then stuck-transaction settle (OD-55, OD-32, OD-33, OD-54, D-18 card):** AUD-TX-007, -010, -016, -018 (if confirmed), -019, -021, -027, -030, AUD-BUY-018, -019; then D-04 keep-lock + D-05 replacement closing AUD-TX-002, AUD-BUY-025, AUD-EXIT-009.
- **B7 Deliberate buy in the main bot (OD-26, OD-34, OD-69):** AUD-BUY-001, -030, AUD-SCRIPTS-004; the SCRIPTS-002 test edit (C9); AC-35 STATE update after the R2 proofs of AUD-BUY-001 and AUD-ANTIRUG-025.
- **B8 Secret redaction (OD-57):** AUD-DB-009, AUD-DB-010; preflight flags for the new required keys and the deleted `MEV_MAX_PRIORITY_FEE_GWEI`.

**Wave C — exit and anti-rug** (ruling commits for OD-14, -35..-44, -47..-53, -65, -67)
- **C1 Private sell floors and approvals (OD-14, OD-37, OD-43, OD-39):** AUD-EXIT-001, -004, -024, AUD-BUY-029, AUD-EXIT-011 (if confirmed), -026, -006 (if confirmed).
- **C2 Pricing and monitor arming (OD-35, OD-36, OD-38, card-less BUY-038):** AUD-EXIT-002, -003, -015, -005, -019, -021, AUD-BUY-038; one schema step (nullable `entry_price`, probe amount, decimals).
- **C3 Exit outcomes and records (OD-40, OD-42, OD-44):** AUD-EXIT-007, -010, -013, -017, -020, -023 (each candidate only if confirmed), -025.
- **C4 Dashboard controls (OD-51, OD-29, OD-41, OD-65):** AUD-API-002, AUD-BUY-011, AUD-EXIT-008, AUD-API-004, AUD-API-015; AC-44 verification.
- **C5 Anti-rug detection and evidence (OD-47..-50, OD-52, OD-67, card-less BUY-036):** AUD-ANTIRUG-003 (UFV-06), -004, -021 (if confirmed), -005, -018, AUD-BUY-036, AUD-ANTIRUG-006, -019, -020 (if confirmed), -010, -008, AUD-DASH-003; schema steps for D-43 and D-45.

**Wave D — closer (CAP-17)**
- Confirm AUD-SCRIPTS-002 stays closed by ESC-SCRIPTS-01; handle any finding registered mid-phase; final R9 run on the final schema; R10 operator preflight (after Open Question 1 is decided); final Phase 24 register check over the merged tree (AC-07); census floor ratchet; AC-49 scan; ROADMAP/STATE closing edits.

With this layout every group-A S0/S1 lands in Waves A–C, so Wave D sweeps only what the phase itself discovers. That matches CAP-17's intent (nothing auto-deferred) without touching the same files twice.

### Population → wave map (all 107 entries)

| Wave/plan | Entries |
|-----------|---------|
| W0-3 triage only | 14 candidates: AUD-ANTIRUG-006, -019, -020, -021, AUD-BUY-014, AUD-DB-015, AUD-EXIT-006, -011, -017, -018, -020, -023, AUD-TX-018, -020 (each then fixed in the plan below if confirmed) |
| A1 | AUD-TX-001, AUD-TX-003, AUD-EXIT-014 |
| A2 | AUD-TX-008, -011, -012, -020, -028, -029 |
| A3 | AUD-BUY-005, AUD-TX-009, AUD-API-008 |
| A4 | AUD-TX-026, AUD-DB-015, group H |
| A5 | AUD-ANTIRUG-001, -002, -025, AUD-BUY-008 |
| B1 | AUD-DB-001, AUD-API-003, AUD-ANTIRUG-017, AUD-EXIT-016, -022 |
| B2 | AUD-DB-002, -003, -013, -014, AUD-API-016, -017, AUD-API-001 |
| B3 | AUD-DB-004, AUD-DB-021, AUD-BUY-002 |
| B4 | AUD-BUY-004, -010, -006, -017, -021, AUD-EXIT-018 |
| B5 | AUD-BUY-003, -007, -013, -014, -015, -016, -027, -028, -032, -033 |
| B6 | AUD-TX-007, -010, -016, -018, -019, -021, -027, -030, AUD-BUY-018, -019, then AUD-TX-002, AUD-BUY-025, AUD-EXIT-009 |
| B7 | AUD-BUY-001, -030, AUD-SCRIPTS-004 |
| B8 | AUD-DB-009, AUD-DB-010 |
| C1 | AUD-EXIT-001, -004, -006, -011, -024, -026, AUD-BUY-029 |
| C2 | AUD-EXIT-002, -003, -005, -015, -019, -021, AUD-BUY-038 |
| C3 | AUD-EXIT-007, -010, -013, -017, -020, -023, -025 |
| C4 | AUD-API-002, -004, -015, AUD-BUY-011, AUD-EXIT-008 |
| C5 | AUD-ANTIRUG-003, -004, -005, -006, -008, -010, -018, -019, -020, -021, AUD-BUY-036, AUD-DASH-003 |
| D | AUD-SCRIPTS-002 (closed by escalation ESC-SCRIPTS-01; verify only) |

Counts: A 19 (group H, AUD-DB-015 and AUD-TX-020 included), B 49 (AUD-TX-002, AUD-BUY-025 and AUD-EXIT-009 included in B6), C 38, D 1, total 107. The 14 candidates are counted once, in the plan that fixes them if confirmed. The 106 register IDs were checked against `.planning/audit/findings/` this session (all present; statuses and cards listed by a scratch script).

### Prerequisite graph (what must land before what)

```
W0-1 (rulings, cards, IDs in tree) ──> every behavior: commit
W0-2 revert script ──> every wave gate (its --check mode after every plan)
W0-2 shared parser ──> A1 new keys, B1 consumers, B8 preflight key checks
W0-3 triage ──> any fix touching a candidate (DB-015→A4, TX-020→A2, BUY-014→B5, TX-018→B6, EXIT-*→C, ANTIRUG-*→C5)
W0-4 fork run ──> B5 (BUY-015 UFV-07, BUY-033 UFV-08), C1 (OD-14, D-34), C2 (D-30 UFV-09), C5 (D-40 UFV-06, D-42)
A1 lock API ──> A2 keep-lock reconcile, B4 re-check inside lock, B6 settle, B7, C1 private approvals
A5 WS owner ──> B7 (BUY-001 needs ANTIRUG-025), C4 (D-39 Stop keeps anti-rug), C5 (D-41 backfill from last live block)
B6 fee model (D-17) ──> D-05 replacement (B6 tail), C1 approval ceiling, C4 Emergency Sell All anti-rug ceiling
B3 intent row ──> B7 deliberate buy (D-12 path)
B2 status lifecycle (D-23) ──> C3 failed-held handling, C4 dashboard sells (D-47, D-48)
B8 redaction ──> Wave D R10 operator preflight
```

### Pattern 1: `withNonceLock` rebuild (AsyncLocalStorage owner, priority lane, bounded waits)

**What:** Keep `export async function withNonceLock<T>(walletAddress: string, op: () => Promise<T>): Promise<T>` and add an optional third argument `{ lane?: 'priority' | 'routine'; op?: string }`. Inside: per-wallet state `{ holder, priorityQueue, routineQueue }`, an `AsyncLocalStorage<Map<walletKey, Holder>>` for the keys held by the current async chain, a timer per waiter, and a lock-scope accessor the escalation loop reads.

**Rules the code must follow:**
- Check re-entrancy synchronously, before the first `await` (an async function runs synchronously up to its first `await`), and throw a typed error whose message names re-entrancy (AC-21).
- Mark the holder inactive in `finally` when the op settles. The ALS store is inherited by every asynchronous operation created inside `run()`, including a fire-and-forget promise or a `setTimeout` callback ("The store is accessible to any asynchronous operations created within the callback" [CITED: nodejs.org/api/async_context.html]). Without the inactive flag, a detached continuation that acquires the lock after release would throw a false re-entrancy error.
- Use `run()`, not `enterWith()` (`enterWith` is still "Stability: 1 - Experimental" and leaks into later event handlers [CITED: nodejs.org/api/async_context.html]).
- Release hands the lock to the head of the priority queue first, else the routine queue; each queue is FIFO (AC-24: two anti-rug sells in arrival order).
- A waiter's timer removes the waiter from its queue, rejects with a typed timeout error, and the caller logs a dotted `op` (for example `nonce.lock.wait-timeout`) and alerts with a remediation pointer (AC-22, D-06). It never runs afterwards.
- Per-wallet maps keep wallet A independent of wallet B (AC-23).
- Keep `withNonceLock` a **function declaration** in `src/utils/nonceAuthority.ts`. The census recognizes a lock only when the callee's declaration is a `FunctionDeclaration` named `withNonceLock` with a body in that module and the op is argument index 1 [VERIFIED: scripts/check-signing-census.ts:599-604, :762]. An options object at index 2 is fine; an arrow-function export would make every site "unlocked".
- Keep `registerSingleton('nonceAuthority', __filename, EPOCH)` (the AUD-TX-004 fix) and `_resetNonceChainsForTesting`.

```typescript
// Sketch, not final code. Source of the ALS semantics: nodejs.org/api/async_context.html
import { AsyncLocalStorage } from 'node:async_hooks';
type Lane = 'priority' | 'routine';
interface Holder { key: string; lane: Lane; op: string; active: boolean; yieldRequested: boolean; }
interface Waiter { lane: Lane; op: string; grant: (h: Holder) => void; fail: (e: Error) => void; timer: NodeJS.Timeout; }
interface WalletLock { holder: Holder | null; priority: Waiter[]; routine: Waiter[]; }

const locks = new Map<string, WalletLock>();
const held = new AsyncLocalStorage<ReadonlyMap<string, Holder>>();

export async function withNonceLock<T>(walletAddress: string, op: () => Promise<T>, opts: { lane?: Lane; op?: string } = {}): Promise<T> {
    const key = walletAddress.toLowerCase();
    const mine = held.getStore()?.get(key);
    if (mine?.active) throw new NonceLockReentrancyError(key, mine.op, opts.op); // sync, before any await
    const holder = await acquire(key, opts.lane ?? 'routine', opts.op ?? 'unnamed'); // bounded; timeout removes the waiter
    const next = new Map(held.getStore() ?? []);
    next.set(key, holder);
    try {
        return await held.run(next, op);
    } finally {
        holder.active = false;   // detached continuations created inside op must not see an active hold
        release(key, holder);    // priority queue first, then routine; FIFO within each
    }
}

/** For the escalation loop: is a priority waiter queued behind the current hold? */
export function currentNonceLockScope(walletAddress: string): { yieldRequested(): boolean; stepAside(): Promise<void> } | null { /* ... */ return null; }
```

**R2 revertibility:** put the three behaviors in three separate hunks and three `behavior:` commits (re-entrancy throw; bounded wait with removal; priority lane and yield), on top of a behavior-neutral commit that introduces the new data structures with today's semantics. Run `revert-proof --check AUD-TX-001` after each later commit to confirm the earlier revert still applies (Pitfall 1).

### Pattern 2: Preemption at "the attempt can no longer land"

**What:** The escalation loop in `submitWithReconciliation` (`src/utils/mevStrategies/reconciliation.ts:454-633`) is the only place that knows attempt boundaries. Each Flashbots attempt targets `targetBlock .. targetBlock + MEV_BUY_TARGET_BLOCKS − 1` with the same signed bytes (`parsePositiveIntClamped(process.env.MEV_BUY_TARGET_BLOCKS, 3, 1, 8)` [VERIFIED: src/utils/mevStrategies/flashbots.ts:302]). After the head passes the last target block, the bundle cannot land.

**How:**
- Replace `await bundle.wait()` (`flashbots.ts:317`) with our own bounded wait: poll `getBlockNumber()` (with `RPC_TIMEOUT_MS`) until head > last target block or the wait bound, then let `reconcileInclusion` decide from the receipt and nonce. This also removes the AUD-TX-009 crash source (C10) and keeps the receipt-primary rule.
- When a priority waiter is queued (`yieldRequested()`), shorten the confirm window to "head > last target block and no receipt and nonce not advanced", instead of the full 45 s `MEV_CONFIRM_WINDOW_MS`.
- Buy (D-02): throw a typed preemption error after the attempt can no longer land; the handler alerts and releases the D-13 claim and reservation (Wave B wires the release; Wave A ships the typed error).
- Routine sell (D-03): `stepAside()` marks the holder inactive, queues itself at the head of the routine queue, hands the lock to the priority waiter and resumes after it. The next attempt re-reads `'latest'`; if the nonce advanced, the existing nonce-advanced branch reconciles the previous hash without resubmitting.
- Same token (D-03 second half, AC-40): the per-token sell lock in `exitManager.ts` gets an "upgrade to anti-rug" flag instead of refusing the anti-rug exit; the in-flight routine exit reads it at the next attempt boundary and switches to the anti-rug attempt budget, slippage, gas multiplier and priority lane.

**Limit:** on public routes (passthrough, bloXroute) a sent transaction can land until it is mined or replaced, so "can no longer land" only arrives at confirmation or replacement (D-04/D-05). Those chains are disabled; the harness tests still cover the path.

**Sizing:** worst-case anti-rug delay behind a buy ≈ `MEV_BUY_TARGET_BLOCKS × block time + one RPC_TIMEOUT_MS` ≈ 3 × 12 s + 15 s ≈ 51 s on ETH [ASSUMED: 12 s block time].

### Pattern 3: Global rejection handler with a shutdown once-guard

**What:** Install `process.on('unhandledRejection', …)` at the start of `startMultiChainBot` (not in `src/main.ts`, which must import nothing stateful before the lock). The handler logs `op: 'process.unhandled-rejection'`, sends one alert ("positions on <chains> are now UNMONITORED; restart with `npm start`"), and calls a shared `beginControlledShutdown(reason)`.

**Why a separate guard:** `createTwoStageShutdown().stage()` treats any second call as a second signal and calls `process.exit(130)` at once [VERIFIED: src/bot.ts:2256-2260, `if (shuttingDown) {` … `process.exit(130);`]. Routing a second rejection through `stage()` would skip every shutdown stage and break AC-20. The rejection path must check "already shutting down" itself and only log.

**Other facts:**
- With no listener, an unhandled rejection "will be raised as an uncaught exception" under the default `--unhandled-rejections=throw` [CITED: nodejs.org/api/process.html#event-unhandledrejection]. Installing the listener prevents the crash, so the source fixes carry the safety (AC-19), and the global handler is the backstop.
- Do not resume after `uncaughtException`: "It is not safe to resume normal operation after 'uncaughtException'" [CITED: same page]. AUD-ANTIRUG-002 is an uncaught exception (the ws `'error'` event), so it must be fixed at source by the WS owner (Pattern 6).
- `src/main.ts` currently starts the bot with no catch ("Not awaited and no catch added ... (OD-6, Phase 24)" [VERIFIED: src/main.ts startBot comment]). Add `.catch(escalateStartupFailure)` there (log to stderr, exit non-zero), since the logger may not be loaded yet.
- AC-19 is natural with the 23-12 crash fixtures: they are railed children that drive the fault without calling `startMultiChainBot`, so the bot's global handler is absent. Add an assertion on `process.listenerCount('unhandledRejection')` in each crash test to make that explicit.
- D-12's "first shutdown signal waits up to `SIGINT_GRACE_MS` for in-flight buys" means the cleanup body must become async-aware (await an in-flight-buy registry with a deadline inside the grace window) instead of closing the DB synchronously.

### Pattern 4: Write-ahead intent row and chain-truth reconciliation

**Table (one schema step):** `buy_intents(id INTEGER PRIMARY KEY, chain TEXT, token TEXT COLLATE NOCASE, wallet TEXT, pool_type TEXT, dex_name TEXT, fee_tier INTEGER, pair_or_pool TEXT, amount_in_wei TEXT, nonce INTEGER, signed_hashes TEXT NOT NULL DEFAULT '[]', state TEXT CHECK(state IN ('claimed','signed','landed','not-landed','landed-not-ours','resolved')), trade_id INTEGER REFERENCES trades(id), created_ts INTEGER, resolved_ts INTEGER)` [ASSUMED: column set; the ruling fixes only token, chain, nonce, signed hashes].

**Write order:**
1. Insert the intent row (state `claimed`) inside the nonce lock, before the strategy is called. better-sqlite3 writes are synchronous, so the row is committed before the next line runs.
2. In each attempt, after signing and **before** any send, append the signed hash and nonce. For Flashbots the hash is computable from the signed bytes before `sendBundle`: `keccak256(signedBundle[0])`. Today the hash is read from `bundle.bundleTransactions` after the send (`flashbots.ts` WR-01 block), which is too late for the "after the record, before broadcast" kill point.
3. On success, insert the `trades` row and link `trade_id` in one transaction; every later link uses the inserted row id, not `getTradeIdForPendingToken(token, chain)` (AUD-BUY-020).
4. On any throw after the first send: decide from chain truth (receipt of each signed hash, `getTransactionCount('latest')`, `balanceOf`), never as a zero-spend failure (AUD-BUY-002).

**Boot reconciliation** (after migration, before resume): for each unresolved intent, check the receipts of its hashes; a status-1 receipt with no trades row becomes a trades row from chain truth plus armed monitoring and an alert (AC-33); a consumed nonce with no matching receipt is `landed-not-ours` (alert, resolve); an unconsumed nonce is `not-landed` (resolve, release).

**Durability:** `synchronous=FULL` (AUD-DB-021) adds a WAL sync after each commit, which protects against power loss and OS crashes; it does not change process-kill behavior, because "Transactions are durable across application crashes regardless of the synchronous setting" [CITED: sqlite.org/pragma.html#pragma_synchronous]. AC-33's four kill points are therefore tested with railed child processes killed at each point, and `synchronous` is tested as a setting (as AUD-DB-004's `synchronous-normal` claim already does).

### Pattern 5: Synchronous claim and reservation (D-13)

- At the top of `handleNewPairForChain` / `handleNewV3PoolForChain` / the Telegram route, before the first `await`: normalize the address (`toLowerCase()`), key `chain:token`, and `claims.has(key) ? skip : claims.set(key, …)`. The current first statement is a synchronous `isTokenSniped.get(...)` followed by `await sendCtxAlert(...)` [VERIFIED: src/bot.ts handleNewPairForChain body], so the claim fits before it.
- Reserve risk budget in memory (slot and exposure) and make `canSnipe` count reservations plus DB rows.
- Wrap the rest in `try/finally` so every skip, failure, preemption and drop releases both.
- Inside the nonce lock, re-check the DB sniped state and `canSnipe` (excluding this reservation) before signing.
- HTTP pollers: an in-flight guard per poller (skip a tick while one runs) and per-pair dedupe, so one event is never dispatched twice.

### Pattern 6: Single per-chain WebSocket owner (D-38)

**Facts from the installed ethers 6.16.0:** the `WebSocketProvider` constructor accepts a creator function; it sets `onopen` and `onmessage` but no error handler and has no reconnect (the reconnect block is commented out); `destroy()` closes the socket and calls `super.destroy()` [VERIFIED: node_modules/ethers/lib.commonjs/providers/provider-websocket.js]. The constructor never throws on an unreachable endpoint, so today's `try { new WebSocketProvider(...) } catch` reconnect loops log success while the socket fails, and the ws `'error'` event with no listener crashes the process (AUD-ANTIRUG-002).

**Design (in `src/utils/provider.ts`, which already caches providers per chain):**
- Create through a creator: `new WebSocketProvider(() => { const ws = new WebSocket(url); ws.on('error', onError); return ws; }, chainId)`, so the error listener exists before the first event.
- Judge a connection by the socket's `'open'` event, not by construction (23-12 measured that a provider given its chain ID sends nothing until asked).
- One reconnect loop per chain, guarded by a flag, with exponential backoff and jitter; destroy the old provider (await, catch) before creating the next; an error during `close()` of a still-connecting socket is caught by the same listener.
- Subscribers register `{ name, kind: 'dex' | 'antirug', attach(provider) → detach }`. After each reconnect, re-attach in registration order. Make `ctx.wsProvider` a getter returning the owner's current provider, so the many readers in `detector.ts` stay valid; remove every other writer (`src/bot.ts:1563-1564`, `:1605-1606`, `:1817-1818`, `src/anti-rug/detector.ts:924-929`, the dashboard restart path).
- Serialize subscription changes per chain: `await provider.off(filter, listener)` before `provider.on(...)` (AUD-ANTIRUG-025 is an un-awaited `off` racing an `on` of the same filter).
- Track the last live block from a `'block'` subscription; persist `chain_state.last_seen_block` from the live stream (D-41) and pass `[lastLive + 1, head]` to backfill callbacks after a reconnect, chunked by `<PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS`.
- Dashboard Stop detaches only `kind: 'dex'` subscribers; Start re-attaches them idempotently (D-39, D-46).
- The AC-42 listener counts compare with the Phase 23 ordering-test baseline (`test/realpath/ordering/boot.test.ts`).

### Pattern 7: Machine-wide process-lock path (D-07)

- **Windows:** a constant `C:\ProgramData\crypto-snipe-bot\locks`. The ACL on this machine is `BUILTIN\Users:(OI)(CI)(RX)`, `BUILTIN\Users:(CI)(WD,AD,WEA,WA)`, `CREATOR OWNER:(OI)(CI)(IO)(F)` [VERIFIED: `icacls C:\ProgramData` this session]. Any user can create the folder and a lock file; a file created by user A gives other users read-only access, so user B's open falls back to read-only and the exclusive lock attempt fails, which is a refusal (fail closed, NAC-07).
- **Linux / macOS:** a constant under a world-writable sticky directory, for example `/run/lock/crypto-snipe-bot` and `/Users/Shared/crypto-snipe-bot/locks` [ASSUMED: paths; the operator runs Windows]. Avoid `/tmp` (cleaners can delete a held lock file, breaking exclusion).
- Do not read `%ProgramData%`, `%SystemDrive%`, `HOME`, `USERPROFILE`, `os.homedir()` or `os.userInfo()`: each would let an environment change relocate the lock, which the header rule forbids ("No environment variable or flag skips or relocates the lock (P5 / NAC-05)") [VERIFIED: src/utils/processLock.ts header].
- Map EACCES, EPERM, `SQLITE_READONLY` and `SQLITE_CANTOPEN` to a clear message ("the lock folder or file belongs to another OS user; run the bot as that user or remove the lock file as an administrator"), keeping `PROCESS_LOCK_MECHANISM`.
- Tests: mechanism tests keep injecting `lockDir`; an AC-25 test spawns railed children with different `HOME`, `USERPROFILE` and working directory and asserts `defaultLockDir()` is identical, plus two children acquiring the real default path with different env (the second refused), cleaning up the test wallet's lock file afterwards.
- Old per-user lock files under `%LOCALAPPDATA%\crypto-snipe-bot\locks` become unused and harmless (an unheld SQLite lock file blocks nothing).

### Pattern 8: Fork run and replays (R8)

- Hardhat starts once in `test/fork/setup.ts` with `npx hardhat node --fork <url>` and no block number; each replay pins its block with `provider.send('hardhat_reset', [{ forking: { jsonRpcUrl: FORK_RPC, blockNumber } }])`, the pattern already in `test/fork/captureRehearsal.fork.test.ts:336-337`. Record the pinned block and the result per UFV ID and for OD-14 (AC-53); re-running at the same block must give the same result.
- A failing `hardhat_reset` must fail the replay (C7), never skip.
- The OD-14 replay proves calldata and accounting, not relay inclusion (D-EVIDENCE-BAR): at the pinned rug block, build the anti-rug private sell exactly as the bot would (minOut 0) and the routine private sell (fresh sell quote for the held amount, bps floor), execute them as plain transactions from the fork-only test key or an impersonated holder, and assert status and proceeds. "Lands as ruled" on a fork means "executes without revert at that state".
- LADYS: `test/fork/fixtures/realLaunches/eth-v2-tp.json` (`"tokenSymbol": "LADYS"`, `"forkBlockNumber": 17214117`, settled replay block 17216118 per its notes) [VERIFIED: file read]. Rugs: `eth-v2-horse.json` populated; `eth-v3-CANDIDATE.json` null (C6).
- UFV-08 (AUD-BUY-033): partial fill with `sqrtPriceLimitX96 = 0` happens only when in-range liquidity runs out; the standard remedy is `refundETH()` in the same `multicall`. Uniswap's position is that callers should batch `refundETH` through multicall; the router does not refund automatically [CITED: jeiwan.net public bug report quoting Uniswap's response; github.com/Uniswap/v3-periphery SwapRouter.sol].
- The fork RPC URL holds an API key: the operator runs the fork command (Pitfall 9).

### Pattern 9: Basis-point floor helper (D-09, D-27, D-28, D-32, D-48)

```typescript
// One helper for every floor. Integer bps, round down, never above the quote, never 0.
export function floorFromQuote(quoteOut: bigint, slippageBps: number): bigint {
    if (quoteOut <= 0n) throw new FloorRefused('quote-zero');
    if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 9_999) throw new FloorRefused('slippage-out-of-range');
    const floor = (quoteOut * BigInt(10_000 - slippageBps)) / 10_000n; // bigint division rounds down
    if (floor <= 0n) throw new FloorRefused('floor-zero');
    return floor;                                                       // floor < quoteOut by construction
}
```
Today's buy path computes `minOut = expectedOut - (expectedOut * BigInt(slippage) / 100n)` and falls back to `let minOut: bigint = 0n;` with the log "defaulting to 0" [VERIFIED: src/bot.ts:1050-1057]; the exit helper rounds the slippage to a whole percent (`const keepPct = BigInt(Math.max(1, Math.round(100 - effectiveSlippage)));` [VERIFIED: src/exitEngine.ts:497], AUD-EXIT-026). The anti-rug private sell is the only caller allowed to bypass the helper with 0 (D-28).

### Pattern 10: Shared env parser (D-19, D-20, D-22)

- One function in `src/config.ts`, for example `readEnvNumber(key, { def, min, max, integer, allowZero })`: `undefined` or `''` → default; strict full-string parse (`/^-?\d+(\.\d+)?$/` or integer-only), so `10abc`, `ten`, `NaN`, `Infinity` and `60s` fail; out of range fails; the error names the key and the allowed range; boot refuses.
- Consumers move key by key in `behavior:` commits: `src/riskManager.ts:28-32` (today `parseInt(process.env.MAX_OPEN_POSITIONS || '10', 10)` etc.), `src/config.ts` exit keys, `src/api/routes/risk.ts:80-82` (switch to asking the risk manager), the anti-rug keys in `src/chainRegistry.ts`.
- Every new or changed key goes into `.env.example` **and** `test/.env.test`: `test/unit/rails/envExampleSync.test.ts` requires both files to have exactly the same key set [VERIFIED: test file, "the two files have exactly the same key set"]. AC-62 extends that test: every key the new parsers read is in `.env.example` with a default and a one-line description.
- The env snapshot (`test/realpath/recordings/env/*.json`, written by `npm run recordings:update`) changes in the same `behavior:` commit (D-19).

### Pattern 11: Population file and Phase 24 register check (R1)

- Mirror the Phase 23 format (`.planning/audit/inputs/triage-population.json`: `frozen_at_sha`, `count`, `ids`, `severity_at_freeze` [VERIFIED: file read]) as `.planning/audit/inputs/phase24-population.json` with the 107 IDs (106 register IDs plus group H once registered), a `group` per ID (A, A′, B…H) and a `removals` list that must cite an operator ruling naming the ID (AC-04).
- Add a `--stage phase24` to `check.ts` (it already has `partial | triage | consolidation | final` and a self-test harness [VERIFIED: .planning/audit/tools/check.ts:113-114, :1422-1443]). It passes only when each ID is `fixed` with an R2 proof file, `NOT-A-BUG` with evidence (and an operator ruling for S0/S1, AC-72), `duplicate_of` a closed entry, or carries an escalation reference to a recorded ruling; it also asserts AC-03 over the whole register.
- AUD-SCRIPTS-002 (A′) closes through ESC-SCRIPTS-01 and keeps its `knownBug` test; the AC-49 scan must treat escalated-to-later-phase IDs as out of scope for "no knownBug names an in-scope ID" (Open Question 4).

### Pattern 12: Revert-proof script (R2)

> **Superseded by D-56 (2026-11-13, operator):** the proof no longer reverses a finding's fix on the wave-gate tree. It runs at the finding's own last fix commit, reversing only that finding's fix changes in `src/`, `scripts/` and `dashboard/` there, and requires a finding's fix commits to be consecutive; there is no `--check` mode and no three-way apply. The full railed suite at each wave-gate head separately shows every fix still holds (AC-11). The authoritative description is `24-FIX-PROTOCOL.md` section 3 ("How the proof works") and plan 24-02. The text below is the original research, kept for the record.

`scripts/revert-proof.ts <FINDING-ID> [--check] [--out <file>]`:
1. Refuse a dirty tree; record the HEAD SHA and tree hash.
2. Find the finding's fix commits: non-merge `behavior:` commits whose message cites the ID (the same strict ID matching as `check-commit-taxonomy.ts`). None → print "no fix commit" and exit non-zero for the proof (AC-13).
3. Build the reverse patch of those commits restricted to `src/`, `scripts/`, `dashboard/` (`git diff <c>^ <c> -- src scripts dashboard`, combined in reverse order) and apply it to a checkout of the wave-gate tree. `--check` stops after `git apply -R --check` (cheap; run after every plan). A non-clean apply fails the proof (AC-11).
4. Locate the finding's test: the file and claim labels from `fixedBug(ctx, '<ID>', …)` calls under `test/` (Pattern 13).
5. RED: run that test file twice with the JSON reporter; pass only if both runs fail and every failure message contains the `<ID> <claim>: correct behavior` label (AC-09, AC-10). Setup, import, type and timeout failures carry no label, so they fail the proof.
6. Restore, run GREEN twice; both must pass. Confirm the tree hash equals the starting one.
7. A deletion fix (AUD-BUY-007) is proven the same way: the reverse patch restores the deleted code (AC-12).
8. One finding with several commits reverts them together; one commit closing several findings is proven once per finding (AC-14).

"Clean checkout" (AC-15): run in a temporary `git worktree add --detach` of the wave-gate commit with `node_modules` linked to the main checkout through a directory junction, so a crash can never leave reverted code in the main working tree [ASSUMED: vitest and the rails resolve correctly through a junction; verify in W0-2]. The re-run output is committed under the phase directory.

### Pattern 13: Turning a `knownBug` claim GREEN without weakening it (AC-68)

- Replace each `knownBug(ctx, ID, { claim, correct, observed, actual, … })` with `fixedBug(ctx, ID, { claim, correct, actual })`, a new harness helper that runs `expect(actual, \`${ID} ${claim}: correct behavior\`).toStrictEqual(correct)` and records `{ id, claim }` on `ctx.task.meta.fixedClaims`. The `correct` value stays byte-for-byte or becomes stricter (for example AUD-TX-001's `correct` accepts "throws or re-entrant"; D-02 ruled "throws", so assert the typed error).
- The assertions after the marker that pin today's buggy shape (for example `expect(settledInWindow).toBe(false)` in `test/realpath/triage/AUD-TX-001.test.ts`) cannot survive the fix; replace each with its correct-behavior counterpart in the same commit and list the mapping in the commit body. Never delete one without a counterpart.
- Add the `closes-finding: <ID>` marker line that `set-triage.ts --outcome fixed` expects [VERIFIED: STATE.md 23-04 entry], then record `fixed` with `--proof` and `--rail-test`.
- Tests coupled to the old mechanism need a re-targeted driver that reaches the correct-behavior assertion with the fix reverted. AUD-BUY-001 is the main case: keep `scripts/deliberate-buy.ts` as a thin launcher that starts the main bot with the instruction, and drive the test through that script, so a revert (which restores the self-signing script) reaches the "monitored by a running process" assertion and fails there, not at an argument error (Pitfall 6).

### Anti-Patterns to Avoid
- **A runtime flag that restores old behavior** (fail-open minOut, old lock semantics, allow-all Telegram): forbidden by AC-69 and D-ROLLBACK, including "test-only" env switches read by `src/`.
- **Fixing a crash class only with the global handler:** fails AC-19; 23-12 measured that for AUD-ANTIRUG-002 and AUD-API-008 the handler alone leaves the bot silently disconnected or leaking sockets.
- **One big `behavior:` commit per plan:** makes R2 proofs impossible to separate; split per finding on behavior-neutral infrastructure.
- **Re-recording a golden master outside a `behavior:` commit:** the commit gate fails it.
- **Reading `ctx.wsProvider` once and caching it:** after the owner reconnects, the cached object is the destroyed provider.

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---------|-------------|-------------|-----|
| Async-chain lock ownership | Manual token passing or `async_hooks` bookkeeping | `AsyncLocalStorage.run` | Documented as the performant, memory-safe implementation; hand-rolled hooks are "non-obvious to implement" [CITED: nodejs.org/api/async_context.html] |
| HTTP RPC timeouts | `Promise.race` around every call | `FetchRequest.timeout` on the provider's connection (plus `withTimeout` for non-RPC awaits) | Covers every call of that provider in one place; `Promise.race` leaves the request running |
| Network detection per call | Custom chainId caching | `staticNetwork` with the chain ID | Removes the shared `eth_chainId` stall (AUD-TX-028) |
| CLI arguments for the deliberate buy | A hand parser over `process.argv` | `node:util` `parseArgs` | Built in; strict mode rejects unknown flags |
| Replacement fee bump | Ad-hoc +1 gwei | Raise both `maxFeePerGas` and `maxPriorityFeePerGas` by at least 10% (use 12.5% margin) | geth refuses a replacement unless both the fee cap and the tip clear the bump threshold, default 10% [CITED: github.com/ethereum/go-ethereum PR #27616 and issue #23616] |
| Leftover ETH after a V3 ETH-in swap | Wrapping only what is consumed | `multicall([exactInputSingle, refundETH])` | Uniswap's documented pattern; leftover ETH in the router is claimable by anyone |
| Backup integrity before R9 | Re-hashing by hand | `scripts/backup-state.ts --verify <folder>` | Already re-hashes every MANIFEST entry |
| Process exclusion | PID files | The existing SQLite exclusive lock | Released by the OS on any death (AC-26) |

**Key insight:** most "new" mechanisms here are configuration of things already installed; hand-rolled versions of them are exactly where the audit found the current bugs.

## Runtime State Inventory

This phase migrates stored data and moves a lock location, so runtime state matters.

| Category | Items found | Action required |
|----------|-------------|-----------------|
| Stored data | Live `data/bot.db` at schema 7 (`export const CURRENT_SCHEMA_VERSION = 7;` [VERIFIED: src/utils/dbSchema.ts:11]); amounts stored as decimal native strings today (`amountIn: ctx.chain.snipeAmount` in the buy handlers); failed-held positions stored as `status='failed'`; `exit_state.entry_price REAL NOT NULL` (blocks D-29's unbaselined monitor without a table rebuild) [VERIFIED: src/utils/dbSchema.ts:51-61] | Data migrations (D-21 units, D-23 status, exit_state rebuild for D-29/D-30) and new tables (intents, owner, breaker, evidence), each proven on a real-DB copy (R9). Existing open positions with no stored probe amount need re-baselining under D-30 (Open Question 3) |
| Live service config | None outside git. Telegram bot and channel, RPC providers and the Flashbots relay hold no Phase 24 state | None |
| OS-registered state | Per-user lock folder `%LOCALAPPDATA%\crypto-snipe-bot\locks` (from `defaultLockDir()` [VERIFIED: src/utils/processLock.ts:81-86]); the new machine-wide folder will be created on first start | No migration; old lock files are inert. The operator's runbook mentions the new location |
| Secrets / env vars | Operator `.env` gains `TELEGRAM_ALLOW_MODE` (required), new optional keys (lock bounds, gas ceilings, LP lock share, retry and alert bounds); `MEV_MAX_PRIORITY_FEE_GWEI=5` [VERIFIED: .env.example:229] is deleted and flagged by preflight if still set | `.env.example` + `test/.env.test` in lock-step; R10 preflight lists missing or stale keys |
| Build artifacts / installed packages | None (no package changes). `scripts/deliberate-buy.ts` becomes a launcher; operator docs and the STATE interim rule change | Runbook and STATE edits (AC-35) |

## Common Pitfalls

### Pitfall 1: A later commit makes an earlier fix unrevertible
> **Superseded by D-56 (2026-11-13, operator):** each finding is proven at its own last fix commit, so a later commit can no longer make an earlier fix unrevertible, and plans no longer add refactor commits, split table rows or order fixes for that reason. What remains from this pitfall is Pitfall 6: a converted test must reach its assertion through code that exists at the fix's parent commit. Kept below for the record.

**What goes wrong:** the R2 script reverts AUD-X's commits on the wave-gate tree, but a later commit edited the same hunks or imports a symbol only AUD-X introduced, so the revert conflicts (AC-11 fail) or the test dies on an import error (AC-09 fail).
**How to avoid:** behavior-neutral infrastructure first (new tables, new lock structures with today's semantics, new modules with no consumers), then one small `behavior:` commit per finding that switches behavior; tests live under `test/` and are never reverted. Run `revert-proof --check` for every finding already fixed in the wave at the end of each plan.
**Warning signs:** a plan's tasks say "refactor and fix X" in one commit; two findings' fixes edit the same function body.

### Pitfall 2: Rejection handler calls the signal stage function
**What goes wrong:** the second rejection during shutdown forces `process.exit(130)` and skips cleanup (AC-20).
**How to avoid:** a shared `beginControlledShutdown` with its own once-flag; rejections after the first only log.

### Pitfall 3: ALS store leaks into detached work
**What goes wrong:** a fire-and-forget alert or timer started inside a locked op later takes the lock and gets a false re-entrancy error, or, worse, a real nested acquire is missed because code used `enterWith`.
**How to avoid:** `run()` only; mark the holder inactive in `finally`; test a detached acquire after release (must succeed) and during the hold (must throw).

### Pitfall 4: The census stops seeing the lock
**What goes wrong:** rewriting `withNonceLock` as `export const withNonceLock = async (...) =>` or moving it makes every site "unlocked".
**How to avoid:** keep a function declaration in `src/utils/nonceAuthority.ts`; run `npm run check:census` after A1.

### Pitfall 5: Preflight migrates the live database
**What goes wrong:** the R10 operator step runs `migrateSchema` on `data/bot.db` (C3), making a one-way change (and making the DB unreadable by the `main` build) during a step everyone calls read-only.
**How to avoid:** decide Open Question 1 before Wave D; at minimum take a fresh SAFE-01 backup right before R10 and run R9 on that backup.

### Pitfall 6: A rewritten triage test cannot fail on the right assertion after a revert
**What goes wrong:** the GREEN test drives a code path that the revert removes (for example a new CLI flag), so the RED run fails on an argument error, which AC-09 counts as a failed proof.
**How to avoid:** drive tests through entry points that exist both before and after the fix (thin launcher for AUD-BUY-001; the real dashboard routes; the real boot).

### Pitfall 7: Fixing D-24 breaks the AUD-SCRIPTS-002 test
**What goes wrong:** the escalated SCRIPTS-002 test pins deliberate-buy as a signing script; after D-24 it reads "the failure changed" and the AC-06 gate fails the commit (C9).
**How to avoid:** the D-24 commit updates that test's expected rows (deliberate-buy no longer signs) and cites AUD-SCRIPTS-002 alongside AUD-BUY-001 and OD-26; record the edit as Phase 23 did for rail-test edits.

### Pitfall 8: GoPlus fields read with the wrong type or scale
**What goes wrong:** `is_locked` typed as a number (`is_locked: number; // 0 or 1` and `holder.is_locked !== 1` [VERIFIED: src/utils/safetyProviders/goplus.ts:24, :64]) never matches the documented `"1"`; `percent` summed against 80 instead of 0.80 always fails.
**How to avoid:** accept `"1"` or `1`; compare the summed fraction to `threshold / 100`; count burn addresses in our own code.

### Pitfall 9: The fork RPC key reaches the transcript or a committed file
**What goes wrong:** an agent runs the fork command with `ETH_FORK_RPC_URL=<url with key>` in its command line, or Hardhat output with the URL is committed.
**How to avoid:** the operator runs a single-line command in their own shell, wrapped by `verify-prod-untouched`, writing results to a file; the committed evidence carries block numbers and results only; scan the evidence for the URL host before commit.

### Pitfall 10: The probe folder beside the DB trips the data/ checks
**What goes wrong:** D-51 creates and removes a probe folder inside `data/` on every boot and every preflight; a leftover folder changes the `data/` listing that `verify-prod-untouched --manifest` compares, and under the rails any write inside `<repo>/data/` throws `RAIL_DATA_TRIPWIRE`.
**How to avoid:** tests of D-51 use a temp DB folder; remove leftovers before the probe (as ruled); name the folder distinctly (for example `.csb-db-probe-<pid>`); confirm the manifest check compares files only.

### Pitfall 11: Re-recording churn
**What goes wrong:** 20 of 21 recordings carry in-scope SUSPECT tags (AUD-DB-002 and AUD-DB-004 appear in most), so several fixes re-record the same files, and a re-record in the wrong commit fails `check:commits`.
**How to avoid:** re-record only inside the `behavior:` commit of the fix that changed the trace, and remove that fix's SUSPECT ID in the same commit; the AC-49 scan at Wave D confirms no in-scope tag remains.

### Pitfall 12: Public-route preemption assumptions
**What goes wrong:** treating a public transaction like a Flashbots bundle ("cannot land after its block") and signing the next nonce while it can still land.
**How to avoid:** for public sends, "can no longer land" only means mined, replaced, or nonce consumed (D-04/D-05); keep the lock until then.

## Code Examples

### Provider construction with timeout and static network (AUD-TX-008, AUD-TX-028)
```typescript
// Source: installed ethers 6.16.0 (provider-jsonrpc.js:335-345 staticNetwork; utils/fetch.js timeout setter)
import { FetchRequest, JsonRpcProvider } from 'ethers';
const req = new FetchRequest(rpcUrl);
req.timeout = rpcTimeoutMs;                       // default in ethers is 300000
const provider = new JsonRpcProvider(req, chainId, { staticNetwork: true }); // no shared eth_chainId probe
```

### Own bounded wait for the last target block (replaces `bundle.wait()`)
```typescript
// Pattern derived from the library source (index.js:385-405): it throws inside an async 'block' handler.
async function waitPastBlock(provider: JsonRpcProvider, lastTarget: number, boundMs: number, pollMs: number): Promise<'passed' | 'timeout'> {
    const deadline = Date.now() + boundMs;
    while (Date.now() < deadline) {
        const head = await withTimeout(provider.getBlockNumber(), rpcTimeoutMs, 'flashbots.wait.head');
        if (head > lastTarget) return 'passed';
        await sleep(pollMs);
    }
    return 'timeout';
}
// Then reconcileInclusion(hash, nonce, ...) decides included / reverted / landed-not-ours / not-landed.
```

### Pre-send hash for the write-ahead record
```typescript
import { keccak256 } from 'ethers';
const signedBundle = await flashbotsProvider.signBundle([{ signer: wallet, transaction: populatedTx }]);
const txHash = keccak256(signedBundle[0]);      // the transaction hash, known before any send
intents.appendSignedHash(intentId, txHash, populatedTx.nonce as number); // synchronous better-sqlite3 write
```

### Deliberate-buy instruction (D-24)
```typescript
// src/main.ts may use node:util (not stateful). One line for the operator:
//   npx ts-node src/main.ts --deliberate-buy --chain eth --token 0x… --amount 0.01
import { parseArgs } from 'node:util';
const { values } = parseArgs({ options: { 'deliberate-buy': { type: 'boolean' }, chain: { type: 'string' }, token: { type: 'string' }, amount: { type: 'string' } }, strict: true });
// Validate, pass into startMultiChainBot({ deliberateBuy }) after the lock; never persist it.
// The typed confirmation needs an interactive stdin; refuse when process.stdin.isTTY is false.
```

### Migration step list (revert-friendly)
```typescript
// Each step owns its version and runs in its own transaction; CURRENT is derived, not a separate constant edit.
const STEPS: { version: number; up(db: Database.Database): void }[] = [ /* v1..v7 as today, then v8+ */ ];
export const CURRENT_SCHEMA_VERSION = STEPS[STEPS.length - 1].version;
export function migrateSchema(db: Database.Database): void {
    for (const s of STEPS) {
        const v = db.pragma('user_version', { simple: true }) as number;
        if (v >= s.version) continue;
        db.transaction(() => { s.up(db); db.pragma(`user_version = ${s.version}`); })();
    }
}
```
Today's code sets `user_version` once at the end for all steps [VERIFIED: src/utils/dbSchema.ts:216]; converting to a list is a behavior-neutral infrastructure commit (same resulting schema) and makes each later step separately revertible.

## Bounds and defaults (Claude's Discretion; all sizing [ASSUMED] unless noted)

| Key (suggested) | Default | Derivation |
|-----------------|---------|-----------|
| `NONCE_LOCK_WAIT_MS` (routine waiters) | 300000 | Longest legitimate hold ≈ buy attempts (4) × (3 target blocks × 12 s + 45 s confirm window + 15 s RPC) ≈ 384 s worst, ≈ 240 s typical; a routine waiter that exceeds 5 min fails clean and alerts |
| `NONCE_LOCK_PRIORITY_WAIT_MS` (anti-rug waiters) | 150000 | Behind a routine holder: one "can no longer land" window (≈ 51 s); behind another anti-rug sell: 1 private attempt (≈ 60 s) + public fallback wait (≈ 60 s) |
| `PUBLIC_TX_WAIT_MS` (D-04 wait bound before D-05 replacement) | 60000 | ≈ 5 ETH blocks |
| Replacement bump | 12.5% on both fee fields | geth minimum 10% on both [CITED: go-ethereum #27616]; margin for rounding |
| `<PREFIX>_CONFIRM_DEPTH` | 3 | Matches today's public-route `tx.wait(3)` (STATE 23-22 note) |
| `RPC_TIMEOUT_MS` | 15000 (existing, now wired) | `RPC_TIMEOUT_MS=15000` [VERIFIED: .env.example:237] |
| `EXIT_NULL_QUOTE_ALERT_COUNT` (D-29) | 6 | 6 × the 5 s poll (`exitPollIntervalMs: 5000` [VERIFIED: src/config.ts:305]) = 30 s |
| `<PREFIX>_ANTIRUG_RETRY_BLOCKS` (D-40) | ETH 25 | ≈ 5 min of retries, several full escape attempts |
| eth_getLogs chunk | existing `<PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS` (ETH 10, others 500) | Reuse (C11) |
| `<PREFIX>_FACTORY_RESCAN_BLOCKS` (D-16) | ETH 3 | ≈ 36 s of blocks; other chains sized to ≈ 36 s at their block time |
| Tip step / floor per chain (D-17) | ETH 1 gwei / 1 gwei (unchanged from today's `priorityFeeStepGwei: 1`); other chains much lower | ETH unchanged avoids an ETH behavior change; non-ETH values need operator confirmation before those chains are enabled |
| `<PREFIX>_MAX_GAS_PRICE_GWEI` (base + tip, buys and routine sells) | ETH 100 | Money setting: affordability still clamps; confirm with operator |
| `<PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI` | ETH 300 | Must exceed the routine ceiling so an emergency sell lands in a spike; confirm with operator |
| `LP_LOCK_MIN_PCT` (D-15) | 80 | Ruled |
| `TELEGRAM_ALLOW_MODE` | none (required) | Ruled: no inferred default |

## Schema version plan (Claude's Discretion)

Assign numbers in landing order; do not hard-code numbers in plans, because AUD-DB-015's triage decides whether the owner step exists.

| Order | Change | Ruling | Wave | One-way? | R9 assertions beyond row counts |
|-------|--------|--------|------|----------|----------------------------------|
| 0 | Convert the if-chain to a step list (no schema change) | infra | W0-2 or A4 | no | schema identical before/after |
| 1 | `db_meta(owner_wallet)` | D-08 (if DB-015 confirmed) | A4 | yes | owner equals configured wallet |
| 2 | trades status lifecycle (failed-held → pending) | D-23 | B2 | yes | open-position count includes failed-held rows |
| 3 | amounts in wei (+ buy gas column) | D-21 | B2 | yes | exposure and daily loss equal the pre-migration values converted by hand |
| 4 | `buy_intents` + `synchronous=FULL` | D-12 | B3 | yes | table empty; existing rows untouched |
| 5 | exit_state rebuild: nullable `entry_price`, probe amount, decimals | D-29, D-30 | C2 | yes | every existing exit_state row preserved; rows lacking probe data flagged (Open Question 3) |
| 6 | partial-tier storage by target value (if EXIT-025 needs it) | D-36 | C3 | yes | completed tiers preserved |
| 7 | circuit-breaker persistence | D-43 | C5 | yes | no trip at migration |
| 8 | anti-rug dry-run evidence | D-45 | C5 | yes | table empty |

R9 mechanics: `scripts/backup-state.ts --verify <dated folder>` first; copy `bot.db` and `bot.db-wal` into `fs.mkdtempSync(os.tmpdir())` (never under `data/`, AC-58); migrate with the current build; assert counts, risk-query values and kill-switch state; migrate again (no change, AC-57); assert `assertDbOpenable(path, probe, { current: N − 1 })` throws `DB_REFUSED_NEWER_SCHEMA` (the Phase 22 guard at `src/utils/dbPath.ts` `assertDbOpenable`, which is exactly what an older build runs); delete the copy in `finally`; wrap the run in `verify-prod-untouched` (AC-59). Also report rows lacking `dex_name` (D-37). The SAFE-01 backup equals the live `data/` today (the Phase 23 gates ran with `--manifest`), so it is the right source.

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| `async_hooks` hand-tracking | `AsyncLocalStorage.run` (stable since v16.4.0; `snapshot()`/`bind()` stable in v22.15.0) | Node 16 / 22.15 | Standard, safe owner tracking [CITED: nodejs.org/api/async_context.html] |
| Process crash on unhandled rejection only with a flag | Default `--unhandled-rejections=throw` | Node 15 | A listener is required to contain; the listener also hides crashes, so source fixes matter |
| ethers v5 `WebSocketProvider` reconnect recipes | ethers v6 has no built-in reconnect; supply a creator and own the lifecycle | ethers 6 | Owner pattern is necessary, not optional |

**Deprecated/outdated in this repo:** `MEV_MAX_PRIORITY_FEE_GWEI` (the legacy buy cap, replaced by leg-specific ceilings; deleted by D-17); the dead approve paths (`simulateSell`, `maybeApproveForChain`).

## Assumptions Log

| # | Claim | Section | Risk if wrong |
|---|-------|---------|---------------|
| A1 | ETH block time 12 s used in every sizing formula | Pattern 2, Bounds | Bounds off by a small factor; adjustable keys |
| A2 | Default lock-wait bounds 300000 / 150000 ms | Bounds | Too short: routine ops fail clean too often; too long: a stuck op blocks routine exits longer before alerting |
| A3 | Gas ceilings ETH 100 / 300 gwei | Bounds | Too low: buys or emergency sells refused in spikes; too high: overspend capped only by affordability. Operator should confirm |
| A4 | Non-ETH tip steps and floors | Bounds | Only matters when BSC/Base/Arbitrum are enabled (deferred) |
| A5 | `buy_intents` column set and states | Pattern 4 | Planner may adjust; the ruling fixes only token, chain, nonce, hashes |
| A6 | Linux/macOS lock paths | Pattern 7 | The operator runs Windows; CI on Linux needs the Linux path to exist and be writable |
| A7 | Worktree with junctioned `node_modules` works for vitest and the rails | Pattern 12 | If not, fall back to an in-place revert with tree-hash restore verification |
| A8 | Anti-rug retry bound 25 blocks, null-quote alert after 6, rescan 3 blocks | Bounds | Alert noise or slower detection; adjustable |
| A9 | `C:\ProgramData` exists on the operator machine at that drive letter | Pattern 7 | Verified on this machine only; a different system drive would need a different constant |

## Open Questions (RESOLVED)

All five questions are settled (2026-11-13): Q1 and Q2 by operator rulings recorded in `24-CONTEXT.md` §"Rulings after research", Q3 as an informational fact in the same section, Q4 and Q5 by plans. Each is marked in place below.

> **Plan numbers below refer to the superseded 64-plan set.** The phase was re-planned into 21 plans (operator direction and D-56, 2026-11-13); `24-FIX-PROTOCOL.md` sections 12 (entry → plan) and 13 (ruling → plan) give the current plans. For the names used below: old 24-43 and 24-42 are now 24-14; 24-59 and 24-58 are now 24-21; 24-11, 24-12, 24-13 and 24-60 are now 24-04; 24-06 is now part of 24-02; 24-47 is now 24-17; 24-02 and 24-04 are now 24-02; 24-14 is now 24-05.

1. **R10 preflight migrates the live database (C3, Pitfall 5).** — **RESOLVED by D-54** (24-CONTEXT §Rulings after research: make preflight not write). Implemented by 24-01 (finding AUD-DB-026 and card OD-74 recorded), 24-43 (read-only preflight that reports a pending upgrade, and the backed-up `npm run db:upgrade`), and 24-59 (the R10 operator run on the read-only preflight, after a fresh verified backup and with the baseline manifest compare).
   - What we know: `src/preflight.ts:49` imports `./utils/db`, which runs `migrateSchema` at import on `data/bot.db`.
   - What's unclear: whether the operator accepts that the R10 step applies all Phase 24 migrations (one-way, and the `main` build then refuses the DB), or wants preflight made read-only (a behavior change with its own finding and ruling).
   - Recommendation: re-surface to the operator before Wave D as a plain notice. Safest path: register it as a finding, rule it, and at minimum take a fresh SAFE-01 backup immediately before R10 and run R9 on that backup.

2. **V3 rug fixture for the OD-14 replay (C6).** — **RESOLVED by D-55** (24-CONTEXT §Rulings after research: capture a V3 rug first). Implemented by 24-11 (read-only capture script), 24-12 (the operator's capture run, or the operator's acknowledged gap recorded verbatim), 24-60 (the OD-14 replay's V3 case, which fails by name unless a fixture or an acknowledgement exists) and 24-13 (the D-49 premise check).
   - What we know: only the V2 HORSE rug fixture is populated.
   - Recommendation: run the replay on V2 and the LADYS position; report V3 coverage as a gap to the operator under D-49 (capturing a V3 rug needs a real removal transaction found on an archive node). (Superseded by D-55: a V3 rug is captured first.)

3. **Existing open positions under D-30.** — **RESOLVED (informational, no ruling needed)**: 24-CONTEXT §Rulings after research records that a file copy of the live database on 2026-11-13 holds 2 trades, both `sold`, and 0 `exit_state` rows. 24-06's R9 report counts open positions (`open_positions`) on every real-DB-copy run, and 24-47 re-baselines any open position found at fix time as an unbaselined monitor (D-29) with an alert that its stop-loss history resets.
   - What we know: old baselines were computed with a probe that is not stored (AUD-EXIT-015); D-30 changes the probe definition.
   - Recommendation: the R9 check reports whether the real DB holds open positions; if any, re-baseline them as unbaselined monitors (D-29) with an alert, and tell the operator their stop-loss history resets.

4. **AC-49 scope for AUD-SCRIPTS-002.** — **RESOLVED by plan 24-02**: rule 3 of `check.ts --stage phase24` treats an entry closed by an escalation to a later phase (AUD-SCRIPTS-002, ESC-SCRIPTS-01) as covered by a recorded operator escalation, and rule 9 (the AC-49 scan) exempts such escalated IDs from "no knownBug names an in-scope ID"; both rules have pass and fail self-test cases.
   - What we know: it is in the population (A′) but closed by an escalation to Phase 29, and its `knownBug` must stay.
   - Recommendation: the Phase 24 register check treats escalated entries as out of scope for the "no knownBug names an in-scope ID" rule; state this in the check's self-test.

5. **Where the R2 re-run runs (worktree vs in-place).** — **RESOLVED by plans 24-04 and 24-14**: 24-04 Task 2 proves the worktree mode (`--smoke`) on a real test of this repository, and 24-14 Task 1 runs the full `revert-proof.ts AUD-TX-001 --worktree` proof on the first real fixed finding before any wave gate relies on the mode; if the worktree run fails where the in-place run passes, the gates use the in-place mode in a fresh clone (documented in 24-04). (Plan numbers here are from the superseded 64-plan set. Under D-56 the reversal is a plain `git apply -R` of the finding's own fix diff at its last fix commit, with no three-way apply; the worktree mode is proven by 24-02 Task 7's `--smoke` and on the first real finding by 24-05 Task 1.)
   - Recommendation: prove the worktree approach in W0-2 with one real finding before relying on it.

## Environment Availability

| Dependency | Required by | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node 22.16.0 (absolute path) | Everything | ✓ | v22.16.0 | — |
| Git with full history | Revert script, commit gate | ✓ | (repo clean on `phase-24-capital-safety-fixes`) | — |
| Hardhat 2.26.0 | Fork run | ✓ | 2.26.0 | — |
| Mainnet archive RPC (`ETH_FORK_RPC_URL`, shell only) | R8 fork run | ✗ (operator supplies) | — | None: blocks W0-4 and every D-49 fix |
| SAFE-01 backup `C:/Users/jackc/crypto-snipe-bot-backups/2026-11-06` with `MANIFEST.json`, `SHA256SUMS`, `data/bot.db`, `-wal`, `-shm` | R9 | ✓ | created 2026-11-07 | — |
| `C:\ProgramData` writable by Users | D-07 | ✓ | ACL verified | — |
| Interactive terminal | D-26 typed confirmation (operator only) | operator | — | Refuse when not a TTY |

**Missing dependencies with no fallback:** the archive RPC URL (operator action before W0-4).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 4.1.1, projects `unit`, `integration`, `realpath`, `fork` |
| Config file | `vitest.config.*` (projects; fork uses `test/rails/setup-fork.cjs` and `test/fork/setup.ts`) |
| Quick run command | `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"; node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage/<ID>.test.ts` |
| Triage flip gate (AC-06) | `node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage --reporter=json --outputFile=<tmp>` then the flip checker |
| Full suite command | `node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "<backup>/MANIFEST.json" --require-ledger --expect-projects unit,integration,realpath -- node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=json --outputFile=<tmp>` (the Phase 23 gate form; ~200 s, 210 files at the end of Phase 23) |
| Fork command (operator) | single line: set `ETH_FORK_RPC_URL` in the shell, then the same wrapper around `npm run test:fork` |

### Phase Requirements → Test Map
| Req | Behavior | Test type | Automated command / file | Exists? |
|-----|----------|-----------|--------------------------|---------|
| CAP-01 | Landed buy held and armed after post-submit error (V2, V3, deliberate) | realpath | `triage/AUD-BUY-002.test.ts`, `AUD-BUY-001.test.ts` (converted) | ✅ RED today |
| CAP-02 | No `amountOutMin = 0` reaches the broadcaster | realpath | `triage/AUD-BUY-003.test.ts` + new deliberate-leg case | ✅ / ❌ new case |
| CAP-03 | Private sells carry the OD-14 floor | realpath + fork | `triage/AUD-EXIT-001.test.ts`; OD-14 replay file | ✅ / ❌ replay |
| CAP-04 | One `chain:token` → one submission; k+1 → k | realpath | `triage/AUD-BUY-004.test.ts`, `AUD-BUY-010.test.ts` + AC-29 address-case and two-chain cases | ✅ / ❌ new cases |
| CAP-05 | Crash classes fixed at source; global handler alerts and shuts down once | realpath (railed children) | `triage/AUD-ANTIRUG-002`, `AUD-API-008`, `AUD-TX-009`, `AUD-BUY-005` + new global-handler and AC-20 tests | ✅ / ❌ new |
| CAP-06 | Invalid numeric env fails boot via one parser | unit + realpath env matrix | `triage/AUD-DB-001.test.ts`, `test/realpath/env/envMatrix.test.ts`, new parser tests | ✅ / ❌ new |
| CAP-07 | Monitor arms without initial price; retries and alerts | realpath | `triage/AUD-EXIT-002.test.ts` | ✅ |
| CAP-08 | Decimals 0/6/9/18; entry 0 rejected | realpath + fork (UFV-09) | `triage/AUD-EXIT-003.test.ts`, `AUD-EXIT-015.test.ts` | ✅ |
| CAP-09 | Empty allowlist denies; modes behave as ruled | realpath | `triage/AUD-BUY-006.test.ts` | ✅ |
| CAP-10 | Nested acquire throws; bounded wait alerts and removes waiter | realpath | `triage/AUD-TX-001.test.ts`, `AUD-TX-003.test.ts` + AC-22/AC-23 cases | ✅ / ❌ new |
| CAP-11 | Anti-rug signed before the next buy attempt; arrival order | realpath | `triage/AUD-TX-003.test.ts`, `AUD-EXIT-014.test.ts` + AC-24 two-sell case | ✅ / ❌ new |
| CAP-12 | Stop/Start keeps anti-rug armed | realpath (real boot) | `triage/AUD-API-002.test.ts` | ✅ |
| CAP-13 | N reconnects → one provider, baseline listener counts, rug log during disconnect acted on once | realpath | `triage/AUD-ANTIRUG-001`, `-002`, `-025`, `AUD-BUY-008` + AC-42/AC-43 cases | ✅ / ❌ new |
| CAP-14 | Kill at four points → one tracked position or none | realpath (railed children) | `triage/AUD-DB-004.test.ts` + new kill-point test | ✅ / ❌ new |
| CAP-15 | Approvals private, capped, under the lock | realpath | `triage/AUD-EXIT-004.test.ts` + approve-at-buy case | ✅ / ❌ new |
| CAP-16 | Deleted functions and imports absent | realpath (static) | `triage/AUD-BUY-007.test.ts`; `npm run check:census` | ✅ |
| CAP-17 | Register: zero confirmed S0/S1 outside fixed/verified/escalated | tool | `check.ts --stage phase24` (new) | ❌ W0-1 |
| CAP-18 | Second process refused under different user/HOME/USERPROFILE/cwd; force-kill recovery | integration (railed children) | `test/integration/processLock.test.ts` + new AC-25 env cases | ✅ / ❌ new |
| R2 | RED→GREEN twice each, labelled failure | tool | `scripts/revert-proof.ts <ID>` | ❌ W0-2 |
| R8 | UFV-01..09, OD-14 replay, pinned blocks | fork | `npm run test:fork` (operator) | partial (files exist; never run) |
| R9 | Real-DB copy migration | tool | new `scripts/check-real-db-migration.ts` under the wrapper | ❌ |
| R11 | Census at every gate | tool | `npm run check:census` | ✅ |
| R12 | No probe file in OS temp after return, throw, kill | realpath (railed child) | new test | ❌ |
| R13 | Sentinel key/token in every encoding never logged or sent | realpath | new test | ❌ |

### Sampling Rate
- **Per task commit:** the finding's own triage file (quick command), plus `revert-proof --check` for the wave's already-fixed findings.
- **Per fix commit:** the AC-06 triage flip gate.
- **Per plan:** `npx tsc --noEmit`, `check:census`, `check:commits`, `check:recordings-compared`, `check:realpath-mocks`.
- **Per wave gate:** full railed suite under `verify-prod-untouched`, all checks above, `check.ts --stage phase24` on the merged tree, and the independent R2 re-run by an agent that wrote none of the wave's fixes, output committed.
- **Phase gate:** all of the above green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `.planning/audit/inputs/phase24-population.json` and `check.ts --stage phase24` with self-test cases (AC-01..AC-08)
- [ ] `scripts/revert-proof.ts` with self-test on a throwaway repo (AC-09..AC-15)
- [ ] `test/realpath/harness/fixedBug.ts` (helper) and the AC-06 flip checker
- [ ] Shared env parser module with unit tests (no consumers)
- [ ] 14 candidate triage tests or NOT-A-BUG records
- [ ] Fork replay test files for OD-14, D-34 taxed token, D-42 V3 lock prevalence; `hardhat_reset` failure made fatal

## Security Domain

`security_enforcement` is absent from `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (Telegram intake as an input authority) | Explicit allow mode, empty denies (D-10) |
| V3 Session Management | no change | Existing dashboard session (OD-66 is Phase 29) |
| V4 Access Control | yes | Dashboard Stop/Start and sells keep their auth; per-buy override typed by the operator only (D-26) |
| V5 Input Validation | yes | Shared strict env parser (D-19/D-22); Host header parsed in a try with 400 on failure (AUD-API-008); CLI args through `parseArgs` strict |
| V6 Cryptography | no new crypto | Signing stays in ethers; no hand-rolled crypto |
| V7 Error handling and logging | yes | Redact bot token and RPC key at the two sites (D-50) for every encoding in AC-66 |
| V14 Configuration | yes | Machine-wide process lock (D-07); DB owner check (D-08); no runtime switch restoring old behavior (AC-69) |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard mitigation |
|---------|--------|---------------------|
| Unauthenticated malformed request kills the process (AUD-API-008) | Denial of service | Parse inside try; answer 400 and destroy the socket |
| Unauthorized Telegram source triggers buys (AUD-BUY-006) | Spoofing / Elevation | Explicit mode key; deny on empty |
| Second process signs around the in-process lock (AUD-TX-026) | Tampering | Machine-wide exclusive lock keyed by wallet |
| Secrets in logs and Telegram (AUD-DB-009/010) | Information disclosure | Site-level redaction of path, query, userinfo and percent-encoded forms |
| Trade data copy left in OS temp (group H) | Information disclosure | Probe copy beside the DB, cleaned at start |
| Public approval leaks sell intent (AUD-EXIT-004) | Information disclosure / Tampering (sandwich) | Private, capped approvals through the lock (D-31) |

## Sources

### Primary (HIGH confidence, read this session)
- Repository code: `src/utils/nonceAuthority.ts` (full), `src/utils/mevStrategies/reconciliation.ts:1-120, 174-224, 454-701`, `src/utils/mevStrategies/flashbots.ts:100-392`, `src/utils/txManager.ts`, `src/utils/processLock.ts` (full), `src/main.ts` (full), `src/utils/dbSchema.ts` (full), `src/utils/dbPath.ts:150-285`, `src/utils/db.ts:1-60`, `src/utils/provider.ts` (full), `src/bot.ts:200-300, 872-1200, 1525-1685, 2179-2364`, `src/anti-rug/detector.ts:640-960`, `src/exitEngine.ts:455-500`, `src/telegramListener.ts:53-78`, `src/utils/safetyProviders/goplus.ts:24,64-69`, `scripts/signing-census-exceptions.json`, `scripts/check-signing-census.ts` (lock recognition), `scripts/check-commit-taxonomy.ts` header, `scripts/verify-prod-untouched.ts` header, `scripts/deliberate-buy.ts`, `test/realpath/harness/knownBug.ts`, `test/realpath/triage/AUD-TX-001.test.ts`, `AUD-SCRIPTS-002.test.ts`, `test/unit/sourceTextGate.test.ts`, `test/unit/rails/envExampleSync.test.ts`, `test/fork/setup.ts`, `test/fork/helpers/*`, fork fixtures, `.planning/audit/inputs/*`, `.planning/audit/decisions/OD-14.json`, `OD-17.json`, all 106 population finding files (summarized by script)
- Installed library sources: ethers 6.16.0 (`provider-websocket.js`, `provider-jsonrpc.js`, `utils/fetch.js`, `abstract-provider.js`), @flashbots/ethers-provider-bundle 1.0.0 (`build/index.js:380-420`)
- Commands run: `npm run check:census` (24 sites, floor 24, 0 problems); `icacls C:\ProgramData`; `node -e` version checks

### Secondary (MEDIUM confidence, official docs)
- https://nodejs.org/api/async_context.html — AsyncLocalStorage stability, propagation, `enterWith` caveat
- https://nodejs.org/api/process.html#event-unhandledrejection — default throw mode, uncaughtException guidance
- https://www.sqlite.org/pragma.html#pragma_synchronous — FULL vs NORMAL in WAL, durability across application crashes
- https://docs.gopluslabs.io/reference/response-details — `lp_holders` fields, `percent` scale
- https://github.com/ethereum/go-ethereum/pull/27616 and issue #23616 — replacement requires both fee fields bumped, default 10%
- https://github.com/Uniswap/v3-periphery (SwapRouter.sol) and https://jeiwan.net/posts/public-bug-report-uniswap-swaprouter/ — unspent ETH stays in the router; refundETH via multicall

### Tertiary (LOW confidence)
- Numeric defaults in the Bounds table (formula-sized, [ASSUMED])

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — nothing new is installed; every API was checked in the installed source.
- Architecture and ordering: HIGH for the dependencies found in code (C1–C11); MEDIUM for the plan split (a planner choice).
- Pitfalls: HIGH — each is tied to a line of code, a gate's source, or a measured Phase 23 note.
- Bounds: LOW — sized by formula; the gas ceilings in particular need operator confirmation.

**Research date:** 2026-11-13
**Valid until:** 2026-12-13 for the code facts (re-check after any merge into the phase branch); library facts are pinned to installed versions.
