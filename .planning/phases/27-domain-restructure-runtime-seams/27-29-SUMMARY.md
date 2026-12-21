---
phase: 27-domain-restructure-runtime-seams
plan: 29
subsystem: exit
tags: [exit, full-sell, break-up, sell-lock, nonce-lock, money-path, steps-fence]

requires:
  - phase: 27-23
    provides: "SellLockHeld from tryAcquireSellLock, passed into fullSellLocked (commit 2404abd2)"
  - phase: 27-24
    provides: "fullSellLocked's AC-16 characterization pins"
  - phase: 27-26
    provides: "D-41: a split piece's own .steps modules count as part of the split"
provides:
  - "fullSellLocked at 51 code lines (was 717), an ordered list of lock-bound steps"
  - "FullSellRun, the per-call state object, built by openFullSellRun"
  - "Five fenced modules: fullSell.steps.ts, .steps.approval.ts, .steps.private.ts, .steps.fallback.ts, .steps.record.ts"
  - "src/exit/fullSell.ts at 223 code lines (was 944)"
affects: [27-30, 27-31, 27-32, 27-33]

actuals:
  tokens: 35781
  tasks: 3
  commits: 11
plan_head_before: f556fcb336d4961d848ce57f90cab013f5f85e9a
plan_head_after: edc0e4e561c213650e5195f891c7fc3e01369585

tech-stack:
  added: []
  patterns:
    - "Per-call state object (FullSellRun) built by a factory that also creates the closures sharing it; closures read the run's fields, so a value an upgrade changes (reason) is read live"
    - "A step whose early return ended the caller returns boolean (or a union with its result); the caller returns that value"
    - "Every helper call inside try is `return await` or `await`, so the catch and finally keep their order"

key-files:
  created:
    - src/exit/fullSell.steps.ts
    - src/exit/fullSell.steps.approval.ts
    - src/exit/fullSell.steps.private.ts
    - src/exit/fullSell.steps.fallback.ts
    - src/exit/fullSell.steps.record.ts
  modified:
    - src/exit/fullSell.ts

key-decisions:
  - "D-39 applied: every step takes SellLockHeld; sellFinalityHandler is fence only (it runs at the confirmation depth after both locks are released); the token is never stored in the run or captured by a closure"
  - "The two withNonceLock approval bodies stay inline in approveForSell, so no helper takes NonceLockHeld: one shared body helper would merge the two awaited ensureApproval calls into one function and break the D-04 await count"
  - "Every read of the call's reason goes through run.reason, because adoptUpgrade can change it mid-call (at the start, after the private sell and before each public fallback)"
  - "guardOrFallback (138) and the record step (140 as one function) were broken up further so no new function is over 120: sellHeldBalance, and recordSell plus closeAfterSell as two steps"
  - "token (the ERC-20 Contract) and ctx stay separate parameters, never fields of the run, so the census keeps tracing the Contract's runner through call arguments"

patterns-established:
  - "Break-up of a function's own helper in a later commit: trailer Break-up: <steps module>#<helper>"

requirements-completed: [STRUCT-06, STRUCT-02]

coverage:
  - id: D1
    description: "fullSellLocked broken up to 51 code lines in judged break-up commits, each await count balanced"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-29 (11 judged, 0 failed)"
        status: pass
      - kind: other
        ref: "node scripts/check-sizes.ts --functions (fullSellLocked not listed; 10 functions over 120)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The full sell's behavior pinned unchanged after every break-up commit"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/fullSellLocked.test.ts, AUD-API-022, AUD-API-032, AUD-TX-051, AUD-EXIT-042 (5 files, 35 tests, per commit)"
        status: pass
      - kind: unit
        ref: "test/unit/exitEngine, test/unit/exitEngineSell.test.ts, test/unit/anti-rug/exitTrigger.test.ts (17 files, 123 tests, per commit)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Steps fenced and token-bound; every signing site still locked"
    verification:
      - kind: other
        ref: "npm run check:deps (285 modules, 0 violations); npm run check:census (17 sites, 15 locked, 0 unknown)"
        status: pass
    human_judgment: false
  - id: D4
    description: "src/exit/fullSell.ts and its steps modules each under 400 code lines"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --files (only src/exit/partialSell.ts listed in src/exit)"
        status: pass
    human_judgment: false

duration: 57min
completed: 2026-12-18
status: complete
---

# Phase 27 Plan 29: fullSellLocked break-up Summary

**The locked full sell is now 51 code lines (was 717): a per-call `FullSellRun` and ten steps in five fenced `fullSell.steps*` modules. Every step takes the sell-lock token except the confirmation-depth finality handler. Every await count balances, the census still reads 17 sites with 0 unknown, and the 5 pins pass after every commit.**

## Performance

- **Duration:** 57 min
- **Started:** 2026-12-18T05:33:33Z
- **Completed:** 2026-12-18T06:30:26Z
- **Tasks:** 3 (Task 3 needed no split)
- **Files modified:** 6 (1 modified, 5 created)

## Accomplishments

- `fullSellLocked` reads as ordered steps: open the run, read the balance (zero-balance close), check the DEX type, routine floor, approval, requote, announcement, private sell, guard or fallback, record, close. The catch and the finally are unchanged in order.
- `src/exit/fullSell.ts` dropped from 944 to 223 code lines. No `src/exit/` module is over 400 except `partialSell.ts` (27-30's).
- The repo now has 10 functions over 120 (was 11) and 2 files over 400 (was 3).

## Sizes (code lines, `node scripts/check-sizes.ts --print`)

| | Before (f556fcb3) | After |
|---|---|---|
| `fullSellLocked` | 717 | 51 |
| `src/exit/fullSell.ts` | 944 | 223 |
| `src/exit/fullSell.steps.ts` | (new) | 338 |
| `src/exit/fullSell.steps.fallback.ts` | (new) | 167 |
| `src/exit/fullSell.steps.record.ts` | (new) | 165 |
| `src/exit/fullSell.steps.approval.ts` | (new) | 146 |
| `src/exit/fullSell.steps.private.ts` | (new) | 121 |

## Per-call state: `FullSellRun` (fullSell.steps.ts)

- **Fields:**
  - Read-only: dex, tokenAddress, feeTier, ref, reasonDetail, lockOpts, report, budget, ticket, position, attempt, savedExitState, sellRowReady, sellRowSettled.
  - Mutable shared values: `reason` (adoptUpgrade can change it), `announcement`, `sellRowId`, `privRec`, `fallbackRec`, `sellDeadlineSec`, `closePending` and `routineFloor`. `routineFloor` was added in commit 83120f1, when its first sharer moved.
  - Closures, moved verbatim and built by `openFullSellRun`: `nonClosing`, `markSigned`, `markSellSigned`, `fallbackBeforeSend`, `adoptUpgrade`, `dustAtSell`, `recOf` and `finishClose`. They read the run's fields.
- **Not in the run:** `ctx`, the ERC-20 `token` Contract and the sell-lock token. Each is its own parameter, so the census traces the Contract's runner through call arguments (27-28 lesson 3), and the token cannot outlive the call.
- **Results returned by steps:** `txBuilder`/`approvedAtExit`, `priv`/`guard`/`createdBlock`, `txHash`/`soldAmountIn` and `postSellBalance`/`stillHeldAfterSell` are passed between steps as return values.

## Helpers, modules and the token (D-39, D-42)

| Module | Helper | Token | What it holds |
|---|---|---|---|
| fullSell.steps.ts | `openFullSellRun` | SellLockHeld | the state and its closures, built at the top of the call |
| fullSell.steps.ts | `exitAfterError` | SellLockHeld | the catch path (preempted by anti-rug, budget stop, lock-wait outcomes, failed exit with the balance-truth re-read) |
| fullSell.steps.ts | `sellFinalityHandler` | none (fence only) | the confirmation-depth repair (onSellFinality); runs after the sell lock and the nonce lock are released |
| fullSell.steps.approval.ts | `takeRoutineFloor` | SellLockHeld | the routine floor before anything is signed |
| fullSell.steps.approval.ts | `approveForSell` | SellLockHeld | the min-out closure, the approval budget check, both `withNonceLock` approval bodies (inline), the sell builder |
| fullSell.steps.approval.ts | `requoteAfterApproval` | SellLockHeld | the floor taken again after an exit-time approval (D-32) |
| fullSell.steps.private.ts | `sellPrivately` | SellLockHeld | the private escalation, the emergency builder, submitPrivateSell with its afterMiss guard reads, the missed-sell alert |
| fullSell.steps.fallback.ts | `guardOrFallback` | SellLockHeld | private landed, or the guard's reconcile outcomes and the inconclusive close |
| fullSell.steps.fallback.ts | `sellHeldBalance` (private to the module) | SellLockHeld | the zero-held abort and the V2 and V3 public fallbacks |
| fullSell.steps.record.ts | `recordSell` | SellLockHeld | executed log, receipt decode, post-sell balance, sell row write, streak reset |
| fullSell.steps.record.ts | `closeAfterSell` | SellLockHeld | the success-path balance-truth close (pending close with its finality re-check, or still held) |

- No helper takes NonceLockHeld (see Deviation 1).
- The steps modules are imported only by `fullSell.ts` and by each other (check:deps steps-fence, D-41). Each exports only what `fullSell.ts` or a sibling imports, and nothing is re-exported from the exit barrel.
- No signing call moved into a fullSell steps module. The signing sites stay in privateApproval.ts, txManager.ts, the strategies and publicFallbackV2/V3.ts, so `scripts/signing-census-signers.json` is unchanged (D-36).

## Task Commits

1. **Task 1 (tracer), state and catch path:** `5536c73` (refactor)
2. **Task 2, finality handler:** `0efab27` (refactor)
3. **Task 2, routine floor:** `83120f1` (refactor)
4. **Task 2, approval:** `4176da4` (refactor)
5. **Task 2, requote:** `eefe62c` (refactor)
6. **Task 2, private sell:** `c0e8f6f` (refactor)
7. **Task 2, guard and public fallback:** `45e2c37` (refactor)
8. **Task 2, sell record:** `eefa236` (refactor)
9. **Task 2, balance-truth close:** `899f0b7` (refactor)
10. **Task 2, break up guardOrFallback:** `dad5579` (refactor)
11. **knip fix, sellHeldBalance not exported:** `edc0e4e` (refactor, no trailer)
12. **Task 3:** no commit. Every fullSell module was already under 400.

## Judge await-count lines (D-04), one per break-up commit

| Commit | Await-count line | Awaited helper call added | Result |
|---|---|---|---|
| 5536c73 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=51 after=52 awaited-helper-calls=1` | exitAfterError | PASS |
| 0efab27 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=44 after=44 awaited-helper-calls=0` | none (sellFinalityHandler is a plain call) | PASS |
| 83120f1 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=32 after=33 awaited-helper-calls=1` | takeRoutineFloor | PASS |
| 4176da4 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=29 after=30 awaited-helper-calls=1` | approveForSell | PASS |
| eefe62c | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=26 after=27 awaited-helper-calls=1` | requoteAfterApproval | PASS |
| c0e8f6f | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=24 after=25 awaited-helper-calls=1` | sellPrivately | PASS |
| 45e2c37 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=19 after=20 awaited-helper-calls=1` | guardOrFallback | PASS |
| eefa236 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=13 after=14 awaited-helper-calls=1` | recordSell | PASS |
| 899f0b7 | `break-up src/exit/fullSell.ts#fullSellLocked: awaits before=11 after=12 awaited-helper-calls=1` | closeAfterSell | PASS |
| dad5579 | `break-up src/exit/fullSell.steps.fallback.ts#guardOrFallback: awaits before=7 after=8 awaited-helper-calls=1` | sellHeldBalance | PASS |
| edc0e4e | rule none (no trailer; export removed only) | none | PASS |

- In each commit message, the stated count of awaited helper calls matches the judge's count.
- No other await was added or removed.

`node scripts/check-restructure-commit.ts --plan 27-29`: **11 commits judged, 0 failed.**

## Gates run per commit (D-02)

- **Static gates:** every break-up commit ran typecheck, check:vi-mock, check:deps, check:census, format:check and the judge.
- **Tests:** each break-up commit also ran:
  - the AC-16 pins: test/realpath/characterization/fullSellLocked.test.ts, test/realpath/triage/AUD-API-022.test.ts, AUD-API-032.test.ts, AUD-TX-051.test.ts and AUD-EXIT-042.test.ts;
  - the direct tests: test/unit/exitEngine (sellNonceLock.test.ts included), test/unit/exitEngineSell.test.ts and test/unit/anti-rug/exitTrigger.test.ts.
- **Results:** every break-up commit (5536c73 through dad5579) had direct tests 17 files / 123 tests passing and pins 5 files / 35 tests passing, with no pin or test edited.
- **edc0e4e:** typecheck, the static gates and knip only. It removes one `export` from a function no test imports, so no runtime code changed.
- **Census after the last commit:** 17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; 53 excluded by census, unchanged from the start. Since commit 4176da4, the approval chain (SIG-069, SIG-070) runs through `approveForSell`'s two `withNonceLock` bodies, still `locked`.
- **End of plan:**
  - `npm run knip`: clean, after edc0e4e. It first reported `sellHeldBalance` as an unused export.
  - `npm run check:cycles`: no dependency violations (285 modules, 1453 dependencies).
  - `npm run format:check`: clean.
- **Invariant files:** the 7 D-38 invariant files and every test file are untouched (`git diff f556fcb3..HEAD -- test/` is empty).

## Decisions Made

- `run.reason` is the only reason after the run is opened. `adoptUpgrade` changes it at the start, after the private sell and before each public fallback, so every later read (log fields, nonce-lock options, nonClosing, alert headers, the fallbacks' argument) goes through the run, as the original read its mutable local.
- `guard` is returned by value from `sellPrivately`. `submitPrivateSell` awaits `afterMiss` inside its lock body before it returns (sellTx.ts), so the value is final when the call resolves, as the original's read after the call.
- `sellHeldBalance` starts from `txHash = null` and `soldAmountIn = balance`. Those are exactly the caller's values on entry to the `txHash === null` branch, since neither is assigned earlier on that path.

## Deviations from Plan

### Auto-fixed Issues and plan-text choices

**1. [Ruling D-39 with D-04] No helper takes NonceLockHeld; the two approval bodies stay inline**
- **Found during:** Task 2 (approval step).
- **Issue:** D-39 says helpers inside fullSellLocked's two `withNonceLock` bodies (both are exit-time approvals, V3 and V2) take the nonce token too. Both bodies are the same code with a different router. A shared body helper would put the two awaited `ensureApproval` calls into one function, which the judge counts once. That breaks the D-04 balance (after − before would be 1 less than the awaited helper calls; 27-29 lesson 1). Two copies would add two identical functions.
- **Fix:** both bodies move verbatim inside `approveForSell`, each in its own `withNonceLock` with the same options. No extracted helper runs inside a nonce-lock body, so none needs `NonceLockHeld`. The census still proves the chain: `ensureApproval` in the arrow passed to `withNonceLock`, in `approveForSell`, is `locked`.
- **Verification:** judge PASS on 4176da4; census 15 locked, 0 unknown; pins pass.
- **Committed in:** 4176da4.

**2. [Size rule AC-13] Two steps that came out over 120 were broken up further**
- **Found during:** Task 2 (record step).
- **Issue:** `guardOrFallback` came out at 138 code lines, and the record step as one function measured 140. Leaving them would add oversize functions while removing one.
- **Fix:**
  - The record step became two `fullSellLocked` steps, `recordSell` and `closeAfterSell`, each in its own judged commit (eefa236, 899f0b7).
  - `guardOrFallback` was broken up in its own judged commit (dad5579, trailer `Break-up: src/exit/fullSell.steps.fallback.ts#guardOrFallback`): its "sell only what is still held" block became `sellHeldBalance`.
- **Verification:** `check-sizes --functions` lists no fullSell function; every break-up judged PASS.

**3. [Lesson 4, knip] `sellHeldBalance` no longer exported**
- **Issue:** knip at the end of the plan reported it as an unused export. It is called only inside its module.
- **Fix:** commit edc0e4e drops `export`. dad5579 had passed the judge, so the rules did not allow a reset. Judge rule `none`, PASS.

**4. [D-02 over the tracer gate] Tracer verify not re-run as a whole**
- The tracer's `<verify>` (judge, typecheck, gates, direct tests, pins) had just run on the exact committed tree of 5536c73. Re-running it would be a repeat run, which D-02 forbids.
- The `--plan 27-29` judge was added (PASS) before going on to expansion.

**5. [Plan text] Module layout chosen up front; Task 3 needed no split**
- Each step went straight into its own `fullSell.steps.<part>.ts` (D-36's two-part form), so no module ever went over 400.
- Task 3's `split(27-29):` commits were not needed, and no module-level function moved between files.

**6. [Plan text, D-39] Token threading was already in place**
- `fullSellLocked` already received `sellLock: SellLockHeld` (27-23, 2404abd2), so Task 1's "thread the token" needed no change. Each step receives that parameter.

---

**Total deviations:** 1 ruling applied with the await rule, 1 size fix, 1 knip fix and 3 plan-text choices. Each was taken toward the matching ruling.
**Impact on plan:** none on behavior. The order of RPC requests, DB writes and alerts is unchanged. No await was added or removed beyond the awaited helper calls, and every pin passes unchanged.

## Issues Encountered

- **SAFE-02 rail `notifier-refused 2` in every unit run.**
  - **Diagnosed:** the stack is reconciliation.ts's missed-end alert, through bids.ts and txManager.ts `alert`, to notifier.ts `refuseUnderVitest`. That is code this plan does not touch.
  - The rail refusing a Telegram send under vitest is its designed job. 81 earlier ledger runs carry the same record kind.
  - The count was the same (2) in every per-commit run.
- No capital bug and no non-capital bug was found (no D-STOP-THE-LINE, no D-13 card). deferred-items.md is unchanged.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 27-30 (`executePartialSell`, `partialSell.ts` 454, and the two public fallback sells) can follow the same shape:
  - a per-call state from a factory;
  - one awaited step per commit;
  - `token` and `ctx` as their own parameters;
  - a function's own oversize step broken up with a trailer naming that step.
- Keep identical `withNonceLock` bodies inline rather than sharing one body helper. A shared helper breaks the D-04 count.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*

## Self-Check: PASSED

- Files: the five fullSell.steps modules and fullSell.ts exist, and so does this SUMMARY.
- Commits: 5536c73, 0efab27, 83120f1, 4176da4, eefe62c, c0e8f6f, 45e2c37, eefa236, 899f0b7, dad5579, edc0e4e and a4af9089 are on the branch.
- No commit of the plan deletes a file.
