# 24-19 slice 1 hand-off: Tasks 1-3 (AUD-ANTIRUG-003, -004, -021). SLICE COMPLETE

UFV-06 premise: agrees (24-FORK-RESULTS.json: the real HORSE removal at block 18401608 matched Transfer, Transfer, Burn). Tasks 1 and 2 started under it.

## Commits
- 1b2e2c33 behavior(24-19): one rug event per removal transaction gets one confirm gate, one exit and one breaker count (Fixes: AUD-ANTIRUG-003)
- 386ebdb1 docs(24-19): record AUD-ANTIRUG-003 fixed
- c2e0e19a test(24-19): re-record flashbots-v3-anti-rug for the AUD-ANTIRUG-003 rug event id
- c6383814 behavior(24-19): a V2 LP Transfer is judged by the withdrawal destination its removal's Burn names (Fixes: AUD-ANTIRUG-021)
- f6f2db43 docs(24-19): record AUD-ANTIRUG-021 fixed
- 863728f3 test(24-19): AUD-TX-003 waits for the emergency send to reach the node before reading its nonce
- 18d37c13 behavior(24-19): a failed anti-rug escape is retried on each new block until it sells, the position closes, or the retry window ends (Fixes: AUD-ANTIRUG-004)
- 8fb68d7d test(24-19): the AUD-ANTIRUG-004 stuck-nonce claim reads only bug-neutral setup before its label
- 5d06867d docs(24-19): record AUD-ANTIRUG-004 fixed
- (this file) docs(24-19)

## Findings fixed
- AUD-ANTIRUG-003 (fix 1b2e2c33): all matched logs of one transaction are one rug event per position (id `trade:N@0x<first 8 bytes of tx hash>`). Each log is evaluated on arrival with the event's earlier logs; the first unsafe verdict claims the event (one confirm gate, or the exit at confirmBlocks 0); later logs are logged and ignored; a safe verdict leaves the event open until the next block the detector sees (or the end of an HTTP poll). The breaker counts an event id once in its window. A confirm gate or V3 grace timeout of an unregistered position dispatches nothing.
- AUD-ANTIRUG-021 (fix c6383814): once the event holds the pair's Burn, every log of it is judged by the Burn's `to`; an LP Transfer into the pair or to 0x0 waits for its Burn; any other LP Transfer keeps its own `to`; a waiting Transfer whose block closes with no Burn is judged by its own `to` (fail-closed).
- AUD-ANTIRUG-004 (fix 18d37c13): one escape per position, one attempt in flight; a failed attempt is retried on each new block (anti-rug path) for at most `<PREFIX>_ANTIRUG_RETRY_BLOCKS` blocks, then `antirug.retry.exhausted` alerts and the position stays failed-held and monitored. Retries carry the event id (breaker counts once); a later removal takes the escape over as a new event with a fresh window. Sold, genuine close, dry-run and breaker-tripped end the escape. `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0.

## Decisions and deviations (D-158 onward)
- D-158: the rug event id names the transaction by its first 8 bytes: the full hash made a 64-hex run in log lines, which the recordings guard refuses outside named hash fields (4 violations on the first re-record). The full hash is kept internally for the V3 grace check.
- D-159: events close on `ctx.httpProvider.on('block')`, the detector's existing block source (confirm gate, V3 grace), not the owner's newHeads (the owner has no subscriber block API). A provider without `.on` logs `antirug.event.ticker-failed` and the log is still evaluated.
- D-160: the latency case sets `confirmBlocks = 0` on the loaded config: `ETH_ANTIRUG_CONFIRM_BLOCKS` has a parser minimum of 1.
- D-161: Task 3 reading of "or the Transfer `to` only when it is the pair itself being burned through": Burn `to` once the Burn is in the event; Transfers to the pair or 0x0 wait for it; the no-Burn fallback at block close uses the Transfer's own `to`.
- D-162: order Task 1, Task 3, Task 2 (Task 3 builds on Task 1's evidence set). No money effect.
- D-163: `ARB_ANTIRUG_RETRY_BLOCKS` default 1000 (250 s): 300 s at 0.25 s is 1200 blocks, above the plan's key maximum of 1000. ETH 25, BSC 100, Base 150.
- D-164: a retry does not re-evaluate the signals (the plan: retried until it sells or the position closes); the window counts blocks seen since the escape started, in-flight blocks included.
- D-165: the AUD-EXIT-014 failed-upgrade case and the AUD-EXIT-007 anti-rug V3 case assumed one dispatch per rug (one breaker slot, one alert, one exit-fired per dispatch). Now: one breaker slot per event; one watchdog alert per watchdog-aborted dispatch; one exit-fired per dispatch. Diagnosed with a temporary trace (restored): in the EXIT-014 case the third dispatch waited on the upgraded routine exit, which sold, so it ended without a watchdog abort.
- D-166: AUD-TX-003 failed after 1b2e2c33 (passes on the slice base 6939d8ad, checked): with one dispatch instead of three, the wait ending on `exit.full.submitted` returned a step before the send reached the node. The detail now waits for the send; its nonce is B's, as before.
- D-167: the flashbots-v3-anti-rug recording was missed in 1b2e2c33 (it gained the rugEventId field) and re-recorded in its own test commit c2e0e19a; the v3 scenario is red at 1b2e2c33 only.
- No mutation or revert RED runs (D-120). The split claim's RED on the parent was run once: `{ unsafeVerdicts: 2, exits: 2, breakerCounts: 2, handledSafeBeforeBurn: false }`, so it stays a labelled claim.

## Flags for the orchestrator
- Not from this slice: the recordings guard (scripts/update-recordings.ts, same rules as test/realpath/recordingsGuard.test.ts) reports 12 violations at the slice base: `exit_attempts.outcome_json` holds a 64-hex run (24-17) in bloxroute-full-sell, public-full-sell, flashbots-v2/v3 partial, stop-loss, trailing, urgency and anti-rug. recordingsGuard.test.ts probably fails at f9e7cb5. I did not change it.
- Each retry that overruns its watchdog sends its own "[ANTI-RUG EXIT] Watchdog abort" alert (about 5 in a 25-block ETH window behind a stuck wallet).
- AUD-ANTIRUG-004 sub-claim 2 (re-arming the poll after a refusal) relies on the existing `rearmPollIfHeld` on upgrade-cancelled (24-17/24-18). AUD-EXIT-007's stillPolled claim passes with retries; no separate test.
- One parallel run timed out at 15 s: re-recording at the same time as the 461-worker unit run (CPU contention). Alone: 2 tests in 4 s.

## What the next slice needs
- AUD-ANTIRUG-005 (backfill): `backfillSinceLastSeen` still calls the evaluator shim directly with no rug event, so it bypasses the event keys. Route backfill logs through the per-position events (`rugEventFor` / handle) and close each chunk with `closeCompleteRugEvents(ctx, chunkEnd + 1)`, as the HTTP poller does. An exit-if-held backfill should call `startAntiRugEscape`, so it joins the escape and the breaker counts once.
- `ensureRugEventTicker` / `ensureEscapeTicker` use `ctx.httpProvider.on('block')`. The HTTP poller already closes events after each poll.
- New ops: antirug.event.{log-ignored,already-handled,closed-safe,awaiting-burn,ticker-failed,no-burn-eval-failed}, antirug.cb.event-already-counted, antirug.confirm-gate.position-gone, antirug.escape.{in-flight,retry-pending,retry,done,threw,ticker-failed}, antirug.retry.exhausted.
- New exports: `dispatchAntiRugExit` and `AntiRugDispatchOutcome` (exitTrigger), `RugEventHandle` and `_getPendingEscapeForTesting` (detector), `rugEventIdOf` (events), `TriggerEvent.rugEventId`, `AntiRugConfig.retryBlocks`.

## Tests run
- AUD-ANTIRUG-003.test.ts: 3/3 (1b2e2c33). Then with Task 3: 003 + 021, 4/4.
- unit + integration: the first run had 9 failures plus 1 unhandled rejection (detectorRegistry mock provider has no `.on`; fixed with the guarded ticker). Then 166 files, 1524 tests, 0 failed, 0 unhandled, three times (Task 1, Task 3, Task 2).
- Env gates (envExampleSpecs, rails/envExampleSync): 2 files, 16 tests, 0 failed.
- Realpath files pinning the detector (003, 004, 005, 021, EXIT-014, EXIT-026, BUY-002, SCRIPTS-004, TX-032, EXIT-004, TX-003, API-002, TX-002, EXIT-007, flashbots-v2, flashbots-v3): 16 files, 100 tests, 2 failed (EXIT-007, TX-003; D-165, D-166). After the fixes: TX-003 2/2, EXIT-007 9/9, 004 3/3, 004 + EXIT-014 10/10. Recordings re-recorded: flashbots-v2-anti-rug (3 times), flashbots-v3-anti-rug (2 times).

## New and converted test files
- Converted: test/realpath/triage/AUD-ANTIRUG-003.test.ts (+ split-removal-logs-dispatch-twice, + latency case), AUD-ANTIRUG-021.test.ts, AUD-ANTIRUG-004.test.ts (+ escape-behind-unreplaceable-stuck-nonce-dropped, + five-retries plain case).
- New fixtures: test/realpath/triage/fixtures/AUD-ANTIRUG-003-split.ts, AUD-ANTIRUG-004-retry.ts.
- Changed: AUD-EXIT-014.test.ts, AUD-EXIT-007.test.ts, AUD-TX-003.test.ts, scenarios/flashbots-v2.test.ts (tag), recordings flashbots-v2/v3-anti-rug.jsonl, test/unit/anti-rug/detectorEvaluator.test.ts and test/integration/anti-rug/wsReconnectBackfill.test.ts (exitTrigger mock gains dispatchAntiRugExit).
