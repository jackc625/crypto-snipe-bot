---
phase: 27-domain-restructure-runtime-seams
plan: 27
subsystem: submission
tags: [money-path, break-up, nonce-lock, txSettle, reconciliation, D-42, D-04, D-36]

requires:
  - phase: 27-26
    provides: "D-41 (a split's own .steps modules may import its pieces); the steps-fence and R-SIGN rules"
  - phase: 27-24
    provides: "the settleUnderLock and submitWithReconciliation real-path pins (AC16 pins= lists)"
  - phase: 27-23
    provides: "NonceLockHeld (withNonceLock hands it to its op, D-03)"
provides:
  - "D-42: currentNonceLockScope's scope carries `held`, the token withNonceLock made for that hold"
  - "settleUnderLock (619 -> 91 code lines) with fenced txSettle.steps.ts and txSettle.steps.replace.ts"
  - "submitWithReconciliation (469 -> 93) with fenced reconciliation.steps.ts and reconciliation.steps.attempt.ts"
  - "every src/submission module at most 400 code lines except bloxroute.ts (405, 27-28's)"
affects: [27-28, 27-29, 27-30, 27-31, 27-32, 27-34]

actuals:
  tokens: 45000
  tasks: 3
  commits: 5
plan_head_before: 52b4abdf57722d23c9a58e89090a971fda20e225
plan_head_after: d46646dc86d6b6f782ddff99608b62621b36c29e

tech-stack:
  added: []
  patterns:
    - "Per-call state object (SettleState, ReconcileRun) built at the top of the money-path function, in today's evaluation order"
    - "A closure whose calls were already awaited stays a closure (a one-line delegate returning its fenced helper, or nested in the one helper that calls it), so the judge's await count stays exact"
    - "Lock-using helpers take NonceLockHeld from scope.held right after the function's own lock check (D-42)"

key-files:
  created:
    - src/submission/txSettle.steps.ts
    - src/submission/txSettle.steps.replace.ts
    - src/submission/mev/reconciliation.steps.ts
    - src/submission/mev/reconciliation.steps.attempt.ts
  modified:
    - src/infra/concurrency/nonceAuthority.ts
    - src/infra/concurrency/nonceLockTypes.ts
    - src/submission/txSettle.ts
    - src/submission/mev/reconciliation.ts
    - scripts/signing-census-signers.json
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md

key-decisions:
  - "D-42 recorded: only the helpers that use the nonce lock (sign, replace, lend, step aside, yield) take NonceLockHeld, from scope.held after today's lock checks; read/log/alert helpers are fenced only"
  - "NonceLockHeld moves (with its comment) into nonceLockTypes.ts so NonceLockScope can name it without an import cycle; nonceAuthority re-exports it"
  - "Awaited closures are kept as closures (delegates or nested), never hoisted, so each break-up's await count balances exactly (27-25 lesson)"
  - "await submit(a) stays in submitWithReconciliation: the census follows the strategies' submit parameter only where it is invoked directly"
  - "txSettle.steps.replace.ts joins the signer set under the same census row SIG-071 (D-36)"

patterns-established:
  - "Money-path break-up with an awaited-closure delegate: `const x = (...) => xStep(state, ...)` keeps `await x()` an await of the same promise, adds no tick, and leaves the judge count unchanged"

requirements-completed: [STRUCT-06, STRUCT-02]

coverage:
  - id: D1
    description: "D-42: the nonce-lock scope carries its hold's token (no new token, no new cast); lock behavior unchanged"
    requirement: STRUCT-06
    verification:
      - kind: unit
        ref: "test/unit/infra/lockTokens.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/nonceLock.test.ts"
        status: pass
      - kind: other
        ref: "npm run check:census (17 sites, locked 15, unknown 0)"
        status: pass
    human_judgment: false
  - id: D2
    description: "settleUnderLock broken up (619 -> 91 code lines), effects unchanged, signing still under the lock"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "AC16 settleUnderLock pins (7 files incl. test/realpath/txSettle.test.ts), 44 tests"
        status: pass
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 62681d4 (awaits before=33 after=37 awaited-helper-calls=4)"
        status: pass
    human_judgment: false
  - id: D3
    description: "submitWithReconciliation broken up (469 -> 93 code lines), effects unchanged"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "AC16 submitWithReconciliation pins (7 files), 50 tests"
        status: pass
      - kind: unit
        ref: "test/unit/mevStrategies + test/integration/mevStrategies.test.ts, 10 files, 97 tests"
        status: pass
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev d46646d (awaits before=35 after=45 awaited-helper-calls=10)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every src/submission module at most 400 code lines except the MEV strategy modules"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --files (only src/submission/mev/bloxroute.ts 405, 27-28's)"
        status: pass
    human_judgment: false

duration: 45min
completed: 2026-12-18
status: complete
---

# Phase 27 Plan 27: settleUnderLock and submitWithReconciliation break-ups Summary

**The two submission-layer giants are in small fenced steps: settleUnderLock 619 -> 91 code lines and submitWithReconciliation 469 -> 93. Each has a per-call state object, and the helpers that sign, lend, step aside or yield take the nonce token from the lock scope (D-42). Every await count balances exactly and every pin passes unchanged.**

## Performance

- **Duration:** about 45 min
- **Started:** 2026-12-18T04:05Z
- **Completed:** 2026-12-18T04:50Z
- **Tasks:** 3 (Task 3 needed no change)
- **Files modified:** 10 (4 created)

## Accomplishments

- **D-42 recorded and applied.** `NonceLockScope` gains `readonly held: NonceLockHeld`. `currentNonceLockScope` returns the same token that `withNonceLock` made for that hold and handed to its op. The token is kept per holder in a module-level `WeakMap<Holder, NonceLockHeld>` that is set right where the token is made. A step-aside resumes the same holder, so it gets the same token. No other token is made and no new cast is added. `NonceLockHeld` and its brand moved, comment unchanged, into `nonceLockTypes.ts` so the scope type can name it without an import cycle. `nonceAuthority.ts` re-exports it, so no importer changed. The only new path is `token === undefined -> null`, and it cannot run: a holder is put in the ALS store only by `withNonceLock`, after its token is recorded.
- **settleUnderLock:** 619 -> 91 code lines. txSettle.ts went from 699 to 115 code lines; txSettle.steps.ts is 322 and txSettle.steps.replace.ts is 393. The signing site SIG-071 moved to `signReplacement`. It is still `locked`, and its chain runs `signReplacement <- sendReplacement <- replaceStuck <- tryReplace <- settleUnderLock <- callers`.
- **submitWithReconciliation:** 469 -> 93 code lines. reconciliation.ts went from 497 to 143 code lines; reconciliation.steps.ts is 259 and reconciliation.steps.attempt.ts is 308.
- **Task 3:** every src/submission module is now at most 400 code lines. The only exception is `mev/bloxroute.ts` (405), one of the three MEV strategy modules that 27-28 handles, so it was left alone. No split commit was needed.
- Functions over 120 code lines in src/: 19 -> 17. Files over 400: 4 (none in src/submission except bloxroute.ts).

## Helpers, modules and the token (D-42)

**src/submission/txSettle.steps.ts** (fenced; importable only by txSettle.ts and its other `.steps` module):
- State: `SettleState` (per-call: sent, ctx, leg, opts, sink, wallet, nonce, what, scope, ownerOp, lendable, boundMs, pollMs, feeMarket, hashes, prior, takeoverHashes; mutable lastBid, waitStart, stuckSince, blocked, lastStuckAlertAt, lastBroadcastAlertAt, blockedAlertAt, emptyScans, consumedSeenAt, upgradeWait, yieldWait, takeoverRecordAlerted) and `TakenOver` (the closure type).
- Moved verbatim by the split commit: `MAX_SCAN_BLOCKS` (re-exported from txSettle.ts), `MAX_EMPTY_SCANS`, `sameAddr`, `bidOf`, `bounded`.
- No token, since these only read the chain, log or alert: `settleAlert`, `markStuck`, `signedList`, `eligibleWaiter`, `upgraded`, `finish`, `preempted`, `takerCanStillLand`, `takenOverOutcome` (with `takerSentOurs` nested), `receiptOutcome`, `consumedOutcome` (with `findConsumer` nested), `consumerOutcome`, `unattributed`.

**src/submission/txSettle.steps.replace.ts** (fenced; a new member of the signer set):
- Moved by the split commit: `gwei`, `bidText`, `higherBid`, `nodeErrorText`, `marketBid`. Type: `TakeoverBlockedNow`.
- **Takes NonceLockHeld:**
  - `signReplacement(st, held, signer, bid)` signs and broadcasts a replacement. It gets `scope.held` right after `sendReplacement`'s own check `scope === null || !scope.isActive()`, which still throws exactly as before on the path with no lock.
  - `lendToTaker(st, held, scope, ...)` lends the nonce. It gets the token right after the loop's `takerOp !== undefined && scope !== null` check.
  - `armWaits(st, held, scope)` arms the yield listener. It gets the token right after the wait's `lendable && scope !== null && ...` check.
- **No token:**
  - `replaceStuck` (tryReplace's body, with `sendReplacement` nested). The path with no lock reaches it, polls and throws only where it would sign (the accepted unreachable U4), so it cannot require a token.
  - `quoteTakeover`, `antirugCeilings`, `payloadFor`, `takeoverRecordFailed` and `markTakeoverBlocked` read, log or alert only.
  - `takeoverDue` returns the grant for the caller's own takeover. It does not lend or sign.

**src/submission/mev/reconciliation.steps.ts** (fenced; under D-41 it may import the reconciliation split's pieces):
- State: `ReconcileRun` (per-call: wallet, provider, cfg, feeInputs, logSink, alert, broadcast, buyScope, feeLeg, sellScope, upgradeRequested; mutable prevSubmittedNonce, prevSignedTxHash, lastSignedBid, prevLastTargetBlock, prevWaitUntilCannotLand, prevLenderHashes, lostRaceResigned, resumeNonce). Other types: `ReconcileFeeInputs` (feeInputs' type, with its field comments moved), `AttemptTurns` and `CannotLandWait`.
- **Takes NonceLockHeld:**
  - `yieldIfCannotLand(run, held, ...)` is the buy yield, which ends in NONCE_LOCK_PREEMPTED. It gets `buyScope.held` right after `preemptIfCannotLand`'s check `buyScope === null || ... return null`.
  - `stepAsideOrEnd(run, held, sellScope, ...)` is the sell step-aside. It gets `sellScope.held` right after `sellScope === null || ... return null`.
- **No token:** `reportMissedEnd`, `watchInclusion`, `sellWantsBoundary`, `sellBoundaryStep` (the wait, reconcile and upgrade checks that run before the sell scope's own check), `resumeAt`, `nonceAdvancedOutcome`, `previousAttemptBoundary`.
- With no lock (the direct test calls), `buyScope` and `sellScope` are null. Both lock checks then return null exactly as before. An upgrade request still throws EscalationUpgradedError as before.

**src/submission/mev/reconciliation.steps.attempt.ts** (fenced, no token): `prepareAttempt`, `belowBumpError`, `recordAttempt`, `revertedOrNative`, `reconcileAttempt`, `lostRace`, `landedOutcome`, `notLanded`, `exhaustedError`.

## Task Commits

1. **D-42 record**: `217b58de` (docs)
2. **Lock scope carries its token**: `e033080` (refactor; lock tests, typecheck, census)
3. **Task 1, helper split**: `e2d1cc1` (split; module-level txSettle helpers moved verbatim before the break-up, so the break-up commit never moves an existing awaited function such as `bounded` or `marketBid` between files)
4. **Task 1, break up settleUnderLock**: `62681d4` (refactor, `Break-up: src/submission/txSettle.ts#settleUnderLock`)
5. **Task 2, break up submitWithReconciliation**: `d46646d` (refactor, `Break-up: src/submission/mev/reconciliation.ts#submitWithReconciliation`)
6. **Task 3**: no commit; nothing to split.

## Judge await-count lines (D-04), one per break-up commit

| Commit | Await-count line | Result |
|---|---|---|
| 62681d4 | `break-up src/submission/txSettle.ts#settleUnderLock: awaits before=33 after=37 awaited-helper-calls=4` | PASS |
| d46646d | `break-up src/submission/mev/reconciliation.ts#submitWithReconciliation: awaits before=35 after=45 awaited-helper-calls=10` | PASS |

For settleUnderLock, the 4 new awaited helpers are `receiptOutcome`, `consumedOutcome`, `consumerOutcome` and `lendToTaker`. For submitWithReconciliation, the 10 are `nonceAdvancedOutcome`, `previousAttemptBoundary`, `prepareAttempt`, `belowBumpError`, `revertedOrNative`, `reconcileAttempt`, `lostRace`, `landedOutcome`, `notLanded` and `exhaustedError`. No other await was added or removed.

`node scripts/check-restructure-commit.ts --plan 27-27`: **5 commits judged, 0 failed** (217b58d none, e033080 none, e2d1cc1 split, 62681d4 break-up, d46646d break-up).

## Gates run per commit (D-02)

| Commit | Gates | Tests |
|---|---|---|
| e033080 | typecheck, check:census, check:deps, check:vi-mock, format:check, judge | test/unit/infra/lockTokens.test.ts and test/realpath/nonceLock.test.ts: 2 files, 40 tests pass |
| e2d1cc1 | typecheck, check:vi-mock, check:census, check:deps, format:check, judge | settleUnderLock pins (settleUnderLock.test.ts, txSettle.test.ts, AUD-TX-041/047/048/054/049): 7 files, 44 tests pass |
| 62681d4 | typecheck, check:vi-mock, check:census, check:deps, format:check, judge | the same 7 pin files: 44 tests pass |
| d46646d | typecheck, check:vi-mock, check:census, check:deps, format:check, judge | test/unit/mevStrategies and test/integration/mevStrategies.test.ts: 10 files, 97 tests pass. submitWithReconciliation pins (submitWithReconciliation.test.ts, AUD-TX-010/016/018/020/050, bloxrouteStrategy.test.ts): 7 files, 50 tests pass |

- Census after the last commit: **17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17, 0 problems**.
- Once at plan end: `npm run knip` was clean (exit 0, no findings). `npm run check:cycles` found no dependency violations (277 modules, 1383 dependencies). `npm run format:check` passed.
- No test was edited (`git diff 52b4abdf..HEAD -- test/` is empty), and none of the 7 D-38 invariant files changed.
- Per D-02, the tracer gate after Task 1 re-ran only the plan-wide judge. Every other part of its `<verify>` had already run on that exact commit.

## Decisions Made

- D-42 is recorded in 27-CONTEXT.md and applied as ruled, including which helpers take the token and why (see above).
- Awaited closures stay closures. A closure whose calls were already awaited becomes a one-line delegate in the function: `takenOver`, `takerMayStillLand`, `takeoverBid`, `takeoverBlockedNow`, `tryReplace`, `missedEnd` and `resumeAfterStepAside`. Or it is nested in the one helper that calls it: `takerSentOurs`, `findConsumer` and `sendReplacement`. `preemptIfCannotLand` and `sellBoundary` keep their lock checks and return their fenced helper. Hoisting any of them would make the judge count their existing awaits as added (the 27-25 lesson). The delegates are not async and return the helper's promise, so `await x()` awaits the same promise as before and adds no tick.
- `await submit(a)` stays in `submitWithReconciliation`: the census follows the strategies' `submit` parameter only where it is invoked directly and awaited.

## Deviations from Plan

### Auto-fixed Issues and plan-text choices

**1. [Ruling D-42] Only lock-using helpers take NonceLockHeld**
- **Found during:** the previous executor's checkpoint, before any edit.
- **Issue:** must_haves say every helper takes the token, but neither function receives it.
- **Fix:** applied the operator ruling D-42 (scope carries `held`; only lock-using helpers take it).
- **Files modified:** nonceAuthority.ts, nonceLockTypes.ts, 27-CONTEXT.md
- **Commits:** 217b58de, e033080

**2. [Rule 3 - Blocking] NonceLockHeld moved to nonceLockTypes.ts**
- **Issue:** `NonceLockScope` lives in nonceLockTypes.ts, and naming `NonceLockHeld` from nonceAuthority.ts there would be an import cycle (no-circular counts type-only imports).
- **Fix:** the interface and its brand moved, comment unchanged. nonceAuthority re-exports it, so no importer changed.
- **Commit:** e033080

**3. [Plan-text choice, D-36] The signer set gains txSettle.steps.replace.ts**
- **Issue:** SIG-071 moved into the fenced replace module, and the census flagged `outside-signer-set`.
- **Fix:** the module joins `scripts/signing-census-signers.json` in the break-up commit, as D-36 provides. The site keeps its id and stays `locked`.
- **Commit:** 62681d4

**4. [Plan-text choice] A split commit before the settleUnderLock break-up**
- **Issue:** the module-level helpers (`bounded`, `marketBid` and others) had to move out of txSettle.ts, because the steps modules cannot import txSettle.ts without a cycle. Moving an existing awaited function between files inside a break-up commit would make its awaits count as added.
- **Fix:** `split(27-27):` (e2d1cc1, judged as a split, PASS) moved them first. `MAX_SCAN_BLOCKS` is re-exported from txSettle.ts, following the file's existing `export ... from './settleTakeover.ts'` pattern, so its importers and tests are unchanged.

**5. [Plan-text choice] Two steps modules per function**
- **Issue:** each function's helpers exceed 400 code lines.
- **Fix:** each function's helpers are split over two steps modules (`.steps.ts` plus `.steps.replace.ts` or `.steps.attempt.ts`), the D-36 two-part form. All four are under 400.

**6. [Plan-text choice] submitWithReconciliation's `feeInputs` parameter type**
- **Fix:** the inline type is now the named `ReconcileFeeInputs`. It has the same fields, and its field comments moved with it. The steps module cannot import reconciliation.ts, so it needs the type under a name.

---

**Total deviations:** 1 operator ruling applied, 1 blocking fix (Rule 3) and 4 plan-text choices, all taken toward the matching ruling.
**Impact on plan:** none on behavior. No await was added or removed beyond the awaited helper calls. Every pin passes unchanged.

## Issues Encountered

- Two script anchors in my own helper scripts missed (a header-line index off by one, and 8-space indentation assumed in signers.json, which uses 4). Both failed before writing anything and were corrected. No commit was affected.
- No judge failure, no red test, no new suspected capital bug. The items NAC-2 holds back stay as they were and were not touched: the ethers 250 ms cache hypothesis, F27-TX-001 (its knownBug pin passes unchanged; the fall-through after an undecided `takenOver` in `consumerOutcome` is kept exactly) and the MEV_CONFIRM_WINDOW_MS hypothesis.

## Known Stubs

None.

## Next Phase Readiness

- 27-28 can start. The three MEV strategy modules (flashbots, passthrough, bloxroute; bloxroute.ts at 405) and their `sendTransaction`, `signAndSubmit`, `signAndSettle` and `settleOpenNonce` remain over 120.
- D-42 applies to 27-28..27-32: lock-using helpers get `scope.held` (or the op's token) right after their own lock check.

## Self-Check: PASSED

- Created files exist: src/submission/txSettle.steps.ts, src/submission/txSettle.steps.replace.ts, src/submission/mev/reconciliation.steps.ts, src/submission/mev/reconciliation.steps.attempt.ts.
- Commits are on this branch: 217b58de, e033080, e2d1cc1, 62681d4, d46646d (5 = `git rev-list --count 52b4abdf..HEAD` before this SUMMARY).

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*
