---
phase: 24-capital-safety-fixes
reviewed: 2026-11-20T17:47:09.291Z
reviewed_round2: 2026-12-07T00:00:00.000Z
round2_files_reviewed: 87
round2_base: 27fa2d87
reviewed_round3: 2026-12-08T00:00:00.000Z
round3_files_reviewed: 22
round3_base: d9e0ea52
round3_depth: diff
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
  critical: 28
  warning: 102
  info: 93
  total: 223
  necessity: 7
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

## Round 2 (2026-12-07): how it was run

Round 1 (above, 2026-11-20) reviewed the phase up to 27fa2d87. The gap round (plans 24-22..24-30) then changed 87 production files (src/, scripts/, dashboard/src/, the audit tools and .env.example), and the phase-gate code review ran again over exactly those files, with the operator's go: seven gsd-code-reviewer agents at deep depth, one per subsystem slice (R1..R7 below), each reading its files in full at HEAD 1a1f3f07 (the three largest lightly changed gate tools by changed hunk plus every enclosing function and caller) together with its diff since 27fa2d87, with a read log. Every reviewer had the operator's rulings (24-CONTEXT.md, up to D-623), this file's round 1, 24-REVIEW-DISPOSITION.md (deferred rows not re-reported) and the known open regression T-24-11213 (24-SECURITY.md; not re-reported, siblings hunted).

Round 2 IDs continue round 1's numbering (CR-19..CR-28, WR-58..WR-101, IN-60..IN-88), so every round-1 ID and its recorded disposition stay as they were. Each round-2 finding names its slice and reviewer ID; IDs written inside a finding's text are that slice's own reviewer IDs or round-1 IDs (see "Round 2 ID Map"). These are the reviewers' findings as written; plan 24-31 writes a failing real-path test first for each before any fix, which is their verification (D-120).

Round 2 totals: 10 critical, 44 warning, 29 info (83).

## Round 2 summary by slice

### Round 2 R1: buy path and boot

Round 2 covers the 27 commits from 24-23 to 24-30 that touched this slice. They include:
- the signing gates of 24-25: Stop, pause, breaker and shutdown, at the claim, in the lock and per attempt;
- the required write-ahead intent;
- the new boot order and the contained resume;
- the acknowledged factory and Mint subscriptions;
- the plain-text resend of a Telegram alert and the escaping of alert text;
- the bytecode gate's proxy handling (D-256, D-569) and the bounded lock APIs;
- the alpha-drop changes;
- the persisted chain Stop (D-259) and the passthrough boot refusal (D-258);
- the cancel and takeover tags of 24-30 (`ownIntentHashes`, `decideIntent`).

What holds up under tracing:
- **Intent hashes:** every reader that treats a hash as "the buy" now uses `ownIntentHashes`: `decideIntent`, `holdWhileBuyCanLand`, `signedAttempts`, the public leg's pinned nonce, `closedRecordsFromChain` and `deliberateOutcomeAfterError`. `appendIntentHash` keeps cancel and takeover entries out of the validity window. `decideIntent` checks own receipts first, then takeovers, then cancels, and treats every recorded hash as "ours" in the nonce scan. A raced cancel or takeover therefore resolves correctly in every order I traced.
- **Shutdown:** a buy cannot get a new signature once a shutdown begins. It is refused at the claim, in the lock, at every attempt's build and at the deliberate public leg.
- **D-258:** the passthrough refusal runs before preflight and before any position is resumed.
- **Lock APIs:** the GoPlus, Mudra and Unicrypt reads are each one attempt, bounded by `withTimeout`.

The defects are at the edges of these fixes:

- **CR-01, bytecode gate:** the proxy fix resolves an implementation from the EIP-1967 slot without checking that the token's own code actually delegates to it. A token that writes a clean "decoy" address into the slot, and delegates its real logic elsewhere, passes as immutable. D-256's fail-closed DELEGATECALL rule only runs when no implementation is found.
- **CR-02, alert text:** the CR-02 (round 1) fix escapes alert text but never bounds or redacts it. `escalate` and both process backstops still send the raw ethers message. An ethers `SERVER_ERROR` message embeds the RPC request URL, API key included, and the whole HTTP response body. So the BOT STOPPED alert can exceed Telegram's length limit and be lost even after the plain-text resend, and the RPC key is sent to Telegram and to every dashboard client.
- **CR-03, anti-rug resume retry:** the per-position retry added by the CR-01 (round 1) fix can register a position while the chain's resume arm is still running its backfill. The position is then never added to the live rug-log subscription, and the log reports success.
- **Warnings:**
  - two more gaps in the proxy and upgrade detection (WR-01);
  - the V2 sibling of the round-1 WR-05 dust-pool fix (WR-02);
  - Telegram outcomes that still mark transient refusals as processed (WR-03);
  - snipes that ignore the anti-rug circuit breaker (WR-04);
  - a check-then-await window in the deliberate public leg (WR-05);
  - a failed Stop save that cannot be retried (WR-06);
  - a deliberate-buy pre-check that can shut the whole bot down (WR-07);
  - a dashboard port conflict found only after positions are armed and snipes are live (WR-08).

The necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) was read and applied. No new code meets it: the `!intent` throw in `submitBuyTx` guards an exported function boundary (D-ROLLBACK), and the escaping on top of the plain-text resend is deliberate defense in depth (D-363). Known items were not re-reported: the T-24-11213 budget-check regression (I looked for sibling cases in this slice and found none) and the round-1 rows deferred to Phase 29 (WR-09, IN-01, IN-02, IN-03, IN-05).

### Round 2 R2: exit engine

This round covers what 24-22..24-30 changed in the exit slice since 27fa2d87 (`git diff 27fa2d87..HEAD`, 7 files, +702/-167), read in the context of each whole file. I traced the callees that decide the outcomes: txManager `escalatePrivateSell`, the reconciliation step-aside and last-attempt logic, the bloXroute nonce cancel, the passthrough takeover path, `settleUnderLock`'s takeover-due exit, and the exit_attempts statements in db.ts.

These parts hold as ruled:
- the V2 public fallback's net-of-tax floor and its refusal of a 0 floor (D-250, AUD-EXIT-030/031). The V2 build and requote and the V2/V3 rebuilds all refuse, for every reason;
- the per-reason give-up bound in place of the 60 s constant (CR-07);
- the sell-lock refusal re-arm (CR-08);
- the partial dust close (WR-15);
- the reset of the failed-exit count by a landed sale (WR-11);
- the WR-13 rejoin;
- the AUD-EXIT-039 preempted reset-first approval;
- the alertNoWait conversions;
- the D-600 cancel tag on the full private sell and both fallbacks.

T-24-11213 is known and not re-reported here.

Findings, most serious first:

1. **CR-01:** the AUD-EXIT-034 fix runs the no-double-sell guard's full reconcile window while the routine sell holds the wallet lock. No step-aside is possible during it. An anti-rug sell of another position therefore waits up to the confirm bound (45 s, up to 105 s with the RPC slack) behind every missed private sell, which breaks the priority-lane guarantee. Under the lock the second window protects against nothing: the private attempt and the fallback share the same nonce, so they cannot both mine. D-466 recorded the wait, but it did not consider the anti-rug lane.
2. **WR-01 (T-24-11213 sibling):** the partial take-profit's attempt recorder is fail-closed. On passthrough and bloXroute, a takeover-tagged record comes in through the lender hook, and if the write fails the recorder throws into the anti-rug taker. The taker then sends nothing.
3. **WR-02, WR-03 (D-599 gaps):**
   - WR-02: the on-chain identification looks only at the attempt row's first nonce. A full sell that stepped aside signs its next attempt at a new nonce, so that row is resolved not-landed from the other op's transaction at the old nonce. This is the T-24-11711 class: a landed sale that is never recorded.
   - WR-03: an attempt whose created_block fell back to 0 is scanned from genesis. It never resolves, and it blocks that position's partial take-profits for good.
4. **WR-04..WR-07:**
   - WR-04: the fallback's takeover approvals still skip reset-first (the WR-16 sibling sites).
   - WR-05: an upgraded fallback whose anti-rug rebuild has no floor releases the wallet lock with its sell still pending.
   - WR-06: the chain-truth recorder skips 24-27's close rules.
   - WR-07: the anti-rug give-up bound does not cover the upgrade wait.

I read the necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`). It gives one necessity finding (IN-03).

### Round 2 R3: wallet lock, settle and relays

Round 2 covers the gap-round changes to the per-chain wallet lock (D-257), the settle helper (WR-25/26/27/28, IN-21/23/24 fixes), the relays (the passthrough sign-then-broadcast change, the bloXroute nonce cancel D-426/D-600, the Flashbots and bloXroute late-lender fixes AUD-TX-036/050/051) and the shared reconciliation helper.

The per-chain lock keying is consistent. Every `withNonceLock`, `currentNonceLockScope` and stuck-mark call passes the same `chain.name`. The run-hold release reorder (AUD-TX-044) is sound. The remaining defects are in how the fixes interact:

- **CR-01:** the WR-27 fix stops counting a scan with a failed block read as empty, but it never gives up. A consumed nonce can then hold the wallet lock indefinitely, with no stuck mark and no alert, and every anti-rug sell on that chain waits behind it.
- **CR-02:** AUD-TX-051 hands the lender's hashes to the no-double-sell guard only on the `SubmitResult` path. On a Flashbots takeover whose builder fanout throws after `sendBundle`, the handle carries the takeover hash without the lender's hashes. If the lender mines, the guard reads it as landed-not-ours and skips the public fallback. That is the CR-14 harm again.
- **T-24-11213 family** (known; not re-reported): it has siblings. A take-profit's fail-closed recorder and a buy intent's DB write also run on the taker's path (WR-03). Dead taker hashes switch off the lender's D-05 ladder for public and bloXroute takers, the same harm WR-25 had for Flashbots (WR-01). A lost race that shows up as a broadcast or simulation refusal fails the anti-rug sell instead of re-signing it (WR-02). The bloXroute cancel ignores the exit's anti-rug upgrade (WR-04). A grant is never settled 'taken' when the takeover lands in the helper's window (WR-10).
- **Alerts:** one alert the round-1 fixes missed is still awaited inside the lock (WR-07). Failure alerts that tell the operator to "resubmit manually" are sent before the bloXroute cancel decides that the relayed transaction actually landed (WR-08).

### Round 2 R4: anti-rug and WebSocket owner

Round 2 of the anti-rug detector and chain WebSocket owner, from 27fa2d87 to HEAD. Fourteen commits changed these files: 24-24 (G1, all fourteen findings), 24-25, 24-26 and 24-27. I read all three files in full at HEAD and the whole diff in its file context. I also traced the callers in `src/bot.ts`: the resume Step 3/4 helpers, the DEX subscriber's `backfill` and `stopAntiRugHttpPollers`. Round-1 findings CR-10..CR-13, WR-18..WR-23, IN-17 and IN-18, and the rulings D-40..D-45, D-453 and D-318..D-353, were taken as intended behaviour. I did not re-report the deferred rows.

The restart resume (deferArm, boot checkpoint, resumeFrom), the confirm-gate re-read retry, the checkpoint holds for gates and escapes, the coverage proof and the HTTP single-poller guard do what their commits say on the paths their tests drive. Two defects get past the CR-11 fix (AUD-ANTIRUG-029). Both lose a rug after an RPC error on the default configuration:

- **CR-01:** the rug-event closer closes an event whose first evaluation is still running. When that evaluation then ends `unknown` (an RPC timeout, 15 s by default, is longer than one ETH block), `markUnknown` does nothing because the event is no longer `open`. The rug is closed as handled-safe, the checkpoint moves past it, and nothing alerts. This is the CR-11 failure again, through timing.
- **CR-02:** the backfill and the HTTP poller call the closer with each chunk's `to + 1`, so every chunk counts as a new block toward `retryBlocks`. On ETH (10-block chunks, `retryBlocks` 25), a transient error during a restart backfill closes the event `closed-unevaluated` within seconds instead of after 25 blocks.

The warnings are gaps between the fixes. A failing backfill blocks the coverage check and the re-subscribe. A `disconnected` that arrives during the arm's awaits is overwritten by `healthState = 'connected'`, which suppresses the >60 s alert. The WR-23 fix still has an open window during the re-attach. A deferred arm leaves `wsArmed` false, so health reads `starting` forever. Every new registration drops the live subscription before the node has acknowledged the new one.

The necessity reference was read. No finding met its evidence rule, so `necessity: 0`. As instructed, I ran no tests, builds or bot.

### Round 2 R5: database, settings, risk and redaction

I read all ten files in full at HEAD and diffed each one against `27fa2d87`. I then followed the call chains into the code they depend on: `src/utils/processLock.ts` (HEAD, and at the pre-phase base `3b7f30c1`), `src/main.ts`, `src/utils/exitBudget.ts`, `src/utils/mevStrategies/reconciliation.ts` (`buildReconcileConfig`, `reconcileInclusionBoundMs`, `gweiToWei`), `src/utils/nonceAuthority.ts` (the wait-bound keys), the `ownIntentHashes` and `cancel` consumers in `src/bot.ts`, `src/exitEngine.ts` and `bloxroute.ts` (by grep), `src/utils/logger.ts`, and the `migrateSchema` callers in `scripts/db-init.ts` and `scripts/check-real-db-migration.ts`. I ran no tests, builds or scripts, and I opened neither `.env` nor `data/`. I did list the repo root: it holds `.bot-state.json.bak` and no `.bot-state.json`, so the legacy JSON import is not pending on the live database.

**What the round-1 fixes got right.** I traced the schema 7 to 18 path step by step under one transaction:
- **One transaction.** `migrateSchema` now runs inside `db.transaction`. Inside db:upgrade's `BEGIN EXCLUSIVE` this becomes a SAVEPOINT, and each step's own `db.transaction` nests as a further savepoint.
- **user_version rolls back.** It lives in the database header, so it rolls back with everything else.
- **No PRAGMA that refuses to run in a transaction.** No step issues one (for example `foreign_keys`).
- **Foreign keys.** Step 11's `ADD COLUMN ... REFERENCES` has a NULL default, which SQLite requires while foreign keys are enforced. Step 13's rebuild drops a child table only, and its new orphan check refuses by name before the copy.
- **Rewrite before the steps.** The `'mainnet'` rewrite now runs before the steps, so step 11's chain-keyed backfill sees one chain name.
- **Owner claim.** It writes only a NULL owner, in lower case.
- **WR-31 is fixed.** Every refusal the probe can decide is now made before the read-write open. A refusal after the open throws without `close()`, and `main.ts` exits on the failed `require` within a microtask.
- **IN-30 is fixed.** The probe retry never opens the live file.
- **Intent and exit-attempt hash tags.** The `cancel` tag is excluded from the validity window in `appendIntentHash` and from `ownIntentHashes`. Every consumer I found filters it out.
- **Exposure (WR-33) is fixed.** An open position whose sold share is unknown now counts its whole cost as deployed.
- **Redaction (IN-28) is fixed.** It now covers the bare and `0x` forms of hex keys and every secret-named key.

**The defects.**
- **CR-01, the blocker.** It affects the upgrade the operator is about to run. db:upgrade cannot see a running bot of the build that wrote the schema-7 database. That build takes its process lock in a different folder, and in WAL mode `BEGIN EXCLUSIVE` does not conflict with an idle connection. The live copy had no `exit_state` rows, so an idle old bot writes nothing and the "changed since backup" check cannot catch it either. The upgrade then commits underneath a running old bot. The new bot's own boot lock is blind to it in the same way. The cause predates `27fa2d87`, and round 1 did not report it.
- **WR-01.** The fix for CR-17 raised the minimums of the two nonce-lock wait keys to fixed numbers. Those numbers were derived from the defaults of other keys, and no cross-key rule ties them together. By the repo's own worst-case arithmetic, even the defaults leave a legitimate hold longer than the wait bound.
- **WR-02.** `MEV_CONFIRM_WINDOW_MS` was moved onto the strict parser but keeps a minimum of 1 ms. Writing the value in seconds by mistake (`45`), the exact error CR-17 named, still passes boot and preflight.
- **Three Info items:** an outdated header comment, an owner-claim outcome that is never reported, and a preflight probe without the IN-30 retry.

I read the necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) and applied it. No candidate met its evidence rule: the per-step `user_version` stamps are deliberate defence in depth, which the rubric excludes.

### Round 2 R6: API and dashboard

Round 2 reviews what plan 24-28 (G6) changed since 27fa2d87 in the API and the dashboard, plus 248eab01 (24-26: the nonce lock keyed by chain), which reached `src/api/emergencyJob.ts`.

**What holds up.** I traced each round-1 fix in this slice to the code at HEAD:
- **Job containment (WR-36).** `runPositionSafe` is used by both loops, and the job-level catch now finalizes `queued`, `blocked` and `waiting-for-wallet` rows.
- **Press during a running job (WR-37).** A press adds positions opened since the job started (`addedCount`).
- **Stuck marks (WR-38).** Marks are matched by chain and wallet, and the lock is keyed by chain (248eab01).
- **Late outcome (WR-39).** The exit's late outcome is always written in.
- **Pause failure (WR-40).** It reaches the dialog.
- **Job panel (WR-41).** 404s are bounded, the panel can always be closed, polling stops on unmount, and `GET /jobs/current` re-attaches it after a reload.
- **Pause banner (WR-44, WR-45).** The 503 is applied, and Resume is tied to its pause.
- **WebSocket upgrade (WR-46).** An error listener is attached before any rejection write. ws's own `handleUpgrade` adds and removes its listener around ours, so removing ours in the callback is correct.
- **Position rows (WR-47).** Each row uses its own `buy_id`.
- **P&L cell (WR-48).** The table cell shows "P&L unavailable".
- **Anti-rug wording (WR-49, WR-50).** The tile sentence and the breaker headline are fixed.
- **24h P&L basis (WR-51).** It is now computed from sell-side events.
- **/health split (IN-36).** The anti-rug state and the stuck wallets moved behind the session.
- **Chain Stop (IN-39, D-259).** The stop is saved and fails closed. A stop whose listener pause rejects answers ok with a warning and still broadcasts.
- **Emergency pause time (IN-42).** The pause time is kept.
- **Live value (IN-40).** The value is quoted on the stored DEX only, as an exact bigint.
- **REST hydration (IN-50).** It is ordered against pushes.
- **Socket loop (WR-43).** It stops for good on unmount.

**What does not hold up.** There are ten Warnings. Nine are about what the operator sees, and one is a capital-path gap in the job.
- **Money figures that are wrong.**
  - The rebuilt "Total P&L" card still adds each open position's realized P&L. For an unsold position that is the whole cost as a loss: WR-48's defect, moved from the cell to the card.
  - The Emergency job summary says "0 still held" when every unsold row is `skipped`.
  - The 24h P&L and Total Exposure cards read "+0.0000" and "0.0000" whenever `/health` answers 503 (any chain's RPC degraded) or a request fails.
- **Protection claims that can be false.**
  - The Stop note and the Stop dialog still say anti-rug "protects" held positions while anti-rug is in dry-run (the shipped default) or its breaker is tripped.
  - The dashboard never re-reads the chain anti-rug states after a reconnect (the new `/api/health/detail` is read by nothing), so a missed push leaves "connected" and "protects" on screen indefinitely.
  - Every 5 s `positions_update` push wipes the per-position anti-rug badge, so the "exit FAILED" and "halted" badges vanish.
- **Control-path robustness.**
  - The Force Sell dialog cannot be dismissed while its unbounded sale runs. It covers the whole dashboard, Emergency Sell All and Pause included.
  - The one top-level ErrorBoundary sits above the Layout and the socket provider and is never reset on navigation.
  - In the job, a position's exit-monitor timers are cleared before its budget is computed. A throw there, the very case `runPositionSafe` was added for, leaves the position held with no exit poll.

**UI-REVIEW item 19 (a failed-held row looks like a sold row).** I judged this one as asked. On its own it states nothing false: the row reads "failed (still held)" and the reason is beside it. It is Info (IN-01). The money-misleading part of the job panel is the summary's count, which is WR-01.

**No Critical.** No finding here signs a wrong transaction on its own. WR-02 is the closest: it has CR-08's consequence, but only behind a runtime config throw that boot validation should normally prevent.

**Necessity.** I read `$HOME/.claude/gsd-core/references/necessity-review.md` and applied it. There is one necessity finding (WR-10). The dashboard's own null-`tradeId` branches are network input (a trust boundary), so they are not flagged.

**Known items not re-reported:** IN-35 and IN-37 (deferred, Phase 29), IN-45, IN-46 and IN-47 (deferred), and the UI-REVIEW's open styling and accessibility items (ARIA, `text-red-400`, the sticky header, typography, spacing).

### Round 2 R7: gate tools and seal verifier

This round covers what changed in the nine gate tools since 27fa2d87: plans 24-22, 24-26, 24-28 and 24-29. The question for this slice is whether any tool can now pass a broken state, refuse a valid one, or be bypassed.

**Changes that hold up:**

- **CR-18 (revert-proof).** A `kind: 'finding'` record now needs at least one `Fixes:` commit and a full-SHA `provedAt`. Every proving check then runs. I found no remaining path that skips them.
- **WR-57 and D-499 (commit check).** Every Ratifies-shaped line on a judged commit or a merge is either exact on a non-merge `behavior:` commit, or it is reported as `ratification-invalid`. Under D-499, a `behavior-without-id` violation is withdrawn only when:
  - the ratifier is a later commit that descends from the ratified one;
  - the ratifier cites an ID whose register record is in both commits' trees;
  - the commit has not already been ratified.

  `behavior-unknown-id`, merge violations and invalid ratifications cannot be cleared. Being able to clear any ID-less commit by citing any old ID is the downside D-499 accepted, so it is not reported.
- **ESC-SECRET-05 (seal-verify).** The new `REVIEWED_HITS` entry matches the ruling record's `reviewed_hits` exactly: rule id, file, commit, line 4, column 6. `checkReviewedList` still requires that record, committed at `sealed_sha`, for every entry. The scope is not widened.
- **IN-57 (fork-capture).** A pool hint that the receipt does not burn is now refused per candidate. This fails closed.
- **IN-58 (R9 sweep).** Only an `ESRCH` pid counts as ended. A live pid, an `EPERM` pid or a name with no pid keeps the folder. This fails safe.
- **red-proof-conversions.** Both new `find` strings occur exactly once in `src/bot.ts` (lines 443 and 523). The tool enforces that before any run.
- **Realpath mock checker.** The parse cache and the per-folder resolution cache keep the same file set and the same checks.

**Problems found:**

1. **Signing census (CR-01).** The census was moved to the chain-first `withNonceLock(chain, wallet, op)` signature mechanically. It still ties only the wallet half of the lock key to the site's signer. A lock taken under the wrong chain is still counted `locked`, with its key tied. That is the AUD-TX-037 / CR-15 bug class.
2. **Flip gate (WR-01).** WR-54 was "shaped so named flips still pass" (D-268). As a result, any one failed test now explains every other failure signal in the run. A named flip hides:
   - a file-level hook error;
   - extra errors on the flipping test;
   - a non-zero exit that Vitest reports without the unhandled-errors banner.

   The report-side half of the fix is in practice unreachable with Vitest 4.1.1.
3. **R9 migration check (WR-02).** The new content-hash rule exempts `trades` on the operator's real 7 to 18 range, because versions 9, 10 and 11 declare it. Two `trades` columns are then checked only in aggregate, never row by row: `status` and `amount_in`.

---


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

### CR-19: The bytecode gate trusts a "decoy" EIP-1967 implementation slot; the token's own DELEGATECALL is never checked once an implementation resolves

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID CR-01

**File:** `src/utils/honeypot/bytecodeScan.ts:250-256`, `:271-286`; `hasDelegatecall` at `:135-148`

**Issue:** The gate reads the EIP-1967 implementation slot (`:250`). When the slot is non-zero, it takes that address as "the implementation", scans that address's code, and checks the admin slot and the UUPS selectors. The token's own DELEGATECALL check only runs on the `implementation === null` branch (`:271-273`). Nothing verifies that the token's own code actually delegates to the slot's address. Any contract can write any value into that storage slot.

Failure scenario (a token built to evade this gate):
1. The constructor stores a clean, immutable ERC-20 address in `0x3608…2bbc` and leaves the admin slot zero. That contract has no setter selectors, no UUPS entry point and no DELEGATECALL.
2. The token's own dispatcher has none of the 19 setter selectors. Its `transfer`/`transferFrom` DELEGATECALL a logic address kept in another slot, which the owner can change.
3. The gate resolves `kind = 'eip1967'`, scans the decoy (clean) and finds the admin slot zero. It never calls `hasDelegatecall(code)` on the token, so it returns `isMutable: false`.
4. The honeypot round trip passes, because the current logic is benign, and the snipe buys.
5. The owner points the logic slot at a sell-blocking contract. This is exactly the "owner flips tax mid-position" attack that HONEY-12 and D-256 exist to refuse.

Separately, `hasDelegatecall` only looks for `0xf4`. `CALLCODE` (`0xf2`) also runs foreign code against the caller's storage. It is still a valid opcode on every enabled chain, so a token can use it to get the same mutability and pass the unresolved-proxy check too.

**Fix:** Fail closed on the token's own delegation unless it is provably the resolved proxy:

```ts
// after resolving `implementation` / `kind`
const ownDelegates = hasDelegatecall(code); // extend hasDelegatecall to treat 0xf2 (CALLCODE) like 0xf4
if (kind === 'eip1967' && ownDelegates && !isKnownEip1967ProxyRuntime(code)) {
    markers.push('delegatecall-proxy-unscanned'); // the slot names an implementation the token's code is not shown to use
}
if (implementation === null && ownDelegates) markers.push('delegatecall-proxy-unscanned');
```

`isKnownEip1967ProxyRuntime` should match the audited proxy runtimes the gate intends to accept: the OpenZeppelin ERC1967Proxy and TransparentUpgradeableProxy runtimes, whose only DELEGATECALL target is `sload(IMPLEMENTATION_SLOT)`. A weaker alternative is to require the token's code to contain `PUSH32 0x3608…2bbc`. Add a real-path RED with a decoy-slot token.

### CR-20: Escalation and BOT STOPPED alerts still carry the raw, unbounded ethers message (RPC URL with API key, full HTTP body), so they exceed Telegram's limit and are lost, and they leak the RPC key

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID CR-02

**File:** `src/bot.ts:5012-5019` (`escalate`), `src/bot.ts:6060-6064` (`onUnhandledRejection`), `src/bot.ts:6092-6096` (`onUncaughtException`), `src/bot.ts:4504-4515` and `:3928-3930` (`alertErrorText`: capped at 300 characters but not redacted), `src/utils/notifier.ts:97-120`, `src/utils/telegramMarkdown.ts:11-13`

**Issue:** The 24-25 fix (D-363) escapes `_ * \` [` and resends an HTTP 400 once as plain text. That only covers one kind of 400: "can't parse entities". The text itself is still the raw error message:
- `escalate` sends `escapeTelegramMarkdown(err.message)` with no length cap.
- Both process backstops do the same with `reason.message`.
- `alertErrorText` caps the text at 300 characters but does not redact it.

When an HTTP JSON-RPC call fails, ethers v6 throws `SERVER_ERROR`. `FetchResponse.assertOk` (`node_modules/ethers/lib.commonjs/utils/fetch.js:828-844`) puts `info: { requestUrl, responseBody, responseStatus }` into the error, and `makeError` (`errors.js:100-125`) appends every `info` field to `err.message`.

Failure scenario: the RPC provider has an outage and returns a 502 with a gateway HTML page of several KB. A boot step, the resume, or any un-awaited path hits it. The result is one of:
- `escalate`: for example `exit.resume.failed`, `buy.intent.watch-failed`, `deliberate.failed`, `mev.health-check.failed`;
- `onUnhandledRejection`, which sends the "*BOT STOPPED* … positions are now UNMONITORED" alert.

Each of these alerts:
1. Exceeds Telegram's 4096-character limit, so Telegram answers `400 Bad Request: message is too long`.
2. Is resent as plain text by `postTelegram`, which gets the same 400. The alert is lost, and only a warning is logged.
3. Puts `requestUrl`, the full Alchemy/RPC URL including its API key, into the Telegram message (on the shorter variants that do fit) and into the dashboard `notification` broadcast that every connected session receives (`notifier.ts:131-136`, `:160-166`). Even `alertErrorText`'s 300-character cut keeps the URL, because it comes near the start of `info=`.

The round-1 CR-02 harm, the unattended operator never learning the bot stopped, is therefore still reachable, and on the failure class (RPC outages) where it matters most. D-50 redacted secrets only in the notifier's own failure logs. AR-24-17 defers logger-wide redaction to Phase 29, but alert and broadcast text are not log sites, and no deferral covers them.

**Fix:** Build every alert's error text through one helper that redacts first and then bounds the length, and bound the whole message in the notifier as a backstop:

```ts
// bot.ts
import { redactText } from './utils/redact';
function alertErrorText(err: unknown): string {
    return escapeTelegramMarkdown(redactText(err instanceof Error ? err.message : String(err)).slice(0, 300));
}
// use alertErrorText in escalate(), onUnhandledRejection(), onUncaughtException()

// notifier.ts postTelegram: last line of defence
const MAX_TELEGRAM_TEXT = 4000;
const body = text.length > MAX_TELEGRAM_TEXT ? `${text.slice(0, MAX_TELEGRAM_TEXT)}…` : text;
// and broadcast the same redacted/bounded text to the dashboard
```

Add a test that drives `escalate` with a real ethers `SERVER_ERROR` carrying a 10 KB body and a keyed URL, and asserts that the text sent is under 4096 characters and contains no key.

### CR-21: A resumed position whose anti-rug registration is retried while the chain's resume arm is still backfilling is registered but never added to the live rug-log subscription

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID CR-03

**File:** `src/bot.ts:5420-5441` (`retryResumedRegistration`), `src/bot.ts:5397-5400` (`armResumedChain`), `src/bot.ts:5576-5585`, `src/bot.ts:5612-5629`; `src/anti-rug/detector.ts:1043-1046`, `:1258-1294`, `:1411-1415`

**Issue:** When a resumed position's registration throws (`:5578-5584`), `retryResumedRegistration` schedules a retry one block later (12 s on ETH). Each retry chooses `deferArm: !resumeArmedChains.has(chain)`. `armResumedChain` adds the chain to `resumeArmedChains` only after `startChainAntiRugListener(ctx, { resume: true })` has finished. That function:
1. snapshots the address union and subscribes it (`refreshRugLogSubscription`, detector `:1262`, `:1413`);
2. then awaits `backfillSinceLastSeen` over the whole downtime (`:1293`).

With ETH's 10-block `getLogs` cap, a downtime of a few hours means hundreds of sequential calls, which takes far longer than 12 s. A retry that fires inside that window sees `armed === false` and registers with `deferArm: true`. A deferred registration only notes the boot checkpoint and returns (detector `:1043-1046`); it never refreshes the subscription. The arm's subscription was built before the position existed in the registry.

Failure scenario:
1. The bot restarts after an overnight stop.
2. One position's registration hits a transient DB or RPC error and is alerted as *[ANTI-RUG NOT ARMED]*.
3. 12 s later, while the arm is still backfilling, the retry succeeds and logs `antirug.resume.register-retried` with `armedLate: false`. No "armed late" alert is sent.
4. The position is in the registry, so no further retry runs, but its pair is not in the live `eth_subscribe` filter.
5. A later LP pull on it is not seen live. It is caught only if another position opens or closes, or the WebSocket reconnects. The operator was told it is protected.

With anti-rug live this is an undetected rug on a held position. Today, with ETH in dry-run, the D-LIVE-GATE evidence for that position is silently missing.

**Fix:** Make a deferred registration that lands after the chain's arm has subscribed refresh the subscription itself:
- Mark the chain "armed" (or "subscribed") before the backfill starts, not after `startChainAntiRugListener` returns.
- Or, in `retryResumedRegistration`, after a deferred registration, await the chain's in-progress arm promise and then call `startChainAntiRugListener(ctx)` (refresh) if the chain was armed meanwhile.

```ts
// bot.ts
const resumeArming = new Map<string, Promise<void>>();
async function armResumedChain(ctx: ChainContext): Promise<void> {
    const p = startChainAntiRugListener(ctx, { resume: true }).then(() => { resumeArmedChains.add(ctx.chain.name); });
    resumeArming.set(ctx.chain.name, p);
    await p;
}
// retryResumedRegistration, after `await resumeAntiRugPosition(ctx, trade, { deferArm: !armed })`:
if (!armed) {
    await resumeArming.get(ctx.chain.name)?.catch(() => undefined);
    if (resumeArmedChains.has(ctx.chain.name)) await startChainAntiRugListener(ctx); // add it to the live filter
}
```

Add a real-path case: the first registration fails, the backfill is held, the retry runs during the backfill, and the test asserts that the pair is in the live subscription after the arm completes.

### CR-22: The no-double-sell guard reconciles for a full confirm window under the routine sell's wallet lock, so anti-rug sells of other positions wait behind it (priority lane broken; the window buys no safety)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID CR-01

**File:** `src/exitEngine.ts:3291-3304` (afterMiss), `:2692-2697` (submitPrivateSell calls it before releasing); `src/utils/mevStrategies/reconciliation.ts:1245-1248`, `:1677-1700` (cross-reference)
**Issue:** d2660f2d (AUD-EXIT-034, CR-09) moved the guard into `submitPrivateSell`'s lock body through `afterMiss`. That callback runs `reconcileInclusion(lastSignedHash, lastNonce, ..., rcfg.confirmWindowMs, ...)` with no `stopWhen`. For a missed attempt (nonce unused, no receipt) it polls until its deadline: the confirm window, which `reconcileInclusionBoundMs` bounds at 45 s + 4 × RPC_TIMEOUT_MS = 105 s by default. The escalation had already run the same full window on that same last attempt before it threw `budget-exhausted` (`reconciliation.ts:1580-1700`). So every missed private sell now holds the wallet lock for a second full window.

During that window the routine holder never calls `stepAside()`. The step-aside only runs inside the escalation's per-attempt boundary (`sellBoundary`), and `settleUnderLock` does not lend (no takeover is possible), so a queued priority op cannot get in. The reconciliation comment at `:1245-1248` ("After its LAST attempt ... its escalation ends at once and releases the lock") is no longer true.

Under the lock the window also protects against nothing. No other op can consume nonce N while the guard holds the lock. If the private attempt is still unmined after the escalation's window, the public fallback signs at the same nonce N (its approval or its swap). A late landing of the private attempt and the fallback then compete for one nonce, and only one of them can mine. On bloXroute the cancel has already settled the nonce inside the strategy. On passthrough the send has already settled under the lock. D-466 (24-27-SUMMARY) records "other wallet ops wait behind a missed private sell's guard (up to the confirm window)". It does not weigh the anti-rug lane (AC-24: an anti-rug sell waits at most one attempt window behind a routine op).

**Failure scenario:** token A's stop-loss exit misses both Flashbots attempts at high gas. The escalation runs its 45 s window on attempt 2 and throws, and `afterMiss` starts a second 45 s window while still holding the lock. Token B's LP is pulled during that window. B's anti-rug exit queues in the priority lane and waits up to 45 s (105 s with slow RPCs), which is 4 to 9 ETH blocks or 15 to 35 BSC blocks, before it can sign. A routine take-profit or snipe buy waits the same way. The same happens behind an anti-rug exit's own guard.
**Fix:** under the lock, one probe is enough. Reconcile with window 0 (receipt and nonce once, with the lender hashes), because the shared nonce already rules out a double sale:

```ts
// afterMiss, inside submitPrivateSell's lock hold
recon = await reconcileInclusion(
    missed.lastSignedHash, missed.lastNonce, ctx.wallet, ctx.httpProvider,
    0, rcfg.pollMs,                                  // no second window: no other op can use the nonce while we hold the lock
    missed.lastLenderHashes?.length ? { lenderHashes: missed.lastLenderHashes } : {},
);
```

When the last attempt's Flashbots `lastTargetBlock` is still ahead (MEV_BUY_TARGET_BLOCKS up to 8, 96 s, which can outlast the 45 s window), wait at most until that block passes, not for a full window. Update the reconciliation comment at :1245-1248 and record the change against D-466.

### CR-23: An incomplete consumed-nonce scan is retried forever with the wallet lock held: no bound, no stuck mark, no alert, anti-rug blocked

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID CR-01

**File:** `src/utils/txSettle.ts:435-451` (findConsumer), `src/utils/txSettle.ts:631-661` (the `latest > nonce` branch), `src/utils/txSettle.ts:436` (the 257-block range)
**Issue:** AUD-TX-042 (WR-27) made `findConsumer` return `'incomplete'` whenever any block read failed, and the caller then only logs `tx.settle.scan-incomplete` and loops (635-637). Only a `'none'` scan increments `emptyScans`, so an incomplete scan never reaches `MAX_EMPTY_SCANS`, never calls `mark()`, never alerts, and never returns. The nonce is already consumed (`latest > nonce`), so the D-04 condition "confirmed used or replaced" is met; the lock is kept only to attribute the consumer. The `eligibleWaiter()` takeover branch sits in the same `else if` chain (662), so it is never reached either. A queued anti-rug sell therefore cannot get the lock until every block read succeeds in one pass.

The scan range makes this likely:
- With no `startBlock` (its read failed at the send), `from = head - 256` (436).
- Once a settle has lasted more than 256 blocks (13 min on BSC, 51 min on ETH; a D-05 quarantine routinely does), `head - 256 > startBlock - 3` as well.

Each pass is then 257 sequential `getBlock(n, true)` full-block reads every 4 s, each bounded only by `rpcTimeoutMs()`.
**Failure scenario:** On BSC a public exit approval settles, and its `startBlock` read times out. The nonce is consumed by a transaction the settle did not sign (for example, the operator's manual cancel). Each check then issues 257 full-transaction block reads. The RPC rate-limits (HTTP 429) or caps the response size of a full BSC block, so at least one read fails per pass, and every pass is `'incomplete'`. The settle never returns, and the wallet lock on BSC is held indefinitely. A rug fires on another position. Its anti-rug sell queues, times out at `NONCE_LOCK_PRIORITY_WAIT_MS` with an alert that names only the holder, re-queues at the next poll, and times out again. GET /api/health shows no stuck wallet. Before the fix the settle gave up after 3 scans; the fix removed the only bound.
**Fix:** Bound attribution separately from settlement. Once `latest > nonce`, the nonce is decided, so do not hold the lock to attribute it. Options:
- After N incomplete scans, or T ms (e.g. 3 x `PUBLIC_TX_WAIT_MS`), return a new outcome such as `{ kind: 'nonce-consumed', hash: null, attribution: 'incomplete' }` that callers treat like the current null-hash case. A buy intent or exit attempt row decides it later from chain truth outside the lock (D-599 already does this for exit attempts).
- Or, while only attribution is pending, mark the wallet stuck and alert at the 10 x bound rate, and break out as soon as an eligible priority waiter is queued.

Also cap the per-pass range at `startBlock - 3` when it is known (never `head - 256` for an old settle). Read blocks newest-first, stop at the first block below `startBlock`, and stop a pass at the first failed read instead of issuing 256 more.

### CR-24: A Flashbots takeover whose builder fanout throws leaves the lender's hashes off the handle, so the no-double-sell guard reads the lender's mining as landed-not-ours and skips the public fallback

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID CR-02

**File:** `src/utils/mevStrategies/flashbots.ts:557-560`, `:576-590`, `:355-389`; `src/utils/txManager.ts:277-283`; `src/exitEngine.ts:3293-3300, 3364-3380`
**Issue:** AUD-TX-051 passes the lender's hashes to the guard only through `SubmitResult.lenderHashes`. The helper copies them to `broadcast.lenderHashes` (reconciliation.ts:1513-1523) only after `submit` returns. In `signAndSubmit`, once `sendBundle` succeeds, the handle is written with the takeover hash and nonce (557-560). Then the raw multi-builder fanout runs, and any non-TIMEOUT failure throws: `res.error` at 589, or `resp.assertOk()` on a relay 5xx at 169. The throw leaves `submit` before `raceUntilCannotLand` and before `{ ...result, lenderHashes: tk.priorHashes }` (388), and it propagates through the helper. `escalatePrivateSell` returns `landed:false` with `lastSignedHash` set to the takeover hash at the lent nonce and `lastLenderHashes` undefined (the handle never got them). The bundle already went to the relay for its first target block and can still land, and the lender's public transaction can still mine.
**Failure scenario:** On ETH an anti-rug sell takes over a settling public approval (D-58 (b): the approval would have mined shortly). `sendBundle` succeeds. The fanout call for target block +1 returns a JSON-RPC error (rate limit) and throws. One block later the approval mines at nonce N. The guard's `reconcileInclusion(takeoverHash, N, …, {})` sees the nonce advanced with no receipt for the takeover hash and no lender hashes to check, so it returns `landed-not-ours`. That sets `privateInclusionInconclusive` and defers the public fallback: the anti-rug sell is not made, in the middle of a rug, and the operator gets an "inspect whether the private sell landed" alert. This is the exact CR-14 chain on a path the fix did not cover.
**Fix:** Write the lender hashes to the handle at the moment the takeover attempt can reach the relay, not only on return. In `signAndSubmit`, wherever `broadcast.signedTxHash` and `submittedNonce` are written (530-533 and 557-560), also write `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined`. Alternatively, `submit` can catch the throw from `signAndSubmit` when `tk !== null`, set `broadcast.lenderHashes` and rethrow. Give the bloXroute and passthrough takers the same rule. Add a real-path test: a Flashbots taker, a fanout error after `sendBundle`, and the lender mined in the guard's window. It must read `lost-race` and run the public fallback.

### CR-25: An evaluation still running when the next block arrives has its rug event closed as handled-safe; a later `unknown` cannot reopen it, so a timed-out rug read is lost (CR-11 regression through timing)

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID CR-01

**File:** `src/anti-rug/detector.ts:504-519` (closeCompleteRugEvents), `src/anti-rug/detector.ts:430-432` (markUnknown), `src/anti-rug/detector.ts:2474-2498` (dispatchEvent), `src/anti-rug/detector.ts:3445-3450` (V3 grace timeout)
**Issue:** `closeCompleteRugEvents` closes every event with `status === 'open' && blockNumber < block && !waitingV3` as `closed-safe`. The only exception is an event that already has `ev.retry`. An event whose first evaluation is still awaiting its RPC reads has no retry yet: `retry` is created only by `markUnknown`, after the reads fail. `markInFlight` holds the checkpoint, but it does not keep the event open. When the evaluation then fails, `markUnknown` returns at its first line (`if (ev.status !== 'open') return;`), so no retry is created. The in-flight hold is released in `dispatchEvent`'s `finally`. After that, nothing holds the checkpoint below the rug's block, and nothing alerts: the `[ANTI-RUG EVALUATION FAILED]` alert fires only from an existing retry.

The V3 grace timeout is worse. It deletes the pending Burn (3447) before it awaits `evaluateV3MultiSignal` (3450), and that call is not wrapped in `markInFlight`. Once the next block closes the event, the checkpoint can move past the Burn while the evaluation is still running.

**Failure scenario (ETH defaults):** a rug's `Burn` arrives on the socket in block N. `evaluateV2Signals` calls `getReserves()` and `totalSupply()`. The RPC hangs and the bounded transport rejects after `RPC_TIMEOUT_MS` (15 000 ms). Block N+1 arrives about 12 s after N, and the HTTP provider's 4 s block poll delivers it to the rug-event ticker before the timeout. The ticker closes the event `closed-safe` ("complete with no unsafe verdict"). At 15 s the evaluator catches the timeout and calls `markUnknown`, which does nothing. The next heartbeat writes `last_seen_block` past N. No later log comes for a drained pair, and a restart does not re-read the block. On BSC (3 s), Base (2 s) and Arbitrum (0.25 s), even a slow successful read crosses a block, so every slow failure is lost.

The backfill and the HTTP poller hit the same race harder. They await each evaluation in turn, and the ticker's head block is always above the replayed events, so any ticker tick during a failing read closes that event.
**Fix:** Keep an event open while any evaluation of it is in flight, and let a late `unknown` reopen it:
```ts
// RugEventState: evaluating: number
// dispatchEvent, around the shim call (and the V3 grace-timeout call):
ev.evaluating += 1; markInFlight(...);
try { ... } finally { ev.evaluating -= 1; markInFlight(..., false); }
// closeCompleteRugEvents:
if (ev.status === 'open' && ev.evaluating === 0 && ev.blockNumber < block && !waitingV3.has(ev.txHash)) { ... }
// markUnknown: treat 'closed-safe' like 'open' (reopen and create the retry), so a verdict-less end is never lost.
```
Wrap the grace-timeout evaluation in the same in-flight mark, using the Burn's block. Add a real-path test: a V2 rug whose reserve read rejects after a block event has been delivered must end in a retry, not in `closed-safe`.

### CR-26: Backfill and HTTP-poll chunk boundaries count as blocks toward the event retry bound, so a transient error during a restart backfill closes the rug event "unevaluated" within seconds

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID CR-02

**File:** `src/anti-rug/detector.ts:2145` (runBackfill), `src/anti-rug/detector.ts:2308` (HTTP poller), `src/anti-rug/detector.ts:546-571` (retryRugEvent)
**Issue:** `runBackfill` and the HTTP poller call `closeCompleteRugEvents(ctx, to + 1)` after each chunk, and that calls `retryRugEvent(..., block = to + 1)` for every open event with a retry. `retryRugEvent` treats any `block > r.lastBlock` as a new block and increments `blocksSeen`. Successive chunk ends are strictly increasing, so each chunk adds one to the bound, whether or not a real block has passed. D-324 says the bound counts every new **block**, including blocks while a run is in flight. Chunk boundaries of a historical replay are not new blocks. The rug-event ticker reports real heads (above every chunk), but it fires only on the next real block, which on ETH can be up to about 16 s away (one 12 s block plus the 4 s poll; ethers' first poll after `on('block')` emits nothing).
**Failure scenario (ETH defaults: `backfillCapBlocks` 10, `retryBlocks` 25, `maxBackfillBlocks` 7200):** the bot restarts after 2 hours (about 600 blocks, 60 chunks). The rug's Burn is in chunk 3, and its read hits a 429 (likely, since the backfill is issuing `eth_getLogs` back to back), so the result is `unknown` and a retry is created. Chunks 4 to 28 each take one fast `eth_getLogs` round trip, about 2 to 6 s in total. Each chunk's close increments `blocksSeen`. After the 25th chunk, `blocksSeen > retryBlocks`, and the event is closed `closed-unevaluated` with `[ANTI-RUG EVALUATION FAILED]`. That happens before one real block has passed, and before the RPC has recovered. The rug is not acted on, although the CR-11 fix promises 25 blocks (about 5 minutes) of retries. The HTTP poller's catch-up after a restart (no `maxBackfillBlocks` limit, 500-block chunks, BSC `retryBlocks` 100) exhausts the same way after 100 chunks.
**Fix:** Count the bound only from real chain heads. One option is an extra parameter on `closeCompleteRugEvents(ctx, block, { replay: true })` from the backfill and poller chunk closes. The replay mode still closes complete events and may start an owed rerun, but it never increments `blocksSeen` and never sets `r.lastBlock`. Another option is to record the head (`getBlockNumber`) when the retry is created and exhaust only when a ticker head is at least `startHead + retryBlocks`. Add a real-path test: an ETH backfill of more than 25 chunks, whose first chunk's evaluation fails once, still retries the event and acts on it.

### CR-27: db:upgrade (and the new boot) cannot detect a running bot of the build that wrote the schema-7 database, so the upgrade can commit under it

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID CR-01

**File:** `scripts/db-upgrade.ts:17-22` (the claim), `:180-188` (the only lock taken), `:202-214` and `src/utils/dbUpgrade.ts:60` (the `BEGIN EXCLUSIVE` "proof"); `src/utils/processLock.ts:88-110` (HEAD lock folder) against `3b7f30c1:src/utils/processLock.ts:81-87` (pre-phase lock folder); `src/main.ts:244` (the new boot uses the same folder)

**Issue:**
- **What the script promises.** The header says that a running bot (lock held), or any other writer (the exclusive lock refused), stops the script with `DB_UPGRADE_BOT_RUNNING` before any backup or write. Neither half of that holds for the bot most likely to be running against a schema-7 database.
- **Half 1: the lock folder moved.** The live database is at schema 7, so it was last written by a build with `CURRENT_SCHEMA_VERSION = 7` (`3b7f30c1` or earlier).
  - That build takes its single-instance lock in the per-user folder `%USERPROFILE%\AppData\Local\crypto-snipe-bot\locks` (`3b7f30c1:processLock.ts:81-87`). Builds before Phase 22 took no lock at all.
  - D-07 moved the lock to the machine-wide `MACHINE_LOCK_DIRS` folder (`C:\ProgramData\...`).
  - `acquireProcessLock(defaultLockDir(), wallet)` (`db-upgrade.ts:182`) therefore never sees an old bot's lock. I grepped `src` and `scripts`, and nothing checks the old folder.
- **Half 2: in WAL mode the exclusive lock does not catch an idle bot.** `BEGIN EXCLUSIVE` behaves like `BEGIN IMMEDIATE`: it takes only the write lock, and other connections' readers continue.
  - An old bot holding its long-lived connection open with no write transaction in progress does not block it, so the 2 s busy timeout never fires.
  - Only a bot caught in the middle of a write is refused.
- **Half 3: the backup comparison does not catch it either.** `changedSinceBackup` (`db-upgrade.ts:130-146`) catches a write only in the seconds between the backup and the second hold.
  - With no open positions, an old bot writes nothing while idle. The 2026-11-13 real copy had 0 `exit_state` rows (round-1 IN-27), so the old bot would not be polling or upserting anything.
- **Failure scenario.** The operator leaves an old-build bot running (another terminal, or a scheduled task) and runs `npm run db:upgrade -- --backup-root ...`.
  1. The lock check passes and both `BEGIN EXCLUSIVE` calls succeed. The backup matches, and the upgrade to 18 commits.
  2. The old bot keeps running on the schema-18 database. SQLite re-prepares its statements after the schema change, and its column-listed INSERTs still work against the added nullable columns, so nothing crashes.
  3. Its next buy writes `amount_in` as decimal ETH text into a database where schema 10 made every amount wei. The new build's `amounts.ts` then throws on that row: the risk gate refuses every buy (`risk_data_unreadable`) and P&L is wrong.
  4. Its failed-exit path still sets the buy row `'failed'`, the meaning schema 9 removed. The new build's resume then skips that still-held position: no exit monitor and no anti-rug.
  5. When the operator then starts the new build, `main.ts:244` takes the machine-wide lock, which is free. **Two processes now sign for one wallet** (nonce races, double sells), the exact case D-06 and D-07 exist to refuse.
- **Why it is high priority now.** The operator is about to run this exact upgrade. The protection exists precisely to catch "I forgot the old bot was running".

**Fix:**
1. **Also take the legacy per-user lock.** In db:upgrade, and in `main.ts` for the cross-build period, acquire the legacy per-user lock for the same wallet and hold it for the whole run. Refuse with `DB_UPGRADE_BOT_RUNNING` / `PROCESS_LOCK_HELD` when it is held:
```ts
// processLock.ts
export function legacyPerUserLockDir(): string {
    const home = os.homedir();
    return process.platform === 'win32'
        ? path.join(home, 'AppData', 'Local', 'crypto-snipe-bot', 'locks')
        : path.join(home, '.local', 'state', 'crypto-snipe-bot', 'locks');
}
// db-upgrade.ts, right after acquireProcessLock(defaultLockDir(), wallet):
acquireProcessLock(legacyPerUserLockDir(), wallet); // the lock a pre-D-07 build takes; held for the run
```
   This works because the old build's mechanism is the same SQLite exclusive lock on the same wallet-keyed file name. Before relying on that, check the file name format at `3b7f30c1`.
2. **Ask the operator to confirm builds with no lock.** A build from before Phase 22 takes no lock at all, so db:upgrade should also print a one-line confirmation ("no older bot build is running for this wallet") before the backup.
3. **Correct the header claim.** "Any other writer is refused" holds only for a writer mid-transaction in WAL mode.

### CR-28: The signing census checks only the wallet half of the `(chain, wallet)` lock key, so a lock under the wrong chain passes as locked and tied

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID CR-01

**File:** `scripts/check-signing-census.ts:302-307` (`LOCK_KEY_ARG = 1`, `LOCK_OP_ARG = 2`), `:935-946` (`compareAtLock`), `:766-768`, `:810`, `:993`; header `:120-145`; fixtures `:2912-2915`, `:3251-3256`

**Issue:** Commit 248eab01 (24-26, AUD-TX-037 / CR-15 / D-257) keyed the nonce lock by chain and wallet: `lockKey(chain, walletAddress)` at `src/utils/nonceAuthority.ts:852-853`. The census was updated only so the op is read from argument 2 and the WR-24 key from argument 1. Argument 0, the chain, is never read:
- `compareAtLock` drops a pair when `lock.arguments[LOCK_KEY_ARG]` is the signer's `.address`;
- nothing compares `lock.arguments[0]` with anything.

So the census reports `locked` with the key tied for a site whose lock names the wrong chain. Neither the header's "Lock key" paragraph nor the self-test covers the chain half. Every fixture passes the literal `'eth'`.

The WR-24 check exists so that a lock which serializes nothing for this signer cannot count as locked. This is the same defect for the other half of the key. Today every one of the 14 call sites in `src/` passes `ctx.chain.name` beside `ctx.wallet.address`, so nothing is wrong now. The gate simply cannot detect a regression of exactly the bug 24-26 fixed.

**Failure scenario:** A later edit on a BSC path writes one of these:
- `withNonceLock('eth', ctx.wallet.address, async () => { await ctx.wallet.sendTransaction(tx) })`;
- `withNonceLock(otherCtx.chain.name, ctx.wallet.address, ...)`, for example in a cross-chain helper.

What happens:
- `tsc` accepts it (both arguments are strings).
- The census marks the site `locked` (lexical, op at index 2), with the key tied. The gate passes.
- At runtime this op and that chain's settle or anti-rug op for the same wallet hold different locks. They are not serialized, so both can read the same pending nonce: one transaction replaces or rejects the other.
- The stuck mark is also keyed to the wrong chain. That is the AUD-TX-037 failure that 24-26's `behavior:` commit says can no longer happen.

**Fix:**
1. Extend the WR-24 tie to the chain argument. At each lock, re-express `arguments[0]` in the same scope as the signer:
   - when the key resolves to `X.wallet.address` (or `X.<signer>.address`), require the chain to resolve to `X.chain.name`;
   - when the signer is a parameter, carry the chain up the same reference chains as the key (as `tieWalk` already does for the key) and compare where the callers bind both;
   - otherwise mark the site `untied` with the reason "the lock's chain is not traceable to the signer's context".
2. Refuse a string-literal chain unless an allow-list entry names that site.
3. Add self-test cases, each failing first:
   - `caseWrongChainLiteral`: `withNonceLock('bsc', ctx.wallet.address, ...)` with `ctx: { chain, wallet }`;
   - `caseWrongChainCtx`: `withNonceLock(other.chain.name, ctx.wallet.address, ...)`;
   - a matching `ctx.chain.name` / `ctx.wallet.address` case that must stay tied.
4. Update the header's "Lock key" paragraph so it says both halves are checked.

---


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

### WR-58: The UUPS/upgrade check scans only the implementation; an EIP-1967 proxy that carries its own upgrade function with the owner outside the admin slot passes

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-01

**File:** `src/utils/honeypot/bytecodeScan.ts:254-256`, `:280-283`

**Issue:** For `kind === 'eip1967'`, the gate looks for an upgrade capability in only two places:
- the admin slot (`proxy-upgrade-admin`);
- the implementation's PUSH4 operands, for `upgradeTo` and `upgradeToAndCall` (`proxy-upgradeable-uups`).

The proxy's own operands are computed (`setterHits(code)`) but are never checked against `UUPS_UPGRADE_SELECTORS`. Many custom and "owned" upgradeability proxies keep the implementation in the EIP-1967 slot but the owner in their own storage (for example slot 0, or an `Ownable` slot). Their own dispatcher exposes `upgradeTo(address)`. Such a proxy has a zero admin slot and an implementation with no upgrade selector, so it passes as immutable, although its owner can swap the implementation after the buy. That is the case D-256 and D-569 refuse.

**Fix:** Check the upgrade selectors against both codes, and treat any other upgrade entry point in the proxy's own dispatcher the same way:

```ts
if (kind === 'eip1967') {
    const ownOps = push4Operands(code);
    const implOps = push4Operands(implCode);
    if (UUPS_UPGRADE_SELECTORS.some((s) => ownOps.has(s) || implOps.has(s))) markers.push('proxy-upgradeable-uups');
}
```

The known-runtime check proposed in CR-01 covers this too.

### WR-59: A dust V2 pair still hides a token's real pool from a Telegram alpha drop, and the address is then marked processed for good (the V2 sibling of round-1 WR-05)

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-02

**File:** `src/alphaDrop.ts:46-58`; outcome at `src/bot.ts:2179`, `src/bot.ts:2344-2347`; `src/telegramListener.ts:254`

**Issue:** The AUD-BUY-052 fix made the V3 loop `continue` past a pool below the minimum. The V2 branch still returns on the first DEX that has any pair:

```ts
const outcome = await handleNewPairForChain(...); return outcome === 'evaluated' ? 'routed' : 'skipped-transient';
```

On ETH the DEX order is `uniswap-v2`, `sushiswap-v2`, `uniswap-v3` (chainRegistry `:222-234`).

Failure scenario:
1. Anyone creates a Uniswap V2 WETH pair for the token with dust liquidity.
2. The alpha drop routes to it. The V2 handler's `isLiquiditySufficientForChain` refuses (under 1 ETH of reserve), and the handler returns `'evaluated'`.
3. `handleAlphaDropForChain` answers `'routed'`, and the Telegram listener marks `eth:<token>` processed.
4. The token's real pool on Uniswap V3 or SushiSwap is never checked, and no later message for that address is routed.

This is the same griefing route WR-05 named ("anyone can use this to keep the bot off a token's alpha drop"), moved to V2.

**Fix:** Judge each V2 pair's depth before routing, as the V3 loop does with `v3LiquidityGate`: a cheap reserve read, recorded and skipped when below the minimum. Return `'routed'` only for the first candidate that passes, and `'no-pair'` only after every V2 and V3 candidate failed. Alternatively, have the handler report a liquidity refusal as a distinct outcome that the router treats as "try the next candidate".

### WR-60: AUD-BUY-056 is incomplete: refusals inside the lock (risk re-check, unresolved intent, Stop or pause at signing) and the entry-affordability refusal still return `'evaluated'`, so the alpha address is marked processed

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-03

**File:** `src/bot.ts:453`, `:458`, `:463-464` (in-lock refusals), `src/bot.ts:4940-4953` (`settleSnipeAfterError` returns on a `BuySkipError`), `src/bot.ts:2179` and `:2568` (`?? 'evaluated'`), `src/bot.ts:2409-2411` and `:2825-2827` (affordability); `src/alphaDrop.ts:57`, `:82`; `src/telegramListener.ts:254`

**Issue:** D-382 defines `'skipped-transient'` as "a held D-13 claim or any risk-gate refusal". Only the two pre-await refusals return it: the claim (`:2176`) and `reserveRiskBudget` (`:2219`). The same kinds of refusal made later return `undefined`, which the wrapper turns into `'evaluated'`:
- `buy.skip.risk`: the in-lock `canSnipe` re-check, a risk-gate refusal by definition;
- `buy.skip.intent-unresolved`: another buy of the token is in flight, which is the claim's own case carried into the database;
- `buy.skip.chain-stopped-at-sign`. telegramListener's own comment (`:191-193`) says a drop on a stopped chain must stay routable after Start.
- `buy.skip.paused-at-sign` and `buy.skip.shutting-down`;
- an `enforceEntryExitAffordability` refusal, which depends on the wallet balance and the base fee, the bot's own passing state.

Failure scenario: two alpha drops arrive close together. The second waits for the wallet lock while the first buys, and the in-lock re-check refuses it on the open-position cap or the cooldown. Its address is marked processed on that chain, and it is never routed again, even after the cap frees up.

**Fix:** Carry the outcome out of the in-lock refusals. `settleSnipeAfterError` can return `'skipped-transient'` for a `BuySkipError` whose `op` is `buy.skip.risk`, `buy.skip.intent-unresolved`, `buy.skip.chain-stopped-at-sign`, `buy.skip.paused-at-sign` or `buy.skip.shutting-down` with nothing signed. Return `'skipped-transient'` from the affordability refusal as well, then propagate it through `snipeNewPair`/`snipeNewV3Pool`. Update the AUD-BUY-056 claim to cover the in-lock case.

### WR-61: Snipes ignore the anti-rug circuit breaker: a chain whose anti-rug exits are suppressed keeps buying new positions

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-04

**File:** `src/bot.ts:821-826` (`refuseIfStoppedOrPaused`), `src/bot.ts:2214` and `:2602` (`reserveRiskBudget`), `src/bot.ts:463` (in-lock `canSnipe`); `src/riskManager.ts:354` onward (no breaker check); compare `src/bot.ts:725-727` and `:782` (the deliberate buy checks it); `src/anti-rug/exitTrigger.ts:286-296`

**Issue:** When a chain's anti-rug circuit breaker trips, every anti-rug exit on that chain is suppressed (`exitTrigger.ts:286`: `antirug.cb-tripped.exit-suppressed`) until the operator resets it. D-26 lists "the circuit breaker and the pause" among "the bot's buy guards", and the deliberate buy refuses on a tripped breaker at confirmation, at signing and per attempt. The snipe path never reads `isCircuitBreakerTripped`:
- not at the claim;
- not in `canSnipe` or `reserveRiskBudget`;
- not in `refuseIfStoppedOrPaused`, whether in the lock or per attempt (the 24-25 per-attempt gate added Stop, pause and shutdown only).

Failure scenario: the breaker trips after 3 rug detections in an hour, during a wave of rugs on the chain or a false-positive storm. The bot keeps sniping new launches on that chain. Every position bought from then on has no anti-rug exit until someone resets the breaker by hand.

**Fix:** Refuse snipes on a tripped breaker wherever pause is refused. Add the check to `refuseIfStoppedOrPaused` (op `buy.skip.breaker-at-sign`), which covers the lock and every attempt, and to the pre-await gate (as `'skipped-transient'`, WR-03):

```ts
if (isCircuitBreakerTripped(ctx.chain.name)) throw new BuySkipError('buy.skip.breaker-at-sign', `the anti-rug circuit breaker of ${ctx.chain.name} is tripped ${when}`);
```

If snipes are meant to keep running on a tripped breaker, that is a capital-safety ruling for the operator; record it as a decision.

### WR-62: The deliberate public leg checks Stop, pause, breaker and risk before several awaits, not right before it signs (AUD-BUY-044's TOCTOU window)

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-05

**File:** `src/bot.ts:1889` (check), `:1893` (`await publicFeeOverrides`), `:1897` and `:1900` (`await populateTransaction`), `:1902` (sign), `:1905` (broadcast)

**Issue:** D-357 put the snipe's refusal "after the builder's await, the last point the bot controls before the strategy signs". The deliberate public leg runs `refuseDeliberateAtSign` first and then awaits:
- `publicFeeOverrides`: fee data and block reads, each bounded only by `RPC_TIMEOUT_MS` (15 s);
- the contract's `populateTransaction`;
- `wallet.populateTransaction`, which reads the nonce when none is pinned, and the chain id.

Failure scenario: a slow RPC answer to the fee read. The operator presses Pause or Stop, or the breaker trips, inside that window. The public buy of the full deliberate amount is still signed and broadcast. This is the round-1 CR-03 harm with a smaller, but still real, window.

**Fix:** Move the check (or a second, synchronous copy of it) to directly before `ctx.wallet.signTransaction(...)`, after the last await. That covers the shutdown, Stop, pause, breaker and authorization; keeping the async risk guards before is acceptable if they cannot be made synchronous:

```ts
const pop = await ctx.wallet.populateTransaction(unsigned);
delete pop.from;
refuseDeliberateAtSign(ctx, targetToken, amountInWei, authorization, run.intentId); // last point before signing
const signedRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(pop));
```

### WR-63: A Stop whose save failed can never be saved: a second Stop answers "already stopped", and a crash or restart then resumes buying on that chain

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-06

**File:** `src/chainStop.ts:108-126` (line `:115`); `src/api/routes/chains.ts:145-151`

**Issue:** `markChainStopped` returns `{ changed: false, saved: true }` whenever the chain is already in the in-memory set. That includes the case where the earlier `insertChainStop` failed and returned `saved: false`. The route turns `changed: false` into `400 "Chain already stopped"`.

Failure scenario:
1. The operator presses Stop during a DB write fault and sees the warning "the stop could not be saved … a restart would start it again".
2. The operator presses Stop again to retry. The write is never attempted, and the answer is "already stopped".
3. The only way to persist the stop is Start followed by Stop, which re-enables buying in between.
4. If the process crashes or restarts meanwhile, the chain boots running. D-259 says the Stop "survives a crash or restart until Start".

**Fix:** Track unsaved stops and retry the write on a repeated Stop, reporting the real result:

```ts
const unsaved = new Set<string>();
// in markChainStopped:
if (stopped.has(chain)) {
    if (!unsaved.has(chain)) return { changed: false, saved: true };
    try { insertChainStop.run(chain, Date.now()); unsaved.delete(chain); return { changed: false, saved: true }; }
    catch (err) { return { changed: false, saved: false, error: String(err) }; }
}
// on a failed insert: unsaved.add(chain); on markChainStarted: unsaved.delete(chain)
```

The route should then answer `ok` with the save result (not 400) when `changed` is false but `saved` changed.

### WR-64: The deliberate buy's guard check runs outside its containment; a throw there now shuts the whole fully-started bot down

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-07

**File:** `src/bot.ts:3650` (`checkDeliberateBuyGuards` before the `try` at `:3651`), `src/bot.ts:4152-4155`, `src/bot.ts:3906-3910` (`failBootAfterResumeBegan`)

**Issue:** `runDeliberateBuy` promises that it "never throws into the start", but it calls `checkDeliberateBuyGuards` before its `try`. That function does synchronous database reads:
- `selectOpenBuyOfToken` and `selectUnresolvedIntents` (`deliberateHeldReason`);
- `isChainStopped`, which throws while the saved stops cannot be read (D-259). On a WebSocket chain with no event yet, this may be the first read of the process.
- `reserveRiskBudget`, `evaluateDeliberateBuyGuards` and `getPauseState`.

Since 24-25, `runDeliberateBuy` is awaited inside `bootFromResume`, so a throw reaches `failBootAfterResumeBegan`. That function sends "*BOT STOPPED* … positions are now UNMONITORED" and starts the controlled shutdown. A one-off database read error in an operator's deliberate-buy pre-check therefore stops the exit monitors and anti-rug of every held position.

**Fix:** Move the call inside the `try` and keep the `finally` release safe for a null verdict:

```ts
let verdict: DeliberateBuyGuardVerdict | null = null;
try {
    verdict = checkDeliberateBuyGuards(ctx, instruction);
    ...
} catch (err) { ... escalate(...) } finally { releaseDeliberateHold(verdict); io.close?.(); }
```

### WR-65: A dashboard port conflict is found only after positions are armed and DEX listeners are live, and it then shuts the bot down through the uncaught-exception backstop (the operator's current `.env` collides)

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID WR-08

**File:** `src/bot.ts:4020-4026` (DEX listeners start), `src/bot.ts:4118-4121` (`startApiServer`), `src/bot.ts:6084-6101`; `src/api/server.ts:214` (`server.listen` with no `'error'` listener on the server or the WebSocket server)

**Issue:** 24-25 moved the DEX listeners before the API server (AUD-BUY-050). `startApiServer` calls `server.listen(port, host, cb)` and returns at once. An `EADDRINUSE` arrives later as an `'error'` event. Neither the HTTP server nor the `ws` server re-emitting it has a listener, so it becomes an uncaught exception. `onUncaughtException` then sends BOT STOPPED and runs the controlled shutdown.

The 24-30 SUMMARY records that Docker Desktop holds 127.0.0.1:8080 and the `.env` has `DASHBOARD_PORT=8080`. With that setup, every start goes through these steps:
1. reconciles the intents;
2. resumes and arms every position;
3. starts sniping;
4. then exits 1.

Each restart repeats the same sequence. Positions are monitored only during the few seconds of each boot, and a snipe signed in that window is drained for at most 0.75 × `SIGINT_GRACE_MS`. Preflight does not check the port.

**Fix:**
- Bind the dashboard port before the reconciliation, or treat a listen failure as a boot refusal raised before any position is resumed: `await` a promise that resolves on `'listening'` and rejects on `'error'`.
- Add a persistent `server.on('error', …)` and `wss.on('error', …)` that escalate instead of crashing.
- Have preflight check that the port is free.

### WR-66: The partial take-profit's fail-closed attempt recorder throws a takeover-tagged record into the anti-rug taker, so the anti-rug sell sends nothing (T-24-11213 sibling)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-01

**File:** `src/exitEngine.ts:3896` (`if (this.opts.failClosed && a.cancel !== true) throw err;`), `:4743` (`failClosed: true`), `:4755` (`onSigned: pRec.onSigned`); bridges: `src/utils/mevStrategies/bloxroute.ts:60-64` (cancelOnSigned forwards takeover records unguarded), `src/utils/mevStrategies/passthrough.ts:~285` (settle onSigned bridge), `src/utils/txSettle.ts:569-574` ("a throw reaches the taker, which then sends nothing")
**Issue:** a partial sell is a lender on passthrough chains (its public send settles under the lock) and through the bloXroute nonce cancel (d030327b). In both cases a D-57 taker's hash reaches the partial's `pRec.onSigned` tagged `takeover`. `record()` exempts only `cancel` records from fail-closed, so a takeover record whose exit_attempts write fails is rethrown. Through `recordSigned` that throw stops the taker before its send. D-122 says the opposite: a protective sell goes out even when its record cannot be written. Here a take-profit's fail-closed rule cancels another position's anti-rug sell. Only `cancel` is exempt, not `takeover`.
**Failure scenario:** on BSC, during a SQLite write fault (disk full, or a locked database: the fault class 24-10 designs intent positions for), a partial sell of token A is settling or cancelling. Token B's anti-rug exit is lent the nonce. A's recorder throws on B's takeover record, and B's anti-rug sell is not sent. B ends with exit-error.
**Fix:** a takeover-tagged record is not the partial's sale. Never fail closed on it: `if (this.opts.failClosed && a.cancel !== true && !a.takeover) throw err;`. Apply the same rule in the T-24-11213 fix: every lender hook treats `takeover` records as data only and runs no budget, `beforeSend`, `markSigned` or `markSellSigned`. Also check the buy-intent hook in src/bot.ts (another slice) for the same throw.

### WR-67: decideExitAttempt identifies only the row's first nonce, so a full-sell row that stepped aside to a new nonce is resolved not-landed from the other op's transaction (T-24-11711 class)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-02

**File:** `src/exitEngine.ts:4107-4140` (all decisions keyed on `row.nonce`), `:3856-3890` (later hashes appended at their own nonce; the row nonce never changes), `src/utils/db.ts:1293-1302`; step-aside: `src/utils/mevStrategies/reconciliation.ts:1309-1320`, `:1599-1612`
**Issue:** after a step-aside, the routine escalation re-reads the nonce and signs its next attempt at `latest`. When the priority op consumed N, that is N+1. The recorder appends that hash to the same row, whose `nonce` stays N. `decideExitAttempt` then:
- reads own receipts (attempt 2's is not visible yet);
- sees `latest > row.nonce`;
- scans for nonce **N**;
- finds the priority op's transaction (not a known hash);
- resolves `not-landed` ('nonce-used-by-other').

It never looks at the own hash at N+1, which may have landed. D-599 forbids exactly this ("nothing is decided from a missing receipt alone"). The `window-passed` branch and the `selectOtherExitAttemptsOnChain` check (`other.nonce === row.nonce`) have the same single-nonce blind spot.
**Failure scenario:** a routine exit's attempt 1 at N steps aside for token B's anti-rug sell, which consumes N. Attempt 2 lands at N+1, but the node's receipt lags. The guard reads landed-not-ours, so the outcome is private-inconclusive. The balance is at dust, so `teardownGenuineClose` runs, and that writes no sell row. The watch then resolves the attempt `not-landed` from B's transaction at N. The sale is never recorded. The buy row reads sold with no proceeds, and getPnL and the daily realized loss overstate the loss.
**Fix:** decide per own nonce. Group own hashes by nonce, and give the highest own nonce the deciding role. Resolve `not-landed` only when every nonce that carries an own hash is consumed by an identified transaction that is none of the row's hashes. If any own nonce is unused, or its transaction is ours with no receipt, leave the row open. Run the scan once per such nonce (cursor key `id:nonce`).

### WR-68: An attempt whose created_block fell back to 0 is scanned from genesis, so it never resolves and blocks the position's partial take-profits for good

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-03

**File:** `src/exitEngine.ts:3786-3793` (`attemptCreatedBlock` returns 0 on a failed read, "never blocks a sell"), `:4137`; `src/utils/walletNonceScan.ts:29-30` (`start = cursor ?? max(0, fromBlock)`, 64 blocks per call); partial gate `src/exitEngine.ts:4644`
**Issue:** D-599 made the nonce-identity scan the only way to resolve an attempt whose nonce is used and whose receipt is not visible. The scan starts at `row.created_block` and reads 64 blocks per block-time tick. When `getBlockNumber` failed while the attempt was being recorded (one RPC timeout), created_block is 0. The scan then starts at genesis: about 21M blocks on ETH, at 64 blocks per 12 s, so it effectively never finishes. The cursor is in memory, so a restart starts again at 0. The attempt stays open for good, `hasUnresolvedExitAttempt` blocks every partial take-profit of the position, and after 2 × depth blocks a false "check the wallet by hand" alert goes out. The `0` fallback was harmless before D-599. Now it is a permanent block.
**Fix:** never scan from 0. Either record created_block as nullable and, when it is unknown, start at `head - MAX_SCAN_BLOCKS` (the bound txSettle's consumed-nonce scan already uses), or locate the block by binary search on `eth_getTransactionCount(wallet, blockTag)`. That finds the block where the wallet's nonce passed N in O(log head) calls, independent of created_block, and also speeds up the post-restart catch-up for old attempts.

### WR-69: The public fallback's takeover approvals still skip reset-first, and a lost race re-uses a stale allowance (AUD-EXIT-041/WR-16 sibling sites)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-04

**File:** `src/exitEngine.ts:1361-1366` (V2), `:1552-1557` (V3); stale allowance `:1356`/`:1375`, `:1549`/`:1559`; `src/utils/privateApproval.ts:136-139`
**Issue:**
- **No reset-first on the lent nonce:** 89ffec25 added reset-first only inside `approvePrivatelyLocked`. Both fallback approval wraps send `approve(router, heldBalance)` straight onto a lent nonce (`sendAsTakeover(..., buildApprove, ...)`), and the reset-first logic below them runs only on the non-takeover path. For a USDT-pattern token with a short non-zero allowance, the takeover approval reverts on chain. That burns the lent nonce, the stuck transaction is cancelled for nothing, and the anti-rug fallback swap then has no allowance.
- **Stale allowance after a lost race:** when `latest > grant.nonce`, both `sendAsTakeover` (returns null) and `approvePrivatelyLocked` (falls through) keep deciding on an allowance read **before** the lender mined (`currentAllowance` read outside the lock at :1356/:1549, `opts.currentAllowance` in privateApproval). A lender that changed this token's allowance (approve-at-buy after a deliberate buy of the held token) makes the reset decision wrong.

**Failure scenario:** a token that needs a reset, with a 1-unit leftover allowance (the AUD-EXIT-039 RED setup), and the balance grew (reflection). An anti-rug exit's private sell misses. Its fallback approval acquisition is lent a settling routine nonce, `approve(router, held)` reverts on the lent nonce, and the fallback swap fails estimation. The anti-rug exit ends exit-error.
**Fix:** route both fallback approvals through one helper that does what `approvePrivatelyLocked`'s takeover branch does. Run `needsResetCheck` plus `directApprovalEstimate` first. On a revert or a failed estimate, the lent nonce carries `approve(router, 0)` and `approve(router, held)` follows on the next nonce. After any lost race, re-read the allowance inside the lock before deciding.

### WR-70: An upgraded fallback whose anti-rug rebuild has no floor releases the wallet lock with its own sell still pending (widened by 10c6d854)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-05

**File:** `src/exitEngine.ts:1455-1463` (V2 `rebuildAntiRug` throws `no usable floor`), `:1629-1637` (V3), `:747-748`, `:782-794` (`sendDueTakeover` catches only `TakeoverLostRaceError`); `src/utils/txSettle.ts:283`, `:663-674`
**Issue:** when a routine exit's fallback sell is settling and an anti-rug exit of the token upgrades it, `settleUnderLock` returns `antirug-takeover-due` with the nonce **still pending**, and clears the wallet's stuck mark (txSettle.ts:667-671). The caller is meant to take the nonce over in the same acquisition. If `rebuild()` throws, the error leaves `settleExitSend` → the swap body → `withNonceLock`, which releases the lock while our routine sell can still land. That breaks the settle contract ("the lock is never released while it can land"). Before 24-27 the V2 rebuild threw only when `getAmountsOut` reverted. Since 10c6d854 it also throws when the quote is 0 or the floor rounds to 0. That is the drained-pool case, and an upgrade always means a rug is under way, so the two are correlated.
**Failure scenario:** a stop-loss fallback sell at nonce N is settling. A rug fires, and the anti-rug exit upgrades it. The pool is drained, so the requote is 0 and the rebuild throws. The lock is released with N pending and the stuck mark cleared. The anti-rug handoff (or any op) then signs at `latest` = N and races our own stuck sell, and the exit is counted as exit-error.
**Fix:** a rebuild with no usable floor must not end the settle. Catch it in `sendDueTakeover` and go back to settling the existing transaction under the lock: call `settleUnderLock` again on `sent` without the upgrade signal, so no further takeover-due. The routine floor stays, which is valid and never 0. Only then return or throw.

### WR-71: The chain-truth recorder skips 24-27's close rules (the partial dust close and the in-memory pending close)

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-06

**File:** `src/exitEngine.ts:3981-4003` (partial branch), `:4005-4054` (full branch)
**Issue:**
- **Partial branch:** `recordAttemptFromChain` writes the partial_sell row and the tiers, but never re-reads the balance. A partial that sold the whole remainder (the clamp at :4652) and is recorded from chain truth (an inconclusive run, a restart) leaves the position `pending` and monitored. That is WR-15's harm, which 98d12abc fixed only on the live path (:4830-4851).
- **Full branch, closed but not yet at depth:** the buy row is set `sold` and a finality re-check starts, but none of `beginPendingClose` runs (AUD-EXIT-043, b2ae8ab2). The poll interval, the anti-rug registration, the liveExitStates entry, the routine pause and the decimals cache all stay live for a sold position until the depth. A poll trigger in that window runs `executeFullSell`. Its zero-balance branch calls `teardownGenuineClose`, which deletes exit_state before the depth, defeating AUD-EXIT-020.

**Fix:**
- Partial branch: after `recordLandedExitSell`, re-read the balance. At or below dust, call `beginPendingClose` and delete exit_state in the re-check's `final` handler, as the live path does.
- Full branch, not yet final: call `beginPendingClose(ctx, tokenAddress, ref)` before `startInclusionRecheck`.

### WR-72: The anti-rug give-up bound covers one anti-rug ladder, but an upgrade dispatch waits for the in-flight exit and then runs its own handoff ladder

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID WR-07

**File:** `src/anti-rug/exitTrigger.ts:83-87`, `:336-344`; `src/exitEngine.ts:928-939`, `:2780-2786`, `:2867-2896`; `src/utils/exitManager.ts:102-107`
**Issue:** `exitGiveUpMs(ctx, 'anti-rug')` is `exitLadderBudgetMs(ctx, 1)`. When the anti-rug exit finds a routine exit holding the sell lock (D-03), its dispatch waits through:
1. the rest of the in-flight run: its guard (CR-01) and its fallback approval and swap settles;
2. then, when no anti-rug-settings attempt was made, a full anti-rug `fullSellLocked` for the handoff, which is itself up to one whole ladder.

The upgrade can arrive during the in-flight exit's guard or fallback. `adoptUpgrade` and `adoptFallbackUpgrade` never call `markAntiRugAttempt`, so the handoff always sells then. So the wait can exceed the bound. On abort the release reads `upgrade-cancelled`, or the handoff's acquisitions are refused NONCE_LOCK_ABORTED after it signed. The dispatch records `exit-fired-failure` toward the circuit breaker (`incrementCircuitBreaker`), and three such failures in the window disable every anti-rug exit on the chain.
**Fix:** size the upgrade path separately. When `requestAntiRugUpgrade` returns a promise, give the dispatch the in-flight run's remaining bound plus one anti-rug ladder: the in-flight exit's own `exitGiveUpMs` for its reason, plus `exitGiveUpMs(ctx, 'anti-rug')`. Alternatively, start the anti-rug watchdog clock when the handoff begins. Also mark `markAntiRugAttempt` when a promoted fallback is actually sent with anti-rug settings.

### WR-73: A taker hash that never reached the network keeps the lender's D-05 ladder off for the rest of the settle (WR-25's harm on the bloXroute and public takers)

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-01

**File:** `src/utils/txSettle.ts:387-393` (takerMayStillLand), `:569-574` (recordSigned), `:691`; `src/utils/mevStrategies/bloxroute.ts:293-314`; `src/utils/mevStrategies/passthrough.ts:231-244`
**Issue:** AUD-TX-040 lets a Flashbots taker hash expire at its `lastTargetBlock`. Every other taker hash is recorded without one, and `takerMayStillLand()` returns true for the rest of the settle as soon as one such entry exists (389). Two taker paths record a hash that is never sent:
- **bloXroute:** `tk.recordSigned` runs at 297, before the pre-relay simulation `provider.call` (306-314). A takeover sell that reverts in simulation (common during a rug: the token blocks sells or the pool is drained) throws after its hash is already in the lender's `takeoverHashes`. A `bloXroute error:` relay rejection (364-367) does the same.
- **passthrough:** a broadcast the node refuses outright (`INSUFFICIENT_FUNDS` for an anti-rug bid at the anti-rug ceiling on a thin wallet, `REPLACEMENT_UNDERPRICED`) throws at 244 after `recordSigned` at 234.

The grant comes back unsettled (`unused`), and from then on `tryReplace` never runs. That is the only place that marks the wallet stuck and sends `[WALLET STUCK]`.
**Failure scenario:** On BSC a public fallback sell of token A is settling. An anti-rug sell of token B takes the nonce over through bloXroute. Its simulation reverts because B is now unsellable, and the grant returns `unused` with a dead hash recorded. Gas then rises above A's bid. A's sell is never replaced and never marked stuck, and no alert is sent. The BSC wallet lock is held until A's transaction mines by itself, every routine op times out, and health shows no stuck wallet.
**Fix:** Make the taker report a hash that never reached the network. For example, give `TakeoverPayload` a `withdrawSigned(hash)` that the strategies call on every throw before their send (bloXroute simulate and relay rejection, passthrough non-ambiguous broadcast error, Flashbots simulate). It removes the entry from `takeoverHashes`. In bloXroute, also move `recordSigned` after the simulation, as passthrough does. Optionally drop every entry with no receipt and no pool presence (`getTransaction(hash) === null` for public takers) when the grant returns `unused`.

### WR-74: A lost takeover race that surfaces as a broadcast or simulation refusal fails the anti-rug sell instead of re-signing it on the next nonce (late-lender family, D-411)

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-02

**File:** `src/utils/mevStrategies/passthrough.ts:241-244` (with `broadcastMayHaveLanded` at 49-53); `src/utils/mevStrategies/flashbots.ts:482-499`; `src/utils/mevStrategies/bloxroute.ts:349-367`
**Issue:** Each taker checks for a lost race only before signing (`a.nonce > tk.nonce`) and after a successful send (settle `lost-race`, `raceUntilCannotLand`, `decideTakeover`). If the lender mines between the helper's `freshNonce` and the send, the send itself is refused:
- passthrough: the node answers "nonce too low" (`NONCE_EXPIRED`), which `broadcastMayHaveLanded` classes as a refusal, and the code rethrows (244);
- Flashbots: `eth_callBundle` rejects the nonce, and the simulation error is rethrown (493-498);
- bloXroute: the relay rejects it with `bloXroute error:`.

The throw propagates out of `sendAsTakeover` or `escalatePrivateSell` with nothing sold. D-57/D-58 say the taker "must still sell, on the next nonce" (types.ts:111-112). D-58 (b) makes the lender mining moments later the common case.
**Failure scenario:** On BSC the anti-rug public fallback takes over a settling exit approval through `sendAsTakeover` (passthrough on the public route). The helper reads nonce N. Simulation and signing take about 400 ms, during which the approval mines. `broadcastTransaction` answers "nonce too low" and the code throws. The public fallback, the exit's last resort, fails for this poll, and the position stays held until the next poll.
**Fix:** In each taker's send-error path, when `tk !== null`, re-check chain truth before rethrowing: `freshNonce(provider, wallet) > tk.nonce` plus a receipt for one of `tk.priorHashes` means `tk.settle({status:'lost-race'})`. Then either honour `stopOnLostRace` or re-sign on the fresh nonce with `previousBid: undefined`, exactly as the post-send lost-race branches already do. Add one real-path test per route with the lender mined between the nonce read and the send.

### WR-75: T-24-11213 sibling: `recordSigned` passes any lender write-ahead failure to the taker, and a take-profit's fail-closed recorder throws on takeover-tagged records

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-03

**File:** `src/utils/txSettle.ts:569-573`; `src/utils/mevStrategies/bloxroute.ts:63-67`; `src/utils/mevStrategies/passthrough.ts:283`; `src/exitEngine.ts:3856-3896` (ExitAttemptRecorder.record), `:4743` (`failClosed: true`), `:4755`; `src/bot.ts:487-499`
**Issue:** `payloadFor().recordSigned` calls the lender's `opts.onSigned` with no catch, so "a throw reaches the taker, which then sends nothing". Besides the known budget check (T-24-11213), two lender callbacks on the taker's path throw for reasons unrelated to the taker:
- `ExitAttemptRecorder.record` rethrows any DB error when `opts.failClosed && a.cancel !== true` (3896). The partial take-profit recorder is `failClosed: true` (4743), and `record` exempts only cancels, not `a.takeover`. A take-profit's policy ("a write that fails sends nothing; a take-profit is not a protective sell") is applied to someone else's protective sell. Reachable on BSC: a partial sell through bloXroute whose relayed attempt is cancelled (D-426) is a lendable `'sell'`-leg settle, and `cancelOnSigned` forwards the takeover tag to `pRec.onSigned` without a catch (64-66).
- Buy intents: `appendIntentHash.run` (bot.ts:488) under `SQLITE_BUSY` or a full disk.
**Failure scenario:** A take-profit on BSC misses its private window, and its nonce cancel is settling. A rug fires on another token, and its anti-rug sell takes the cancel's nonce over. The partial attempt row's append fails (database busy). `record` rethrows because of `failClosed`, so the anti-rug sell sends nothing and its grant passes on unsettled.
**Fix:** In `ExitAttemptRecorder.record`, never rethrow for `a.takeover` (log and alert as for a protective sell). A takeover tag records another op's transaction, so the lender's fail-closed policy must not apply. 24-31 can fix this together with T-24-11213 by making every lender hook treat a takeover-tagged record as best-effort: catch in `cancelOnSigned` and in `payloadFor().recordSigned`, log `tx.takeover.record-failed` and alert, then let the taker send. The taker's own exit attempt row already records its hash before the send, so the hash is not lost.

### WR-76: The bloXroute nonce cancel ignores the exit's anti-rug upgrade: an upgraded routine sell stuck behind its own cancel at the routine ceiling has no takeover path (AC-40, D-58 (b))

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-04

**File:** `src/utils/mevStrategies/bloxroute.ts:437, 444-458, 512-513`; `src/utils/txSettle.ts:308, 335, 662-675`
**Issue:** `settleOpenNonce` settles the cancel on `broadcast.leg` as it was when the send began (`'sell'` for a routine private exit). It passes no `antiRugUpgraded`, although the handle carries `upgradeRequested` (types.ts:83). The `antirug-takeover-due` case is coded as a programming error (512-513). An anti-rug exit of the same token upgrades the run by `ticket.promote()`, not as a separate queued waiter. As a result:
- `eligibleWaiter()` finds nothing;
- `upgraded()` is false;
- the cancel keeps the routine `sell` total ceiling (`gasPriceCeiling(chain, 'sell')`).

If that ceiling blocks the cancel, the settle sits in D-05 (stuck mark, alert) with no route to the anti-rug ceiling or a takeover. `settleExitSend` passes the upgrade signal for exactly this case (exitEngine.ts:724-726); the cancel path does not.
**Failure scenario:** A routine private sell on BSC escalates until its bid is clamped at `BSC_MAX_GAS_PRICE_GWEI`, then ends ceiling-hit, and the cancel is needed. Its replacement needs 12.5% above the ceiling, so it is blocked, the wallet is marked stuck and the relayed sell is dropped by the relay. The token then rugs, and its anti-rug exit upgrades this run. The exit cannot sign anything until the cancel's nonce settles, which never happens while gas stays at the ceiling.
**Fix:** When `broadcast.sellEscalation` is set, pass `antiRugUpgraded` to the cancel's settle, built from `broadcast.upgradeRequested` and a wait. On `antirug-takeover-due`, re-price the cancel itself (or the sell) on the `'antirug-sell'` leg over the last bid instead of throwing. At the least, re-read the leg each check (`upgradeRequested?.() ? 'antirug-sell' : leg`) so the anti-rug ceiling applies once the run is upgraded.

### WR-77: The takeover payload's `previousBid` is the lender's bid only, so the next taker of a nonce bids no valid replacement over an earlier taker's still-live transaction

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-05

**File:** `src/utils/txSettle.ts:552-578` (payloadFor: `previousBid: lastBid`), `:681-686`; `src/utils/nonceAuthority.ts:770-774` (an unsettled grant passes on with the same payload)
**Issue:** IN-24's fix made `hashes` a live getter, but `previousBid` is still a snapshot of the lender's own `lastBid`. A bloXroute taker left unsettled after its confirm window (AUD-TX-050), or a public taker, has a transaction at that nonce bid at least 12.5% over `lastBid`, and it can still land. The next taker (the grant passed straight on, or lent again after `unused`) prices `replacementBid(previousBid = lender's lastBid, …)`, which is about the same bid as the first taker's. That is no valid replacement of the live taker transaction: a node or validator pool refuses it as underpriced, or keeps the first one.
**Failure scenario:** On BSC an Emergency Sell All sell takes a settling buy's nonce over through bloXroute, misses its window and returns the grant unsettled. An anti-rug sell of another token is the next eligible waiter. It bids `bumped(buy's gasPrice)`, the same price as the relayed ESA sell. Its bloXroute relay call is refused, or it lands nowhere. Its public `sendAsTakeover` gets "replacement underpriced" if the first taker's transaction reached the public pool. The anti-rug sell fails at that nonce.
**Fix:** Pass the taker's bid to `recordSigned` (`info.bid`), keep it with the takeover hash, and make `previousBid` a getter: the field-by-field `higherBid` of `lastBid` and the bid of every taker hash that may still land (the same rule as `takerMayStillLand`).

### WR-78: bloXroute takeover retries at the lent nonce ignore the attempt's own previous bid, and since AUD-EXIT-035's per-attempt rebuild a retry is a different transaction at the same price, so it is no valid replacement

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-06

**File:** `src/utils/mevStrategies/bloxroute.ts:195-201, 220-252, 267-274, 277`; `src/utils/txManager.ts:131`
**Issue:** While a takeover grant is open, every attempt at the lent nonce is priced by `takeoverGasPrice(tk, …)`, which is `replacementBid(tk.previousBid, …)` over the lender's bid. `a.previousBid`, the taker's own first relayed takeover bid, is ignored. The AUD-TX-018 rule (every same-nonce retry bids at least 12.5% over the previous one) does not hold here.

Before 24-27 a sell kept its first build, so an equal-price retry produced the identical signed transaction (same hash), which was harmless. Since AUD-EXIT-035, `handle.rebuild = txBuilder` for every send (txManager.ts:131), and `attemptRequest` gives attempt ≥1 a new deadline. The retry is therefore a different hash at an equal or barely higher price, which validators refuse as a replacement. The helper then reconciles only this hash (reconciliation.ts:1509-1510). If the first takeover transaction mines, the result is `landed-not-ours` with a "failing loudly" alert, and the guard defers the fallback (the attempt row recovers the sale later from its first hash).
**Failure scenario:** An Emergency Sell All on BSC (budget of 2 attempts) takes over a settling approval. Attempt 0 bids `bumped(lender)` and misses its window. Attempt 1 bids `max(market + step, bumped(lender))`, which equals attempt 0's price when the lender's bump dominates, and signs a new deadline. The relay accepts the call, but the transaction can never replace attempt 0. If attempt 0 then mines, the escalation ends `landed-not-ours`.
**Fix:** In `signAndRelay`, when `tk !== null && a.previousBid`, price the takeover as `replacementBid(higherBid(tk.previousBid, a.previousBid), market, tk.ceilings, 'legacy', { takeover: true })`. Also give the helper's reconcile every hash signed at the nonce (not only the last), as the cancel's `priorHashes` already does.

### WR-79: The below-bump alert is awaited inside the wallet lock on the raw finality alert, before the bloXroute cancel and the exit's fallback (D-33, an AUD-TX-043/046 gap)

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-07

**File:** `src/utils/mevStrategies/reconciliation.ts:1497-1505`; also `:120-126` (enforceGasPriceCeiling), `:204-210` (latestFeeMarket), `:307-313` (exitL1FeeWei) with `alert: broadcast?.finality?.alert` from every strategy (bloxroute.ts:134-141, flashbots.ts:226-233, passthrough.ts:82-89)
**Issue:** AUD-TX-046 hands the helper `strategyHelperAlert`, which sends and never awaits, because "nothing that follows (a bloXroute cancel, the lock release) waits on the operator channel". The below-bump path still prefers the raw channel: `const sendAlert = broadcast?.finality?.alert ?? alert; await sendAlert(msg)`. `finality.alert` is `sendCtxAlert` (txManager.ts:135), which awaits `postTelegram`. That call has only an axios socket timeout and, on an HTTP 400, a second post (notifier.ts:97-120). The strategies' fee-read, ceiling and L1-fee refusals also await the same raw alert before they throw.
**Failure scenario:** On BSC a buy's retry is refused below-bump while Telegram is slow. The helper waits on the alert before it throws, and only then does `settleOpenNonce` sign the cancel D-426 requires. The relayed buy's nonce stays open, and an anti-rug op of the wallet stays queued for the duration of the Telegram call (twice if Telegram answers 400). The same applies to the exit's public fallback after a refused private sell.
**Fix:** Use the helper's `alert` (already wired to `finality.alert`, non-blocking) in the below-bump path: `await alert(msg)`, and drop the `?? alert` preference. Wrap the strategies' `opts.alert` the same way (pass `strategyHelperAlert(broadcast, log)` instead of `broadcast?.finality?.alert`), or make the three refusal helpers fire and forget.

### WR-80: The helper's failure alerts ("resubmit manually", "failing loudly") are sent before the bloXroute cancel finds that the relayed transaction actually landed (D-426: "reported as landed, not failed")

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-08

**File:** `src/utils/mevStrategies/reconciliation.ts:1175-1179, 1660-1665, 1668-1699` with `src/utils/mevStrategies/bloxroute.ts:393-397, 471-487`
**Issue:** `missedEnd` (ceiling-hit, budget-exhausted) and the landed-not-ours branch alert, then throw. Only after the throw does `settleOpenNonce` decide the open nonce. A relayed transaction that mines first, or an earlier relayed attempt at the same nonce (`lost-race` with status 1), is then returned as landed. For a buy, `missAlertByCaller` is unset, so the operator first receives "MEV bundle not included after N attempt(s) … Raise MEV_BUY_MAX_PRIORITY_FEE_GWEI … or resubmit manually", or "nonce … consumed by a different tx … failing loudly". The buy then lands and opens a position. Nothing retracts the first alert.
**Failure scenario:** A BSC snipe's last relayed attempt mines while the cancel is being priced. The operator reads "not included … resubmit manually" and runs `scripts/deliberate-buy.ts` for the same token. The real position already exists, and the guard of the hand-started buy is the only thing between this and a double buy.
**Fix:** In bloXroute, set `missAlertByCaller` on the handle for the helper call, or defer the helper's end-of-escalation alerts. Send the failure alert from `settleOpenNonce` only when the cancel settles `mined` or `nonce-consumed`, and send a "landed after all" note on `relayedLanded`. Alternatively, have `settleOpenNonce` run inside the helper before `missedEnd` alerts.

### WR-81: The settle's consumed-nonce scan classifies the consumer by transaction shape only: a cancel's own relayed transaction and an undecided taker transaction both fall through to `nonce-consumed`

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-09

**File:** `src/utils/txSettle.ts:638-654`, `:444-447`; `src/utils/mevStrategies/bloxroute.ts:439, 508-511`
**Issue:** When the scan finds the consumer, the branches test `taken`, then `prior`, then `found.ours`, where `ours` compares to/data/value with `sent`. Nothing tests whether `found.hash` is one of `hashes`. Two misattributions follow:
- **bloXroute cancel:** `sent` is the last relayed transaction's hash with the cancel's shape (to = wallet, data `0x`, value 0; bloxroute.ts:439). If that relayed buy or sell mines, the top-of-loop receipt read of `sent.hash` fails for one check, and the scan finds it, then `found.ours` is false and the outcome is `nonce-consumed` naming our own relayed transaction. The cancel logs "consumed by …, neither a relayed transaction nor the cancel" and the send ends with the helper's error. Only downstream chain-truth checks (holdWhileBuyCanLand, the exit guard) recover the landing.
- **Taker:** when `taken` matches but `takenOver` returns `undefined` (its `getTransaction` read failed), the code does not `continue`. It falls through to `found.ours` (false for an anti-rug sell) and returns `nonce-consumed` instead of `preempted-by-antirug`. The exit then takes the generic failure path (exit failure accounting) instead of `ExitPreemptedByAntiRug`. A buy reaches `landed-not-ours`, the outcome D-600 forbids.
**Fix:** Check membership first: `if (r && hashes.some(h => eq(h, found.hash)))` returns `mined`/`reverted` under that hash. When `taken && r` and `takenOver` returns undefined, `continue` (decide at the next check). `found` already carries the block's transaction, so `takenOver` can use the block transaction's to/data/value instead of a second `getTransaction` read.

### WR-82: A takeover that lands in the helper's reconcile window never settles its grant 'taken': the grant passes to the next priority waiter for a consumed nonce, which settles it 'lost-race' in the lender's name

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID WR-10

**File:** `src/utils/mevStrategies/bloxroute.ts:232-251`; `src/utils/mevStrategies/flashbots.ts:366-388`; `src/utils/mevStrategies/reconciliation.ts:1646-1652`; `src/utils/nonceAuthority.ts:757-779`; `src/utils/txSettle.ts:681-686`
**Issue:** The bloXroute and Flashbots takers settle `taken` only inside their own race windows (`decideTakeover`, `raceUntilCannotLand`). When the window ends `open`/`ended`, the attempt returns with `lenderHashes`. If the takeover transaction mines during the helper's following reconcile window, the helper returns it as `included` (1646-1652) and the grant is never settled. `finishTakerTurn` then treats it as unsettled (763) and grants it to the next eligible priority waiter (770-774). That waiter is told it holds a takeover of nonce N, which the first taker consumed. It finds `latest > N` and settles `lost-race`. The lender resumes through the settled path behind that waiter's run hold and logs `Nonce N came back from <first taker>: lost-race`, which says the lender's own transaction mined first when the taker's did. The lender's chain-truth loop does reach `preempted-by-antirug` afterwards, because the first taker's hash was recorded. Still, the grant result, the lender's log and the lock routing all attribute the taker's outcome wrongly, and correctness depends on every later taker handling a stale grant.
**Fix:** Settle the grant from the helper's outcome as well. The strategy can wrap `submitWithReconciliation`: when it returns a hash and `takeoverOpen !== null` with `tk.nonce` equal to the returned attempt's nonce, call `tk.settle({status:'taken', hash})`. Do the same in `settleOpenNonce`'s takeover skip when a takeover hash has a receipt. Alternatively, have `finishTakerTurn` check nothing and let the strategies always settle before their op returns.

### WR-83: An open gap short-circuits the coverage check: while a backfill keeps failing nothing re-subscribes or reports the live gap, and a backfill that throws outside its handled paths is never retried

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID WR-01

**File:** `src/anti-rug/detector.ts:1922-1938` (advanceCheckpointFromLive), `src/anti-rug/detector.ts:2033-2049`, `src/anti-rug/detector.ts:2156-2177`
**Issue:** `advanceCheckpointFromLive` returns on `cp.gap` before it reaches `rugLogsCovered` and `onRugLogsUncovered`. There are two consequences:
1. **No re-subscribe while HTTP is failing.** Suppose a reconnect's attach got no acknowledgement (subscribe refused or timed out, so `rugSub` is null) and the reconnect backfill then fails (an HTTP 429 or outage, so `backfillFailed` sets `gap = failed = true`). Every heartbeat then retries only the backfill. The rug-log subscription is never retried, although the WebSocket may be healthy, and no `[ANTI-RUG UNPROTECTED]` alert is sent. The only alert is the one-time `[ANTI-RUG BACKFILL FAILED]`, which says that missed blocks are owed. It does not say that live coverage is missing. During an HTTP outage, held positions therefore have no live coverage and no HTTP catch-up, even though a working socket could cover them. The same applies to the uncovered-heartbeat catch-up: a failure there opens the gap, and the re-subscribe loop stops.
2. **A throw is never retried.** `backfillSinceLastSeen`'s loop has only a `finally`. If `runBackfill` throws outside its two handled `try` blocks (for example `writeCheckpoint`/`persistedCheckpoint` on a SQLite error, `closeCompleteRugEvents`, or `getRegisteredPositions`), the rejection goes to the caller's `.catch` log, `cp.gap` stays true and `cp.failed` stays false. `advanceCheckpointFromLive` then returns on every heartbeat without retrying (`if (cp.failed)` is false). The checkpoint freezes until the next reconnect or registration. The initial `gap: true` state (WR-21 fix) behaves the same way if the first backfill throws.
**Fix:** Run the coverage check (alert once and queue the re-subscribe) before the gap branch, and keep only the checkpoint write behind the gap. In `backfillSinceLastSeen`, catch any `runBackfill` throw and route it through `backfillFailed(ctx, cp, null, null, err)`, so it is alerted and retried on the heartbeat.

### WR-84: `startChainAntiRugListener` sets `healthState = 'connected'` after its awaits, which overwrites a `disconnected` that arrived meanwhile and suppresses the [WS DISCONNECTED >60s] alert (the CR-13 scenario)

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID WR-02

**File:** `src/anti-rug/detector.ts:1249-1264`, `src/anti-rug/detector.ts:1277-1280`, `src/anti-rug/detector.ts:1695-1697`
**Issue:** The arm checks `owner.reconnecting` once, inside `serialize`, and then awaits `refreshRugLogSubscription`. If the owner is not reconnecting yet, the first socket is still CONNECTING, so `eth_subscribe` waits for the open, bounded at 15 s. During that wait the 24-24 first-open deadline (`#armFirstOpenDeadline`, a timer outside the queue) can fire. It emits `disconnected`, and anti-rug sets `healthState = 'reconnecting'` and arms the 60 s timer. When the subscribe then returns null (the provider was destroyed by `#startAttempt`), the arm continues: `subscribed` is true, so it sets `state.healthState = 'connected'` unconditionally (1277). Sixty seconds later the timer's guard `if (state.healthState === 'connected') return;` (1697) skips the `[WS DISCONNECTED >60s]` alert and the `disconnected` broadcast for the whole outage. Only the 3-failure alert remains. The arm also runs its backfill during the reconnect. Its gap stays open (good), but the work is wasted.
**Fix:** After the awaits, only set `healthState = 'connected'` if the owner is still up and not reconnecting (`owner && (owner.reconnecting || !owner.isUp())`). Otherwise leave the lifecycle state alone and skip the backfill (the reconnect runs it). Better still, make the 60 s timer test `state.inDisconnectWindow` instead of `healthState`.

### WR-85: The WR-23 fix covers a close before `#finishAttempt` but not a close during its re-attach: the stale `reconnected` is emitted after the new `disconnected` and clears anti-rug's disconnect window

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID WR-03

**File:** `src/utils/provider.ts:581-609` (#finishAttempt), `src/utils/provider.ts:502-514`, `src/utils/provider.ts:517-527`, `src/anti-rug/detector.ts:1750-1775`
**Issue:** `#finishAttempt` sets `#reconnecting = false` (599) and then awaits each subscriber's `attach`. The anti-rug attach awaits an `eth_subscribe` acknowledgement for up to 15 s. If the new socket closes during that await, the close handler sees `#reconnecting === false`. So the e91defea generation bump does not apply, and `#onDown` starts a new loop and emits `disconnected`. `#finishAttempt` then resumes: the remaining attaches pass the generation check (the generation is bumped only by the next `#startAttempt`), and it emits `reconnected` after the new `disconnected`. Anti-rug handles that stale `reconnected` by setting `inDisconnectWindow = false`, clearing the 60 s timer and setting `healthState = 'connected'` while the owner is reconnecting. The `[WS DISCONNECTED >60s]` alert of the new outage never fires. A later arm also synthesizes a second `disconnected`, because `inDisconnectWindow` is false.
**Fix:** In `#finishAttempt`, re-check after the attach loop and skip the `reconnected` emit (return `'retry'`) when `gen !== this.#generation || this.#reconnecting || ws.readyState !== OPEN`. Alternatively, bump the generation in the close handler whenever an attempt socket closes after opening while its `#finishAttempt` is still running (track a `#finishing` gen), so the stale attaches detach as `ws.attach.stale`.

### WR-86: A deferred arm (owner reconnecting at boot, the CR-13 path) never sets `wsArmed`, so the chain reports `starting` all session and masks `unprotected` and `disconnected`

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID WR-04

**File:** `src/anti-rug/detector.ts:1251-1265`, `src/anti-rug/detector.ts:1277-1278`, `src/anti-rug/detector.ts:1350-1352`, `src/anti-rug/detector.ts:1765`
**Issue:** `wsArmed = true` is set in one place only: after a non-deferred `serialize` in `startChainAntiRugListener`. When the resume arm finds the owner reconnecting (now the normal outcome of a stalled first socket, after the 24-24 Task 4 deadline), it returns early. The later `reconnected` handler sets `healthState = 'connected'` but not `wsArmed`. `antiRugHealth` then returns `'starting'` at line 1352 before any coverage check, and line 1351 also maps a later real `disconnected` to `'starting'`. A session whose open positions all came from the resume, with no new buy to re-arm the chain, therefore shows `starting` on the dashboard and in `/health`, even when the subscription is refused (`unprotected`) or the socket has been down for over 60 s. That is the D-44 "truthful state" defect. The Telegram alerts still fire, so the money path is not affected.
**Fix:** Set `state.wsArmed = true` in the deferred branch (the lifecycle is armed: the subscriber is registered, and the owner subscribes on reconnect), or in the `reconnected` handler.

### WR-87: Each new registration drops the live rug-log subscription before the node has acknowledged the replacement; a refused or slow `eth_subscribe` uncovers every position already held

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID WR-05

**File:** `src/anti-rug/detector.ts:1455-1479`, `src/anti-rug/detector.ts:1582-1595`
**Issue:** When the address set changes (every new buy, and every resume retry in `retryResumedRegistration`), `refreshRugLogSubscription` first calls `dropRugSubscription`. That stops the handle at once and sends `eth_unsubscribe`. Only then does it await the new `eth_subscribe` acknowledgement, for up to 15 s. Logs for the already-held positions that arrive during the wait are discarded. If the node refuses or never answers (`subscribeRugLogs` returns null), the chain is left with no subscription at all: the old one is gone and the new one does not exist. Recovery then waits for the next heartbeat (up to 30 s), which alerts `[ANTI-RUG UNPROTECTED]` and re-subscribes. In the meantime the positions are covered only by the heartbeat's HTTP catch-up, about 30 s late. A heartbeat that lands during a normal acknowledgement wait also sends a spurious `[ANTI-RUG UNPROTECTED]`, because `rugSub` is null.
**Fix:** Subscribe the new filter first, and drop the old subscription only after the acknowledgement. Overlapping deliveries are already safe: `sameLog` dedupes the evidence, and `claim()` keeps the action to one per event. If the new subscribe fails, keep the old one, which still covers every position except the new one, and let the heartbeat retry.

### WR-88: The fix for CR-17 set fixed minimums on the nonce-lock wait keys, derived from other keys' defaults, with no cross-key rule; even at the defaults the repo's own arithmetic gives a legitimate hold longer than the bound

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID WR-01

**File:** `src/utils/envNumber.ts:105-131` (`NONCE_LOCK_WAIT_MS` min 400000, `NONCE_LOCK_PRIORITY_WAIT_MS` min 120000) and `:1050-1081` (`GLOBAL_CROSS_KEY_RULES`, which has no lock-wait rule); the sizing source is `24-FIX-PROTOCOL.md:182-183`; the bound arithmetic is in `src/utils/exitBudget.ts:113-143` and `src/utils/mevStrategies/reconciliation.ts:939-941`

**Issue:**
- **What CR-17 asked for.** Lower bounds raised to the invariant each key's comment states, plus cross-key rules, so that boot and preflight refuse a wait shorter than the hold it waits behind.
- **What 24-23 did.** It raised the minimums to fixed numbers and added a cross-key rule only for `WATCHDOG_BUDGET_MS`. The two numbers come from the protocol's sizing, which assumes the defaults of other keys:
  - 384 s = 4 buy attempts × (3 target blocks × 12 s + 45 s confirm + 15 s RPC);
  - about 120 s for "one private attempt + public fallback".
- **Every input is configurable.** `MEV_CONFIRM_WINDOW_MS` (up to 2^31 ms), `MEV_BUY_TARGET_BLOCKS` (up to 8), `RPC_TIMEOUT_MS` (up to 120 s) and `PUBLIC_TX_WAIT_MS` (up to 600 s) are all accepted. None of them is checked against the two wait bounds.
- **Even the defaults do not hold.** The protocol counted one RPC bound per confirm window. The repo's own worst-case bound for a confirm is `reconcileInclusionBoundMs(window) = window + 4 × RPC_TIMEOUT_MS`, which is 45 + 60 = 105 s at the defaults.
  - **Anti-rug lane.** One private attempt on ETH is 3 × 12 + 15 + 105 = 156 s by the same arithmetic as `exitBudget.ts:113-143`. That already exceeds the 120 s minimum and the 150 s default, before any public fallback.
  - **Routine lane.** 4 buy attempts give 4 × 156 = 624 s, which exceeds the 450 s default and far exceeds the 400 s minimum.
- **Consequence.** Under D-06 a waiter that reaches its bound is dropped and never runs later. So a routine exit queued behind a buy escalation is dropped, and so is an anti-rug sell queued behind another anti-rug sell. The D-40 per-block retry re-queues an anti-rug sell, which limits the harm, but the comments at `:108-110` and `:120-122` now claim the opposite ("never dropped ... before the one ahead of it can finish").
- **Example with legal settings.** An operator who widens `MEV_CONFIRM_WINDOW_MS` to 90000 makes the gap worse, and nothing refuses it.

**Fix:**
- Add `GLOBAL_CROSS_KEY_RULES` entries that compute the worst legitimate hold from the effective values, using the same helpers the exit budget uses (`reconcileInclusionBoundMs`, block time, target blocks, RPC bound, public settle), and refuse when the wait bound is below it:
  - `NONCE_LOCK_PRIORITY_WAIT_MS >= one anti-rug private attempt + public settle`, worst case;
  - `NONCE_LOCK_WAIT_MS >= maxBuyAttempts × attempt bound`.
- Then re-derive the defaults with the 4 × RPC term. At least one default (150 s) fails its own invariant today.
- Correct the comments so they state the formula rather than a fixed number.

### WR-89: `MEV_CONFIRM_WINDOW_MS` moved onto the strict parser but keeps min 1 ms, so the seconds-for-milliseconds mistake CR-17 named (`45`) still passes boot and preflight

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID WR-02

**File:** `src/utils/envNumber.ts:311-335` (`MEV_CONFIRM_WINDOW_MS` and `MEV_CONFIRM_POLL_MS`: `min: 1`); the only rule over the window is `:1056-1066`; it is read at `src/utils/mevStrategies/reconciliation.ts:754-755`

**Issue:**
- **The pattern CR-17 described.** `WATCHDOG_BUDGET_MS=60`, written in seconds, was accepted as 60 ms. 24-23 fixed that key with a 50 s minimum.
- **The same pattern on another key.** The confirm window was registered in the same commit with `min: 1`, justified as "unit tests run real 20 ms windows". So `MEV_CONFIRM_WINDOW_MS=45`, an operator thinking in seconds, is accepted as a 45 ms window.
- **No other check catches it.** `collectEnvProblems` passes it, and the only rule touching it (`WATCHDOG_BUDGET_MS >= window + RPC`) is satisfied trivially by a tiny window.
- **Effect on every private send.** A bundle targeted at blocks +1 to +3 (about 36 s on ETH) is declared not-landed after about 45 ms plus the RPC reads, so:
  - **Routine exits.** They burn their `MEV_SELL_FALLBACK_ATTEMPTS` in seconds and go to the public mempool, losing MEV protection and exposing each exit to a sandwich up to its slippage floor (15 % for anti-rug).
  - **The deliberate buy.** It goes public the same way.
  - **Snipe retries.** They re-sign at once with escalating tips up to the tip ceiling, overpaying on every snipe.
- **Why there is no double spend.** The nonce prevents a double execution, so the cost is MEV exposure and overpaid fees.
- **Test convenience is not a reason.** Tests can pass their own `env` to `buildReconcileConfig`. The production spec does not need to accept a value that only makes sense in a test.

**Fix:**
- Give the window a production floor, for example `min: 12000` (one ETH block; a window shorter than the bundle's own target span is meaningless).
- Add a cross-key rule: `MEV_CONFIRM_WINDOW_MS >= MEV_BUY_TARGET_BLOCKS × the shortest enabled chain's block time`, and `MEV_CONFIRM_POLL_MS <= MEV_CONFIRM_WINDOW_MS`.
- Let the unit tests pass their own `env` and spec table, as `assertEnvNumbers(env, specs)` already allows.

### WR-90: The Emergency Sell All summary counts `skipped` positions as not held: "0 of 3 sold, 0 still held, 3 skipped"

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-01

**File:** `dashboard/src/lib/emergencyJob.ts:152-161`; `dashboard/src/components/EmergencyJobPanel.tsx:59-63`; origin `src/api/emergencyJob.ts:188-191`
**Issue:**
- **What `skipped` means.** The job marks a position `skipped` ("chain not available") when its chain has no ChainContext in this process: a chain disabled in config while it still holds positions. Selection reads every pending trade on every chain (`controls.ts:93-95`), so this happens whenever the operator has disabled a chain with open positions.
- **What the summary does.** `summarize` counts only `failed-held` as `failed`. The panel then prints `{failed} still held` and shows "Check the positions still held and the bot logs." only when `failed > 0`.
- **What the operator sees.** With three BSC positions and BSC disabled: "Finished: 0 of 3 sold, 0 still held, 3 skipped." No hint follows. All three positions are still in the wallet, and nothing will sell them: neither the bot (the chain is not running) nor the job. An operator who reads "0 still held" after an emergency sell-all believes they are flat.
**Fix:** Count every unsold row as held, and say why a skipped row was not attempted:
```ts
const held = job.positions.filter((p) => p.state === 'failed-held' || p.state === 'skipped').length;
return { sold, soldLate, failed: held, skipped, total };
// panel: `${s.failed} still held${s.skipped > 0 ? ` (${s.skipped} not attempted: chain not running in the bot)` : ''}`
```
Also relabel the row "skipped (still held: chain not running)".

### WR-91: The job clears a position's exit-monitor timers before computing its budget; a throw there leaves the position held with no exit poll

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-02

**File:** `src/api/emergencyJob.ts:205-207` (with `:244-256`)
**Issue:**
- **The order.** `runPosition` calls `clearAllTimersForToken(t.chain, t.token)` at line 206, then `createExitBudget(dashboardSellBudgetMs(ctx, 1))` at line 207.
- **The throw `runPositionSafe` exists for.** `runPositionSafe` (AUD-API-019) was added for exactly a throw from "the budget's config reads fail closed on a malformed key or a missing tip schedule" (its own comment, lines 245-248). `dashboardSellBudgetMs` reads `readEnvNumber('RPC_TIMEOUT_MS')` and `buildReconcileConfig(...)`, which throws on a missing tip schedule (`reconciliation.ts:751`).
- **What happens.** When it throws, the timers are already gone and `executeFullSell` never runs. The CR-08 re-arm (`exitEngine.ts:2791-2795`, `rearmPollOrAlert`) lives inside `executeFullSell`, so nothing re-arms. The row reads "failed (still held): position error: ...". The position now has no stop-loss, trailing or urgency exit until the bot restarts, and no alert says so.
- **Every position on the chain.** The throw is per chain and deterministic, so every position on that chain loses its poll in one press.
- This is CR-08's consequence, reached through the path the 24-28 fix itself anticipates.
**Fix:** Compute everything that can throw before touching the monitor. Optionally re-arm in the catch when the timers were cleared:
```ts
const budget = createExitBudget(dashboardSellBudgetMs(ctx, 1)); // may throw: nothing touched yet
clearAllTimersForToken(t.chain, t.token);
```

### WR-92: The rebuilt "Total P&L" card still adds each open position's realized P&L, which for an unsold position is its whole cost as a loss

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-03

**File:** `dashboard/src/lib/currencyFigures.ts:41-52` (`totalPnLCardText`); `dashboard/src/pages/Overview.tsx:77, 169`; source field `src/api/helpers/positions.ts:186` (`pnl: trade.realized_pnl`)
**Issue:**
- **What the card adds.** `totalPnLCardText` sums `p.pnl` over the open positions. `p.pnl` is `getPnL().realized_pnl`, documented as "proceeds - cost - buy gas - sell gas (negative when no sells)" (`db.ts:298`).
- **Why that is WR-48's defect.** WR-48 (AUD-DASH-015) removed this exact figure from the table cell because it "is the whole cost as a loss" and can push a panic Force Sell. 24-28 (AUD-API-033) then rewrote the Total P&L card per currency and kept summing it.
- **What the operator sees.** Three open positions bought for 0.1 ETH each, no sells, now worth 0.15 ETH each: the card shows "-0.30xx ETH". The positions are actually up about +0.15 ETH. On an unlabelled headline card, a large negative number is the classic trigger for an unnecessary Emergency Sell All.
**Fix:** Sum `unrealizedPnl` (live value plus realized), per currency. Say "unavailable" for a currency when any position in it has no live value. Never fall back to `pnl`:
```ts
for (const p of positions) {
  const cur = p.currency || p.chain;
  if (p.unrealizedPnl === null) { unavailable.add(cur); continue; }
  byCurrency[cur] = (byCurrency[cur] ?? 0) + p.unrealizedPnl;
}
// render "<cur> unavailable" for currencies in `unavailable`
```
Alternatively, rename the card "Realized P&L (open positions)". That label is still misleading, so the first fix is preferred.

### WR-93: The Stop note and the Stop dialog say anti-rug "protects" held positions while anti-rug is in dry-run (the default) or halted by a tripped breaker

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-04

**File:** `dashboard/src/lib/stopNote.ts:25-27`; `dashboard/src/pages/ChainControls.tsx:199, 261`
**Issue:**
- **What the note checks.** WR-42's fix makes the note say "Anti-rug still protects N held positions" whenever `chainWsHealth[chain].state === 'connected'`. That state means a rug-log subscription exists (D-44). It does not mean anti-rug will sell.
- **Dry-run.** `<PREFIX>_ANTIRUG_LIVE_EXECUTE` defaults to `false` on every chain (`.env.example:148, 162, 176, 190`), and D-45 defers the flip to Phase 32. A confirmed rug then only logs "would have sold".
- **A tripped breaker.** It halts every anti-rug exit (`antiRugSurfaces.ts` `breakerBody`: "a confirmed rug signal will not sell a position"). `stopNote` never looks at `circuitBreakerTrips`.
- **The dialog.** The Stop dialog body (ChainControls.tsx:261) asserts unconditionally: "Anti-rug and the exit engine keep protecting the positions it holds."
- **The decision it misleads.** An operator deciding whether to Stop a chain, or whether to stay in its positions after stopping it, is told the rug protection holds. With the shipped config, it does not.
**Fix:**
- Publish each chain's anti-rug mode in `GET /api/chains` (`antiRug: { liveExecute: boolean }` from `ctx.chain.antiRug`). Pass it and `circuitBreakerTrips` to `stopNote`.
- Say "protects" only for `connected && liveExecute && !tripped`. Otherwise:
  - dry-run: "anti-rug is in dry-run on this chain (it detects, it does not sell)";
  - tripped: "anti-rug exits are halted by the circuit breaker".
- Make the dialog body conditional the same way: "the exit engine keeps its stop-loss and trailing exits; anti-rug <state>".

### WR-94: The chains' anti-rug states are never re-read after a reconnect, so a missed push leaves "connected" and "protects" on screen indefinitely; the new `/api/health/detail` is read by nothing

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-05

**File:** `dashboard/src/hooks/useWebSocket.ts:79-121` (`refreshFromRest`), `:216-225`; `src/api/routes/health.ts:125-153`; consumers `dashboard/src/lib/stopNote.ts:25-26`, `dashboard/src/lib/antiRugSurfaces.ts:35-43`, `AntiRugMonitorTile.tsx:33, 90`
**Issue:**
- **Pushes only.** `chainWsHealth` is filled only by `chain_ws_health_change` pushes. The detector emits them on state changes only (`detector.ts:1375, 1682, 1712`), with no periodic re-send.
- **Not in the reconnect refresh.** `refreshFromRest` rehydrates the positions, chains, pause and breaker trips at every connect (the IN-50 work), but not the anti-rug states. 24-28 Task 2 moved those states to the authenticated `GET /api/health/detail` and no dashboard code reads it (grep: no hit under dashboard/src).
- **The failure.**
  1. The dashboard socket drops (a laptop sleep, a proxy idle timeout, a bot-side broadcast hiccup).
  2. During the gap the chain's anti-rug goes `connected` -> `reconnecting` -> `disconnected` (the >60 s alert case).
  3. The socket reconnects. The page still holds `connected`.
  4. The tile keeps saying "Anti-rug monitoring is active on ETH", the Stop note keeps saying "Anti-rug still protects 3 held positions", and the indicator stays green until the next state change, which may never come.
- D-44 exists to stop exactly this claim.
**Fix:** In `refreshFromRest`, also `GET /api/health/detail`. Apply each chain's `antiRug` through the hydration clock (key `antiRug:<chain>`, as `mergeTrips` does), and stamp `pushReceived` in the `chain_ws_health_change` handler. While `connected === false`, render the tile and the note as "status unknown (dashboard disconnected)" rather than the last pushed state.

### WR-95: Every 5 s `positions_update` push wipes each position's anti-rug badge, so "exit FAILED", "halted" and "would-have-sold" vanish and read "unmonitored"

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-06

**File:** `dashboard/src/hooks/useWebSocket.ts:130-136, 178-190`; `src/api/server.ts:186-201`; `src/api/helpers/positions.ts:17-62`; `dashboard/src/components/PositionTable.tsx:154-157, 196-202`
**Issue:**
- **Where the badge state lives.** `antiRugState`, `antiRugLastSignals` and `antiRugLastSuccess` exist only on the client. They are merged into a row by an `antirug_state_update` push (useWebSocket.ts:178-190).
- **What wipes it.** The server's `LivePosition` has no anti-rug fields, so neither `GET /api/positions` nor the 5-second `positions_update` broadcast carries them. The `positions_update` handler replaces the whole list: `setPositions(data.positions || [])`.
- **What the operator sees.** At most 5 s after an anti-rug push, every row falls back to `'unmonitored'`. The tooltip then reads "No LP baseline recorded for this position. Anti-rug monitoring is not active."
- **Badges that disappear.**
  - "Anti-rug exit FAILED ... the position is still open" (`antiRugTooltipFor`, `success === false`): the operator's signal to act by hand.
  - The `halted` badge whose tooltip 24-28 just rewrote (d3d4a381, AUD-DASH-028).
  - The `AntiRugExitDetailModal` evidence (`detailPosition.antiRugLastSignals`).
- **A false statement either way.** A monitored position is always shown as "not active", and a position whose anti-rug exit failed loses its warning.
- This predates 24-28 and round 1 did not report it. 24-28 edited both the badge and this handler, which is why it is in scope.
**Fix:**
- Server side (preferred): add the per-position anti-rug state (its last state, ts, signals, success) to `LivePosition` from the detector's registry, so REST and the push carry it.
- Client side, at minimum: in the `positions_update` handler and the REST apply, carry the anti-rug fields over from the previous row with the same `tradeId`:
```ts
setPositions((prev) => { const byId = new Map(prev.map((p) => [p.tradeId, p]));
  return (data.positions || []).map((p) => { const o = byId.get(p.tradeId);
    return o ? { ...p, antiRugState: o.antiRugState, antiRugLastEventTs: o.antiRugLastEventTs, antiRugLastSignals: o.antiRugLastSignals, antiRugLastSuccess: o.antiRugLastSuccess } : p; }); });
```

### WR-96: The 24h P&L card reads "+0.0000" whenever `/health` answers 503 (any chain's RPC degraded) or a request fails; Total Exposure reads "0.0000" the same way

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-07

**File:** `dashboard/src/pages/Overview.tsx:23-25, 79-80`; `dashboard/src/lib/currencyFigures.ts:20-32`; `src/api/routes/health.ts:92-93, 100`; `dashboard/src/hooks/useApi.ts` (any non-OK answer becomes `error`, `data` stays null)
**Issue:**
- **Where the figure comes from.** WR-51's fix moved the 24h P&L to `GET /health`'s `dailyPnLByCurrency`.
- **When /health fails.** `/health` answers **503** whenever any chain's `getBlockNumber` fails. `useApi` treats any non-OK answer as an error and leaves `data` null.
- **Missing reads as zero.** `dailyPnLCardText(undefined)` returns `"+0.0000"`. `exposureCardText` likewise returns `"0.0000"` for a missing figure (a failed `/api/risk/exposure`). The module conflates "no figure" with "zero" (its comment says `"+0.0000" with none`).
- **What the operator sees.** On a day when an RPC wobbles and the bot sells at a loss, the operator sees "24h P&L +0.0000", exactly when the figure matters.
- **The cards never refresh.** The three `useApi` reads run once on mount (no `refetch`), so even a healthy page shows the 24h P&L and exposure as of page load.
**Fix:**
- Keep "missing" distinct: `if (!byCurrency) return 'unavailable';` in both card functions.
- Read the daily figure from an authenticated route that does not fail on chain degradation (e.g. add `dailyPnLByCurrency` to `GET /api/risk/limits`, or have `useApi` keep the body of a 503 from `/health`).
- Refetch the three reads on each `positions_update` or on an interval.

### WR-97: The Force Sell dialog cannot be dismissed while its unbounded sale runs, and it covers the whole dashboard, Emergency Sell All and Pause included

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-08

**File:** `dashboard/src/components/ConfirmDialog.tsx:42-62, 66-71, 104-111`; `dashboard/src/pages/Overview.tsx:275-292`; `src/api/routes/controls.ts:137-150`
**Issue:**
- **The dialog is locked while busy.** 24-28 (AUD-DASH-027) passes `busy` while the request runs. `handleDismiss` then returns early, the dismiss button is disabled, and the backdrop click is ignored.
- **It covers everything.** The dialog is `fixed inset-0 z-50` over the entire viewport, including the Layout's navigation.
- **The request can run for minutes.** Force-sell deliberately has no job budget (controls.ts:137-139: the routine ladder, the private attempts, the public fallback, the `PUBLIC_TX_WAIT_MS` settle and the lock-wait bounds). The browser `fetch` has no timeout of its own, and a stalled TCP connection or proxy holds it far longer.
- **What the operator cannot do meanwhile.** They cannot reach Chain Controls (Emergency Sell All), the Pause banner's Resume, the breaker reset, or another position. The only way out is a page reload, which an operator under stress may not think of.
- **Stale status.** The sale may already have landed, with the position gone from the table behind the modal, while the dialog still reads "Selling…".
**Fix:**
- Allow dismissal while busy, with a label such as "Close (the sale continues on the bot)". Keep the in-flight guard keyed by trade id (a `Set<number>` ref), so the same position cannot be sent twice. The answer is then shown as a toast or banner instead of in the closed dialog.
- Optionally abort the `fetch` after a generous timeout, and show "no answer yet: check the positions table".

### WR-98: The only page-level ErrorBoundary wraps all routes above the Layout and the socket provider and is never reset on navigation

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-09

**File:** `dashboard/src/App.tsx:48-92`; `dashboard/src/components/ErrorBoundary.tsx:3-5, 30-46`
**Issue:**
- **Where the boundary sits.** ErrorBoundary.tsx:3-4 says "App.tsx puts one around every route", and the UI re-audit credits "ErrorBoundary at the app root, around each page". There is in fact one boundary around `<Routes>`, outside `AuthGuard`, `WebSocketProvider` and `Layout`.
- **What a render error takes down.** A render error in any page replaces the whole app with "This page failed to render.": the navigation, the PauseBanner and the Layout go with it. The socket provider unmounts, so the shared socket closes.
- **No in-app way out.**
  - The boundary's state is not keyed by location, so the error card persists across route changes, and there are no links left to change route.
  - "Try again" re-renders the same tree and throws again on a persistent cause.
  - Example: a shape the page does not expect, such as `limits.dailyLoss.byChain` dereferenced unguarded at Overview.tsx:122, which the UI re-audit lists as open.
- **Recovery by hand only.** The operator must hand-type `/chains` in the URL bar to reach Emergency Sell All. A reload of `/` crashes again.
- Only the anti-rug panels have their own boundaries (D-544).
**Fix:** Put the page boundary inside the Layout and key it by path, so navigation resets it and the nav, PauseBanner and socket survive:
```tsx
function Page({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary key={pathname} label="This page">{children}</ErrorBoundary>;
}
// <AuthGuard><Layout><Page><Overview /></Page></Layout></AuthGuard>
```
Keep the root boundary as a last resort only. Correct the comment in ErrorBoundary.tsx.

### WR-99: Impossible-state guard: `LivePosition.tradeId` is typed `number | null` and null-checked, but it is now always the row's `buy_id`

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID WR-10

**File:** `src/api/helpers/positions.ts:18, 94, 100`
**Category:** necessity
**Issue:**
- **The type cannot be null.** Since AUD-API-024 the value is `trade.buy_id`. `PnLRow.buy_id` is `number` (`src/utils/db.ts:285`), assigned from the trades primary key `b.id` (`db.ts:348`), so it cannot be null.
- **The guard defends nothing.** The `number | null` type, the explicit `: number | null` annotation and the `if (tradeId !== null)` guard defend a state that the getPnL row type rules out. D-546 kept the type `number | null` to mirror the old lookup, which no longer exists.
- The dashboard's own null branches (`positionRowKey` "untracked", "No trade id: use Emergency Sell") read network input. That is a trust boundary, so they are not part of this finding.
**Fix:** Type `tradeId: number` on the server and drop the guard. Optionally keep the dashboard's defensive branch for malformed input.

### WR-100: In the flip gate, one failed test explains every other failure signal, so a named flip hides file-level hook errors, extra errors on the flipping test, and non-banner exit failures

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID WR-01

**File:** `scripts/check-knownbug-flips.ts:125-156` (`classifyReport`), `:250-258` (`runExitFailure`)

**Issue:** The WR-54 fix (7cd5ee37, D-268) treats Vitest's failure signals as explained as soon as any failed item exists. Three paths now hide a real failure behind a named flip:

1. **File-level errors are dropped when the file also has a failed test.** Line 140 records `f.message` only when `!results.some(a => a.status === 'failed')`. Vitest 4.1.1's JSON reporter sets `message: file.result?.errors?.[0]?.message`, where a top-level `afterAll` or `beforeAll` error lands (`node_modules/vitest/dist/chunks/index.DXMFO5MJ.js`, around line 3790). The message is discarded whenever that file also holds the flipping test. Triage files often carry cleanup assertions in their hooks, and the flip test lives in the same file, so they are discarded exactly then.
2. **A flipping test's other errors are dropped.** Lines 134-137 join every `failureMessages` entry. If any of them carries a fix signal, the test is classified only as a flip. Vitest appends `afterEach` hook errors and `expect.soft` failures to the same test's `errors`. A real assertion failure in that test (for example a "no unexpected submission" check in `afterEach`) then disappears into the flip.
3. **A non-zero exit is accepted whenever a flip is present.** Line 256 accepts it unless the dot output carries the exact "Vitest caught N unhandled errors" banner. Other process-level failures are not that banner. One example is a `globalSetup` teardown error, which Vitest logs as "error during close" (`cli-api.BUXBO6jS.js:13880-13897`). These pass silently next to a named flip.

The report-side half of WR-54 is also, in practice, unreachable. In Vitest 4.1.1, `success = files > 0 && numFailedTestSuites === 0 && numFailedTests === 0` (`index.DXMFO5MJ.js:3754`). Unhandled errors do not affect it, and a failed suite always propagates `fail` to its file. A real report with `success: false` therefore always contains a failed test or a failed file, so the new branch at lines 150-155 never fires. The self-test fixture `{ success: false, numFailedTestSuites: 0 }` with all tests passing is a report Vitest does not produce. The upshot:
- `--report` mode is still completely blind to unhandled errors, which is what WR-54 was about;
- only `--head` gained protection, and only for the banner.

The tool has been dormant since D-120, but it is still the documented AC-06 gate in 24-FIX-PROTOCOL.md (line 148).

**Failure scenario:** A fix commit makes AUD-TX-001's knownBug flip, and its `Fixes: AUD-TX-001` trailer names it. The same commit breaks the triage file's top-level `afterAll` rails check, for example a leaked timer or an unexpected relay call.

What the gate sees:
- the file's status is `failed`;
- its `assertionResults` hold the flip;
- its `message` holds the `afterAll` error.

`classifyReport` records the flip and skips the message. `runExitFailure` sees exit 1 with a flip present and no banner, so it returns `null`. The result is `FLIPS OK named=AUD-TX-001 flipped=AUD-TX-001`, exit 0.

**Fix:**
- In `classifyReport`, record a plain failure for every file whose `message` is non-empty, whether or not it has failed tests.
- Classify a failed test as a flip only when every entry of `failureMessages` carries a fix signal for a cited ID. Any other entry is an additional plain failure.
- In `--head` mode, also fail on Vitest's other process-level lines, at least "error during close". Better, re-run only the flipping files with `--testNamePattern` excluding the flip tests and require exit 0, so the exit status is explained by construction.
- Replace the dead `success` branch with a count check: `report.numFailedTests` must equal the number of failed assertions found. Or state in the header that `--report` cannot see unhandled errors and must not be used as a gate.
- Add self-test cases for paths 1-3 above, each failing first.

### WR-101: On the real 7 to 18 range, R9 never checks the `trades` columns `status` and `amount_in` row by row, because the new content-hash rule exempts `trades` and the per-version entries judge those columns only in aggregate

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID WR-02

**File:** `scripts/check-real-db-migration.ts:862-874` (`R9_TABLES_CHANGED_BY`: 9, 10 and 11 declare `trades`), `:1097-1103` (the WR-55 rule skips declared tables), `:486` (entry 11 excludes `status` and `amount_in` from its byte-for-byte compare when the copy was below 10), `:377-401` (entry 9: counts only), `:409-425` (entry 10: integer format, plus sums over pending buys and losing sell pairs only)

**Issue:** WR-55's fix (e8a9111d) holds every undeclared table to its content hash. On the operator's real range (baseline `user_version` 7, so 8..18), `trades` is declared by 9, 10 and 11, so it gets no hash check. Its columns are then covered only by the per-version entries:
- entry 11 compares every pre-existing column byte for byte, except `status` and `amount_in` when `captured.version < 10` (line 486);
- entry 9 checks `status` only through counts: open positions, failed buys and held rows with no dex_name;
- entry 10 checks `amount_in` only through integer format and through these aggregates:
  - `wei_exposure_*` sums over rows that are `status = 'pending'` (plus landed failed buys);
  - `wei_realized_loss_by_chain`, which sums only buy and sell pairs whose P&L is negative.

So a buy row that is `sold` and profitable, or `failed` and never landed, contributes to no aggregate. Its converted `amount_in` is never compared with `parseEther(old amount_in)`. A status swap between two rows with the same amount also keeps every count and sum. R9 on the real copy is the one real-data proof per schema step (D-120 kept it), and it is the only place these rows are checked before `db:upgrade` rewrites them for good.

**Failure scenario:** A units-step defect writes `amount_in` for a profitable sold buy as gwei, not wei. The P&L stays positive, so the row is not in the loss join, and it is not pending, so it is not in exposure. Entry 10 sees an integer string and unchanged sums. Entry 11 skips `amount_in`, and the hash rule skips `trades`. R9 prints `R9 PASS`. Afterwards, the trade history and any later P&L or position-total backfill over that row read a cost basis 10^9 times too small.

**Fix:** Use the rows already captured in `PRE_ROWS` (folded, pre-migration) and add per-row expectations whenever 9 or 10 is in the range:
- **Entry 10:** for every captured row with `action = 'buy'` (and `'fail'`, per the format check), require `post.amount_in === (pre.amount_in === null ? null : parseEther(pre.amount_in).toString())` when `captured.version < 10`, else byte-identical. Report the ids.
- **Entry 9:** for every captured row, the expected post `status` is `'pending'` when it is a buy, `'failed'`, and has an `exit_state` row (`captured.exitOriginal.has(id)`); otherwise it is unchanged. Compare row by row.

Then entry 11's exclusion at line 486 is covered rather than left open.

---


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

### IN-60: Several alerts still embed raw `errText(err)` instead of `alertErrorText` (D-363 applied unevenly)

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID IN-01

**File:** `src/bot.ts:1428`/`:1434`/`:1443`/`:1454` (deliberate outcome), `:4621`, `:4626-4631` (`armUnderIntent`), `:4768` (closed records), `:4965`/`:4979`/`:4991`/`:4996` (snipe outcome), `:5321` (re-baseline not armed), `:5511-5513` (allowlist check failed)

**Issue:** These alerts interpolate unescaped error text, typically ethers `code=CALL_EXCEPTION`. They depend entirely on the notifier's plain-text resend, which costs a failed request each time and drops the bold headings. They also share CR-02's missing redaction.

**Fix:** Use the one bounded, redacted, escaped helper from CR-02 at every alert site.

### IN-61: Escaped alert text (`code=CALL\_EXCEPTION`) is broadcast to the dashboard as is

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID IN-02

**File:** `src/utils/notifier.ts:131-136`, `:160-166`; `src/bot.ts:5014-5016`

**Issue:** `escapeTelegramMarkdown` runs at the call site, so the dashboard `notification` broadcast shows the backslashes. The Telegram plain-text resend shows them too.

**Fix:** Escape inside `postTelegram`, for the Markdown attempt only, and pass the unescaped (redacted) text to the broadcast and the plain resend.

### IN-62: After a restart with a saved Stop, the HTTP poller's first Start rescans blocks from while the chain was stopped (D-46 versus D-259)

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID IN-03

**File:** `src/bot.ts:3336-3348` (`begin`: `rescanFloor` is set only when `startedBefore`), `src/bot.ts:3195`

**Issue:** For a chain stopped before the restart, the boot's `begin()` returns early, so `startedBefore` stays false. The first Start then runs with `rescanFloor = 0`, and its first tick rescans `FACTORY_RESCAN_BLOCKS` (ETH 3, Arbitrum 144) blocks behind the Start head. A launch mined in those last blocks of the stop is bought after Start, which D-46 forbids. This affects HTTP-polled chains only, and the window is about 36 s.

**Fix:** In `begin()`, set `rescanFloor = head + 1` whenever the start was not the boot's first un-stopped start, or whenever `isChainStopped` was true at the boot.

### IN-63: A public-leg refusal reports "no buy was sent" although the private attempts were broadcast

**Round 2 (2026-12-07), slice:** R1 (buy path and boot), reviewer ID IN-04

**File:** `src/bot.ts:743`, `:1889`, `:3671-3673`

**Issue:** `refuseDeliberateAtSign` always ends with "no buy was sent". At the public leg the private attempts have already been sent; they were judged not landed. The operator reads "nothing was sent" while the intent watcher may still record a late private landing (`deliberateOutcomeAfterError` leaves it open and watched).

**Fix:** Pass an outcome to `refuseDeliberateAtSign` from the public leg, for example "no public buy was sent; the private attempts already sent are decided from chain truth", as `refuseDeliberateAttempt` does.

---

### IN-64: exitLadderBudgetMs omits the exit-time approval escalation and the fallback's reset-first settle

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID IN-01

**File:** `src/utils/exitBudget.ts:136-143`; `src/exitEngine.ts:3168-3184`, `src/utils/privateApproval.ts:94-96`, `src/exitEngine.ts:1375-1386`
**Issue:** the bound lists the private attempts, the miss confirmation, one public settle, a takeover, the bloXroute cancels and four RPC bounds. It does not include:
- the exit-time approval (`ensureApproval` → a private escalation of MEV_SELL_FALLBACK_ATTEMPTS attempts on the routine leg, each target blocks + RPC + confirm bound);
- the fallback's `approve(router, 0)` settle (a second PUBLIC_TX_WAIT_MS).

These are realistic for reflection tokens, whose balance outgrows the allowance. Today they fit only inside the takeover term's slack.
**Fix:** add `approvalAttempts(leg) × attempt + publicTxWaitMs()` to the bound, or document why the slack covers them.

### IN-65: The fallback's approval (and its reset approve(0)) is signed without the budget check right before signing

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID IN-02

**File:** `src/exitEngine.ts:1381-1390`, `:1563-1572`; contract in `src/utils/exitBudget.ts:8-11`
**Issue:** the exitBudget header says each signature is checked right before it is signed. 24-28 added that check to the private sell (onSigned) and the fallback sell (beforeSend). The fallback's approval wraps check only at body start (atBody). Their reads after that (allowance estimate, fee overrides, populate) can outlast the budget, and the approval is still signed. That costs gas and a counted failure, and the swap is refused afterwards anyway.
**Fix:** call `budget?.check()` right before each `token.approve(...)` in both fallback approval wraps (thread an `approvalBeforeSign` callback in as ensureApproval does).

### IN-66: Already-defended-elsewhere: the V3 fallback still clamps its slippage after D-461 removed the V2 clamps

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID IN-03

**File:** `src/exitEngine.ts:1514`, `:1633`
**Category:** necessity
**Issue:** `pctToBps(Math.min(Math.max(0, pct), 99))` guards values that cannot reach it. `fallbackSlippagePct` returns either `CONFIG.slippagePercent || 5` or MEV_SELL_ANTIRUG_SLIPPAGE_PCT, which the strict parser and the boot check keep within [0.01, 99] (AUD-EXIT-045, envNumber). The V2 fallback passes the value unclamped and relies on `floorFromQuote` to refuse out-of-range values (D-461). An out-of-range value would therefore be refused on V2 but silently clamped on V3. This rests on judgment, because the env value crosses a trust boundary before the parser validates it.
**Fix:** drop the clamps and pass `pctToBps(pct)` as V2 does, so `floorFromQuote` is the one refusal point.

### IN-67: The per-attempt maps are never pruned when an attempt resolves

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID IN-04

**File:** `src/exitEngine.ts:3933-3937`, `:4161-4180`
**Issue:** `exitAttemptScanCursor`, `exitAttemptUnresolvedSince` and `exitAttemptAlerted` are keyed by attempt id and never deleted. `watchExitAttempt` removes only `watchedExitAttempts`. They grow for the life of the process. A stale `exitAttemptUnresolvedSince` survives into any later re-decision of the same id, for example after a reorged-out mark.
**Fix:** delete the attempt's entries in all three maps where `watchedExitAttempts.delete(id)` runs, and in `done()`.

### IN-68: Stale comments still name WATCHDOG_BUDGET_MS as the anti-rug exit's bound

**Round 2 (2026-12-07), slice:** R2 (exit engine), reviewer ID IN-05

**File:** `src/anti-rug/exitTrigger.ts:322-325`, `src/exitEngine.ts:4248-4250`
**Issue:** both comments say the direct anti-rug path races WATCHDOG_BUDGET_MS. Since 4af8da9f it races `exitGiveUpMs(ctx, 'anti-rug')`, and WATCHDOG_BUDGET_MS is only its floor.
**Fix:** reword both to name `exitGiveUpMs` (the ladder bound, with WATCHDOG_BUDGET_MS as its floor).

---

### IN-69: A grant passed to a second taker records that taker's hash under the first taker's op

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID IN-01

**File:** `src/utils/txSettle.ts:552, 569-573, 681`; `src/utils/nonceAuthority.ts:770-774`
**Issue:** `payloadFor(takerOp, …)` fixes `by: takerOp` in `recordSigned` at lend time. When `finishTakerTurn` passes the same grant to the next eligible waiter, that waiter's transaction is written to the lender's write-ahead record (takeover tag `by`), to `takeoverHashes`, and to the `[TX TAKEN OVER BY ANTI-RUG]` alert under the first taker's op (for example `antirug.sell` instead of `operator.emergency-sell`).
**Fix:** Have `recordSigned` take the signing op (or read it from the taker's lock scope), or give the grant the current holder's op.

### IN-70: `publicFeeOverrides` caps the first tip exactly at the leg's tip ceiling, so every later replacement of that send is below-bump on the tip (IN-25's second half only partly fixed)

**Round 2 (2026-12-07), slice:** R3 (wallet lock, settle and relays), reviewer ID IN-02

**File:** `src/utils/mevStrategies/reconciliation.ts:160-171`; `src/utils/txSettle.ts:729, 744`, `:650-656` (replacementBid)
**Issue:** When the node's suggested tip is at or above `MEV_*_MAX_PRIORITY_FEE_GWEI`, the public send now carries tip = the ceiling. The settle's `tryReplace` needs `bumped(prevTip)` = 1.125 x the ceiling, but caps the tip at the ceiling (non-takeover mode). Every replacement is therefore `below-bump` on `maxPriorityFeePerGas`, even when `maxFeePerGas` has room. That is the D-05 ladder IN-25 asked to keep usable. The stuck mark and alert make it visible, but the alert's "replaces it as soon as a valid bump fits" never comes true.
**Fix:** Leave room for at least one replacement: cap the first public tip at `ceiling * 8 / 9` (the inverse of the bump), or let the routine replacement lift the tip up to the ceiling only as far as the bump needs.

---

### IN-71: The owed-window retry and the reconnect backfill are mutually exclusive in one direction only

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID IN-01

**File:** `src/utils/provider.ts:704-737` (#retryOwed), `src/utils/provider.ts:641-684` (#backfill)
**Issue:** `#retryOwed` skips when `#reconnectBackfilling` is set, but `#backfill` does not check `#retryingOwed`. Suppose a heartbeat retry is reading `[owedFrom, head]` for the DEX subscriber and the socket then drops and reconnects. `#backfill` then calls the same subscriber's `backfill(owedFrom, head2)` concurrently, so launch events in the overlap are dispatched twice. D-343 states "never during a reconnect backfill", and D-342 relies on the buy claim and `isTokenSniped` to stop a second buy, so this should not lead to capital loss. Still, two concurrent evaluations of one launch double the RPC and safety-check load at reconnect time.
**Fix:** In `#backfill`, wait for an in-flight `#retryOwed` to finish (or skip subscribers it is still reading), or serialize both through one per-subscriber promise.

### IN-72: Bare `httpProvider.off('block', ...)` calls remain in the V3 grace and Collect paths

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID IN-02

**File:** `src/anti-rug/detector.ts:3427`, `src/anti-rug/detector.ts:3441`, `src/anti-rug/detector.ts:3446`, `src/anti-rug/detector.ts:3519`
**Issue:** AUD-ANTIRUG-037 contained the `on('block')` installs and added `offBlockQuietly` for the confirm gate. The V3 grace watcher and the Collect pairing still call `ctx.httpProvider.off(...)` without containment. ethers v6's `off` returns a promise, so a rejection would be an unhandledRejection, which triggers the D-01 shutdown path.
**Fix:** Use `offBlockQuietly(ctx, handler)` at all four sites.

### IN-73: The V3 grace watcher's failure fallback depends on the rug-event ticker, whose own failed install is recorded as installed, never retried and never alerted

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID IN-03

**File:** `src/anti-rug/detector.ts:488-496`, `src/anti-rug/detector.ts:590-606`
**Issue:** `watcherFailed` hands the grace timeout to `closeCompleteRugEvents`, which runs only from the rug-event ticker (plus backfill and poll chunk closes). `ensureRugEventTicker` stores the ticker in `rugEventTickers` before its asynchronous `on('block')` can reject. So after a rejection, the ticker is never installed again, and `logTickerFailed` only logs. A provider that refuses `on('block')` for the grace watcher most likely refuses the ticker too. On a WebSocket chain the pending Burn would then never time out and its event would never close. The checkpoint stays below it until restart, and the only alert is the grace watcher's.
**Fix:** In the ticker's `.catch`, delete the `rugEventTickers` entry so the next event retries the install, and alert once (as `logEscapeTickerFailed` does).

### IN-74: `blockListenerAlerted` grows without bound

**Round 2 (2026-12-07), slice:** R4 (anti-rug and WebSocket owner), reviewer ID IN-04

**File:** `src/anti-rug/detector.ts:3147-3155`
**Issue:** The set is keyed per rug event (`confirm:<rugEventId>`) or per V3 position (`v3-grace:<key>`), and only `_resetRegistryForTesting` clears it. If install failures keep happening over a long session, it grows by one string per event.
**Fix:** Key by chain and kind (`confirm`, `v3-grace`), or clear a key when its event is forgotten.

---

### IN-75: The db-upgrade header still says the `'mainnet'` rewrite runs after the schema steps

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID IN-01

**File:** `scripts/db-upgrade.ts:30-35`
**Issue:**
- **What the header says.** Step 7 reads: "migrateSchema and runLegacyDataUpgrade (the schema steps, then the legacy JSON import and the 'mainnet' -> 'eth' rewrite ...)".
- **What the code does.** Since 24-23 (AUD-DB-040), `runUpgradeTransaction` rewrites the stored rows before the steps (`src/utils/dbUpgrade.ts:67-73`), so that step 11's backfill links buys to sells on one chain name.
- **Why it matters.** Someone reading the script header would believe the old order, the one that left `'mainnet'` buys unlinked.

**Fix:** Say "the stored rows' 'mainnet' -> 'eth' rewrite, then the schema steps, then the legacy JSON import (whose rows are rewritten in the same step)".

### IN-76: The owner claim's outcome is never checked or reported, so an upgrade of a database another wallet owns, or one whose `db_meta` row is missing, prints success

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID IN-02

**File:** `src/utils/dbUpgrade.ts:81-85`; `scripts/db-upgrade.ts:248-254`, `:279-283`
**Issue:**
- **The write is silent.** `UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL` writes nothing in two cases:
  - the database already belongs to another wallet;
  - the `db_meta` row is missing.
- **The script says nothing either way.** It reports "upgraded ... → 18" in both cases.
- **The bot then refuses to start.** It stops with `DB_REFUSED_OTHER_WALLET` or `DB_REFUSED_NO_OWNER_RECORD`, so the operator learns only at the bot's start. This fails closed, so it carries no capital risk.
- **It also bears on CR-01.** The process lock the script took is keyed by the configured wallet. It says nothing about a bot of the owning wallet.

**Fix:** After the UPDATE, read `owner_wallet` back inside the transaction:
- if it is a different wallet, refuse (roll back) with `DB_REFUSED_OTHER_WALLET` naming both wallets;
- if the row is missing, refuse;
- otherwise print "owner: <wallet> (claimed | already)" in the summary line.

### IN-77: The preflight probe copy has no IN-30 retry, while the boot's probe now does

**Round 2 (2026-12-07), slice:** R5 (database, settings, risk and redaction), reviewer ID IN-03

**File:** `src/utils/dbPath.ts:450-512` (`readPreflightDbFacts`) against `:242-257` (`readSchemaFactsNoTouch`)
**Issue:**
- 24-23 Task 3 made the boot probe copy once more into a fresh folder when a copy fails or is torn (EBUSY during a checkpoint).
- The operator's `npm run preflight` reads through `readPreflightDbFacts`, which copies once and fails the `db-schema` check on the first error.
- This fails closed, but it makes the operator's R10 preflight flakier than the boot it is meant to predict.

**Fix:** Route `readPreflightDbFacts` through the same copy-then-retry-once helper (`readSchemaFactsFromProbeCopy` generalised to return the copy path to a reader callback).

---

### IN-78: UI-REVIEW item 19 (a failed-held job row looks like a sold row): judged; presentation only, no false statement

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-01

**File:** `dashboard/src/components/EmergencyJobPanel.tsx:47-55`
**Issue:**
- **What the rows show.** A `failed-held` row and a `sold` row have identical styling. Only the label text differs ("failed (still held)" vs "sold"), with the reason in muted text.
- **Why Info.** I asked, as instructed, whether this can mislead a money decision. The label is explicit and the summary line counts the held rows, so on its own it states nothing false. The money-misleading part of this panel is the summary's count (WR-01).
- **The residual risk.** In a long table, a held row is easy to miss on a scan, and nothing is announced (IN-45, deferred).
**Fix:** Give state cells a color: `text-loss` for `failed-held` and `skipped`, `text-warning` for `blocked`, `waiting-for-wallet` and `settling`, `text-profit` for `sold`. Sort held rows first once the job finishes.

### IN-79: A job reads finished while a given-up row's exit is still running and holding the token's sell lock; a press in that window fails that position

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-02

**File:** `src/api/emergencyJob.ts:236-241, 41, 105-107`
**Issue:**
- **The given-up row.** It reads `failed-held: budget-expired`, which is not in `ACTIVE`, while its `executeFullSell` may still be queued on the wallet lock or unwinding. After 24-28 that exit never sends, but it holds the token's sell lock until it ends.
- **The job reads finished.** `isRunning` then ignores the row, so the job can read finished.
- **A press in that window.** It starts a new job, which re-selects the position (still `pending`). That position fails at once with the sell-lock refusal, so the second sell-all does nothing for it, and the operator has to press a third time.
**Fix:** Keep a given-up row "active" for `isRunning` until its exit's promise settles (e.g. a `exitDone` flag checked by `isRunning`). Or have a new job await the previous job's outstanding exits before selecting.

### IN-80: The dashboard ignores `reused` and `addedCount` from the Emergency Sell All answer

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-03

**File:** `dashboard/src/lib/emergencyJob.ts:130-138`; `dashboard/src/pages/ChainControls.tsx:171-187`
**Issue:** WR-37's fix returns `addedCount` so the operator learns that a second press extended the running job. `startOrReuse` drops both fields. A reused press while the panel is shown only flashes the same panel, and the operator is not told "the job already running answered this press; N positions were added".
**Fix:** Carry `reused` and `addedCount` in `StartDecision`, and show one line under the panel heading.

### IN-81: A job that finished while the page was closed or reloading leaves no trace in the dashboard

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-04

**File:** `src/api/emergencyJob.ts:145-147`; `dashboard/src/lib/emergencyJob.ts:108-113`
**Issue:** `GET /jobs/current` returns only a running job, and `currentJobView` drops a finished one. If the operator reloads, or opens a second tab, after the job finished, they never see the summary with its held rows. The outcome then exists only in the bot log.
**Fix:** Have `/jobs/current` also return the newest finished job (for example within the last hour), and render it as finished, with Close.

### IN-82: Job polling treats an expired session (401) as a network blink and retries forever

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-05

**File:** `dashboard/src/lib/emergencyJob.ts:184-190`
**Issue:** A long job can outlive the session TTL. Every poll then answers 401 and the panel shows "Could not read the job (HTTP 401); retrying" without end. Unlike `useApi`, there is no redirect to the login page.
**Fix:** On 401, stop polling and say "Session expired: sign in again; the job keeps running on the bot", or redirect to `/login` as `useApi` does.

### IN-83: Force Sell's failure text says "The position may still be open" when the server reports it closed (`closed: true`) or already closed (404)

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-06

**File:** `dashboard/src/pages/Overview.tsx:97-100`; `src/api/routes/controls.ts:110-112, 158`; `dashboard/src/lib/forceSellDialog.ts:31-35`
**Issue:** The 409 answer carries `closed: report.sold === true`, and a 404 means "already closed". The dialog ignores both and appends "The position may still be open." This is the safe direction, but it is untrue and invites a pointless retry.
**Fix:** Pass `closed` and the status into `forceSellFailureText`. Say "The position was closed by another exit" for `closed: true` or 404.

### IN-84: `/api/health/detail` reports a failed anti-rug health read as `starting` (yellow), while the detector reports the same failure as `unprotected` (red)

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-07

**File:** `src/api/routes/health.ts:138-142`; compare `src/anti-rug/detector.ts:1368-1374`
**Issue:** The same failure reads as "reconnecting / starting" in the detail route and as "NOT protecting positions" in the push. That is the softer claim in the route an operator or a script would poll.
**Fix:** Use `'unprotected'` in the catch, as `broadcastAntiRugHealth` does.

### IN-85: The exposure donut sizes ETH and BNB slices against each other

**Round 2 (2026-12-07), slice:** R6 (API and dashboard), reviewer ID IN-08

**File:** `dashboard/src/components/ExposureDonut.tsx:62-77`
**Issue:** The donut gets each chain's native amount as raw data, so Chart.js sizes each slice by its share of the ETH plus BNB sum. The center text keeps the currencies apart (D-21), but the slices show 1 BNB as equal to 1 ETH, which overstates BSC's share several times.
**Fix:** Draw one ring per currency. Or label the chart "amounts in each chain's own currency (slices not comparable across currencies)" and drop the proportional reading.

---

### IN-86: R9's single-step "every other table unchanged" checks compare against `preTables` before the 'mainnet' rewrite, so a single-step copy holding 'mainnet' rows fails falsely on `trades`

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID IN-01

**File:** `scripts/check-real-db-migration.ts:1055` (`preTables` read before `foldedPreFacts`), `:322-331`; single-step branches at `:355-363` (8), `:519-530` (12), `:573-581` (13), `:622-630` (14), `:652-659` (15), `:678-685` (16), `:706-713` (17), `:732-739` (18)

**Issue:** `runUpgradeTransaction` rewrites 'mainnet' to 'eth' before the schema steps on every run (`src/utils/dbUpgrade.ts`, the 24-23 AUD-DB-040 move). The pre-facts and the captured rows are folded to match, but `preTables`, which the per-version entries receive, is the unfolded hash. Each entry's "only step" branch requires every table except its own to keep its `preTables` hash. On a copy one version behind that still holds 'mainnet' rows, that branch reports `table trades changed across the version N step`, and R9 refuses a valid upgrade.

The real 7 to 18 run never takes these branches, and an already-upgraded database holds no 'mainnet' rows, so the impact today is low.

**Fix:** Compute the hashes the entries compare against inside `foldedPreFacts`' rolled-back transaction, with the fold applied (and keep the unfolded `preTables` for the report). Or let those branches skip `trades` when `mainnetRows > 0`, matching how the generic rule declares it.

### IN-87: R9 still does not run all of db:upgrade's sequence: the owner claim and the in-hold check are left out, and entry 8 asserts a `db_meta` state the real upgrade never leaves

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID IN-02

**File:** `scripts/check-real-db-migration.ts:1060` (`runUpgradeTransaction(db, work, { migrate, current })`), `:348-354` (entry 8 requires `[{ id: 1, owner_wallet: null }]`), `:1462-1473` (self-test); compare `scripts/db-upgrade.ts:248-254` (`ownerWallet: wallet`, `inHold`)

**Issue:** The WR-56 fix says R9 runs "db:upgrade's own sequence". The real script, however, passes `ownerWallet`, so `UPDATE db_meta SET owner_wallet = ? WHERE id = 1 AND owner_wallet IS NULL` runs inside the transaction. R9 passes no `ownerWallet`, and entry 8 even requires the row to stay unclaimed. The claim step is therefore never exercised on the real copy, and the `db_meta` state R9 proves differs from what the operator's upgrade leaves. The risk is small: one guarded `UPDATE`.

**Fix:** Pass a fixed fixture wallet as `ownerWallet` in R9 and have entry 8 expect exactly that wallet, lower-cased. Or state the exception in the header's step 4 instead of "db:upgrade's own sequence".

### IN-88: A JSDoc block in the realpath mock checker is now detached from its function

**Round 2 (2026-12-07), slice:** R7 (gate tools and seal verifier), reviewer ID IN-03

**File:** `scripts/check-realpath-mocks.ts:280`

**Issue:** The 24-28 change put the `ParsedSources` type and `parseSource` between `/** Check the given files against the AC-02 list. */` and `checkRealpathMocks`. The line now sits directly above a second JSDoc block that documents `ParsedSources`, so editors and generated docs attach the wrong text.

**Fix:** Move the comment down to sit directly above `export function checkRealpathMocks`.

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

## Round 2 ID Map

| ID | Slice | Reviewer ID | Title |
|----|-------|-------------|-------|
| CR-19 | R1 | CR-01 | The bytecode gate trusts a "decoy" EIP-1967 implementation slot; the token's own DELEGATECALL is never checked once an implementation resolves |
| CR-20 | R1 | CR-02 | Escalation and BOT STOPPED alerts still carry the raw, unbounded ethers message (RPC URL with API key, full HTTP body), so they exceed Telegram's limit and are lost, and they leak the RPC key |
| CR-21 | R1 | CR-03 | A resumed position whose anti-rug registration is retried while the chain's resume arm is still backfilling is registered but never added to the live rug-log subscription |
| WR-58 | R1 | WR-01 | The UUPS/upgrade check scans only the implementation; an EIP-1967 proxy that carries its own upgrade function with the owner outside the admin slot passes |
| WR-59 | R1 | WR-02 | A dust V2 pair still hides a token's real pool from a Telegram alpha drop, and the address is then marked processed for good (the V2 sibling of round-1 WR-05) |
| WR-60 | R1 | WR-03 | AUD-BUY-056 is incomplete: refusals inside the lock (risk re-check, unresolved intent, Stop or pause at signing) and the entry-affordability refusal still return `'evaluated'`, so the alpha address is marked processed |
| WR-61 | R1 | WR-04 | Snipes ignore the anti-rug circuit breaker: a chain whose anti-rug exits are suppressed keeps buying new positions |
| WR-62 | R1 | WR-05 | The deliberate public leg checks Stop, pause, breaker and risk before several awaits, not right before it signs (AUD-BUY-044's TOCTOU window) |
| WR-63 | R1 | WR-06 | A Stop whose save failed can never be saved: a second Stop answers "already stopped", and a crash or restart then resumes buying on that chain |
| WR-64 | R1 | WR-07 | The deliberate buy's guard check runs outside its containment; a throw there now shuts the whole fully-started bot down |
| WR-65 | R1 | WR-08 | A dashboard port conflict is found only after positions are armed and DEX listeners are live, and it then shuts the bot down through the uncaught-exception backstop (the operator's current `.env` collides) |
| IN-60 | R1 | IN-01 | Several alerts still embed raw `errText(err)` instead of `alertErrorText` (D-363 applied unevenly) |
| IN-61 | R1 | IN-02 | Escaped alert text (`code=CALL\_EXCEPTION`) is broadcast to the dashboard as is |
| IN-62 | R1 | IN-03 | After a restart with a saved Stop, the HTTP poller's first Start rescans blocks from while the chain was stopped (D-46 versus D-259) |
| IN-63 | R1 | IN-04 | A public-leg refusal reports "no buy was sent" although the private attempts were broadcast |
| CR-22 | R2 | CR-01 | The no-double-sell guard reconciles for a full confirm window under the routine sell's wallet lock, so anti-rug sells of other positions wait behind it (priority lane broken; the window buys no safety) |
| WR-66 | R2 | WR-01 | The partial take-profit's fail-closed attempt recorder throws a takeover-tagged record into the anti-rug taker, so the anti-rug sell sends nothing (T-24-11213 sibling) |
| WR-67 | R2 | WR-02 | decideExitAttempt identifies only the row's first nonce, so a full-sell row that stepped aside to a new nonce is resolved not-landed from the other op's transaction (T-24-11711 class) |
| WR-68 | R2 | WR-03 | An attempt whose created_block fell back to 0 is scanned from genesis, so it never resolves and blocks the position's partial take-profits for good |
| WR-69 | R2 | WR-04 | The public fallback's takeover approvals still skip reset-first, and a lost race re-uses a stale allowance (AUD-EXIT-041/WR-16 sibling sites) |
| WR-70 | R2 | WR-05 | An upgraded fallback whose anti-rug rebuild has no floor releases the wallet lock with its own sell still pending (widened by 10c6d854) |
| WR-71 | R2 | WR-06 | The chain-truth recorder skips 24-27's close rules (the partial dust close and the in-memory pending close) |
| WR-72 | R2 | WR-07 | The anti-rug give-up bound covers one anti-rug ladder, but an upgrade dispatch waits for the in-flight exit and then runs its own handoff ladder |
| IN-64 | R2 | IN-01 | exitLadderBudgetMs omits the exit-time approval escalation and the fallback's reset-first settle |
| IN-65 | R2 | IN-02 | The fallback's approval (and its reset approve(0)) is signed without the budget check right before signing |
| IN-66 | R2 | IN-03 | Already-defended-elsewhere: the V3 fallback still clamps its slippage after D-461 removed the V2 clamps |
| IN-67 | R2 | IN-04 | The per-attempt maps are never pruned when an attempt resolves |
| IN-68 | R2 | IN-05 | Stale comments still name WATCHDOG_BUDGET_MS as the anti-rug exit's bound |
| CR-23 | R3 | CR-01 | An incomplete consumed-nonce scan is retried forever with the wallet lock held: no bound, no stuck mark, no alert, anti-rug blocked |
| CR-24 | R3 | CR-02 | A Flashbots takeover whose builder fanout throws leaves the lender's hashes off the handle, so the no-double-sell guard reads the lender's mining as landed-not-ours and skips the public fallback |
| WR-73 | R3 | WR-01 | A taker hash that never reached the network keeps the lender's D-05 ladder off for the rest of the settle (WR-25's harm on the bloXroute and public takers) |
| WR-74 | R3 | WR-02 | A lost takeover race that surfaces as a broadcast or simulation refusal fails the anti-rug sell instead of re-signing it on the next nonce (late-lender family, D-411) |
| WR-75 | R3 | WR-03 | T-24-11213 sibling: `recordSigned` passes any lender write-ahead failure to the taker, and a take-profit's fail-closed recorder throws on takeover-tagged records |
| WR-76 | R3 | WR-04 | The bloXroute nonce cancel ignores the exit's anti-rug upgrade: an upgraded routine sell stuck behind its own cancel at the routine ceiling has no takeover path (AC-40, D-58 (b)) |
| WR-77 | R3 | WR-05 | The takeover payload's `previousBid` is the lender's bid only, so the next taker of a nonce bids no valid replacement over an earlier taker's still-live transaction |
| WR-78 | R3 | WR-06 | bloXroute takeover retries at the lent nonce ignore the attempt's own previous bid, and since AUD-EXIT-035's per-attempt rebuild a retry is a different transaction at the same price, so it is no valid replacement |
| WR-79 | R3 | WR-07 | The below-bump alert is awaited inside the wallet lock on the raw finality alert, before the bloXroute cancel and the exit's fallback (D-33, an AUD-TX-043/046 gap) |
| WR-80 | R3 | WR-08 | The helper's failure alerts ("resubmit manually", "failing loudly") are sent before the bloXroute cancel finds that the relayed transaction actually landed (D-426: "reported as landed, not failed") |
| WR-81 | R3 | WR-09 | The settle's consumed-nonce scan classifies the consumer by transaction shape only: a cancel's own relayed transaction and an undecided taker transaction both fall through to `nonce-consumed` |
| WR-82 | R3 | WR-10 | A takeover that lands in the helper's reconcile window never settles its grant 'taken': the grant passes to the next priority waiter for a consumed nonce, which settles it 'lost-race' in the lender's name |
| IN-69 | R3 | IN-01 | A grant passed to a second taker records that taker's hash under the first taker's op |
| IN-70 | R3 | IN-02 | `publicFeeOverrides` caps the first tip exactly at the leg's tip ceiling, so every later replacement of that send is below-bump on the tip (IN-25's second half only partly fixed) |
| CR-25 | R4 | CR-01 | An evaluation still running when the next block arrives has its rug event closed as handled-safe; a later `unknown` cannot reopen it, so a timed-out rug read is lost (CR-11 regression through timing) |
| CR-26 | R4 | CR-02 | Backfill and HTTP-poll chunk boundaries count as blocks toward the event retry bound, so a transient error during a restart backfill closes the rug event "unevaluated" within seconds |
| WR-83 | R4 | WR-01 | An open gap short-circuits the coverage check: while a backfill keeps failing nothing re-subscribes or reports the live gap, and a backfill that throws outside its handled paths is never retried |
| WR-84 | R4 | WR-02 | `startChainAntiRugListener` sets `healthState = 'connected'` after its awaits, which overwrites a `disconnected` that arrived meanwhile and suppresses the [WS DISCONNECTED >60s] alert (the CR-13 scenario) |
| WR-85 | R4 | WR-03 | The WR-23 fix covers a close before `#finishAttempt` but not a close during its re-attach: the stale `reconnected` is emitted after the new `disconnected` and clears anti-rug's disconnect window |
| WR-86 | R4 | WR-04 | A deferred arm (owner reconnecting at boot, the CR-13 path) never sets `wsArmed`, so the chain reports `starting` all session and masks `unprotected` and `disconnected` |
| WR-87 | R4 | WR-05 | Each new registration drops the live rug-log subscription before the node has acknowledged the replacement; a refused or slow `eth_subscribe` uncovers every position already held |
| IN-71 | R4 | IN-01 | The owed-window retry and the reconnect backfill are mutually exclusive in one direction only |
| IN-72 | R4 | IN-02 | Bare `httpProvider.off('block', ...)` calls remain in the V3 grace and Collect paths |
| IN-73 | R4 | IN-03 | The V3 grace watcher's failure fallback depends on the rug-event ticker, whose own failed install is recorded as installed, never retried and never alerted |
| IN-74 | R4 | IN-04 | `blockListenerAlerted` grows without bound |
| CR-27 | R5 | CR-01 | db:upgrade (and the new boot) cannot detect a running bot of the build that wrote the schema-7 database, so the upgrade can commit under it |
| WR-88 | R5 | WR-01 | The fix for CR-17 set fixed minimums on the nonce-lock wait keys, derived from other keys' defaults, with no cross-key rule; even at the defaults the repo's own arithmetic gives a legitimate hold longer than the bound |
| WR-89 | R5 | WR-02 | `MEV_CONFIRM_WINDOW_MS` moved onto the strict parser but keeps min 1 ms, so the seconds-for-milliseconds mistake CR-17 named (`45`) still passes boot and preflight |
| IN-75 | R5 | IN-01 | The db-upgrade header still says the `'mainnet'` rewrite runs after the schema steps |
| IN-76 | R5 | IN-02 | The owner claim's outcome is never checked or reported, so an upgrade of a database another wallet owns, or one whose `db_meta` row is missing, prints success |
| IN-77 | R5 | IN-03 | The preflight probe copy has no IN-30 retry, while the boot's probe now does |
| WR-90 | R6 | WR-01 | The Emergency Sell All summary counts `skipped` positions as not held: "0 of 3 sold, 0 still held, 3 skipped" |
| WR-91 | R6 | WR-02 | The job clears a position's exit-monitor timers before computing its budget; a throw there leaves the position held with no exit poll |
| WR-92 | R6 | WR-03 | The rebuilt "Total P&L" card still adds each open position's realized P&L, which for an unsold position is its whole cost as a loss |
| WR-93 | R6 | WR-04 | The Stop note and the Stop dialog say anti-rug "protects" held positions while anti-rug is in dry-run (the default) or halted by a tripped breaker |
| WR-94 | R6 | WR-05 | The chains' anti-rug states are never re-read after a reconnect, so a missed push leaves "connected" and "protects" on screen indefinitely; the new `/api/health/detail` is read by nothing |
| WR-95 | R6 | WR-06 | Every 5 s `positions_update` push wipes each position's anti-rug badge, so "exit FAILED", "halted" and "would-have-sold" vanish and read "unmonitored" |
| WR-96 | R6 | WR-07 | The 24h P&L card reads "+0.0000" whenever `/health` answers 503 (any chain's RPC degraded) or a request fails; Total Exposure reads "0.0000" the same way |
| WR-97 | R6 | WR-08 | The Force Sell dialog cannot be dismissed while its unbounded sale runs, and it covers the whole dashboard, Emergency Sell All and Pause included |
| WR-98 | R6 | WR-09 | The only page-level ErrorBoundary wraps all routes above the Layout and the socket provider and is never reset on navigation |
| WR-99 | R6 | WR-10 | Impossible-state guard: `LivePosition.tradeId` is typed `number \| null` and null-checked, but it is now always the row's `buy_id` |
| IN-78 | R6 | IN-01 | UI-REVIEW item 19 (a failed-held job row looks like a sold row): judged; presentation only, no false statement |
| IN-79 | R6 | IN-02 | A job reads finished while a given-up row's exit is still running and holding the token's sell lock; a press in that window fails that position |
| IN-80 | R6 | IN-03 | The dashboard ignores `reused` and `addedCount` from the Emergency Sell All answer |
| IN-81 | R6 | IN-04 | A job that finished while the page was closed or reloading leaves no trace in the dashboard |
| IN-82 | R6 | IN-05 | Job polling treats an expired session (401) as a network blink and retries forever |
| IN-83 | R6 | IN-06 | Force Sell's failure text says "The position may still be open" when the server reports it closed (`closed: true`) or already closed (404) |
| IN-84 | R6 | IN-07 | `/api/health/detail` reports a failed anti-rug health read as `starting` (yellow), while the detector reports the same failure as `unprotected` (red) |
| IN-85 | R6 | IN-08 | The exposure donut sizes ETH and BNB slices against each other |
| CR-28 | R7 | CR-01 | The signing census checks only the wallet half of the `(chain, wallet)` lock key, so a lock under the wrong chain passes as locked and tied |
| WR-100 | R7 | WR-01 | In the flip gate, one failed test explains every other failure signal, so a named flip hides file-level hook errors, extra errors on the flipping test, and non-banner exit failures |
| WR-101 | R7 | WR-02 | On the real 7 to 18 range, R9 never checks the `trades` columns `status` and `amount_in` row by row, because the new content-hash rule exempts `trades` and the per-version entries judge those columns only in aggregate |
| IN-86 | R7 | IN-01 | R9's single-step "every other table unchanged" checks compare against `preTables` before the 'mainnet' rewrite, so a single-step copy holding 'mainnet' rows fails falsely on `trades` |
| IN-87 | R7 | IN-02 | R9 still does not run all of db:upgrade's sequence: the owner claim and the in-hold check are left out, and entry 8 asserts a `db_meta` state the real upgrade never leaves |
| IN-88 | R7 | IN-03 | A JSDoc block in the realpath mock checker is now detached from its function |

## Round 2 Read Logs

### Round 2 R1: buy path and boot

| File | Read |
|------|------|
| `C:/Users/jackc/AppData/Local/Temp/claude/s/648985752346/scratchpad/cr-R1.txt` | in full |
| `src/bot.ts` (6149 lines) | in full, end to end, plus `git diff 27fa2d87..HEAD` (hunk list and removed lines) |
| `src/chainStop.ts` | in full |
| `src/alphaDrop.ts` | in full |
| `src/config.ts` | in full |
| `src/main.ts` | in full |
| `src/telegramListener.ts` | in full |
| `src/utils/boundedRequest.ts` | in full |
| `src/utils/honeypot/bytecodeScan.ts` | in full |
| `src/utils/notifier.ts` | in full |
| `src/utils/safetyProviders/goplus.ts` | in full |
| `src/utils/safetyProviders/mudra.ts` | in full |
| `src/utils/safetyProviders/unicrypt.ts` | in full |
| `src/utils/telegramMarkdown.ts` | in full |
| `src/utils/tokenSafety.ts` | in full |
| `.planning/phases/24-capital-safety-fixes/24-CONTEXT.md` | lines 199-362 (rulings mid-phase grepped by decision head; "Rulings at the phase gates" D-598..D-623 in full); D-01, D-02, D-12, D-26, D-39, D-46, D-57, D-256..D-259, D-569 read |
| `.planning/phases/24-capital-safety-fixes/24-REVIEW.md` | R1 summary (125-145), R1 CR-01..CR-04 (290-420), R1 WR-01..WR-09 and IN-01..IN-08 (728-850, 1496-1590); breaker grep |
| `.planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md` | deferred rows and the table at 560-600 |
| `.planning/phases/24-capital-safety-fixes/24-SECURITY.md` | "Open at the Block Threshold" (408-447) |
| `.planning/phases/24-capital-safety-fixes/24-25-SUMMARY.md` | in full |
| `.planning/phases/24-capital-safety-fixes/24-30-SUMMARY.md` | in full |
| `.planning/phases/24-capital-safety-fixes/24-28-SUMMARY.md` | grep (chain stop, D-259) |
| `~/.claude/gsd-core/references/necessity-review.md` | in full |
| `src/utils/txManager.ts` | `createMevStrategy`, `escalatePrivateBuy` (25-60, 355-411), rebuild wiring (grep) |
| `src/utils/mevStrategies/reconciliation.ts` | `attemptRequest` (570-600) |
| `src/utils/walletNonceScan.ts` | in full |
| `src/utils/db.ts` | `parseIntentHashes`, `ownIntentHashes`, `appendIntentHash` (679-715), `chain_stop` statements (1051-1053) |
| `src/utils/withTimeout.ts` | lines 1-60 |
| `src/utils/redact.ts` | exported function list |
| `src/utils/provider.ts` | owner `current` lifecycle (295-320, 400-440, 540-575) |
| `src/chainRegistry.ts` | `mevStrategy` and enable checks (885-950), `createChainContext` (1020-1045), DEX names |
| `src/utils/envNumber.ts` | `FACTORY_RESCAN_BLOCKS` (490-505) |
| `src/riskManager.ts` | `canSnipe`/`canSnipeChecked` (341-420), breaker grep |
| `src/anti-rug/detector.ts` | `registerAntiRugPosition` deferArm (1030-1075), `startChainAntiRugListener` (1189-1310), `refreshRugLogSubscription` (1411-1440), `noteBootCheckpoint` (1881-1884) |
| `src/anti-rug/exitTrigger.ts` | header (14-40) and breaker gate (280-300) |
| `src/api/routes/chains.ts` | Stop and Start handlers (135-215) |
| `src/api/server.ts` | bind and close (195-235); `'error'` listener grep |
| `node_modules/telegram/client/updates.js` | `_dispatchUpdate` (109-160) |
| `node_modules/ethers/lib.commonjs/utils/fetch.js` | `assertOk` (820-850) |
| `node_modules/ethers/lib.commonjs/utils/errors.js` | `makeError` (100-140, grep) |

_Reviewed: 2026-12-07T14:00:09Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R2: exit engine

| File | Read |
|------|------|
| C:/Users/jackc/AppData/Local/Temp/claude/s/648985752346/scratchpad/cr-R2.txt | in full |
| src/anti-rug/exitTrigger.ts | in full (398 lines) |
| src/exitEngine.ts | in full, end to end (5,382 lines: 1-450, 450-1000, 1000-1299, 1299-1698, 1698-2117, 2117-2536, 2536-2955, 2955-3284, 3284-3703, 3703-4032, 4032-4291, 4291-4570, 4570-4909, 4909-5382) |
| src/utils/exitBudget.ts | in full (143 lines) |
| src/utils/exitManager.ts | in full (465 lines) |
| src/utils/exitWatchdog.ts | in full (118 lines) |
| src/utils/privateApproval.ts | in full (223 lines) |
| src/utils/walletNonceScan.ts | in full (40 lines) |
| `git diff 27fa2d87..HEAD` for the 7 files | in full for the 5 small files; the hunk list for src/exitEngine.ts (every hunk then read in its whole-file context) |
| .planning/phases/24-capital-safety-fixes/24-CONTEXT.md | partial: "Rulings at the phase gates" D-598..D-623 in full (:252-258), canonical refs and deferred list |
| .planning/phases/24-capital-safety-fixes/24-REVIEW.md | partial: R2 summary (:145-160), CR-05..CR-09, WR-10..WR-17, IN-09..IN-14 in full |
| .planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md | partial: deferred rows and the R2 rows (CR-05..09, WR-10..17, IN-09..14) |
| .planning/phases/24-capital-safety-fixes/24-SECURITY.md | partial: "Open at the Block Threshold" (:408-420) in full |
| .planning/phases/24-capital-safety-fixes/24-30-SUMMARY.md | in full |
| .planning/phases/24-capital-safety-fixes/24-27-SUMMARY.md | partial: decisions D-446..D-488 (:120-160) and grep for the guard |
| ~/.claude/gsd-core/references/necessity-review.md | in full |
| src/utils/txManager.ts | partial: escalatePrivateSell (:216-285) |
| src/utils/mevStrategies/reconciliation.ts | partial: :939-941, :1245-1320, :1570-1700 |
| src/utils/mevStrategies/bloxroute.ts | partial: :40-80, :280-305, :420-560 |
| src/utils/mevStrategies/passthrough.ts | partial: :190-300 |
| src/utils/txSettle.ts | partial: :278-300, :545-600, :655-680 |
| src/utils/mevStrategies/flashbots.ts | partial: bundleTargetBlocks (:124-126) |
| src/utils/envNumber.ts | partial: RPC_TIMEOUT_MS, NONCE_LOCK_*_WAIT_MS, PUBLIC_TX_WAIT_MS, MEV_CONFIRM_WINDOW_MS, MEV_SELL_FALLBACK_ATTEMPTS, MEV_BUY_TARGET_BLOCKS |
| src/utils/db.ts | partial: updateTradeStatus (:130), resetExitFailures (:493-498), appendExitAttemptHash, hasUnresolvedExitAttempt, selectClosedTradeExitStates / deleteClosedTradeExitStates (:1293-1353) |
| src/bot.ts | grep only (:5668, the worker watchdog install) |

_Reviewed: 2026-12-07T14:00:05Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R3: wallet lock, settle and relays

| File | Read | Notes |
|------|------|-------|
| C:/Users/jackc/AppData/Local/Temp/claude/s/648985752346/scratchpad/cr-R3.txt | full | file list |
| src/utils/nonceAuthority.ts | full (990 lines) + full diff since 27fa2d87 | |
| src/utils/txSettle.ts | full (769 lines) | diff via whole-file read |
| src/utils/mevStrategies/bloxroute.ts | full (516 lines) + diff (first 150 lines) | |
| src/utils/mevStrategies/passthrough.ts | full (355 lines) + diff | |
| src/utils/mevStrategies/reconciliation.ts | full (1792 lines, three chunks) | |
| src/utils/mevStrategies/flashbots.ts | full (697 lines) | |
| src/utils/mevStrategies/types.ts | full (328 lines) + diff | |
| src/utils/txManager.ts | full (411 lines) + diff | |
| src/exitEngine.ts | partial: 595-744 (takeoverInput, sendAsTakeover, settleExitSend), 3236-3385 (private sell, guard), 3750-3900 (ExitAttemptRecorder), grep for failClosed / lastLenderHashes / withNonceLock | cross-file trace |
| src/bot.ts | partial: 430-560 (submitBuyTx, intent onSigned), 1527-1560 (deliberate intentHook), grep for onSigned / withNonceLock | cross-file trace |
| src/utils/notifier.ts | partial: 80-160 | alert await/timeout behaviour |
| src/anti-rug, src/api/emergencyJob.ts, src/utils/privateApproval.ts | grep only (lock call sites and chain args) | per-chain key consistency |
| .planning/phases/24-capital-safety-fixes/24-CONTEXT.md | partial: D-04, D-05, D-57, D-58, D-257, D-426 lines; 236-362 (D-256..D-623, including the phase-gate rulings D-598..D-623) | D-429 not found by its number |
| .planning/phases/24-capital-safety-fixes/24-REVIEW.md | partial: 1-80 (frontmatter), CR-14..CR-16, WR-24..WR-28, IN-21..IN-25 | round-1 slice findings, not re-reported |
| .planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md | grep for deferred / Phase 29 rows in this slice | only IN-31 is deferred; not in these files |
| .planning/phases/24-capital-safety-fixes/24-SECURITY.md | partial: summary and "Open at the Block Threshold" heading | T-24-11213 treated as known |
| ~/.claude/gsd-core/references/necessity-review.md | full | no necessity findings |

The 24-26 and 24-30 SUMMARY files were not opened. The commit log `git log 27fa2d87..HEAD` over these eight files, and the per-file diffs, were used instead.

_Reviewed: 2026-12-07T13:57:25Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R4: anti-rug and WebSocket owner

| File | Read | Notes |
| --- | --- | --- |
| C:/Users/jackc/AppData/Local/Temp/claude/s/648985752346/scratchpad/cr-R4.txt | in full | the file list |
| src/anti-rug/detector.ts | in full (1-3643, at HEAD) | plus `git diff 27fa2d87..HEAD` (hunk list, runBackfill hunks in full) |
| src/anti-rug/types.ts | in full (1-240) | |
| src/utils/provider.ts | in full (1-1015, at HEAD) | plus `git diff 27fa2d87..HEAD` in full |
| .planning/phases/24-capital-safety-fixes/24-REVIEW.md | partial | R3 slice summary, CR-10..CR-13, WR-18..WR-23, IN-02, IN-17, IN-18, the heading index |
| .planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md | partial | grep of deferred rows and of CR-10..13, WR-18..23, IN-17/18 |
| .planning/phases/24-capital-safety-fixes/24-CONTEXT.md | partial | D-40..D-45, D-453, D-598..D-601, D-623 |
| .planning/phases/24-capital-safety-fixes/24-24-SUMMARY.md | lines 30-153 | findings table, decisions D-318..D-353, deviations |
| src/bot.ts | partial | 3110-3160 (DEX subscriber backfill), 5340-5480 (resume Step 3/4 helpers, retries), grep for callers |
| src/chainRegistry.ts | grep only | retryBlocks, backfill cap/max, confirmBlocks, blockTimeMs defaults |
| src/config.ts, src/utils/envNumber.ts | grep only | RPC_TIMEOUT_MS default 15000 |
| src/utils/notifier.ts | lines 97-167 | sendCtxAlert/postTelegram error handling |
| ~/.claude/gsd-core/references/necessity-review.md | in full | |

_Reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R5: database, settings, risk and redaction

| File | Lines read | How |
|---|---|---|
| `C:/Users/jackc/AppData/Local/Temp/claude/s/648985752346/scratchpad/cr-R5.txt` | 1-10 (all) | Read |
| `.env.example` | 1-353 (all) and diff vs 27fa2d87 | Read (2 ranges), git diff |
| `scripts/db-upgrade.ts` | 1-293 (all) and diff vs 27fa2d87 | cat -n, git diff |
| `src/preflight.ts` | 1-899, 900-1060, 1060-1119 (all) and diff vs 27fa2d87 | Read (3 ranges), sed, git diff |
| `src/riskManager.ts` | 1-617 (all) and diff vs 27fa2d87 | Read, git diff |
| `src/utils/db.ts` | 1-1615 (all) and diff vs 27fa2d87 | Read (3 ranges), git diff |
| `src/utils/dbPath.ts` | 1-512 (all) and diff vs 27fa2d87 | Read, git diff |
| `src/utils/dbSchema.ts` | 1-838 (all) and diff vs 27fa2d87 | Read, git diff |
| `src/utils/dbUpgrade.ts` | 1-100 (all; new since base) | cat -n |
| `src/utils/envNumber.ts` | 1-1283 (all) and diff vs 27fa2d87 | Read (3 ranges), git diff |
| `src/utils/redact.ts` | 1-240 (all) and diff vs 27fa2d87 | Read, git diff |

Read outside the slice for call chains, not in full:
- `src/utils/processLock.ts`: grep for the lock folder, `defaultLockDir` at HEAD (:88-120), and `3b7f30c1:src/utils/processLock.ts` (1-40, 81-96).
- `src/main.ts`: 1-260 via grep and sed (110-260 read).
- `src/utils/logger.ts`: 1-10.
- `src/utils/exitBudget.ts`: 80-143.
- `src/utils/mevStrategies/reconciliation.ts`: 331-354, 745-780, 925-941, 1788-1792.
- `src/utils/nonceAuthority.ts`: 70-120.
- Grep for `takeover`, `cancel` and `ownIntentHashes` across `src/`.
- Grep for the MEV keys and `assertEnvNumbers` across `src/`.
- `scripts/db-init.ts` and `scripts/check-real-db-migration.ts`: grep for `migrateSchema`, `BEGIN` and transactions.

Planning documents:
- `24-REVIEW.md`: R5 summary (196-235, 2330-2360) and findings CR-17, WR-30..WR-35, IN-26..IN-34.
- `24-REVIEW-DISPOSITION.md`: the deferred rows.
- `24-CONTEXT.md`: D-07 and D-24 lines, and a grep for the lock folder.
- `24-FIX-PROTOCOL.md`: 182-183.
- `24-23-SUMMARY.md`: grep for deviations and carried items.
- `~/.claude/gsd-core/references/necessity-review.md`: all.

`.env` and `data/` were not opened. The repo root was listed only to confirm that no `.bot-state.json` is present (`.bot-state.json.bak` is).

_Reviewed: 2026-12-07T13:55:11Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R6: API and dashboard

All files in my list, read in full at HEAD, each with `git diff 27fa2d87..HEAD`:
- src/api/emergencyJob.ts: full
- src/api/helpers/positions.ts: full
- src/api/routes/chains.ts: full
- src/api/routes/controls.ts: full
- src/api/routes/health.ts: full
- src/api/routes/risk.ts: full
- src/api/server.ts: full
- src/api/ws/handler.ts: full
- dashboard/src/App.tsx: full
- dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx: full
- dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx: full
- dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx: full
- dashboard/src/components/ConfirmDialog.tsx: full
- dashboard/src/components/EmergencyJobPanel.tsx: full
- dashboard/src/components/ErrorBoundary.tsx: full
- dashboard/src/components/ExposureDonut.tsx: full
- dashboard/src/components/PauseBanner.tsx: full
- dashboard/src/components/PnLChart.tsx: full
- dashboard/src/components/PositionTable.tsx: full
- dashboard/src/hooks/useWebSocket.ts: full
- dashboard/src/hooks/WebSocketContext.tsx: full
- dashboard/src/lib/antiRugSurfaces.ts: full
- dashboard/src/lib/copyText.ts: full
- dashboard/src/lib/currencyFigures.ts: full
- dashboard/src/lib/dryRunRows.ts: full
- dashboard/src/lib/emergencyJob.ts: full
- dashboard/src/lib/forceSellDialog.ts: full
- dashboard/src/lib/pauseState.ts: full
- dashboard/src/lib/positionRows.ts: full
- dashboard/src/lib/restHydration.ts: full
- dashboard/src/lib/socketLoop.ts: full
- dashboard/src/lib/stopNote.ts: full
- dashboard/src/pages/ChainControls.tsx: full
- dashboard/src/pages/Overview.tsx: full
- dashboard/src/pages/RiskExposure.tsx: full
- dashboard/src/types/api.ts: full

Cross-file context (call chains):
- src/chainStop.ts: full
- dashboard/src/hooks/useApi.ts: full
- src/api/routes/positions.ts: full
- src/utils/nativeCurrency.ts: full
- dashboard/src/utils/formatters.ts: lines 1-80 (all the formatters used here)
- src/bot.ts: 3275-3360 (poller tick and begin on a saved stop)
- src/utils/exitBudget.ts: grep of the ticket, bodyEntered and sellSigned fields, and `dashboardSellBudgetMs` / `exitLadderBudgetMs` (lines 113-143)
- src/utils/nonceAuthority.ts: `nonceLockHolderOp`, `ticketLockWait` (959-974)
- src/exitEngine.ts: grep of the CR-08 re-arm (2791-2795, 2899-2922)
- src/anti-rug/detector.ts: 1365-1385, 1675-1720 (`chain_ws_health_change` emitters); grep of the `antirug_state_update` emitters (exitTrigger.ts:258, 379)
- src/utils/mevStrategies/reconciliation.ts: grep (buildReconcileConfig throw at 751)
- src/riskManager.ts: `getPortfolioExposure` (600-617), the `nativeCurrencyOf` re-export
- src/utils/db.ts: grep of `realized_pnl` and `buy_id` (285, 298, 348)
- .env.example: grep of `ANTIRUG_LIVE_EXECUTE` (148, 162, 176, 190)

Planning context:
- 24-REVIEW.md: R6 slice summary (220-261), WR-35..WR-54 (1100-1440), IN-35..IN-54 (1830-2024)
- 24-REVIEW-DISPOSITION.md: deferred rows and the R6 rows
- 24-UI-REVIEW.md: full
- 24-CONTEXT.md: D-21, D-23, D-39, D-43..D-48, D-58, D-259, D-598..D-601, D-623
- 24-28-SUMMARY.md: grep (D-541..D-552, API shape changes)
- $HOME/.claude/gsd-core/references/necessity-review.md: full

_Reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Round 2 R7: gate tools and seal verifier

- `scripts/check-commit-taxonomy.ts`: read **in full** (lines 1-1437), including every self-test case. Also read the full diff `27fa2d87..HEAD` (5d6ce15f WR-57, fd701346 Fixture export, 8e985e05 and 17527775 D-499).
- `scripts/check-knownbug-flips.ts`: read **in full** (1-503), plus the full diff (7cd5ee37 WR-54, 9839fa39 IN-55). I checked these called modules:
  - `scripts/verify-prod-untouched.ts`: grep of its exit-status passthrough, lines 58 and 849-913;
  - the Vitest 4.1.1 JSON reporter source: `node_modules/vitest/dist/chunks/index.DXMFO5MJ.js`, lines 3700-3800 (how `success` and file `message` are computed);
  - the Vitest close path: `cli-api.BUXBO6jS.js`, lines 13874-13905 (global teardown errors);
  - callers: `test/realpath/triage/AUD-SCRIPTS-012.test.ts` and `AUD-SCRIPTS-017.test.ts` (grep), and `24-FIX-PROTOCOL.md` lines 65 and 148.
- `scripts/check-real-db-migration.ts`: read **in full** (1-1489 directly, plus every self-test hunk from 1489 to the end through the full diff). Changes covered: a34cc6e6 WR-56, e8a9111d WR-55, 3125bea6 IN-58, 1c4e48e6, 335230fa schema 18. Called modules checked:
  - `src/utils/dbUpgrade.ts` (whole file);
  - `src/utils/dbSchema.ts`: `normalizeLegacyMainnetRowsOn` at 836-838 and `runLegacyDataUpgrade` at 778-818;
  - `scripts/db-upgrade.ts`: caller, lines 245-260 and 280-284;
  - `scripts/backup-state.ts`: grep for `.bot-state.json.bak`.
- `scripts/check-realpath-mocks.ts`: read **in full** (1-778), plus the full diff (1915555a). Called function checked: `resolveSpecifier` in `scripts/check-vi-mock-paths.ts`, lines 125-149.
- `scripts/check-signing-census.ts`: **changed hunks plus their enclosing functions** (the full diff of 248eab01). Read `isLockCall` (602-611), `hop` (613-620), the arg-position resolution (around 760-770), the lock-status result (800-815), `compareAtLock` and `tieWalk` (934-966), and every changed fixture. Callers of the lock in src: grep of all 14 `withNonceLock(` call sites, `src/bot.ts` 1568-1580, and `src/utils/nonceAuthority.ts` 852-864.
- `scripts/red-proof-conversions.ts`: **changed hunk plus its enclosing row** (abf3dc0f). Verified that each new `find` occurs exactly once in `src/bot.ts` (lines 443 and 523) and that the tool enforces exactly-once (grep, lines 32, 182, 1068 and 1475).
- `scripts/revert-proof.ts`: **changed hunks plus the whole enclosing function** `validateProofRecord` (440-550, c9299443 CR-18). Also the `realRunner` rename hunk (962f3195) and the new self-test hunk.
- `scripts/fork-capture.ts`: **changed hunk plus its enclosing function** `captureV3RugTx` (368-395, a0540aec IN-57). Read every caller: lines 480, 631, 663 and 678, plus the `all` command at 647-688.
- `.planning/audit/tools/seal-verify.ts`: **changed hunks** (632aed89 ESC-SECRET-05: the `REVIEWED_HITS` entry and the self-test count) plus the functions that use them: `sameLocation` and `checkReviewedList` (724-751), `applyReviewed` and `rulingAt` (754-768), the seal-record reviewed-hit check (1200-1229), the post-seal scan check (1273-1292) and `phaseScan` (2009-2033).
- Context read:
  - the cr-R7.txt file list;
  - `24-CONTEXT.md`: D-251, D-499, D-598..D-601 and D-623 (grep; D-225 and D-593..D-597 are not present as headed decisions);
  - `.planning/audit/escalations/ESC-SECRET-04.json` and `ESC-SECRET-05.json` (full);
  - `24-REVIEW.md` round 1: CR-18, WR-54..WR-57, IN-52..IN-59 and the slice note at line 123;
  - `24-REVIEW-DISPOSITION.md`: rows CR-18, WR-54..57 and IN-52..59 (IN-52, IN-53, IN-56 and IN-59 are deferred to Phase 29 and not re-reported);
  - SUMMARYs 24-22 and 24-28 (grep for the gate-tool decisions D-268..D-285, D-499 and D-516..D-517);
  - `$HOME/.claude/gsd-core/references/necessity-review.md`. No necessity findings: the dead `success` branch in WR-01 reads a file given on the command line, which is a trust boundary, so it is reported as a correctness gap.

---

_Reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2 Files Reviewed

- .env.example
- .planning/audit/tools/seal-verify.ts
- dashboard/src/App.tsx
- dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx
- dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
- dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
- dashboard/src/components/ConfirmDialog.tsx
- dashboard/src/components/EmergencyJobPanel.tsx
- dashboard/src/components/ErrorBoundary.tsx
- dashboard/src/components/ExposureDonut.tsx
- dashboard/src/components/PauseBanner.tsx
- dashboard/src/components/PnLChart.tsx
- dashboard/src/components/PositionTable.tsx
- dashboard/src/hooks/useWebSocket.ts
- dashboard/src/hooks/WebSocketContext.tsx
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
- scripts/check-commit-taxonomy.ts
- scripts/check-knownbug-flips.ts
- scripts/check-real-db-migration.ts
- scripts/check-realpath-mocks.ts
- scripts/check-signing-census.ts
- scripts/db-upgrade.ts
- scripts/fork-capture.ts
- scripts/red-proof-conversions.ts
- scripts/revert-proof.ts
- src/alphaDrop.ts
- src/anti-rug/detector.ts
- src/anti-rug/exitTrigger.ts
- src/anti-rug/types.ts
- src/api/emergencyJob.ts
- src/api/helpers/positions.ts
- src/api/routes/chains.ts
- src/api/routes/controls.ts
- src/api/routes/health.ts
- src/api/routes/risk.ts
- src/api/server.ts
- src/api/ws/handler.ts
- src/bot.ts
- src/chainStop.ts
- src/config.ts
- src/exitEngine.ts
- src/main.ts
- src/preflight.ts
- src/riskManager.ts
- src/telegramListener.ts
- src/utils/boundedRequest.ts
- src/utils/db.ts
- src/utils/dbPath.ts
- src/utils/dbSchema.ts
- src/utils/dbUpgrade.ts
- src/utils/envNumber.ts
- src/utils/exitBudget.ts
- src/utils/exitManager.ts
- src/utils/exitWatchdog.ts
- src/utils/honeypot/bytecodeScan.ts
- src/utils/mevStrategies/bloxroute.ts
- src/utils/mevStrategies/flashbots.ts
- src/utils/mevStrategies/passthrough.ts
- src/utils/mevStrategies/reconciliation.ts
- src/utils/mevStrategies/types.ts
- src/utils/nonceAuthority.ts
- src/utils/notifier.ts
- src/utils/privateApproval.ts
- src/utils/provider.ts
- src/utils/redact.ts
- src/utils/safetyProviders/goplus.ts
- src/utils/safetyProviders/mudra.ts
- src/utils/safetyProviders/unicrypt.ts
- src/utils/telegramMarkdown.ts
- src/utils/tokenSafety.ts
- src/utils/txManager.ts
- src/utils/txSettle.ts
- src/utils/walletNonceScan.ts

## Round 3 (2026-12-08): plan 24-31's fixes

One gsd-code-reviewer read `git diff d9e0ea52..HEAD -- src scripts` (22 files, 1,611 insertions and 323 deletions), each changed function and its direct callers, and the round-2 entry of every ID 24-31 fixed. It read no test files and ran nothing. Operator ruling D-670 applies: only a new critical is fixed in Phase 24; every new warning and info item is deferred to Phase 29. Round 3 IDs continue the numbering (WR-102, IN-89..IN-93; the reviewer's own IDs were WR-01 and IN-01..IN-05).

Round 3 totals: 0 critical, 1 warning, 5 info (6). Every round-2 fix 24-31 made holds (table below).

Narrow pass over plan 24-31's production changes (22 files, 1,611 insertions and 323 deletions). Every fixed ID's round-2 entry was read, and each changed function was traced through its direct callers wherever the change alters behavior they rely on.

**Result: no new critical bug.** Every fix achieves what its round-2 entry required. One warning: the CR-23 change opens a narrow new path, on passthrough chains only, where a lender that mined is read as landed-not-ours. Five info items. None re-reports a 24-REVIEW.md or disposition ID. Where an item extends a known deferred ID, it says which one.

### Round 3: Critical Issues

None.

### Round 3: Warnings

- **WR-102** `src/utils/txSettle.ts:694-701,733` with `src/utils/mevStrategies/passthrough.ts:334-335`. This is a side effect of the CR-23 fix (AUD-TX-054). After PUBLIC_TX_WAIT_MS (default 60 s) of attribution failures, the settle now returns `nonce-consumed` with hash null. Before 24-31 it kept looping until it found the lender's receipt and returned `lost-race`. A passthrough taker (Base/Arbitrum, D-57) passes that result on as `{ signedTxHash: tx.hash, nativeConfirmed: false }` with no `lenderHashes`. Flashbots does attach them (`flashbots.ts:388`), and so does bloXroute (`bloxroute.ts:271`).
  - What happens next: the helper's reconcile, and then the guard's window-0 reconcile (`exitEngine.ts` afterMiss, `lastLenderHashes` undefined), both read the lender's mined transaction as `landed-not-ours`. That sets `privateInclusionInconclusive`, and the anti-rug public fallback is deferred to the next poll, with the [EXIT GUARD] alert.
  - When it can happen: one nonce read must see the nonce consumed, and then every receipt read must fail for 60 s.
  - The harm is the same class as CR-24. It is graded warning because of that precondition and because the exit is deferred, not lost.
  - Fix: on the passthrough taker path, return `lenderHashes: tk.priorHashes` whenever `tk !== null` and the settle did not report `lost-race`, as the other two strategies do.

### Round 3: Info

- **IN-89** `src/bot.ts:4560-4569`. The doc comment on `alertErrorText` says "Every alert that embeds an error message's text goes through here". That is not true. Besides IN-60's listed sites (known, deferred), two sites outside IN-60's list still embed raw RPC error text:
  - `src/exitEngine.ts:2921` (`rearmPollOrAlert`, the raw `err.message`);
  - `src/bot.ts:1860` (`sanitizeReason`: 120 characters, not redacted, so it can carry the start of an ethers `requestUrl`).

  Add both to IN-60's Phase 29 carry.
- **IN-90** `src/utils/honeypot/bytecodeScan.ts:166-178` (`PLAIN_EFFECTS` 0x55) and `:244`. `delegatesOnlyToImplementationSlot` treats SSTORE as an ordinary operation. So an EIP-1967 token whose own code writes the implementation slot under any selector, with its owner kept outside the admin slot, still passes as immutable. This extends WR-58 (deferred) beyond the two UUPS selectors its planned fix checks. A reachable SSTORE whose key is the constant implementation slot, or an unknown key, should fail the proof.
- **IN-91** `src/utils/notifier.ts:102-104` (`boundAlertText`). The cut counts UTF-16 code units. If an alert over 4000 characters has an astral character (such as an emoji) exactly at the cut, the cut splits it and leaves a lone surrogate. Telegram can then refuse both the Markdown send and the plain-text resend.
- **IN-92** `src/anti-rug/detector.ts:505-541,572-582`. This is a side effect of the CR-26 fix. Backfill and HTTP-poll chunk ends no longer count toward `retryBlocks`, so only the rug-event ticker's real heads do. On a chain whose ticker could not be installed (`logTickerFailed`), an owed evaluation now never reaches `retryBlocks`:
  - the event stays open;
  - its rerun repeats at every poll chunk with no end;
  - [ANTI-RUG EVALUATION FAILED] never fires.

  Before 24-31 the chunk ends counted, so the bound was reached. Consider counting chunk ends whenever no ticker is installed.
- **IN-93** `src/utils/processLock.ts:325-351` (`legacyPerUserLockDirs`). The function calls `os.userInfo()`, which throws on a host user with no passwd entry (Linux containers). The boot and db:upgrade then refuse permanently with PROCESS_LOCK_MECHANISM, and there is no override (NAC-05). This only affects availability.

### Round 3: Fixes confirmed

| ID | Holds? | Note |
|---|---|---|
| CR-19 | holds | Decoy slot: the gate now requires the token's own delegation to go to `sload(IMPL)`. CALLCODE now counts as a delegation. The upgrade-in-own-code class stays with WR-58 (see IN-90). |
| CR-20 | holds | `escalate`, both BOT STOPPED backstops, `alertAntiRugNotArmed` and the arm-failed alert now redact, then bound, then escape. The notifier bounds every alert at 4000 characters, for Telegram and the dashboard. The remaining raw sites are IN-60 (known) plus IN-89. |
| CR-21 | holds | `resumeArming` tracks both the first arm and the arm retry. A deferred retry waits for the arm, refreshes the subscription, alerts "armed late", and retries the refresh every block. |
| CR-22 | holds | No second confirm window. The wait for the last target block is bounded from `lastTargetPlannedAt`, then one window-0 reconcile. The handle fields are written before the fan-out and cleared on decided-not-landed. A late landing cannot double-sell: either the fallback uses the same nonce or the balance re-read stops it. |
| CR-23 | holds | Attribution is bounded by time from `consumedSeenAt`, through failed nonce reads, and is reset on a reorg. The lock is released with a null hash. Every caller decides a null hash from chain truth: the exit by its balance, the deliberate buy and snipes by the intent, bloXroute by `keepHandle`. Side effect: WR-102. |
| CR-24 | holds | The Flashbots handle gets `lenderHashes` on both the timeout path and the post-sendBundle path, before the fan-out. bloXroute and passthrough have no throw point between send and return (passthrough's settle decides its lender itself; see WR-102). |
| CR-25 | holds | `evaluating` keeps the event open in `dispatchEvent` and in the V3 grace timeout, which also gets `markInFlight` (a refcount). `markUnknown` reopens a `closed-safe` event. |
| CR-26 | holds | Backfill and poller chunk closes pass `replay`, which neither counts nor moves `lastBlock`. Real ticker heads count. Side effect: IN-92. |
| CR-27 | holds | The boot and db:upgrade both check the 3b7f30c1 per-user lock read-only. The legacy build holds an EXCLUSIVE lock after its write (BEGIN EXCLUSIVE + INSERT), so the read gets BUSY. The exclusive-mode probe works because the database is in WAL mode in every build (3b7f30c1 db.ts:33), and an idle WAL connection holds a SHARED lock. db:upgrade keeps that one connection from its first read to after the commit, and computes the hashes in a child process. `bootDbPath` matches `resolveDbPath`. |
| CR-28 | holds | Both halves of the lock key are tied to the signer: `X.chain.name` for an `X.<signer>`, carried through calls and compared where a caller binds both. A literal chain is refused. The check is strictly stronger than before, so it cannot loosen any verdict. |
| WR-66 | holds | `ExitAttemptRecorder.record` never throws for a takeover-tagged record. `privateSellSignedHook` records takeover and cancel records without the budget check or `markSigned` (bound arrow properties, so no `this` loss). |
| WR-67 | holds | Decided per own nonce: every own hash has a window (`record` always sets `lastTargetBlock` or `deadlineTs`), and any undecided nonce keeps the row open. |
| WR-68 | holds | A `created_block` of 0 is located by binary search on the nonce-at-block. When the node refuses a historical read, the scan covers the last 256 blocks. A consumer further back keeps the row open with the by-hand alert, so nothing is decided from a missing receipt. |
| WR-71 | holds | A partial sale that leaves the wallet at or below dust closes the position: an intent-identity position by teardown; a trade position by teardown at depth, or by `beginPendingClose` plus the finality re-check before it. A failed balance read keeps the position open. |
| WR-73 | holds | `withdrawSigned` is called only where nothing can have been sent: a Flashbots simulate failure or explicit sendBundle error; a bloXroute explicit relay error (its recordSigned now comes after simulation); a passthrough refusal outside `broadcastMayHaveLanded`. It is never called after a timeout or a fan-out throw. |
| WR-75 | holds | The settle's `recordSigned` catches the lender's failure, logs it, alerts once, and lets the taker send. The buy-intent hooks and bloXroute's `cancelOnSigned` do the same. The intent and attempt decisions still reach the correct outcome without that hash. |
| WR-101 | holds | Entries 9 and 10 judge `status` and `amount_in` row by row from the captured rows. |
| IN-67 | holds | `forgetExitAttemptState` runs on `done()` and when the watch ends. |
| IN-75 | holds | The db-upgrade header gives the real order. |
| IN-76 | holds | The owner claim is read back inside the transaction. Another wallet's database refuses with DB_REFUSED_OTHER_WALLET, and a missing owner row with DB_REFUSED_NO_OWNER_RECORD; both roll back. The summary line names the owner. |
| IN-86 | holds | Content hashes are compared against folded tables, read inside a rolled-back transaction. |
| IN-87 | holds | R9 runs the owner claim with the fixture or the copy's own owner. inHold is the one step left out, and the header documents it. |

### Round 3: Read log

- The diff: `git diff d9e0ea52..HEAD -- src scripts` (3,285 lines), all of it. 24-31-SUMMARY "Findings fixed". 24-REVIEW.md entries for CR-19 to CR-28, plus IN-60/IN-61 and WR-58 to rule out re-reports. The disposition rows for CR-20.
- `src/utils/txSettle.ts`: the setup of `settleUnderLock` (300-449), `findConsumer`, `payloadFor` (`recordSigned`/`withdrawSigned`), `takeoverRecordFailed`, and the main loop (630-790).
- `src/exitEngine.ts`: `settleExitSend` (712-754), `sendDueTakeover` (765-798), `submitPrivateSell` (2655-2701), `rearmPollOrAlert`, `fullSellLocked` guard section (3247-3410), `privateSellSignedHook`/`fallbackSellSignedHook`, `ExitAttemptRecorder` `onSigned`/`onSettleSigned`/`record` (3870-3960), `exitAttemptScanStart`, `forgetExitAttemptState`, `recordAttemptFromChain`, `closeRecordedSale`, `decideExitAttempt` (4188-4330), `watchExitAttempt`, `teardownGenuineClose`/`beginPendingClose`.
- `src/utils/mevStrategies/flashbots.ts`: `waitForHead`/`waitPastTargetBlock`, `bundleTargetBlocks`, `signAndSubmit` (434-615). `bloxroute.ts`: the submit body (296-402), `settleOpenNonce` (404-540), `cancelOnSigned`. `passthrough.ts`: `broadcastMayHaveLanded`, `submit`/`signAndSettle` (130-345). `reconciliation.ts`: the landed-not-ours handling (1660-1790) and where `lenderHashes` is propagated. `txManager.ts` `escalatePrivateSell` return paths.
- `src/anti-rug/detector.ts`: `rugEventHandle`, `rugEventFor`, `closeCompleteRugEvents`, `retryRugEvent` (425-640), `markInFlight`, the evaluation wrap in `dispatchEvent`, the grace timeout in `handleV3BurnArrival`.
- `src/bot.ts`: `takeoverAppendFailed`, both onSigned intent hooks, the deliberate public leg (1930-2006), `executeDeliberateBuy`/`settleDeliberateIntent`/`deliberateOutcomeAfterError`, `alertErrorText`/`errText` and every errText alert site, `escalate`, `armResumedChain`/`retryResumedRegistration`/`alertAndRetryResumedChainArm`, the process backstops.
- `src/utils/processLock.ts`: the new functions, and the 3b7f30c1 `openExclusiveOnce`/`defaultLockDir` (via git show). `src/main.ts`: `runMain`, `bootDbPath`/`bootRepoRoot`. `src/utils/dbPath.ts` `resolveDbPath`. 3b7f30c1 db.ts journal mode.
- `scripts/db-upgrade.ts` main flow, `shaOrNullInChild`/`changedSinceBackup`. `src/utils/dbUpgrade.ts` `runUpgradeTransaction`. The R9 changes in `scripts/check-real-db-migration.ts`. `scripts/check-signing-census.ts` `compareAtLock`/`lockMatches`/`wantChain`/`tieWalk`/`mapRefThroughCall`.
- `src/utils/honeypot/bytecodeScan.ts`: the selector tables, `hasDelegatecall`, `delegatesOnlyToImplementationSlot`, the proxy branch of `isMutableTokenForChain`. `src/utils/notifier.ts` `boundAlertText`/`postTelegram`/broadcasts. `src/utils/walletNonceScan.ts`. `src/utils/redact.ts` `redactText`. `src/utils/envNumber.ts` PUBLIC_TX_WAIT_MS.
- No tests were run, no test files were read, and no repository file was edited.
