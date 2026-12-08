---
phase: 24-capital-safety-fixes
plan: 24
subsystem: anti-rug detector, WebSocket owner, dashboard Start
tags: [anti-rug, websocket, backfill, http-polling, circuit-breaker, triage]
status: complete
requires:
  - phase: 24-22
    provides: the registered G1 findings (AUD-ANTIRUG-028..037, AUD-TX-033..035, AUD-BUY-042)
  - phase: 24-23
    provides: the 91-row phase24 baseline
provides:
  - restart resume registers every position first and arms each chain once (resumeAntiRugPosition, armResumedChain)
  - rug events and confirm gates survive RPC errors (retried per block, bounded, alerted); contained block listeners
  - the anti-rug checkpoint holds below the first backfill, pending escapes and armed gates; only acknowledged rug-log subscriptions count as coverage
  - the WebSocket owner times out a stalled first handshake, counts a socket closed before #finishAttempt as failed, keeps HTTP heads out of lastLiveBlock and retries owed DEX backfill windows
  - one anti-rug HTTP poller per chain with truthful health and stopAntiRugHttpPollers(); Start branches on the owner; trigger pair is the pool
affects: [24-25, 24-27, 24-28, 24-29, 29]
actuals:
  tokens: 35800
  tasks: 6
  commits: 46
plan_head_before: 6495ebfae410d11eb548ed1925dab55847543b0f
plan_head_after: 1344e34146c1d71e33492a2d7ca39f0a31e5cff7
key-files:
  created:
    - test/realpath/triage/AUD-ANTIRUG-028.test.ts .. AUD-ANTIRUG-037.test.ts (ten files)
    - test/realpath/triage/AUD-TX-033.test.ts, AUD-TX-034.test.ts, AUD-TX-035.test.ts
    - test/realpath/triage/AUD-BUY-042.test.ts
  modified:
    - src/anti-rug/detector.ts
    - src/anti-rug/exitTrigger.ts
    - src/anti-rug/types.ts
    - src/utils/provider.ts
    - src/bot.ts
    - test/realpath/triage/fixtures/AUD-API-002-restart.ts
key-decisions:
  - "D-318..D-329 (slice 1), D-330..D-340 (slice 2), D-341..D-353 (slice 3): one line each below"
requirements-completed: [CAP-05, CAP-12, CAP-13, CAP-17]
duration: 3 slices
completed: 2026-11-21
---

# Phase 24 Plan 24: G1 anti-rug detector and WebSocket owner fixes Summary

All fourteen G1 findings are fixed, each with a real-path failing test first:
- After a restart, every resumed position's downtime is read.
- RPC errors no longer close rug events or drop armed confirm gates.
- The anti-rug checkpoint never passes a block it has not covered.
- A refused or unproven rug-log subscription alerts, and its blocks are read over HTTP.
- The WebSocket owner recovers from a stalled or half-open socket and retries DEX backfill windows that failed.
- A chain without a WebSocket runs one anti-rug poller whose health is truthful.
- Start never puts a WebSocket chain on HTTP polling.
- A circuit-breaker trigger names the right pair.

## Findings fixed

| Finding | Review | Fix commit | What changed |
| --- | --- | --- | --- |
| AUD-ANTIRUG-028 | CR-10 | cc6c050d | the restart resume registers every position (deferArm) and arms each chain once, from the boot checkpoint |
| AUD-ANTIRUG-029 | CR-11 | 3cb206df | an evaluation without a verdict keeps its rug event open and retries it each block; after retryBlocks it alerts once |
| AUD-ANTIRUG-030 | CR-12 | 3cb206df | a failed confirm-gate re-read keeps the gate armed; it re-reads on the next block, bounded and alerted |
| AUD-ANTIRUG-037 | IN-18 | 3cb206df | the confirm gate's and V3 grace watcher's block listeners are contained; a failed install alerts and retries |
| AUD-ANTIRUG-034 | WR-21 | dd4d3f14 | the checkpoint state starts with its gap open; only the first completed backfill lets live heartbeats advance it |
| AUD-ANTIRUG-033 | WR-20 | 542545cc | the checkpoint stays below every armed confirm gate's and pending escape's rug-event block |
| AUD-ANTIRUG-031 | WR-18 | 69b7977a | a rug-log subscription counts only once the node acknowledges it; an uncovered heartbeat alerts once, reads over HTTP and re-subscribes |
| AUD-ANTIRUG-032 | WR-19 | abf49c63 | lastLiveBlock holds only socket blocks; a new subscription is proven by one overlapping backfill |
| AUD-TX-033 | CR-13 | 148c5f0f | the first WebSocket gets the RPC_TIMEOUT_MS opening deadline and reconnects when it stalls |
| AUD-TX-034 | WR-23 | e91defea | a reconnect socket that opens and closes before #finishAttempt counts as a failed attempt |
| AUD-TX-035 | IN-17 | 57894629 | a failed, head-less or cut-short reconnect backfill window is owed per subscriber and read again on the next heartbeat |
| AUD-ANTIRUG-035 | WR-22 | 0f8c7d91 | one anti-rug HTTP poller per chain; 3 failed polls in a row read unprotected with one alert; stopAntiRugHttpPollers() |
| AUD-BUY-042 | WR-52 | 0d097190 | Start branches on the WebSocket owner alone; a destroyed owner warns and starts nothing |
| AUD-ANTIRUG-036 | IN-15 | 31af3fb3 | a trigger event's pair is the registered pool; destination is its own field |

- Triage: `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=77 pending=0 warn=0`, exactly the expected count (91 at 24-23 end, -14 fixed here); none of the 77 rows is a 24-24 finding.
- Acceptance: `#lastLiveBlock = head` outside comments 0; `deferArm: true` 1; `ANTI-RUG EVALUATION FAILED` 1; `export function stopAntiRugHttpPollers` 1; `if (ctx.wsOwner && ctx.wsProvider)` 0.

## For 24-25

- `resumeAntiRugPosition(ctx: ChainContext, trade: ResumeAntiRugTrade): Promise<void>` and `armResumedChain(ctx: ChainContext): Promise<void>`: src/bot.ts, module-private, just above `resumeAntiRugMonitoring` (CR-01 contains them). Step 3 and Step 4 of the resume each make one awaited call to them.
- `stopAntiRugHttpPollers(): void`: exported from src/anti-rug/detector.ts. It clears every chain's poller and resets its state; a tick in flight writes nothing after its current await. Nothing calls it yet, so CR-04's shutdown cleanup must.

## Tests

- New, each converted to fixedBug in its fix commit (17 claims in 14 files): test/realpath/triage/AUD-ANTIRUG-028, -029, -030 (2 claims), -031, -032, -033, -034, -035 (2 claims), -036, -037, AUD-TX-033, -034, -035 and AUD-BUY-042 .test.ts.
- Existing tests changed, details only, claims unchanged:
  - AUD-ANTIRUG-025 (9dc5efb0)
  - AUD-ANTIRUG-005 (2c6d66e5)
  - AUD-ANTIRUG-027 (97409374)
  - AUD-ANTIRUG-018 (a81a578b)
- Fixture: AUD-API-002-restart.ts gains `wsDestroyedInBody` (d81f85af).
- Final unit+integration run (each slice): 166 files, 1521 tests, 0 failed, 0 unhandled. tsc clean on both configs; check-realpath-mocks 0 violations.

## Decisions

Slice 1:
- D-318: the boot checkpoint is captured where the stored checkpoint is already read; writeCheckpoint adds no read.
- D-319: resumeFrom also applies to the HTTP poller's start.
- D-320: only rebaselineAtRestart's first attempt defers its arm.
- D-321: resumeAntiRugPosition and armResumedChain stay module-private; a ResumeAntiRugTrade interface replaces the inline row type.
- D-322: CR-11, CR-12 and IN-18 share one behavior commit, because they are one mechanism.
- D-323: an LP Transfer without a Burn is evaluated through the event retry, so it closes one block later.
- D-324: the retry bound counts every new block, including blocks while a run is in flight.
- D-325: the gate ends after failedReads > retryBlocks.
- D-326: the install-failure alert is sent once per chain and key.
- D-327: AUD-ANTIRUG-037's test stubs only on('block') through a Proxy over the real provider.
- D-328: in AUD-ANTIRUG-030's second case, eth_blockNumber fails until the evaluator's error is logged.
- D-329 (deviation): AUD-ANTIRUG-025's detail follows the deferred resume arm, in its own test commit.

Slice 2:
- D-330: AUD-ANTIRUG-034's test makes the queue busy through the owner's own serialize.
- D-331: AUD-TX-034's test uses the same stand-in.
- D-332: AUD-ANTIRUG-031 records unhandled rejections with its own process listener.
- D-333: subscribeRugLogs bounds the acknowledgement wait with RPC_TIMEOUT_MS; a late id is unsubscribed.
- D-334: an uncovered heartbeat reads with the ordinary backfill, re-subscribes one at a time, and alerts once per streak.
- D-335: the WR-19 proof waits for a block from the subscription's own connection.
- D-336: PendingEscape.eventBlock undefined holds nothing.
- D-337: inDisconnectWindow records whether anti-rug already ran its 'disconnected' handling.
- D-338, D-339, D-340 (deviations): the details of AUD-ANTIRUG-005, -018 and -027 follow the new hold and subscribe rules.

Slice 3:
- D-341: a paused DEX subscriber owes nothing.
- D-342: one owedFrom per subscriber, kept at the earliest owed block. A re-read may include blocks already delivered; the buy claim and isTokenSniped prevent a second buy.
- D-343: owed windows are retried on the 30 s heartbeat, one retry at a time, never during a reconnect backfill.
- D-344: the one-poller guard is httpPolling, set before the first await; a failed start resets it.
- D-345: a restart resume's rewind on an HTTP chain goes to the running poller (httpPollRewindTo). No new test drives it; AUD-ANTIRUG-018 passes.
- D-346: a no-new-block tick is a good poll. 'unprotected' applies with or without positions. Recovery logs and broadcasts but does not alert.
- D-347: _resetRegistryForTesting clears the stored poller intervals.
- D-348: AUD-ANTIRUG-035 spreads its arms over the poll interval, because ethers merges identical requests within 250 ms.
- D-349 (deviation): withRealBoot gains wsDestroyedInBody; the sibling restart tests were re-run and pass.
- D-350: AUD-BUY-042 uses a destroyed owner, because the review's mid-reconnect case cannot happen.
- D-351: TriggerEvent.destination is optional (for trips persisted before it); the dashboard type is unchanged.
- D-352: AUD-ANTIRUG-036 trips the breaker with one trigger. The observed pair was the V2 router.
- D-353 (deviation): one failed `node -e` edit ran on the default Node 24. It wrote nothing, and no test ran on it.

## Deviations from Plan

- The existing-test detail commits listed above: 9dc5efb0, 2c6d66e5, 97409374, a81a578b. Each was a test commit after its fix; no claim was weakened.
- D-330 and D-331 test technique: a busy owner queue made through the owner's own serialize, because the plan's head-read hold cannot land a heartbeat between the registration and the first backfill.
- D-349 (fixture option) and D-353 (Node version slip) above.
- No new S0/S1 finding was found, and no rail or harness file changed.
- AUD-ANTIRUG-007 (Phase 29) describes the stacked pollers that 0f8c7d91 fixes. Its register entry is untouched.

## User Setup Required

None. Two things the operator sees differently:
- A chain without a WebSocket URL now reports 'unprotected', with one `[ANTI-RUG UNPROTECTED]` alert, after three failed anti-rug polls in a row (6 s).
- A failed DEX backfill after a WebSocket reconnect is retried every 30 s, logged as `ws.backfill.owed` and `ws.backfill.retried`.

## Self-Check: PASSED

All 14 new triage test files exist; all 12 fix commits and the 5 test/fixture detail commits are ancestors of HEAD.
