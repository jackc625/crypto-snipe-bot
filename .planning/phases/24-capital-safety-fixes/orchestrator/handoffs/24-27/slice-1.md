# 24-27 slice 1 hand-off: AUD-EXIT-032 RED committed, its fix written but NOT committed; stopped at a clean point

No STOP was raised and no new finding was registered. AUD-EXIT-032 (CR-07) has its RED test committed and its fix
written. The fix's own test passes. But six cases in five other realpath files fail with the fix, and every one
of them was built on the 60 s give-up that CR-07 removes. Re-building those worlds, plus IN-13, IN-11, CR-05 and
CR-06, did not fit in this executor's context. So the fix is kept as a patch at the end of this file. The working
tree was restored, and the next executor applies the patch with `git apply`. Nothing else in the register moved.
Triage is still RESULT PASS, and AUD-EXIT-032 is `confirmed`.

## Commits

- d6819621 test(24-27): AUD-EXIT-032 RED. An anti-rug exit and a worker stop-loss exit whose private attempts miss
  are given up at the 60 s watchdog and never sign the public fallback (triage confirmed). It also has
  `src/bot.ts`, where `installExitWatchdog` is now exported. Behavior is unchanged: the routine case installs the
  bot's own worker watchdog with it.
- this hand-off (docs).

## Findings

- Fixed: none.
- AUD-EXIT-032: RED committed, triage `confirmed`. The fix is in the patch below, not committed.
- AUD-EXIT-045 (IN-13), AUD-EXIT-044 (IN-11), AUD-EXIT-030 (CR-05), AUD-EXIT-031 (CR-06): not started. No triage
  test exists for any of them (grep `knownBug(` finds none), so each needs its own RED commit.

## The CR-07 fix (in the patch)

- `src/utils/exitBudget.ts` gets `exitLadderBudgetMs(ctx, attempts)`. It is `dashboardSellBudgetMs(ctx, attempts)`
  plus three things:
  - a takeover: one confirm bound (the taker's window) and one more attempt (the lost-race re-sign, D-409);
  - on bloXroute only, a cancel settle for each attempt and the re-signed one: (attempts + 1) x 2 x
    PUBLIC_TX_WAIT_MS (one settle plus one D-05 replacement, D-426);
  - a margin of 4 x RPC_TIMEOUT_MS.
- `src/exitEngine.ts` gets `exitGiveUpMs(ctx, reason)` = max(WATCHDOG_BUDGET_MS, exitLadderBudgetMs(ctx,
  privateAttemptBudget(reason))). If the bound cannot be computed, it logs `exit.watchdog.ladder-unknown` (error)
  and returns the floor.
- `src/utils/exitWatchdog.ts`: `makeExitWatchdog({ budgetMs, budgetFor })`. Each item's budget is max(budgetMs,
  budgetFor(item)).
- `src/bot.ts`: `installExitWatchdog` passes `budgetFor: (item) => exitGiveUpMs(item.ctx, item.reason)`.
- `src/anti-rug/exitTrigger.ts`: `antiRugBudgetMs(ctx)` = `exitGiveUpMs(ctx, 'anti-rug')`. It is read once per
  dispatch, and the unused `readEnvNumber` import is removed.
- The `.env.example` line for WATCHDOG_BUDGET_MS, and its descriptions in `src/config.ts` and
  `src/utils/envNumber.ts`, now say it is the floor. No boot or preflight rule was added. 24-23's CR-17 rule is
  unchanged.
- Three test mocks of exitEngine get `exitGiveUpMs: () => Number(process.env.WATCHDOG_BUDGET_MS || 60000)`:
  test/unit/anti-rug/exitTrigger.test.ts, test/unit/exitEngine/antiRugBounded.test.ts and
  test/integration/anti-rug/multiSignalEnd2End.test.ts. Without it, exitTrigger calls a function the mock does
  not define.
- test/realpath/triage/AUD-EXIT-032.test.ts is converted to fixedBug, with both claims and a
  `// closes-finding: AUD-EXIT-032` line before each call.
- The bounds with test/.env.test values:

  | Exit | Bound |
  |------|-------|
  | ETH anti-rug | 657 s |
  | ETH routine (2 attempts) | 813 s |
  | Base anti-rug | 597 s |
  | BSC anti-rug | 843 s |

  Before the fix, every one was 60 s.

## What the next slice needs

Order: apply the patch, fix the six cases below, commit the fix (`behavior(24-27): ...`, `Fixes: AUD-EXIT-032`)
with the conversion and the test updates, then run set-triage. Then do IN-13, IN-11, CR-05 and CR-06 as the card
says.

With the patch applied, the watchdog pin run was 28 files: 174/180 passed, 6 failed, 0 unhandled. It covered
AUD-EXIT-032, AUD-TX-032, -003, -002, -036, -038, -040, -048, -050, -051, AUD-EXIT-014, -003, -004, -007, -015,
AUD-ANTIRUG-003, -004, -017, -019, -036, AUD-API-004, AUD-BUY-030, AUD-DASH-003, AUD-SCRIPTS-004, nonceLock,
exitPricing, exitAttemptKillPoints and ordering/boot.

Every failure has the same cause: its world relied on the anti-rug exit being given up at 60 s.

Three cases need only a timing change. In each, the first escape waits behind a held or stuck wallet lock. Its
give-up is now longer than NONCE_LOCK_PRIORITY_WAIT_MS (150 s), so the lock drops the waiter at 150 s before the
watchdog can fire. My recommendation keeps every claim's `correct` value unchanged: override
`NONCE_LOCK_PRIORITY_WAIT_MS: '3600000'` in the case, and wait for the abort at
`sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug')`. A lot more fake time then needs a larger maxSteps and
`timeout`.
1. test/realpath/nonceLock.test.ts AC-22 (line 283). It asserts the abort at exactly `WATCHDOG_MS` (60 s) and
   steps for at most 200 s.
2. test/realpath/triage/AUD-TX-002.test.ts `antirug-behind-unreplaceable-stuck-nonce-silent` (line 696). On Base,
   `firstDispatch` was `false` (ended by the lock-wait bound), not `watchdog-aborted`. The first drive is
   TAKEOVER_WINDOW_MS (5 min), and Base's bound is 597 s.
3. test/realpath/triage/AUD-ANTIRUG-004.test.ts `escape-behind-unreplaceable-stuck-nonce-dropped` (line 117). The
   wait for `antirug.escape.retry-pending` is 120 s (line 170), and `firstFailedAtWatchdog` is a detail check.

Three cases need their world rebuilt. Each one's old outcome is the CR-07 bug itself: the exit was abandoned and
its public fallback never signed.
4. test/realpath/triage/AUD-EXIT-014.test.ts plain case "a failed upgraded sell is reported once" (line 280). Its
   comment says the dispatch's 60 s watchdog ends the wait while the upgraded routine exit's fallback sells later.
   With the fix the dispatch outlives that exit, so it fails with "driveChain ... did not happen within 300000
   virtual ms". To keep the failure-reporting guard, the upgraded sell must really fail. One option is a public
   fallback that mines with status 0, as in AUD-EXIT-010's status-0 case. The case's
   `bounded-abort >= 1` check then needs rethinking, because a dispatch that ends `false` sends no failure alert.
   The D-40 retries of the same rug event also run.
5. test/realpath/triage/AUD-TX-002.test.ts AUD-BUY-025 "missed takeover bundle" (line 1128). Its comment says "its
   aborted public fallback leaves the position held: exit.failed.held". With the fix, the exit goes on to its V2
   public fallback. The harness then reports a stray call, `unknown contract read 0x791ac947`
   (swapExactTokensForETHSupportingFeeOnTransferTokens on the Uniswap V2 router 0x7a25...). The world needs that
   read answered, and the next executor has to work out which nonce the fallback takes while the deliberate buy's
   settle keeps the lock.
6. test/realpath/triage/AUD-TX-040.test.ts `dead-flashbots-taker-hash-stops-replacement-ladder`. Its fixedBug
   `actual` now has one more lend: `lentTo` is `antirug.approve,antirug.sell,antirug.sell` and `grantReturned` is
   `unused,unused,unused`. The third is the exit's public fallback sell, now reached and lent the settling nonce.
   Decide whether the claim's expected values should count the fallback's lend. This is a `correct` change, so
   check it against AC-68 ("byte-for-byte the knownBug's correct, or stricter") before editing.

After those, run the slice notes' pin set again, and AUD-EXIT-032 (2/2 at the patch).

Scratch run requested by the slice notes. Nothing was committed and the copies were deleted. The patch was applied
and the watchdog left at its default (AUD-TX-051's 300 s override removed in the copy):
- AUD-TX-050: the dispatch returns true. The re-signed sell lands on the next nonce, with 0 bounded-aborts.
- AUD-TX-051 guard-window case: the dispatch returns true. The sell goes out on the next nonce and mines in the same
  dispatch: it had already settled true when the 150 s after the lender ended, with 0 bounded-aborts.
- So once the fix is committed, AUD-TX-051's `WATCHDOG_BUDGET_MS: '300000'` override and its header paragraph about
  AUD-EXIT-032 can be removed. That is a test change for the next slice.

### Open question for the orchestrator before IN-13 (Emergency slippage)

The two settings differ only when MEV_SELL_ANTIRUG_SLIPPAGE_PCT is set below 10. At the default of 15 they are the
same.
- The private Emergency floor uses MEV_SELL_ANTIRUG_SLIPPAGE_PCT as set.
- The Emergency public fallback uses max(that, 10, the routine 5).

The plan says to use "one slippage function for both legs (D-48)" but not which value. These are real alternatives
with different money outcomes at non-default settings:
- (a) Both legs use the setting as set. This is D-48's literal wording ("a bounded floor at
  MEV_SELL_ANTIRUG_SLIPPAGE_PCT"). A setting of 3 gives a 3% public fallback: tighter against a sandwich, but more
  likely to revert in a draining pool.
- (b) Both legs use max(setting, 10, 5). A setting of 3 gives a 10% private floor: more likely to land, and up to
  10% can be lost to price movement or a sandwich.

My recommendation is (a), because it is what D-48 says. The boot minimum of 0.01 applies either way. Please
settle this with the operator, or rule on it, before the next slice reaches IN-13.

## Decisions and deviations

- D-440: the takeover allowance is counted for every reason, not only anti-rug. A routine exit can be promoted
  (D-03) and then take over a nonce. The cost is a later give-up for a hung routine submit: 813 s at the test
  values.
- D-441: `exitGiveUpMs` falls back to the WATCHDOG_BUDGET_MS floor, with an error log, when the ladder bound
  cannot be computed. The exit is still attempted, and a budget failure never drops an anti-rug dispatch.
- D-442: `makeExitWatchdog` takes a `budgetFor(item)` option and does not import exitEngine. This keeps
  test/unit/bot/watchdog.test.ts free of the exitEngine graph. `bot.ts` supplies the function.
- D-443: D-93's run hold (`src/utils/nonceAuthority.ts` holdForRun) is left as it is. It already ends at the
  earlier of the signal's abort and WATCHDOG_BUDGET_MS, so it stays bounded by the exit's own watchdog.
  AUD-TX-032's `WATCHDOG_MS = 60_000` is the run hold's bound, and the anti-rug budget change does not move it:
  AUD-TX-032 passed at the patch.
- D-444: I stopped at a clean committed point. The fix was not committed while six of its pinned cases fail, and it
  is kept as the patch below, not as uncommitted work in the tree.
- Rule 3, in d6819621: `src/bot.ts` exports `installExitWatchdog` (a test seam, no behavior change).
- Observation, not a finding: with the fix, an anti-rug exit queued behind a stuck nonce is dropped by the lock's
  own 150 s bound (NONCE_LOCK_PRIORITY_WAIT_MS) before its give-up. D-06 still holds (a dropped waiter never runs
  later), and the D-40 retry re-dispatches it.

## New and converted test files

- New: test/realpath/triage/AUD-EXIT-032.test.ts, with two knownBug claims:
  - `antirug-missed-private-fallback-never-signs`
  - `routine-missed-private-fallback-never-signs`
- Converted: none committed. The conversion to fixedBug is in the patch.

## Tests run

All counts are tests unless marked as files.

- AUD-EXIT-032 at HEAD before the fix: 2/2, both knownBug claims reproduced. The first run had 1 failed because the
  dispatch returns a boolean and the test expected 'sold'/'failed'; I fixed the test.
  `check-realpath-mocks` found 0 violations.
- AUD-EXIT-032 with the patch, converted to fixedBug: 2/2, 0 unhandled.
- With the patch, these unit and integration files passed, 7 files, 34/34:
  - exitTrigger
  - antiRugBounded
  - multiSignalEnd2End
  - bot/watchdog
  - sellNonceLock
  - bot/exitFailedHeldResume
  - exitWorkerRealPath
- The watchdog pin set with the patch: 28 files, 174 passed and 6 failed (above), 0 unhandled.
- `tsc --noEmit -p tsconfig.json` with the patch: passed.
- Not run in this slice:
  - test/realpath/scenarios
  - unit and integration as a whole
  - tsconfig.bot.json and tsconfig.fork24.json
- The scratch run of AUD-TX-050 and -051 at the default watchdog: 2/2, results above.

## The patch (CR-07 fix, against d6819621; apply from the repo root with `git apply`)

Copy the fenced block below into a file and apply it with `git apply`. It applied cleanly to the restored tree at
d6819621 (`git apply --check`).

```diff
diff --git a/.env.example b/.env.example
index e6dbc1c7..9317a26d 100644
--- a/.env.example
+++ b/.env.example
@@ -282,7 +282,7 @@ MEV_RESERVE_SELL_GAS=true             # [OPTIONAL] when true, a buy's affordabil
 # event loop. All optional with generous-but-safe defaults; the bot runs unchanged
 # with every var unset. Consumed by withTimeout + the watchdog + two-stage SIGINT.
 RPC_TIMEOUT_MS=15000                  # [OPTIONAL] wall-clock bound on every RPC and relay call and every WebSocket opening handshake (ms); a timed-out call is reconciled from chain truth, it never releases the nonce lock early; a WebSocket that has not opened in time is terminated and the owner retries (default: 15000)
-WATCHDOG_BUDGET_MS=60000              # [OPTIONAL] watchdog wall-clock budget per submit/cycle (ms); at least 50000 and at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS, or the start is refused (default: 60000)
+WATCHDOG_BUDGET_MS=60000              # [OPTIONAL] the floor (ms) under each exit's watchdog: an exit is given up at the longer of this and its own ladder bound (its private attempts, their confirm windows, the no-double-sell check, a takeover, a bloXroute cancel, the public fallback's settle), so a missed private attempt still reaches the public fallback; at least 50000 and at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS, or the start is refused (default: 60000)
 SIGINT_GRACE_MS=8000                  # [OPTIONAL] two-stage SIGINT grace period (ms) before force-exit (default: 8000)
 
 # Wallet nonce lock waits (AUD-TX-003, D-06). A signing op that waits this long for the wallet
diff --git a/src/anti-rug/exitTrigger.ts b/src/anti-rug/exitTrigger.ts
index 2ce9a6e9..eec5e4a6 100644
--- a/src/anti-rug/exitTrigger.ts
+++ b/src/anti-rug/exitTrigger.ts
@@ -56,7 +56,7 @@
 
 import type { ChainContext, DexConfig } from '../chainRegistry';
 import type { RugEvaluation, TriggerEvent } from './types';
-import { executeFullSell } from '../exitEngine';
+import { executeFullSell, exitGiveUpMs } from '../exitEngine';
 import { positionKey, positionLogFields, type PositionRef } from '../utils/positionRef';
 import { clearAllTimersForToken } from '../utils/exitManager';
 import { sendCtxAlert } from '../utils/notifier';
@@ -64,7 +64,6 @@ import { broadcast } from '../api/ws/broadcaster';
 import { logger } from '../utils/logger';
 import { isCircuitBreakerTripped, incrementCircuitBreaker } from './circuitBreaker';
 import { withTimeout } from '../utils/withTimeout';
-import { readEnvNumber } from '../utils/envNumber';
 import { recordDryRunDetection } from './dryRunOutcomes';
 
 const log = logger.child({ module: 'antiRug:exitTrigger' });
@@ -72,17 +71,19 @@ const log = logger.child({ module: 'antiRug:exitTrigger' });
 /**
  * WR-02 (21.2-13): wall-clock budget that bounds the DIRECT anti-rug
  * executeFullSell call so a stalled bundle.wait()/RPC can never wedge the single
- * Node event loop (T-21.2-HANGSUBMIT, Finding B). Reads the same WATCHDOG_BUDGET_MS
- * knob the serial-worker watchdog uses (default 60000ms — must exceed one 45s
- * confirm-window + margin). Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19,
+ * Node event loop (T-21.2-HANGSUBMIT, Finding B). Plan 24-27 (AUD-EXIT-032): the same
+ * bound the serial-worker watchdog uses, the exit's own ladder bound with WATCHDOG_BUDGET_MS
+ * as its floor. Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19,
  * D-22): read through the one strict parser, so `60s` is refused (the boot already
  * refused it, src/bot.ts assertEnvNumbers) instead of being read as 60 ms. The anti-rug exit deliberately stays on the DIRECT path (immediacy: a rug
  * is happening NOW; routing it behind possibly-queued routine exits would delay
  * the most time-critical exit), so the worker watchdog does not cover it — this
  * bound does.
  */
-function antiRugBudgetMs(): number {
-    return readEnvNumber('WATCHDOG_BUDGET_MS');
+function antiRugBudgetMs(ctx: ChainContext): number {
+    // Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the anti-rug exit's own ladder bound, never below
+    // WATCHDOG_BUDGET_MS (exitGiveUpMs), so its public fallback is reached after a missed private attempt.
+    return exitGiveUpMs(ctx, 'anti-rug');
 }
 
 // ---------------------------------------------------------------------------
@@ -332,11 +333,12 @@ export async function dispatchAntiRugExit(
     // queue at once and never signs later (before this, the abandoned executeFullSell stayed queued
     // and sold whenever the lock came free).
     const abort = new AbortController();
+    const budgetMs = antiRugBudgetMs(ctx);
     let success: boolean;
     try {
         success = await withTimeout(
             () => executeFullSell(ctx, dex, tokenAddress, feeTier, 'anti-rug', position, reasonDetail, { signal: abort.signal }),
-            antiRugBudgetMs(),
+            budgetMs,
             `anti-rug executeFullSell ${tokenAddress}`,
             { abort },
         );
@@ -351,7 +353,7 @@ export async function dispatchAntiRugExit(
                 chain,
                 ...ids,
                 token: tokenAddress,
-                budgetMs: antiRugBudgetMs(),
+                budgetMs: budgetMs,
                 err: err instanceof Error ? err.message : String(err),
                 op: 'antirug.exit.bounded-abort',
             },
@@ -361,7 +363,7 @@ export async function dispatchAntiRugExit(
         // Plan 24-17 Task 4 (AUD-EXIT-021, D-33): the watchdog never awaits its alert (contained by its catch).
         void sendCtxAlert(
             ctx,
-            `*[ANTI-RUG EXIT] Watchdog abort:* exit for \`${tokenAddress}\` exceeded ${antiRugBudgetMs()}ms ` +
+            `*[ANTI-RUG EXIT] Watchdog abort:* exit for \`${tokenAddress}\` exceeded ${budgetMs}ms ` +
                 '(or failed). Bot stays alive; the position is still held + monitored and will retry. ' +
                 'Check RPC/relay health.',
         ).catch((alertErr: unknown) => {
diff --git a/src/bot.ts b/src/bot.ts
index d10502b1..1668afef 100644
--- a/src/bot.ts
+++ b/src/bot.ts
@@ -90,7 +90,7 @@ import {
     clearAllTimers,
     hasExitMonitorTimer,
 } from "./utils/exitManager";
-import { startExitMonitor, resumeExitMonitor, setExitWorkerWatchdog, stopMonitoringReorgedBuy, registerIntentPosition, rebindExitPosition, liveExitState, serializeExitState, reconcileExitAttempts, type IntentSellRecord } from './exitEngine';
+import { startExitMonitor, resumeExitMonitor, setExitWorkerWatchdog, exitGiveUpMs, stopMonitoringReorgedBuy, registerIntentPosition, rebindExitPosition, liveExitState, serializeExitState, reconcileExitAttempts, type IntentSellRecord } from './exitEngine';
 import { positionDexUnresolved, storedPositionDex } from './utils/positionDex';
 import { approvePrivately } from './utils/privateApproval';
 import { intentRef, positionKey, tradeRef } from './utils/positionRef';
@@ -5628,8 +5628,10 @@ export async function resumeAntiRugMonitoring(contexts: ChainContext[]): Promise
  */
 export function installExitWatchdog(): void {
     const WATCHDOG_BUDGET_MS = readEnvNumber('WATCHDOG_BUDGET_MS');
-    setExitWorkerWatchdog(makeExitWatchdog({ budgetMs: WATCHDOG_BUDGET_MS }));
-    log.info({ op: 'watchdog.installed', budgetMs: WATCHDOG_BUDGET_MS }, 'Exit-worker watchdog armed');
+    // Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): each exit gives up at its own ladder bound;
+    // WATCHDOG_BUDGET_MS is the floor under it.
+    setExitWorkerWatchdog(makeExitWatchdog({ budgetMs: WATCHDOG_BUDGET_MS, budgetFor: (item) => exitGiveUpMs(item.ctx, item.reason) }));
+    log.info({ op: 'watchdog.installed', budgetMs: WATCHDOG_BUDGET_MS, floorOnly: true }, 'Exit-worker watchdog armed (each exit gives up at its own ladder bound, never below budgetMs)');
 }
 
 // ---------------------------------------------------------------------------
diff --git a/src/config.ts b/src/config.ts
index 7fbec6d9..ad3451c2 100644
--- a/src/config.ts
+++ b/src/config.ts
@@ -178,7 +178,7 @@ const REQUIRED_ENV_VARS: EnvVarSpec[] = [
     // parsePositiveInt discipline (reconciliation.ts:564). Registered here so plan
     // 21.2-09 (watchdog + two-stage SIGINT) consumes them without re-touching config.ts.
     { name: 'RPC_TIMEOUT_MS', required: false, description: 'Wall-clock bound (ms) on every RPC and relay call and every WebSocket opening handshake; a timed-out call is reconciled from chain truth, it never releases the nonce lock early, and a WebSocket that has not opened in time is terminated and retried by the chain WebSocket owner (AUD-ANTIRUG-008, D-38). Read through src/utils/envNumber.ts by src/utils/provider.ts (AUD-TX-008). (default: 15000)' },
-    { name: 'WATCHDOG_BUDGET_MS', required: false, description: 'Watchdog wall-clock budget per submit/cycle (ms); must exceed one 45s confirm-window + margin. Finding B. (default: 60000)' },
+    { name: 'WATCHDOG_BUDGET_MS', required: false, description: 'Floor (ms) under each exit watchdog: an exit is given up at the longer of this and its own ladder bound (AUD-EXIT-032). Finding B. (default: 60000)' },
     { name: 'SIGINT_GRACE_MS', required: false, description: 'Two-stage SIGINT grace period (ms) before force-exit. Finding B. (default: 8000)' },
 
     // --- Calm-gas sell inclusion (Phase 21.2, Finding A — STOP-THE-LINE-04-A) ---
diff --git a/src/exitEngine.ts b/src/exitEngine.ts
index 0642cdae..536ccaab 100644
--- a/src/exitEngine.ts
+++ b/src/exitEngine.ts
@@ -11,7 +11,7 @@ import { FloorRefused, floorFromQuote, pctToBps } from './utils/minOut';
 import { logger } from './utils/logger';
 import type { ChainContext, DexConfig, DexConfigV2, DexConfigV3 } from './chainRegistry';
 import { ROUTER_ABI, ERC20_ABI, V3_SWAP_ROUTER_ABI, V3_QUOTER_V2_ABI } from './utils/abis';
-import { ExitAbort, isExitAbort, type ExitBudget } from './utils/exitBudget';
+import { ExitAbort, exitLadderBudgetMs, isExitAbort, type ExitBudget } from './utils/exitBudget';
 import { tryAcquireSellLock, releaseSellLock, registerExitMonitor, rebindExitMonitor, clearAllTimersForToken, hasExitMonitorTimer, tryEnqueuePosition, releasePositionQueue, requestAntiRugUpgrade, markAntiRugAttempt, sellLockHolder, antiRugUpgradeRequested, whenAntiRugUpgradeRequested, type SellLockHandoff, type SellLockRelease } from './utils/exitManager';
 import { withNonceLock, createNonceLockTicket, type NonceLockErrorCode, type NonceLockOptions, type NonceLockTicket } from './utils/nonceAuthority';
 import { currentTakeover, settleTakeover, settleUnderLock, type SentTransaction, type TakeoverPayload } from './utils/txSettle';
@@ -912,6 +912,26 @@ export function privateAttemptBudget(reason: FullSellReason): number {
     return readEnvNumber('MEV_SELL_FALLBACK_ATTEMPTS');
 }
 
+/**
+ * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): when an exit's watchdog gives the exit up (aborts its
+ * give-up signal), for the worker watchdog (src/bot.ts installExitWatchdog) and the anti-rug dispatch
+ * (src/anti-rug/exitTrigger.ts). It is the exit's own ladder bound (exitLadderBudgetMs over its reason's private
+ * attempts), so a missed private attempt still reaches the public fallback. WATCHDOG_BUDGET_MS is a floor under it,
+ * never the budget itself.
+ */
+export function exitGiveUpMs(ctx: ChainContext, reason: FullSellReason): number {
+    const floor = readEnvNumber('WATCHDOG_BUDGET_MS');
+    let ladder: number;
+    try {
+        ladder = exitLadderBudgetMs(ctx, privateAttemptBudget(reason));
+    } catch (err) {
+        // The exit is still attempted: a bound that cannot be computed falls back to the floor, logged.
+        ctx.log.error({ err, reason, floorMs: floor, op: 'exit.watchdog.ladder-unknown' }, 'The exit ladder bound could not be computed: the watchdog gives up at WATCHDOG_BUDGET_MS');
+        return floor;
+    }
+    return Math.max(floor, ladder);
+}
+
 /**
  * Reason-aware public-fallback slippage percent (D-FALLBACK-NO-DOUBLE-SELL §Q3).
  * Routine fallbacks reuse the engine's configured exit slippage (~5%); anti-rug
diff --git a/src/utils/envNumber.ts b/src/utils/envNumber.ts
index d5d3ea7f..c6d9fa93 100644
--- a/src/utils/envNumber.ts
+++ b/src/utils/envNumber.ts
@@ -305,7 +305,7 @@ export const ENV_NUMBER_SPECS: Readonly<Record<string, EnvNumberSpec>> = Object.
         integer: true,
         allowZero: false,
         unit: 'ms',
-        description: 'watchdog wall-clock budget per exit submit (ms); at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (one confirm window plus one RPC bound)',
+        description: 'floor (ms) under each exit watchdog, which gives the exit up at the longer of this and its own ladder bound; at least MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS (one confirm window plus one RPC bound)',
     },
 
     // ---- Plan 24-23 Task 4 (AUD-DB-033, 24-REVIEW.md WR-34, D-19, D-22): the five numeric MEV
diff --git a/src/utils/exitBudget.ts b/src/utils/exitBudget.ts
index 88d74e0a..b9630f81 100644
--- a/src/utils/exitBudget.ts
+++ b/src/utils/exitBudget.ts
@@ -102,3 +102,27 @@ export function dashboardSellBudgetMs(ctx: ChainContext, attempts = 1): number {
     const missConfirmation = confirm + rpc;
     return attempts * attempt + missConfirmation + publicTxWaitMs();
 }
+
+/**
+ * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the longest an exit with `attempts` private attempts can
+ * take on `ctx`'s chain before its public fallback's last lock acquisition. Each exit watchdog gives up at this
+ * bound, never below WATCHDOG_BUDGET_MS (src/exitEngine.ts exitGiveUpMs). It adds three things to
+ * {@link dashboardSellBudgetMs} (the attempts, the miss confirmation and one public settle):
+ *   - a takeover (D-57). The first attempt may be signed on a nonce lent by a settling transaction. The taker's
+ *     own confirm window runs before the helper's reconcile window. A lost race re-signs once on the next nonce,
+ *     outside the attempt budget (D-409). That is one more confirm bound and one more attempt;
+ *   - on a bloXroute chain (BSC), a cancel per attempt, the re-signed one included. An attempt whose relayed
+ *     transaction is still open is cancelled by a public 0-value transfer, settled inside the wallet lock (D-426)
+ *     before the next attempt or the fallback. That is one public settle and one replacement (the D-05 ladder). A
+ *     cancel whose replacement the gas ceiling blocks keeps the lock with the wallet marked stuck and alerted
+ *     (D-05); no bound covers that;
+ *   - a margin of four RPC bounds for the fallback's own reads before it signs (balance, allowance, quote, fees).
+ */
+export function exitLadderBudgetMs(ctx: ChainContext, attempts: number): number {
+    const rpc = readEnvNumber('RPC_TIMEOUT_MS');
+    const confirm = reconcileInclusionBoundMs(buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain).confirmWindowMs);
+    const attempt = bundleTargetBlocks() * ctx.chain.blockTimeMs + rpc + confirm;
+    const takeover = confirm + attempt;
+    const cancels = ctx.chain.mevStrategy === 'bloxroute' ? (attempts + 1) * 2 * publicTxWaitMs() : 0;
+    return dashboardSellBudgetMs(ctx, attempts) + takeover + cancels + 4 * rpc;
+}
diff --git a/src/utils/exitWatchdog.ts b/src/utils/exitWatchdog.ts
index 253c09dc..8c047808 100644
--- a/src/utils/exitWatchdog.ts
+++ b/src/utils/exitWatchdog.ts
@@ -32,8 +32,17 @@ import type { ExitWatchdog, ExitWorkItem } from '../exitEngine';
 import { positionLogFields } from './positionRef';
 
 export interface ExitWatchdogOptions {
-    /** Wall-clock budget per submit (ms). Must exceed one 45s confirm-window + margin. */
+    /**
+     * Wall-clock budget per submit (ms), WATCHDOG_BUDGET_MS. Plan 24-27 (AUD-EXIT-032, CR-07): with `budgetFor` it
+     * is the floor under each item's own bound, not the budget.
+     */
     budgetMs: number;
+    /**
+     * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the item's own ladder bound (src/exitEngine.ts
+     * exitGiveUpMs). The item's budget is the larger of this and `budgetMs`, so a missed private attempt still
+     * reaches the public fallback before the watchdog gives the exit up.
+     */
+    budgetFor?: (item: ExitWorkItem) => number;
 }
 
 /**
@@ -44,8 +53,8 @@ export interface ExitWatchdogOptions {
  * passes its value straight through.
  */
 export function makeExitWatchdog(opts: ExitWatchdogOptions): ExitWatchdog {
-    const { budgetMs } = opts;
     return async (item: ExitWorkItem, op: (signal: AbortSignal) => Promise<boolean>): Promise<boolean> => {
+        const budgetMs = opts.budgetFor === undefined ? opts.budgetMs : Math.max(opts.budgetMs, opts.budgetFor(item));
         let timer: ReturnType<typeof setTimeout> | undefined;
         // A unique sentinel so a budget-overrun is distinguishable from a normal
         // false/true result WITHOUT throwing across the race. We RESOLVE the race
diff --git a/test/integration/anti-rug/multiSignalEnd2End.test.ts b/test/integration/anti-rug/multiSignalEnd2End.test.ts
index fa0a7be3..f90733fa 100644
--- a/test/integration/anti-rug/multiSignalEnd2End.test.ts
+++ b/test/integration/anti-rug/multiSignalEnd2End.test.ts
@@ -102,6 +102,8 @@ const executeFullSellMock = vi.fn();
 vi.mock('../../../src/exitEngine', () => ({
     reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
     executeFullSell: executeFullSellMock,
+    // Plan 24-27 Task 1 (AUD-EXIT-032): the dispatch's give-up bound; here the WATCHDOG_BUDGET_MS floor.
+    exitGiveUpMs: () => Number(process.env.WATCHDOG_BUDGET_MS || 60000),
 }));
 
 // db mocks for chain_state / lp_baseline statements pulled by detector.ts
diff --git a/test/realpath/triage/AUD-EXIT-032.test.ts b/test/realpath/triage/AUD-EXIT-032.test.ts
index be38cccb..1252681d 100644
--- a/test/realpath/triage/AUD-EXIT-032.test.ts
+++ b/test/realpath/triage/AUD-EXIT-032.test.ts
@@ -17,13 +17,17 @@
 //     worker (src/exitEngine.ts enqueueExit) with the bot's own watchdog installed (two private
 //     attempts, MEV_SELL_FALLBACK_ATTEMPTS in test/.env.test).
 //
+// Converted to fixedBug with the fix: each exit's watchdog gives up at its own ladder bound
+// (src/utils/exitBudget.ts exitLadderBudgetMs through src/exitEngine.ts exitGiveUpMs), never below
+// WATCHDOG_BUDGET_MS, for the worker watchdog and the anti-rug dispatch.
+//
 // Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
 
 import { describe, it, vi } from 'vitest';
 import { MaxUint256, getAddress } from 'ethers';
 import { encodeResult, type Submitted } from '../harness/chain';
 import { recordedLogs } from '../harness/capture';
-import { knownBug } from '../harness/knownBug';
+import { fixedBug } from '../harness/fixedBug';
 import { createScenario, type Scenario } from '../harness/world';
 import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell';
 import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path';
@@ -94,18 +98,15 @@ describe('AUD-EXIT-032: with default settings the 60 s exit watchdog makes the p
         await driveMissingBundles(sc, fromSubmit, () => result !== undefined && (result !== true || fallbackMined()));
 
         // closes-finding: AUD-EXIT-032
-        knownBug(ctx, 'AUD-EXIT-032', {
+        fixedBug(ctx, 'AUD-EXIT-032', {
             claim: 'antirug-missed-private-fallback-never-signs',
             correct: { fallbackSigned: true, fallbackMined: true, dispatchSold: true, watchdogAborts: 0 },
-            observed: { fallbackSigned: false, fallbackMined: false, dispatchSold: false, watchdogAborts: 1 },
             actual: {
                 fallbackSigned: sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s)),
                 fallbackMined: fallbackMined(),
                 dispatchSold: result ?? null,
                 watchdogAborts: opEntries('antirug.exit.bounded-abort', fromLog).length,
             },
-            expectedPlain: 'After the one private anti-rug attempt misses, the public fallback sell is signed and mines, and the dispatch reports the position sold.',
-            actualPlain: 'The anti-rug watchdog gives the exit up at 60 s, before the private attempt and its no-double-sell check end, so the public fallback never signs.',
         });
     });
 
@@ -122,17 +123,14 @@ describe('AUD-EXIT-032: with default settings the 60 s exit watchdog makes the p
         await driveMissingBundles(sc, fromSubmit, () => fallbackMined(), 2 * 60_000);
 
         // closes-finding: AUD-EXIT-032
-        knownBug(ctx, 'AUD-EXIT-032', {
+        fixedBug(ctx, 'AUD-EXIT-032', {
             claim: 'routine-missed-private-fallback-never-signs',
             correct: { fallbackSigned: true, fallbackMined: true, watchdogAborts: 0 },
-            observed: { fallbackSigned: false, fallbackMined: false, watchdogAborts: 1 },
             actual: {
                 fallbackSigned: sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s)),
                 fallbackMined: fallbackMined(),
                 watchdogAborts: opEntries('watchdog.abort', fromLog).length,
             },
-            expectedPlain: 'After both private routine attempts miss, the public fallback sell is signed and mines, and the worker watchdog does not give the exit up.',
-            actualPlain: 'The worker watchdog gives the exit up at 60 s, during the private attempts, so the public fallback never signs.',
         });
     });
 });
diff --git a/test/unit/anti-rug/exitTrigger.test.ts b/test/unit/anti-rug/exitTrigger.test.ts
index 7ea9a69f..f0c47468 100644
--- a/test/unit/anti-rug/exitTrigger.test.ts
+++ b/test/unit/anti-rug/exitTrigger.test.ts
@@ -77,6 +77,8 @@ const executeFullSellMock = vi.fn();
 vi.mock('../../../src/exitEngine', () => ({
     reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
     executeFullSell: executeFullSellMock,
+    // Plan 24-27 Task 1 (AUD-EXIT-032): the dispatch's give-up bound; here the WATCHDOG_BUDGET_MS floor.
+    exitGiveUpMs: () => Number(process.env.WATCHDOG_BUDGET_MS || 60000),
 }));
 
 const isCircuitBreakerTrippedMock = vi.fn();
diff --git a/test/unit/exitEngine/antiRugBounded.test.ts b/test/unit/exitEngine/antiRugBounded.test.ts
index ac64703b..73b1dfd2 100644
--- a/test/unit/exitEngine/antiRugBounded.test.ts
+++ b/test/unit/exitEngine/antiRugBounded.test.ts
@@ -36,6 +36,8 @@ const executeFullSellMock = vi.fn();
 vi.mock('../../../src/exitEngine', () => ({
     reconcileExitAttempts: vi.fn(async () => undefined), // plan 24-17 Task 10 (AUD-EXIT-017, D-36)
     executeFullSell: executeFullSellMock,
+    // Plan 24-27 Task 1 (AUD-EXIT-032): the dispatch's give-up bound; here the WATCHDOG_BUDGET_MS floor.
+    exitGiveUpMs: () => Number(process.env.WATCHDOG_BUDGET_MS || 60000),
 }));
 
 vi.mock('../../../src/utils/exitManager', () => ({
```
