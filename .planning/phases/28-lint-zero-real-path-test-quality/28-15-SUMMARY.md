---
phase: 28-lint-zero-real-path-test-quality
plan: 15
subsystem: testing
tags: [real-path, exit-engine, vitest, TEST-06, TEST-07, D-07, D-09]
status: complete

requires:
  - phase: 28-lint-zero-real-path-test-quality
    provides: "28-14 fake-ban gate with its PENDING map, the D-10 cast rule and test/helpers/must.ts"
provides:
  - "test/realpath/modules/exit/: exitEngineZeroBalance, exitEngineSell, exitWorker (merged), pollTelemetry, partialSellDecoupled on the real path (19 cases)"
  - "test/unit/exitEngine.test.ts with every fake removed (35 pure-logic cases, real modules)"
  - "The rewrite pattern for 28-16..28-30: armed held position, node reads and holds for faults, rows and ops as the observable"
affects: [28-16, 28-17, 28-34]

actuals:
  tokens: 45000
  tasks: 3
  commits: 6
plan_head_before: 2629ddba968598a8c9199967a634be95727236bf
plan_head_after: c21dc325d85381186cbf01634fba7ff1e925347f

tech-stack:
  added: []
  patterns:
    - "Queue order on the real executor: exits of tokens the wallet holds none of, ordered by the node's balance-read log; a held read keeps one in flight"
    - "Cycle length on the fake clock: a held price quote released after a set time (performance.now is faked by the harness)"
    - "Row values checked against the node's own receipt (WETH Withdrawal log, gasUsed x effectiveGasPrice, block)"

key-files:
  created:
    - test/realpath/modules/exit/exitEngineZeroBalance.test.ts
    - test/realpath/modules/exit/exitEngineSell.test.ts
    - test/realpath/modules/exit/exitWorker.test.ts
    - test/realpath/modules/exit/pollTelemetry.test.ts
    - test/realpath/modules/exit/partialSellDecoupled.test.ts
  modified:
    - test/unit/exitEngine.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
  deleted:
    - test/unit/exitEngineZeroBalance.test.ts
    - test/unit/exitEngineSell.test.ts
    - test/unit/exitEngine/exitWorker.test.ts
    - test/unit/exitEngine/exitWorkerRealPath.test.ts
    - test/unit/exitEngine/pollTelemetry.test.ts
    - test/unit/exitEngine/partialSellDecoupled.test.ts

key-decisions:
  - "test/unit/exitEngine.test.ts stays in the unit suite with its fakes removed: all 35 cases test pure functions, and D-07 (operator) keeps pure-logic tests in their folder"
  - "exitWorker and exitWorkerRealPath merged into test/realpath/modules/exit/exitWorker.test.ts; the old single-level-locking case merged into the CR-01 case"

duration: 25min
completed: 2026-12-22
---

# Phase 28 Plan 15: Exit engine core on the real path Summary

**The seven exit-engine unit files no longer fake anything: 54 cases rewritten (19 on the real path under test/realpath/modules/exit/, 35 pure-logic cases kept in the unit suite on the real modules), 9 deleted as covered or merged, seven PENDING entries gone (132 to 125).**

## What was done

- **exitEngineZeroBalance (tracer):** one case rewritten. A held position's balance answers 0 through `sc.node.setRead`, and the real executeFullSell clears the token's exit monitor: `hasExitMonitorTimer` goes from true to false, and no exit quote reaches the node in the next minute. Six cases are covered by fullSellLocked "pins 509:8" and flashbots-v2-trailing.
- **exitEngine.test.ts:** 35 cases stay in place. The mocks of the database, the exit manager, the tx manager, the settings validation, the logger and the notifier are gone. The env goes through `vi.stubEnv`, and index reads go through `must()`.
- **exitEngineSell:** three cases rewritten: a landed private sell, a close that sends no new transaction (nulls) and a landed partial sell. Each row's amount out, gas cost and block are checked against the node's receipt. Two cases are covered: one by flashbots-v2-stop-loss, the other by the rewritten partial case.
- **exitWorker + exitWorkerRealPath:** merged into one file with five cases: serial drain, a late anti-rug dequeued first, the per-position lock and release, a CR-01 exit through the worker, and a direct anti-rug exit that acquires the sell lock after the worker settles. In the CR-01 case the worker exit approves and sells under the real wallet lock, then frees both locks. All of them use the real executor and the real nonce lock.
- **pollTelemetry:** eight cases rewritten. They check the cycle schema, overruns at 4.5 s and 6 s, the `overruns` spelling, and telemetry from the started monitor. A stop-loss trigger is enqueued, the interval stays armed, and the cycle stays fast while the worker's signed sell is unmined.
- **partialSellDecoupled:** two cases rewritten. A partial sell still waiting for inclusion leaves the triggering cycle with overruns false, and the interval stays armed.

Case accounting (28-PRUNE-LIST.md): 63 = 54 rewritten + 9 deleted rows. Tally: unit 1335 to 1307 (28 left the suite), realpath 1263 to 1282 (19 added).

## Deviations from Plan

1. **[D-07 ruling over plan text] exitEngine.test.ts not moved.** The plan named `test/realpath/modules/exit/exitEngine.test.ts` (artifact, `createScenario` key link), and Task 2's verify says `test ! -e test/unit/exitEngine.test.ts`. All 35 cases are pure functions (target parsing, urgency, trailing math, tiers, the volatility tracker, state serialization), and the operator's D-07 keeps pure-logic tests in their folder with the fakes removed. So the file stays and that verify line is intentionally not met. The FAKES-LIST row says "rewritten in place".
2. **Worker queue cases use empty tokens.** Serial order, priority and the per-position lock are observed by enqueuing exits of tokens the wallet holds none of. The real executeFullSell reads each balance and closes it without signing, and the node's call log shows the order. This avoids launching three held positions; the executor and the locks are all real.
3. **Mock-forced durations.** The old pollTelemetry and partialSellDecoupled cases forced `performance.now()`: durationMs was exactly 50, 4999, 6000, 20 or 10. On the real path the harness fakes the clock, so a held quote sets the cycle length. The asserts are now `>= 50` and `< budget`, `[4500, 5000]` with false, `> 5000` with true, and `< budget` with false. The verdicts (overruns true or false, schema) are unchanged.
4. **Partial sell decode.** The partial sell logs no `exit.receipt.decoded` op; full sells do. The old check that decodeReceipt was called is replaced by the row carrying the receipt's own amount out, gas cost and block.
5. **A duplicate covered by a new test.** exitEngineSell's "Phase 10 partial-sell" case duplicated its own partial case. It is logged as covered by that case's rewrite.

No assertion was weakened to pass, and no rewritten test failed on the real code.

## Findings

None. No S0-S4 found. No `src/` code changed.

## Checks run

Per commit: the new or rewritten file (each once), `npm run typecheck`, `npm run check:realpath-mocks` (0 violations, 0 stale, 125 PENDING after) and ESLint on the changed files with `no-unnecessary-condition` off (clean). Three re-runs were of edited cases only (the ZeroBalance case after adding the poll precondition, the partial case after dropping a check for an op that does not exist, pollTelemetry Test 2 after a tidy). The `--noUncheckedIndexedAccess` typecheck ran once: 0 errors in test/realpath/modules/exit/ and in test/unit/exitEngine.test.ts. No full suite run (W2, 28-34).

## Notes for later plans

- `.planning/phases/28-lint-zero-real-path-test-quality/gate/W1-ALLOWED-FAILURES.txt` still lists the six deleted files (exitWorker, exitWorkerRealPath, partialSellDecoupled, pollTelemetry, exitEngineSell, exitEngineZeroBalance). The W2 gate (28-34) should drop them.
- `scripts/check-realpath-mocks.ts` changed only by removing seven PENDING entries.

## Self-Check: PASSED

- The five new realpath files and test/unit/exitEngine.test.ts exist, and the six deleted files are absent.
- Commits feaad399, 6814a360, 403c8234, ec535612, af87462a and c21dc325 are on HEAD.
