# 24-25 slice 1 hand-off (Tasks 1-2)

## Result

- Task 1 (tracer): AUD-BUY-044 (CR-03) and AUD-BUY-048 (WR-03) fixed. The tracer gate re-ran its verify after the fix: both test files green, triage RESULT PASS.
- Task 2: AUD-BUY-045 (CR-04), AUD-BUY-047 (WR-02) and AUD-BUY-053 (WR-08) fixed.
- None of the five had a Phase 23 test, so each got a new triage test (RED commit with `set-triage --outcome confirmed`), then a behavior commit with the fixedBug conversion, then a docs commit with `set-triage --outcome fixed`.
- `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage. `--stage phase24` was not run; it should be 5 lower than the 77 at the start.
- No new finding was found, and nothing was registered. No STOP.

## Commits

- e1302d77 test(24-25): AUD-BUY-044 RED, the deliberate buy's public leg is sent after Pause or a breaker trip during its private leg
- 170870ec test(24-25): AUD-BUY-048 RED, the deliberate buy ignores the dashboard Stop at its guards and at signing
- 00d17657 behavior(24-25): the deliberate buy's public leg re-checks Stop, pause, the circuit breaker and the risk guards inside its lock before it signs, and a stopped chain refuses the deliberate buy at its guards and at signing (Fixes: AUD-BUY-044, AUD-BUY-048)
- cdb95771 docs(24-25): AUD-BUY-044 and AUD-BUY-048 triage fixed
- 0fcd0044 test(24-25): AUD-BUY-045 RED, a new buy is signed after a controlled shutdown began (HTTP poller launch, snipe queued at the wallet lock)
- d17e3508 test(24-25): AUD-BUY-047 RED, Pause pressed while a buy escalates does not stop its further signed attempts
- fcbbc972 test(24-25): AUD-BUY-053 RED, the exported submitBuyTx signs an intent-less buy
- a7217875 test(24-25): the boot arm-order pin reads the pair's eth_subscribe before antirug.listener.subscribed (see deviations)
- 2be0ec81 behavior(24-25): no new buy signature once a shutdown began, and every buy attempt's build re-checks Stop, pause and shutdown, while an attempt already sent still settles from chain truth (Fixes: AUD-BUY-045, AUD-BUY-047)
- e13dc890 docs(24-25): AUD-BUY-045 and AUD-BUY-047 triage fixed
- f762231e behavior(24-25): submitBuyTx requires the buy's write-ahead intent; the intent-less signing branch is deleted and a call without an intent throws before the wallet lock (Fixes: AUD-BUY-053)
- b986f39b test(24-25): buys sent through submitBuyTx in tests pass their write-ahead intent, and the strategy hook test calls the strategy dispatch under the wallet lock
- b5bd9990 docs(24-25): AUD-BUY-053 triage fixed
- (this file) docs(24-25)

## Findings fixed

- **AUD-BUY-044 (CR-03), fix 00d17657.**
  - The public leg's nonce-lock body calls `refuseDeliberateAtSign(ctx, token, amount, authorization, run.intentId)` before it populates or signs anything.
  - `riskManager.evaluateDeliberateBuyGuards` has a new `excludeIntentId` option, threaded through `inFlightBuys` and the counted-* helpers, so the buy's own intent does not count against itself.
  - A refusal throws `DeliberateBuyRefused`, and the signed private attempt is decided from chain truth (`deliberateOutcomeAfterError`).
- **AUD-BUY-048 (WR-03), fix 00d17657.**
  - When `checkDeliberateBuyGuards` gets a null claim, it returns the refusal `chain-stopped` (Task 2: `shutting-down` while a shutdown runs). No override covers it, and no reservation is taken.
  - `refuseDeliberateAtSign` refuses a stopped chain first, in both legs.
  - `DELIBERATE_GUARD_TEXT` has both new guard texts.
- **AUD-BUY-045 (CR-04), fix 2be0ec81.** `isShuttingDown()` now refuses in five places:
  - `claimBuy` (op `buy.skip.shutting-down`);
  - `refuseIfStoppedOrPaused` (new `BuySkipError` op `buy.skip.shutting-down`);
  - `refuseDeliberateAtSign` (guard `shutting-down`);
  - the deliberate attempt check;
  - `checkDeliberateBuyGuards`.
  - `runShutdownCleanup` calls the new `stopAllChainPollers()` (src/chainStop.ts) and `stopAntiRugHttpPollers()` right after `clearAllTimers`, before the drains.
- **AUD-BUY-047 (WR-02), fix 2be0ec81.**
  - `cappedBuyBuilder(ctx, builder, token, route, refuseAttempt)` calls `refuseAttempt()` after each build (the first attempt and every rebuild).
  - Snipes pass `refuseIfStoppedOrPaused(ctx, 'attempt')`. The messages differ from the in-lock `'sign'` check; the ops are the same.
  - The deliberate private leg passes the new `refuseDeliberateAttempt` (shutdown, Stop, then the pause and the breaker unless overridden). Its `DeliberateBuyRefused` is rethrown by `escalatePrivateBuy`'s new 6th parameter `isRefusal`, so it is never treated as not-landed and never reaches the public leg.
  - `settleSnipeAfterError` returns early on a `BuySkipError` only when the intent signed nothing. A refusal after a signed attempt goes on to the chain-truth decision, so a broadcast attempt is never abandoned.
- **AUD-BUY-053 (WR-08), fix f762231e.**
  - `submitBuyTx(ctx, builder, broadcast: BroadcastHandle | undefined, intent: BuyIntentHandle)`: the intent is required.
  - The intent-less branch is deleted. A call without an intent throws before the lock is taken.

## For the next slice

- Changed signatures:
  - `cappedBuyBuilder` needs `refuseAttempt`.
  - `refuseIfStoppedOrPaused(ctx, at = 'sign')`.
  - `refuseDeliberateAtSign(..., ownIntentId = null)`.
  - `escalatePrivateBuy(..., intentHooks, isRefusal)`.
  - `submitBuyTx` needs an intent.
- New helpers in src/bot.ts: `refuseDeliberateSignature` and `refuseDeliberateAttempt` (module-private).
- `stopAntiRugHttpPollers()` now has its caller (`runShutdownCleanup`).
- `resumeAntiRugPosition` and `armResumedChain` were not touched (CR-01 is slice 2).
- Tests that mock src/chainStop or src/anti-rug/detector without `stopAllChainPollers` / `stopAntiRugHttpPollers` only fail if they run a shutdown cleanup. None did in this slice's unit+integration run.
- The CR-04 test boots the real `startMultiChainBot` in process with its own small `withBoot` helper (test/realpath/triage/AUD-BUY-045.test.ts), then calls the exported `beginControlledShutdown`. Inside a Vitest worker the cleanup stops at `require('./utils/db')`, as boot.test.ts documents.

## Decisions

- D-354: The public leg re-runs the whole `refuseDeliberateAtSign` (Stop, authorization, pause, breaker, risk), as CR-03's fix text says. By then the buy's own reservation has been released, and its intent row holds the slot, so the new `excludeIntentId` leaves that intent out (excluding the reservation alone would count the buy against its own cooldown and caps).
- D-355: The deliberate per-attempt check covers the live-state guards (shutdown, Stop, pause, breaker). Pause and the breaker respect the authorization's overrides, as at signing. The risk caps are not re-checked per attempt (the first signature and the public leg check them).
- D-356: `escalatePrivateBuy` gets an `isRefusal` predicate (no import of bot.ts into txManager). The deliberate refusal is rethrown, and `executeDeliberateBuy` decides the sent attempt from chain truth (`watchIntent` while it could still land). It is not normalized into not-landed and sent on to the public leg.
- D-357: The snipe refusal check runs after the builder's await (populate and gas cap), which is the last point before the strategy signs that the bot controls. The strategies were not changed.
- D-358: `settleSnipeAfterError` returns early on a `BuySkipError` only when the intent has no signed hash. Otherwise it goes on to the chain-truth decision (`signedBefore` in the log line).
- D-359: A null deliberate claim is not logged in `checkDeliberateBuyGuards`; `confirmDeliberateBuy` already logs and alerts a non-overridable refusal (no double alert).

## Deviations

- [Rule 1] test/realpath/ordering/boot.test.ts: the three arm-ordering tests failed before this slice. They fail at e4b36cbb with src restored, deterministically. Cause: plan 24-24's 69b7977a (AUD-ANTIRUG-031) logs `antirug.listener.subscribed` only after the node acknowledged the `eth_subscribe`, and the pin still expected the call after the log. Fixed in its own test commit (a7217875); the whole file is 7/7 green.
- [Rule 3] WR-08 removed the path that tests used. Updated in b986f39b:
  - test/realpath/strategyOnSigned.test.ts now calls `sendTxWithRetry` on the buy leg under the graph's own `withNonceLock`. That is the deleted branch's body; with an intent, `submitBuyTx` hands the strategy the intent's hook, not the caller's. Titles are unchanged.
  - AUD-TX-010, AUD-TX-019 and the unit seam tests (test/unit/bot/buyNonceLock.test.ts, test/unit/mevStrategies/inclusionReconciliation.test.ts) pass an intent. The new fixture is test/realpath/triage/fixtures/AUD-BUY-053-intent.ts.
  - No claim changed.
- AUD-BUY-047's deliberate case also asserts that its intent ends `not-landed` after the test drives until it is decided. This shows the sent attempt settles from chain truth; it is not a new test.
- AUD-BUY-045 counts ETH-spending sends only, because approve-at-buy's approval follows a landed buy.

## New test files

- test/realpath/triage/AUD-BUY-044.test.ts (claims pause-during-private-leg, breaker-during-private-leg)
- test/realpath/triage/AUD-BUY-045.test.ts (http-poller-buys-after-shutdown, queued-buy-signs-after-shutdown)
- test/realpath/triage/AUD-BUY-047.test.ts (snipe-attempts-after-pause, deliberate-attempt-after-pause)
- test/realpath/triage/AUD-BUY-048.test.ts (stopped-chain-claim-ignored, stop-during-confirmation)
- test/realpath/triage/AUD-BUY-053.test.ts (intent-less-buy-signed)
- test/realpath/triage/fixtures/AUD-BUY-053-intent.ts (fixture)
- Every claim is fixedBug, with `// closes-finding:` placed directly inside its `it`.

## Tests run

- Each finding's own file: RED (knownBug matched observed), then green after its fix. The five files together: 5 files, 9 tests, 0 failed, 0 unhandled.
- Pins after Task 1 (realpath): AUD-BUY-001, -003, -020, -029, -030, deliberateHeld, AUD-TX-027, AUD-TX-031, AUD-SCRIPTS-004. 9 files, 39 tests, 0 failed, 0 unhandled.
- Pins after the CR-04/WR-02 fix (realpath): AUD-BUY-011, AUD-API-015, AUD-BUY-018, -002, -004, -010, AUD-TX-003, AUD-TX-027, AUD-BUY-044/-048/-045/-047, ordering/boot, globalRejection, buyShutdownDrain, deliberateHeld, AUD-BUY-001/-020/-030, AUD-SCRIPTS-004. 20 files, 76 tests, 3 failed. All 3 were the pre-existing boot arm-order pin above; after its fix, boot.test.ts is 7/7.
- After WR-08: strategyOnSigned, AUD-TX-010, AUD-TX-019, AUD-BUY-053 (realpath): 4 files, 11 tests, 0 failed. buyNonceLock plus inclusionReconciliation (unit): 2 files, 21 tests, 0 failed.
- Unit+integration once at the slice end: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The log has error-level JSON lines from passing tests that mock part of the graph; neither line touches this slice's code:
  - `[vitest] No "selectPendingDryRunEvents" export` (the dry-run outcome job under a db mock);
  - `ctx.httpProvider.getBlockNumber is not a function` (the passthrough settle under a mock context).
- typecheck: tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json are clean. check-realpath-mocks: 0 violations.
