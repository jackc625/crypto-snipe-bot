---
phase: 28-lint-zero-real-path-test-quality
plan: 39
subsystem: testing
tags: [eslint, noUncheckedIndexedAccess, must, realpath, harness, fake-ban]
status: complete

requires:
  - phase: 28-38
    provides: triage at lint zero; PENDING map of 24 entries owned by 28-39..28-41
provides:
  - every test/realpath file outside triage/ at ESLint zero (cond rule aside), index-clean, no stand-in cast
  - 11 PENDING entries removed (24 -> 13); none names a test/realpath file
  - promise-site rows 32-36 done
affects: [28-40, 28-41, 28-43, 28-45]

actuals:
  tokens: 151000
  tasks: 3
  commits: 3
plan_head_before: 36bd11a948c4fff11d3368bdb005ac6f66d45064
plan_head_after: b2ed99b2c1ff583ef3eae1ddb8315e34cf112106

tech-stack:
  added: []
  patterns:
    - "must(value, '<what>') for every non-null assertion and every index read the flag reports (declaration initializer wrapped when the flagged name is a const)"
    - "a method passed as a value (done, settle) declared as an arrow-typed field, so the reference is safe and keeps its identity"
    - "a value of any type printed in a template goes through String() (same text); String() on a declared string dropped"
    - "a real ws WebSocket built as ws's server builds one (new WebSocket(null, undefined, options)) where a child needs a dashboard client"

key-files:
  created: []
  modified:
    - test/realpath/harness/{capture,dbWriteLock,loopback,serializer,sentinelWalletMutex,telegram,world}.ts
    - test/realpath/scenarios/*.test.ts (4)
    - test/realpath/characterization/*.test.ts (20)
    - test/realpath/ordering, operator, env, fixtures, migrations (15 files)
    - test/realpath/*.ts (31 top-level files)
    - scripts/check-realpath-mocks.ts (PENDING entries removed only)
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PROMISE-SITES.md

key-decisions:
  - "Proof text kept byte-identical: the one non-null assertion inside a fixedBug actual (ordering/boot.test.ts, AUD-BUY-038) keeps its `!` under a disable naming the rule and PROTOCOL.md section 10; check.ts --stage phase24 --through-wave D passes"
  - "globalRejectionChild's dashboard client is a real ws WebSocket (server-side form, no connection) whose send prints the BROADCAST line synchronously, so a broadcast made just before process.exit is still read"
  - "buyKillChild's forwarded axios answer is an AxiosResponse literal (the shape axios' adapters return), not a never cast"
  - "harnessAlertFail/Hold use a real eth scenario's ChainContext instead of a hand-built context"

duration: ~37 min
completed: 2026-12-22
---

# Phase 28 Plan 39: real-path files outside triage lint, index and cast clean-up Summary

Every test/realpath file outside triage/ (harness, scenarios, characterization, ordering, operator, env, fixtures, migrations and the top-level files) now reports no ESLint problem with no-unnecessary-condition off, has no non-null assertion (one proof-text exception), no index error under `--noUncheckedIndexedAccess` and no stand-in cast; PENDING holds no test/realpath entry.

## Counts (plan files, cond rule off)

- ESLint: 688 -> 0 (top-level 394, characterization 144, scenarios 73, fixtures 19, operator 15, harness 14, ordering 13, env 8, migrations 8).
- Index errors under the flag: 699 -> 0 (top-level 288, characterization 295, migrations 42, scenarios 32, operator 15, ordering 13, harness 8, env 3, fixtures 3).
- Stand-in casts: 14 sites in 11 files -> 0. PENDING: 24 -> 13 entries (the 13 left are test/helpers, test/integration and test/unit, owned by 28-40/28-41).
- modules/ and wiring/ were already clean (0 ESLint, 0 index errors); unchanged.
- Suppressions added (outside src/, each names its rule and reason): 1 proof-text `no-non-null-assertion` (ordering/boot.test.ts, fixedBug AUD-BUY-038 actual); 14 `no-base-to-string` on values of any type printed as text (7 log fields, 5 forwarded answer/request fields, a SQLite column, a registered Telegram builder); 1 `no-misused-spread` (AxiosHeaders' own properties copied); 1 `unbound-method` (process.stderr.write stored only to be put back); 1 `prefer-const` (globalRejection's `held`, read by the hold's after() callback); 1 `no-extraneous-class` (harness.test's deliberately empty NotTheEthersWs).

## Tasks

| Task | Commit | Files |
|------|--------|-------|
| 1 harness and scenarios (tracer) | 2fc1783f | 7 harness, 4 scenario files, PENDING (world.ts), FAKES-LIST |
| 2 characterization, ordering, operator, env, fixtures, migrations | a0b0321e | 35 files, PENDING (6), FAKES-LIST, PROMISE-SITES rows 32, 35 |
| 3 top-level files; modules/ and wiring/ confirmed clean | b2ed99b2 | 31 files, PENDING (4), FAKES-LIST, PROMISE-SITES rows 33, 34, 36 |

## Casts removed

world.ts and seededDashboard.serve.ts: the fake-timer list typed as vitest's `FakeTimersConfig['toFake']`. deliberateBuyBody RUG, buyClaim's emitLogs literal, seededDashboard's two API callbacks and envMatrix's exit spy: casts dropped, the values already had the parameter types. boot.test.ts and buyIntentKillPoints: the exit spy returns `undefined as never` (28-37's pattern). envMatrix: the env proxy's get/has traps are named functions passed to the read recorder as themselves (their identity is what Error.captureStackTrace cuts at). buyKillChild: an AxiosResponse literal. globalRejectionChild: a real ws WebSocket. harnessAlertFail/Hold: a real scenario's ChainContext. Rows in 28-FAKES-LIST.md.

## Verification (each run once, after the last edit to the files it covers)

- Task 1: `vitest run --project realpath harness test/realpath/scenarios` 16 files / 142 tests passed (the scenario files compare their recordings on each run).
- Task 2: `vitest run --project realpath test/realpath/characterization test/realpath/ordering test/realpath/env test/realpath/migrations` 25 files / 474 tests passed. operator/ is operator-run (no test); the fixtures' tests are top-level and ran in Task 3.
- Task 3: every changed top-level test file (30 files, including the ones that spawn the Task 2 fixtures: buyIntentKillPoints, buyShutdownDrain, exitAttemptKillPoints, globalRejection, harnessRestart) 274 tests passed.
- ESLint (cond off, --max-warnings=0) over test/realpath and scripts/check-realpath-mocks.ts: 0. `npm run typecheck`: exit 0 at each commit.
- Flag typecheck: 0 errors under test/realpath outside triage/ (the 4 left are the triage proof lines 28-41 owns, deviation 3).
- `npm run check:realpath-mocks`: 0 violations, 58 more in 13 PENDING files, 0 stale entries.
- `check.ts --stage phase24 --through-wave D`: RESULT PASS fail=0 (proof hashes unchanged).

## Deviations from Plan

**1. [Rule 1 - Bug] Codemod and autofix output fixed by hand**
- A `must()` wrap that looped on an object literal argument (fixtures/wsSubscribeChild.ts `provider.on({...})`): restored and the three argv values read through must() instead.
- A cast-removal regex that spanned two createScenario calls in executePartialSell.test.ts: both calls fixed by hand before any run; later removals used a balanced-paren scan.
- nonceLock.test.ts: `must(scope)` on a closure-set `let` that tsc narrows to null, read through `scopeNow()` (28-38's pattern).
- ESLint's no-meaningless-void-operator fix left `bound;` in globalRejectionChild; the unused timer binding removed (the timer call stays). Its no-confusing-void-expression fix turned two `tick` arrows into ternary statements; rewritten as if/else.

**2. Type changes made to keep values the same**
- serializer.ts reads an error-like `name`/`message` as unknown through `textOf()` instead of dropping `String()` (an `[object Error]`-tagged object can carry any value there; the recording text is unchanged).
- The four strategy characterization files' `Run` no longer carries a type parameter: `value()` is `unknown` because a rejection can be any value (the rejection callbacks now take unknown); their unused `PrivateSell` aliases were removed.
- capture.ts `close` and shutdownTimers.test.ts `close` are bound to their connection and called with no `this` (they were only ever called on that connection).

**3. Plan verify text vs the owned triage lines.** Task 3's flagged-tsc check counts every `test/realpath/` line, which includes 4 triage index errors (AUD-ANTIRUG-001:161, AUD-ANTIRUG-005:103, AUD-BUY-030:311, AUD-BUY-057:55). These are the proof lines 28-41 owns (orchestrator note); they were left untouched. The count outside triage/ is 0.

**4. Tracer gate:** Task 1's verify ran once after its last edit and passed; not run a second time (CLAUDE.md).

**5. Dead code removed by no-unused-vars:** unused bindings of calls kept as calls (nonceLock `taker`, `other`, `lender` x2, `routine`, `inel`, `second`; pollExitStrategy `sc`), the `type Scenario` import in factoryRescan, `ExitBudgetModule` in exitTakeoverBackstop, deliberateHeld's unused `_t` parameter, migrations' destructure-omits replaced by `withoutTable()`, a stale `no-require-imports` disable in harness.test.ts.

No gate script changed beyond removing PENDING entries. No src/ change. No new test case (the promise-site `.catch` records and asserts no rejection, as 28-37 did). No new register finding.

## Known Stubs

None.

## Self-Check: PASSED

- Commits 2fc1783f, a0b0321e, b2ed99b2 are ancestors of HEAD.
- scripts/check-realpath-mocks.ts holds no PENDING entry under test/realpath.
