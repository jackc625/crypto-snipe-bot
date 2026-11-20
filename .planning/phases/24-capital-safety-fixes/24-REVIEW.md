---
phase: 24-capital-safety-fixes
reviewed: 2026-11-20T17:47:09.291Z
depth: deep
files_reviewed: 96
files_reviewed_list:
  - .env.example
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
  - tsconfig.fork24.json
  - vitest.config.ts
findings:
  critical: 18
  warning: 57
  info: 59
  total: 134
  necessity: 5
status: issues_found
---

# Phase 24: Code Review Report

**Reviewed:** 2026-11-20
**Depth:** deep (workflow.code_review_depth)
**Files reviewed:** 96 production files, the whole Phase 24 diff `3b7f30c1..HEAD` in src/, scripts/, dashboard/src/ and config (2 more files were deleted in the phase and checked for leftover importers)
**Status:** issues found

## How this review was run

The workflow's automatic scope (SUMMARY key-files plus the task-commit union) missed 14 changed production files, among them the Emergency Sell All backend and 7 dashboard files, because their SUMMARY file lists did not parse. With the operator's agreement the scope was set to every production file in the phase diff (98 files, about 30,600 changed lines). A single reviewer cannot read that at deep depth, and the workflow would have downgraded it to standard. So seven gsd-code-reviewer agents each reviewed one subsystem slice in parallel, read every file in their slice in full and followed call chains into the other slices. Their read logs are at the end. No tests were run and no source was changed.

Finding IDs are renumbered across the slices; each finding keeps its slice and reviewer ID (map at the end). Operator rulings D-249 to D-252 (24-CONTEXT.md, from the phase security gate) were in every reviewer's context: R2 CR-01 is the D-250 item (T-24-11805), and R7 reviewed the two D-251 gate-tool commits (both sound; one silent-ignore gap, R7 WR-04).

These are the reviewers' findings as written. They have not yet been independently verified.

## Summary by slice

### R1: buy path and boot

I read all 13 files in full. bot.ts was read end to end, all 5592 lines. The two files deleted in this phase (`src/utils/safetyProviders/honeypotIs.ts`, `src/utils/blocklist.ts`) have no remaining importer in `src/`, `scripts/` or `dashboard/`. The only references left are deliberate absence checks in `test/realpath/triage/AUD-BUY-013.test.ts` and `AUD-BUY-032.test.ts`, plus stale keys in `vi.mock` factories (IN-05).

The D-12 intent machinery (write-ahead row in the lock, `onSigned` before any send, chain-truth `decideIntent`, boot reconcile, per-block watchers) and the D-13 claim and reservation hand-over hold up under tracing. The races I traced between the boot reconcile and a live snipe all end safe: a resolved intent makes `appendIntentHash` throw before any send, and `insertTradeAndLinkIntent` refuses a resolved intent. V2 and V3 `minOut` go through `floorFromQuote` everywhere, and `refundETH` is in the V3 multicall.

The defects are at the edges:
- **Boot:** after the listeners and the resume are running, a boot failure kills the bot with a stderr line only.
- **Alerts:** critical alerts carry raw error text into Telegram legacy Markdown, so they are dropped.
- **Deliberate buy:** the public leg signs a second, public transaction without re-reading pause or the circuit breaker (D-26).
- **Shutdown:** nothing stops new buys from being signed after a shutdown begins, including the controlled shutdown after an uncaught exception (D-63).
- **Safety gates:** the honeypot bytecode gate reads only EIP-1967 proxies.
- **Telegram alpha routing:** a V3 alpha drop gives up on the first fee tier.

The necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) was read and applied.

### R2: exit engine

All 10 files were read in full (src/exitEngine.ts is 4,989 lines; see the read log). The routine private-sell floors (D-28/D-59), the V3 public fallback's refusal of a 0 floor, the exit attempt rows written before signing, the boot and per-block chain-truth reconciliation, D-92's public capped fallback approval, the V2 sells using the fee-on-transfer-safe router call, and Emergency Sell All's 15% floor with a fresh quote taken inside the lock all match their rulings.

These findings change real money outcomes:

1. **CR-01 (D-250, as instructed):** the V2 public fallback can still send amountOutMin 0, for every exit reason. There are three build sites, plus a takeover send that reuses the same floor. I checked every other sell path. The only other sells that reach the broadcaster at 0 are the anti-rug private sell and the D-03 upgraded exits, which are allowed. On passthrough chains the anti-rug "private" sell is really a public send (IN-03).
2. **CR-02:** the V2 public fallback takes its floor from the gross reserve quote, not the net-of-tax quote 24-16 introduced. When a token's sell tax exceeds the 5% routine slippage (the buy gate allows up to 10%), the fallback reverts on chain every time.
3. **CR-03:** with default settings, the 60 s watchdog abort guarantees the public fallback is never reached after a missed private sell. This applies to the anti-rug path and to worker-driven routine exits. The "guaranteed exit" is dead on the paths that need it most.
4. **CR-04:** a force-sell or Emergency Sell All refused because a partial sell holds the token's sell lock leaves the position's exit monitor cleared. Stop-loss, trailing and urgency stay off until a restart.
5. **CR-05:** the no-double-sell guard runs after the wallet lock is released. Any other transaction that takes the freed nonce makes the guard read "inconclusive". The fallback is then skipped, a failure is counted, and the private exit attempt can never resolve. That permanently blocks partial take-profits for the position.

Per the operator's D-250 instruction, the V2 fallback fix (CR-01) and the gross-quote fix (CR-02) belong in the same change, at the same lines.

The necessity rubric was read (`~/.claude/gsd-core/references/necessity-review.md`); one necessity finding (WR-08).

### R3: anti-rug detector and WebSocket owner

I reviewed the per-chain `ChainWsOwner` (reconnect loop, opening deadline, heartbeat, generations, re-attach, owner backfill), the anti-rug detector (registry, rug events, act-once claim, V3 Burn/Collect pairing and grace bound, signal evaluation, confirm gate, pending escapes, processed checkpoint, chunked backfill, HTTP fallback), the persisted circuit breaker, the dry-run evidence recorder and the smaller support modules. Operator rulings D-38..D-45, D-62 and D-249 were taken as intended behaviour. The V3 two-quote signal 3 (D-249), the breaker's once-per-event count, its persistence and the boot alert, the D-62 heartbeat guard and the V3 position-keyed Burn/Collect pairing all do what their rulings say.

The main problems are in the D-41 checkpoint and in what happens when an evaluation fails:

- **CR-01:** after a restart with two or more open positions, only the first registered position's downtime window is backfilled. The first registration's backfill moves the processed checkpoint to the head using a filter that names only that position's pair. A rug on any other held position while the bot was off is never seen.
- **CR-02:** a rug whose evaluation hits one RPC error (verdict `unknown`) is closed as "handled-safe" at the next block. The checkpoint then moves past it, so nothing ever evaluates it again. The code calls this "fail-closed" but it fails open.
- **CR-03:** with the ETH default `confirmBlocks = 1`, the confirm gate silently drops a confirmed rug if its re-read throws. A `getBlockNumber` failure after the event is claimed loses it the same way. D-40 says an unsafe verdict stays pending and is retried each block.
- **CR-04:** the first WebSocket connection of each chain has no opening deadline (only reconnect attempts have one). A boot-time connect that stalls before `open` leaves the chain with no anti-rug subscription, no reconnect and no Telegram alert.

The six warnings are robustness gaps in the same area: a silent re-attach failure while the checkpoint keeps advancing, a race between the backfill's head and the moment the subscription goes live, in-memory escapes lost on restart, duplicated HTTP pollers, and an open-then-close race in the owner.

The necessity reference (`~/.claude/gsd-core/references/necessity-review.md`) was read. No finding met its evidence rule, so `necessity: 0`. Tests were not run, as instructed. The AUD-ANTIRUG-005 real-path tests (`test/realpath/triage/AUD-ANTIRUG-005.test.ts`) each use a single position, which is why CR-01 passes them.

### R4: wallet nonce lock, tx settle, MEV relays

I read all ten files in full. The lock's core state machine is mostly sound. Every state change happens in one synchronous step, waiters are removed when their timer or signal fires, re-entrancy is detected through AsyncLocalStorage, and the D-93 run hold has a bound. The 12.5% replacement rule (`replacementBid`) is correct on both EIP-1559 fields and on a legacy gas price.

The defects are in the D-57/D-58 takeover and in the settle loop's edge paths:

1. **The Flashbots taker loses the race and then misreports it.** A Flashbots anti-rug taker treats a race lost after its bundle was signed as `landed-not-ours`. The exit's no-double-sell guard then skips the public fallback, so the anti-rug sell does not happen. Under D-58(b) the settling transaction is usually about to mine, so this is the common case.
2. **The takeover ignores which chain a nonce belongs to.** The lock is keyed by wallet address only, and one PRIVATE_KEY signs on every chain. A settle on chain A can lend its nonce and fee bid to an anti-rug op on chain B.
3. **All three lost-race re-sign paths read the next nonce through ethers' 250 ms cache.** The codebase documents this hazard itself (reconciliation.ts:1238-1243, exitEngine.ts sendAsTakeover), but these paths still use the cached read.

The warnings cover four cases:
- The lock is released while a transaction can still land at its nonce (bloXroute's last attempt, a passthrough broadcast that timed out).
- A dead Flashbots takeover hash permanently turns off the lender's D-05 replacement ladder.
- A failed replacement broadcast is retried silently every poll, and the hash list grows each time.
- Block reads that failed are counted as empty scans, so our own mined transaction can be reported as `nonce-consumed`.

The tests that cover lost races (`test/realpath/triage/AUD-TX-002.test.ts:780`) only drive the case where the race is lost before the taker signs. No test covers a Flashbots taker losing after it signed, which is how BL-01 passes a green suite.

The necessity rubric was read (`$HOME/.claude/gsd-core/references/necessity-review.md`); there is one necessity finding.

### R5: database, settings, risk limits, redaction

I reviewed all 12 files in full. I started from `git diff 3b7f30c1 HEAD` and followed the call chains into the code that uses them: `src/anti-rug/exitTrigger.ts`, `src/anti-rug/detector.ts`, `src/utils/mevStrategies/reconciliation.ts` and `flashbots.ts`, `scripts/db-upgrade.ts`, `scripts/preflight.ts`, `scripts/check-real-db-migration.ts` (header) and the db callers in `src/bot.ts`. I did not run any tests or the bot, and I did not open `data/` or `.env`.

What holds up:
- **wei amounts.** Every reader goes through `amounts.ts`, which only accepts integer text. The sums are BigInt.
- **Schema 10 unit rule.** It is keyed on action and column. I checked it against the pre-phase writers at `3b7f30c1`: buy rows stored decimal ETH (`snipeAmount` or `formatEther`), and sell rows stored wei for `amount_out` and `gas_cost` and token units for `amount_in`. It matches.
- **Cost-share function.** There is one, `positionCostShares`. A closed position's last row takes the remainder, so its charges add up to exactly its cost and buy gas.
- **Daily-loss threshold.** The 1e6/1e8 scaling is correct.
- **DB owner check.** It runs as an IMMEDIATE transaction and only claims a NULL owner.
- **Machine-wide lock.** The process lock no longer reads any environment value.
- **Preflight CLI never loads db.ts.** I traced its static and `require()` import graph: `db.ts` is never reached, and the database step reads only a probe copy beside the database (D-51, D-54).
- **db:upgrade is atomic.** It runs `migrateSchema` and the legacy upgrade inside one `BEGIN EXCLUSIVE`, so a failure in a middle step rolls back as a whole.
- **Redaction.** It covers userinfo, path, query and fragment, plus raw, percent-encoded and decoded forms of every configured secret, matched case-insensitively.

The main problems:
1. **CR-01 (blocker).** The strict parser accepts timing values that switch off the exit safety mechanisms. `WATCHDOG_BUDGET_MS=60` (someone thinking in seconds) aborts every anti-rug exit 60 ms after it starts, before it can sign.
2. **WR-01.** `ANTIRUG_LP_REMOVAL_PCT=100` is accepted and can never trip signal 1.
3. **WR-02.** db.ts's "refuse an older schema" path closes a read-write WAL connection. That checkpoints the live database, which breaks the D-54 claim that loading the module never changes it. The live database is still at schema 7, so this is the path an accidental `npm start` would take.
4. **WR-03.** Schema 10 is not idempotent on its own. Today it is safe only because every caller wraps it.
5. **WR-04.** A pending position with an unknown token total reads as zero exposure.
6. **WR-05.** Five numeric MEV keys bypass the strict parser.
7. **WR-06.** `.env.example` still tells the operator that `MAX_TOTAL_EXPOSURE` adds ETH and BNB together.

### R6: dashboard API and frontend

I read all 25 files in full, plus the diff of each against 3b7f30c1. I followed the call chains that correctness depends on:
- `src/exitEngine.ts`: executeFullSell, the budget hooks, the sell builder's budget checks, FullSellReport.
- `src/utils/exitBudget.ts`, `src/chainStop.ts`, and `src/utils/provider.ts` (the WS owner's pause and resume).
- `src/bot.ts`: onRestart, startDexListener, onUncaughtException.
- `src/utils/nonceAuthority.ts`: the stuck marks and lock keying.
- `src/riskManager.ts`: getRiskLimits and the daily-loss helpers.
- `src/utils/db.ts`: getPnL and getTradeIdForPendingToken.
- `src/api/middleware/auth.ts`, `dashboard/src/hooks/useApi.ts`, ConfirmDialog, Layout and App.
- The dashboard build config (`dashboard/tsconfig.json`, `dashboard/package.json`, `dashboard/dist`).

**What holds up.** The core D-48 and D-46 mechanics are in place:
- The pause is set before selection.
- One job is reused on a second press.
- Each position's budget starts at its first locked body.
- A sell that expires after it was signed is marked settling and its outcome is written in late.
- A job reads finished only when no position is active.
- The selection uses `status='pending'`, so failed-held positions are included.
- Stop pauses only kind `'dex'` subscribers plus the HTTP pollers, and Start is idempotent.
- The WebSocket upgrade parse is wrapped in a try.

**What does not hold up:**
- **The job's error and blocked paths.** One thrown position aborts every later position and can leave a job "running" forever. A wallet that stays stuck keeps the job alive, so later presses are answered with the old job and positions acquired since are never selected. The stuck-mark check ignores the chain.
- **The "given up at budget" path is not final.** A sell can still be signed after the job has marked the position `failed-held: budget-expired`.
- **The dashboard does not show the operator the truth in several places:**
  - A failed emergency pause is never shown.
  - The Stop note claims protection it does not check.
  - The Anti-Rug tile's empty state always says "monitoring is active".
  - When the value is unavailable, the P&L column shows the whole cost as lost.
  - The 24h P&L stat card is computed on the wrong basis.
  - The fail-closed 503 from GET /pause is discarded.
  - The Resume button stays stuck on "Resuming..." after its first use.
- **The WebSocket upgrade socket has no error listener during rejection.**
- **The served dashboard is a May 27 build that predates Phase 24.** `dashboard/tsconfig.json` makes every `tsc -b` emit `.js` copies into `src`, which Vite resolves before `.tsx`.

**No Critical grade.** No finding here, on its own, signs a wrong transaction or loses funds in the normal path. The money-adjacent ones (WR-01 to WR-05, WR-07, WR-17) are Warnings with concrete fixes. I did not grade them down: each needs an unusual precondition (an unexpected throw, a persistent stuck mark, a pause write failure, a reconnect window) or affects only what the operator sees.

**Tests checked.** The realpath triage test for AUD-API-004 drives the real job and exit path. No test covers the WR-01, WR-02 or WR-04 paths. `test/integration/api/controls.test.ts` mocks db, exitManager and exitEngine, so it is no evidence for the job's selling behavior.

**Necessity.** I read `$HOME/.claude/gsd-core/references/necessity-review.md` and applied it. There is one necessity finding (IN-03).

### R7: operator scripts, proof and gate tools, config

All 15 files were read; the read log at the end lists the ranges. I ran no script, no test and no Vitest. Everything below comes from reading code, grep and git.

**D-251 verdicts (T-24-12002):**

- **34c1020d (`scripts/check-commit-taxonomy.ts`, the `Ratifies:` rule, D-225): sound. It cannot wave through an arbitrary recording change.** A ratification is accepted only when all of these hold:
  - the ratified commit is a judged non-merge commit with a `protected-change-not-behavior` violation;
  - it is an ancestor of the ratifying `behavior:` commit;
  - it has not been ratified already;
  - it shares at least one cited ID with the ratifier, and that ID's register record is in both commits' own trees (`check-commit-taxonomy.ts:487-503`).

  Merge-commit violations (WR-27) cannot be ratified, because `judgedSet` holds non-merges only. A ratifier with an unknown ID still fails through `judgeIds`. Every lookup that was not done reads as `false`, so it fails closed.

  The real use passes all of these: 4fd260b8 ratifies c2e0e19, both cite AUD-ANTIRUG-003, and 4fd260b8 is a descendant of c2e0e19. The rule gives no more power than labelling the original commit `behavior:` would have.

  One gap remains (WR-04). A malformed `Ratifies:` line is silently ignored instead of being reported as `ratification-invalid`. The effect is still fail-closed, because the original violation stays and the gate fails. But the code does not do what the header, the commit message and the D-225 hand-off say ("every other Ratifies line is a ratification-invalid violation"), and no self-test covers malformed lines.
- **822b5fb8 (`scripts/red-proof-conversions.ts`, six mutant rows moved onto the Wave C text): sound. No row was weakened.** I checked each find text against the current source. Each occurs exactly once, and `applyEdits` in `scripts/in-memory-mutant-overlay.cjs:62-64` refuses zero or several matches.
  - `bot-guard-not-first` (`src/bot.ts:2-3`) still moves the guard import below ethers.
  - `reason-union-drops-antirug` now drops `'anti-rug'` from `FullSellReason` (`src/exitEngine.ts:849`). `executeFullSell`'s `reason` parameter is typed `FullSellReason` (`src/exitEngine.ts:2542`), and Test 1 asks the type checker for that parameter's literal members, so the mutant still makes Test 1 fail.
  - `antirug-gas-dropped` and `gas-on-every-reason` act on the new `GAS_LINE` (`src/exitEngine.ts:2882`). One still never computes the multiplier; the other computes it for every reason.
  - `multiplier-not-threaded` replaces the stable head of the only `submitPrivateSell(ctx, sellBuilder, …` call (`src/exitEngine.ts:3043`) with `undefined` in argument 4. Test 3b asserts `call[3] === 3.5`, so it still fails.
  - `buy-submit-outside-lock` (`src/bot.ts:350-353`) still sends the intent-less buy outside the lock. The stop/pause re-check stays before it, and the result is still valid code.

  Caveat: under D-120 none of these rows was re-run RED after the move. `--check-manifest` proves only that each find text applies. The judgement "still targets the behavior" above comes from reading the code, not from a run.

**Other key concerns:**

- One gate hole (CR-01). `validateProofRecord` accepts a `kind: 'finding'` record that names no fix commit and holds no RED run. `check.ts` closure relies only on that validator for pre-D-120 fixed entries.
- `check-knownbug-flips` ignores Vitest's exit status (WR-01), so unhandled errors pass the flip gate. The tool has been dormant since D-120.
- R9 (`check-real-db-migration.ts`) does not prove the path the live database will actually take. That path is one 7→17 jump through `npm run db:upgrade`, but R9:
  - skips most content invariants on a multi-step range (WR-02);
  - never runs `runLegacyDataUpgrade` or the outer exclusive transaction that `db-upgrade.ts` uses (WR-03).
- The operator scripts look correct:
  - `db-upgrade.ts`: backup first; process lock plus `BEGIN EXCLUSIVE`; a byte comparison against the backup manifest after the backup; rollback on failure; the connection is closed only after `COMMIT`.
  - `preflight.ts`: the stage-1 and stage-2 split; no `src/utils/db.ts` load; secret-named keys print as set/unset; the crash path is redacted.
  - `deliberate-buy.ts`: an argument-array spawn with no shell.
  - `verify-prod-untouched.ts --redact-fork-url`: every child line and every wrapper line goes through the redactor, and the flag refuses to run without `ETH_FORK_RPC_URL`.

I found no secret leak and no write to the live database in these files.

## Critical Issues

### CR-01: A boot failure after listeners and resume are live exits with no Telegram alert and no controlled shutdown; one failed anti-rug registration aborts the whole resume

**Slice:** R1 (buy path and boot), reviewer ID CR-01

**File:** `src/bot.ts:3653`, `src/bot.ts:5040-5047`, `src/bot.ts:5084`, `src/main.ts:124-128`, `src/main.ts:212`

**Issue:** `startMultiChainBot` awaits `resumeAntiRugMonitoring(contexts)` with no try/catch (3653). The exit resume just before it is contained per chain (3638-3644), but this step is not. Inside it, the per-position loop awaits `registerAntiRugPosition` with no per-position containment (5040). That call awaits `startChainAntiRugListener`, which does DB writes (`setAntirugDryRunStarted`), `owner.register`/`owner.serialize`, `refreshRugLogSubscription` and `broadcastAntiRugHealth`. `armPositionMonitoring` (1028-1051) itself treats this call as throwing ("CR-03"). Step 4 (5084) is unwrapped too.

A throw from any one position:
1. skips anti-rug registration for every later position;
2. rejects `startMultiChainBot`;
3. lands in `observeStart`, then `escalateStartupFailure` (main.ts:124), which writes `The bot could not start: …` to stderr and calls `process.exit(1)` at once.

At that point the DEX listeners have been running since step 4 (3535), snipes may be in flight, and exit monitors are armed. They all die. There is:
- no Telegram alert, and no "positions are UNMONITORED, restart with npm start" alert, as D-01 requires;
- no controlled shutdown, so no in-flight-buy drain and no `closeDb`.

`onUnhandledRejection` never runs, because `observeStart` handles the rejection. An unattended operator sees nothing. The same path is taken by any other throw after step 4: `startDexListener` for a later chain (3536), `strategy.healthCheck()` throwing rather than returning false (3525), and `startApiServer` (3746).

**Fix:**
1. Contain the anti-rug resume per position and per chain, the same way the exit resume is contained.
2. Route any post-listener boot failure through the controlled shutdown with the UNMONITORED alert, not through `escalateStartupFailure`.

```ts
// bot.ts, step 3 loop
try {
    await registerAntiRugPosition(ctx, dex, trade.token, trade.pair_or_pool_address, tradeRef(trade.id), trade.fee_tier);
} catch (err) {
    alertAntiRugNotArmed(ctx, trade.token, trade.id, err); // and schedule a per-block retry like rebaselineAtRestart
}
// startMultiChainBot
try { await resumeAntiRugMonitoring(contexts); }
catch (err) { for (const ctx of contexts) escalate(ctx, 'antirug.resume.failed', err, 'ANTI-RUG RESUME FAILED'); }
// and: once step 4 has run, wrap the remaining boot in try/catch -> onUnhandledRejection(err) (alert + beginControlledShutdown)
```

### CR-02: Critical alerts embed raw error text in Telegram legacy Markdown and are rejected by Telegram (HTTP 400), so they never arrive

**Slice:** R1 (buy path and boot), reviewer ID CR-02

**File:** `src/utils/notifier.ts:98-102`, `src/utils/notifier.ts:135-139`; senders `src/bot.ts:4597` (escalate), `src/bot.ts:5509-5511`, `src/bot.ts:5540-5542`, `src/bot.ts:1162`, `src/bot.ts:3622`, `src/bot.ts:4561`, `src/bot.ts:4578`, `src/bot.ts:1304`

**Issue:** Every send uses `parse_mode: "Markdown"`, Telegram's legacy Markdown. In legacy Markdown, an unmatched `_`, `*`, `` ` `` or `[` is an unclosed entity. Telegram rejects such a message with `400 Bad Request: can't parse entities`. The catch at notifier.ts:103/140 only logs a warning, so the alert is lost.

The alerts added for this phase's containment paths put raw `err.message` into the text:
- `escalate` (`*${what}* -- ${reason}`);
- the D-01/D-63 "*BOT STOPPED* … (${what}) … UNMONITORED" alerts;
- `alertAntiRugNotArmed`;
- the BUY LANDED — BOOKKEEPING ERROR alerts.

ethers v6 messages almost always contain a `code=` token such as `code=CALL_EXCEPTION`, `UNKNOWN_ERROR` or `NETWORK_ERROR`, each with one underscore. So the alert that tells the operator the bot stopped and positions are unmonitored is the one most likely to be dropped. `sanitizeReason` exists (`src/utils/honeypot/sanitize.ts`) but is applied only at the honeypot and affordability sites.

No test can see this: under Vitest the notifier throws `RAIL_NOTIFIER_REFUSED` before `axios.post`, so the whole suite never reaches Telegram's parser.

**Fix:** Make the notifier robust rather than relying on every call site:

```ts
try {
    await axios.post(TELEGRAM_API, { chat_id, text, parse_mode: 'Markdown' }, { timeout });
} catch (error: any) {
    if (error?.response?.status === 400) {
        // entity parse failure: resend as plain text so the alert is never lost
        await axios.post(TELEGRAM_API, { chat_id, text }, { timeout }).catch((e) => log.warn(telegramFailureFields(e), 'Telegram alert error (plain retry)'));
    } else log.warn(telegramFailureFields(error), 'Telegram alert error');
}
```

Also pass error text through `sanitizeReason` (or an escape helper) in `escalate`, `onUnhandledRejection`, `onUncaughtException` and `alertAntiRugNotArmed`.

### CR-03: The deliberate buy's public leg signs and broadcasts without re-checking pause or the circuit breaker (D-26)

**Slice:** R1 (buy path and boot), reviewer ID CR-03

**File:** `src/bot.ts:1650-1779` (public leg); the only signing-time guard check is `src/bot.ts:1452` (private leg)

**Issue:** D-26 makes the pause and the anti-rug circuit breaker deliberate-buy guards. The 24-13 review (L312) required that they hold at signing time, not just at confirmation time. `refuseDeliberateAtSign` runs once, inside the private leg's lock, before the first private signature.

The public leg is a separate, front-runnable transaction. It is signed much later: after the whole private budget, after `reconcileInclusion`'s confirm window (1512), and after the affordability re-check, quote and gas estimate. Its locked body (1746-1779) checks no pause, no `isCircuitBreakerTripped` and no Stop.

If the operator presses Pause on the dashboard while the private leg runs, or the chain's breaker trips because rugs are being detected on the chain, the bot still broadcasts a public buy of the operator's full deliberate amount. There is no test for this path; a grep of `test/` for public-leg pause or breaker checks finds nothing.

**Fix:** Run the same guard check inside the public leg's lock, immediately before `populateTransaction`, and add the dashboard Stop (see WR-03). Refuse with `DeliberateBuyRefused`, so the intent is decided from chain truth and nothing public is sent:

```ts
const settled = await withNonceLock(ctx.wallet.address, async () => {
    refuseDeliberateAtSign(ctx, targetToken, amountInWei, authorization); // pause, breaker, risk, as at the private leg
    if (isChainStopped(ctx.chain.name)) throw new DeliberateBuyRefused('the chain was stopped from the dashboard; no public buy was sent');
    const feeOverrides = …
```

`refuseDeliberateAtSign`'s `excludeReservation` must not count the deliberate buy's own unresolved intent as an in-flight buy here, or the cooldown guard will refuse it.

### CR-04: Nothing stops a new buy from being signed after a shutdown begins, including the controlled shutdown after an uncaught exception (D-63)

**Slice:** R1 (buy path and boot), reviewer ID CR-04

**File:** `src/bot.ts:510-525` (`claimBuy`), `src/bot.ts:672-675` (`refuseIfStoppedOrPaused`), `src/bot.ts:5384-5487` (`runShutdownCleanup`), `src/bot.ts:3080` (poller interval)

**Issue:** `isShuttingDown()` is read only by the intent watchers, the arming retries and `holdWhileBuyCanLand` (grep: lines 4063, 4301, 4367, 4376, 4476, 4896). The buy path never reads it:
- `claimBuy` does not;
- `refuseIfStoppedOrPaused` (the last check before the intent row and the first signature) does not;
- `withNonceLock` does not;
- the strategies do not.

`runShutdownCleanup` clears the exit-monitor timers and destroys the WebSocket owners. It then waits up to `0.75 × SIGINT_GRACE_MS` for drains. It never stops:
- the HTTP pollers (their `setInterval` at 3080 keeps dispatching);
- the Telegram handler (`disconnect()` is not awaited);
- snipe handlers already past their claim and in the safety bank.

Each of these can reach `submitBuyTx`, insert an intent and sign a buy during the grace window. The process then exits. A buy that lands is a held position with no exit monitor and no anti-rug until the operator restarts. D-63 states the bot "never resumes normal operation after an uncaught exception", yet signing a new buy after one is normal operation.

**Fix:** Refuse every new signature once a shutdown has begun, at the claim and inside the lock:

```ts
function refuseIfStoppedOrPaused(ctx: ChainContext): void {
    if (isShuttingDown()) throw new BuySkipError('buy.skip.shutting-down', 'a shutdown began while the buy waited for the wallet; nothing was signed');
    …
}
// claimBuy: if (isShuttingDown()) { ctx.log.info({ op: 'buy.skip.shutting-down', … }); return null; }
// runShutdownCleanup: stop every registered HTTP poller (chainStop pollers) before waiting on drains.
```

Apply the same check in the deliberate private and public legs.

### CR-05: The V2 public fallback sells with amountOutMin 0 for every exit reason (D-250, T-24-11805)

**Slice:** R2 (exit engine), reviewer ID CR-01

**File:** `src/exitEngine.ts:957-963`, `:1255-1258`, `:1325-1326`, `:1371-1376`, `:1342`, caller `:3157-3165`
**Issue:** `computePublicMinOut` returns `0n` when the fresh quote is 0 (line 957) and when the floor rounds to 0 (lines 962-963, the `floor-zero` refusal is turned into 0). `executePublicFallbackSell` uses that value as amountOutMin at three build sites:
- the initial floor (`:1255-1258`);
- the D-32 requote after the fallback approval (`:1325-1326`);
- `rebuildAntiRug` (`:1371-1376`), the sell an upgraded routine exit re-signs on its stuck nonce through `settleExitSend` → `sendDueTakeover`.

The D-57 takeover send at `:1342` reuses `minOut` too. None of these checks the exit reason, so a routine stop-loss, a force-sell (`operator-sell`), Emergency Sell All (`operator-emergency`, where D-48 says "never 0") and anti-rug all sell publicly into a drained pool at 0. A public 0-floor sell is a free sandwich target. The V3 fallback refuses the same case (`:1437-1438`, `:1485-1486`, `:1535`). The operator ruled (D-250) that V2 must refuse like V3.

**Audit of every other route to amountOutMin 0** (as the brief requested):
- Private full sell, `privateSellMinOut` (`:2921-2925`): 0 only for `reason === 'anti-rug'` or `ticket.promoted` (a routine or emergency exit an anti-rug exit upgraded, D-03). Both are anti-rug settings and allowed.
- Partial sell (`:4336`, `:4346`, `:4393`): always `partialFloor`, never 0, the takeover case included.
- Anti-rug handoff remainder (`:2690`): anti-rug private 0 (allowed). Its public fallback reaches the V2 0 path above.
- V3 fallback and its rebuild: refuse 0.
- Passthrough chains: the anti-rug "private" sell is a public send at 0 (IN-03, D-28's deferred note).
- Outside this slice, `src/utils/tokenSafety.ts:117/381` set amountOutMin 0 only inside `.staticCall` simulations, which broadcast nothing.

**Fix:** refuse as V3 does, and take the floor from the net-of-tax quote (this also fixes CR-02):

```ts
// executePublicFallbackSell: return { sent: true; hash } | { sent: false; cause }
const position: SellQuotePosition = { dex, tokenAddress, feeTier: null, ref };
const slippageBps = pctToBps(Math.min(fallbackSlippagePct(reason), 99));
const floorFor = async (amount: bigint) => {
    const quote = await sellQuoteForFloor(ctx, position, amount);      // net of measured / max sell tax
    if (quote === null) return { ok: false as const, cause: 'the V2 quote of the held amount failed or was 0' };
    try { return { ok: true as const, quote, floor: floorFromQuote(quote, slippageBps) }; }
    catch (e) { if (e instanceof FloorRefused) return { ok: false as const, cause: e.message }; throw e; }
};
let f = await floorFor(heldBalance);
if (!f.ok) return refuse(f.cause, 'v2-public-fallback');                // log exit.sell.no-floor, nothing signed
// ... approval ... then: f = await floorFor(heldBalance); if (!f.ok) return refuse(f.cause, 'v2-public-fallback-requote');
// rebuildAntiRug: const q = await sellQuoteForFloor(ctx, position, held); if (q === null) throw new Error('no usable quote');
//                 const antiRugFloor = floorFromQuote(q, pctToBps(Math.min(fallbackSlippagePct('anti-rug'), 99)));
```

At `:3157-3165`, handle `!v2.sent` exactly like the V3 branch: `await nonClosing(position, reason, 'v2-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v2.cause })`. Add `'v2-fallback-no-floor'` to `NonClosingReason` and `nonClosingAlertText`. Then delete `computePublicMinOut`'s two `return 0n` branches (or the function), so no caller can get a 0 floor from it again.

### CR-06: The V2 public fallback floor uses the gross reserve quote, so a taxed token's fallback always reverts

**Slice:** R2 (exit engine), reviewer ID CR-02

**File:** `src/exitEngine.ts:1255`, `:1325`, `:1373`
**Issue:** 24-16 found that "a reserve quote of the gross amount overstates what a fee-on-transfer sell pays". It made `sellQuoteForFloor` quote `amount × (10000 − sellTaxBps)/10000` and calls it "the ONE quote every sell floor is derived from" (`:1031-1039`). The V2 fallback does not use it: it calls `router.getAmountsOut(heldBalance, path)` on the gross held amount at all three sites. The buy gate allows a sell tax up to `<PREFIX>_MAX_SELL_TAX_BPS` = 1000 (10%, `.env.example:131`), and the routine fallback slippage is a fixed 5% (`CONFIG.slippagePercent`, `src/config.ts:297`). For any token taxed at more than about 5% (plus price impact), the router's WETH output is below the floor. Every routine public fallback then mines and reverts with INSUFFICIENT_OUTPUT_AMOUNT: gas is paid, the result is counted as `exit-error`, and after EXIT_ROUTINE_MAX_FAILURES the routine pause disables the stop-loss. This hits exactly the positions whose private sells failed. Anti-rug's 15% leaves little margin over a 10% tax plus drain impact. The private sells of the same position use the net quote, so only the guaranteed exit is broken.
**Fix:** the CR-01 fix (`sellQuoteForFloor` with the position's `ref`, so `floorSellTaxBps` reads the measured tax or falls back to the chain maximum). Thread `ref` into `executePublicFallbackSell` as the V3 fallback already receives it.

### CR-07: With default settings, the 60 s exit watchdog makes the public fallback unreachable after a missed private sell

**Slice:** R2 (exit engine), reviewer ID CR-03

**File:** `src/exitEngine.ts:2572` (signal to every acquisition), `:3079-3083` (guard reconcile), `:1287`, `:1336`, `:1460`, `:1505` (fallback acquisitions); `src/utils/exitWatchdog.ts:163-168`; caller `src/anti-rug/exitTrigger.ts:330-337` (slice of another reviewer)
**Issue:** `executeFullSell` passes the caller's give-up signal into `lockOpts` for every wallet acquisition, including the public fallback's approval and swap. Both watchdog callers abort that signal at WATCHDOG_BUDGET_MS = 60,000 (`envNumber.ts:294`): the worker through `makeExitWatchdog`, the anti-rug dispatch through `withTimeout(..., { abort })`. A private attempt that misses takes:
- the wait for its first target block (~12 s on ETH, `flashbots.ts:563`);
- plus the shared reconcile window MEV_CONFIRM_WINDOW_MS = 45,000, run to its deadline on a miss (`reconciliation.ts:931-1006`);
- then the no-double-sell guard reconciles the same hash for another 45 s, outside the lock (`:3081`).

So an anti-rug exit (1 attempt) reaches `executePublicFallbackSell` at ≈100 s and a routine exit (2 attempts) at ≈160 s. Both are long past 60 s. By then the signal is aborted, `withNonceLock` rejects at once (`nonceAuthority.ts:508`, stage `before-queue`), and the fallback never signs. The catch then counts it as `exit-error`, because `signedAny` is true. The register's own measurement confirms it: AUD-EXIT-007's note says "triggerAntiRugExit's 60 s watchdog fires before the private escalation ends". Before 24-05 added the signal, the abandoned exit's fallback still ran late. Now the D-EXIT-INCLUSION guaranteed exit runs only for dashboard sells. The rug and stop-loss paths, the ones that need it, never reach it.
**Fix:** size each exit's watchdog from its own ladder rather than one 60 s constant. For example, pass `dashboardSellBudgetMs(ctx, privateAttemptBudget(reason)) + margin` (`src/utils/exitBudget.ts:98`, which already sums attempts, miss confirmation and one public settle) to the worker watchdog per item and to `antiRugBudgetMs()`. Also add a boot check that refuses `WATCHDOG_BUDGET_MS` below that bound. D-06's rule, that a queued acquisition of an abandoned exit never signs later, stays intact. Only the abandonment point moves past the ladder's real length. Correct the `.env.example` line 285 description too: "must exceed one 45s confirm-window" is not enough.

### CR-08: A force-sell or Emergency Sell All refused by the sell lock leaves the exit monitor cleared

**Slice:** R2 (exit engine), reviewer ID CR-04

**File:** `src/exitEngine.ts:2592-2595` (refusal), `:4485-4495` (partial sell finally); callers `src/api/routes/controls.ts:124`, `src/api/emergencyJob.ts:184`
**Issue:** both dashboard callers call `clearAllTimersForToken` first ("Pitfall 3") and only then call `executeFullSell`. When `tryAcquireSellLock` fails, `executeFullSell` returns `false` with "sell lock held by the X exit" and re-arms nothing. When the holder is a full exit, that exit's `handleNonClosingExit` or teardown re-arms or closes the position. When the holder is a partial sell (`executePartialSell` holds the sell lock across its private sell, tens of seconds), neither its success path (`dispatchPartialSell` → `persistMonitorState` only) nor its failure path re-arms. Its `finally` re-arms only on `'upgrade-cancelled'`. The position stays pending with anti-rug registered but no poll interval, so stop-loss, trailing and the 30-minute urgency exit are off until the bot restarts. No alert says so; the operator sees only "sell lock held by the partial-sell exit".
**Fix:** in the refusal branch, re-arm before returning (`rearmPollIfHeld` already reads balance-truth and skips when armed):

```ts
const holder = sellLockHolder(ctx.chain.name, tokenAddress) ?? 'another';
if (reason !== 'anti-rug') await rearmPollIfHeld(ctx, dex, tokenAddress, feeTier, ref);
```

As a backstop, have `executePartialSell`'s `finally` call `rearmPollIfHeld` whenever no timer is armed. Then any caller that cleared the timers while a partial held the lock is covered.

### CR-09: The no-double-sell guard runs outside the wallet lock, so a concurrent transaction on the freed nonce skips the fallback and leaves the attempt unresolvable

**Slice:** R2 (exit engine), reviewer ID CR-05

**File:** `src/exitEngine.ts:2476-2507` (lock released when the escalation returns), `:3079-3138` (guard), `:3794-3822` (`decideExitAttempt`), `:4282-4285` (partial gate)
**Issue:** `submitPrivateSell` releases the wallet lock as soon as the escalation returns. The guard's `reconcileInclusion(priv.lastSignedHash, priv.lastNonce, ...)` then polls for 45 s with no lock held. The private attempt did not land, so the wallet's latest nonce is still N. Any other op that takes the lock in that window signs at N: a snipe buy, approve-at-buy after a buy, another token's anti-rug or emergency exit, a deliberate buy. When it mines, the guard sees `latest > N` with no receipt for our hash, returns `landed-not-ours`, and:
- (a) skips the public fallback (`private-inconclusive`) and counts a failure toward the routine pause, although nothing of ours landed;
- (b) leaves the private exit attempt for `watchExitAttempt`, where it can never resolve. `decideExitAttempt` only recognizes our own exit-attempt hashes as nonce consumers (`:3800-3813`), never a buy or an approval, so it returns `open` every block forever and survives restarts. `hasUnresolvedExitAttempt(ref)` then blocks every partial take-profit for that position permanently (`:4282`), and the operator gets an `EXIT UNRESOLVED ... check the wallet by hand` alert they cannot clear.

For an anti-rug exit this skips the only remaining sell of the dispatch.
**Fix:** either run the guard's reconcile inside the same lock hold (do the reconcile and the balance re-read inside `submitPrivateSell`'s `withNonceLock` body before releasing), or record the nonce the guard watches as reserved, so other ops wait. In `decideExitAttempt`, treat `latest > nonce` with every own hash's window passed (Flashbots `lastTargetBlock` behind the head) and no own receipt as `not-landed` (`nonce-used-by-other`). A bundle past its last target block can no longer land, so this is chain truth, not a guess.

### CR-10: Restart backfill covers only the first resumed position; every other position's downtime window is skipped

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID CR-01

**File:** `src/anti-rug/detector.ts:849`, `src/anti-rug/detector.ts:1076-1079`, `src/anti-rug/detector.ts:1647-1672`; caller `src/bot.ts:5040-5047` (resume Step 3) and `src/bot.ts:5084` (Step 4)
**Issue:** `resumeAntiRugMonitoring` registers open positions one at a time with `await registerAntiRugPosition(...)`. Each registration ends with `await startChainAntiRugListener(ctx)` (line 849), and that awaits `backfillSinceLastSeen(ctx)` (line 1078). In `runBackfill`, the address filter is captured once from the positions registered at that moment (line 1647). The checkpoint is then written chunk by chunk up to the head (line 1671). So:

1. Position P1 registers. The backfill reads `[checkpoint_from_last_run + 1, head]` with filter `[P1]`, and `last_seen_block` becomes the head.
2. Position P2 registers. The backfill reads `[head_1 + 1, head_2]` with filter `[P1, P2]`. P2's logs over the whole downtime are never requested.
3. The same happens for P3..PN and for Step 3b re-baselined positions. Step 4's `startChainAntiRugListener` then finds no gap.

A liquidity removal on any held position other than the first, mined while the bot was stopped (including after the D-01/D-63 controlled shutdown and an operator restart), is never evaluated, and nothing alerts. The rug's logs are behind the persisted checkpoint and no new log arrives for a drained pair. The AUD-ANTIRUG-005 real-path tests drive a single position, so they cannot catch this.
**Fix:** During resume, register every position into the registry without triggering a per-registration backfill, then run one backfill per chain after all registrations (Step 4). For example, add an option that skips the backfill:
```ts
// detector.ts
export async function registerAntiRugPosition(ctx, dex, token, pair, ref, feeTier, memoryBaseline?, opts: { deferArm?: boolean } = {}) {
    ...
    ensureChainState(chainName);
    if (opts.deferArm) return;          // resume: Step 4 arms and backfills once, with every address
    await startChainAntiRugListener(ctx);
}
// bot.ts resume Step 3 / 3b: registerAntiRugPosition(..., { deferArm: true }); Step 4 unchanged.
```
Alternatively, record the boot checkpoint per chain and backfill each newly resumed address from it, not from the moving checkpoint. Add a real-path test with two positions where the rug is on the second.

### CR-11: An `unknown` verdict (one RPC error) closes the rug event as handled-safe; the checkpoint moves past it and the rug is never re-evaluated

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID CR-02

**File:** `src/anti-rug/detector.ts:399-423` (closeCompleteRugEvents), `src/anti-rug/detector.ts:2611-2624` (V2 unknown), `src/anti-rug/detector.ts:2687-2701` (V3 unknown, also the grace-timeout path at 2758), `src/anti-rug/detector.ts:1666-1671` (backfill closes and checkpoints at once), `src/anti-rug/detector.ts:1806-1812` (HTTP poll)
**Issue:** When `evaluateV2Signals` or `evaluateV3Signals` throws (a 429, a timeout or an RPC hiccup on `getReserves`, `totalSupply`, `liquidity` or `balanceOf`), the evaluator logs "verdict=unknown (fail-closed)" and returns `unknown`. The rug event stays `open`. At the next block, `closeCompleteRugEvents` flips every open event of an earlier block to `closed-safe` (line 419) and logs "complete with no unsafe verdict". Nothing retries an `unknown`:

- the pending-escape machinery only covers `unsafe` verdicts;
- later logs of the same event are ignored ("log-ignored");
- `fullyEvaluatedThrough` only holds the checkpoint below `open` events, so the next heartbeat writes `last_seen_block` past the rug's block;
- in the backfill and HTTP-poll paths, the event is closed and the checkpoint written immediately after the chunk.

A V3 Burn whose grace-timeout evaluation is `unknown` is deleted from `pendingV3Burn` first (line 2755), with the same result. So one transient RPC error during the few hundred milliseconds when a rug's logs are evaluated means the rug is never acted on, even after a restart, and no alert fires. Rate limits during busy blocks are exactly when this happens: the same HTTP provider also serves every exit-monitor poll.
**Fix:** Treat `unknown` as "not yet evaluated". Keep the event open, hold the checkpoint below it, and re-evaluate on the next blocks within a bound (for example the same `retryBlocks`). Alert once if the bound is exhausted.
```ts
// in RugEventState: unknownSince?: number; and in closeCompleteRugEvents:
if (ev.status === 'open' && ev.lastVerdict === 'unknown') {
    if (block - ev.blockNumber <= ctx.chain.antiRug.retryBlocks) { void reEvaluateEvent(ctx, position, ev); continue; } // keeps it open, checkpoint held
    alertQuietly(ctx, `*[ANTI-RUG EVALUATION FAILED]* ... could not be evaluated for ${retryBlocks} blocks; check it now`);
}
```
Record the last verdict on the event in `dispatchEvent` (from the shim's return value). For the V3 grace timeout, re-queue the pending Burn on `unknown` instead of deleting it.

### CR-12: The confirm gate (ETH default `confirmBlocks = 1`) drops a confirmed rug when its re-read throws, and a `getBlockNumber` failure after `claim()` loses the event

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID CR-03

**File:** `src/anti-rug/detector.ts:2444-2455`, `src/anti-rug/detector.ts:2411`, `src/anti-rug/detector.ts:2587-2602`, `src/anti-rug/detector.ts:2666-2678`
**Issue:** `chainRegistry.ts:265` sets `defaultAntiRugConfirmBlocks: 1` for ETH, so every live anti-rug exit goes through `scheduleConfirmBlocksGate`. There are two problems:

1. The gate's block handler removes itself (line 2416) and re-reads signals. If that re-read throws, it logs "aborting dispatch (fail-closed)" and returns (2444-2455). The event was already claimed `unsafe`, so later logs are ignored, no escape is created and no alert fires. One RPC error at the confirm block drops a confirmed three-signal rug for good. D-40 rules that "an unsafe verdict stays pending and is retried each block, within a bound".
2. The evaluators call `event.claim()` before `await scheduleConfirmBlocksGate(...)`, and the gate's first statement is `await ctx.httpProvider.getBlockNumber()` (2411). If that rejects, the evaluator's catch returns `unknown`, but the event status is already `unsafe`. No gate is scheduled, every later log of the event is "already handled", and the rug is lost.

**Fix:** On a re-read error, keep the gate armed and try again on the next block, within a bound. Only a successful de-trip aborts. Make the gate's start robust so a claimed event always ends in a gate or an escape:
```ts
// gate handler
} catch (err) {
    attempts += 1;
    if (attempts <= ctx.chain.antiRug.retryBlocks) { ctx.httpProvider.on('block', blockHandler); return; }  // re-arm
    alertQuietly(ctx, `*[ANTI-RUG CONFIRM FAILED]* ... confirm re-read failed ${attempts} times; check the position now`);
    return;
}
// scheduleConfirmBlocksGate: compute confirmBlock lazily inside the handler (first block event seen + confirmBlocks)
// instead of awaiting getBlockNumber() after the claim, or release the claim (status back to 'open') on a throw.
```

### CR-13: The first WebSocket connection of each chain has no opening deadline; a boot-time connect that stalls before `open` silently disables anti-rug for that chain

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID CR-04

**File:** `src/utils/provider.ts:266-275` (create), `src/utils/provider.ts:428-453` (#watch with `settle = null`), compare `src/utils/provider.ts:545-564` (#awaitOpen, reconnect only)
**Issue:** The opening deadline (RPC_TIMEOUT_MS: terminate, count as failed, retry) exists only in `#awaitOpen`, which only reconnect attempts use. `create()` (boot, via `createChainContext` → `getWsProvider`) builds the socket and calls `#watch(provider, ws, gen, null)` with no timer. The heartbeat and the stale-stream check start only on `'open'` (lines 437-440). If the first connect stalls after TCP accept (TLS or HTTP-upgrade answer never sent; ws has no default `handshakeTimeout`, and the file header itself says construction proves nothing), then:

- no `'close'` ever arrives, so `#onDown` never runs and no reconnect starts;
- anti-rug's `startChainAntiRugListener` still "subscribes" on the never-open provider (the request is queued inside ethers), sets `healthState = 'connected'` and `wsArmed = true`;
- `antiRugHealth` reports `starting` forever, because `owner.isUp()` is false and the owner is not reconnecting.

No lifecycle event is emitted, so neither the ">60s disconnected" nor the "RECONNECT FAILED" alert can fire. Every resumed and new position on that chain has no rug-log subscription and no alert. The same applies to the DEX listeners. Separately, a boot-time `'disconnected'` emitted before anti-rug registers (anti-rug registers only at resume) never starts anti-rug's 60-second alert timer.
**Fix:** Give the initial connection the same opening deadline as reconnect attempts. If `'open'` does not arrive within RPC_TIMEOUT_MS, terminate the socket and enter the reconnect loop:
```ts
create(): WebSocketProvider {
    ...
    const ws = socketOf(provider);
    if (ws) {
        this.#watch(provider, ws, gen, null);
        const t = setTimeout(() => {
            if (gen !== this.#generation || this.#up || this.#destroyed) return;
            wsLog.warn({ chain: this.network, op: 'ws.connect.timeout', initial: true }, 'First WebSocket did not open within RPC_TIMEOUT_MS; reconnecting');
            this.#generation += 1;            // the stalled socket's late open/close does nothing
            this.#onDown(gen, false);
        }, readEnvNumber('RPC_TIMEOUT_MS'));
        ws.once('open', () => clearTimeout(t));
    }
    return provider;
}
```
Also have anti-rug, when it registers, read `owner.reconnecting` or `!owner.isUp()`: start its disconnect timer, set `checkpointFor(chain).gap = true`, and alert if the chain is still not up after the 60-second threshold.

### CR-14: The Flashbots anti-rug taker reports a lost race as landed-not-ours, so the anti-rug sell is never made

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID CR-01

**File:** `src/utils/mevStrategies/flashbots.ts:323-353`, `src/utils/mevStrategies/reconciliation.ts:1466-1531`, `src/utils/txManager.ts:242-262`, `src/exitEngine.ts:3096-3110`
**Issue:** D-57/D-58 say a taker whose stuck transaction mined first "must still sell, on the next nonce" (types.ts:119-120; flashbots.ts:294-296: "a lost race is never read as landed-not-ours"). The Flashbots `submit` checks for a lost race only once, right after `signAndSubmit` returns (`priorHashMined`, line 342). `signAndSubmit` returns as soon as the head reaches the bundle's **first** target block (line 567). The bundle still targets the next `MEV_BUY_TARGET_BLOCKS - 1` blocks, and the lender's public transaction is pending in the public mempool.

When the lender's transaction mines one or two blocks later, the shared helper's 45 s `reconcileInclusion` (reconciliation.ts:1466) sees the nonce advance with no receipt for our hash and returns `landed-not-ours`. The helper then throws (1526-1531). An anti-rug exit makes one attempt (`privateAttemptBudget` = 1), and the window gets no `stopWhen`, because `sellWantsBoundary()` is false for a priority holder. The same would happen at step (1) of any later attempt (1250-1266), where a nonce that advanced is reconciled as ours and also throws.

`escalatePrivateSell` turns the throw into `{landed:false, lastSignedHash: <takeover hash at N>}`. Guard 2a in exitEngine reconciles that hash, gets `landed-not-ours` again, and sets `privateInclusionInconclusive`. **The public fallback is skipped** and the position stays held until the next poll, in the middle of a rug.

Under D-58(b) the takeover fires while the public transaction is still settling normally ("a public transaction that would have landed shortly"), so the lender mining one block later is the common case, not an edge. The bloXroute taker has the same flaw for a lender that mines after `decideTakeover`'s window (bloxroute.ts:187-201 followed by the helper's second window). No test drives this path; the lost-race test at AUD-TX-002.test.ts:780 covers only the case where the race is lost before signing.
**Fix:** Decide the takeover from chain truth for the whole time the bundle can land, and feed a lost race back as "re-sign now" instead of letting the helper see a nonce that advanced. For example, inside `submit`, after `signAndSubmit` and while `tk !== null`, wait until `waitUntilCannotLand()` returns `'passed'` while polling `priorHashMined(tk)`:

```ts
// flashbots.ts submit(), tk !== null and !result.nativeConfirmed
const end = await Promise.race([result.waitUntilCannotLand!(), pollPriorUntilMined(tk)]); // returns a hash or 'passed'/'bound'
const minedPrior = typeof end === 'string' && end.startsWith('0x') ? end : await priorHashMined(tk);
if (minedPrior !== null) { tk.settle({ status: 'lost-race' }); takeoverOpen = null; const next = await freshNonce(); return signAndSubmit({ ...a, nonce: next, previousBid: undefined }, null); }
```

Alternatively, give `submitWithReconciliation` a `priorHashes` option. With it, a nonce that advanced and is explained by a prior-hash receipt is reported as `lost-race`, so the strategy re-signs on the next nonce and the helper never reports `landed-not-ours`. Add a real-path test: a Flashbots taker, with the lender's transaction mined at the first target block + 1.

### CR-15: The D-57/D-58 takeover does not check the chain, so a settle on one chain lends its nonce and fee bid to an anti-rug op on another chain

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID CR-02

**File:** `src/utils/nonceAuthority.ts:809` (key = address only), `src/utils/txSettle.ts:296, 510-533`, `src/utils/txSettle.ts:423-444` (payload), `src/exitEngine.ts:607-618, 892-901`, `src/chainRegistry.ts:1029`
**Issue:** Every chain context signs with the same `process.env.PRIVATE_KEY` (chainRegistry.ts:1029), and the lock key is `walletAddress.toLowerCase()`, so ETH, BSC, Base and Arbitrum share one lock. Lock op names carry no chain (`antirug.sell`, `operator.emergency-sell`: exitEngine.ts:896-898), and `isTakeoverEligibleOp` tests the op name only. So a settle on chain A sees an anti-rug op of chain B in the priority queue as an eligible waiter and lends it chain A's nonce, `previousBid` and ceilings (`payloadFor`; `payload.chain` is set but never read by any taker: `takeoverInput` at exitEngine.ts:608-618 drops it). Then:

- **Equal nonces on two chains:** the chain-B taker signs its anti-rug sell **on chain A's nonce with fee fields bumped over chain A's bid**. Between a legacy and an EIP-1559 chain, `replacementBid` throws ("a legacy fee market bids gasPrice only" / "an EIP-1559 fee market bids maxFeePerGas…", reconciliation.ts:616, 622). That error is not a `ReplacementBelowBumpError`, so the anti-rug sell (and a `sendAsTakeover` fallback) fails without selling.
- **Between two EIP-1559 chains with equal nonces:** the sell goes through, but `recordSigned` pushes a hash from chain B into the chain-A lender's `takeoverHashes`. From then on the lender never replaces its own transaction (`takeoverHashes.length === 0` gate, txSettle.ts:537) and never marks itself stuck, so the wallet is quarantined on every chain until chain A's transaction mines by itself.
- **Every cross-chain lend:** the chain-B exit waits on a grant meant for chain A, and the lender is held until the taker's whole run ends.
- **Stuck marks:** `markWalletStuck`/`clearWalletStuck` are keyed by address only (nonceAuthority.ts:415-423). A taker settle on chain B clears the chain-A lender's quarantine mark, so GET /api/health under-reports.
**Fix:** Make the takeover chain-aware. Pass the chain to the eligibility test, and lend only to a waiter of the same chain. For example, carry `chain` on the waiter (a `NonceLockOptions.chain` field set by `nonceLockOptsForExit`), make `lendToPriority`'s `eligible` receive `(op, chain)`, and filter on it in `eligibleWaiter()` (txSettle.ts:296). As a second guard, have every taker refuse a grant whose `payload.chain !== ctx.chain.name`:

```ts
// exitEngine currentTakeover callers / takeoverInput
if (t.payload.chain !== ctx.chain.name) { /* leave grant unsettled, sign normally */ }
```

Key stuck marks by `chain:wallet`. If sharing one lock across chains is intended (pre-Phase-24 design), record that as an operator ruling. The cross-chain takeover is new Phase 24 behavior, and no ruling covers it.

### CR-16: The lost-race re-sign paths read the next nonce through ethers' 250 ms request cache and can sign on the nonce that was just consumed

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID CR-03

**File:** `src/utils/mevStrategies/passthrough.ts:268`, `src/utils/mevStrategies/flashbots.ts:347`, `src/utils/mevStrategies/bloxroute.ts:197`
**Issue:** The codebase identifies this exact hazard in two places. reconciliation.ts:1238-1243 says: "The settle helper returns at a transaction's first receipt … a cached read would give back the consumed nonce and the attempt would be signed on it … so an anti-rug exit would fail safe without selling". exitEngine.ts `sendAsTakeover` likewise reads past the cache with a raw `eth_getTransactionCount`. All three lost-race branches still call `provider.getTransactionCount(wallet.address, 'latest')`, which ethers v6 answers from its 250 ms identical-request cache.

In passthrough, `settleUnderLock` reads `latest` first and then the receipts (txSettle.ts:473-481). When the lender's transaction mines between those two reads, the settle returns `lost-race` within a few RPC round trips. The cached value at line 268 is then still N, and the re-sign at N is refused with "nonce too low". For a `sendAsTakeover` public fallback, that error ends the exit's last resort. In Flashbots, the re-signed bundle at N can never land; the helper reports `landed-not-ours` and the guard skips the fallback (same chain of events as CR-01). Chains with 0.25-3 s blocks (Base, Arbitrum, BSC) make the gap between the two reads a meaningful share of each poll.
**Fix:** Use the uncached read already used elsewhere:

```ts
const next = Number(BigInt(String(await provider.send('eth_getTransactionCount', [wallet.address, 'latest']))));
```

Better still, export `freshNonce` from reconciliation.ts and use it in all three places.

### CR-17: The timing settings accept values that switch off exits: `WATCHDOG_BUDGET_MS` min 1 ms, `NONCE_LOCK_PRIORITY_WAIT_MS` min 1 s

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID CR-01

**File:** `src/utils/envNumber.ts:294-302` (WATCHDOG_BUDGET_MS), `:119-127` (NONCE_LOCK_PRIORITY_WAIT_MS), `:109-117` (NONCE_LOCK_WAIT_MS). Where they are used: `src/anti-rug/exitTrigger.ts:84-86,333-338`, `src/bot.ts:5120-5121`.

**Issue:**
- **The ruling.** D-22 says every exit and anti-rug number is range-checked and a bad value refuses boot. 0 is to be rejected wherever it is meaningless.
- **What the spec allows.** `WATCHDOG_BUDGET_MS` has `min: 1`. Its own description (line 301) and `.env.example:285` say it "must exceed one 45 s confirm window plus margin", but nothing enforces that.
- **What it controls.** `exitTrigger.ts` runs every anti-rug `executeFullSell` under `withTimeout(..., antiRugBudgetMs(), { abort })`. At the bound the abort controller fires and the exit is removed from the lock queue (24-05). It returns `success = false`, consumes a circuit-breaker trigger slot, and the position is retried later under the same budget.
- **The consequence.** With `WATCHDOG_BUDGET_MS=60`, or any value under one private attempt plus its confirm window, every anti-rug exit and every worker exit is abandoned before it can land. The rug sell never goes out, and repeated failures can trip the breaker.
- **This mistake is likely.** The `60s` case was the original AUD-ANTIRUG-017 bug. The parser now refuses `60s` but accepts `60`.
- **No check catches it.** `collectEnvProblems` reports the value as valid, so the R10 preflight passes it.
- **The same flaw elsewhere.** `NONCE_LOCK_PRIORITY_WAIT_MS` allows 1000 ms, yet its own sizing note (line 118) says one anti-rug sell behind another needs about 120 s. A value under one attempt window drops queued anti-rug sells (D-06 "dropped, never runs later"). `NONCE_LOCK_WAIT_MS` allows 1000 ms against a documented longest routine hold of about 384 s, which drops routine exits that are waiting behind a buy.

**Fix:** Raise each lower bound to the invariant its own comment states, and add cross-key rules so boot and preflight both refuse a value below what the exit path needs:
```ts
WATCHDOG_BUDGET_MS: { default: 60000, min: 50000, max: 2147483647, integer: true, allowZero: false, unit: 'ms', ... },
NONCE_LOCK_PRIORITY_WAIT_MS: { default: 150000, min: 60000, ... },
NONCE_LOCK_WAIT_MS: { default: 450000, min: 400000, ... },
// plus a global cross-key check run by assertEnvNumbers and collectEnvProblems:
// WATCHDOG_BUDGET_MS > MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (read through the parser once WR-05 lands)
```

### CR-18: `validateProofRecord` passes a "finding" proof record with no fix commit and no RED run

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID CR-01

**File:** `scripts/revert-proof.ts:470-523` (the RED, claims, testFiles and hash checks sit inside `if (isStr(record.provedAt) && /^[0-9a-f]{40}$/.test(record.provedAt))` at 491-514; the `provedAt === L` check is inside `if (want.length)` at 484-489)
**Issue:** Take a `kind: 'finding'` record for an ID with no `Fixes: <ID>` commit in `<frozen_at_sha>..HEAD`. Give it `fixCommits: []` and no `provedAt` field. It then skips every check that proves anything:
- `want` is `[]`, so the `fixCommits` comparison passes and the consecutiveness and `provedAt === L` checks are skipped (484-489);
- `provedAt` is absent, so the "ancestor of HEAD" check (490) is skipped;
- the whole block that checks claims, testFiles, `testFileSha256`, assertions and the two labelled RED runs (491-514) is skipped;
- only the GREEN runs (self-reported numbers), `head`, `frozenAtSha` and the timestamps are checked.

The result is `PROOF VALID`. `.planning/audit/tools/check.ts:1266` (`p24Closure`) closes a pre-D-120 fixed population entry only through `judgeProofFile(..., 'finding')`. That calls this validator and has no independent "a Fixes: commit exists" rule. So a hand-written or stale record closes a finding as fixed with no proof that the test ever failed. The validator's own messages say it exists to catch "a tampered or stale record" (line 465). `proveFinding` itself never writes such a record: with no fix commit it writes `kind: 'no-fix-commit'`. So nothing legitimate needs this path.
**Fix:**
```ts
if (kind === 'finding') {
    ...
    const want = fixCommitsFor(facts, id);
    if (!want.length) out.push(`no commit in ${facts.frozenAtSha.slice(0, 7)}..HEAD carries "Fixes: ${id}"; a finding record needs at least one fix commit (AC-13)`);
    ...
    if (!isStr(record.provedAt) || !/^[0-9a-f]{40}$/.test(record.provedAt)) out.push(`provedAt ${JSON.stringify(record.provedAt)} must be the full SHA of the last fix commit`);
    else { /* the existing claims / testFiles / hashes / assertions / RED block */ }
```
Then add a self-test case: a record with `fixCommits: []`, no `provedAt` and two clean GREEN runs must be INVALID.

## Warnings

### WR-01: Honeypot bytecode gate reads only EIP-1967 proxies; minimal-proxy (EIP-1167) and beacon tokens pass unscanned, and an upgradeable proxy passes whenever its current implementation is clean

**Slice:** R1 (buy path and boot), reviewer ID WR-01

**File:** `src/utils/honeypot/bytecodeScan.ts:145-164`

**Issue:** The AUD-BUY-014 fix (D-14 "proxy implementation reading") reads only the EIP-1967 implementation slot. Two kinds of proxy token have none of the 19 setter selectors in their own code, so they pass with `isMutable: false` and their implementation is never scanned:
- An EIP-1167 clone (`363d3d373d3d3d363d73<impl>5af43d82803e903d91602b57fd5bf3`, common for launchpad and factory tokens). Its implementation address is a PUSH20 in its own code.
- An EIP-1967 beacon proxy (slot `0xa3f0ad74…3d50`).

Separately, a detected EIP-1967 proxy is treated as immutable when its current implementation looks clean. The owner can upgrade it to a sell-blocking implementation after the buy. That is the "owner flips tax mid-position" attack HONEY-12 exists for, and the round trip cannot catch it.

The ruling chose "read the implementation". Refusing upgradeable proxies outright would be a different design, so per D-STOP-THE-LINE the upgradeability residual should go back to the operator rather than be silently accepted.

**Fix:**
- Decode the EIP-1167 runtime pattern and scan its implementation.
- Read the beacon slot and call `implementation()` on the beacon.
- Fail closed (`hits: ['delegatecall-proxy-unscanned']`) when the code contains `DELEGATECALL` (0xf4) and no implementation could be resolved.
- Raise "upgradeable proxy = mutable" with the operator.

### WR-02: Snipe escalation attempts 2-4 and the deliberate private attempt 2 are signed without re-checking pause or Stop

**Slice:** R1 (buy path and boot), reviewer ID WR-02

**File:** `src/bot.ts:349-353`, `src/bot.ts:355-365`; the strategies (`src/utils/mevStrategies/*`) have no pause or stop read (grep for `getPauseState|isChainStopped|paused` in `src/utils`: only db, dbSchema, envNumber, provider)

**Issue:** `refuseIfStoppedOrPaused` runs once, before the intent insert. `sendTxWithRetry` then runs up to 4 attempts by default, each rebuilt through `handle.rebuild` and re-signed over several blocks. None re-checks the pause flag or `isChainStopped`. An operator who presses Pause or Stop while a snipe is escalating still gets up to three more signed attempts of that buy. The 24-18 wording, "dropped there … before the intent row and the first signature", covers only the first.

**Fix:** Have the buy builder check the pause and stop state on every rebuild: throw a `BuySkipError` from `cappedBuyBuilder` when `isChainStopped(...)`, the pause flag or `isShuttingDown()` is set. An attempt already broadcast still settles under its window. Only new signatures are refused.

### WR-03: The deliberate buy ignores the dashboard Stop

**Slice:** R1 (buy path and boot), reviewer ID WR-03

**File:** `src/bot.ts:3218-3221`, `src/bot.ts:626-641`

**Issue:** D-46: "Every buy entry point … checks the chain's stopped state". In `checkDeliberateBuyGuards`, `claimBuy` returns null when the chain is stopped (it logs `buy.skip.chain-stopped`), but the null claim is ignored. The verdict is computed from the guards alone, so the buy proceeds with no claim held. `refuseDeliberateAtSign` never reads `isChainStopped`, and `DELIBERATE_BUY_GUARDS` has no stop guard.

The API server is up before the deliberate step (3746 vs 3781), so the operator can press Stop while the confirmation prompt waits, and the deliberate buy still signs on the stopped chain.

**Fix:** In `checkDeliberateBuyGuards`, treat `claim === null` as a refusal (`'chain-stopped'`, not overridable). Re-check `isChainStopped` in `refuseDeliberateAtSign` and in the public leg (CR-03).

### WR-04: Arming a landed buy skips the exit monitor whenever the intent has no pool recorded (the deliberate buy whose pair read failed)

**Slice:** R1 (buy path and boot), reviewer ID WR-04

**File:** `src/bot.ts:4282-4286` (`ensureArmedWithRetry`), `src/bot.ts:4229-4232` (`armUnderIntent`); intent pool written at `src/bot.ts:1463` (`pairOrPool: pairAddress || null`)

**Issue:** `resolveDeliberatePair` returns `''` on a failed factory read (1918-1928), so the deliberate intent stores `pair_or_pool = NULL`. Every intent-based arming path then does `if (!dex || !row.pair_or_pool) { escalate(...); return; }` before `startExitMonitor`. The exit monitor does not need the pool, but it is never started:
- a late landing recovered live by `watchIntent` → `recordLandedIntent` → `ensureArmedWithRetry`;
- `deliberateOutcomeAfterError` when `recordAndArmDeliberateBuy` threw after the row (for example the `balanceOf` at 1988);
- `armUnderIntent`.

The position stays recorded `pending` with no exit monitor and no anti-rug until the next restart. The arming retry also stops, because it `return`s rather than throwing. The code's own comment at 1972-1975 promises "A pair-resolve failure never costs the exit monitor of a held position."

**Fix:** In both functions, start the exit monitor whenever `dex` is known. Gate only the anti-rug part on the pool, resolving it through `poolForTrade` (factory `getPair`/`getPool`) as `rebaselineAtRestart` does, and keep retrying the anti-rug part per block.

### WR-05: A V3 alpha drop gives up at the first fee tier whose pool is below the minimum; other fee tiers and later DEXes are never checked

**Slice:** R1 (buy path and boot), reviewer ID WR-05

**File:** `src/alphaDrop.ts:54-75`

**Issue:** The loop over `[500, 3000, 10000]` returns `'no-pair'` as soon as the first existing pool fails `v3LiquidityGate`. A token with a dust 0.05% pool (anyone can create one for the cost of gas) and its real liquidity in the 1% pool is never routed. Any DEX later in `ctx.chain.dexes` is never reached either. Anyone can use this to keep the bot off a token's alpha drop.

**Fix:** On a failed verdict, record it and `continue` to the next fee tier and DEX. Return `'no-pair'` only after every candidate failed.

### WR-06: Snipes start before the boot reconciles intents and resumes positions, and SIGINT/SIGTERM handlers are installed only at the very end of boot

**Slice:** R1 (buy path and boot), reviewer ID WR-06

**File:** `src/bot.ts:3535-3537` (DEX listeners), `src/bot.ts:3619`, `src/bot.ts:3639`, `src/bot.ts:3653`, `src/bot.ts:3773` (signals)

**Issue:**
- **Listener order:** The DEX listeners (and HTTP pollers) start at step 4. The intent reconcile, exit resume, anti-rug resume, API server and the Telegram connect (`connectionRetries: 5`, which can take a long time) all come after.
- **Signals:** `initMultiChainShutdownHandler` installs the signal listeners only after all of that. A Ctrl+C during this window gets Node's default handling: the process is killed at once, with no in-flight-buy drain (D-12) and no `closeDb`, while snipes may already be signing.
- **Race:** I traced the reconcile-vs-live-snipe races. They end safe, because a resolved intent refuses `appendIntentHash` and `insertTradeAndLinkIntent`. Still, a live, just-inserted intent in state `claimed` can be resolved "never-signed" by the boot pass and its snipe aborted with a misleading "TX failed" alert.

The comment at 3613-3616 says intents are reconciled "before the resume", but it does not say before buying.

**Fix:**
- Install the signal handlers at `createBootShutdown` time; the API and Telegram resources already join the registry later.
- Start the DEX listeners after `startBuyIntentWatchers()`, or gate `claimBuy` on a `bootComplete` flag.

### WR-07: The V2 lock gate now queries GoPlus on every snipe with no wall-clock bound (and Mudra on BSC), so the safety bank can stall for tens of seconds

**Slice:** R1 (buy path and boot), reviewer ID WR-07

**File:** `src/utils/tokenSafety.ts:249-253`, `src/utils/tokenSafety.ts:279-286`, `src/utils/safetyProviders/goplus.ts:46-53`, `src/utils/safetyProviders/mudra.ts:37-41`

**Issue:** `lockProvidersForChain` now adds GoPlus on every chain, since all four templates set `tokenSecurity: 'goplus'` (chainRegistry.ts:242/313/372/431). Unicrypt got `withTimeout(rpcTimeoutMs)`, which AUD-BUY-016 asked for. GoPlus and Mudra still rely only on axios's `timeout: 10000`, which the unicrypt.ts comment itself notes is a socket idle timeout, not a wall clock. Each is wrapped in `retry` (4 attempts with 1+2+4 s backoff). The bank is a `Promise.all`, so one slow GoPlus answer delays every ETH V2 snipe by at least ~47 s, and longer with a slow-drip server.

The effect is a late buy at a moved price. The floor is re-quoted afterwards, so it is not unbounded, but it is what the bounded-request work (D-04/D-33) set out to remove.

**Fix:** Wrap both adapters' requests in `withTimeout(() => axios.get(...), rpcTimeoutMs(), ...)`, as `unicryptLocks` does, and consider a single attempt for the lock read.

### WR-08: The exported `submitBuyTx` still has an intent-less signing branch with no write-ahead row, no held-token re-check and no risk re-check

**Slice:** R1 (buy path and boot), reviewer ID WR-08

**File:** `src/bot.ts:349-354`

**Issue:** With `intent` omitted, `submitBuyTx` signs a buy under the lock with only `refuseIfStoppedOrPaused`. It writes no D-12 intent row, so a crash leaves no record, and it runs no `refuseIfTokenHeld` or in-lock `canSnipe`. No production caller uses it (both handlers pass an intent; grep `submitBuyTx(` finds 2288 and 2698 only), but the function is exported. D-ROLLBACK says "no second signing path stays".

**Fix:** Make `intent` required and delete the branch, or throw when it is missing.

### WR-09: Impossible-state guards — `isHoneypot` constant and `realHash ?? 'mev_bundle'` in the snipe handlers

**Slice:** R1 (buy path and boot), reviewer ID WR-09

**File:** `src/bot.ts:2159`, `src/bot.ts:2200`, `src/bot.ts:2569`, `src/bot.ts:2593`, `src/bot.ts:2333`, `src/bot.ts:2735`, `src/bot.ts:1900`
**Category:** necessity

**Issue:** The guarded states cannot occur, and both facts are provable from the repository:
- `const isHoneypot = false` (2159, 2569) is OR-ed into the skip conditions (2200, 2593) and printed as "Honeypot: `No`" in the alert. It can never be true; the real honeypot gate is the early return at 2094/2503.
- `realHash` / `txHash` is typed `string` (the `submitBuyTx` and `sendTxWithRetry` signatures return `Promise<string>`), so `?? 'mev_bundle'` can never apply.

**Fix:** Remove the constant and the `??` fallbacks. Have the alert print the round-trip verdict and taxes it already holds.

### WR-10: Private sell attempts reuse one build with a 60 s swap deadline, so the second routine attempt is already expired

**Slice:** R2 (exit engine), reviewer ID WR-01

**File:** `src/exitEngine.ts:541-563`, `:572-602`, `:2076`; `src/utils/txManager.ts:121-128`
**Issue:** `sendTxWithRetry` calls the builder once, and only buys get `handle.rebuild` ("Sells keep their one build", txManager.ts:126-128). `buildV2SellTx` and `buildV3SellTx` sign `deadline = now + SELL_TX_DEADLINE_SEC (60)`. A missed first attempt takes ≈57-60 s (CR-03), so attempt 2 of every routine private sell (MEV_SELL_FALLBACK_ATTEMPTS = 2) targets blocks whose timestamp is past the deadline. It reverts in simulation and can never land. The same applies to any attempt resumed after a D-03 step-aside. The exit spends ~60 s of a falling stop-loss on a dead attempt.
**Fix:** give sell escalations `rebuild` as well (the builder already re-reads the floor through its closure, so the floor does not change), or sign the deadline as `attempts × (target blocks × block time + confirm window) + margin`.

### WR-11: exit_failure_count is never reset, so the "consecutive failures" routine pause is cumulative

**Slice:** R2 (exit engine), reviewer ID WR-02

**File:** `src/exitEngine.ts:2353-2366`, `:2394-2409`; `src/utils/db.ts:494`
**Issue:** `markExitFailedHeld` only increments, and nothing resets the counter. Neither a landed partial sale, a landed `still-held-after-sell` sale (which `forgetNonClosingStreak` treats as a success for alerts) nor any usable outcome clears it. Failures hours apart therefore add up, and the fifth pauses every routine exit (stop-loss, trailing, urgency) for the position until a manual sell or a close. A `still-held-after-sell` is itself counted although a sale landed. The comments and the pause alert say "consecutive".
**Fix:** reset `exit_failure_count` (and the in-memory intent counter) when a sell of the position lands (`:3283`, where the alert streak is already cleared). Decide explicitly whether `still-held-after-sell` should count at all.

### WR-12: A promotion that arrives after the private leg leaves the fallback priced and floored as a routine sell

**Slice:** R2 (exit engine), reviewer ID WR-03

**File:** `src/exitEngine.ts:3048`, `:1257`, `:1352`, `:1416`, `:1518`
**Issue:** `adoptUpgrade()` runs only before the ladder and right after `submitPrivateSell`. If an anti-rug exit promotes the ticket during the 45 s guard reconcile, `reason` is still routine when `executePublicFallbackSell` and its V3 counterpart run. Their swap fees use `exitLegForReason(reason)`, the routine ceiling, and the floor uses the routine slippage. Meanwhile `exitSettleLeg` reads `ticket.promoted` and settles on the anti-rug leg. In a base-fee spike between the two ceilings, `publicFeeOverrides` refuses the upgraded exit's fallback.
**Fix:** call `adoptUpgrade()` again immediately before the fallback, and price the swap with `exitSettleLeg({ reason, ticket: lockOpts.ticket })` as the approval already does.

### WR-13: A second anti-rug dispatch joins a pending upgrade that carries the first dispatch's aborted signal

**Slice:** R2 (exit engine), reviewer ID WR-04

**File:** `src/utils/exitManager.ts:136-160`, `:94-107`
**Issue:** `requestAntiRugUpgrade` returns the existing `entry.upgrade.promise` on a repeat request and keeps the first requester's `handoff` and `signal`. If the first dispatch's watchdog has aborted (the D-40 per-block retry is the normal second requester), `releaseSellLock` sees `up.signal.aborted`, frees the lock and resolves `false` for the live second dispatch too. No handoff sell runs for it, and that cycle reads as a failed exit.
**Fix:** when the pending upgrade's signal is aborted, replace `handoff` and `signal` with the new requester's (keep the promise), or resolve per requester.

### WR-14: ensureApproval treats a taken-over reset-to-zero approval as approved

**Slice:** R2 (exit engine), reviewer ID WR-05

**File:** `src/exitEngine.ts:830-835`; `src/utils/privateApproval.ts:156-157`, `:173-174`
**Issue:** on a passthrough chain, `approvePrivatelyLocked`'s reset-first leg settles here and can return `preempted-by-antirug` (`if (zero.kind !== 'approved') return zero`). `ensureApproval` handles only `sent-public` and returns `true` for any other result. The exit then marks the approval signed and builds a sell with no allowance, which fails estimation. The exit is not recognized as preempted (D-57: not a failed exit). It is counted instead, after a wasted private leg.
**Fix:** in `ensureApproval`, `if (r.kind === 'preempted-by-antirug') throw new ExitPreemptedByAntiRug('approval', r);`.

### WR-15: A partial sell that sells the whole remaining balance leaves the position open

**Slice:** R2 (exit engine), reviewer ID WR-06

**File:** `src/exitEngine.ts:4286-4294`, `:4414-4473`
**Issue:** the partial amount is clamped to the balance (`actualSellAmount = balance` when `sellAmount > balance`, for example after tax losses or an earlier fallback). After it lands there is no balance-truth check: the position stays `pending` with a monitor, counts toward open positions and exposure, and shows as open on the dashboard. That lasts until some later full trigger finds the 0 balance, which may be up to the 30-minute urgency, or never under the routine pause.
**Fix:** after the partial row is written, re-read the balance; at or below `dustThresholdFor`, run `teardownGenuineClose` (or the close-pending path used at `:3297-3333`).

### WR-16: The D-57 takeover approval skips the reset-first rule

**Slice:** R2 (exit engine), reviewer ID WR-07

**File:** `src/utils/privateApproval.ts:126-138`
**Issue:** with a takeover grant, `approvePrivatelyLocked` sends `approve(spender, amount)` on the lent nonce before the AUD-EXIT-024 reset-first logic. For a USDT-pattern token holding a non-zero, short allowance, that approval reverts on chain, consuming the lent nonce. The stuck transaction is cancelled for nothing, and the anti-rug sell that follows has no allowance.
**Fix:** when `opts.currentAllowance` is non-zero and short, run `directApprovalEstimate` first. On `revert` or `failed`, spend the lent nonce on `approve(spender, 0)` through the takeover input, then send `approve(spender, amount)` normally on the next nonce.

### WR-17: computePublicMinOut guards slippage values that cannot reach it

**Slice:** R2 (exit engine), reviewer ID WR-08

**Category:** necessity
**File:** `src/exitEngine.ts:950`, `:959`, `:927`, `:1074`
**Issue:** `fallbackSlippagePct` returns either `CONFIG.slippagePercent || 5` or `Math.max(antiRug, 10, routine)`. `CONFIG.slippagePercent` is the literal 5 (`src/config.ts:297`), and MEV_SELL_ANTIRUG_SLIPPAGE_PCT is range-checked to (0, 99] (`envNumber.ts:357-363`). The value passed in is therefore always in [5, 99]. The `Math.max(0, …)` clamp, the `Math.min(…, 99)` clamp, the `slippageBps === 0` branch and the `|| 5` fallbacks defend against states the repository rules out. The 99 clamp is kept only by its old comment ("a typo >100%"), which the strict parser has since made impossible.
**Fix:** this disappears with the CR-01 rewrite (`floorFromQuote` refuses out-of-range bps itself). Otherwise drop the dead clamps.

### WR-18: The checkpoint advances on every heartbeat even when no rug-log subscription is live (for example, a failed re-attach after a reconnect), and nothing alerts

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-01

**File:** `src/anti-rug/detector.ts:1538-1557`, `src/utils/provider.ts:397-404`, `src/anti-rug/detector.ts:1409-1432`
**Issue:** `advanceCheckpointFromLive` moves `last_seen_block` to `lastLiveBlock - 1` whenever no gap is open. It never checks that anti-rug's own subscription covers the positions (`antiRugHealth(ctx) === 'connected'`). If the anti-rug attach throws during `#finishAttempt` (for example, `provider.on(filter)` rejects), the owner only logs `ws.attach.failed` (provider.ts:401-403), with no retry and no alert. It still emits `'reconnected'`. Anti-rug then sets `healthState = 'connected'`, its backfill closes the gap, and each 30-second heartbeat advances the processed checkpoint over blocks whose rug logs were never subscribed. The dashboard shows `unprotected`, but no Telegram alert fires. After a restart, the backfill starts after those blocks, so the blind window is permanent.
**Fix:** In `advanceCheckpointFromLive`, return without advancing unless `await antiRugHealth(ctx)` is `connected` or `armed-no-positions`. In that case also mark `cp.gap = true` and alert once (`[ANTI-RUG UNPROTECTED]`). Have the owner retry a failed attach on the next heartbeat, or give `WsSubscriber` an `onAttachFailed` hook so anti-rug can alert.

### WR-19: The reconnect backfill's upper bound is an HTTP head read before the new rug subscription is live, and the owner writes HTTP heads into `lastLiveBlock`; blocks in between are never read

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-02

**File:** `src/anti-rug/detector.ts:1409-1432`, `src/anti-rug/detector.ts:1600-1603`, `src/anti-rug/detector.ts:1550-1556`, `src/utils/provider.ts:589`, `src/utils/provider.ts:681-683`
**Issue:** On `'reconnected'`, anti-rug reads `currentBlock` from the HTTP provider and backfills `[checkpoint + 1, currentBlock]`, then closes the gap. The new subscription's `eth_subscribe` is only sent after ethers' `_start()` network check on the new socket. If a block lands between the HTTP head read and the moment the WS node applies the subscription, or the HTTP node lags the WS node by a block, that block is covered by neither path. The heartbeat then moves the checkpoint past it, because `lastLiveBlock` comes from the newHeads stream. Separately, `#backfill` (provider.ts:589) and `#checkStale` (682) write HTTP-read heads into `#lastLiveBlock`, a value the detector documents as "the OBSERVED head of the socket's newHeads stream" and uses as its advance bound. Each reconnect has a small but real chance of an unread block.
**Fix:** Keep the gap open after the reconnect backfill until a block delivered over the new socket is greater than the backfill's `currentBlock`, then run one more backfill from the old head. Or simply backfill with an overlap of a few blocks on the next heartbeat; duplicates are already ignored by `sameLog` and the rug events. Keep the owner's "last live" strictly to blocks seen on the socket, and use a separate field for HTTP-derived heads.

### WR-20: Pending escapes and confirm gates live only in memory while the checkpoint has already passed their rug event; a restart drops a failing escape for good

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-03

**File:** `src/anti-rug/detector.ts:494`, `src/anti-rug/detector.ts:1514-1523`, `src/anti-rug/detector.ts:2476`
**Issue:** `fullyEvaluatedThrough` holds the checkpoint only below `open` events, in-flight live evaluations and pending V3 Burns. A claimed (`unsafe`) event, its confirm gate and its pending escape (a sell that keeps failing and is retried for `retryBlocks`) do not hold it. If the process stops during that window (a D-01/D-63 controlled shutdown, a crash or an operator restart), the rug's block is already behind `last_seen_block`. After the restart nothing re-evaluates the still-held, rugged position, and the D-40 retry never resumes. The exit monitor still runs, but the anti-rug escape (one attempt, wider slippage, priority lane, anti-rug ceiling) does not.
**Fix:** Hold the checkpoint below the block of any event with a pending gate or escape. Or persist pending escapes (position key, rug event id, start block) and resume them at boot through `startAntiRugEscape`.

### WR-21: The gap flag starts closed at boot, so a heartbeat before the first backfill can move the checkpoint over the whole downtime window

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-04

**File:** `src/anti-rug/detector.ts:1494-1500`, `src/anti-rug/detector.ts:1538-1557`, `src/anti-rug/detector.ts:1036-1079`
**Issue:** `checkpointFor` creates `gap: false`. `ensureAntiRugWsSubscriber` registers the subscriber, so heartbeats start reaching anti-rug, before `backfillSinceLastSeen` sets `cp.running`. Between them come `owner.serialize(refresh…)` and `broadcastAntiRugHealth`. A heartbeat in that window finds `running === null` and `gap === false`, and writes `lastLiveBlock - 1` over a persisted checkpoint that may be thousands of blocks old. The backfill that follows then sees no gap. The window is short, but the consequence is the whole restart gap. Nothing in the design requires the first backfill to have run before the live stream may advance.
**Fix:** Initialise `gap: true` when `checkpointFor` first creates the state, so the first completed backfill (`backfillDone`) is what opens the live advance:
```ts
cp = { gap: true, failed: false, alertedFailure: false, running: null, again: false, inFlight: new Map() };
```

### WR-22: Every registration on a chain without a WebSocket starts another HTTP poller, and the fallback reports `connected` forever after one successful poll

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-05

**File:** `src/anti-rug/detector.ts:1010-1023`, `src/anti-rug/detector.ts:1728-1767`, `src/anti-rug/detector.ts:1772-1778`, `src/anti-rug/detector.ts:1121-1123`
**Issue:**

- **Duplicate pollers.** `registerAntiRugPosition` → `startChainAntiRugListener` → `startHttpPollingAntiRug` runs on every registration and every resume Step 4 call. It never checks `state.httpPolling` and keeps no handle, so each call adds a new `setInterval` with its own `lastBlock`. N positions mean N pollers, each sending `eth_getLogs` every 2 s, which invites provider 429s. Each 429 is a failed tick, so polling degrades exactly when it multiplies. This was pre-existing, but 24-19 rewrote the function.
- **Health never drops.** `httpPollCompleted` is set once and never cleared. A fallback whose every later poll fails (RPC down) still reports `connected` through `antiRugHealth`, which is the "alert that claims protection that is not there" case D-44 targets.

**Fix:** Keep one poller per chain: return early when `state.httpPolling` is already true, and store the interval handle in the chain state. Track `lastPollOkAt` and report `unprotected` (with a one-time alert) when no poll has succeeded for, say, 3 intervals.

### WR-23: Owner race: a reconnect socket that opens then closes before `#finishAttempt` runs leaves the chain on a dead socket with `isUp() === true` and no reconnect loop

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID WR-06

**File:** `src/utils/provider.ts:445-452`, `src/utils/provider.ts:455-458`, `src/utils/provider.ts:517-543`
**Issue:** On a reconnect attempt the socket's `'open'` settles the outcome, but `#finishAttempt` only runs once the owner's queue reaches it. If the socket closes in between, the close handler sees `opened === true` and calls `#onDown`. `#onDown` returns early because `#reconnecting` is still true (line 458), and it does not invalidate the generation. `#finishAttempt` then sees `gen === #generation` and `provider === #current`, sets `#reconnecting = false` and `#up = true`, re-attaches every subscriber onto the closed socket and emits `'reconnected'`. No loop is running. The heartbeat skips the ping because `readyState !== OPEN`, and `#checkStale`'s `terminate()` on an already-closed socket emits no second `'close'`. The chain stays deaf until restart while anti-rug health reads `connected`. The trigger needs the queue to be busy at open time, so it is unlikely today, but nothing in the design rules it out (a provider that accepts then immediately closes, while a `pause` or `register` is queued).
**Fix:** In `#finishAttempt`, check the socket before declaring success, and make `#onDown` record a drop that happens during an attempt:
```ts
if (outcome === 'open' && ws && (ws.readyState !== 1 /* OPEN */)) outcome = 'close';
// and in #watch's close handler for an attempt socket that already opened:
if (opened && settle) { this.#generation += 1; /* finishAttempt then treats it as a failed attempt */ }
```

### WR-24: The lock is released while the last transaction can still land at its nonce (bloXroute's final attempt; a passthrough broadcast that timed out)

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-01

**File:** `src/utils/mevStrategies/bloxroute.ts:322-324` with `src/utils/mevStrategies/reconciliation.ts:1533-1565`; `src/utils/mevStrategies/passthrough.ts:207-224`
**Issue:** D-04: "keeps the lock until the nonce is confirmed used or replaced". reconciliation.ts:366-369 itself classes bloXroute with the strategies whose transactions "can land until mined, replaced or its nonce is taken". Yet after bloXroute's last `not-landed` window the helper throws (ceiling-hit or budget-exhausted), and the caller releases the lock with that relayed transaction still valid at nonce N. The next op of the wallet reads `latest` = N and signs a second transaction on the same nonce.

In passthrough, a TIMEOUT from `broadcastTransaction` or `wallet.sendTransaction` (bounded at RPC_TIMEOUT_MS) propagates before `settleUnderLock` ever runs. The node may have accepted the transaction, but the lock is released. Flashbots handles the same TIMEOUT by reconciling the signed hash (flashbots.ts:483-497); passthrough does not. Downstream, same-nonce exclusivity and the buy intent watcher (bot.ts `settleSnipeAfterError`, `decideIntent` → `watchIntent`) limit the damage, but two signers on one nonce is still the class D-04 exists to remove.
**Fix:** In passthrough, catch TIMEOUT or network errors from the broadcast and hand the signed transaction to `settleUnderLock` anyway; build a `SentTransaction` from the signed raw, because the hash and nonce are known. For bloXroute, before the helper throws on the final attempt, settle the nonce (wait for a receipt of any signed hash or a nonce advance) or replace it with a same-nonce cancel. Either way the lock should only be released once the nonce is decided.

### WR-25: A dead Flashbots takeover hash permanently turns off the lender's D-05 replacement ladder, with no stuck mark or alert

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-02

**File:** `src/utils/txSettle.ts:435-440, 530, 537-541`; `src/utils/mevStrategies/flashbots.ts:435-439`
**Issue:** `recordSigned` pushes every hash a taker signs into `takeoverHashes`, including a Flashbots bundle transaction that missed all its target blocks. That is common: an anti-rug attempt makes one try, and the bundle can no longer land once the head passes `lastTargetBlock`. When the unsettled grant comes back, `takeoverHashes.length > 0` closes the replacement branch for the rest of the settle (line 537). The lender never bumps its transaction again, even though nothing else can take the nonce. `tryReplace` is the only place that marks the wallet stuck and sends `[WALLET STUCK]`, and it never runs. So if the base fee climbs above the lender's maxFee, the wallet (every chain, see CR-02) stays held with no health-endpoint mark and no stuck alert. Routine waiters time out with an alert that names only the holder.
**Fix:** Record each takeover hash with its last valid block (`SignedAttempt.lastTargetBlock` is already passed to `onSigned`). Ignore a Flashbots taker hash once the head is past that block, and drop it when the grant returns `unused`. Keep the "never outbid" rule only for public and bloXroute taker transactions, which stay live.

### WR-26: A failed replacement broadcast is retried silently every poll: the bid never rises, duplicate hashes pile up, and the write-ahead record grows

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-03

**File:** `src/utils/txSettle.ts:351-392` (lines 377-379), `537-541`
**Issue:** When `broadcastTransaction` fails (for example "insufficient funds for gas * price + value" on a large public buy, or "replacement underpriced" after an earlier broadcast timed out but was accepted), `sendReplacement` has already called `onSigned` and pushed the hash. It returns `false` without updating `lastBid` or `waitStart`, setting `blocked`, or alerting; the failure is logged only as `tx.settle.read-failed … (broadcast replacement)`. Because `Date.now() - waitStart >= boundMs` stays true, every poll (≤4 s) signs again. Usually it is the identical transaction, so the same hash is pushed again and appended again to the buy intent row through `onSigned`. Each later loop iteration reads one receipt per entry, so the lock-holding loop slows down without limit. If the timed-out broadcast was actually accepted, the next bid is computed from the old `lastBid` and can never clear the bump over the transaction that is live.
**Fix:** Deduplicate `hashes`, and call `onSigned` only for a new hash. On a broadcast error, raise `lastBid` to `max(lastBid, bid)` field by field (treat the bid as possibly live), set `blocked`, mark the wallet stuck and alert at the existing 10 x bound rate with the node's error text. Log the failure under its own op (`tx.replace.broadcast-failed`).

### WR-27: The consumed-nonce scan counts failed block reads as empty scans and can report our own mined transaction as `nonce-consumed`

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-04

**File:** `src/utils/txSettle.ts:336-348, 486-509`
**Issue:** `findConsumer` skips a block whose `getBlock(n, true)` read failed (`if (!block) continue`) and returns `null`. The caller then increments `emptyScans` (line 504), and after 3 such loops returns `{kind:'nonce-consumed', hash:null}`. With a degraded RPC (full-transaction block reads timing out, receipt reads failing, nonce and blockNumber reads succeeding), a replacement of ours that actually mined is reported as consumed by someone else. passthrough then reconciles only the original `tx.hash` (passthrough.ts:289-290), gets `landed-not-ours` and throws. That reports a sale or buy that did happen as a failure, and for an exit it leads to the inconclusive-guard path. Also, when the initial `startBlock` read failed, the scan covers only `head-3..head` (line 337).
**Fix:** Have `findConsumer` return a third state, "incomplete", when any block read failed, and increment `emptyScans` only after a complete scan found nothing. When `startBlock` is null, use a wider back-scan (for example `MAX_SCAN_BLOCKS`) instead of 3 blocks.

### WR-28: The settle loop awaits Telegram alerts inside the wallet lock before its next money action (D-33)

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-05

**File:** `src/utils/txSettle.ts:311, 331, 374, 389, 468, 592`; `src/utils/notifier.ts:90-110`
**Issue:** D-33: "never `await` an alert before a money action". `settleUnderLock` awaits `alert()` on the stuck, blocked, replaced, record-failed and preempted paths while holding the wallet lock. The next iteration may lend to an anti-rug op or send a replacement. The notifier's axios `timeout` (RPC_TIMEOUT_MS, 15 s) is a socket timeout with no wall-clock wrapper; the bloXroute strategy wraps its own axios call in `withTimeout` for exactly this reason (bloxroute.ts:276-296). An anti-rug op queued during a slow Telegram call waits that much longer for the takeover.
**Fix:** Send the settle's alerts without awaiting them, as `nonceAuthority.alertSafely` does: `void alert(msg).catch(...)`. If ordering matters for the recovery alert, wrap it in `withTimeout(..., rpcTimeoutMs())`.

### WR-29: Impossible-state guard: the "promote a promoted ticket's routine waiter" branch in `enqueue` can never run

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID WR-06

**File:** `src/utils/nonceAuthority.ts:594-600`
**Category:** necessity
**Issue:** The branch fires only when `ticket?.promoted && lane === 'routine'`. Its only non-null `ticket` caller is `acquire` → `withNonceLock`, which sets `lane = 'priority'` whenever `opts.ticket.promoted` is true (lines 811-812). The path from that read to `enqueue` is synchronous (`acquire` is called directly and `enqueue` runs in the Promise executor), so `promoted` cannot change in between. The other two `enqueue` callers (`stepAsideFor` line 779, `finishTakerTurn` line 724) pass `ticket = null`. The branch briefly sets `promoted = false` before re-promoting, which would mislead a future editor about the invariant.
**Fix:** Remove the branch, and state the invariant ("a promoted ticket always enters in the priority lane, withNonceLock lines 811-812") in the comment above `enqueue`.

### WR-30: `ANTIRUG_LP_REMOVAL_PCT` allows 100, which turns off anti-rug signal 1

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-01

**File:** `src/utils/envNumber.ts:534-542`; the comparison is at `src/anti-rug/detector.ts:2139` and `:2263`.

**Issue:**
- The spec allows `max: 100`.
- The detector trips signal 1 on `lpRemovedPct > lpRemovalPct`, and `lpRemovedPct` can be at most 100. So `<PREFIX>_ANTIRUG_LP_REMOVAL_PCT=100` means signal 1 can never fire, even when all the LP is pulled.
- The exit percentages in the same file were capped at 99 for exactly this reason ("100 or more puts the stop price at or below 0, where it can never fire", lines 304-307). This key was not given the same cap.

**Fix:** Set `max: 99` (or allow decimals up to 99.99) and say why in the comment. Alternatively make the detector use `>=` and keep 100 as "only a full removal trips". Either way the parser must not accept a value that disables the signal.

### WR-31: The "refuse an older schema" path checkpoints the live database, so loading db.ts is not read-only

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-02

**File:** `src/utils/db.ts:40-49` (`db.close(); throw err;`); also `src/utils/dbPath.ts:356-358` (`if (!handedOver) db.close()` after the read-write open).

**Issue:**
- **The claim.** The comment at db.ts:33-39 says loading the module "never changes the database" and that both refusals "are reads".
- **What actually happens.** The connection has already been opened read-write, without `readonly`, by `openGuardedDb`. Closing the last read-write connection of a WAL database makes SQLite checkpoint the `-wal` into the main file and delete the `-wal`.
- **The repo already knows this.** `scripts/db-upgrade.ts:175-178` keeps its connection open on every refusal precisely because "closing the last connection of a WAL database checkpoints it (a write)".
- **Why it matters now.**
  - The live database is at schema 7 and has a non-empty `-wal`: the 2026-11-13 evidence in D-54 shows a page-1 frame was added.
  - Any `npm start`, or any script that imports `src/utils/db.ts`, run before `npm run db:upgrade` will hit `DB_REFUSED_OLDER_SCHEMA`. It then rewrites `data/bot.db` and removes `data/bot.db-wal`.
  - No rows are lost, but the live files stop matching the SAFE-01 / 24-BASELINE manifest, so the `verify-prod-untouched` proofs (AC-59, AC-74) can no longer hold.
  - The same happens on the `DB_REFUSED_NEWER_SCHEMA`, `UNINITIALISED` and `REPLACED` refusals inside `openGuardedDb`.

**Fix:** Decide before the read-write open. The probe already has `userVersion`, so refuse `probe.userVersion < current` inside `openGuardedDb`, add `pendingLegacyItems` to the probe-copy read, and only then open read-write. If a refusal still has to happen after the read-write open, do what db-upgrade does: throw without closing and let process exit discard the handle. Or reopen with `{ readonly: true }` for the check. Correct the db.ts comment to match.

### WR-32: Schema 10 is not idempotent on its own. A re-run multiplies buy amounts by 10^18

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-03

**File:** `src/utils/dbSchema.ts:296-309`; `user_version` is written only at `:646-648`.

**Issue:**
- **The step.** Version 10 runs `parseEther` on every `buy`/`fail` row's `amount_in`. Unlike steps 6-9 and 11-17, it has no guard that makes a second run do nothing.
- **Why a second run is possible.** Each step commits in its own `db.transaction`, and `user_version` is written once, after step 17. If any later step fails, the database is left at `user_version` 7 with amounts already in wei. Examples: v13's rebuild hitting a foreign-key violation (IN-02), a disk-full error, or a crash.
- **What the next run does.** It converts again: `parseEther("10000000000000000")` becomes 1e34 wei. Every cost basis is then corrupted, every risk check fails closed, and the P&L figures are wrong.
- **Why it is safe today.** `scripts/db-upgrade.ts` wraps the whole run in `BEGIN EXCLUSIVE`, and db.ts migrates only a fresh Vitest database. Nothing in `migrateSchema` itself enforces this, and its header invites more callers ("shared with scripts/db-init.ts and scripts/db-upgrade.ts"). R9 calls `migrateSchema` without an outer transaction (check-real-db-migration.ts step 4).

**Fix:** Make the function atomic itself, and also stamp each step's version:
```ts
export function migrateSchema(db: Database.Database): void {
    db.transaction(() => migrateSchemaSteps(db))(); // nests as a SAVEPOINT inside db:upgrade's BEGIN EXCLUSIVE
}
// and inside each step: db.pragma(`user_version = ${n}`) at the end of its own transaction
```

### WR-33: A pending position with an unknown token total reads as zero exposure, so held capital is hidden from the caps

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-04

**File:** `src/riskManager.ts:91-96` (the `remainder` condition) and `:140-149` (`openPositionExposures`).

**Issue:**
- **The rule.** `positionCostShares` charges the whole remaining cost to the first sell-side row when `total === null || total <= 0n || units === null`. That is described as "fail closed: the loss counts early".
- **The reuse.** `openPositionExposures` subtracts the same charges to get the cost still deployed.
- **The effect.** A pending position whose `position_token_units` is NULL (a v11 backfill that found no `exit_state` row and no sells) or whose partial-sell row lacks `amount_in` reads as 0 deployed after its first partial sell, even though the wallet still holds most of it. Both the exposure cap and the D-21 per-chain `MAX_CAPITAL` cap then under-count. For exposure, "fail closed" means counting the position as still deployed, not as gone.

**Fix:** For open positions, use a separate rule. When the share cannot be computed, count the whole buy cost as still deployed:
```ts
function openPositionExposures() {
  for (const { buy, sells } of positionsForRisk().positions) {
    if (buy.status !== 'pending') continue;
    const total = positionTokenUnits(buy);
    const unknown = total === null || total <= 0n || sells.some((s) => soldTokenUnits(s) === null);
    const charged = unknown ? 0n : positionCostShares(buy, sells).reduce((a, s) => a + s.costWei, 0n);
    out.push({ chain: buy.chain, wei: buyCostWei(buy) - charged });
  }
}
```

### WR-34: Five numeric MEV keys still bypass the strict parser (prefix parse, silent fallback to the default)

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-05

**File:** `src/utils/mevStrategies/reconciliation.ts:723-737` (`MEV_CONFIRM_WINDOW_MS`, `MEV_CONFIRM_POLL_MS`, `MEV_SELL_MAX_PRIORITY_FEE_GWEI`, `MEV_BUY_MAX_PRIORITY_FEE_GWEI` via `parsePositiveInt` / `parsePositiveNumber` at `:1640-1650`); `src/utils/mevStrategies/flashbots.ts:122,403,534` (`MEV_BUY_TARGET_BLOCKS`). None of them appear in `ENV_NUMBER_SPECS` (`src/utils/envNumber.ts:78-412`).

**Issue:**
- **The rulings.** D-19 and D-22 say "one shared parser" for every numeric config, exit and anti-rug key, with durations parsed strictly ("no `60s` read as 60").
- **What these keys do instead.** They still use `parseInt`/`parseFloat` with a fallback: `MEV_CONFIRM_WINDOW_MS=45s` is read as a 45 ms window, `MEV_SELL_MAX_PRIORITY_FEE_GWEI=2.5.0` is read as 2.5, and `abc` silently falls back to the default.
- **Money paths.** The confirm window decides when a sell attempt is declared not-landed, and `exitBudget.ts:94` sizes the dashboard sell budget from it. The sell tip ceiling drives what exits bid.
- **No check catches it.** `collectEnvProblems` never sees these keys, so the R10 preflight cannot flag them. Boot does not refuse them either.

**Fix:** Register the five keys in `ENV_NUMBER_SPECS` with their current defaults and ranges. Read them with `readEnvNumber` in `buildReconcileConfig` and `bundleTargetBlocks`, and delete `parsePositiveInt`/`parsePositiveNumber`/`parsePositiveIntClamped`. `assertEnvNumbers` and `collectEnvProblems` then cover them automatically.

### WR-35: `.env.example` still says `MAX_TOTAL_EXPOSURE` adds ETH and BNB together, which contradicts D-21 and the code

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID WR-06

**File:** `.env.example:65-66`

**Issue:**
- **What the note says.** "NOTE: Sums raw native amounts across chains (ETH + BNB). Set with awareness of mixed denominations."
- **What the code does.** Since 24-09, `canSnipe` compares this cap per currency (`countedExposureWei`, `riskManager.ts:280-288`; D-21 "never ETH plus BNB").
- **Why it matters.** An operator who sizes the cap from this note believes 10 is the combined limit. In fact up to 10 ETH and 10 BNB can be deployed at the same time, so real exposure can be double what they intended.

**Fix:** Replace the note: "compared per native currency: ETH chains (eth, base, arb) share one total, BNB (bsc) has its own; each total must stay at or under this value".

### WR-36: One throwing position aborts the rest of Emergency Sell All, and can leave a zombie "running" job that answers every later press

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-01

**File:** `src/api/emergencyJob.ts:222-233, 258-261`
**Issue:** `runJob` awaits `runPosition` in a plain `for` loop with no per-position try/catch.
- If `runPosition` throws for position k, the whole `runJob` rejects. Possible throws include `dashboardSellBudgetMs` -> `buildReconcileConfig` (fails closed on a missing tip schedule, `reconciliation.ts:719`), `readEnvNumber`, and `storedPositionDex`.
- The `.catch` at 258-261 then marks every still-`queued` position `failed-held: job error` **without attempting it**. One bad position stops the "sell ALL" for every position after it.
- The catch only rewrites `queued`. A position already `blocked` from an earlier pass stays `blocked`, and the retry loop that would re-run it is dead. `isRunning(job)` stays true forever, so line 244 returns this dead job on every later press, with `reused: true`.
- Result: Emergency Sell All is disabled for the rest of the process, and the dashboard shows "running".

**Fix:** Contain each position. Have the job catch finalize every non-final state.
```ts
async function runPositionSafe(contexts: ChainContext[], job: Job, p: JobPosition): Promise<void> {
    try { await runPosition(contexts, job, p); }
    catch (err) {
        if (ACTIVE.has(p.state) && p.state !== 'settling')
            Object.assign(p, { state: 'failed-held', reason: `position error: ${err instanceof Error ? err.message : String(err)}` });
        log.error({ err, jobId: job.jobId, tradeId: p.trade.id, op: 'operator.emergency.position-threw' }, 'Emergency sell of a position threw');
    }
}
// use runPositionSafe in both loops; in the job-level catch:
for (const p of job.positions) if (p.state === 'queued' || p.state === 'blocked' || p.state === 'waiting-for-wallet')
    Object.assign(p, { state: 'failed-held', reason: `job error: ...` });
```

### WR-37: A persistent stuck mark keeps the job running indefinitely; later presses reuse it and never select positions acquired since

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-02

**File:** `src/api/emergencyJob.ts:225-233, 244-245`
**Issue:**
- The blocked-retry loop has no bound. A `takeoverBlocked` mark can persist as long as the stuck nonce stays unsettled (D-05 "keeps the lock"), which can be hours in a fee spike.
- While it persists, `startEmergencyJob` returns the old job to every later press (line 244) and never calls `select()`.
- So positions not in the original selection are never attempted by any later Emergency Sell All press while that job lives:
  - a buy that had already passed its in-lock pause re-check when the first press paused;
  - anything bought after the operator pressed Resume.
- When the mark clears, the job retries only its own blocked rows and then finishes. The operator was told "the running job answers this press" (`controls.ts:177`) and the panel shows only the old rows. Nothing says the newer positions were left out.

**Fix:** On a reused press, merge newly selected pending trades into the running job as `queued` and process them. Alternatively, bound the blocked wait by a configured cap after which the rows read `failed-held: wallet-stuck` and the job finishes. Either way, return `addedCount` and show it.
```ts
if (running !== null && isRunning(running)) {
    const known = new Set(running.positions.map((p) => p.trade.id));
    const added = select().filter((t) => !known.has(t.id));
    for (const trade of added) running.positions.push({ trade, state: 'queued', reason: null, late: false, txHash: null, budget: null, wallet: null });
    if (added.length > 0) kickQueued(contexts, running); // a runner that drains new queued rows
    return { job: jobView(running), reused: true };
}
```

### WR-38: `blockingMark` ignores the mark's chain, so a stuck transaction on one chain blocks emergency sells on every chain

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-03

**File:** `src/api/emergencyJob.ts:134-137`
**Issue:**
- Every chain's wallet comes from the one `PRIVATE_KEY` (`chainRegistry.ts:1029`), so the address is the same on ETH and BSC.
- `StuckWalletMark` carries `chain` (`nonceAuthority.ts:389`), but the job matches only `w.wallet === wallet.toLowerCase()`.
- So a stuck ETH nonce marks every BSC position `blocked (wallet stuck)`. Those positions are never attempted until the ETH nonce settles, even though BSC nonces are independent.
- The nonce lock itself is keyed by address only (`nonceAuthority.ts:416, 809`). That is the R-slice owning nonceAuthority's to judge, but the job adds its own cross-chain block on top.

**Fix:**
```ts
function blockingMark(chain: string, wallet: string) {
    const m = getStuckWallets().find((w) => w.chain === chain && w.wallet === wallet.toLowerCase() && w.takeoverBlocked);
    ...
}
```
Pass `t.chain` and `p.trade.chain` at lines 178 and 230. Flag the address-only lock keying to the nonceAuthority slice, because a D-58 takeover could otherwise be attempted across chains.

### WR-39: "Given up at budget" is not final: a sell can still be signed after the job marks the position `failed-held: budget-expired`

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-04

**File:** `src/api/emergencyJob.ts:208-219` (with `src/exitEngine.ts:3027-3046`)
**Issue:**
- In the sell builder, `budget?.check()` runs *before* `await baseBuilder()`, which does async RPC work (gas, nonce).
- The signature and `markSellSigned()` come after that, so a budget that expires during `baseBuilder()` still lets the sell be signed and broadcast.
- The job polls every 250 ms. It sees `expired() && !sellSigned`, marks the row `failed-held: budget-expired` (inactive), and the job can read **finished** while that sell is in flight.
- The comment at 216 ("never expected: no body signs after the expiry") is false for this window.
- No double sell follows, because a second press or force-sell hits the sell lock. But the operator sees "still held" and "finished" for a position whose sale is being broadcast. If it lands, the row silently flips to sold.

**Fix:** Close the window in the exit:
- re-check the budget immediately before the signature (inside the strategy's sign step, after the build); or
- record a `signing` flag (`budget.markSigning()` set before `baseBuilder()`, cleared on abort) and have the job treat `signing` like `sellSigned` (state `settling`).

Also make the late writer at 217-219 always write the final outcome, not only a closing one.

### WR-40: A failed Emergency pause is never shown to the operator

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-05

**File:** `src/api/routes/controls.ts:173-178`; `dashboard/src/pages/ChainControls.tsx:116-142`; `dashboard/src/lib/emergencyJob.ts:95-102`
**Issue:**
- When the pause write fails, the route deliberately sells anyway and answers `200 { jobId, paused: false, pauseError }`.
- `startOrReuse` reads only `jobId`, and `handleEmergencySell` never looks at `paused`.
- No `pause_state_change` is broadcast on failure, so no banner appears.
- Result: the operator believes D-48 "pause first" happened while every buy path is still live and can buy into the sell-off.

**Fix:** Surface it.
```ts
const paused = (answer.body as { paused?: unknown } | null)?.paused;
if (answer.status === 200 && paused === false) {
  const why = (answer.body as { pauseError?: string }).pauseError ?? 'unknown error';
  setEmergencyError(`Buying was NOT paused (${why}). Selling continues. Press Pause or run npm run pause now.`);
}
```
Add a `pauseFailed` field to `StartDecision` so the pure module has unit evidence for it.

### WR-41: The job panel can loop on "retrying" forever, cannot be closed, keeps polling after unmount, and is lost on reload

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-06

**File:** `dashboard/src/lib/emergencyJob.ts:137-138`; `dashboard/src/components/EmergencyJobPanel.tsx:165-169`; `dashboard/src/pages/ChainControls.tsx:33-56`
**Issue:**
- `nextPoll` keeps polling on any 404. A job is in-memory only, so a bot restart, or the KEEP_FINISHED pruning when more than 20 jobs exist, makes it 404 permanently. The panel then shows "(HTTP 404); retrying" forever.
- Close is rendered only when `!keepPolling`, so the panel cannot be closed. This confirms UI-REVIEW top fix 7.
- The unmount cleanup clears only the timer present at unmount. A fetch in flight at unmount still passes `pollingJobId.current === jobId` and schedules a new timer, so polling continues after the page is left, forever in the 404 case.
- A reload mid-job loses the panel (`jobView` is local state). The only recovery is pressing Emergency Sell All again, through the typed CONFIRM dialog, which re-pauses and, if the job has finished meanwhile, starts a new sell-all.

**Fix:**
- After N consecutive 404s (e.g. 5), stop polling and show "The job is no longer known to the bot (restarted?). Check positions." with Close.
- Always render Close, labelled "Hide (the job keeps running)" while it runs.
- Set `pollingJobId.current = null` in the unmount cleanup.
- Add `GET /api/controls/jobs/current` (the running job, or null) and read it on mount, so a reload re-attaches without a new press.

### WR-42: The Stop note states "Anti-rug still protects N held positions" without checking protection, before positions load, and with the wrong plural

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-07

**File:** `dashboard/src/pages/ChainControls.tsx:152-155`
**Issue:**
- `held` is the count of every open position on the chain, from a page-local `useWebSocket()` (see WR-08) whose `positions` start as `[]` until `refreshFromRest` returns.
- While positions load, the note reads "protects 0 held positions". With one position it reads "1 held positions".
- It claims protection for positions on a chain whose anti-rug state is `unprotected`, `disconnected` or `reconnecting` (D-44 exists exactly to stop that claim). That is a false capital-safety statement. This confirms UI-REVIEW top fix 2.

**Fix:** Read positions and `chainWsHealth` from `useWs()`. Show no number until positions have hydrated (track `positionsLoaded`). Derive the claim from the state.
```ts
const h = chainWsHealth[chainName]?.state;
const n = positions.filter((p) => p.chain === chainName).length;
const noun = n === 1 ? 'position' : 'positions';
if (!positionsLoaded) return 'Stopped: no new buys.';
if (h === 'connected' || h === 'armed-no-positions') return `Stopped: no new buys. Anti-rug still protects ${n} held ${noun}.`;
return `Stopped: no new buys. ${n} held ${noun}; anti-rug is ${h ?? 'unknown'} on this chain: check the Anti-Rug Monitor.`;
```

### WR-43: ChainControls opens its own WebSocket, and `useWebSocket` reconnects after unmount, leaking a socket per visit

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-08

**File:** `dashboard/src/pages/ChainControls.tsx:23`; `dashboard/src/hooks/useWebSocket.ts:305-330`
**Issue:**
- ChainControls calls `useWebSocket()` directly instead of `useWs()`. That gives a second socket and a second source of truth for positions, chain statuses and anti-rug health on one page.
- On unmount the cleanup calls `wsRef.current.close()`, then `onclose` fires and schedules `setTimeout(connect, 3000)` after the cleanup has already run. `connect()` sees `wsRef.current === null` and opens a new socket.
- Every visit to Chain Controls therefore leaves a permanently reconnecting socket. Each reconnect also fires the four REST calls in `refreshFromRest`.

**Fix:** Use `useWs()` in ChainControls. In `useWebSocket`, add an `unmounted` ref checked in `onclose` (no reconnect after cleanup), and null `onclose` before `close()` in the cleanup.

### WR-44: The Resume button stays disabled ("Resuming...") after its first successful use; a failure is shown only in the console

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-09

**File:** `dashboard/src/components/PauseBanner.tsx:158-186`
**Issue:**
- `PauseBanner` is rendered unconditionally by `Layout.tsx:47` and returns `null` when not paused, so the component stays mounted.
- After a successful Resume, `resuming` is never reset. It remains `true`.
- The next pause (a second Emergency Sell All, or a preflight or CLI pause) renders the banner with a disabled "Resuming..." button. The operator cannot resume from the dashboard until a page reload.
- On a failed Resume, the only signal is `console.error`. The button re-enables with no message.

**Fix:** Reset `resuming` when `pauseState.paused` changes, and show an error line.
```ts
const [resumeError, setResumeError] = useState<string | null>(null);
useEffect(() => { setResuming(false); setResumeError(null); }, [pauseState?.paused, pauseState?.pausedAt]);
// in catch: setResumeError('Resume failed. Try again or run npm run resume on the host.');
```

### WR-45: The dashboard discards GET /pause's fail-closed 503, so a DB read failure shows "not paused"

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-10

**File:** `dashboard/src/hooks/useWebSocket.ts:99-109`; `src/api/routes/controls.ts:278-285`
**Issue:**
- WR-02 (Phase 20) made GET /pause answer `503 { paused: true, pausedBy: 'unknown' }` on a DB read failure so that "the banner is sticky".
- `refreshFromRest` applies the body only `if (pauseRes.ok)`, so a 503 leaves `pauseState` null and no banner shows.
- That is the exact failure the server comment says it prevents.

**Fix:** Apply the body for 503 too, or treat any non-OK as unknown.
```ts
if (pauseRes.ok || pauseRes.status === 503) { const pauseData = await pauseRes.json() as PauseState; setPauseState({ ... }); }
```
Render `pausedBy === 'unknown'` as "Pause state unknown (DB read failed): treat as paused; see the logs."

### WR-46: Rejected WebSocket upgrades write to a socket with no 'error' listener (an unauthenticated crash-to-shutdown race)

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-11

**File:** `src/api/ws/handler.ts:47-87`
**Issue:**
- Node's http server removes its own `socketOnError` listener before emitting `'upgrade'`.
- In the 400, 404 and 401 paths the handler calls `socket.write(...)` then `socket.destroy()` with no `'error'` listener attached. These paths are reachable without a session.
- If the peer has already reset the connection, the write fails synchronously, Node calls `destroy(err)`, and an `'error'` event is emitted on the next tick with no listener. That becomes an uncaught exception, which `bot.ts:5531` turns into a controlled shutdown that leaves positions unmonitored.
- The window is narrow (request then immediate RST). The `try` added by 24-06 does not cover it, because the error is asynchronous.
- The ws library's own documentation attaches `socket.on('error', ...)` first in every upgrade handler for this reason.

**Fix:**
```ts
return (req, socket, head) => {
    const onSocketError = (err: Error) => log.warn({ op: 'api.ws.upgrade-socket-error', err: err.message }, 'WebSocket upgrade socket error');
    socket.on('error', onSocketError);
    try {
        ...
        wss.handleUpgrade(req, socket, head, (ws) => { socket.removeListener('error', onSocketError); addClient(ws); ... });
    } catch (err) { ... }
};
```

### WR-47: Each position row resolves its trade id by token and chain, not by its own buy id

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-12

**File:** `src/api/helpers/positions.ts:88-89`
**Issue:**
- `getPnL()` already returns `buy_id` for each row. The helper instead looks up `getTradeIdForPendingToken(token, chain)`, which returns the newest pending buy of that token (`db.ts:884-886`).
- With two open positions in one token on one chain (legacy rows; D-70 records that this state exists), both rows get the newer trade's `tradeId`, `exitState`, `exitStatus` and `exitFailureCount`.
- Consequences: the older position can show another row's "Exit failed — still held" badge or lack its own. Force Sell posts the wrong trade id. Anti-rug `antirug_state_update` merges by `tradeId` into both rows.

**Fix:** `const tradeId = trade.buy_id;` and drop the lookup.

### WR-48: When the value is unavailable, the P&L column shows the realized P&L, which for an unsold position is the whole cost as a loss

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-13

**File:** `dashboard/src/components/PositionTable.tsx:18-22, 172-173`
**Issue:**
- Plan 24-09 Task 11 made `currentPrice` and `unrealizedPnl` null when the quote fails or the amount is unknown, so the bot "shows no made-up number" (D-21).
- The P&L cell still renders `formatPnL(pos.unrealizedPnl ?? pos.pnl)`. For a position with no sells, `pnl` is `-(cost + buy gas)` (`db.ts:349`, "negative when no sells").
- So a quote failure displays a red 100% loss, which can push an operator into a panic Force Sell. Sorting uses the same fallback.

**Fix:** Render `unrealizedPnl === null ? 'P&L unavailable' : formatPnL(unrealizedPnl)`. Show the realized part separately (e.g. in the expanded row). Sort nulls last.

### WR-49: The Anti-Rug Monitor's empty state always says "Anti-rug monitoring is active"

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-14

**File:** `dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx:254-259`
**Issue:**
- The no-events copy is unconditional: "Anti-rug monitoring is active on {CHAIN}."
- It renders next to a red `disconnected` or `unprotected` indicator, and also when `wsHealth` is undefined (no indicator at all, e.g. right after load or on an HTTP-polling chain before its first health push).
- D-44 exists to stop the dashboard claiming protection it does not have.

**Fix:** Derive the sentence from `view`.
- `connected`: "active";
- `armed`: "armed, no positions";
- `reconnecting` or `starting`: "reconnecting";
- otherwise: "NOT protecting positions on {CHAIN}";
- `wsHealth` undefined: "status not received yet".

### WR-50: The breaker banner headline says "N triggers in last hour" for a configurable window and for persisted trips

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-15

**File:** `dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx:52-56`
**Issue:**
- The headline hard-codes "last hour", while `windowHours` comes from `ctx.chain.antiRug.circuitBreakerWindowHours` (`antiRug.ts:135`).
- Since 24-19 a trip is persisted across restarts, so the next line can say "Tripped since <yesterday>" while the headline says "in last hour". The UI-REVIEW Pillar 1 warning is confirmed.

**Fix:** `${single.triggerCount} triggers within ${single.windowHours} h when it tripped`.

### WR-51: The "24h P&L" stat card sums the realized P&L of buys made in the last 24 h, counting every open position as a full loss

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-16

**File:** `src/api/routes/health.ts:72-77`; `dashboard/src/pages/Overview.tsx:65, 163`
**Issue:**
- `getPnL({ fromTimestamp })` filters by **buy** timestamp (`db.ts:249`). `realized_pnl` for a buy with no sells is `-(cost + gas)`.
- So the card shows a large loss equal to the capital in positions opened today. It also omits P&L from positions bought earlier but sold today.
- The figure is pre-existing, but it is the operator's daily-loss read and disagrees with the per-chain breaker gauges added by 24-09 Task 12.

**Fix:** Compute it from the sell-side events in the window (`pnlEvents(oneDayAgoSec)` summed, as `/risk/pnl` does), or relabel and source it from `getRiskLimits(...).dailyLoss`.

### WR-52: Start pressed while the chain's WebSocket is reconnecting leaves the DEX subscribers paused and starts an HTTP poller instead

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-17

**File:** `src/bot.ts:3692-3701` (reached from `src/api/routes/chains.ts:183-190`)
**Issue:**
- `onRestart` calls `wsOwner.resume('dex')` only `if (ctx.wsOwner && ctx.wsProvider)`, and `ctx.wsProvider` is `wsOwner.current`, which is null mid-reconnect.
- In that window the paused `'dex'` subscribers are never resumed, so the owner will not re-attach them after the reconnect. Each DEX instead goes through `startDexListener`, which sees no provider and starts an HTTP poller on a WS chain.
- The chain reads "running", with slower polling-based detection, until another Stop and Start.

**Fix:** Branch on `ctx.wsOwner` alone. `resume('dex')` already defers attachment to the new connection while reconnecting (`provider.ts:328-336`).
```ts
if (ctx.wsOwner) { /* register missing, then resume('dex') */ }
```

### WR-53: The dashboard the bot serves predates Phase 24, and the build config keeps regenerating `.js` copies that shadow the reviewed `.tsx`

**Slice:** R6 (dashboard API and frontend), reviewer ID WR-18

**File:** `dashboard/tsconfig.json` (no `noEmit` / `outDir`); `dashboard/package.json:8` (`"build": "tsc -b && vite build"`); `dashboard/dist/` (built 2026-05-27)
**Issue:**
- **The served build is stale.** `server.ts:163` serves `dashboard/dist`, last built May 27. It contains none of the Phase 24 dashboard code (no `jobs/` poll; see the stale `ChainControls.js:77-89`).
- Against the new API, that old UI reads `result.failed` from `{ jobId, reused, ... }`, so it shows **nothing** after an Emergency Sell All press: no progress, no errors, no pause note.
- **The build keeps making shadow copies.** With no `noEmit`, `tsc -b` emits `.js` next to every `.tsx` in `src`, which is where the 38 stale copies came from.
- Vite's default `resolve.extensions` puts `.js` before `.tsx`. So the dev server, or any `.tsx` edited without a full build, renders the old components. Deleting the copies (UI-REVIEW operator reminder) does not stop the next build from re-creating them.

**Fix:**
- Add `"noEmit": true` to `dashboard/tsconfig.json`.
- Delete `dashboard/src/**/*.js`.
- Rebuild `dashboard/dist` before the UAT.
- Optionally, have preflight or the server log a warning when `dashboard/dist/index.html` is older than the newest `dashboard/src` file.

### WR-54: The flip gate ignores Vitest's exit status, so a run with unhandled errors passes as FLIPS OK

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID WR-01

**File:** `scripts/check-knownbug-flips.ts:218-242`, `:265-283` (and `classifyReport` at `:111-136`)
**Issue:** In `--head` mode, `runRealpath` reads only the wrapper's verdict line (`verdict: untouched` and `ledger: ok`) and ignores `r.status`. The wrapper passes Vitest's exit status straight through. `classifyReport` looks only at `testResults[].assertionResults` and file-level `status === 'failed'`.

Vitest exits 1 and sets `success: false` in the JSON report when there are unhandled errors or rejections, or a teardown or globalSetup failure, even when every assertion passed. Those errors appear in no `assertionResults` entry. The gate then prints `FLIPS OK` and exits 0. An unhandled rejection on a real-path money path is exactly the signal this suite exists to surface. The wrapper's own `--report` gate, which refuses a report showing failures, is not engaged because `--report` is not passed.

D-120 removed the per-plan flip gate, so the tool is dormant today. It stays in the repo and is still documented in the protocol.
**Fix:** In `runRealpath`, return the wrapper exit status and fail (exit 1) when it is non-zero. Also treat `report.success === false` or `report.numFailedTestSuites > 0` as a plain failure in `classifyReport`. Alternatively, pass `--report <path>` to the wrapper so its existing report gate applies.

### WR-55: R9 on a multi-version range (the operator's real 7→17 upgrade) checks most tables by row count only

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID WR-02

**File:** `scripts/check-real-db-migration.ts:956-980`; the per-version guards at `:329` (8), `:355` (9), `:489` (12), `:543` (13), `:592` (14), `:622` (15), `:648` (16), `:676` (17)
**Issue:** The "every other table unchanged row for row (content hash)" checks of entries 8, 12, 13, 14, 15, 16 and 17 run only when that version is the only step, or the last step, of the run. The generic risk-facts comparison is switched off for any range that contains 9, 10 or 11 (`onPurpose`, line 970-972). Entry 9's open-position and failed-buy count checks run only when version 9 is the last step (line 355).

The baseline backup is at `user_version` 7 (`24-BASELINE.json`), and the live database will take the whole 8..17 range in one `db:upgrade`. On that run:
- `lp_baseline`, `db_meta` and `sqlite_sequence` are checked only by row count;
- the open-position count and failed-buy count after the status lifecycle step are not asserted at all. Only the wei exposure sums in entry 10 indirectly cover status moves of rows with a non-zero amount.

A migration step that rewrites `lp_baseline` contents, or flips a zero-amount row's status, passes R9 on the real copy. D-120 kept R9 as the one real-data proof per schema step.
**Fix:** Add a generic rule: for every table that existed before the run and that no version in the range declares it changes, require `post[t].sha256 === pre[t].sha256`. Give each R9_ASSERTIONS entry a declared `changes: string[]` list so the generic rule can exclude exactly those tables. Make entry 9's count checks run whenever 9 is in the range: compare `open_positions` and `failed_buys` from the post-run facts, since nothing after 9 changes a status.

### WR-56: R9 and the R10 rehearsal never run the real `db:upgrade` sequence (outer `BEGIN EXCLUSIVE` plus `runLegacyDataUpgrade`)

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID WR-03

**File:** `scripts/check-real-db-migration.ts:949-950`, `:992` (it calls `migrateSchema(db)` alone, outside any transaction) vs `scripts/db-upgrade.ts:228-242` (`BEGIN EXCLUSIVE`, then `migrateSchema`, then `runLegacyDataUpgrade`, then `COMMIT`)
**Issue:** The live database is upgraded only by `db-upgrade.ts`, and that runs more than R9 proves:
1. every `db.transaction()` inside `migrateSchema` runs as a nested SAVEPOINT inside the outer exclusive transaction;
2. `runLegacyDataUpgrade` then rewrites every `trades.chain = 'mainnet'` row to `'eth'`, which changes `exposure_by_chain` and `realized_loss_by_chain` keys, and may import `.bot-state.json`.

R9 counts `legacy_mainnet_rows` but never applies or checks the rewrite. The rehearsal deliberately does not migrate. `test/integration/dbUpgrade.test.ts` covers the script on synthetic temp repos, not on the real backup copy. So nothing proves on real rows that the operator's exact upgrade sequence keeps every row and the risk facts (with the expected chain remap).
**Fix:** Add an R9 mode (or make it the default) that runs the same sequence as `db-upgrade.ts` on the copy: `BEGIN EXCLUSIVE`, `migrateSchema`, `runLegacyDataUpgrade(copyDb, workDir)`, `COMMIT`. Then assert the row counts, the risk facts with every `'mainnet'` key folded into `'eth'`, and the kill-switch state. Better still, factor the upgrade body of `db-upgrade.ts` into one exported function that both the script and R9 call.

### WR-57: Malformed `Ratifies:` lines are silently ignored, not reported as `ratification-invalid` (D-251 review of 34c1020d)

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID WR-04

**File:** `scripts/check-commit-taxonomy.ts:100` (`RATIFIES_LINE_RE = /^Ratifies: ([0-9a-f]{40})\s*$/`), `:382-388`, header `:22-26`
**Issue:** The header, the 34c1020d commit message and the 24-20 slice-1 hand-off (D-225) all say "every other Ratifies line ... is a ratification-invalid violation". The code only collects lines that match the exact regex. These are all dropped silently:
- `Ratifies: c2e0e19` (short SHA);
- upper-case hex;
- `Ratifies:  <sha>` (two spaces), or `ratifies: <sha>`;
- `Ratifies: <sha> (reason)`;
- a `Ratifies:` line on a `behavior:` merge commit (WR-27 merges are never scanned).

The gate still fails, because the original `protected-change-not-behavior` violation remains, so this is fail-closed in effect. But the operator sees no message saying their ratification was rejected or why. A malformed line on a commit with nothing to ratify produces no violation at all. The five self-test cases do not cover a malformed line, a non-descendant ratifier on a side branch, or an attempt to ratify a merge violation. The stated contract is therefore unproven.
**Fix:** Detect any `Ratifies`-shaped line (as revert-proof does with `FIX_CODE_IN_ANY_RE`) on every judged commit and judged merge. Report a non-exact line, or one on a non-behavior commit or a merge, as `ratification-invalid` with the reason. Add self-test cases for:
- a short SHA;
- extra text after the SHA;
- a ratifier on a side branch that does not descend from the ratified commit;
- a `behavior:` merge carrying `Ratifies:`.

## Info

### IN-01: Dead legacy imports and functions; the legacy lock check (edited this phase) hard-codes Sepolia

**Slice:** R1 (buy path and boot), reviewer ID IN-01

**File:** `src/bot.ts:6-19`; `src/utils/tokenSafety.ts:30-237`

**Issue:** bot.ts imports `checkTokenMetadata`, `isLiquidityLocked`, `simulateSwap`, `isLiquiditySufficient`, `isKnownBadToken` and `hasMaxWalletOrTxLimits`, and uses none of them. Their single-chain bodies remain in tokenSafety.ts. `isLiquidityLocked` (given a timeout in this phase) queries `chainId=11155111` and falls back to `getProvider()`.

**Fix:** Delete the legacy functions and imports.

### IN-02: Unreachable "unverified chain" branches in the anti-rug resume

**Slice:** R1 (buy path and boot), reviewer ID IN-02

**File:** `src/bot.ts:4946`, `src/bot.ts:4995-5005`, `src/bot.ts:5074-5083`

**Issue:** Since D-44, `verifiedChains.add` runs for every chain, including after an RPC failure, so both `!verifiedChains.has(...)` skips are dead code. They log a "chain failed allowlist verify" message that can no longer happen.

**Fix:** Remove `verifiedChains` and both branches.

### IN-03: Orphaned and misplaced doc comments

**Slice:** R1 (buy path and boot), reviewer ID IN-03

**File:** `src/bot.ts:540-541`, `src/bot.ts:767-771`

**Issue:** "A buy refused inside the nonce lock…" documents nothing; it sits directly above `DeliberateBuyRefused`'s own doc. `skipBuyNoFloor`'s doc sits above `skipIfNotWrappedNative`.

**Fix:** Delete or move them.

### IN-04: `wsPool.on('Mint', …)` is an un-awaited promise outside `contain`

**Slice:** R1 (buy path and boot), reviewer ID IN-04

**File:** `src/bot.ts:182-195`

**Issue:** ethers v6 `Contract.on` and `removeAllListeners` return promises, and here they are neither awaited nor caught. A rejection reaches `onUnhandledRejection` and shuts the whole bot down. That contradicts `contain`'s claim (4605-4608) that every un-awaited entry point goes through it. In practice the rejection risk is mostly inside ethers when a provider is destroyed mid-reconnect.

**Fix:** `void wsPool.on(...).catch(...)`, which resolves `false`, and the same for `removeAllListeners`.

### IN-05: Buy-path unit/integration suites mock the whole tokenSafety module (with stale export names)

**Slice:** R1 (buy path and boot), reviewer ID IN-05

**File:** `test/integration/killswitchCheckpoints.test.ts:84-91`, `test/unit/bot/snipeFailClean.test.ts:66-73`, `test/integration/v2HoneypotIntegration.test.ts:120-129`, `test/integration/v3HoneypotIntegration.test.ts:139-148`, `test/integration/pauseFlow.test.ts:633-642`

**Issue:** These `vi.mock` factories still return the deleted exports (`simulateSell`, `isBlacklistedTokenForChain`, `checkHoneypotForChain`) and replace every gate. They therefore prove nothing about the real lock-share, metadata or limit gates or the gate order. The real-path proofs live elsewhere. These suites should not be cited as evidence for the V2 bank.

**Fix:** Drop the stale keys. Where a suite asserts gate behavior, use the real module.

### IN-06: `isKnownBadTokenForChain` fails open on an RPC error

**Slice:** R1 (buy path and boot), reviewer ID IN-06

**File:** `src/utils/tokenSafety.ts:445-448`

**Issue:** A failed `getCode` returns `false` ("not bad"). This is pre-existing and partly backstopped by the bytecode scan's fail-closed `scan-failed`, but it is the only fail-open gate in the bank.

**Fix:** Return `true` on error.

### IN-07: A Telegram alpha address is marked processed even when the buy handler returned without evaluating it

**Slice:** R1 (buy path and boot), reviewer ID IN-07

**File:** `src/telegramListener.ts:251`, `src/alphaDrop.ts:47-48`, `src/bot.ts:2031-2032`, `src/bot.ts:2070-2076`

**Issue:** `'routed'` is returned whenever the handler returns. That includes three cases where nothing was decided about this token:
- the D-13 claim was held by another detection, and the handler returned at once;
- the risk gate refused for a transient reason (cooldown, open-position cap);
- the token was already sniped.

The address is then never routed again on that chain, so the signal is lost for good. D-11's "only after routing succeeds" is met to the letter, but transient refusals throw the signal away.

**Fix:** Have the handlers return an outcome (`'evaluated' | 'skipped-transient'`) and mark processed only on `'evaluated'`.

### IN-08: `emitSnipeFailClean` hard-codes `attempts = 4`

**Slice:** R1 (buy path and boot), reviewer ID IN-08

**File:** `src/bot.ts:954`

**Issue:** The log reports 4 attempts whatever the strategy actually ran, for example a preempted escalation or a ceiling hit at attempt 1.

**Fix:** Pass the real attempt count from the handle, or drop the field.

---

### IN-09: The counted 'lock-wait-ended' outcome is unreachable

**Slice:** R2 (exit engine), reviewer ID IN-01

**File:** `src/exitEngine.ts:2281-2282`, `:3385-3389`
**Issue:** `'lock-wait-ended'` is only passed with `countsAsFailure: false` (when `!attempt.signedAny`), so its counted alert text ("after part of the exit was signed") never appears. A lock wait that ends after a signature is counted as `exit-error`. CR-03's aborted fallback lands here, and that hides the real cause from the operator.
**Fix:** when `signedAny` is true, route `lockWaitEnded(e)` to `nonClosing(position, reason, 'lock-wait-ended', { heldBalance... })`.

### IN-10: The close-pending path leaks in-memory state and can orphan exit_state

**Slice:** R2 (exit engine), reviewer ID IN-02

**File:** `src/exitEngine.ts:3296-3333`, `:2787-2790`
**Issue:** the close-pending branch never calls `forgetPositionDecimals`, `forgetNonClosingStreak` or `liveExitStates.delete`. A restart before the confirmation depth leaves an `exit_state` row for a trade that is already `sold`; resume never selects it and nothing deletes it.
**Fix:** run the in-memory part of `teardownGenuineClose` in that branch. At boot, delete `exit_state` rows whose buy row is not pending once the attempt is resolved landed.

### IN-11: On passthrough chains the anti-rug "private" 0-floor sell is a public send

**Slice:** R2 (exit engine), reviewer ID IN-03

**File:** `src/exitEngine.ts:2921-2925`, `:991`
**Issue:** `ANTIRUG_PRIVATE_MIN_OUT` goes through the chain strategy. On BSC, Base and Arbitrum (passthrough) that strategy is a public submission at amountOutMin 0. D-28 records this as a deferred item that must be revisited before those chains are enabled; no code gate enforces it.
**Fix:** refuse the 0 floor when `ctx.chain.mevStrategy === 'passthrough'` (use the anti-rug slippage floor) until the operator revisits D-28.

### IN-12: whenAntiRugUpgradeRequested waiters are never removed

**Slice:** R2 (exit engine), reviewer ID IN-04

**File:** `src/utils/exitManager.ts:163-182`
**Issue:** a waiter is removed only when an upgrade arrives. Settles that end normally leave their resolvers in `upgradeWaiters`, and those fire on a later, unrelated upgrade of the same token.
**Fix:** return a disposer, or clear the key's list when the sell lock is released.

### IN-13: The Emergency fallback slippage can differ from the private Emergency floor

**Slice:** R2 (exit engine), reviewer ID IN-05

**File:** `src/exitEngine.ts:921-934`, `:1102-1112`
**Issue:** `emergencySellFloor` uses MEV_SELL_ANTIRUG_SLIPPAGE_PCT as set, while the fallback uses `Math.max(value, 10, 5)`. D-48 names MEV_SELL_ANTIRUG_SLIPPAGE_PCT for both. A setting below 0.005 also rounds to 0 bps, so every Emergency sell is refused as `no-sell-quote`, although boot accepts the value.
**Fix:** use one slippage function for both legs, and have boot reject values under 0.01.

### IN-14: Un-caught fire-and-forget alerts

**Slice:** R2 (exit engine), reviewer ID IN-06

**File:** `src/exitEngine.ts:1652`, `:1721`, `:2036`, `:3271`, `:4448`
**Issue:** `void sendCtxAlert(...)` has no `.catch`. `sendCtxAlert` calls `broadcast()` outside its own try (`src/utils/notifier.ts:146`), so a throw there becomes an `unhandledRejection`, which D-01's process net turns into a full controlled shutdown that leaves positions unmonitored. `alertNoWait` exists for exactly this.
**Fix:** replace these five calls with `alertNoWait(ctx, ...)`.

---

### IN-15: `TriggerEvent.pair` carries the removal's destination, not the pair

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID IN-01

**File:** `src/anti-rug/exitTrigger.ts:218`, `src/anti-rug/exitTrigger.ts:386-389`
**Issue:** `pairAddress = evaluation.signals.destination` is passed as `pair` into the breaker's trigger events. Those events are persisted with a trip (D-43) and shown in the CB-reset modal, so the operator reviewing a trip sees the withdrawal destination labelled as the pair. This was pre-existing.
**Fix:** Pass the registered `pool` (`opts.pool`) as `pair`, and add `destination` as its own field if the modal needs it.

### IN-16: Dead production code with weaker guarantees than its replacements

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID IN-02

**File:** `src/anti-rug/detector.ts:1967-1993` (`getLogsForBackfill`), `src/anti-rug/exitTrigger.ts:172-182` (`triggerAntiRugExit`), `src/utils/provider.ts:366-374` and `841-844` (`release` / `removeWsProvider`)
**Issue:** None of these is called from `src/`, `scripts/` or `dashboard/` (only from tests). `getLogsForBackfill` has no per-request timeout, unlike `logRange.getLogsChunked`. `release()` leaves subscribers attached to the destroyed provider, and a later `create()` never re-attaches them. A `register()` made while `#current` is null logs "attached on the new connection" but nothing ever attaches it. Any future caller would inherit these gaps.
**Fix:** Delete them, or route `getLogsForBackfill` through `getLogsChunked`. Make `create()` attach every active entry, and make `register()` with no current provider and no reconnect build one.

### IN-17: The owner's backfill moves `lastLiveBlock` to the head even when a subscriber's backfill failed or was cut short

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID IN-03

**File:** `src/utils/provider.ts:566-590`
**Issue:** If a DEX backfill throws (only logged, `ws.backfill.failed`), if the head read fails, or if a new drop ends the loop early (`gen !== #generation`), the window is not retried. Line 589, and live blocks on the new socket, push `lastLiveBlock` past it, so the next reconnect backfills from there. Anti-rug keeps its own checkpoint and is not affected. The effect is launches missed with no alert, not capital at risk.
**Fix:** Track a per-subscriber "backfilled through" block, and retry or alert on failure.

### IN-18: Un-contained `httpProvider.on('block', …)` promises in the confirm gate and the V3 grace window

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID IN-04

**File:** `src/anti-rug/detector.ts:2476`, `src/anti-rug/detector.ts:2789`
**Issue:** The rug-event and escape tickers wrap `on('block')` in `Promise.resolve(...).catch(...)` (443, 602) for D-01 containment. The confirm gate and the V3 grace watcher call it bare, un-awaited. A rejection would be an `unhandledRejection` that triggers the D-01 shutdown, and the gate or grace watcher would silently not exist.
**Fix:** Use the same contained pattern, and on failure alert and fall back (for example, dispatch the escape at once).

### IN-19: Stale comment: the dashboard Stop no longer calls `removeAllListeners()`

**Slice:** R3 (anti-rug detector and WebSocket owner), reviewer ID IN-05

**File:** `src/anti-rug/detector.ts:1135`
**Issue:** The comment justifies the `listenerCount` check with "the dashboard Stop route's removeAllListeners() removes it". Since 24-18, Stop calls `ctx.wsOwner.pause('dex')` (`src/api/routes/chains.ts:155`) and leaves anti-rug attached. The check is still useful as a general liveness test, but the stated reason is gone.
**Fix:** Reword the comment, for example to "the listener is still on the provider (any off() or shutdown removeAllListeners() removes it)".

---

### IN-20: `release()` does a fallible env read before clearing the holder

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-01

**File:** `src/utils/nonceAuthority.ts:608-615, 645`
**Issue:** `release` calls `holdForRun` (which calls `readEnvNumber('WATCHDOG_BUDGET_MS')`) before `lock.holder = null`. If that read ever threw, the `finally` of `withNonceLock` would throw with the holder still set, and the wallet would stay locked for good. Today the key is validated at boot (bot.ts:5120) and nothing changes `process.env` at runtime, so this is robustness only.
**Fix:** Read the bound at ticket creation or boot, or clear the holder first and create the hold after that, inside a try.

### IN-21: Settle-loop listeners pile up for the whole length of a settle

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-02

**File:** `src/utils/txSettle.ts:542-547`; `src/utils/nonceAuthority.ts:894-900`; `src/utils/exitManager.ts:174-182`
**Issue:** Each poll registers a new `whenYieldRequested` listener and a new `whenAntiRugUpgradeRequested` resolver. They are dropped only when the lock is released or the upgrade happens, so a D-05 quarantine lasting hours builds up thousands of them.
**Fix:** Create the two waiting promises once per settle (or once per lend cycle) and race the same promises on every iteration.

### IN-22: The helper's `alert` parameter is a no-op at every call site

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-03

**File:** `src/utils/mevStrategies/flashbots.ts:654`, `passthrough.ts:309`, `bloxroute.ts:334`, `reconciliation.ts:1079`
**Issue:** All three strategies pass `undefined`, so the helper's D-ALERTS alerts (`mined-but-reverted`, `landed-not-ours`, `ceiling-hit`, `budget-exhausted`, `unaffordable`) only log. Only the below-bump path uses `broadcast.finality.alert`. This predates the phase, but the header still claims the helper "owns every reconciliation outcome's op:/alert".
**Fix:** Pass `broadcast?.finality?.alert` as the helper alert in every strategy, or correct the header.

### IN-23: A same-token approval re-sent by a taker is reported as "nothing executed"

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-04

**File:** `src/utils/txSettle.ts:491-497, 318-333`
**Issue:** D-57 has the taker re-send the same approval on the stuck nonce. That transaction has the same target, calldata and value as the lender's, so the approval did take effect. The `taken` check runs before the `ours` check, so the lender gets `preempted-by-antirug` and the alert "Nothing of the cancelled approval executed".
**Fix:** When the taker's transaction matches ours in target, data and value, report `mined` with `replaced: true` (and adjust the alert).

### IN-24: The next taker of a returned unsettled grant does not see the first taker's hash

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-05

**File:** `src/utils/txSettle.ts:430`; `src/utils/nonceAuthority.ts:728-731`
**Issue:** `payload.hashes` is a snapshot taken at lend time. When the grant passes from a taker that signed but left it unsettled (for example a Flashbots fanout error after `sendBundle`) to the next eligible waiter, the second taker's `priorHashes` do not include the first taker's possibly-live hash. If that hash lands, the second taker reads `landed-not-ours`.
**Fix:** Make `hashes` a getter over the lender's live `hashes` plus `takeoverHashes`.

### IN-25: bloXroute signs with a hardcoded chainId; the public fee tip is not capped by the leg's tip ceiling

**Slice:** R4 (wallet nonce lock, tx settle, MEV relays), reviewer ID IN-06

**File:** `src/utils/mevStrategies/bloxroute.ts:233`; `src/utils/mevStrategies/reconciliation.ts:158-160`
**Issue:** `chainId: 56n` ignores the configured chain, so a BSC testnet (97) config signs transactions that are invalid there. Separately, `publicFeeOverrides` uses the node's `maxPriorityFeePerGas` uncapped by the sell tip ceiling. If it is above the ceiling, every later settle replacement is `below-bump` on the tip (reconciliation.ts:627-629), and the transaction can stay at D-05 even though maxFee has room.
**Fix:** Use `(await provider.getNetwork()).chainId`. Clamp the public tip to the leg's tip ceiling.

---

### IN-26: The DB owner is claimed at the first bot start, not at migration as D-08 states

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-01

**File:** `src/utils/dbSchema.ts:219-242`, `src/utils/db.ts:1119-1147`

**Issue:**
- D-08 says "The existing database takes the configured wallet as owner at migration". The implementation leaves `owner_wallet` NULL and claims it at the first `claimOrCheckDbOwner`.
- `npm run db:upgrade` already knows the wallet: it takes the process lock with `walletAddress()`.
- If any other wallet's bot (or a script that claims ownership) starts first on the upgraded database, it claims the database, and the operator's wallet is refused. This fails closed, but it departs from the ruling's text.

**Fix:** Have db:upgrade claim inside its exclusive transaction (`UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL`), or record that this deviation was accepted.

### IN-27: The schema 13 rebuild aborts the whole upgrade if any `exit_state` row has no trades row

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-02

**File:** `src/utils/dbSchema.ts:468-495`

**Issue:** better-sqlite3 enables foreign-key enforcement by default, and `exit_state_new` declares `FOREIGN KEY (trade_id) REFERENCES trades(id)`. One orphan `exit_state` row therefore makes the `INSERT ... SELECT` fail and rolls back the db:upgrade. This fails closed, and the 2026-11-13 copy had 0 `exit_state` rows. Even so, R9's pre-facts should report orphan rows so the upgrade does not fail opaquely.

**Fix:** Before rebuilding, count orphans (`SELECT COUNT(*) FROM exit_state e LEFT JOIN trades t ON t.id = e.trade_id WHERE t.id IS NULL`) and refuse with a message that names them.

### IN-28: Redaction gaps: the private key without its `0x` prefix, and `*_API_KEY` values are never masked inside text

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-03

**File:** `src/utils/redact.ts:49-60` and `:181-197`

**Issue:**
- `knownSecretValues` registers `PRIVATE_KEY` exactly as written. If `.env` holds `0x…` and an error prints the bare hex (or the reverse), the value is not masked.
- `ETHERSCAN_API_KEY`, `BSCSCAN_API_KEY`, `BASESCAN_API_KEY` and `ARBISCAN_API_KEY` count as secret for display (`isSecretEnvName`), but their values are not registered for masking inside text. Only the query-value rule protects them, and only when they appear inside a URL.

**Fix:** For hex keys, also register the form with the `0x` prefix removed or added. Register every key that `isSecretEnvName` matches, not only `SECRET_KEYS`.

### IN-29: No check that `STALE_WARN_SEC` is at most `STALE_ERROR_SEC`

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-04

**File:** `src/utils/envNumber.ts:229-246`, `:1106-1115`

**Issue:** `STALE_WARN_SEC=900` with `STALE_ERROR_SEC=600` is accepted. `checkStaleData` then reports every stale row as error-level only after 900 s, which silently drops the warn tier.

**Fix:** Add a `pairCheck('STALE_WARN_SEC', 'STALE_ERROR_SEC', …)` and have boot make the same check.

### IN-30: The probe's fallback opens the live database read-only directly

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-05

**File:** `src/utils/dbPath.ts:242-247`

**Issue:** When the copy fails and both `-wal` and `-shm` exist, `readSchemaFacts(p)` opens the live file. A read-only WAL connection still writes read marks to `-shm` and can run wal-index recovery. That code was already there before this phase, but it conflicts with the strict wording of D-51 ("the live `bot.db`, `-wal` and `-shm` are still only read").

**Fix:** Retry the copy once, then fail closed.

### IN-31: Gas from reverted or never-recorded buys is not in the daily loss

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-06

**File:** `src/riskManager.ts:120-137`

**Issue:** Buy gas is charged only through a sell-side row of a recorded position. A public deliberate buy, approval or fallback that reverts spends gas but writes no trades row, so the daily-loss breaker never sees it. The impact is low because snipes use bundles that cannot be included as reverted.

**Fix:** Record reverted public-transaction gas on its intent or exit-attempt row, and add it to the chain's realized loss.

### IN-32: Dead code: `DELIBERATE_BUY_GAS_BUFFER_DEFAULT` and the production export `normalizeLegacyMainnetRows`

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-07

**File:** `src/preflight.ts:180`; `src/utils/db.ts:91-101`

**Issue:** The constant is never read: `parseDeliberateBuyBuffer` calls `readEnvNumber`. `normalizeLegacyMainnetRows` now has no production caller (only `test/unit/db.test.ts`); production uses `normalizeLegacyMainnetRowsOn`.

**Fix:** Remove the constant. Make the test use `normalizeLegacyMainnetRowsOn` and delete the wrapper.

### IN-33: Stale wording in `.env.example`

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-08

**File:** `.env.example:296-305`

**Issue:** The block still says "decoupled from the 5-gwei buy ceiling" (the buy ceiling defaults to 25). `MEV_SELL_COINBASE_BRIBE_ENABLED` is described as "encode a coinbase bribe in the exit bundle", while `src/config.ts:191` says it is read nowhere and has no effect.

**Fix:** Align both descriptions with `src/config.ts`.

### IN-34: Hard-coded machine lock folders can give a misleading refusal message

**Slice:** R5 (database, settings, risk limits, redaction), reviewer ID IN-09

**File:** `src/utils/processLock.ts:88-92`, `:175-188`

**Issue:**
- `C:\ProgramData` is hard-coded, so on a machine whose system drive is not C: the lock is refused or lands on another drive.
- `/run/lock` is root-only on some Linux distributions (for example Fedora: `root:lock 0755`). There the refusal says "belongs to another OS user", which is wrong.
- Both cases fail closed, so there is no capital risk.

**Fix:** In the permission branch, tell apart "the folder cannot be created" from "the file is owned by someone else", and name the path that needs fixing.

---

### IN-35: Unused import and parameter in the upgrade handler

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-01

**File:** `src/api/ws/handler.ts:9, 45`
**Issue:** `SESSION_TTL_MS` is imported but never used. The `sessions` parameter is never read, because `validateSession` uses the module map.
**Fix:** Drop both, and update `server.ts:181`.

### IN-36: The unauthenticated /health now exposes the stuck-wallet quarantine and each chain's anti-rug protection state

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-02

**File:** `src/api/routes/health.ts:54, 101`
**Issue:** `stuckWallets` exposes the wallet, nonce, tx hash, owner op and reason. `antiRug` tells anyone who can reach the port when the bot cannot sell (stuck) or is unprotected. D-20 keeps /health unauthenticated for liveness, but these fields are operational intelligence. The default bind is 127.0.0.1, but going-live.md allows 0.0.0.0 behind a proxy.
**Fix:** Keep /health to liveness and counts, and move `stuckWallets` and `antiRug` to an authenticated `/api/health/detail`.

### IN-37: Phantom requirement: an inline `asyncHandler` "to avoid dependency on errorHandler middleware timing (parallel plan execution)"

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-03

**File:** `src/api/routes/risk.ts:14-19`
**Category:** necessity
**Issue:** The stated reason, plan-execution ordering, has lapsed. The shared `asyncHandler` exists and the sibling `health.ts:13` imports it from `../middleware/errorHandler`. Express 5 (the `'/{*path}'` route syntax in `server.ts:168`) also forwards async rejections natively. Whether to remove it is a human scope call.
**Fix:** Import the shared helper, or rely on Express 5, and delete the local copy.

### IN-38: `exposureLimit.used` sums ETH and BNB into one number

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-04

**File:** `src/api/routes/risk.ts:87-92`
**Issue:** `getPortfolioExposure().total` adds every chain's native amount, while canSnipe compares per currency (`riskManager.ts:420-422`). No dashboard page renders `exposureLimit` today, but the field is wrong as published. The Overview "Total Exposure" card (`exposure.total`) has the same mixed-currency sum.
**Fix:** Publish it per currency (`byCurrency`), or drop the field.

### IN-39: Stop marks the chain stopped before `pause('dex')`, and the stop does not survive a restart

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-05

**File:** `src/api/routes/chains.ts:143-159`; `src/chainStop.ts:28`
**Issue:**
- If `wsOwner.pause('dex')` rejects, Express returns 500 with the chain already stopped and no `chain_status_change` broadcast. The UI then says "Failed to stop ... Check RPC configuration" while the card still shows running, and a retry gets "Chain already stopped".
- The stopped set is in memory only, so a crash or restart silently resumes buying on a chain the operator stopped. The dashboard is truthful after the restart, but the operator gets no alert.

**Fix:** Catch the pause error, still broadcast the status, and reply `{ ok: true, warning }`. Consider persisting the stops like the global pause, or alerting at boot that the stops were cleared.

### IN-40: The live-value helper resolves the DEX by first match for legacy rows, and `valueWei` is derived from a float

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-06

**File:** `src/api/helpers/positions.ts:79-85, 174`
**Issue:** Display quotes use the first DEX of the pool type when `dex_name` is null, while every sell uses `storedPositionDex` (D-37) and refuses. The shown value can therefore come from a DEX the position cannot be sold on. `BigInt(Math.round(quotedWei))` labels a float-derived number as exact integer wei (D-21).
**Fix:** Use `storedPositionDex` (null gives `valueReason: 'quote-failed'`), and have `queryPrice` return a bigint for `valueWei`.

### IN-41: A job row reads "selling" while its sell acquisition waits for the wallet after the approval body ran

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-07

**File:** `src/api/emergencyJob.ts:110-121`
**Issue:** `viewOf` maps to `waiting-for-wallet` only while `!budget.bodyEntered`. Once the approval body ran, a sell acquisition queued behind another op shows "selling" with no reason, and its budget is running if an approval was signed.
**Fix:** Expose "waiting for the lock" from the ticket or the nonce authority, rather than inferring it from `bodyEntered`.

### IN-42: A second Emergency press re-writes the pause time

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-08

**File:** `src/api/routes/controls.ts:173`
**Issue:** `pauseForEmergency` runs on every press, including a reused one, so `paused_at` and the banner's "Paused by Emergency Sell All at <time>" move to the latest press.
**Fix:** Skip the write when already paused by `emergency-sell`, or keep the first `pausedAt`.

### IN-43: The dry-run panel trusts the stored JSON shape; a non-array `signals` crashes the whole page

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-09

**File:** `dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx:154-158, 181, 287-293`; `src/api/routes/antiRug.ts:62-69`
**Issue:** `parseStored` returns `{ unparsed: text }` for a corrupt row. `(e.signals ?? []).map` then throws, and there is no ErrorBoundary in `dashboard/src`, so the Overview (positions, Force Sell) unmounts. A corrupt `outcome` renders "undefined, change unknown".
**Fix:** Use `Array.isArray(e.signals) ? ... : '--'`, guard `outcome.position`, and add a top-level ErrorBoundary.

### IN-44: Dry-run panel polish (from UI-REVIEW, confirmed)

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-10

**File:** `dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx:192-196, 251, 265, 266-268`
**Issue:**
- `CopyAddress` sets "copied" even when the clipboard write rejects, because `void` means it is never awaited.
- It uses hardcoded `text-red-400` instead of the `text-loss` token.
- The `<thead>` is not sticky inside `max-h-[400px] overflow-auto`.

**Fix:** Await the write and set "copied" only on success. Use `text-loss`. Add `sticky top-0 bg-surface-light` on `<thead>`.

### IN-45: No accessibility semantics on the new safety UI (UI-REVIEW top fix 1, confirmed)

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-11

**File:** EmergencyJobPanel.tsx, PauseBanner.tsx, CircuitBreakerBanner.tsx, RiskGauge.tsx, Overview.tsx:191-217, PositionTable.tsx:163-184
**Issue:** I grepped for `aria-` and `role=`. The only hit in these files is ChainStatusCard's dismiss button. In detail:
- The job panel has no live region.
- The banners have no `role="alert"`.
- The gauges have no `progressbar` semantics.
- Tooltips are `title`-only, so keyboard and touch users cannot reach them.
- The breaker chips' accessible name is "BSC Click to review and reset".

**Fix:**
- Add `role="status" aria-live="polite"` on the job panel body.
- Add `role="alert"` on the banners.
- Add `role="progressbar"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` and `aria-label` on the gauges.
- Add `scope="col"` on `<th>`.
- Add `aria-label`s on the chips.
- Add `aria-hidden` on the decorative icons.

### IN-46: Job panel presentation (UI-REVIEW items 4 and Pillar 4, confirmed)

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-12

**File:** `dashboard/src/components/EmergencyJobPanel.tsx:159-203`
**Issue:**
- `border-loss` is used for running, finished-clean and finished-with-failures alike.
- The summary is not colored when `failed > 0`.
- The heading is `text-sm`, smaller than nearby read-only panels.
- The chain name is raw lowercase.
- "Starting…" and "(HTTP 404); retrying" read as developer text.
- Failed-held rows look identical to sold rows.

**Fix:**
- Use `border-warning` while running, `border-profit` for an all-sold finish, and keep `border-loss` when anything is still held.
- Color the summary and the failed-held rows with `text-loss`.
- Raise the heading to `text-xl`.

### IN-47: Daily-loss gauge states and duplicated thresholds (UI-REVIEW top fix 3, partly confirmed)

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-13

**File:** `dashboard/src/pages/RiskExposure.tsx:55-65`; `dashboard/src/pages/Overview.tsx:113-118, 199-218`
**Issue:**
- RiskExposure renders nothing when `byChain` is empty.
- Overview re-implements the 75/100 color ramp (`dailyLossColor`) instead of using RiskGauge, so the two pages can drift.
- The chain name is raw lowercase.
- Not confirmed: "`d.pct` printed raw with no rounding". The server already floors it to 2 decimals (`riskManager.ts:562`).

**Fix:** Add a "No enabled chains" line, use `RiskGauge` in Overview, and use `displayName` or `toUpperCase`.

### IN-48: Banner wording and single-chain anti-rug surfaces

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-14

**File:** `dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx:50-59`; `dashboard/src/pages/Overview.tsx:43-48, 229-247`
**Issue:** The headline says "HALTED" while the body says "monitoring is paused on this chain", and the body says "this chain" even in the multi-chain variant. Overview shows the Anti-Rug Monitor and dry-run panel for one `activeChain` only (the first chain seen, falling back to `'eth'`), so a second enabled chain's anti-rug state is never on the Overview.
**Fix:** Pick one word, use "these chains" for multi, and render one tile per enabled chain.

### IN-49: Position table keying and badge edge cases

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-15

**File:** `dashboard/src/components/PositionTable.tsx:35, 183`; `dashboard/src/types/api.ts:179, 184`
**Issue:**
- `rowKey` is `token-chain`, which collides for two positions in one token (React key warning, merged expand state).
- The failed-held badge can read "(0 attempts)", because uncounted outcomes such as lock-wait-ended or no-sell-quote set `exit_failed_held` with no count.
- `Position.tradeId` is typed `number` while the server type is `number | null`.
- `priceStale` is still declared but no longer drives anything.

**Fix:** Key by `tradeId`. Say "Exit failed — still held" without a count when the count is 0. Align the types.

### IN-50: REST hydration at connect can overwrite a newer push

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-16

**File:** `dashboard/src/hooks/useWebSocket.ts:78-109`
**Issue:** `refreshFromRest` issues its GETs at `onopen` and applies the results whenever they return. A `cb_tripped` or `pause_state_change` push that arrives between the request and the response is replaced by the older snapshot, which can hide a fresh breaker trip or emergency pause until the next reconnect. The window is small.
**Fix:** Stamp each state with the time it was received, and ignore a REST result older than the last push for the same key.

### IN-51: Overview Force Sell can be double-submitted, and its error shows at the bottom of the page

**Slice:** R6 (dashboard API and frontend), reviewer ID IN-17

**File:** `dashboard/src/pages/Overview.tsx:75-99, 251-265, 291-296`
**Issue:** The confirm dialog stays open and enabled while the force-sell request runs. Force-sell has no job budget and can take a long time, so a second click sends a second request. That request is refused by the sell lock and shows "Force sell failed: sell lock held by the operator-sell exit" while the first may succeed. The error banner renders after every panel, off-screen.
**Fix:** Add an in-flight flag that disables Confirm and shows "Selling…", and render the error inside the dialog or at the top.

### IN-52: A ratification can be added by any later behavior commit that shares any ID, with no tie to the recording change

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-01

**File:** `scripts/check-commit-taxonomy.ts:496-500`
**Issue:** The only link between the ratifier and the ratified commit is one shared cited ID. The ratifier need not touch the recording, sit near the ratified commit, or belong to the same plan. That is no weaker than AC-41's own rule for `behavior:` commits, so it is not a bypass. Still, a reviewer of the ratifying commit may not see that it signs off on an old re-record.
**Fix:** Optionally require the ratifier's message to name the recording path(s) the ratified commit changed, or print the ratified paths on the `RATIFIED` line so they show up in the gate output.

### IN-53: A stale comment says `probeExistingDb` copies into the OS temp folder

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-02

**File:** `scripts/check-real-db-migration.ts:26-28`
**Issue:** The comment says probeExistingDb "copies a WAL database into the OS temp folder". `src/utils/dbPath.ts:236-241` now creates the probe copy beside the database (`mkdtemp` in `dbDir`), which is the D-51 re-home. The reason given in the comment is out of date.
**Fix:** Update the comment, for example: "never probeExistingDb, which writes a probe copy beside the database".

### IN-54: A failed post-commit JSON rename is reported as "uncaught error", exit 2, after the upgrade has committed

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-03

**File:** `scripts/db-upgrade.ts:247`, `:256-261`
**Issue:** If `finishLegacyJsonRename` throws (the file is locked, or a OneDrive sync conflict), the top-level catch prints `db-upgrade: uncaught error: …` and exits 2. The database has already committed, but the connection is never closed and the "upgraded X → Y" line is never printed. The operator may believe the upgrade failed and restore the backup.
**Fix:** Wrap the rename in its own try/catch. Print `upgraded … ; WARNING: .bot-state.json was imported but could not be renamed (<reason>); rename it by hand`, then close and exit 0.

### IN-55: `headBody` reads git without the GIT_*-free environment

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-04

**File:** `scripts/check-knownbug-flips.ts:159-163`
**Issue:** The `--since` reads go through `gitEnv()`, which drops GIT_* variables so a hook's `GIT_DIR` cannot redirect them. The HEAD-only path (`git log -1` in `headBody`) inherits the caller's environment. Run from a hook, it can read another repository's HEAD message.
**Fix:** Use `gitRun(repoRoot, ['log', '-1', '--format=%B', 'HEAD'])`.

### IN-56: The flip gate's `fixesOf` tests the ID without anchors

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-05

**File:** `scripts/check-knownbug-flips.ts:95-101`
**Issue:** `ID_ONLY.test(x)` is not anchored, so `Fixes: AUD-TX-001,AUD-TX-002` and `Fixes: AUD-TX-001.` are accepted as the literal named strings. Those strings never equal a flip ID, so this fails closed (an unnamed flip). `scripts/revert-proof.ts:115` anchors the same check (`^…$`), so the two tools read the same trailer differently.
**Fix:** Use `new RegExp(`^${CITED_ID_RE.source}$`)` as revert-proof does.

### IN-57: A `v3RugTxs` pool that the receipt does not burn is silently ignored

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-06

**File:** `scripts/fork-capture.ts:381`
**Issue:** When `poolHint` is given but is not among the receipt's Burn pools, the code silently classifies every pool instead. A typo in `capture-candidates.json` goes unreported, and a different pool's classification is captured under that candidate.
**Fix:** When `poolHint` is set and not found, throw `v3-rug: ${tx} burns no liquidity of the named pool ${poolHint}`, or at least `say()` a warning.

### IN-58: The work-folder sweep can delete a concurrent run's live folder

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-07

**File:** `scripts/check-real-db-migration.ts:864-871`, `:928`, `:1124`
**Issue:** `sweep(root)` removes every `r9-work-*` folder under the backup root. If an R9 run and a rehearsal (or two R9 runs) run at the same time, the second one deletes the first one's working copy in the middle of its run.
**Fix:** Sweep only folders whose embedded PID is not a live process, or take a lock file under the backup root for the whole run.

### IN-59: Phantom requirement: `revert-proof --in-place` checks out and cleans the main repository for a fallback that 24-02 showed is not needed

**Slice:** R7 (operator scripts, proof and gate tools, config), reviewer ID IN-08

**File:** `scripts/revert-proof.ts:29-33`, `:61-62`, `:854-858`, `:872-877`
**Category:** necessity
**Issue:** The header says the gates use worktree mode, which `--smoke` and `--classify-check` proved on this repository (24-02-SUMMARY.md). `--in-place` exists "only if plan 24-02 recorded that the worktree mode cannot work". D-120 then removed revert-proof runs altogether. Yet the mode still runs `git checkout -q -- .`, `git clean -fd -- src scripts dashboard` and a branch checkout on the operator's MAIN checkout. That is the riskiest code path in the file, kept for a condition the repository records as not having happened. This is a judgment call (I did not re-verify 24-02-SUMMARY.md), so it is Info.
**Fix:** Remove `--in-place`, or refuse it unless an explicit recorded decision enables it; this is a scope decision for the operator.

---

## ID Map

| ID | Slice and reviewer ID |
|----|-----------------------|
| CR-01 | R1 CR-01 |
| CR-02 | R1 CR-02 |
| CR-03 | R1 CR-03 |
| CR-04 | R1 CR-04 |
| CR-05 | R2 CR-01 |
| CR-06 | R2 CR-02 |
| CR-07 | R2 CR-03 |
| CR-08 | R2 CR-04 |
| CR-09 | R2 CR-05 |
| CR-10 | R3 CR-01 |
| CR-11 | R3 CR-02 |
| CR-12 | R3 CR-03 |
| CR-13 | R3 CR-04 |
| CR-14 | R4 CR-01 |
| CR-15 | R4 CR-02 |
| CR-16 | R4 CR-03 |
| CR-17 | R5 CR-01 |
| CR-18 | R7 CR-01 |
| WR-01 | R1 WR-01 |
| WR-02 | R1 WR-02 |
| WR-03 | R1 WR-03 |
| WR-04 | R1 WR-04 |
| WR-05 | R1 WR-05 |
| WR-06 | R1 WR-06 |
| WR-07 | R1 WR-07 |
| WR-08 | R1 WR-08 |
| WR-09 | R1 WR-09 |
| WR-10 | R2 WR-01 |
| WR-11 | R2 WR-02 |
| WR-12 | R2 WR-03 |
| WR-13 | R2 WR-04 |
| WR-14 | R2 WR-05 |
| WR-15 | R2 WR-06 |
| WR-16 | R2 WR-07 |
| WR-17 | R2 WR-08 |
| WR-18 | R3 WR-01 |
| WR-19 | R3 WR-02 |
| WR-20 | R3 WR-03 |
| WR-21 | R3 WR-04 |
| WR-22 | R3 WR-05 |
| WR-23 | R3 WR-06 |
| WR-24 | R4 WR-01 |
| WR-25 | R4 WR-02 |
| WR-26 | R4 WR-03 |
| WR-27 | R4 WR-04 |
| WR-28 | R4 WR-05 |
| WR-29 | R4 WR-06 |
| WR-30 | R5 WR-01 |
| WR-31 | R5 WR-02 |
| WR-32 | R5 WR-03 |
| WR-33 | R5 WR-04 |
| WR-34 | R5 WR-05 |
| WR-35 | R5 WR-06 |
| WR-36 | R6 WR-01 |
| WR-37 | R6 WR-02 |
| WR-38 | R6 WR-03 |
| WR-39 | R6 WR-04 |
| WR-40 | R6 WR-05 |
| WR-41 | R6 WR-06 |
| WR-42 | R6 WR-07 |
| WR-43 | R6 WR-08 |
| WR-44 | R6 WR-09 |
| WR-45 | R6 WR-10 |
| WR-46 | R6 WR-11 |
| WR-47 | R6 WR-12 |
| WR-48 | R6 WR-13 |
| WR-49 | R6 WR-14 |
| WR-50 | R6 WR-15 |
| WR-51 | R6 WR-16 |
| WR-52 | R6 WR-17 |
| WR-53 | R6 WR-18 |
| WR-54 | R7 WR-01 |
| WR-55 | R7 WR-02 |
| WR-56 | R7 WR-03 |
| WR-57 | R7 WR-04 |
| IN-01 | R1 IN-01 |
| IN-02 | R1 IN-02 |
| IN-03 | R1 IN-03 |
| IN-04 | R1 IN-04 |
| IN-05 | R1 IN-05 |
| IN-06 | R1 IN-06 |
| IN-07 | R1 IN-07 |
| IN-08 | R1 IN-08 |
| IN-09 | R2 IN-01 |
| IN-10 | R2 IN-02 |
| IN-11 | R2 IN-03 |
| IN-12 | R2 IN-04 |
| IN-13 | R2 IN-05 |
| IN-14 | R2 IN-06 |
| IN-15 | R3 IN-01 |
| IN-16 | R3 IN-02 |
| IN-17 | R3 IN-03 |
| IN-18 | R3 IN-04 |
| IN-19 | R3 IN-05 |
| IN-20 | R4 IN-01 |
| IN-21 | R4 IN-02 |
| IN-22 | R4 IN-03 |
| IN-23 | R4 IN-04 |
| IN-24 | R4 IN-05 |
| IN-25 | R4 IN-06 |
| IN-26 | R5 IN-01 |
| IN-27 | R5 IN-02 |
| IN-28 | R5 IN-03 |
| IN-29 | R5 IN-04 |
| IN-30 | R5 IN-05 |
| IN-31 | R5 IN-06 |
| IN-32 | R5 IN-07 |
| IN-33 | R5 IN-08 |
| IN-34 | R5 IN-09 |
| IN-35 | R6 IN-01 |
| IN-36 | R6 IN-02 |
| IN-37 | R6 IN-03 |
| IN-38 | R6 IN-04 |
| IN-39 | R6 IN-05 |
| IN-40 | R6 IN-06 |
| IN-41 | R6 IN-07 |
| IN-42 | R6 IN-08 |
| IN-43 | R6 IN-09 |
| IN-44 | R6 IN-10 |
| IN-45 | R6 IN-11 |
| IN-46 | R6 IN-12 |
| IN-47 | R6 IN-13 |
| IN-48 | R6 IN-14 |
| IN-49 | R6 IN-15 |
| IN-50 | R6 IN-16 |
| IN-51 | R6 IN-17 |
| IN-52 | R7 IN-01 |
| IN-53 | R7 IN-02 |
| IN-54 | R7 IN-03 |
| IN-55 | R7 IN-04 |
| IN-56 | R7 IN-05 |
| IN-57 | R7 IN-06 |
| IN-58 | R7 IN-07 |
| IN-59 | R7 IN-08 |

## Read Logs

### R1: buy path and boot

| File | Lines read |
|---|---|
| src/bot.ts | 1-400, 400-800, 800-1200, 1200-1600, 1600-2000, 2000-2400, 2400-2800, 2800-3200, 3200-3600, 3600-4000, 4000-4400, 4400-4800, 4800-5200, 5200-5592 (all 5592) |
| src/utils/tokenSafety.ts | 1-526 (all) |
| src/telegramListener.ts | 1-269 (all) |
| src/main.ts | 1-247 (all) |
| src/utils/safetyProviders/lockShare.ts | 1-136 (all) |
| src/utils/safetyProviders/goplus.ts | 1-133 (all) |
| src/utils/safetyProviders/unicrypt.ts | 1-85 (all) |
| src/utils/honeypot/bytecodeScan.ts | 1-173 (all) + full diff vs 3b7f30c1 |
| src/chainStop.ts | 1-87 (all) |
| src/utils/safetyProviders/mudra.ts | 1-56 (all) |
| src/utils/notifier.ts | 1-153 (all) + diff vs 3b7f30c1 |
| src/alphaDrop.ts | 1-87 (all) |
| src/utils/abis.ts | 1-88 (all) |

Call-chain reads outside the slice:
- `src/utils/envNumber.ts` 685-779
- `src/utils/db.ts` 590-749 (intent statements)
- `src/utils/txManager.ts` 60-384
- `src/riskManager.ts` 180-534
- `src/anti-rug/detector.ts` 770-889, 987-1106, 1577-1627
- `src/anti-rug/circuitBreaker.ts` 286-346
- `src/exitEngine.ts` 4816-4988
- `src/utils/exitManager.ts` 327-352, 405-434
- `src/utils/minOut.ts` 31-54
- `src/utils/honeypot/sanitize.ts` 1-60
- `src/utils/retry.ts` 1-25
- `src/chainRegistry.ts` 1020-1043, plus grep of the safetyApis and lockerName lines
- `src/utils/mevStrategies/reconciliation.ts` 392-460
- grep of `onSigned` call sites in the mevStrategies
- `scripts/deliberate-buy.ts` (grep, spawn-only launcher)
- the `24-CONTEXT.md` decisions D-01..D-120 and D-249..D-252

Deleted-file check: grep for `honeypotIs|utils/blocklist|isBlacklistedTokenForChain|checkHoneypotForChain|simulateSell|maybeApproveForChain` across src, scripts, dashboard and test found no production importer.

_Reviewed: 2026-11-20_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### R2: exit engine

| File | Lines read |
|---|---|
| src/exitEngine.ts | 1-4990 (all; chunks 1-300, 300-600, 600-900, 900-1149, 1149-1398, 1398-1627, 1627-1876, 1876-2135, 2135-2384, 2384-2613, 2613-2812, 2812-3011, 3011-3210, 3210-3429, 3429-3648, 3648-3877, 3877-4106, 4106-4335, 4335-4534, 4534-4773, 4773-4990) |
| src/utils/exitManager.ts | 1-434 (all) |
| src/utils/privateApproval.ts | 1-206 (all) |
| src/utils/exitBudget.ts | 1-104 (all) |
| src/utils/positionDex.ts | 1-72 (all) |
| src/utils/positionRef.ts | 1-55 (all) |
| src/utils/minOut.ts | 1-54 (all) |
| src/utils/exitWatchdog.ts | 1-109 (all) |
| src/utils/exitAbort.ts | 1-28 (all) |
| src/utils/nativeCurrency.ts | 1-23 (all) |
| Call-chain context (other slices, read only) | src/utils/txManager.ts 78-261; src/utils/mevStrategies/reconciliation.ts 310-330, 700-760, 910-1010, 1440-1520; src/utils/mevStrategies/flashbots.ts 121-127, 515-640; src/utils/nonceAuthority.ts 125-170, 236-380, grep of abort paths (508, 837-844); src/anti-rug/exitTrigger.ts 280-380; src/api/emergencyJob.ts 170-240; src/api/routes/controls.ts 120-175; src/utils/notifier.ts 129-153; src/utils/tokenSafety.ts 105-135, 372-400; src/utils/envNumber.ts (RPC_TIMEOUT_MS, PUBLIC_TX_WAIT_MS, WATCHDOG_BUDGET_MS, MEV_SELL_FALLBACK_ATTEMPTS, MEV_SELL_ANTIRUG_SLIPPAGE_PCT, EXIT_NULL_QUOTE_ALERT_COUNT); src/config.ts 290-300; src/utils/db.ts 1301-1315 and exit_failure_count grep; .planning 24-CONTEXT.md 50-232; .planning/audit/findings/AUD-EXIT-007.json note (grep) |

_Reviewed: 2026-11-20_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### R3: anti-rug detector and WebSocket owner

| File | Lines read |
|---|---|
| src/anti-rug/detector.ts | 1-2938 (all) |
| src/utils/provider.ts | 1-862 (all) |
| src/anti-rug/dryRunOutcomes.ts | 1-236 (all) |
| src/anti-rug/circuitBreaker.ts | 1-394 (all) |
| src/anti-rug/exitTrigger.ts | 1-392 (all) |
| src/anti-rug/lpBaseline.ts | 1-280 (all) |
| src/utils/logRange.ts | 1-64 (all) |
| src/anti-rug/health.ts | 1-39 (all) |
| src/anti-rug/events.ts | 1-131 (all) |
| src/anti-rug/allowlist.ts | 1-185 (all) |
| src/anti-rug/types.ts | 1-234 (all) |
| Cross-reference: src/bot.ts | 170-200, 1020-1045, 2770-2900, 4800-5100, 5395-5440 |
| Cross-reference: src/chainRegistry.ts | 255-280, 790-811 (grep), 1015-1045 |
| Cross-reference: src/api/routes/chains.ts | 140-175 |
| Cross-reference: src/exitEngine.ts | 2165-2200; grep of abort/re-arm sites |
| Cross-reference: src/utils/notifier.ts | 129-153 |
| Cross-reference: test/realpath/triage/AUD-ANTIRUG-005.test.ts | it() titles (73, 113, 146) |
| Context: .planning/phases/24-capital-safety-fixes/24-CONTEXT.md | 1-336 (decisions D-01..D-70, D-92, D-93, D-120, D-249..D-252) |
| Diff: git diff --stat 3b7f30c1 HEAD for all 11 files; base versions of exitTrigger.ts and detector.ts grepped for pre-existing code |

_Reviewed: 2026-11-20_
_Reviewer: Claude (gsd-code-reviewer), slice R3_
_Depth: deep_

### R4: wallet nonce lock, tx settle, MEV relays

Files in scope (every line read):
- `src/utils/nonceAuthority.ts`: 1-933 (whole file)
- `src/utils/txSettle.ts`: 1-595 (whole file)
- `src/utils/mevStrategies/reconciliation.ts`: 1-420, 420-839, 840-1259, 1260-1662 (whole file)
- `src/utils/mevStrategies/flashbots.ts`: 1-659 (whole file)
- `src/utils/mevStrategies/passthrough.ts`: 1-314 (whole file)
- `src/utils/mevStrategies/bloxroute.ts`: 1-339 (whole file)
- `src/utils/txManager.ts`: 1-383 (whole file) plus diff vs 3b7f30c1
- `src/utils/mevStrategies/types.ts`: 1-300 (whole file)
- `src/utils/boundedRequest.ts`: 1-44 (whole file, via diff; new file)
- `src/utils/withTimeout.ts`: 1-65 (whole file) plus diff

Call chains followed outside the slice:
- `src/exitEngine.ts`: 600-700 (takeoverInput, sendAsTakeover, exitLegForReason), 892-913 (nonceLockOptsForExit, privateAttemptBudget), 2470-2530 (submitPrivateSell takeover), 3040-3130 (no-double-sell guard 2a); grep of takeover sites
- `src/bot.ts`: 4495-4640 (settleSnipeAfterError); grep of sendStarted and WATCHDOG_BUDGET_MS
- `src/utils/notifier.ts`: 13-19, 60-140
- `src/utils/envNumber.ts`: 94-145, 290-305
- `src/utils/exitManager.ts`: 174-182
- `src/utils/provider.ts`: grep for the request bound (785-789)
- `src/chainRegistry.ts`: grep (1029, wallet construction)
- `test/realpath/triage/AUD-TX-002.test.ts`: grep of lost-race and per-strategy cases
- `.planning/phases/24-capital-safety-fixes/24-CONTEXT.md`: 55-100 (D-01..D-23), 113-164 grep hits (D-31, D-33, D-57, D-58), 213-217, 227-236 (D-249..D-252)

_Reviewed: 2026-11-20_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### R5: database, settings, risk limits, redaction

| File | Lines read | How |
|---|---|---|
| `src/utils/db.ts` | 1-1560 (all) | Read tool, 4 ranges |
| `src/utils/envNumber.ts` | 1-1123 (all) | Read tool, 2 ranges |
| `src/utils/dbSchema.ts` | 1-775 (all) | Read tool, 2 ranges |
| `src/riskManager.ts` | 1-598 (all) | Read tool |
| `src/chainRegistry.ts` | full diff vs 3b7f30c1; 1-60; 60-215; 460-700 (allowlists, mergeAllowlist); 700-1056; template default lines via grep (243-455) | diff, Read, sed/grep |
| `src/preflight.ts` | full diff vs 3b7f30c1; 1-110; 110-560; 560-1119 (all) | diff, Read |
| `src/utils/redact.ts` | 1-214 (all) | Read tool |
| `src/utils/dbPath.ts` | 1-481 (all) and diff vs 3b7f30c1 | Read tool, diff |
| `.env.example` | diff vs 3b7f30c1 (partial preview); every key line (grep); 1-12, 44-70, 296-352 | diff, grep, sed |
| `src/utils/amounts.ts` | 1-137 (all) | Read tool |
| `src/utils/processLock.ts` | 1-277 (all) and diff vs 3b7f30c1 | Read tool, diff |
| `src/config.ts` | 1-324 (all) and diff vs 3b7f30c1 | Read tool, diff |

Code outside this slice that I read for the call chains: `src/anti-rug/exitTrigger.ts:70-90,310-345`; `src/anti-rug/detector.ts:2130-2160`; `src/utils/mevStrategies/reconciliation.ts:705-737,1640-1660`; `src/utils/exitBudget.ts:80-140`; `src/bot.ts:1330-1400` (deliberate floor) and grep hits around 3455, 5120; `scripts/db-upgrade.ts:145-253`; `scripts/db-init.ts` (grep); `scripts/preflight.ts` (imports and `require()` sites); `scripts/check-real-db-migration.ts:1-80`. I also read the pre-phase buy and sell writers at `3b7f30c1` (git grep) to check schema 10's unit assumptions, and traced the static and `require()` import graph of the preflight CLI (no path reaches `src/utils/db.ts`). The necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) was read; no necessity finding met its evidence rule.

_Reviewed: 2026-11-20T17:42:38Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### R6: dashboard API and frontend

Every file in R6.files.txt was read in full. Ranges are of the current HEAD file. For each file I also read the `git diff 3b7f30c1 HEAD` output.

| File | Lines read |
|---|---|
| dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx | 1-227 (all) |
| src/api/emergencyJob.ts | 1-269 (all) |
| src/api/routes/controls.ts | 1-290 (all) |
| dashboard/src/lib/emergencyJob.ts | 1-139 (all) |
| src/api/helpers/positions.ts | 1-192 (all) + diff |
| src/api/routes/antiRug.ts | 1-199 (all) |
| dashboard/src/pages/ChainControls.tsx | 1-248 (all) + diff |
| dashboard/src/components/EmergencyJobPanel.tsx | 1-67 (all) |
| src/api/ws/handler.ts | 1-89 (all) + diff |
| src/api/routes/risk.ts | 1-111 (all) + diff |
| src/api/routes/chains.ts | 1-241 (all) + diff |
| dashboard/src/pages/Overview.tsx | 1-299 (all) |
| dashboard/src/types/api.ts | 1-332 (all; 1-80 and 175-332 read directly, 80-175 via the full diff) + diff |
| dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx | 1-143 (all) |
| dashboard/src/components/PositionTable.tsx | 1-286 (all) + diff |
| dashboard/src/hooks/useWebSocket.ts | 1-344 (all) |
| dashboard/src/components/PauseBanner.tsx | 1-108 (all) |
| dashboard/src/pages/RiskExposure.tsx | 1-72 (all) |
| src/api/routes/health.ts | 1-107 (all) + diff |
| src/api/server.ts | 1-226 (all) + diff |
| dashboard/src/components/RiskGauge.tsx | 1-43 (all) |
| dashboard/src/components/ChainStatusCard.tsx | 1-157 (all) |
| dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx | 1-79 (all) |
| dashboard/src/hooks/WebSocketContext.tsx | 1-45 (all) |
| dashboard/src/components/EmergencyConfirmDialog.tsx | 1-23 (all) |

Call-chain reads outside the slice:
- **src/exitEngine.ts**: 855-880 (FullSellReport), 2530-2720 (executeFullSell, antiRugHandoff), 2740-2760, 3018-3060 (the sell builder's budget checks), plus a grep of every budget, report and why site.
- **src/utils/** (budget, nonce, positions, exit timers):
  - src/utils/exitBudget.ts (all).
  - src/utils/nonceAuthority.ts: 40-60, 388-428, 915-917.
  - src/utils/db.ts: 244-252, 300-386, 884-886.
  - src/utils/exitManager.ts: 405-419.
- **src/utils/** (providers and MEV):
  - src/utils/provider.ts: 300-370.
  - src/utils/mevStrategies/reconciliation.ts: 700-730, 910-912.
  - src/utils/mevStrategies/flashbots.ts: 121-131.
  - src/utils/txSettle.ts: 195-197.
- **src/bot.ts**: 3425-3445, 3668-3745 (onRestart), 2785-2860 (startDexListener), 5531-5553 (onUncaughtException).
- **Other src**:
  - src/chainStop.ts (all).
  - src/riskManager.ts: 120-145, 405-430, 517-598.
  - src/anti-rug/health.ts: 31-39.
  - src/anti-rug/detector.ts: 1138-1160, 1430-1450.
  - src/anti-rug/circuitBreaker.ts (trippedAt grep).
  - src/anti-rug/dryRunOutcomes.ts: 120-160.
  - src/api/middleware/auth.ts: 1-110.
  - src/api/routes/positions.ts (all).
- **Dashboard and build config**: Layout.tsx 1-60, App.tsx 40-110, useApi.ts (all), ConfirmDialog.tsx (grep), dashboard/tsconfig.json, dashboard/vite.config.ts, dashboard/package.json, the `dashboard/dist` listing, and stale `dashboard/src/pages/ChainControls.js` 77-102.
- **Tests (mock check)**: test/realpath/triage/AUD-API-004.test.ts (claim list and mocks), test/integration/api/controls.test.ts (vi.mock lines).
- **Planning docs**: .planning/phases/24-capital-safety-fixes/24-UI-REVIEW.md (all) and 24-CONTEXT.md (D-23, D-39, D-44 to D-48, D-58, D-70, D-249 to D-252). No CLAUDE.md, `.claude/skills` or `.agents/skills` exists in the repo.

_Reviewed: 2026-11-20T17:43:02Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### R7: operator scripts, proof and gate tools, config

| File | Lines read | Notes |
|---|---|---|
| scripts/check-commit-taxonomy.ts | 1-1202 (all) | plus `git show 34c1020d` (incl. test/unit/commitTaxonomyGate.test.ts hunk), `git show 4fd260b8`/`c2e0e19` messages, diff 3b7f30c1..34c1020d^ |
| scripts/red-proof-conversions.ts | 1-190, 540-660, 1355-1504; full diff 3b7f30c1..HEAD (all changed hunks incl. 188-251, 271-283, 414-438, 560-616, 656-662, 719-731, 799-805) | plus `git show 822b5fb8`; targets verified in src/bot.ts:1-3, 335-356, 1029, 2752, 2770; src/exitEngine.ts:849, 1240-1250, 2537-2548, 2882, 3036-3060; test/unit/exitEngine/antiRugReason.test.ts:360-519; scripts/in-memory-mutant-overlay.cjs:53-68 |
| scripts/revert-proof.ts | 1-1218 (all non-self-test code), 1216-1721 skimmed (self-test case labels, 1690-1721 in full) | closure path traced into .planning/audit/tools/check.ts:1105-1160, 1235-1280 |
| scripts/check-real-db-migration.ts | 1-1264 (all non-self-test code); self-test 1262-1581 not read line by line | dbSchema.ts:14, 60-100, 470-500, 673-790 and pragma grep; dbPath.ts:236-317; 24-BASELINE.json user_version |
| scripts/fork-capture.ts | 1-717 (all) | |
| scripts/check-knownbug-flips.ts | 1-419 (all) | |
| scripts/fork-results-extract.ts | 1-357 (all) | test/fork/helpers/redactForkUrl.ts:1-120 |
| scripts/db-upgrade.ts | 1-262 (all) | processLock.ts:242-277; dbPath.ts:262-317; dbSchema.ts runLegacyDataUpgrade/pendingLegacyItems/finishLegacyJsonRename |
| scripts/deliberate-buy.ts | 1-61 (all) | |
| scripts/verify-prod-untouched.ts | full diff 3b7f30c1..HEAD; 14-46, 173-252 (snapshot/compare), 834-928 (finishWrapped, self-test start); function outline of the whole file | test/fork/setup.ts spawn/stdio lines |
| scripts/preflight.ts | 1-207 (all) + diff | src/utils/envNumber.ts:980-1113 (collectEnvProblems, isSecretSettingName); src/preflight.ts:69, 117-119, 941-1017 (grep) |
| scripts/signing-census-exceptions.json | diff 3b7f30c1..HEAD (all changed hunks), floor line | `git show 2f83f9cd`; confirmed simulateSell / maybeApproveForChain are gone from src/ |
| tsconfig.fork24.json | 1-23 (all) | |
| vitest.config.ts | 1-104 (all) + diff | |
| package.json | 1-81 (scripts and deps) + diff | |

_Reviewed: 2026-11-20_
_Reviewer: Claude (gsd-code-reviewer), slice R7_
_Depth: deep_
