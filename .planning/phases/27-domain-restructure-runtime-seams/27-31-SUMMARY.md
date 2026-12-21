---
phase: 27-domain-restructure-runtime-seams
plan: 31
subsystem: exit
status: complete
tags: [exit, exit-poll, exit-attempts, break-up, money-path, steps-fence, fence-only]

requires:
  - phase: 27-23
    provides: "27-MONEY-PATH.md rows 20, 25 and 27 (D-39): fence only for all three functions"
  - phase: 27-24
    provides: "the AC-16 characterization pins of pollExitStrategy, decideExitAttempt and recordAttemptFromChain"
  - phase: 27-26
    provides: "D-41: a split piece's own .steps modules count as part of the split"
provides:
  - "pollExitStrategy at 91 code lines (was 158), its full-exit triggers in fullExitTriggered"
  - "decideExitAttempt at 94 code lines (was 137), its used-nonce decision in usedNonceOutcome"
  - "recordAttemptFromChain at 67 code lines (was 133), its partial-sale record in recordPartialFromChain"
  - "Three fenced modules: pollStrategy.steps.ts, attempts.steps.ts, attemptRecord.steps.ts"
  - "No src/exit/ function over 120 code lines; 4 functions over 120 left in src/ (all in src/execution/)"
affects: [27-32, 27-33, 27-34]

actuals:
  tokens: 12833
  tasks: 3
  commits: 6
plan_head_before: 74d8efcf97a39e1e43347cb9c39b548be7247a0d
plan_head_after: dc0565834110481f8afb383418de01695bb19686

tech-stack:
  added: []
  patterns:
    - "A synchronous trigger block that ends the caller with `return 'continue'` becomes a boolean step: the step returns true where the block returned, and the caller does `if (step(...)) return 'continue'`"
    - "A loop branch that ends in `push; continue` or `return decision` becomes a step returning `Decision | null`: push then `return null`, and the caller does `if (open !== null) return open; continue;`"
    - "A loop-shared lazy local (`others ??= ...`) becomes a mutable field of the per-call state object, so it is still read at most once per call"
    - "A type the step returns that lives in the caller module moves into the step module and is re-exported by the caller (the no-circular rule counts type-only imports)"

key-files:
  created:
    - src/exit/pollStrategy.steps.ts
    - src/exit/attempts.steps.ts
    - src/exit/attemptRecord.steps.ts
  modified:
    - src/exit/pollStrategy.ts
    - src/exit/attempts.ts
    - src/exit/attemptRecord.ts
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "No helper takes a lock token: D-39 rules all three functions fence only (the poll holds no lock; the attempt functions run from the boot pass and the per-block re-check). This follows the binding ruling over the plan's must_haves and Task 2 wording (sell-lock token)"
  - "Each function needed only one break-up commit, each preceded by a split commit that moves the module-level helpers the step reads (so the step module never imports its own caller)"
  - "formatExitReason and the ExitAttemptDecision type moved into step modules and are re-exported by their old module, so exitEngine.ts and attempts.ts import them unchanged"
  - "The timer ban's one red case (wsHealth.ts retryOwed, a test-tool false positive since 27-26's b7511cc8) is red at the plan base; recorded in deferred-items.md, not fixed (no test edits)"

patterns-established:
  - "Boolean trigger step: `if (fullExitTriggered(...)) return 'continue'`"
  - "Nullable decision step for a loop branch: `const open = await step(ctx, run, x); if (open !== null) return open; continue;`"

requirements-completed: [STRUCT-06]

duration: 15min
completed: 2026-12-18

coverage:
  - id: D1
    description: "pollExitStrategy broken up into a fenced trigger step with identical effects; pollTick's guard and the lastQuote write unchanged"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/pollExitStrategy.test.ts (6 tests, both commits)"
        status: pass
      - kind: unit
        ref: "test/unit/exitEngine (incl. pollTelemetry.test.ts) and test/integration/exitMonitor.test.ts (both commits)"
        status: pass
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-31 (6 judged, 0 failed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "decideExitAttempt broken up into a fenced used-nonce step, reads and writes in the same order"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/decideExitAttempt.test.ts (14 tests, both commits)"
        status: pass
      - kind: unit
        ref: "test/unit/exitEngine (117 tests, both commits)"
        status: pass
      - kind: other
        ref: "judge: break-up src/exit/attempts.ts#decideExitAttempt awaits before=12 after=13 awaited-helper-calls=1"
        status: pass
    human_judgment: false
  - id: D3
    description: "recordAttemptFromChain broken up into a fenced partial-sale step, database writes in the same order"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/recordAttemptFromChain.test.ts (9 tests, both commits)"
        status: pass
      - kind: unit
        ref: "test/unit/exitEngine (117 tests, both commits)"
        status: pass
      - kind: other
        ref: "judge: break-up src/exit/attemptRecord.ts#recordAttemptFromChain awaits before=7 after=8 awaited-helper-calls=1"
        status: pass
    human_judgment: false
---

# Phase 27 Plan 31: Exit Poll and Exit-Attempt Break-ups Summary

**pollExitStrategy (158 to 91), decideExitAttempt (137 to 94) and recordAttemptFromChain (133 to 67) each have one fenced, lock-free step: the poll's trailing, stop-loss and urgency triggers; the attempt decision's used-nonce check; and the recorder's partial-sale record. Each break-up commit's await count matches its awaited helper calls.**

## Performance

- **Duration:** about 15 min
- **Started:** 2026-12-18T07:17:02Z
- **Completed:** 2026-12-18T07:32:00Z
- **Tasks:** 3 (Task 1 was the tracer)
- **Files modified:** 6 source files (3 created) plus deferred-items.md

## Sizes (code lines, `node scripts/check-sizes.ts --print`)

| Function | Before | After | Extracted step (size) |
|----------|--------|-------|-----------------------|
| `pollExitStrategy` (src/exit/pollStrategy.ts) | 158 | 91 | `fullExitTriggered` (81) |
| `decideExitAttempt` (src/exit/attempts.ts) | 137 | 94 | `usedNonceOutcome` (49) |
| `recordAttemptFromChain` (src/exit/attemptRecord.ts) | 133 | 67 | `recordPartialFromChain` (70) |

| Module | Before | After |
|--------|--------|-------|
| src/exit/pollStrategy.ts | 266 | 178 |
| src/exit/pollStrategy.steps.ts | (new) | 117 |
| src/exit/attempts.ts | 257 | 161 |
| src/exit/attempts.steps.ts | (new) | 111 |
| src/exit/attemptRecord.ts | 230 | 92 |
| src/exit/attemptRecord.steps.ts | (new) | 152 |

`node scripts/check-sizes.ts --functions`: 250 files scanned, 4 functions over 120 (deliberateBuyBody, snipeNewV3Pool, snipeNewPair, decideIntent; none in src/exit/). `--files`: only src/execution/deliberateBuy.ts over 400.

## Steps and per-call state

- **pollStrategy.steps.ts:** `PollTick` (current price, entry price, high-water mark, price multiple, effective trailing %, urgency multiplier; readonly, built in the caller after Step 4) and `fullExitTriggered(ctx, dex, tokenAddress, feeTier, state, tick): boolean` (Steps 5 to 7, synchronous). It also holds `formatExitReason` (re-exported by pollStrategy.ts) and `intentLogFields`, moved by the split commit.
- **attempts.steps.ts:** `ExitAttemptRun` (row, ref, known hashes, own hashes, head, the lazily read other attempts `others`, the per-nonce outcomes `decided`) and `usedNonceOutcome(ctx, run, nonce): Promise<ExitAttemptDecision | null>`. It also holds the per-attempt module state (the re-check set, the unresolved-since heads, the scan cursors, the alert keys), `exitAttemptScanStart`, `forgetExitAttemptState` and `exitAttemptAlertOnce`, moved by the split commit. It exports only what attempts.ts imports: `watchedExitAttempts`, `forgetExitAttemptState`, `exitAttemptAlertOnce`, `ExitAttemptRun`, `usedNonceOutcome`.
- **attemptRecord.steps.ts:** `RecordedAttemptRun` (row, ref, token, hash, receipt, `base` sell-row fields) and `recordPartialFromChain(ctx, run): Promise<ExitAttemptDecision>`. It also holds `attemptTargets` (private), the `ExitAttemptDecision` type (re-exported by attemptRecord.ts) and `closeRecordedSale`, moved by the split commit.
- **Locks:** no step takes a lock token, and there is no token lookup, cast or new throw (D-39: fence only for all three). Every step call is awaited (or synchronous for the boolean trigger step). pollTick's D-33 in-flight guard (monitor.ts) and pollExitStrategy's lastQuote write (27-21) were not touched.

## Task Commits

1. **Task 1 (tracer): break up pollExitStrategy**
   - `f38b174f` split(27-31): the poll's formatExitReason and intentLogFields move into the fenced pollStrategy.steps.ts
   - `38f55597` refactor(27-31): pollExitStrategy's full-exit triggers as a fenced step
2. **Task 2: break up decideExitAttempt**
   - `5694ead4` split(27-31): the exit attempts' per-attempt state and its helpers move into the fenced attempts.steps.ts
   - `1bd36196` refactor(27-31): decideExitAttempt's used-nonce decision as a fenced step
3. **Task 3: break up recordAttemptFromChain**
   - `677bad9e` split(27-31): the attempt recorder's attemptTargets, ExitAttemptDecision and closeRecordedSale move into the fenced attemptRecord.steps.ts
   - `dc056583` refactor(27-31): recordAttemptFromChain's partial-sale record as a fenced step

## Await counts (D-04, judge output per break-up commit)

```
break-up src/exit/pollStrategy.ts#pollExitStrategy: awaits before=3 after=3 awaited-helper-calls=0
break-up src/exit/attempts.ts#decideExitAttempt: awaits before=12 after=13 awaited-helper-calls=1
break-up src/exit/attemptRecord.ts#recordAttemptFromChain: awaits before=7 after=8 awaited-helper-calls=1
```

After minus before equals the awaited helper calls in each commit. `fullExitTriggered` is synchronous (0). The other two steps are each awaited once.

## Per-commit gates

Every commit (split and break-up) ran typecheck, check:vi-mock, check:deps (0 violations), check:census (17 sites: 15 locked, 2 unlocked, 0 unknown), format:check, then the judge with `--rev HEAD` (PASS). Tests per commit:

| Commits | Pins (unchanged) | Direct tests |
|---------|------------------|--------------|
| f38b174f, 38f55597 | test/realpath/characterization/pollExitStrategy.test.ts: 6/6 | test/unit/exitEngine (incl. pollTelemetry.test.ts), test/unit/timerBan.test.ts, test/integration/exitMonitor.test.ts: 143/144 (the one red is the known timer-ban case below, red at base) |
| 5694ead4, 1bd36196 | test/realpath/characterization/decideExitAttempt.test.ts: 14/14 | test/unit/exitEngine: 117/117 |
| 677bad9e, dc056583 | test/realpath/characterization/recordAttemptFromChain.test.ts: 9/9 | test/unit/exitEngine: 117/117 |

ESLint on the changed files reports the same findings as the base files, moved with their code: pollStrategy 3, attempts 13, attemptRecord 5. Nothing new.

## End-of-plan checks

- `npm run knip`: exit 0, no findings.
- `npm run check:cycles`: no dependency violations (293 modules, 1523 dependencies cruised).
- `npm run format:check`: all files use Prettier style.
- `node scripts/check-restructure-commit.ts --plan 27-31`: **6 commits judged, 0 failed** (3 split PASS, 3 break-up PASS).
- No test file changed (`git diff --name-only 74d8efcf HEAD -- test` is empty); the 7 D-38 invariant files are untouched.

## Decisions Made

- One break-up commit per function was enough to get under 120, each after a split commit that moved the module-level helpers the step reads verbatim (lesson 2). Without those moves, each step module would import its own caller, which is a cycle.
- `formatExitReason` (already exported, re-exported by exitEngine.ts) and the `ExitAttemptDecision` type moved into step modules and are re-exported by their old modules. The no-circular rule counts type-only imports, so a step returning the caller's type could not import it back.
- The re-check set `watchedExitAttempts` moved with `exitAttemptUnresolvedSince` because one doc comment describes both (NAC-3: the comment moves with its code). The doc comment above `intentLogFields`, which describes pollExitStrategy, stayed in pollStrategy.ts and now sits directly above pollExitStrategy.

## Deviations from Plan

**1. [Binding ruling D-39] No sell-lock token on the attempt steps**
- **Found during:** Task 2 (and Task 3)
- **Issue:** The plan's must_haves and Task 2 action say "SellLockHeld token on helpers that run inside the sell run". 27-MONEY-PATH.md rows 25 and 27 (D-39, approved) correct this: decideExitAttempt and recordAttemptFromChain run from the boot pass and the per-block re-check, never under the sell lock or the nonce lock.
- **Fix:** Fence only, as the binding ruling says: no token parameter, lookup, cast or throw.
- **Files modified:** src/exit/attempts.steps.ts, src/exit/attemptRecord.steps.ts
- **Commits:** 1bd36196, dc056583

**2. [Pre-existing red test, recorded] test/unit/timerBan.test.ts, 1 case**
- **Found during:** Task 1 (first run of its direct tests)
- **Issue:** The D-33-shape case reports `src/infra/providers/wsHealth.ts:72 ws.heartbeat ... starts retryOwed(s, gen), whose function has no in-flight guard`. It is red at the plan base 74d8efcf (confirmed in a temporary worktree under .claude/worktrees/, removed after). Cause: 27-26's `b7511cc8` moved `retryOwed` out of the WebSocket owner class, so its guard flag is now `s.retryingOwed` on a parameter, and the test's `guardFlag` recognizes only a local or a `this` field. The guard is intact (an early return on the flag, then set to true, cleared in a `finally`). It is a false positive in the test tool, not capital-relevant.
- **Fix:** None in this plan (no test edits). Recorded in deferred-items.md for the W4 gate. The timer ban's other 4 cases pass, and pollTick's guard is not reported.
- **Files modified:** .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

**Total deviations:** 1 ruling-driven change of plan wording, 1 pre-existing red test recorded. **Impact:** none on behavior. No capital issue found (no D-STOP-THE-LINE), no forbidden dependency edge, no D-13 finding.

## Issues Encountered

None beyond the pre-existing timer-ban red above.

## Known Stubs

None.

## Next Phase Readiness

The exit domain has no function over 120 code lines. The 4 remaining large functions are in src/execution/ (deliberateBuyBody, snipeNewV3Pool, snipeNewPair, decideIntent) for 27-32 and 27-33. The exit triage family runs at the W4 gate.

## Self-Check: PASSED

- FOUND: src/exit/pollStrategy.steps.ts, src/exit/attempts.steps.ts, src/exit/attemptRecord.steps.ts
- FOUND (ancestors of HEAD): f38b174f, 38f55597, 5694ead4, 1bd36196, 677bad9e, dc056583
- Acceptance: `check-sizes --functions` lists none of the three functions and no src/exit/ function.
