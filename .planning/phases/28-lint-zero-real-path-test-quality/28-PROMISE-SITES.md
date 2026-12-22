# Phase 28 — Promise sites (AC-5)

Written by 28-09 (QUAL-02). The 75 `@typescript-eslint/no-floating-promises` and `no-misused-promises`
messages at the start of 28-09 (HEAD d7292aec): src/ 18, dashboard/src 12, test/ 45. Lines are those
ESLint reported then. src/ and dashboard/src are fixed by 28-09; each test/ row names the plan that fixes
its file (its rewrite plan, or the lint pass 28-37 to 28-41).

All 75 rows are fixed (28-41): each Plan cell names the commit that fixed the site, or the commit that deleted or moved
the file with its fake. At 28-41 ESLint reports no no-floating-promises or no-misused-promises problem in any row's
file that still exists.

Facts the src/ rows rely on (ethers 6.17.0, telegram 2.x as installed):

- `provider.off(event, listener)` is async. For `'block'` it does not reject: `getSubscription('block')`
  returns at once and the subscriber's `stop()` only clears its poll timer (HTTP) or hangs the
  unsubscribe on a separate promise chain (WebSocket). Were it to reject, the rejection would reach the
  process-level handler (`src/app/shutdown.ts` onUnhandledRejection: BOT STOPPED alert, controlled
  shutdown). After the fix it would be logged with the row's op instead; in every reachable case the
  outcome is the same (nothing happens).
- ethers calls a listener and ignores its return value (`emit`: `listener.call(...)` in a try that
  catches only a synchronous throw), so an async listener's rejection reaches the process-level handler.
- During a shutdown the process-level handler only logs a rejection
  (`process.unhandled-rejection.during-shutdown`).
- telegram's update dispatch awaits each handler inside a try and prints what it throws, so a handler's
  rejection never reaches the process. One handler is registered, and updates are already dispatched
  without waiting for each other.

## src/ (18)

| # | Site | Kind | Class | Today on rejection | Fix | After the fix | Plan |
|---|------|------|-------|--------------------|-----|---------------|------|
| 1 | src/anti-rug/detector.ts:149 | floating | provider listener (test reset of rug-event tickers) | `off('block')` cannot reject; would reach the process handler | `offBlockListener(...)`: `Promise.resolve(off).catch` logging op `antirug.rug-events.ticker-off-failed` | same reachable outcome (none); a rejection is logged with its op | 28-09, fixed b35caa60 |
| 2 | src/anti-rug/registry.ts:193 | floating | provider listener (escape ticker stops when idle) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.escape.ticker-off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 3 | src/anti-rug/registry.ts:304 | floating | provider listener (test reset of escape tickers) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.escape.ticker-off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 4 | src/anti-rug/rugEvents.ts:110 | floating | provider listener (rug-event ticker stops when no event is open) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.rug-events.ticker-off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 5 | src/anti-rug/signals/confirmGate.ts:146 | misused | async block handler given to `on('block')` (confirm-blocks gate) | the re-read and the escape catch their own errors; anything else rejects to the process handler (BOT STOPPED, controlled shutdown) | the work is `onConfirmBlock`; the stored synchronous `blockHandler` (same name, used by `on` and by `finish`'s `off`) calls it and `.catch` logs op `antirug.confirm-gate.handler-failed`, then rethrows | logged with its op, then the same process-handler outcome as today; no await added | 28-09, fixed b35caa60 |
| 6 | src/anti-rug/signals/evaluate.ts:271 (col 9) | floating | provider listener (LAST-WINS removes the prior Burn's watcher) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.v3-grace.off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 7 | src/anti-rug/signals/evaluate.ts:271 (col 39) | misused | async handler given to `off('block')` | — (identity only) | the stored synchronous listener `priorPending.blockHandler` is the one given to `on` | `off` removes the listener `on` added (AC-6) | 28-09, fixed b35caa60 |
| 8 | src/anti-rug/signals/evaluate.ts:285 (col 13) | floating | provider listener (stale grace watcher removes itself) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.v3-grace.off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 9 | src/anti-rug/signals/evaluate.ts:285 (col 43) | misused | async handler given to `off('block')` | — (identity only) | `off` gets the stored synchronous `blockHandler` | `off` removes the listener `on` added | 28-09, fixed b35caa60 |
| 10 | src/anti-rug/signals/evaluate.ts:290 (col 9) | floating | provider listener (grace timeout fired, watcher removes itself) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.v3-grace.off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 11 | src/anti-rug/signals/evaluate.ts:290 (col 39) | misused | async handler given to `off('block')` | — (identity only) | `off` gets the stored synchronous `blockHandler` | `off` removes the listener `on` added | 28-09, fixed b35caa60 |
| 12 | src/anti-rug/signals/evaluate.ts:345 | misused | async block handler given to `on('block')` (V3 grace watcher) | `evaluateV3MultiSignal` catches its own errors (verdict unknown); anything else rejects to the process handler | the work is `runTimeout`; the stored synchronous `blockHandler` calls it and `.catch` logs op `antirug.v3-grace.handler-failed`, then rethrows. The pending entry keeps both: `blockHandler` (on/off) and `runTimeout`, which the rug-event closer (rugEvents.ts closeCompleteRugEvents, watcherFailed) still runs itself with its own `logTickerFailed` catch | listener path: logged with its op, then the same process-handler outcome as today; closer path unchanged; no await added | 28-09, fixed b35caa60 |
| 13 | src/anti-rug/signals/evaluate.ts:368 (col 9) | floating | provider listener (Collect consumes the pending Burn) | `off('block')` cannot reject; would reach the process handler | `offBlockListener`, op `antirug.v3-grace.off-failed` | same reachable outcome; a rejection is logged with its op | 28-09, fixed b35caa60 |
| 14 | src/anti-rug/signals/evaluate.ts:368 (col 39) | misused | async handler given to `off('block')` | — (identity only) | `off` gets the stored synchronous `pending.blockHandler` | `off` removes the listener `on` added | 28-09, fixed b35caa60 |
| 15 | src/app/shutdown.ts:144 | floating | shutdown (WebSocket provider `removeAllListeners`) | during the shutdown: logged only by the process handler, the shutdown goes on | `Promise.resolve(...).catch` logging op `shutdown.ws.remove-listeners-failed` | logged only, the shutdown goes on | 28-09, fixed 8add775e |
| 16 | src/app/shutdown.ts:148 | floating | shutdown (WebSocket provider `destroy`, no owner) | during the shutdown: logged only by the process handler | `Promise.resolve(...).catch` logging op `shutdown.ws.destroy-failed` | logged only, the shutdown goes on | 28-09, fixed 8add775e |
| 17 | src/app/shutdown.ts:212 | floating | shutdown (continuation after the drains settle) | `allSettled` never rejects; a throw in the continuation was logged only by the process handler, and the drain deadline still proceeds | `.catch` logging op `shutdown.drains.settle-failed` | logged only; the deadline still proceeds | 28-09, fixed 8add775e |
| 18 | src/detection/telegramListener.ts:187 | misused | async handler given to `client.addEventHandler` | caught by the client's update dispatch and printed; never reaches the process | the handler is `onNewMessage`; the client gets a synchronous listener whose `.catch` logs op `telegram.handler-failed` | caught and logged; never reaches the process; no await added | 28-09, fixed ea038990 |

## dashboard/src (12)

React ignores an event handler's return value, so today a rejection of any of these is an unhandled
rejection in the browser. Each fix keeps that: a block-bodied handler `() => { void handle(); }` (or
`void` before the call), with the handler's own error path (its try/catch, where it has one) unchanged.
AC-7's no-bare-void rule is for src/ only.

| # | Site | Kind | Class | Fix | Plan |
|---|------|------|-------|-----|------|
| 19 | dashboard/src/components/LoginForm.tsx:47 | misused | UI handler (form submit) | `onSubmit={(e) => { void handleSubmit(e); }}` | 28-09, fixed b07bcdc5 |
| 20 | dashboard/src/components/PauseBanner.tsx:105 | misused | UI handler (Resume) | `onClick={() => { void handleResume(); }}` | 28-09, fixed b07bcdc5 |
| 21 | dashboard/src/components/anti-rug/AntiRugExitDetailModal.tsx:80 | floating | UI handler (copy the tx hash) | `void navigator.clipboard.writeText(txHash)`; the try still covers a synchronous throw only, as today | 28-09, fixed b07bcdc5 |
| 22 | dashboard/src/components/anti-rug/CircuitBreakerResetModal.tsx:182 | misused | UI handler (confirm reset) | `onClick={() => { void handleConfirm(); }}` | 28-09, fixed b07bcdc5 |
| 23 | dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx:78 | misused | UI handler (copy address) | `onClick={() => { void copy(); }}` | 28-09, fixed b07bcdc5 |
| 24 | dashboard/src/hooks/useApi.ts:63 | floating | UI data load in an effect | `void fetchData()` (fetchData catches its own errors into state) | 28-09, fixed b07bcdc5 |
| 25 | dashboard/src/pages/ChainControls.tsx:261 | misused | UI handler (Stop confirm) | `onConfirm={() => { void handleStopConfirm(); }}` | 28-09, fixed b07bcdc5 |
| 26 | dashboard/src/pages/ChainControls.tsx:275 | misused | UI handler (Start confirm) | `onConfirm={() => { void handleStartConfirm(); }}` | 28-09, fixed b07bcdc5 |
| 27 | dashboard/src/pages/ChainControls.tsx:281 | misused | UI handler (emergency sell confirm) | `onConfirm={() => { void handleEmergencySell(); }}` | 28-09, fixed b07bcdc5 |
| 28 | dashboard/src/pages/Login.tsx:7 | misused | UI handler (navigate after login) | `onSuccess={() => { void navigate('/'); }}` | 28-09, fixed b07bcdc5 |
| 29 | dashboard/src/pages/Overview.tsx:266 | misused | UI handler (force sell confirm) | `onConfirm={() => { void handleForceSell(); }}` | 28-09, fixed b07bcdc5 |
| 30 | dashboard/src/pages/TradeHistory.tsx:93 | misused | UI handler (CSV export) | `onClick={() => { void handleExportCsv(); }}` | 28-09, fixed b07bcdc5 |

## test/ (45)

Classes: **un-awaited entry point** (a bot entry point started and not awaited; fix: await it, or keep
it running with a `.catch` that records the error and an assertion that none was recorded), **observed
in-flight call** (a call kept running and watched through a flag set in `.then`/`.finally`; fix: keep
the promise and await it before the test ends, or end it in a `.catch` that fails the test), **thenable
stand-in** (a test helper that watches whether a promise is handled; fix: mark the deliberate floating
call with `void` and a reason, or route it through the helper's own handled path), **async mock
implementation** (an async function given to `mockImplementation` of a fake; removed with the fake by
the file's rewrite, D-10).

| # | Site | Kind | Class | Fix | Plan |
|---|------|------|-------|-----|------|
| 31 | test/integration/anti-rug/wsReconnectBackfill.test.ts:880 | misused | async mock implementation | removed with the fake by the rewrite | 28-22, fixed 21a358c8 |
| 32 | test/realpath/characterization/pollExitStrategy.test.ts:126 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-39: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-39, fixed a0b0321e |
| 33 | test/realpath/exitAttemptKillPoints.test.ts:213 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-39: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-39, fixed b2ed99b2 |
| 34 | test/realpath/exitAttemptKillPoints.test.ts:762 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-39: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-39, fixed b2ed99b2 |
| 35 | test/realpath/fixtures/exitKillChild.ts:64 | floating | un-awaited entry point (`resumeMultiChainMonitoring` in the kill-point child) | await, or `.catch` reporting the error to the parent; done in 28-39: `.catch` prints CHILD_ERROR with the reason and exits 1 (the code an unhandled rejection exits with) | 28-39, fixed a0b0321e |
| 36 | test/realpath/harnessRestart.test.ts:123 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-39: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-39, fixed b2ed99b2 |
| 37 | test/realpath/triage/AUD-ANTIRUG-018.test.ts:89 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-37: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-37, fixed 86a2d619 |
| 38 | test/realpath/triage/AUD-ANTIRUG-025.test.ts:121 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-37: `.catch` records the error and the test asserts none was recorded | 28-37, fixed 86a2d619 |
| 39 | test/realpath/triage/AUD-ANTIRUG-035.test.ts:50 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-37: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-37, fixed 86a2d619 |
| 40 | test/realpath/triage/AUD-ANTIRUG-037.test.ts:56 | floating | thenable stand-in (`Object.defineProperty(p, 'then', ...)`) | `void` with a reason, or the helper's handled path; done in 28-37: `void` with a reason (defineProperty returns the watched promise) | 28-37, fixed 86a2d619 |
| 41 | test/realpath/triage/AUD-ANTIRUG-037.test.ts:68 | floating | thenable stand-in (`nativeThen(undefined, ...)`) | `void` with a reason, or the helper's handled path; done in 28-37: `void` with a reason (the handler only marks the recorded rejection handled) | 28-37, fixed 86a2d619 |
| 42 | test/realpath/triage/AUD-BUY-002.test.ts:370 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-37: `.catch` records the error and the test asserts none was recorded | 28-37, fixed a2e52796 |
| 43 | test/realpath/triage/AUD-BUY-047.test.ts:49 | floating | observed in-flight call (`handleNewPairForChain(...).finally`) | keep the promise and await it, or `.catch` failing the test; done in 28-37: kept as `snipe` and awaited once the snipe has settled | 28-37, fixed a2e52796 |
| 44 | test/realpath/triage/AUD-BUY-048.test.ts:87 | floating | observed in-flight call (`confirmDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-37: kept as `confirming` and awaited once the confirmation has settled | 28-37, fixed a2e52796 |
| 45 | test/realpath/triage/AUD-BUY-057.test.ts:40 | floating | observed in-flight call (`handleNewPairForChain(...).finally`) | keep the promise and await it, or `.catch` failing the test; done in 28-37: kept as `snipe` and awaited once the snipe has settled | 28-37, fixed a2e52796 |
| 46 | test/realpath/triage/AUD-EXIT-013.test.ts:91 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 47 | test/realpath/triage/AUD-EXIT-013.test.ts:205 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 48 | test/realpath/triage/AUD-EXIT-015.test.ts:119 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 49 | test/realpath/triage/AUD-EXIT-015.test.ts:184 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 50 | test/realpath/triage/AUD-EXIT-015.test.ts:240 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 51 | test/realpath/triage/AUD-EXIT-017.test.ts:245 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 52 | test/realpath/triage/AUD-EXIT-017.test.ts:311 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 53 | test/realpath/triage/AUD-EXIT-025.test.ts:93 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 54 | test/realpath/triage/AUD-EXIT-053.test.ts:89 | floating | un-awaited entry point (`resumeMultiChainMonitoring`) | await, or `.catch` recording the error; done in 28-38: `.catch` records the error and an onTestFinished check asserts none was recorded | 28-38, fixed a310f899 |
| 55 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:231 | floating | observed in-flight call (`confirmDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 56 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:284 | floating | observed in-flight call (`confirmDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 57 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:337 | floating | observed in-flight call (`confirmDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 58 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:407 | floating | observed in-flight call (`runDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 59 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:430 | floating | observed in-flight call (`runDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 60 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:468 | floating | observed in-flight call (`runDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 61 | test/realpath/triage/AUD-SCRIPTS-004.test.ts:481 | floating | observed in-flight call (`runDeliberateBuy(...).then`) | keep the promise and await it, or `.catch` failing the test; done in 28-38: passed to inFlight, whose `.catch` records a rejection and an onTestFinished check asserts none | 28-38, fixed f51ecd0f |
| 62 | test/realpath/triage/AUD-TX-002.test.ts:375 | floating | observed in-flight call (`exit.then`) | keep the promise and await it, or `.catch` failing the test; done in 28-37: kept as `exitDone` and awaited once the exit has completed | 28-37, fixed c4982335 |
| 63 | test/realpath/triage/AUD-TX-072.test.ts:153 | floating | observed in-flight call (`sc.graph.exitEngine...` chain) | keep the promise and await it, or `.catch` failing the test; done in 28-37: kept as `sellDone` and awaited (stepUntil) before the test ends | 28-37, fixed c4982335 |
| 64 | test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts:61 | floating | un-awaited entry point (`resumeMultiChainMonitoring` in the child) | await, or `.catch` reporting the error to the parent; done in 28-38: `.catch` prints CHILD_ERROR with the rejection and exits 1 (the child's fail) | 28-38, fixed f51ecd0f |
| 65 | test/unit/anti-rug/detectorEvaluator.test.ts:484 | misused | async mock implementation | removed with the fake by the rewrite | 28-21, fixed 79af7817 |
| 66 | test/unit/anti-rug/detectorRegistry.test.ts:575 | misused | async mock implementation | removed with the fake by the rewrite | 28-21, fixed 43345e38 |
| 67 | test/unit/anti-rug/detectorRegistry.test.ts:631 | misused | async mock implementation | removed with the fake by the rewrite | 28-21, fixed 43345e38 |
| 68 | test/unit/bot/exitFailedHeldResume.test.ts:300 | floating | un-awaited entry point (`resumeMultiChainMonitoring` with a cast fake context) | removed or awaited by the rewrite | 28-19, fixed bec1872b |
| 69 | test/unit/bot/exitFailedHeldResume.test.ts:365 | floating | un-awaited entry point (as row 68) | removed or awaited by the rewrite | 28-19, fixed bec1872b |
| 70 | test/unit/bot/exitFailedHeldResume.test.ts:390 | floating | un-awaited entry point (as row 68) | removed or awaited by the rewrite | 28-19, fixed bec1872b |
| 71 | test/unit/bot/exitFailedHeldResume.test.ts:437 | floating | un-awaited entry point (as row 68) | removed or awaited by the rewrite | 28-19, fixed bec1872b |
| 72 | test/unit/bot/noDoubleBuyReconcile.test.ts:504 | misused | async mock implementation | removed with the fake by the rewrite | 28-18, fixed 5eac7261 |
| 73 | test/unit/bot/noDoubleBuyReconcile.test.ts:618 | misused | async mock implementation | removed with the fake by the rewrite | 28-18, fixed 5eac7261 |
| 74 | test/unit/exitEngine/attemptBudget.test.ts:162 | misused | async mock implementation | removed with the fake by the rewrite | 28-17, fixed 0d687d9d |
| 75 | test/unit/exitEngine/attemptBudget.test.ts:194 | misused | async mock implementation | removed with the fake by the rewrite | 28-17, fixed 0d687d9d |

Note for the rewrite plans (28-21, 28-22): since 28-09 the V3 grace watcher and the confirm gate give
ethers a synchronous listener (`blockHandler`) that returns nothing, so a test that awaited a captured
block listener to let the evaluation finish (detectorEvaluator, multiSignalEnd2End) no longer waits by
doing so; a real-path rewrite steps blocks instead (`stepUntil`).
