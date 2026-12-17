---
phase: 27-domain-restructure-runtime-seams
plan: 23
subsystem: concurrency
tags: [d-03, lock-tokens, nonce-lock, sell-lock, ac-15, ac-16, od-12, money-path, coverage, v8, d-39]
status: complete

requires:
  - phase: 27-22
    provides: "the W3 gate passed (domain layout in place; check-restructure-commit with the D-38 pinned exception)"
provides:
  - "NonceLockHeld and SellLockHeld branded tokens: withNonceLock passes op(token); tryAcquireSellLock returns SellLockHeld | null; the anti-rug hand-off gives the new holder SellLockHandoff.held"
  - "27-MONEY-PATH.md: the operator-approved AC-15 list (29 functions + ChainWsOwner), each helper's lock, per-function real-path branch coverage, and 23 AC16 lines with 31 approved not-reachable ids"
  - "D-39 in 27-CONTEXT.md: the AC-15 approval, operator's words verbatim"
affects: [27-24, 27-25, 27-26, 27-27, 27-28, 27-29, 27-30, 27-31, 27-32]

actuals:
  tokens: 35400
  tasks: 3
  commits: 3
plan_head_before: fee94001201ea9f0a74d245fd2bcc68911ca9d6e
plan_head_after: 33509f131353ede59f3352ed649979d40645ca3d

tech-stack:
  added: []
  patterns:
    - "Lock-as-type (D-03): a helper that must run under its caller's lock takes NonceLockHeld / SellLockHeld as a parameter; only the lock module makes one; no run-time check reads it"
    - "AC16 line: `AC16 <function> <file> <start>-<end> unreachable=<ids|none>`; an uncovered id is `<line>:<column>` of an uncovered v8 branch arm or unexecuted nested function inside the span"

key-files:
  created:
    - test/unit/infra/lockTokens.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md
  modified:
    - src/infra/concurrency/nonceAuthority.ts
    - src/infra/concurrency/exitManager.ts
    - src/exit/fullSell.ts
    - test/integration/exitMonitor.test.ts
    - test/realpath/triage/AUD-EXIT-008.test.ts
    - test/realpath/triage/AUD-EXIT-014.test.ts
    - test/realpath/triage/AUD-TX-002.test.ts
    - test/realpath/triage/fixtures/AUD-ANTIRUG-003-live.ts
    - test/unit/exitEngine/exitWorkerRealPath.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md

key-decisions:
  - "D-39 (AC-15; operator, 2026-12-17): the money-path list as committed in 451051af is approved unchanged: \"Approve all (Recommended)\". All four gray-zone functions (controlRoutes, dispatchAntiRugExit, scheduleConfirmBlocksGate, delegatesOnlyToImplementationSlot) are money-path; all 31 not-reachable ids are accepted; 460 reachable gaps go to 27-24"
  - "Lock attribution verified by reading differs from RESEARCH: decideExitAttempt and recordAttemptFromChain hold no lock; snipeNewPair and snipeNewV3Pool hold no lock (the nonce lock is taken inside submitBuyTx)"

patterns-established:
  - "Lock tokens: one plain `{ key } as XHeld` value made only inside nonceAuthority / exitManager; casts elsewhere and stored tokens are review findings (T-27-49)"

requirements-completed: [STRUCT-06]

coverage:
  - id: D1
    description: "Nonce and sell-lock tokens (D-03) in their own refactor commit: withNonceLock passes op(token), tryAcquireSellLock returns SellLockHeld | null, the hand-off gives the new holder its own token; a helper needing a token cannot be called without one"
    requirement: STRUCT-06
    verification:
      - kind: unit
        ref: "test/unit/infra/lockTokens.test.ts (8 tests, incl. @ts-expect-error lines under npm run typecheck)"
        status: pass
      - kind: unit
        ref: "npm run typecheck && npm run check:census (17 sites, locked 15, unlocked 2, floor 17)"
        status: pass
      - kind: integration
        ref: "test/unit/bot/buyNonceLock.test.ts, test/unit/exitEngine/sellNonceLock.test.ts, test/realpath/ordering/identity.test.ts, test/realpath/triage/AUD-TX-006.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "27-MONEY-PATH.md: 29 functions + ChainWsOwner with verdicts, helper locks, break-up plan, per-function real-path branch coverage and classified uncovered ids; 23 AC16 lines"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "Task 2 <verify> grep block (functions present, unreachable section, AC16 lines for the five largest)"
        status: pass
    human_judgment: true
    rationale: "AC-15 requires the operator's approval of the verdicts, locks and unreachable reasons; given as D-39 on 2026-12-17"
  - id: D3
    description: "The AC-15 approval recorded: D-39 in 27-CONTEXT.md, 27-MONEY-PATH.md status approved, AC16 lines unchanged"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "git show --stat 33509f13 (2 planning files; no AC16 line changed)"
        status: pass
    human_judgment: true
    rationale: "Records an operator decision; the verbatim answer is the evidence, not a test"

duration: ~27 min (14:03 to 14:30 UTC, across the AC-15 checkpoint; continuation agent for Task 3)
completed: 2026-12-17
---

# Phase 27 Plan 23: Lock tokens and the approved money-path list Summary

**Holding the nonce lock or a token's sell lock is now a compile-time value (`NonceLockHeld`, `SellLockHeld`). The operator approved the AC-15 money-path list (D-39) unchanged. It names the lock each helper needs and the measured real-path branch coverage of 23 money-path and gray functions, with 31 not-reachable branch points accepted and 460 reachable gaps left for 27-24.**

## Performance

- **Duration:** ~27 min (Tasks 1-2 by the first agent; Task 3 record and close-out by this continuation)
- **Started:** 2026-12-17T14:03:17Z
- **Completed:** 2026-12-17T14:30Z
- **Tasks:** 3 of 3
- **Files modified:** 13 (10 in the token commit, 1 for the list, 2 for the approval record)

## Accomplishments

- D-03 lock tokens landed as their own `refactor` commit, before any money-path break-up. `withNonceLock` now hands its op a `NonceLockHeld` whose key names the chain and wallet. The 20 existing callers are unchanged, because a zero-argument op still compiles. `tryAcquireSellLock` returns `SellLockHeld | null`, and its two `if (!tryAcquireSellLock(...))` callers keep working. `executeFullSell` keeps the token and passes it to `fullSellLocked`. The anti-rug hand-off gives the new holder its own token (`SellLockHandoff.held`). No run-time check or throw was added. nonceAuthority keeps its module identity, and the census stays at 17 sites (15 locked, 2 unlocked, floor 17).
- 27-MONEY-PATH.md covers all 29 functions over 120 code lines plus the ChainWsOwner class. The verdicts are 19 money-path, 4 gray-zone (approved as money-path) and 6 not money-path. Each row names its lock (nonce token, sell-lock token, both, or fence only, all checked by reading the code) and the plan that breaks it up.
- One coverage run of the real-path suite: 303 files and 1,069 tests, all passed. It produced 491 uncovered ids inside the 23 money-path and gray spans. 31 are classified as not reachable by the harness, in groups U1 to U6, each with a reason. 460 are reachable gaps (372 in money-path functions, 88 in gray ones), each with a 27-24 scenario.
- The operator approved the list unchanged (D-39). 27-24's AC-16 check compares against the AC16 lines as of commit `33509f13`.

## Coverage of each money-path and gray function (real-path suite, v8, one run)

| Function | File:span | Branches covered | Nested fns run | Uncovered ids | Approved unreachable |
|---|---|---|---|---|---|
| fullSellLocked | src/exit/fullSell.ts:318-1353 | 233/290 (80%) | 24/24 | 52 | 6 |
| settleUnderLock | src/submission/txSettle.ts:147-873 | 216/268 (81%) | 41/47 | 53 | 3 |
| submitWithReconciliation | src/submission/mev/reconciliation.ts:106-737 | 147/184 (80%) | 9/10 | 36 | 0 |
| deliberateBuyBody | src/execution/deliberateBuy.ts:37-656 | 63/107 (59%) | 10/11 | 43 | 2 |
| executePartialSell | src/exit/partialSell.ts:55-559 | 82/136 (60%) | 17/18 | 50 | 1 |
| FlashbotsMevStrategy.sendTransaction | src/submission/mev/flashbots.ts:75-615 | 87/117 (74%) | 12/12 | 26 | 1 |
| snipeNewV3Pool | src/execution/snipeV3.ts:79-508 | 33/45 (73%) | 2/2 | 12 | 0 |
| executePublicFallbackSell | src/exit/publicFallbackV2.ts:35-334 | 22/32 (69%) | 8/15 | 16 | 1 |
| snipeNewPair | src/execution/snipeV2.ts:57-472 | 32/38 (84%) | 2/2 | 6 | 0 |
| executePublicFallbackSellV3 | src/exit/publicFallbackV3.ts:33-271 | 12/31 (39%) | 7/15 | 21 | 1 |
| PassthroughMevStrategy.sendTransaction | src/submission/mev/passthrough.ts:74-394 | 71/89 (80%) | 6/7 | 15 | 2 |
| BloxrouteMevStrategy.sendTransaction | src/submission/mev/bloxroute.ts:94-402 | 40/61 (66%) | 8/8 | 18 | 1 |
| signAndSubmit | src/submission/mev/flashbots.ts:271-599 | 47/70 (67%) | 5/5 | 19 | 0 |
| decideIntent | src/execution/intents.ts:35-220 | 44/56 (79%) | 4/4 | 12 | 1 |
| controlRoutes (gray) | src/api/routes/controls.ts:89-319 | 18/32 (56%) | 10/10 | 14 | 4 |
| pollExitStrategy | src/exit/pollStrategy.ts:189-405 | 51/57 (89%) | 1/1 | 6 | 0 |
| signAndSettle | src/submission/mev/passthrough.ts:160-377 | 45/56 (80%) | 3/3 | 9 | 1 |
| scheduleConfirmBlocksGate (gray) | src/anti-rug/signals/confirmGate.ts:40-200 | 26/37 (70%) | 4/4 | 11 | 2 |
| BloxrouteMevStrategy.settleOpenNonce | src/submission/mev/bloxroute.ts:423-567 | 22/38 (58%) | 8/10 | 15 | 4 |
| decideExitAttempt | src/exit/attempts.ts:90-250 | 61/71 (86%) | 12/12 | 10 | 1 |
| delegatesOnlyToImplementationSlot (gray) | src/safety/honeypot/proxyProof.ts:167-303 | 86/149 (58%) | 4/4 | 59 | 0 |
| recordAttemptFromChain | src/exit/attemptRecord.ts:61-199 | 45/50 (90%) | 3/3 | 5 | 0 |
| dispatchAntiRugExit (gray) | src/anti-rug/exitTrigger.ts:205-394 | 20/29 (69%) | 2/4 | 11 | 1 |

Spans nest: signAndSubmit lies inside FlashbotsMevStrategy.sendTransaction, and signAndSettle inside PassthroughMevStrategy.sendTransaction, so an id inside a nested span is listed under both (for example `242:12`). Raw output from the run: `C:/Users/jackc/AppData/Local/Temp/claude/s/711565351850/scratchpad/27-23-cov-summary.txt`; every uncovered id: `.../27-23-cov-ids.txt`; coverage-final.json: `.../27-23-cov/`. The ids and their classifications are also in 27-MONEY-PATH.md, which is the durable copy.

The 31 not-reachable ids by group: 14 fallback text for a non-Error throw (U1), 7 defaults the types rule out (U2), 3 wallet-with-no-provider checks (U3), 5 states already excluded earlier in the same code (U4), 1 settle with no logger (U5), and 1 router answer that is not an array (U6).

## Task Commits

1. **Task 1: Nonce and sell-lock tokens (D-03)** - `2404abd2` (refactor)
2. **Task 2: The money-path list with lock, coverage and unreachable branches** - `451051af` (docs)
3. **Task 3: AC-15 checkpoint, the approval recorded (D-39)** - `33509f13` (docs)

**Plan metadata:** in the docs(27-23) close-out commit that follows this SUMMARY.

## Files Created/Modified

- `src/infra/concurrency/nonceAuthority.ts`: the `NonceLockHeld` brand; `withNonceLock` passes `op(token)`
- `src/infra/concurrency/exitManager.ts`: the `SellLockHeld` brand; `tryAcquireSellLock` returns `SellLockHeld | null`; `SellLockHandoff.held`
- `src/exit/fullSell.ts`: `executeFullSell` keeps the sell-lock token and passes it to `fullSellLocked`; the anti-rug hand-off passes `h.held`
- `test/unit/infra/lockTokens.test.ts`: 8 type and run-time checks of both tokens, including the hand-off
- `test/integration/exitMonitor.test.ts` (14 lines), 3 real-path triage tests, 1 fixture and `exitWorkerRealPath.test.ts` (1 line each): `toBe(true)` on the sell-lock result became `!== null`. It is the same check, and none of these is an invariant file
- `.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md`: the approved AC-15 list (860 lines)
- `.planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md`: D-39

## Decisions Made

- **D-39 (AC-15; operator, 2026-12-17).** The orchestrator presented the checkpoint in plain language, with the cost of AC-16 stated: about 460 branch points to test in 27-24, likely several hours of agent work. Operator's answer, verbatim: "Approve all (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's. Applied: no AC16 line was deleted (all four gray functions are money-path), and no id was removed from `unreachable=` (all 31 accepted). The status line now reads approved.
- Lock attribution, read from the code, corrected RESEARCH's [ASSUMED] column. `decideExitAttempt` and `recordAttemptFromChain` hold no lock. `snipeNewPair` and `snipeNewV3Pool` hold no lock either, because the nonce lock is taken inside `submitBuyTx`.

## TDD and tracer evidence (Task 1)

- RED: 5 of the 8 new lockTokens tests failed before the change, because the lock gave back no token (`TypeError: Cannot read properties of undefined (reading 'key')` and similar). Log: `C:/Users/jackc/AppData/Local/Temp/claude/s/711565351850/scratchpad/27-23-red.txt`.
- One intermediate failure was diagnosed. In a pre-commit run (09:06), the hand-off test failed at its last line (`expect(tryAcquireSellLock('eth', TOKEN)).not.toBeNull()`). The cause is that the hand-off's lock release runs after the dispatch result resolves, so re-taking the lock in the same tick still found it held. That timing is the existing behavior. The test now waits with `vi.waitFor`; product code was not changed for it.
- GREEN and the tracer gate, after the commit (09:08): the plan's `<verify>` ran end to end with exit 0. That covered typecheck (TypeScript 7 and tsc6) and the census (17 sites, locked 15, unlocked 2, 0 problems). The unit tests passed (lockTokens, buyNonceLock and sellNonceLock: 3 files, 14 tests), and so did the real-path tests (identity and AUD-TX-006: 2 files, 9 tests). Earlier runs of the token code also passed: the integration exitMonitor test (22 tests) and 9 real-path files (85 tests).
- `git grep -n "registerSingleton('nonceAuthority'" -- src` still names `src/infra/concurrency/nonceAuthority.ts`.

## Deviations from Plan

None in what was built. Two notes on the plan text:

- Task 1's acceptance criterion says the token commit touches only "the two lock modules, the sell-lock callers' token capture and the new test". The commit also changes assertion syntax in 5 test files and 1 fixture (`toBe(true)` became `!== null` on the sell-lock result, the same check), because the return type changed from boolean to token-or-null. None of them is an AC-47 invariant file, and `check-restructure-commit --plan 27-23` passes.
- The previous agent's note gave this as "6 test lines in 4 test files and one fixture". The commit shows that `test/integration/exitMonitor.test.ts` accounts for 14 of those changed lines. The SUMMARY records the counts from the commit.

**Total deviations:** 0 auto-fixed. **Impact on plan:** none.

## Issues Encountered

- The pre-commit hand-off test failure above, a test timing issue that was diagnosed and fixed in the test before the commit.

## Checks before this SUMMARY

- `node scripts/check-restructure-commit.ts --plan 27-23`: 3 commits judged, 0 failed
- `npm run check:commits`: RESULT PASS (2,210 commits judged, 0 violations)
- `npm run format:check`: all matched files use Prettier style

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- 27-24 can start. It writes real-path tests for the 460 reachable gaps (372 money-path, 88 gray) and appends ` pins=<test files>` to each AC16 line. Its AC-16 check compares against the AC16 lines of `33509f13`.
- Money-path break-ups (27-26 gray and ChainWsOwner, 27-27 to 27-32) have the AC-15 approval they need. Each extracted helper that must run under a lock takes `NonceLockHeld` / `SellLockHeld` (D-03). Code review checks for forged casts and stored tokens (T-27-49).

## Self-Check: PASSED

- FOUND: test/unit/infra/lockTokens.test.ts, 27-MONEY-PATH.md, 27-23-SUMMARY.md
- FOUND: 2404abd2, 451051af, 33509f13 (all ancestors of HEAD)
- 23 AC16 lines; 0 AC16 lines changed between 451051af and 33509f13

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
