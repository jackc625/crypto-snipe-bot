---
phase: 28-lint-zero-real-path-test-quality
plan: 52
subsystem: testing
tags: [coverage, realpath, buy, exit, TEST-10]
status: complete
requires: [28-50, 28-51]
provides:
  - 101 real-path cases for the uncovered buy and exit branch arms
  - buy at 99.64% and exit at 99.63% of branches, approved unreachable arms left out (AC-35)
  - findings AUD-EXIT-055, AUD-EXIT-056, AUD-EXIT-057 (S3) and AUD-BUY-073 (S4), each with a knownBug test
affects: [28-53, 28-55, 29]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - test/realpath/modules/buy/buyWorld.ts
    - test/realpath/modules/buy/ (buyRecord, buyReorg, buyShutdown, closedBeforeRow, intentRecovery, deliberateStep, deliberateOutcome, snipeInLock .test.ts)
    - test/realpath/modules/exit/exitWorld.ts
    - test/realpath/modules/exit/ (recordedSaleFinality, exitAttemptRecord, exitMonitorGaps, nonClosingExit, reorgedSell, publicExitSettle, fullSellEntry .test.ts)
    - test/realpath/triage/ (AUD-EXIT-055, AUD-EXIT-056, AUD-EXIT-057, AUD-BUY-073 .test.ts)
    - test/realpath/triage/fixtures/AUD-EXIT-055-recorded-sale.ts
    - .planning/audit/findings/ (the same four ids)
  modified:
    - test/realpath/harness/chain.ts
    - test/realpath/characterization/decideExitAttempt.test.ts
    - test/realpath/modules/exit/exitWorker.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-COVERAGE.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
key-decisions:
  - "28-52: 8 of the 179 reachable buy and exit rows cannot be run by any real path; they are marked not reached with the reason in 28-COVERAGE.md and wait for the operator, not added to the approved list"
  - "28-52: the suspected S3 of 28-50 is confirmed and registered as AUD-EXIT-057 (owner phase 29)"
requirements-completed: []
coverage:
  - id: D1
    description: "Buy and exit are each at or above 90% of branches, unrounded, approved unreachable arms left out (AC-35)"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "node scripts/check-coverage-floors.ts on the merged report: buy 828/831 99.6390%, exit 1352/1357 99.6315%"
        status: pass
    human_judgment: false
  - id: D2
    description: "171 of the 179 reachable buy and exit rows have a real-path test that asserts what the code does there; each row in 28-COVERAGE.md names it"
    requirement: TEST-10
    verification:
      - kind: integration
        ref: "test/realpath/modules/buy, test/realpath/modules/exit, test/realpath/characterization/decideExitAttempt.test.ts, test/realpath/triage/AUD-EXIT-055 to -057 and AUD-BUY-073"
        status: pass
    human_judgment: true
    rationale: "8 rows are not reached; the operator decides whether they join the approved unreachable list"
actuals:
  tokens: 77000
  tasks: 3
  commits: 19
  plan_head_before: ee7d39ebf5600cb5e05bba68af4e4d86b27ae555
  plan_head_after: e7dfdd56f3da00efd81e516b01697151f98250f9
commits: 19
plan_head_before: ee7d39ebf5600cb5e05bba68af4e4d86b27ae555
plan_head_after: e7dfdd56f3da00efd81e516b01697151f98250f9
completed: 2026-12-22
---

# Phase 28 Plan 52: Buy and exit coverage gaps Summary

**101 real-path cases close 171 of the 179 reachable buy and exit rows. Buy is at 99.64% and exit at 99.63% of branches. Four bugs were found and registered, none S0 or S1. No file under `src/` changed.**

## Result of the one merged run

| Area | Covered / arms | Percent | Rows closed |
|---|---:|---:|---:|
| buy | 828 / 831 | 99.6390% | 104 of 107 |
| exit | 1352 / 1357 | 99.6315% | 67 of 72 |

- The floors script exits 1 for anti-rug only (85.9544%), which is 28-53's work. Nonce is at 91.6955% and submission at 95.9184%.
- The merge exits 1 for the two timed-out cases in `unit.json` that 28-COVERAGE.md describes. All other cases pass.
- No approved arm turned out to be covered, so `scripts/coverage-unreachable.json` is unchanged.

## What was done

- **Task 1, 57e6ed11:** the first exit gap, a recorded sale that a reorg moves to another block.
- **Task 2, 38a40420 to 7e2d26aa and 3e1193dc:** the other exit rows (43 cases in all).
- **Task 3, c01f2387 to a25985a8:** the buy rows (58 cases), then the merged run and the row marks in 28-COVERAGE.md (e7dfdd56).

## Findings

| Id | Grade | What happens |
|---|---|---|
| AUD-EXIT-055 | S3 | A sale recorded from the chain is reorged out: its row is deleted while it can still land. A final sale can be reported as removed. |
| AUD-EXIT-056 | S3 | One failed read just after a sale was recorded ends its finality check. If that sale is then reorged out, the held position stays marked sold and unmonitored. |
| AUD-EXIT-057 | S3 | The suspicion from 28-50, confirmed. An exit that runs while its position gets its trades row keeps the old identity: a failed exit starts a second price poll and is counted nowhere, and a sold one leaves the trade pending. |
| AUD-BUY-073 | S4 | A position held in memory stays monitored after a reorg took its buy out for good. |

All four are confirmed, owned by phase 29, and have knownBug tests that assert the correct behavior.

## Rows not reached (operator item)

These stay counted as uncovered. They are not on the approved list.

| Row | Why no real path runs it |
|---|---|
| `buyRecord.ts:36` | ethers fills a missing gas price with 0n, so the type check never fails. The buy's gas would be recorded as 0, the cause AUD-TX-077 names for the receipt decoder only. |
| `deliberateConfirm.ts:372` | A preemption without the takeover mark ends inside `executeDeliberateBuy` as null (`deliberateBuy.ts:124-126`). |
| `intentArm.ts:284`, `positionMemory.ts:331` | The monitor state always exists by then: the reads in `startExitMonitor` are caught, and no row is written before it returned (`intentArm.ts:277`). |
| `attemptRecorder.ts:157` | Both callers test the id first (`fullSell.ts:378`, `partialSell.ts:107`). |
| `fullSell.ts:231` | The release checks the same signal in the step that queues the handoff (`exitManager.ts:119`), and an abort comes only from a timer. |
| `pricing.ts:69` | ethers throws for an index past the end before this check. |
| `worker.ts:210` | `enqueue` starts the loop only when it is not running, and the loop clears the flag before it restarts itself. |

## Deviations from Plan

1. **[Rule 3 - Blocking] Harness addition.** `FakeNode.hideTransaction` in `test/realpath/harness/chain.ts` makes the node answer null for a transaction it has. It only adds a method. Commit 57e6ed11.
2. **Coverage blobs came from the per-commit runs**, not from one extra run of all new files. The merge and the floors check ran once.
3. **Rows not reached:** 8, listed above, instead of a test for every reachable row.
4. **28-COVERAGE.md was marked in one commit at the end**, not row by row in each test commit.
5. **One file ran more than the rule allows for one case:** the deliberate-buy case that hung was stopped and run alone to find the cause (the test sent a raw transaction through the node's public entry, which the test itself held).

## Checks run

- Each new or changed test file: passing in its last run.
- `npm run typecheck`, ESLint and `check:realpath-mocks`: 0 problems on the committed files.
- `check.ts --stage triage`: PASS after each registration.
- `knip`: none of this plan's exports are listed.
- Not run here: any full suite, `check:type-coverage`, `check:sizes` and `check:smoke`. They belong to the wave gate.

## Note for the count of cases (AC-26, AC-27)

The tally in 28-PRUNE-LIST.md now says 1670 real-path cases. The 28-50 run alone counted 1749, against a tally of 1569 at that time, and 1280 unit cases against 985. This plan added its own 101 only and did not look for the cause.

## Known Stubs

None.

## Self-Check: PASSED

Every file named above exists, and the 19 commits are ancestors of HEAD.
