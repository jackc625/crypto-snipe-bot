---
phase: 27-domain-restructure-runtime-seams
plan: 24
subsystem: testing
tags: [realpath, characterization, coverage, money-path, AC-16, vitest]

requires:
  - phase: 27-23
    provides: "27-MONEY-PATH.md: the 23 approved AC16 lines (function, file, span, unreachable ids; D-39) and the per-id coverage derivation"
provides:
  - "20 real-path characterization files under test/realpath/characterization/ (295 tests) pinning the reachable branches of all 23 money-path functions"
  - "pins= on every AC16 line of 27-MONEY-PATH.md: the exact real-path tests each break-up commit (27-25 to 27-32) re-runs"
  - "the AC-15 amendment D-40: 91 more not-reachable ids on the unreachable= lists, with 27-24-UNREACHABLE.md as the record of each reason"
  - "the AC-16 check passing for all 23 functions (outside-approved-list none), measured once"
affects: [27-25, 27-26, 27-27, 27-28, 27-29, 27-30, 27-31, 27-32, 27-34]

actuals:
  tokens: 175075
  tasks: 3
  commits: 30
plan_head_before: 556095e2a7af1d2af521ddfc388a9c127857e741
plan_head_after: bfbc8ecce3db05fe470536fec23cba45bdc18110

tech-stack:
  added: []
  patterns:
    - "One characterization file per money-path function (or per strategy), header naming the function, every branch line pinned and every not-reachable id left"
    - "Faults only at the IO edge (FakeNode failNext/hold/hideReceipt/reorg, SQLite triggers, HTTP statuses), never a mock of the mechanism"
    - "ethers' 250 ms request cache: tests park a read 300 ms or step 1 s where a fresh chain read is needed"

key-files:
  created:
    - test/realpath/characterization/fullSellLocked.test.ts
    - test/realpath/characterization/settleUnderLock.test.ts
    - test/realpath/characterization/submitWithReconciliation.test.ts
    - test/realpath/characterization/flashbotsStrategy.test.ts
    - test/realpath/characterization/passthroughStrategy.test.ts
    - test/realpath/characterization/bloxrouteStrategy.test.ts
    - test/realpath/characterization/executePartialSell.test.ts
    - test/realpath/characterization/publicFallbackV2.test.ts
    - test/realpath/characterization/publicFallbackV3.test.ts
    - test/realpath/characterization/pollExitStrategy.test.ts
    - test/realpath/characterization/decideExitAttempt.test.ts
    - test/realpath/characterization/recordAttemptFromChain.test.ts
    - test/realpath/characterization/deliberateBuyBody.test.ts
    - test/realpath/characterization/snipeNewPair.test.ts
    - test/realpath/characterization/snipeNewV3Pool.test.ts
    - test/realpath/characterization/decideIntent.test.ts
    - test/realpath/characterization/controlRoutes.test.ts
    - test/realpath/characterization/dispatchAntiRugExit.test.ts
    - test/realpath/characterization/scheduleConfirmBlocksGate.test.ts
    - test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-24-UNREACHABLE.md
  modified:
    - .planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "D-40 (operator, 2026-12-17, 'Accept all (Recommended)'): all 27-24 not-reachable candidates accepted; 91 ids (87 distinct) added to unreachable=; submitWithReconciliation 137:8 and 145:8 pinned by bloxrouteStrategy.test.ts instead; direct-call and stand-in arms accepted as pins"
  - "Pins are one small new file per function where possible (existing tests cited only for fullSellLocked, settleUnderLock, submitWithReconciliation, scheduleConfirmBlocksGate), so the break-ups re-run small sets"
  - "Plan run as 6 slices plus a close-out (operator-chosen structure); four untested possible-capital hypotheses recorded for the 27-34 batch under the operator's 'Record it, keep going' ruling instead of stopping"

patterns-established:
  - "AC-16 proof: coverage of exactly the pins, every uncovered id in the span compared against unreachable=, exit 1 on any outsider"

requirements-completed: [STRUCT-06]

coverage:
  - id: D1
    description: "Every one of the 23 approved money-path functions has its reachable branches pinned on the real path; the AC-16 check prints outside-approved-list none for all 23"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "AC-16 check over all 23 AC16 lines (plan Task 1/2/3 verify shape, one loop; scratchpad close-ac16.sh), exit 0"
        status: pass
    human_judgment: false
  - id: D2
    description: "New tests use only the harness's allowed mocks and add no recordings"
    verification:
      - kind: other
        ref: "npm run check:realpath-mocks (0 violations); npm run check:commits (RESULT PASS)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The AC-15 amendment D-40 is recorded (CONTEXT, MONEY-PATH status and unreachable= lists, 27-24-UNREACHABLE.md) in the commit the AC-16 check uses as its baseline"
    verification:
      - kind: other
        ref: "git log -1 --grep='record the AC-15 approval' = bfbc8ecc; the check's diff of AC16 fields 2-5 against it passed"
        status: pass
    human_judgment: false

duration: 4h 21m
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 24: Money-path characterization pins Summary

**All 23 money-path functions are pinned by 20 new real-path characterization files (295 tests, no recordings). Each function's pins cover every reachable branch arm and nested function in its span. The AC-16 check prints `outside-approved-list none` for all 23 against the D-40-amended approved list.**

## Performance

- **Duration:** 4h 21m wall clock (2026-12-17T17:36:25Z to about 21:57Z), including the orchestrator's gaps between slices and the operator ruling
- **Started:** 2026-12-17T17:36:25Z (slice 1)
- **Completed:** 2026-12-17T21:57:16Z (close-out)
- **Tasks:** 3 (run as 6 slices plus a close-out)
- **Files modified:** 24 (20 test files created, 1 record created, 3 planning docs modified)

## Accomplishments

- fullSellLocked, the settlement layer, the three MEV strategies, the exit, buy and intent functions and the four gray-zone functions all have real-path pins. Before 27-23 the uncovered ids numbered about 460; now every uncovered id is on the approved list.
- Every AC16 line in 27-MONEY-PATH.md has `pins=`. Those are the tests the break-up commits (27-25 to 27-32) re-run.
- The operator ruling D-40 is recorded, and the approved `unreachable=` lists are amended in the commit the check compares against.
- Three D-13 findings, each with a knownBug test: F27-TX-001, F27-BUY-001 and F27-API-001. Four untested possible-capital hypotheses are recorded in deferred-items.md for the 27-34 batch.

## AC-16 check (close-out, run once for all 23 AC16 lines)

Baseline `bfbc8ecc` (`docs(27-24): record the AC-15 approval amendment (D-40)`). The diff of AC16 fields 2-5 against it passed, and every line has pins. Exit 0, 2026-12-17T21:50:31Z to 21:56:24Z.

```
AC16 fullSellLocked covered 298/314 uncovered 412:8,457:47,496:8,539:143,585:12,794:72,867:81,887:43,887:66,1111:20,1120:200,1129:50,1174:65,1175:70,1286:121,1302:56 outside-approved-list none
AC16 settleUnderLock covered 304/315 uncovered 154:45,165:17,173:33,370:8,392:8,396:246,477:8,509:129,770:89,785:24,793:24 outside-approved-list none
AC16 submitWithReconciliation covered 189/194 uncovered 123:44,271:12,492:60,627:12,123:56 outside-approved-list none
AC16 deliberateBuyBody covered 104/118 uncovered 95:116,114:8,239:13,259:45,272:12,277:46,388:52,408:134,430:62,460:84,461:79,611:15,641:4,646:38 outside-approved-list none
AC16 executePartialSell covered 130/154 uncovered 159:50,177:12,184:45,192:8,194:8,217:8,319:15,379:16,383:45,384:44,404:8,413:30,436:21,438:20,438:20,447:208,462:18,460:22,465:12,511:8,516:51,536:12,536:39,536:77 outside-approved-list none
AC16 FlashbotsMevStrategy.sendTransaction covered 124/129 uncovered 138:85,195:18,450:12,453:73,547:64 outside-approved-list none
AC16 snipeNewV3Pool covered 46/47 uncovered 440:32 outside-approved-list none
AC16 executePublicFallbackSell covered 43/47 uncovered 44:4,66:12,289:12,44:31 outside-approved-list none
AC16 snipeNewPair covered 39/40 uncovered 386:32 outside-approved-list none
AC16 executePublicFallbackSellV3 covered 44/46 uncovered 59:12,240:12 outside-approved-list none
AC16 PassthroughMevStrategy.sendTransaction covered 93/96 uncovered 127:85,242:12,345:12 outside-approved-list none
AC16 BloxrouteMevStrategy.sendTransaction covered 66/69 uncovered 143:86,174:12,368:20 outside-approved-list none
AC16 signAndSubmit covered 72/75 uncovered 450:12,453:73,547:64 outside-approved-list none
AC16 decideIntent covered 55/60 uncovered 115:47,137:8,143:82,144:78,164:52 outside-approved-list none
AC16 controlRoutes covered 37/42 uncovered 157:45,167:85,204:98,260:80,280:81 outside-approved-list none
AC16 pollExitStrategy covered 54/58 uncovered 202:4,204:4,206:42,242:4 outside-approved-list none
AC16 signAndSettle covered 57/59 uncovered 242:12,345:12 outside-approved-list none
AC16 scheduleConfirmBlocksGate covered 37/41 uncovered 82:8,116:70,135:66,172:8 outside-approved-list none
AC16 BloxrouteMevStrategy.settleOpenNonce covered 42/48 uncovered 435:61,436:8,473:121,562:12,528:16,439:87 outside-approved-list none
AC16 decideExitAttempt covered 80/83 uncovered 136:99,150:8,213:56 outside-approved-list none
AC16 delegatesOnlyToImplementationSlot covered 151/153 uncovered 185:12,276:20 outside-approved-list none
AC16 recordAttemptFromChain covered 53/53 uncovered none outside-approved-list none
AC16 dispatchAntiRugExit covered 32/33 uncovered 356:58 outside-approved-list none
```

The repeated 438:20 in executePartialSell is not an error. Both arms of that `if` start at the same id, as 27-23's derivation lists them. Every pin set passed: 35, 44, 50, 24, 27, 22, 18, 16, 15, 15, 14, 20, 22, 11, 3, 6, 14, 10, 20, 14, 2, 9 and 2 tests, in the order above. The logs have no errors or warnings.

## Coverage per function: before (27-23) and after

"Before" is 27-23's measurement: branches, nested functions, uncovered ids, with the D-39 approved ids in brackets. "After" counts branch arms plus nested functions.

| Function | Before (27-23) | After | Uncovered after | Slice |
|---|---|---|---|---|
| fullSellLocked | 233/290 br, 24/24 fn, 52 ids (6) | 298/314 | 16 (6 D-39 + 10 D-40) | 1 |
| settleUnderLock | 216/268, 41/47, 53 (3) | 304/315 | 11 (3 + 8) | 2 |
| submitWithReconciliation | 147/184, 9/10, 36 (0) | 189/194 | 5 (0 + 5) | 2 (+ close-out pin) |
| FlashbotsMevStrategy.sendTransaction | 87/117, 12/12, 26 (1) | 124/129 | 5 (1 + 4) | 3 |
| signAndSubmit | 47/70, 5/5, 19 (0) | 72/75 | 3 (0 + 3) | 3 |
| PassthroughMevStrategy.sendTransaction | 71/89, 6/7, 15 (2) | 93/96 | 3 (2 + 1) | 3 |
| signAndSettle | 45/56, 3/3, 9 (1) | 57/59 | 2 (1 + 1) | 3 |
| BloxrouteMevStrategy.sendTransaction | 40/61, 8/8, 18 (1) | 66/69 | 3 (1 + 2) | 3 |
| BloxrouteMevStrategy.settleOpenNonce | 22/38, 8/10, 15 (4) | 42/48 | 6 (4 + 2) | 3 |
| executePartialSell | 82/136, 17/18, 50 (1) | 130/154 | 23 distinct (1 + 22) | 4 |
| executePublicFallbackSell | 22/32, 8/15, 16 (1) | 43/47 | 4 (1 + 3) | 4 |
| executePublicFallbackSellV3 | 12/31, 7/15, 21 (1) | 44/46 | 2 (1 + 1) | 4 |
| pollExitStrategy | 51/57, 1/1, 6 (0) | 54/58 | 4 (0 + 4) | 4 |
| decideExitAttempt | 61/71, 12/12, 10 (1) | 80/83 | 3 (1 + 2) | 4 |
| recordAttemptFromChain | 45/50, 3/3, 5 (0) | 53/53 | 0 | 4 |
| deliberateBuyBody | 63/107, 10/11, 43 (2) | 104/118 | 14 (2 + 12) | 5 |
| snipeNewV3Pool | 33/45, 2/2, 12 (0) | 46/47 | 1 (0 + 1) | 5 |
| snipeNewPair | 32/38, 2/2, 6 (0) | 39/40 | 1 (0 + 1) | 5 |
| decideIntent | 44/56, 4/4, 12 (1) | 55/60 | 5 (1 + 4) | 5 |
| controlRoutes | 18/32, 10/10, 14 (4) | 37/42 | 5 (4 + 1) | 6 |
| scheduleConfirmBlocksGate | 26/37, 4/4, 11 (2) | 37/41 | 4 (2 + 2) | 6 |
| delegatesOnlyToImplementationSlot | 86/149, 4/4, 59 (0) | 151/153 | 2 (0 + 2) | 6 |
| dispatchAntiRugExit | 20/29, 2/4, 11 (1) | 32/33 | 1 (1 + 0) | 6 |

## Pins (the `pins=` token, as committed)

- fullSellLocked: `fullSellLocked.test.ts` plus the triage tests AUD-API-022, AUD-API-032, AUD-TX-051 and AUD-EXIT-042.
- settleUnderLock: `settleUnderLock.test.ts`, `test/realpath/txSettle.test.ts`, and AUD-TX-041, -047, -048, -054 and -049.
- submitWithReconciliation: `submitWithReconciliation.test.ts`, AUD-TX-010, -016, -018, -020 and -050, and `bloxrouteStrategy.test.ts` (added at close-out under D-40; it covers 137:8 and 145:8).
- scheduleConfirmBlocksGate: `scheduleConfirmBlocksGate.test.ts`, AUD-ANTIRUG-003 and AUD-ANTIRUG-037.
- Every other function is pinned by its own single characterization file. The strategy pairs share one file each: flashbots for sendTransaction and signAndSubmit, passthrough for sendTransaction and signAndSettle, and bloXroute for sendTransaction and settleOpenNonce.

## New test files (test/realpath/characterization/, tests per file)

fullSellLocked 30; settleUnderLock 19; submitWithReconciliation 22; flashbotsStrategy 22; passthroughStrategy 14; bloxrouteStrategy 20; executePartialSell 27; publicFallbackV2 16; publicFallbackV3 15; pollExitStrategy 6; decideExitAttempt 14; recordAttemptFromChain 9; deliberateBuyBody 24; snipeNewPair 15; snipeNewV3Pool 18; decideIntent 11; controlRoutes 3; dispatchAntiRugExit 2; scheduleConfirmBlocksGate 6; delegatesOnlyToImplementationSlot 2 (the first test runs 38 crafted bytecodes). Total: 20 files, 295 tests.

**Recordings:** none added or changed. The plan-wide diff under test/realpath/recordings/ is empty, and check:commits passes.

## Task Commits

1. **Task 1 (tracer): fullSellLocked**: `94e0c90a`, `f09792f5`, `a0344aa5`, `eaf1fee7` (test)
2. **Task 2: settlement, reconciliation, MEV strategies**: `eae32f08`, `fc2a178d`, `558f3485` (docs, slice-2 deferred items), `1d41248c`, `549d34f5`, `bc2c1faf` (test)
3. **Task 3: the remaining functions**: `0365e85a`, `f621e042`, `6b32612f`, `65b77a5d`, `4107a334`, `17b92b04`, `ddf3b759` (docs), `d7c38a6f`, `78b18ed3`, `a9d50529`, `d9f82a3d`, `61512006` (docs), `690572a2`, `1223dd72`, `1550de8e`, `09f23c96`, `af7e0bea`, `b57533e2` (docs) (test unless marked)
4. **Close-out (D-40)**: `b3c899ce` (test: the submitWithReconciliation pin), `bfbc8ecc` (docs: the amendment; the new approval baseline)

There are 30 commits from `556095e2` to `bfbc8ecc`. The plan-metadata commit follows this SUMMARY.

## Decisions Made

- **D-39** (from 27-23, the input to this plan): 23 AC16 lines (19 money-path functions plus 4 gray-zone ones ruled money-path) and 31 approved not-reachable ids.
- **D-40** (operator, 2026-12-17, verbatim "Accept all (Recommended)"; the question's wording and label were the orchestrator's). The operator accepted every not-reachable candidate the six slices found: 93 ids on 21 AC16 lines, 89 distinct source points. Two of them, submitWithReconciliation 137:8 and 145:8, are pinned by `bloxrouteStrategy.test.ts` instead. The other 91 ids (87 distinct) went onto `unreachable=`. By kind, in ids (distinct points in brackets):
  - a value the code always sets: 44 (43)
  - an order of events the code rules out: 23 (23)
  - a caller that always passes, or never passes, something: 9 (8)
  - a library or the chain that always answers the same way: 11 (9)
  - a state only something outside the bot could cause: 4 (4)

  The arms reached only by a direct call or a stand-in are accepted as pins. Slice 4: decideExitAttempt 113:8's else and executePartialSell 248:8. Slices 5 and 6: their direct calls and stand-ins. The full list is in 27-CONTEXT.md D-40, and each id's reason is in `27-24-UNREACHABLE.md`.
- **Slice structure:** the operator chose 6 slices plus a close-out. Slice 1 is Task 1. Slices 2 and 3 are Task 2. Slices 4, 5 and 6 are Task 3. The close-out applied the ruling and ran the single all-23 AC-16 check.
- **Possible-capital hypotheses:** the operator ruled "Record it, keep going (Recommended)". Untested possible-capital hypotheses therefore went into deferred-items.md for the 27-34 batch instead of stopping the line.

## Findings (D-13, not capital, each with a knownBug test that passes on today's code)

- **F27-TX-001** (`settleUnderLock.test.ts`, "pins 682:24 (an undecided takeover)"). On settleUnderLock's consumed-nonce scan path, an undecidable takenOver (the taker's transaction unreadable) falls through. It returns `nonce-consumed` with the taker's hash and sends no TAKEN OVER BY ANTI-RUG alert. A sell lender then counts a failed exit instead of a preemption. Nothing executes either way.
- **F27-BUY-001** (`deliberateBuyBody.test.ts`, the 119:20 cancel-arm case). On BSC/bloXroute, after the private attempt's nonce is cancelled, the deliberate buy's public leg is pinned to the cancel's nonce. The node refuses it, so the public fallback never runs on that chain. Nothing is bought or double-spent; the loss is the cancel's gas.
- **F27-API-001** (`controlRoutes.test.ts`, first test). A POST /api/controls/pause with no JSON body gets a 500 answer and does not pause. Only a hand-made request without a content-type hits this.

## Untested possible-capital hypotheses (recorded for the 27-34 batch in deferred-items.md)

1. **Slice 2, settle step-aside from cached reads:** if two blocks arrive within one 250 ms ethers cache window, a step-aside could be decided from cached reads and the resume could reuse them. Not reproduced.
2. **Slice 4, public fallback with a stale nonce:** after a very fast approval, the fallback sell's pending-nonce read can come from the 250 ms cache and sign at a used nonce. The exit then fails once and retries later, which delays a protective sell. Seen once at unrealistic harness timing; this is conceivable on sub-second-block chains.
3. **Slice 5, confirm window versus target blocks:** with non-default MEV_BUY_TARGET_BLOCKS / MEV_CONFIRM_WINDOW_MS, a buy defers its yield, so an anti-rug sell waits behind the rest of the buy's escalation. Measured once with a 5 s window; no cross-key rule prevents these settings.
4. **Slice 6, proxy upgrade-name:** an EIP-1967 proxy whose own code can rewrite its implementation slot through an unlisted upgrade selector passes the proxy gate. This may be the same known limit as a plain token's unlisted setter. Not tested.

## Deviations from Plan

**1. [Rule 3 - Blocking] The AC-16 check needed an approved-list amendment, and the plan was split into slices**
- **Found during:** Tasks 1-3 (every slice's check exited 1 only on not-reachable candidates)
- **Issue:** the plan forbids editing `unreachable=` and sends a reachable-after-all or not-reachable id back to the operator.
- **Fix:** the batch went to the operator, who ruled D-40. The close-out recorded the ruling in a commit carrying "record the AC-15 approval", which is the baseline the plan's verify greps. It then ran the AC-16 check once for all 23 lines instead of once per task. The loop has the same command shape, records each line and continues, and ends with exit 0.
- **Files modified:** 27-CONTEXT.md, 27-MONEY-PATH.md, 27-24-UNREACHABLE.md
- **Committed in:** `b3c899ce`, `bfbc8ecc`

**2. [Rule 1 - Bug] Typecheck fixes to two pin files** (`17b92b04`, `09f23c96`): an option stepUntilTrue does not take, and helper typing. No assertion changed.

**3. Documentation:** the submitWithReconciliation row in 27-MONEY-PATH.md now reads 189/194 with 5 uncovered. The row said 187/194 with 7 uncovered before the close-out pin. This change goes with this SUMMARY's commit. The other rows still say "not-reachable candidates back to the operator"; the dated D-40 note on the status line covers them.

**Total deviations:** 3 (1 operator-ruled amendment path, 1 typecheck fix, 1 doc row update). **Impact on plan:** no assertion was weakened. The AC16 function, file and span tokens were not changed, and the `unreachable=` additions are exactly the operator-accepted ids.

## Issues Encountered

ethers' 250 ms request cache affected several slices. Tests park a read 300 ms or step 1 s where a fresh chain read is needed. Two of the possible-capital hypotheses above share this cause. Each slice's "diagnosed on the way" notes, which are not findings, are kept in the slice commit bodies.

## End checks (close-out, once each)

- check:realpath-mocks: 0 violations (446 files)
- check:commits: RESULT PASS (0 violations)
- format:check: clean
- `node scripts/check-restructure-commit.ts --plan 27-24`: 30 commits judged, 0 failed

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- Every money-path function is pinned. The break-ups 27-25 to 27-32 re-run exactly each function's `pins=` against the D-40 approved lists.
- The four possible-capital hypotheses and the three findings wait for the 27-34 findings batch.

## Self-Check: PASSED

- All 20 characterization files and 27-24-UNREACHABLE.md exist.
- Commits `b3c899ce`, `bfbc8ecc`, `af7e0bea`, `eaf1fee7`, `fc2a178d`, `bc2c1faf`, `4107a334` and `d9f82a3d` are ancestors of HEAD.
- 30 commits are measured from the ledger `556095e2`.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
