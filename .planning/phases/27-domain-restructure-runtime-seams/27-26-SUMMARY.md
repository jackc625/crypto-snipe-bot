---
phase: 27-domain-restructure-runtime-seams
plan: 26
subsystem: infra
tags: [restructure, websocket, anti-rug, honeypot, api, dependency-cruiser, break-up]

requires:
  - phase: 27-25
    provides: the break-up protocol, the judge (check-restructure-commit.ts) and the D-39 money-path rulings
provides:
  - ChainWsOwner decomposed into wsCommon/wsSubscribers/wsBackfill/wsHealth; every src/infra/providers module at most 400 code lines
  - dispatchAntiRugExit, scheduleConfirmBlocksGate, delegatesOnlyToImplementationSlot and controlRoutes each at most 120 code lines, helpers in fenced .steps modules
  - D-41: a split's own .steps modules may import that split's pieces (fragment-<file> rules)
affects: [27-27, 27-28, 27-29, 27-30, 27-31, 27-32, the 7 money-path break-ups inside split pieces]

actuals:
  tokens: 26800
  tasks: 3
  commits: 17
plan_head_before: 8e992616be837e583fd89ad69c880d3a039b0acf
plan_head_after: 2e25d7ae

tech-stack:
  added: []
  patterns:
    - "Per-owner / per-call state object shared by a class or closure and its extracted collaborators (WsOwnerState, ConfirmGateState)"
    - "A sync helper extracted from a money-path closure is returned (return helper(...)), so no await is added and the judge's count balances"
    - "A split piece's own <piece>.steps.ts may import sibling pieces (D-41)"

key-files:
  created:
    - src/infra/providers/wsCommon.ts
    - src/infra/providers/wsSubscribers.ts
    - src/infra/providers/wsBackfill.ts
    - src/infra/providers/wsHealth.ts
    - src/anti-rug/exitTrigger.steps.ts
    - src/anti-rug/signals/confirmGate.steps.ts
    - src/safety/honeypot/proxyProof.steps.ts
    - src/api/routes/controls.steps.ts
  modified:
    - src/infra/providers/wsOwner.ts
    - src/infra/providers/index.ts
    - src/anti-rug/exitTrigger.ts
    - src/anti-rug/signals/confirmGate.ts
    - src/safety/honeypot/proxyProof.ts
    - src/api/routes/controls.ts
    - .dependency-cruiser.cjs
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md

key-decisions:
  - "D-41 (operator, 2026-12-17): a split file's own .steps modules count as part of that split; fragment-<file> rules admit the stepsOf patterns of the surface and each piece; outsiders and the steps-fence unchanged"
  - "scheduleConfirmBlocksGate's helpers are sync and returned, and the block handler closure (it holds the awaits) stays in place, so the await count is unchanged (5/5)"

patterns-established:
  - "Break-up of a closure-heavy money-path function: move only await-free blocks out, return each sync helper call, keep the awaiting closure in place"

requirements-completed: [STRUCT-02, STRUCT-06]

coverage:
  - id: D1
    description: "ChainWsOwner decomposed; every src/infra/providers module at most 400 code lines (wsOwner.ts 703 -> 380)"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --print --files (src/infra/providers: wsOwner 380, wsHealth 130, wsBackfill 103, wsCommon 79, index 65, wsSubscribers 59, socketTypes 5)"
        status: pass
      - kind: integration
        ref: "test/realpath/wsOwner.test.ts, test/unit/provider.test.ts, test/integration/wsReconnect.test.ts, test/integration/anti-rug/wsReconnectBackfill.test.ts, test/realpath/ordering (per Task 1 commit, first agent)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The four gray-zone money-path functions each at most 120 code lines, helpers in fenced .steps modules"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --functions (19 over 120; none of the four listed)"
        status: pass
      - kind: integration
        ref: "pins: test/realpath/characterization/scheduleConfirmBlocksGate.test.ts, test/realpath/triage/AUD-ANTIRUG-003.test.ts, test/realpath/triage/AUD-ANTIRUG-037.test.ts, test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts and the other two functions' pins"
        status: pass
    human_judgment: false
  - id: D3
    description: "D-41 rule change: a split's own .steps modules may import its pieces; outsiders still refused"
    verification:
      - kind: other
        ref: "npm run check:deps (0 violations) and the one-time scratch demonstration below"
        status: pass
    human_judgment: false

duration: 2h41m
completed: 2026-12-18
status: complete
---

# Phase 27 Plan 26: ChainWsOwner decomposition and the four gray-zone break-ups Summary

**ChainWsOwner split into wsCommon/wsSubscribers/wsBackfill/wsHealth (wsOwner.ts 703 -> 380 code lines). dispatchAntiRugExit (124 -> 89), scheduleConfirmBlocksGate (146 -> 108), delegatesOnlyToImplementationSlot (134 -> 109) and controlRoutes (159 -> 24) broken up into fenced .steps modules. D-41 lets a split piece's own .steps module import its sibling pieces. All 17 commits pass the judge.**

Two agents did this work. The first did Task 1, Task 2a and Task 3 (13 commits) and stopped at a D-10 decision checkpoint on Task 2b. The second recorded the operator's D-41 ruling, made the one rule change, finished Task 2b, fixed one knip finding and ran the end-of-plan checks (4 commits).

## Performance

- **Duration:** about 2h41m (from the plan base 8e992616 at 2026-12-17T22:44:53Z, which is approximate because the first agent's start time was not handed over, to 2026-12-18T01:26Z)
- **Started:** about 2026-12-17T22:45Z (first task commit 43825741 at 22:55:06Z)
- **Completed:** 2026-12-18T01:26Z
- **Tasks:** 3 of 3 (Task 2 in two parts, 2a and 2b)
- **Files modified:** 15 source/config files plus 27-CONTEXT.md

## Accomplishments

- Task 1 (tracer): ChainWsOwner is now composed of four collaborator modules. Its public interface (ChainWsOwner, WsLifecycleEvent, WsSubscriber and every method callers use), timings, event order and private state transitions are unchanged. The `--plan 27-26` tracer gate passed before expansion.
- Task 2a: dispatchAntiRugExit's dry-run gate moved into `dispatchDryRun` in the fenced `exitTrigger.steps.ts`.
- Task 2b: scheduleConfirmBlocksGate's re-read failure accounting and de-trip log moved into the fenced `signals/confirmGate.steps.ts`. The gate's mutable state now lives in one per-call `ConfirmGateState`.
- Task 3: delegatesOnlyToImplementationSlot's abstract-word machinery moved into `proxyProof.steps.ts`. controlRoutes' five handlers moved into `controls.steps.ts`, registered in today's order with today's auth.
- D-41 recorded and applied: `fragment-<file>` rules now admit the `.steps` modules of a split's own files. This unblocks Task 2b and 7 later money-path break-ups.
- The size report went from 23 to 19 functions over 120 code lines. The four gray-zone functions are gone from it.

## Task Commits

| # | Task | Commit | Type | Judge line |
|---|------|--------|------|------------|
| 1 | Task 1 | 43825741 | split | PASS split |
| 2 | Task 1 | f8316d0e | refactor (WsOwnerState per-owner state object) | 30 `Break-up:` trailers, each `awaits before=N after=N awaited-helper-calls=0` (register 2/2, unregister 1/1, pause 1/1, resume 1/1, destroy 2/2, #attachEntry 2/2, #reconnectLoop 5/5, #startAttempt 1/1, #finishAttempt 2/2, #backfill 2/2, #retryOwed 2/2, #startHealth 1/1, #checkStale 1/1, the rest 0/0) |
| 3 | Task 1 | a0e79e90 | refactor (subscriber fan-out -> wsSubscribers.ts) | #emit 0/0/0, #attachEntry 2/2/0, #detachEntry 1/1/0 |
| 4 | Task 1 | 8aa63200 | refactor (backfill, owed retry -> wsBackfill.ts) | #backfill 2/2/0, #retryOwed 2/2/0 |
| 5 | Task 1 | b7511cc8 | refactor (block stream, heartbeat, stale check -> wsHealth.ts) | #startHealth `awaits before=1 after=2 awaited-helper-calls=1`; #stopHealth 0/0/0 |
| 6 | Task 1 | 66733690 | refactor (direct collaborator calls; one-line delegates removed) | register 2/2/0, unregister 1/1/0, pause 1/1/0, resume 1/1/0, destroy 2/2/0, #watch 0/0/0, #onDown 0/0/0, #reconnectLoop 5/5/0, #finishAttempt 2/2/0 |
| 7 | Task 1 | c8280c3c | chore (provider fragment rule lists the four new pieces) | PASS none |
| 8 | Task 2a | e06f9bd3 | split (log, formatReasonDetail -> exitTrigger.steps.ts) | PASS split |
| 9 | Task 2a | d84d8ea1 | refactor, `Break-up: src/anti-rug/exitTrigger.ts#dispatchAntiRugExit` | `awaits before=2 after=3 awaited-helper-calls=1` |
| 10 | Task 3 | de9daec8 | split (AbstractWord, word constants, modPow, foldBinary -> proxyProof.steps.ts) | PASS split |
| 11 | Task 3 | 01df0eff | refactor, `Break-up: src/safety/honeypot/proxyProof.ts#delegatesOnlyToImplementationSlot` | `awaits before=0 after=0 awaited-helper-calls=0` |
| 12 | Task 3 | 09541f43 | split (controls logger and helpers -> controls.steps.ts) | PASS split |
| 13 | Task 3 | 48eb0be8 | refactor, `Break-up: src/api/routes/controls.ts#controlRoutes` | `awaits before=1 after=1 awaited-helper-calls=0` |
| 14 | D-41 | a8f78c38 | docs (record D-41 in 27-CONTEXT.md) | PASS none |
| 15 | D-41 | df5b9e84 | chore (fragment rules admit a split's own .steps modules) | PASS none |
| 16 | Task 2b | 6aba25d5 | refactor, `Break-up: src/anti-rug/signals/confirmGate.ts#scheduleConfirmBlocksGate` | `awaits before=5 after=5 awaited-helper-calls=0` |
| 17 | Fix | 2e25d7ae | refactor (proxyProof.steps.ts stops exporting ADDRESS_MASK, foldBinary) | PASS none |

`node scripts/check-restructure-commit.ts --plan 27-26`: **17 commits judged, 0 failed.**

## Sizes before and after

| Item | Before | After |
|------|--------|-------|
| src/infra/providers/wsOwner.ts (file) | 703 | 380 |
| wsCommon.ts / wsSubscribers.ts / wsBackfill.ts / wsHealth.ts (new) | n/a | 79 / 59 / 103 / 130 |
| dispatchAntiRugExit | 124 | 89 |
| scheduleConfirmBlocksGate | 146 | 108 |
| delegatesOnlyToImplementationSlot | 134 | 109 |
| controlRoutes | 159 | 24 |
| Functions over 120 (`check-sizes --functions`) | 23 | 19 |

The src/infra/providers modules at the end: wsOwner 380, wsHealth 130, wsBackfill 103, wsCommon 79, index 65, wsSubscribers 59, socketTypes 5. All are at most 400.

## Helper and module names

- `wsCommon.ts`: wsLog, WS_READY_STATE_OPEN, errText, WsLifecycleEvent, WsDetach, WsSubscriber, WsSubscriberState, WsEntry, HeartbeatSocket, WsOwnerState, createWsOwnerState
- `wsSubscribers.ts`: emitLifecycle, attachEntry, detachEntry
- `wsBackfill.ts`: reconnectBackfill, retryOwed
- `wsHealth.ts`: startHealth, stopHealth
- `exitTrigger.steps.ts` (fenced): log, formatReasonDetail, AntiRugDispatchCall, dispatchDryRun
- `signals/confirmGate.steps.ts` (fenced): ConfirmGateState, reReadFailed, logDetripped
- `proxyProof.steps.ts` (fenced): AbstractWord, WORD_MOD, UNKNOWN, isImpl, isFoldedBinaryOp, binaryWord; private: ADDRESS_MASK, modPow, foldBinary
- `controls.steps.ts` (fenced): handleForceSell, handleEmergencySell, handlePause, handleResume, handlePauseRead; private: log, findDex, DEX_UNRESOLVED_ERROR, EMERGENCY_PAUSED_BY, pauseForEmergency

## Task 2b detail (scheduleConfirmBlocksGate)

- One per-call `ConfirmGateState` holds the mutable state (failedReads, done, running, lastBlock) and the values the helpers read (ctx, position, evaluation, rugEventId, retryBlocks). retryBlocks is read at the same point as before, after the trigger-block read.
- `reReadFailed(gate, finish, err)` holds the count, the terminal `[ANTI-RUG CONFIRM FAILED]` log and alert, or the stay-armed log. `logDetripped(gate, reSignals)` holds the de-trip log. Both are sync and the block handler returns each call, so the await count is unchanged (5/5).
- These stay in place: the block handler closure (it holds the awaits), the position-gone check, the V2/V3 re-evaluation, `finish()` before the de-trip/confirm decision, the awaited `startAntiRugEscape`, the contained listener install and the scheduled log. No comment moved, because the extracted blocks had none.
- Pins run once, unchanged: test/realpath/characterization/scheduleConfirmBlocksGate.test.ts, test/realpath/triage/AUD-ANTIRUG-003.test.ts, test/realpath/triage/AUD-ANTIRUG-037.test.ts (3 files, 10 tests passed). test/unit/anti-rug and test/integration/anti-rug: 12 files, 106 tests passed. Also passed: typecheck, check:vi-mock, check:census (17 signing sites, locked 15, unlocked 2, 0 problems), check:deps (0 violations) and format:check.

## Pins run per money-path commit

- d84d8ea1 dispatchAntiRugExit: its AC16 `pins=`, test/unit/anti-rug and test/integration/anti-rug (first agent: all passed).
- 01df0eff delegatesOnlyToImplementationSlot: test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts and test/unit/bytecodeScan.test.ts (first agent: passed). Re-run once after 2e25d7ae, which touches the same steps file: bytecodeScan 13/13, pin 2/2.
- 48eb0be8 controlRoutes: its AC16 `pins=`, test/unit/api, test/integration/api and test/realpath/triage/AUD-API-001.test.ts (first agent: all passed).
- 6aba25d5 scheduleConfirmBlocksGate: as above.

## D-41 demonstration (one time, scratch, not committed)

Three scratch files were created and then deleted: `src/anti-rug/signals/confirmGate.steps.ts` (the `.steps` module of a detector piece), `src/anti-rug/zzD41Outsider.ts` (an outsider) and `src/anti-rug/allowlist.steps.ts` (the `.steps` module of a file outside the split). Each imports `src/anti-rug/detectorLog.ts`, a detector piece. `depcruise --output-type err src/anti-rug` ran under the old rule (HEAD a8f78c38) and the new one:

```
=== OLD rule (HEAD a8f78c38) ===
  error fragment-detector: src/anti-rug/zzD41Outsider.ts → src/anti-rug/detectorLog.ts
  error fragment-detector: src/anti-rug/signals/confirmGate.steps.ts → src/anti-rug/detectorLog.ts
  error fragment-detector: src/anti-rug/allowlist.steps.ts → src/anti-rug/detectorLog.ts
x 3 dependency violations (3 errors, 0 warnings). 145 modules, 713 dependencies cruised.
=== NEW rule (D-41, working tree) ===
  error fragment-detector: src/anti-rug/zzD41Outsider.ts → src/anti-rug/detectorLog.ts
  error fragment-detector: src/anti-rug/allowlist.steps.ts → src/anti-rug/detectorLog.ts
x 2 dependency violations (2 errors, 0 warnings). 145 modules, 713 dependencies cruised.
```

The new rule accepts only the split's own `.steps` module. The outsider and a `.steps` module of an unrelated file are still refused. With the scratch files removed: check:deps 0 violations (272 modules), check:cycles clean and typecheck clean.

## End-of-plan checks

- `npm run knip`: the first run failed with 2 unused exports (ADDRESS_MASK and foldBinary in proxyProof.steps.ts, from split de9daec8). Fixed in 2e25d7ae, after which it exits 0.
- `npm run check:cycles`: no violations (273 modules, 1358 dependencies).
- `npm run format:check`: clean.
- `node scripts/check-sizes.ts --functions`: 19 functions over 120 (23 before this plan); none of the four gray-zone functions is listed.
- `node scripts/check-sizes.ts --print`: every src/infra/providers module is at most 400 (largest wsOwner.ts 380).
- `node scripts/check-restructure-commit.ts --plan 27-26`: 17 commits judged, 0 failed.
- The 7 D-38 invariant files have no diff over 8e992616..HEAD.

## Files Created/Modified

- `src/infra/providers/wsCommon.ts`: the owner's shared types, logger, helpers and WsOwnerState
- `src/infra/providers/wsSubscribers.ts`: subscriber fan-out and attach/detach
- `src/infra/providers/wsBackfill.ts`: reconnect backfill and owed-window retry
- `src/infra/providers/wsHealth.ts`: block stream, heartbeat and stale check
- `src/infra/providers/wsOwner.ts`, `index.ts`: the owner composes the collaborators; public interface unchanged
- `src/anti-rug/exitTrigger.steps.ts`, `exitTrigger.ts`: dry-run gate helper
- `src/anti-rug/signals/confirmGate.steps.ts`, `confirmGate.ts`: gate state object and re-read/de-trip helpers
- `src/safety/honeypot/proxyProof.steps.ts`, `proxyProof.ts`: abstract-word machinery
- `src/api/routes/controls.steps.ts`, `controls.ts`: route handlers
- `.dependency-cruiser.cjs`: provider fragment list (c8280c3c) and D-41 (df5b9e84)
- `27-CONTEXT.md`: D-41

## Decisions Made

- D-41 (operator ruling at the Task 2b checkpoint, see 27-CONTEXT.md): a split's own `.steps` modules count as part of the split.
- For Task 2b, only await-free blocks were extracted and the awaiting block-handler closure stayed in place (the 27-25 lesson), so the judge's count is 5/5 with no helper awaits.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The provider fragment rule did not list the WebSocket owner's new pieces**
- **Found during:** Task 1 (first agent)
- **Issue:** without the entry, any module could import wsCommon/wsSubscribers/wsBackfill/wsHealth.
- **Fix:** added them to the provider split's R-FRAGMENT piece list.
- **Files modified:** .dependency-cruiser.cjs
- **Committed in:** c8280c3c

**2. [Rule 1 - Bug] knip failure from the proxy proof split**
- **Found during:** end-of-plan checks
- **Issue:** de9daec8 left ADDRESS_MASK and foldBinary exported, but only proxyProof.steps.ts uses them, so knip exits 1.
- **Fix:** removed the two `export` keywords; no statement or comment change.
- **Verification:** knip exit 0, typecheck, check:deps/census/vi-mock, format:check; bytecodeScan 13/13 and the delegatesOnlyToImplementationSlot pin 2/2; judge PASS.
- **Committed in:** 2e25d7ae

### Process notes

- **Extra test run (first agent):** test/unit/app/periodicChecks.test.ts ran once at the end of Task 1 (8/8). It is the only direct test of the moved health check and the single wsOwner logger instance; the plan's test list left it out.
- **Judge line note (first agent):** for `#startHealth` the judge printed `awaits before=1 after=2 awaited-helper-calls=1`. The real await count did not change: the stale check's own await moved into reach next to the existing `await checkStale` call.
- **Repeat test run (second agent):** after 6aba25d5's checks, `tail` cut off the vitest summary of the test/unit/anti-rug and test/integration/anti-rug run, and the rails ledger does not record pass/fail. That one command was re-run once with full output saved (exit 0, 12 files, 106 tests).
- **Commit message inaccuracy (second agent):** 6aba25d5's message says "146 -> 101 code lines". The measured size is **108** (`check-sizes --print --functions`). Under the sequential rules history is rewritten only after a judge FAIL, so the commit was left as is; this SUMMARY records the correct number.
- **D-10 stop and D-41:** Task 2b stopped at a decision checkpoint (the fence vs. R-FRAGMENT conflict) and resumed after the operator's ruling. D-41 is an approved rule change, not a NAC-4 exception.

**Total deviations:** 2 auto-fixed (1 Rule 2, 1 Rule 1), plus 1 operator ruling (D-41).
**Impact on plan:** none on behavior. Both fixes are guard and tool hygiene within this plan's own files.

## Issues Encountered

None open. No capital or trading-behavior issue was found, and nothing was added to deferred-items.md.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- D-41 is in place, so the 7 money-path break-ups inside split pieces (fullSellLocked, executePartialSell, executePublicFallbackSell, executePublicFallbackSellV3, pollExitStrategy, decideExitAttempt, recordAttemptFromChain) can put their helpers in `<piece>.steps.ts` modules that import sibling pieces.
- 19 functions over 120 remain for the later Wave 4 plans.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*

## Self-Check: PASSED

- All 8 created files exist; all 17 commits (43825741 through 2e25d7ae) are ancestors of HEAD.
