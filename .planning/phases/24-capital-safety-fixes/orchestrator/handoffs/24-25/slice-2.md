# 24-25 slice 2 hand-off (Tasks 3-4)

## Result

- Task 3 fixed AUD-BUY-043 (CR-01), AUD-BUY-054 (IN-04) and AUD-BUY-050 (WR-06).
- Task 4 fixed AUD-DB-027 (CR-02), AUD-BUY-049 (WR-04) and AUD-BUY-057 (IN-08).
- None of the six had a Phase 23 test, so each got a new triage test:
  - a RED commit with `set-triage --outcome confirmed`;
  - a behavior commit with the fixedBug conversion;
  - a docs commit with `set-triage --outcome fixed`.
- `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage that closed a step. It also failed twice in between, as expected:
  - with AUD-DB-027's test converted but its finding still confirmed;
  - before AUD-BUY-049's confirmed set-triage.
- `--stage phase24` ran once, after the first three fixes: `fail=69`. That is slice 1's 72 minus 3.
- One new finding was registered: **AUD-BUY-058 (S2, STRAND)**, details below. It was not fixed. No STOP.

## Commits

- 395cabbe test(24-25): AUD-BUY-043 RED, one anti-rug registration or chain arm that throws at the boot's resume fails the whole start with no alert
- 9d8193d1 test(24-25): AUD-BUY-054 RED, a V3 Mint wait on a destroyed WebSocket provider rejects unhandled
- 515fff81 test(24-25): AUD-BUY-050 RED, a launch during the boot's resume is bought, and no signal handler is installed until the boot ends
- 39202f53 behavior(24-25): the V3 Mint wait sends its eth_subscribe itself and waits for the node's answer, so a watch that cannot start (a destroyed WebSocket provider) drops the pool instead of rejecting unhandled (Fixes: AUD-BUY-054)
- 5ebab2e6 docs(24-25): AUD-BUY-054 triage fixed (fix 39202f53)
- 19ee7da9 behavior(24-25): the boot contains each resumed position's anti-rug registration and each chain's arm (alerted, retried each block), routes a later boot failure to the UNMONITORED alert and the controlled shutdown, starts the DEX listeners only after the resume, and installs the signal handlers with its shutdown object (Fixes: AUD-BUY-043, AUD-BUY-050)
- de24077b test(24-25): the boot pins read the DEX listeners after the resume (log order, node call order, owner subscriber order), wait for the HTTP pollers and the late factory subscriptions, and the signal child lets them settle before its SIGTERM
- a9b3e4f1 docs(24-25): AUD-BUY-043 and AUD-BUY-050 triage fixed (fix 19ee7da9)
- f5b829fd test(24-25): AUD-DB-027 RED, Telegram refuses a legacy-Markdown alert holding a raw ethers error with HTTP 400 and the alert is lost
- e227cc59 docs(24-25): register AUD-BUY-058 (S2), the WebSocket DEX listener's factory subscription goes through ethers' Contract.on(), whose own eth_subscribe rejects unhandled when refused or cancelled
- fb3eba23 test(24-25): AUD-BUY-049 RED, a landed deliberate buy whose intent recorded no pool is never given its exit monitor
- a3fa9134 behavior(24-25): a Telegram alert refused as legacy Markdown (HTTP 400) is resent once as plain text, and the bot's error alerts escape the raw error text for Markdown (Fixes: AUD-DB-027)
- 1c543849 docs(24-25): AUD-DB-027 triage fixed (fix a3fa9134)
- 5c4077bb behavior(24-25): a landed buy whose intent recorded no pool still gets its exit monitor, and anti-rug resolves its pool from the factory, alerting once and retrying each block while it cannot (Fixes: AUD-BUY-049)
- 6cc16b96 docs(24-25): AUD-BUY-049 triage fixed (fix 5c4077bb)
- be5e62fd test(24-25): AUD-BUY-057 RED, a fail-clean snipe whose escalation signed one attempt is logged as four attempts
- 26c639f0 behavior(24-25): the fail-clean snipe log reports the attempts the escalation signed, read from its buy intent's recorded hashes (Fixes: AUD-BUY-057)
- e5789657 test(24-25): the unit fail-clean test reads the signed-attempt count (0: its mocked send signs nothing) instead of the old constant 4
- 9e1edbb5 docs(24-25): AUD-BUY-057 triage fixed (fix 26c639f0)
- (this file) docs(24-25)

## Findings fixed

- **AUD-BUY-043 (CR-01), fix 19ee7da9.**
  - Step 3 of `resumeAntiRugMonitoring`: each `resumeAntiRugPosition` is contained.
    - A failure logs `antirug.resume.register-failed` and sends `alertAntiRugNotArmed`.
    - `retryResumedRegistration` then retries it every block while the trade is still in `getResumeAntiRugTrades` and no shutdown began.
    - A retry before the chain's resume arm registers deferred. A retry after the arm registers live and sends one `[ANTI-RUG ARMED LATE]` alert: the downtime was not read for that position.
  - Step 4: each `armResumedChain` is contained by `alertAndRetryResumedChainArm`.
    - It sends one chain-level `[ANTI-RUG NOT ARMED]` alert.
    - It retries the resume arm every block. The arm still reads the downtime from the boot checkpoint.
    - It sends one `[ANTI-RUG ARMED]` alert on success.
    - The new module Set `resumeArmedChains` records the arm and is cleared at each resume.
  - `startMultiChainBot` wraps `resumeAntiRugMonitoring` and escalates per chain (`antirug.resume.failed`).
  - The boot from the reconciliation on is now `bootFromResume`. Its failure goes to `failBootAfterResumeBegan`:
    - it logs `boot.failed-after-resume-began`;
    - it sends one `*BOT STOPPED* during its start ... UNMONITORED` alert;
    - it calls `beginControlledShutdown('boot-failed', [alert])`;
    - the start resolves, so main.ts never calls `escalateStartupFailure` with monitors armed.
    - main.ts changed only in `escalateStartupFailure`'s comment.
- **AUD-BUY-054 (IN-04), fix 39202f53.**
  - `waitForLiquidity` uses the new `watchPoolMints`. On a WebSocket provider it sends the eth_subscribe itself, waits for the node's id, `_register`s the subscription, and ends it with eth_unsubscribe.
  - A watch that cannot start drops the pool: it resolves false, logged as `dex.v3.mint-watch.failed`.
  - The HTTP and stub fallback is Contract.on/off with every error caught.
  - Cause measured at RED: ethers' `SocketSubscriber.start()` stores its eth_subscribe request without a rejection handler. On a destroyed provider that request rejects twice (`stop()` chains on it again), and `on()` itself resolves. So the review's `.on().catch()` alone would not have fixed it.
  - A scratch check (not committed) confirmed that a later Mint pushed over the WebSocket still resolves true and unsubscribes.
- **AUD-BUY-050 (WR-06), fix 19ee7da9.**
  - Step 4, the DEX listeners, now runs in `bootFromResume` right after `startBuyIntentWatchers()` and before the API server.
  - `createBootShutdown` calls `machine.install()`. `initMultiChainShutdownHandler` only registers the API server and the Telegram handle.
  - The boot step label `'signal handlers'` became `'shutdown resources'`.
  - A launch mined during the boot is not bought: the listener is not attached yet, and nothing replays the launch.
- **AUD-DB-027 (CR-02), fix a3fa9134.**
  - In src/utils/notifier.ts both sends go through `postTelegram`. An HTTP 400 is logged as `notifier.telegram.markdown-refused` and resent once with no parse_mode. Other failures are logged as before; AUD-DB-009 still sees `{ requests: 2 }`.
  - The new src/utils/telegramMarkdown.ts `escapeTelegramMarkdown` backslash-escapes `_ * \` [` (D-363). It is used in:
    - `escalate`;
    - `alertAntiRugNotArmed`;
    - `onUnhandledRejection`;
    - `onUncaughtException`;
    - `failBootAfterResumeBegan` and the chain arm alert (through `alertErrorText`).
- **AUD-BUY-049 (WR-04), fix 5c4077bb.**
  - `ensureArmedWithRetry` refuses only when the DEX is unknown, and starts the exit monitor whenever the DEX is known.
  - When the intent has no pool, anti-rug gets it through `poolForTrade`: the intent, else the factory.
  - A failed read sends `alertOnce(..., 'antirug-no-pool')` and throws into the existing per-block retry.
  - `armUnderIntent` likewise: `pool ??= factoryPool(...)` inside the baseline try. A failure there is the existing not-armed path; the exit monitor starts either way.
  - `poolForTrade`'s factory half is now `factoryPool`.
- **AUD-BUY-057 (IN-08), fix 26c639f0.**
  - `emitSnipeFailClean(..., attempts)` gets its count from `signedAttempts(o.intent)`: the intent's `signed_hashes`, takeover entries excluded, 0 with no row.

## New finding (registered, not fixed)

- **AUD-BUY-058 (S2, STRAND, owner_phase 24, status confirmed, no triage test yet), commit e227cc59.**
  - The WebSocket DEX listener's `dexWsSubscriber` attach and detach use ethers `factory.on` and `factory.off`. That is the same ethers-internal eth_subscribe rejection as AUD-BUY-054.
  - A refused factory subscribe, or a socket destroyed before the node answers it, rejects unhandled. Outside a shutdown that is a controlled shutdown, and every position is unmonitored until a restart.
  - Observed while fixing AUD-BUY-050. The DEX listeners now subscribe at the end of the boot, so a shutdown right after the boot found 3 unanswered subscribes:
    - 3 unhandled rejections in AUD-BUY-050;
    - 3 extra `process.unhandled-rejection.during-shutdown` lines in globalRejection's signal case.
    - The tests now let that traffic settle (de24077b, and in AUD-BUY-050 itself). The production issue remains.
  - Fix shape: subscribe as `watchPoolMints` does, plus an RPC timeout. RED: the node refuses the factory eth_subscribe with failNext.
  - It needs a placement decision: slice 3, or another plan.

## For the next slice

- Changed signatures and new helpers in src/bot.ts:
  - `resumeAntiRugPosition(ctx, trade, opts = { deferArm: true })`;
  - `emitSnipeFailClean(..., err, attempts)`;
  - new: `bootFromResume`, `failBootAfterResumeBegan`, `retryResumedRegistration`, `alertAndRetryResumedChainArm`, `retryEveryBlock`, `resumeArmedChains`, `alertErrorText`, `watchPoolMints`, `factoryPool`, `signedAttempts`.
- New src/utils/telegramMarkdown.ts. It is not in the notifier, because the realpath harness mock of the notifier (and two unit and integration `honeypot/sanitize` mocks) export only their own functions.
- The boot order is now: preflight → chain contexts (MEV check) → periodic checks → reconcile → exit attempts → exit resume → anti-rug resume → dry-run job → intent watchers → **DEX listeners** → API → Telegram → late shutdown resources.
  - A test that boots and then shuts down, or reads factory subscriptions, at once must let the factory eth_subscribe traffic settle first (see `settleSubscriptionTraffic` in boot.test.ts, or `factorySubscriptions` in AUD-BUY-050).
- The fixture test/realpath/triage/fixtures/notifierFailedAlert.ts has a `markdown-400` mode. Its default mode is unchanged.

## Decisions

- D-360: AUD-BUY-054 is fixed by an acknowledged subscription, not the review's `.on().catch()`. The RED showed that the rejection comes from inside ethers and `on()` itself resolves.
- D-361: AUD-BUY-043's per-position RED uses a damaged lp_baseline row (pool address stored as a blob, a TypeError at registration). Since 24-24, the deferred registration has no node or DB-write step to fault. The chain claim uses a SQLite trigger on `chain_state.antirug_dry_run_started`, as AUD-BUY-002 injects one. Both are the review's cases; the plan's fix text names both containments.
- D-362: AUD-BUY-050's RED holds the boot at its first allowlist eth_getCode, inside the anti-rug resume. On a database with no open intent the reconcile reads nothing, so that read is the boot's first node call after its listeners. The claim is named `launch-bought-before-boot-resumed`.
- D-363: The raw error text in alerts is escaped (`escapeTelegramMarkdown`) instead of passed through `sanitizeReason`, as plan and review allowed ("or an escape helper"). `sanitizeReason` strips `( ) = ! #` and cuts at 120 characters, which would garble the error and drop the detail. The notifier's plain resend is the guarantee; the escape keeps the alert's bold heading.
- D-364: The post-resume boot failure path resolves the start after it begins the controlled shutdown. A rejection would reach main.ts `escalateStartupFailure`, whose `process.exit(1)` would cut the drain and closeDb short.
- D-365: A whole-resume anti-rug failure (its DB read, the breaker restore) is escalated per chain, and the boot goes on, as for the exit resume (24-06 precedent).
- D-366: `armUnderIntent` treats a failed factory pool read like a failed baseline read: one not-armed alert, no anti-rug, and the exit monitor runs. It has no per-block anti-rug retry (it never had one). `ensureArmedWithRetry` retries every block.
- D-367: IN-08 counts signed attempts from the intent's `signed_hashes`, takeovers excluded. AUD-BUY-057's RED ends the escalation after one attempt with Pause, not a preemption: a preempted escalation goes to `reportBuyPreempted`, not fail-clean.

## Deviations

- [Rule 1] Pins that encoded the old boot order were updated in de24077b; no claim changed:
  - boot.test.ts: BOOT_PREFIX was split into BOOT_PREFIX and LISTENER_LINES; the node order now has the allowlist reads before the DEX subscriptions; the resume comes before 'Chain listeners started'.
  - wsOwner.test.ts and AUD-API-002: the owner subscriber order is now antirug first.
  - AUD-BUY-045: waits for the HTTP poller line.
  - globalRejectionChild: one `ws.send('eth_blockNumber')` before its SIGTERM, so the late factory subscribes are answered first. Its during-resume comment was updated.
- [Rule 1] test/unit/bot/snipeFailClean.test.ts `attempts` was 4 and is now 0, the true count under its mocked send (e5789657).
- Pre-existing, not caused by this slice: the golden recordings fail.
  - test/realpath/scenarios/flashbots-v3.test.ts: 5 of 5.
  - riskAndFees.test.ts: 5, fee-gas-*.
  - The first difference is at line 23, `antirug.listener.subscribed` 1 ms later.
  - Verified: flashbots-v3 fails identically with src restored to e4b36cbb, so before slice 1 (likely 24-24's acknowledged rug subscribe).
  - After IN-08, the two reserve-below/at recordings will also differ in the fail-clean `attempts` field.
  - Re-recording is a D-18 behavior commit citing a register ID; it was left for the orchestrator.
- `git stash list` was run once, out of habit, read-only, with its output discarded. Nothing was stashed or popped.

## New test files

- test/realpath/triage/AUD-BUY-043.test.ts (claims position-register-throw-aborts-boot, chain-arm-throw-aborts-boot)
- test/realpath/triage/AUD-BUY-054.test.ts (mint-watch-rejects-unhandled)
- test/realpath/triage/AUD-BUY-050.test.ts (launch-bought-before-boot-resumed, signal-handlers-missing-during-boot)
- test/realpath/triage/AUD-DB-027.test.ts (markdown-alert-lost)
- test/realpath/triage/AUD-BUY-049.test.ts (no-pool-no-exit-monitor)
- test/realpath/triage/AUD-BUY-057.test.ts (fail-clean-attempts-hard-coded)
- Every claim is fixedBug, with `// closes-finding:` placed directly inside its `it`.

## Tests run

- Each finding's own file: RED (knownBug matched observed), then green after its fix. The six files plus AUD-DB-009 together: 7 files, 9 tests, 0 failed, 0 unhandled.
- Pins after the IN-04 fix (realpath): AUD-BUY-005, flashbots-v3, harness.test. flashbots-v3's 5 failures are the pre-existing recordings above. Integration: v3LiquidityWait, botWiring, killswitchCheckpoints, v3HoneypotIntegration, 4 files, 22 tests, 0 failed.
- Pins after the CR-01/WR-06 fix (realpath): every test file that boots or resumes (33 files, 147 tests). There were 6 failures, all old-order details and fixed in de24077b. After that fix, globalRejection, boot.test (7/7), wsOwner, AUD-API-002 and AUD-BUY-045 had 0 failed.
- Pins after the CR-02 fix (realpath): AUD-DB-027, AUD-DB-009, secretRedaction, AUD-ANTIRUG-027, AUD-BUY-043, globalRejection, AUD-BUY-005, AUD-ANTIRUG-008. 8 files, 31 tests, 0 failed.
- Pins after the WR-04 fix (realpath): AUD-BUY-002, AUD-DB-004, deliberateHeld, AUD-BUY-047, AUD-BUY-044, AUD-ANTIRUG-027, AUD-BUY-049, buyIntentKillPoints. 9 files, 46 tests, 0 failed.
- Pins after the IN-08 fix (realpath): AUD-BUY-057, buyClaim, sameBlock, riskAndFees, AUD-BUY-002, -004, -010, AUD-TX-003, AUD-BUY-047. The 5 failures are riskAndFees, the pre-existing recordings. Unit: snipeFailClean, 1 detail fixed in e5789657.
- Unit+integration once at the slice end: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The log's only error-level JSON lines are slice 1's known `[vitest] No "selectPendingDryRunEvents" export` (the dry-run outcome job under a db mock), from passing tests. No MaxListeners warning, although the signal handlers now install at every boot's start.
- typecheck: tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json are clean. check-realpath-mocks: 0 violations.
