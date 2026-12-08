# 24-24 slice 2 hand-off (Tasks 3-4)

## Result

- Task 3: AUD-ANTIRUG-034 (WR-21), AUD-ANTIRUG-033 (WR-20), AUD-ANTIRUG-031 (WR-18) and AUD-ANTIRUG-032 (WR-19) fixed.
- Task 4: AUD-TX-033 (CR-13) and AUD-TX-034 (WR-23) fixed.
- Each finding has three commits:
  - a RED commit with its new triage test and `set-triage --outcome confirmed`;
  - the behavior commit with the fix and the fixedBug conversion;
  - a docs commit with `set-triage --outcome fixed`.
- `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after the last set-triage.
- Acceptance check: `grep -v '^\s*//' src/utils/provider.ts | grep -c "#lastLiveBlock = head"` prints 0.
- `check.ts --stage phase24` was not run.
- No new finding was found; nothing was registered.

## Commits

- 5a6dbb01 test(24-24): AUD-ANTIRUG-034 RED, a heartbeat before the first backfill moves the checkpoint over the downtime
- dd4d3f14 behavior(24-24): the anti-rug checkpoint state starts with its gap open, so only the first completed backfill opens the live advance (Fixes: AUD-ANTIRUG-034)
- f7c34282 docs(24-24): AUD-ANTIRUG-034 triage fixed
- 6effe45a test(24-24): AUD-ANTIRUG-033 RED, a stop while a detected rug's escape keeps failing loses the rug at the restart
- 542545cc behavior(24-24): the anti-rug checkpoint stays below the rug-event block of every armed confirm gate and pending escape (Fixes: AUD-ANTIRUG-033)
- 2c6d66e5 test(24-24): AUD-ANTIRUG-005's cursor detail waits for the heartbeat after the escape sells
- 0cd17efa docs(24-24): AUD-ANTIRUG-033 triage fixed
- 60bd4412 test(24-24): AUD-ANTIRUG-031 RED, a refused rug-log subscription after a reconnect is silent and the pull is never read
- 69b7977a behavior(24-24): the rug-log subscription counts only once the node acknowledges it, and a heartbeat that finds the positions uncovered alerts once, reads their blocks over HTTP and re-subscribes (Fixes: AUD-ANTIRUG-031)
- 97409374 test(24-24): AUD-ANTIRUG-027's re-baselined alert detail is read once the acknowledged subscription settled
- a81a578b test(24-24): AUD-ANTIRUG-018 mines a block every 12 s after the pull so the rug's confirm gate ends
- 03b8bfbb docs(24-24): AUD-ANTIRUG-031 triage fixed
- 8c191572 test(24-24): AUD-ANTIRUG-032 RED, the owner counts the reconnect backfill's HTTP head as a live block
- abf49c63 behavior(24-24): only socket blocks set the owner's lastLiveBlock, and a new rug-log subscription is proven by one overlapping backfill before the live stream advances (Fixes: AUD-ANTIRUG-032)
- 8cab7c53 docs(24-24): AUD-ANTIRUG-032 triage fixed
- d33cb553 test(24-24): AUD-TX-033 RED, a stalled first WebSocket handshake is never timed out
- 148c5f0f behavior(24-24): the first WebSocket gets the RPC_TIMEOUT_MS opening deadline and reconnects when it stalls, and an anti-rug arm during a reconnect runs the disconnect handling it missed (Fixes: AUD-TX-033)
- 4570f5a4 docs(24-24): AUD-TX-033 triage fixed
- 2d2c7e60 test(24-24): AUD-TX-034 RED, a reconnect socket closing before #finishAttempt leaves the owner up on a dead socket
- e91defea behavior(24-24): a reconnect socket that opens and closes before the owner settles the attempt counts as a failed attempt (Fixes: AUD-TX-034)
- 76bf7df5 docs(24-24): AUD-TX-034 triage fixed
- (this file) docs(24-24)

## Findings fixed

- **AUD-ANTIRUG-034 (WR-21), fix dd4d3f14.** `checkpointFor` creates the state with `gap: true`. Only a completed backfill (`backfillDone`) closes it.
- **AUD-ANTIRUG-033 (WR-20), fix 542545cc.**
  - `fullyEvaluatedThrough` also holds below the event block of every pending escape (`PendingEscape.eventBlock`).
  - It also holds below every armed confirm gate. The gates are tracked in the new `pendingGates` map (per chain, keyed by the gate).
  - A gate's hold is set before its trigger-block read. It is released in `finish()`, in `installFailed`, and when the trigger-block read throws.
  - Nothing is persisted and there is no schema step.
- **AUD-ANTIRUG-031 (WR-18), fix 69b7977a.**
  - `refreshRugLogSubscription` subscribes through `subscribeRugLogs`. It sends `eth_subscribe ['logs', filter]`, waits up to RPC_TIMEOUT_MS for the id, and registers a handler with the provider's `_register`. That handler wraps each message with `_wrapLog` and dispatches it.
  - A late id after the timeout is unsubscribed again.
  - A refused or unanswered request logs `antirug.listener.subscribe-failed` and leaves no subscription.
  - `ChainAntiRugState` has `rugSub` (`{ id, handle: { active } }`), `alertedUnprotected` and `resubscribing`.
  - `dropRugSubscription` stops the old handler and sends `eth_unsubscribe` without awaiting it.
  - A provider without the socket internals (a unit-test stub) still uses `on()`/`off()`, with `id: null`.
  - `antiRugHealth` and the "unchanged" check use `rugSubscriptionLive`. This replaces the listenerCount check and its stale comment (IN-19).
  - `advanceCheckpointFromLive` advances live only while `rugLogsCovered` holds: owner up, an acknowledged subscription on `owner.current`, and every registered address in its filter.
  - When coverage is missing, `onRugLogsUncovered` runs:
    - one `[ANTI-RUG UNPROTECTED]` alert per uncovered streak (op `antirug.listener.unprotected`);
    - a backfill each heartbeat (the HTTP catch-up);
    - one queued re-subscribe at a time through `owner.serialize`.
- **AUD-ANTIRUG-032 (WR-19), fix abf49c63.**
  - Owner side:
    - Only socket blocks set `#lastLiveBlock`.
    - The reconnect backfill's HTTP head goes to `#backfilledThrough`. The next reconnect backfill starts after max(lastLiveBlock, backfilledThrough).
    - The stale check's first HTTP head goes to `#staleBase`.
    - New getter `lastLiveGeneration`: the generation of the socket that delivered the newest block.
  - Detector side, `CheckpointState.proof`:
    - Each acknowledged subscription on an owner sets `proof = { seq, mustReach }`. `mustReach` is the current connection's last live block, or null until that connection delivers one (after a reconnect).
    - With a proof owed, `runBackfill` reads from `COVERAGE_OVERLAP_BLOCKS` = 3 below the checkpoint. A run whose HTTP head reached `mustReach` settles the proof (op `antirug.coverage.proven`).
    - The heartbeat does not advance while a proof is owed. Once the connection has delivered a block, the heartbeat runs the proving backfill (op `antirug.coverage.proving`).
    - On a live socket, the registration's own backfill usually settles the proof.
- **AUD-TX-033 (CR-13), fix 148c5f0f.**
  - `create()` arms `#armFirstOpenDeadline` (RPC_TIMEOUT_MS). When it fires it logs `ws.connect.timeout` with `initial: true`, bumps the generation and calls `#onDown`, which emits 'disconnected' and starts the reconnect loop.
  - When `startChainAntiRugListener` finds the owner reconnecting and anti-rug has not handled a disconnect in this window (`inDisconnectWindow`), it runs the 'disconnected' handling: gap open, 60 s alert timer.
- **AUD-TX-034 (WR-23), fix e91defea.**
  - An opened attempt socket that closes while `#reconnecting` is set bumps the generation.
  - `#finishAttempt` treats an 'open' outcome whose socket is not OPEN as 'close'.

## For slice 3 (Tasks 5-6) and 24-25

- The rug-log subscription no longer goes through ethers' `on()` on a real WebSocketProvider. Code or tests that count the provider's listeners for the rug filter will see 0. `node.subscriptions` still shows the `logs` subscription.
- `refreshRugLogSubscription` now waits for a network round trip (at most RPC_TIMEOUT_MS) inside the owner's queue. An alert or log that a caller sends after `registerAntiRugPosition` therefore comes one I/O turn later (see the AUD-ANTIRUG-027 detail change).
- An armed confirm gate or a pending escape now holds the checkpoint below its event block (up to confirmBlocks + retryBlocks blocks). A test that freezes the chain after a rug sees the cursor stay below the rug (see the AUD-ANTIRUG-018 setup change).
- `stopAntiRugHttpPollers()` (WR-22, AUD-ANTIRUG-035) is still not written. `startHttpPollingAntiRug` still starts a new poller on every call.
- `resumeAntiRugPosition` and `armResumedChain` in src/bot.ts are unchanged since slice 1.

## Decisions and deviations

- D-330: the AUD-ANTIRUG-034 test makes the owner's queue busy through the owner's own `serialize`. Two queued changes are used: the first is queued before the buy; the second is queued after anti-rug's registration was queued and before its refresh. That is the only way to land a heartbeat between the registration and the first backfill. A backfill head-read hold, as in the plan, cannot do it, because `cp.running` is already set when that read starts.
- D-331: the AUD-TX-034 test uses the same `serialize` stand-in for a busy queue, as the review's trigger describes.
- D-332: the AUD-ANTIRUG-031 test records unhandled rejections with its own process listener, which keeps the run free of Vitest unhandled errors. The test ends with a second drop while the node answers again, so the refused subscriber's provider is destroyed while that listener is still installed. Before the fix that destroy rejected again; since the fix the test asserts there were no unhandled rejections. No child process was needed.
- D-333: `subscribeRugLogs` bounds the acknowledgement wait with RPC_TIMEOUT_MS. The wait runs in the owner's queue, and ethers never rejects the callbacks of a socket that does not open. A late id is unsubscribed.
- D-334: an uncovered heartbeat reads the blocks with the ordinary backfill (the HTTP catch-up, every 30 s) and re-subscribes through `owner.serialize`, one at a time. The alert fires once per uncovered streak and resets on the first covered heartbeat.
- D-335: the WR-19 proof waits for a block from the subscription's own connection (`lastLiveGeneration === generation`). It needs an HTTP head at or above that connection's last live block. The overlap is applied to every backfill that runs while a proof is owed.
- D-336: `PendingEscape.eventBlock` undefined holds nothing. Today every escape comes from a gate that passes the log's block.
- D-337: `inDisconnectWindow` tells whether anti-rug already ran the 'disconnected' handling. `healthState` cannot tell this, because a fresh state starts as 'disconnected'.
- D-338 (deviation): AUD-ANTIRUG-005's detail "cursor past the pull right after the sale" assumed the old hold rules. It now waits for the next heartbeat after the escape sells, in its own test commit 2c6d66e5 (after 542545cc). The claim is unchanged.
- D-339 (deviation): AUD-ANTIRUG-018 froze the chain after its pull. Under WR-20 the armed gate then held the cursor below the rug, and the claim's `cursorReachedRugBlock` failed. The test now mines a block every 12 s in that window, as the chain would, so the gate ends; this is in test commit a81a578b. The claim is unchanged. My nearby run after 542545cc did not include 018; the broad run after 69b7977a caught it.
- D-340 (deviation): AUD-ANTIRUG-027's third case checked the RE-BASELINED alert right after the position registered. That alert now comes one I/O turn later (the acknowledged subscribe), so the check moved after the subscription settles, in test commit 97409374.

## New and converted test files

- New, now fixedBug (1 claim each):
  - test/realpath/triage/AUD-ANTIRUG-034.test.ts
  - test/realpath/triage/AUD-ANTIRUG-033.test.ts
  - test/realpath/triage/AUD-ANTIRUG-031.test.ts
  - test/realpath/triage/AUD-ANTIRUG-032.test.ts
  - test/realpath/triage/AUD-TX-033.test.ts
  - test/realpath/triage/AUD-TX-034.test.ts
- Changed, details only:
  - test/realpath/triage/AUD-ANTIRUG-005.test.ts
  - test/realpath/triage/AUD-ANTIRUG-018.test.ts
  - test/realpath/triage/AUD-ANTIRUG-027.test.ts

## Tests run

- Each finding's own file after its fix: 1/1 passed, 0 unhandled.
- The plan's verify for both tasks (all six files together): 6 files, 6 tests passed. Triage RESULT PASS.
- Nearby realpath runs, all passed in the end:
  - after WR-21: 10 files, 29 tests;
  - after WR-20: 12 files, 33 passed and 1 failed (005's detail, D-338). 005 then passed 3/3;
  - after WR-18: 28 files, 76 passed and 2 failed (018 and 027, D-339 and D-340). Both then passed 4/4;
  - after WR-19: 28 files, 78 tests;
  - after CR-13: 13 files, 94 tests;
  - after WR-23: 10 files, 81 tests.
- `scripts/check-realpath-mocks.ts`: 0 violations.
- `tsc --noEmit -p .`: clean.
- unit + integration once at the end: 166 files, 1521 tests passed, 0 failed, no unhandled errors.
