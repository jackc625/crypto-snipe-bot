# 24-24 slice 1 hand-off (Tasks 1-2)

## Result

- Task 1 (tracer): AUD-ANTIRUG-028 (CR-10) fixed.
- Task 2: AUD-ANTIRUG-029 (CR-11), AUD-ANTIRUG-030 (CR-12, both review cases) and AUD-ANTIRUG-037 (IN-18) fixed.
- Each finding: a RED commit with its new triage test and `set-triage --outcome confirmed`, then the behavior commit with the fix and the fixedBug conversion, then a docs commit with `set-triage --outcome fixed`. `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after the last set-triage of each task.
- Acceptance checks:
  - `grep -v '^\s*//' src/bot.ts | grep -c "deferArm: true"` prints 1.
  - `grep -c "ANTI-RUG EVALUATION FAILED" src/anti-rug/detector.ts` prints 1.
- `check.ts --stage phase24` was not run (it should now be fail=87: four findings fixed).
- No new finding was found; nothing was registered.

## Commits

- df687b22 test(24-24): AUD-ANTIRUG-028 RED, the restart backfill skips the second held position's downtime
- cc6c050d behavior(24-24): the restart resume registers every position first and arms each chain once, so one backfill reads every resumed position's downtime (Fixes: AUD-ANTIRUG-028)
- f991dcfa docs(24-24): AUD-ANTIRUG-028 triage fixed (fix cc6c050d)
- d22e2e0a test(24-24): AUD-ANTIRUG-029 RED, one RPC error at evaluation closes the rug event as handled-safe
- 10527662 test(24-24): AUD-ANTIRUG-030 RED, the confirm gate drops a claimed rug on one RPC error
- 10f0db67 test(24-24): AUD-ANTIRUG-037 RED, the confirm gate installs its block listener uncontained
- 9dc5efb0 test(24-24): AUD-ANTIRUG-025's fixed-shape detail follows the deferred resume arm
- 3cb206df behavior(24-24): an anti-rug evaluation without a verdict is retried each block, the confirm gate stays armed on a failed re-read, and its block listeners are contained (Fixes: AUD-ANTIRUG-029, -030, -037)
- ac21794d docs(24-24): AUD-ANTIRUG-029, -030, -037 triage fixed (fix 3cb206df)
- (this file) docs(24-24)

## Findings fixed

- **AUD-ANTIRUG-028 (CR-10), fix cc6c050d.**
  - `registerAntiRugPosition(..., memoryBaseline?, opts: { deferArm?: boolean })`: with deferArm it registers and returns without arming the chain.
  - `CheckpointState` has `bootCheckpoint` (the stored checkpoint read before this process's first write) and `resumeFrom`.
  - `startChainAntiRugListener(ctx, { resume: true })` sets resumeFrom to the boot checkpoint. The next `runBackfill` reads from the lower of resumeFrom and the stored checkpoint, and clears resumeFrom once that read is done. The HTTP poller's start does the same. The stored checkpoint never moves backwards.
  - src/bot.ts: Step 3's body is `await resumeAntiRugPosition(ctx, trade)`, Step 4's is `await armResumedChain(ctx)`. Step 3b's first `rebaselineAtRestart` attempt registers with deferArm.
- **AUD-ANTIRUG-029 (CR-11), fix 3cb206df.**
  - `RugEventHandle` has `release()` and `markUnknown(rerun)`. `RugEventState` has `retry` and the status `closed-unevaluated`.
  - The V2 and V3 evaluator catches mark the event for retry. `closeCompleteRugEvents` keeps such an event open, and `retryRugEvent` runs the evaluation again once per new block. After retryBlocks blocks it closes the event as closed-unevaluated, with one `[ANTI-RUG EVALUATION FAILED]` alert (op `antirug.event.evaluation-failed`).
  - An unrecognised-topic unknown still closes safe.
- **AUD-ANTIRUG-030 (CR-12), fix 3cb206df.**
  - When the gate's re-read fails, the gate stays armed and re-reads on the next block (op `antirug.confirm-gate.reeval-error`, now with failedReads). After more than retryBlocks failed re-reads it alerts once with `[ANTI-RUG CONFIRM FAILED]` (op `antirug.confirm-gate.confirm-failed`).
  - An evaluator whose gate throws before the gate exists gives back its claim (only one it took itself) and marks the event for retry.
- **AUD-ANTIRUG-037 (IN-18), fix 3cb206df.**
  - The confirm gate and the V3 grace watcher install their block listener with the tickers' contained pattern.
  - A failed gate install alerts once per chain and event with `[ANTI-RUG BLOCK LISTENER FAILED]` (op `antirug.confirm-gate.install-failed`), gives back the claim and marks the event for retry. Nothing is dispatched at once.
  - A failed grace-watcher install sets `watcherFailed`. The rug-event closer then runs that watcher's timeout on the blocks it sees (op `antirug.v3-grace.install-failed`).

## For 24-25 (CR-01, CR-04)

- `resumeAntiRugPosition(ctx: ChainContext, trade: ResumeAntiRugTrade): Promise<void>` and `armResumedChain(ctx: ChainContext): Promise<void>` are in src/bot.ts. They are module-private (not exported), declared just above `resumeAntiRugMonitoring`, and each is one awaited call in Step 3 and Step 4.
- `stopAntiRugHttpPollers()` was not touched in this slice; it does not exist yet. `startHttpPollingAntiRug` still starts a new poller on every call. That is WR-22 / AUD-ANTIRUG-035, in a later slice of this plan.

## For slices 2-3

- WR-21 (AUD-ANTIRUG-034): `advanceCheckpointFromLive` now records the boot checkpoint before its first write, but it still writes before the first backfill. That bug is still open.
- WR-20 (AUD-ANTIRUG-033): `fullyEvaluatedThrough` still holds only below open events, in-flight blocks and pending V3 Burns, not below pending escapes or armed confirm gates. Gates may now stay armed for up to retryBlocks blocks.
- `markInFlight` is also used by `retryRugEvent` while a retried evaluation runs.

## Decisions and deviations

- D-318: the boot checkpoint is captured where the code already reads the stored checkpoint before writing (`runBackfill`, `advanceCheckpointFromLive`, the HTTP poller's start) and at a deferArm registration. `writeCheckpoint` gets no extra database read, so unit mocks' call sequences are unchanged.
- D-319: resumeFrom also applies to the HTTP poller's start (lastBlock = min(stored, resumeFrom)), so an HTTP chain's resumed positions are read from the boot checkpoint too.
- D-320: only `rebaselineAtRestart`'s first attempt (inside the resume) defers. A retry after the resume arms its own registration, as before.
- D-321: `resumeAntiRugPosition` and `armResumedChain` stay module-private in src/bot.ts, and a `ResumeAntiRugTrade` interface replaces the inline row type.
- D-322: CR-11, CR-12 and IN-18 share one behavior commit (three Fixes lines), because the evaluator catch, the handle's release and markUnknown, and the gate's install-failure path are one mechanism.
- D-323: an LP Transfer without a Burn is now evaluated through the event retry. The event stays open until that evaluation ends, so it closes one block later than before. This replaces the fire-and-forget call and its op `antirug.event.no-burn-eval-failed`.
- D-324: the retry bound counts every new block, including blocks while a run is in flight, so a hung RPC cannot hold the event and the checkpoint forever. A late unsafe verdict after closed-unevaluated still claims the event.
- D-325: the gate ends after failedReads > retryBlocks, i.e. retryBlocks re-reads after the first failed one.
- D-326: the install-failure alert is sent once per chain and key (`blockListenerAlerted`, cleared by `_resetRegistryForTesting`). Without that, each retry would alert again.
- D-327: AUD-ANTIRUG-037's test stubs only `on('block')` (a Proxy over the real provider; reads go to FakeNode) and calls the real `evaluateRugSignals` without an event handle. It proves containment; the claim-release branch of an install failure is not driven by a test.
- D-328: in AUD-ANTIRUG-030's second case, eth_blockNumber fails from the evaluator's totalSupply read until its error is logged. The block poller's reads in that window fail too, and ethers absorbs them. The evaluator's error says "header not found", and that read can only be the gate's getBlockNumber.
- D-329 (deviation): AUD-ANTIRUG-025's after-marker detail pinned the old two-step resume (1 subscribed, 1 unchanged). It was updated to 1 subscribed and 0 unchanged in its own test commit 9dc5efb0, after cc6c050d. My nearby run before cc6c050d had not included that file. The claim and every other detail are unchanged.

## New and converted test files

- New, now fixedBug: test/realpath/triage/AUD-ANTIRUG-028.test.ts (1 claim), AUD-ANTIRUG-029.test.ts (1), AUD-ANTIRUG-030.test.ts (2), AUD-ANTIRUG-037.test.ts (1).
- Changed: test/realpath/triage/AUD-ANTIRUG-025.test.ts (detail after the marker).

## Tests run

- Each finding's own file, after its fix: 028 1/1, 029 1/1, 030 2/2, 037 1/1 passed, 0 unhandled.
- Nearby anti-rug realpath files, once:
  - after the CR-10 fix: AUD-ANTIRUG-005, -008, -010, -017, -018, -024, -027 and AUD-EXIT-013, 8 files, 20 tests passed;
  - after the Task 2 fix: 028, 029, 030, 037 plus AUD-ANTIRUG-002, -003, -004, -005, -006, -019, -021, -025, 12 files, 31 passed and 1 failed (025's detail, D-329). 025 then passed 1/1 on its own.
- `scripts/check-realpath-mocks.ts`: 0 violations.
- `tsc --noEmit -p .`: clean.
- unit + integration once at the end: 166 files, 1521 tests passed, 0 failed, no unhandled errors.
