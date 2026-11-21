# 24-24 slice 3 hand-off (Tasks 5-6, the plan's last slice)

## Result

- Task 5: AUD-TX-035 (IN-17) and AUD-ANTIRUG-035 (WR-22) fixed.
- Task 6: AUD-BUY-042 (WR-52) and AUD-ANTIRUG-036 (IN-15) fixed. G1 is closed: all 14 findings of the plan are fixed.
- Each finding has three commits: a RED commit (new triage test plus `set-triage --outcome confirmed`), the behavior commit (fix plus fixedBug conversion), and a docs commit (`set-triage --outcome fixed`).
- `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after each set-triage.
- Acceptance checks:
  - `grep -c "export function stopAntiRugHttpPollers" src/anti-rug/detector.ts` prints 1.
  - `grep -c "if (ctx.wsOwner && ctx.wsProvider)" src/bot.ts` prints 0.
- `check.ts --stage phase24`: see Tests run.
- No new finding was found; nothing was registered.

## Commits

- fe3ebd23 test(24-24): AUD-TX-035 RED, a failed DEX backfill window after a reconnect is never read again
- 57894629 behavior(24-24): a reconnect backfill window that fails, loses its head read or is cut short is owed by its subscriber and read again on the next heartbeat (Fixes: AUD-TX-035)
- bd92323a docs(24-24): AUD-TX-035 triage fixed
- dd6e52b5 test(24-24): AUD-ANTIRUG-035 RED, every anti-rug arm on an HTTP-only chain starts another poller and failed polls still read connected
- 0f8c7d91 behavior(24-24): each chain without a WebSocket runs one anti-rug HTTP poller, three failed polls in a row read unprotected with one alert, and stopAntiRugHttpPollers stops them (Fixes: AUD-ANTIRUG-035)
- e6e321f1 docs(24-24): AUD-ANTIRUG-035 triage fixed
- d81f85af test(24-24): AUD-BUY-042 RED, Start after the chain WebSocket owner was destroyed starts HTTP DEX pollers on the WebSocket chain (also the withRealBoot option, D-349)
- 0d097190 behavior(24-24): Start tells a WebSocket chain by its owner alone, registers a missing DEX subscriber on it, and a destroyed owner answers with a warning and starts nothing (Fixes: AUD-BUY-042)
- 5e5cb94d docs(24-24): AUD-BUY-042 triage fixed
- 1466b0bc test(24-24): AUD-ANTIRUG-036 RED, a circuit-breaker trigger names the removal's destination as its pair
- 31af3fb3 behavior(24-24): a circuit-breaker trigger event names the registered pool as its pair and carries the removal's destination as its own field (Fixes: AUD-ANTIRUG-036)
- 1344e341 docs(24-24): AUD-ANTIRUG-036 triage fixed
- (this file and 24-24-SUMMARY.md) docs(24-24)

## Findings fixed

- **AUD-TX-035 (IN-17), fix 57894629.** src/utils/provider.ts:
  - `WsEntry` has `backfilledThrough` and `owedFrom`.
  - A reconnect backfill window that is not read becomes owed by that subscriber (op `ws.backfill.owed`). That covers a subscriber backfill that threw, a failed head read (all backfillers), and a new drop that cut the loop short (that subscriber and every later one).
  - The owner's 30 s heartbeat runs `#retryOwed`, which reads [owedFrom, HTTP head] for each owed active subscriber (op `ws.backfill.retried` or `ws.backfill.retry-failed`). The next reconnect backfill also starts an owed subscriber at owedFrom.
  - No alert (D-33).
- **AUD-ANTIRUG-035 (WR-22), fix 0f8c7d91.** src/anti-rug/detector.ts:
  - `ChainAntiRugState` has `httpPollTimer`, `httpPollFailures`, `httpPollAlerted` and `httpPollRewindTo`.
  - `startHttpPollingAntiRug` starts one poller per chain. A later arm returns early and hands a restart resume's boot checkpoint to the running poller (op `antirug.http-polling.rewind`).
  - `HTTP_POLL_UNPROTECTED_FAILURES` = 3. After three failed ticks in a row, antiRugHealth reads 'unprotected', one `[ANTI-RUG UNPROTECTED]` alert is sent (op `antirug.http-polling.unprotected`) and health is broadcast. The next good tick ends the streak (op `antirug.http-polling.recovered`).
  - New export `stopAntiRugHttpPollers()`.
- **AUD-BUY-042 (WR-52), fix 0d097190.** src/bot.ts onRestart:
  - It branches on `ctx.wsOwner` alone.
  - A missing DEX subscriber is registered with `owner.register(dexWsSubscriber(ctx, dex))`.
  - A destroyed owner: warning "The chain WebSocket was shut down (the bot is stopping); no DEX listener was started" (op `chain.restart.ws-owner-destroyed`). No DEX listener is started.
- **AUD-ANTIRUG-036 (IN-15), fix 31af3fb3.**
  - src/anti-rug/exitTrigger.ts: the trigger's `pair` is `opts.pool` (the detector always passes the position's pairOrPoolAddress), or '0x' if a caller passes none.
  - src/anti-rug/types.ts: `TriggerEvent.destination?` holds signals.destination.

## For 24-25 (CR-01, CR-04)

- `resumeAntiRugPosition(ctx: ChainContext, trade: ResumeAntiRugTrade): Promise<void>` and `armResumedChain(ctx: ChainContext): Promise<void>`: src/bot.ts, module-private, declared just above `resumeAntiRugMonitoring` (lines 4943 and 4987 at 1344e341). They are unchanged since slice 1.
- `stopAntiRugHttpPollers(): void`: src/anti-rug/detector.ts, exported (line 2392 at 1344e341). What it does:
  - clears every chain's poller interval;
  - resets httpPolling, httpPollCompleted, the failure count, the alert flag and the rewind;
  - logs `antirug.http-polling.stopped` per chain.
  
  A tick in flight writes nothing after its current await. A poller still reading its start head starts nothing. Nothing calls it yet: the shutdown cleanup (CR-04) must.
- The shutdown cleanup destroys a chain's owner only `if (ctx.wsProvider)`. While the owner lives, its current provider is never null, so this is equivalent today. AUD-BUY-042's case shows what a destroyed owner then means for Start.

## Decisions and deviations

- D-341: a paused DEX subscriber (dashboard Stop) owes nothing. pause() clears owedFrom, so a later Start does not replay a window from before the Stop, as before the fix.
- D-342: one owedFrom per subscriber, kept at the earliest owed block (the plan's shape). A second failure while still owed re-reads from the first owed block to the new head, which can include blocks a socket already delivered. The DEX handler's claim and isTokenSniped keep a bought pair from being bought twice; the cost is re-evaluating a pair that was skipped. The DEX backfill's maxBackfillBlocks bound ([DEX GAP] alert) caps how far an owed window can grow.
- D-343: owed windows are retried on the owner's 30 s heartbeat, one retry at a time, and not while a reconnect backfill runs. A retry whose socket generation was replaced while it ran leaves the owed state to the new connection's backfill.
- D-344: the one-poller guard is `httpPolling`, set before the poller's first await, so an arm made while the start head is read cannot start a second poller. A start that throws resets it, and the next arm tries again.
- D-345: the restart resume's boot-checkpoint rewind on an HTTP chain (AUD-ANTIRUG-028 there) goes to the running poller as `httpPollRewindTo`, applied at its next tick (lastBlock = the lower of the two). No new test drives this path (D-120: no edge-case tests). AUD-ANTIRUG-018 (a restart on an HTTP chain) passes.
- D-346: a tick that reads the head and finds no new block counts as a good poll. 'unprotected' applies with or without positions, as the WebSocket path's down states do. Recovery logs and broadcasts but sends no alert.
- D-347: `_resetRegistryForTesting` also clears the poller intervals, which are now stored.
- D-348: AUD-ANTIRUG-035 case 1 spreads its three arms over the 2 s poll interval: the boot arm 1 s after the DEX poller, the extra arm 1.4 s after the registration's. ethers answers an identical request made within 250 ms of another from its own cache. With the arms 210 ms apart (diagnosed: phases 20 ms and 230 ms), two pollers showed as one query.
- D-349 (deviation, test fixture): AUD-BUY-042 needs the shared fixture `withRealBoot` (test/realpath/triage/fixtures/AUD-API-002-restart.ts, not under harness/) to accept a body that destroyed the owner. The new option `wsDestroyedInBody` makes the SIGINT end expect no open socket instead of one socket closed; it is in RED commit d81f85af. AUD-API-002, AUD-BUY-008, AUD-BUY-011 and wsOwner.test.ts were re-run and pass.
- D-350: the review's mid-reconnect trigger cannot happen, as the plan says. The test uses a destroyed owner (as at shutdown), and the Start route's reply carries the warning.
- D-351: `TriggerEvent.destination` is optional, because trips persisted before it (D-43) are read back without it. The dashboard's mirror type (dashboard/src/types/api.ts) is unchanged; its CB-reset modal already shows signals.destination.
- D-352: AUD-ANTIRUG-036 trips the breaker with ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=1. The observed pair was the V2 router: removeLiquidityETH burns to the router, so the router is the Burn's destination.
- D-353 (deviation, rule): one `node -e` string-replace for the AUD-ANTIRUG-035 test header ran without the Node 22 PATH prefix (Node 24.18). It failed with a syntax error and wrote nothing. The edit was then made with the Edit tool. No test, tsc or tool ran on Node 24.
- Note: AUD-ANTIRUG-007 (confirmed, Phase 29, no test) describes the same stacked pollers and stale health that 0f8c7d91 fixes. Its register entry is untouched (D-120: nothing else in the register). Its in-flight guard part was already in place (tickRunning).

## New and converted test files

- New, now fixedBug:
  - test/realpath/triage/AUD-TX-035.test.ts (1 claim)
  - test/realpath/triage/AUD-ANTIRUG-035.test.ts (2 claims: stacked-http-pollers, failed-polls-read-connected)
  - test/realpath/triage/AUD-BUY-042.test.ts (1 claim)
  - test/realpath/triage/AUD-ANTIRUG-036.test.ts (1 claim)
- Changed: test/realpath/triage/fixtures/AUD-API-002-restart.ts (`wsDestroyedInBody`, D-349). No existing test's claim or detail changed in this slice.

## Tests run

- Each finding's own file after its fix: TX-035 1/1, ANTIRUG-035 2/2, BUY-042 1/1, ANTIRUG-036 1/1 passed, 0 unhandled.
- Task 5 verify (both files) and Task 6 verify (both files): passed. Triage RESULT PASS.
- Nearby realpath runs, all passed:
  - after IN-17: AUD-TX-003, AUD-ANTIRUG-005, -032, AUD-TX-033, -034, AUD-ANTIRUG-001, AUD-BUY-008, AUD-ANTIRUG-008, -031: 9 files, 19 tests;
  - after WR-22: AUD-ANTIRUG-018, AUD-BUY-036, AUD-ANTIRUG-028, -008, AUD-BUY-011, -019, AUD-DB-015, AUD-EXIT-017: 8 files, 19 tests;
  - after WR-52: AUD-API-002, AUD-BUY-008, -011, -042, wsOwner.test.ts: 5 files, 20 tests;
  - after IN-15: AUD-ANTIRUG-003, -004, -005, -010, -036, AUD-EXIT-014, AUD-TX-002: 7 files, 43 tests.
- `scripts/check-realpath-mocks.ts`: 0 violations.
- `tsc --noEmit` on tsconfig.json and tsconfig.bot.json: clean.
- unit + integration once at the end: 166 files, 1521 tests passed, 0 failed, no unhandled errors.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=77 pending=0 warn=0`, exactly the expected count (91 at 24-23 end, -14 fixed here); none of the 77 rows is a 24-24 finding.
