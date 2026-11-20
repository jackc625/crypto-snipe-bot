# 24-19 slice 2 hand-off: the recordings-guard failure, then Tasks 4-6 (AUD-ANTIRUG-005, -018, AUD-BUY-036). SLICE COMPLETE

## Commits
- de05f5cd test(24-19): the recordings guard reads exit_attempts.outcome_json as JSON text and checks its hash field
- 757ba475 test(24-19): AUD-ANTIRUG-005 RED a failed reconnect backfill is never retried, so the rug log inside the gap is never acted on
- 8de801c6 behavior(24-19): anti-rug catches up from its processed checkpoint after any gap and exits a still-held position once through its rug event (Fixes: AUD-ANTIRUG-005)
- ccff928a docs(24-19): record AUD-ANTIRUG-005 fixed
- 9bdfda16 behavior(24-19): the anti-rug HTTP poller catches up a gap in provider-sized chunks, advancing its block chunk by chunk (Fixes: AUD-ANTIRUG-018)
- ce37307f docs(24-19): record AUD-ANTIRUG-018 fixed
- 4cd732c4 behavior(24-19): the DEX HTTP poller catches up an outage in provider-sized chunks, advancing its cursor per chunk (Fixes: AUD-BUY-036)
- 2a295a79 test(24-19): the harness AC-01 case expects schema 15 (24-17's exit_attempts table)
- 3ffb044d docs(24-19): record AUD-BUY-036 fixed
- (this file) docs(24-19)

## Recordings guard (step 0)
Confirmed failing at the slice base: recordingsGuard.test.ts 2 of 14 failed, 12 violations (`exit_attempts.outcome_json` held the sell's 64-hex hash). Cause: the scan read outcome_json (JSON text, written by 24-17) as one plain string, so its `hash` was not a named hash field. Fixed in test/realpath/recordingsScan.ts (not under harness/**) the way 24-10 did for `buy_intents.signed_hashes`: in db rows outcome_json must be a JSON object and is walked with every rule. Bad and good cases added to recordingsGuard.test.ts. No recording changed. After: recordingsGuard 14/14, scenarios 4 files 36/36 (5 files, 36 tests with the guard).

## Findings fixed
- AUD-ANTIRUG-005 (fix 8de801c6): `chain_state.last_seen_block` is the processed checkpoint. The live stream moves it on each healthy owner heartbeat to the owner's last live block - 1, held below any block still being evaluated, any open rug event and any waiting V3 Burn; a disconnect opens a gap and holds it until a backfill has read the gap. The backfill reads [checkpoint + 1, head] in backfillCapBlocks chunks with getLogsChunked, advancing the checkpoint per chunk; a failed read holds it, alerts once and is retried on the next heartbeat, reconnect or registration; one backfill per chain at a time. Replayed logs go through `dispatchEvent` (same rug events), so a handled event is ignored and an unsafe verdict for a held position exits once through the escape (D-41 exit-if-held). No write of last_seen_block in src/utils/provider.ts (grep: 0).
- AUD-ANTIRUG-018 (fix 9bdfda16): the anti-rug HTTP poller reads [stored + 1, head] in backfillCapBlocks chunks, dispatches and closes each chunk's events, advances its block and the checkpoint per chunk (never backwards); one tick at a time per poller.
- AUD-BUY-036 (fix 4cd732c4): the DEX HTTP poller reads [lastBlock + 1, head] in backfillCapBlocks chunks, dispatching each chunk's launches and advancing lastBlock per chunk. The 24-11 rescan, the 24-10 in-flight guard and the 24-18 stopped-chain generation are unchanged (AUD-BUY-011 and AUD-BUY-019 pass).
- `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after each record.

## AC-43 RED (for the SUMMARY)
The AC-43 case (wsOwner.test.ts) run at 757ba475, the fix's parent: failed on `expected undefined to be 'trade:1@0x545bcb67999272ea'`. The sell counts ({1, 1}) and the single dispatch held already; the dispatch carried no rug event id (the backfill called the evaluator with no event). failed-backfill-gap-skipped at 757ba475 reproduced as knownBug: `{ checkpointAtFailure: preGap, exitsForGapRug: 0, checkpointPastLiveBlocks: false }`.

## Decisions and deviations (D-168 onward)
- D-168: the recordings fix parses outcome_json in the scan instead of masking the hash. It is a real, deterministic transaction hash, and masking it would hide it from the real-hash check. No re-record needed.
- D-169: AUD-ANTIRUG-005 claim backfill-fires-live-exit keeps its name, but its `correct` now follows D-41 (exit-if-held), not the Phase 23 D-BACKFILL comment: `{ gapRugSells: 1, dispatchedThroughRugEvent: true }`. At the parent the exit happens but without the event id, so the claim still fails there. AC-68 ("byte-for-byte or stricter") cannot hold for this claim because the ruling reversed it.
- D-170: the live checkpoint moves on the owner's heartbeat (every 30 s), from `lastLiveBlock - 1`. This costs no extra RPC and needs no new block listener (the owner has no subscriber block API, D-159). After a drop, at most 30 s plus the outage is replayed (duplicates are ignored by event id).
- D-171: the failed-backfill retry "timer" is that heartbeat (30 s), plus the reconnect and the next registration. No separate timer.
- D-172: a failed backfill sends one "[ANTI-RUG BACKFILL FAILED]" alert per failure streak (sub-claim 4, Rule 2).
- D-173: the gap above maxBackfillBlocks branch stays as before (fail closed, [GAP DETECTED], move to head). It is now measured from the processed checkpoint. The first start's row with last_seen_block 0 still takes it: that is AUD-ANTIRUG-024 (planned in 24-21), left untouched.
- D-174: a backfilled unsafe verdict logs `antirug.backfill.unsafe` (with rugEventId). The 'too-late' log and broadcast are gone, because the exit path broadcasts its own outcome. The integration test's Test 25 was rewritten to this contract.
- D-175: the backfill's head is still `httpProvider.getBlockNumber()`, not the owner's last live block, which is still the pre-outage head right after a reconnect.
- D-176: re-recorded the 10 flashbots golden masters. The only change is added `chain_state` update lines (the heartbeat checkpoint writes): 133 lines in total, including 60 in each urgency recording. The guard passes over all 154 files.
- D-177: the anti-rug HTTP poller has a per-poller in-flight guard, because a chunked catch-up can outlast 2 s. The stacked pollers (one more per registration on a chain with no WS URL) are AUD-ANTIRUG-007 (S2, confirmed, in no Phase 24 plan): not fixed here.
- D-178: the 018 and 036 fixed tests end with a control over-range request. Once fixed, nothing else trips the range-limit fault, and the harness fails a test whose fault never fired. The control also proves the limit is live.
- D-179 (money rule, mirrored from 24-07, flagged): the DEX HTTP poller does not read a gap above maxBackfillBlocks. It logs `dex.poll.gap-too-large`, sends a [DEX GAP] alert and resumes at the head, which is the bound the WebSocket listener's reconnect backfill already applies. A launch older than the bound is not bought late. Inside the bound, launches from the outage are now found and go to the normal buy path (risk gate included), as on the WS path. The alternative, no bound, would send arbitrarily old launches to the buy path after a long outage.
- D-180: the DEX poller dispatches each chunk's launches as it reads them (before: after both reads); the rescan still reads against the pre-tick lastBlock.
- D-181 (deviation, not from this slice): harness.test.ts AC-01 expected schema 14; f935d48 (24-17) raised it to 15, so it failed at the slice base. Fixed in its own test commit 2a295a79.
- Root-pin guard: run as the card's script, copied to the scratchpad with comments removed and the logic unchanged, before the first edit and before every commit. PIN-OK each time.

## Flags for the orchestrator
- D-179's DEX gap bound (above): check it agrees with the money rules you want for HTTP-only chains.
- AUD-ANTIRUG-007 (stacked anti-rug HTTP pollers) is still open and in no plan.
- With confirmBlocks 0, a backfill's exit still runs inside the backfill loop (AUD-ANTIRUG-005 sub-claim 5, not in this task's text). The registering buy awaits that backfill. Not changed.

## What the next slice needs
- New ops: antirug.backfill.unsafe, dex.poll.gap-too-large. Removed: antirug.backfill.too-late. New alert: "[ANTI-RUG BACKFILL FAILED]".
- New internals in detector.ts: `CheckpointState`/`checkpoints` (reset in `_resetRegistryForTesting`), `advanceCheckpointFromLive` (heartbeat), `fullyEvaluatedThrough`, `markInFlight`, `persistedCheckpoint`/`writeCheckpoint`; `dispatchEvent(ctx, log, source)`. `getLogsForBackfill` stays exported (unit tests) but src no longer calls it.
- Tasks 7-10 are next (V3 signals, breaker persistence, dry-run evidence). AUD-ANTIRUG-010's schema step will sit next to chain_state; the checkpoint writes use the existing upsertChainState.

## Tests run
- recordingsGuard.test.ts: 14/14; scenarios + guard: 5 files, 36 tests, 0 failed.
- AUD-ANTIRUG-005.test.ts: 3/3 (fixed). AC-43 case: passes at the fix.
- After Task 4: unit + integration 166 files, 1524 tests, 0 failed (one first-run failure was Test 25 before its rewrite; rerun 9/9). The realpath set (anti-rug 001/003/004/005/018/021/024/025, EXIT-002/004/007/014/017/026, TX-002/003/032, API-002, BUY-002, SCRIPTS-004, wsOwner, ordering, harnessRestart, scenarios, guard): 30 files, 173 tests, 10 failed. All 10 were the flashbots golden masters with only the checkpoint lines changed, re-recorded and then 10/10.
- After Task 5: 15 realpath files (018, 005, 008, 017, 024-027, BUY-011/019/036, DB-015, buyClaim, buyIntentKillPoints, factoryRescan): 55 tests, 0 failed; unit + integration 166 files, 1524 tests, 0 failed, 0 unhandled.
- After Task 6: BUY-036, BUY-019, BUY-011: 8/8. The HTTP-poller realpath set plus scenarios and guard: 16 files, 139 tests, 1 failed (harness.test.ts AC-01, schema 15, D-181; after the fix 54/54). Unit + integration 166 files, 1524 tests, 0 failed, 0 unhandled.
- Not run (D-120): flip gate, full realpath suite, check-recordings-compared (it needs a full realpath run; it printed RESULT BROKEN when run alone, by design).

## New and converted test files
- Converted: test/realpath/triage/AUD-ANTIRUG-005.test.ts (3 claims, + failed-backfill-gap-skipped), AUD-ANTIRUG-018.test.ts, AUD-BUY-036.test.ts.
- New case: test/realpath/wsOwner.test.ts AC-43.
- Changed: test/realpath/recordingsScan.ts and recordingsGuard.test.ts (outcome_json rule), test/integration/anti-rug/wsReconnectBackfill.test.ts (Test 25), test/realpath/harness.test.ts (schema 15), the 10 flashbots recordings.
