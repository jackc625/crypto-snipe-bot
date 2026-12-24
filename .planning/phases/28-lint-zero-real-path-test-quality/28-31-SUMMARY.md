---
phase: 28-lint-zero-real-path-test-quality
plan: 31
subsystem: testing
tags: [realpath-harness, rails, onTestFinished, fake-timers, legacy-fees, loadEnvFile, lint, noUncheckedIndexedAccess]
status: complete
requires:
  - phase: 28-30
    provides: the gate's PENDING map at 48 entries; test/helpers/must.ts
provides:
  - the real-path teardown registered with onTestFinished (setup.ts), createScenario refusing while an earlier test's scenario is registered
  - stepping helpers (stepUntil, stepUntilTrue, stepFor, expectStillPending) that throw once their test has ended (world.ts stepClock, harnessState().testGeneration)
  - restartGraph and stopGraphParts keeping the fake clock (world.ts clearFakeTimersKeepingClock)
  - FakeNode refusing eth_subscribe on a detached connection; FakeNode.legacyFees; fireNewPair/fireNewPool launching on a legacy-fee node
  - test/rails/core.cjs railLoadEnvFile, the process.loadEnvFile wrapper
  - setup.ts, world.ts and chain.ts ESLint-clean (no-unnecessary-condition off) and index-clean
  - AUD-TESTI-028, -029, -031, -032, -033, -034 and AUD-TESTQ-004 closed; the Phase 23 signLaunch deferred item closed
  - the IN-95 facts for the 28-51 list
affects: [28-34 wave gate, 28-51 operator list]
actuals:
  tokens: 20000
  tasks: 3
  commits: 5
plan_head_before: eccd642b89ff7b828355822ca0bfc261a018f8ac
plan_head_after: 2c6006a388bcf05a6588915a62cba93112587953
tech-stack:
  added: []
  patterns:
    - "Per-test harness teardown is an onTestFinished callback registered by the setup file's first beforeEach, so no afterEach can skip it"
    - "A stepping helper captures harnessState().testGeneration at entry and checks it around every fake-time step"
    - "vi.clearAllTimers() inside the harness goes through clearFakeTimersKeepingClock, which steps the rewound fake clock back"
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/deferred-items.md
  modified:
    - test/realpath/harness/setup.ts
    - test/realpath/harness/world.ts
    - test/realpath/harness/chain.ts
    - test/realpath/harness.test.ts
    - test/realpath/wsOwner.test.ts
    - test/realpath/harnessRestart.test.ts
    - test/realpath/nonceLock.test.ts
    - test/rails/core.cjs
    - .planning/phases/23-test-safety-net-harness-triage-characterization/deferred-items.md
    - .planning/audit/findings/AUD-TESTI-028.json
    - .planning/audit/findings/AUD-TESTI-029.json
    - .planning/audit/findings/AUD-TESTI-031.json
    - .planning/audit/findings/AUD-TESTI-032.json
    - .planning/audit/findings/AUD-TESTI-033.json
    - .planning/audit/findings/AUD-TESTI-034.json
    - .planning/audit/findings/AUD-TESTQ-004.json
key-decisions:
  - "AUD-TESTQ-004 is fixed as the finding and its source review (22-REVIEW IN-01) say: process.loadEnvFile is wrapped with the same .env and data checks as the fs calls. The rails' own load of test/.env.test is not moved onto process.loadEnvFile (the plan's wording); scrub-then-load is unchanged"
  - "The whole setup.ts teardown moved to onTestFinished (not only the scenario disposer), so the stray, fault and capture checks and resetTestState also run when a test file's afterEach throws"
  - "Stepping helpers stop on a test-generation counter bumped at the start of each test's teardown, checked before and after every step"
requirements-completed: [TEST-06]
duration: 18min
completed: 2026-12-22
---

# Phase 28 Plan 31: Harness and rails fixes

**The real-path harness now tears down through onTestFinished, stops a timed-out body's stepping, keeps the fake clock across a restart, refuses a late subscribe on a closed connection and launches on legacy-fee nodes. The rails wrap process.loadEnvFile. Seven findings are closed and the IN-95 facts are ready for 28-51.**

## Performance

- Duration: about 18 min. Tasks: 3. Commits: 5 task and record commits plus this closing docs commit.

## What was done

**Task 1 (tracer), AUD-TESTI-032, d84bf3e5.** `FakeNode` keeps a `WeakSet` of detached connections (`detachConnection` adds to it). `#subscribe` on one of them answers `{ code: -32000, message: 'WebSocket is not open: readyState 3 (CLOSED)' }` and records nothing. `harness.test.ts` got one case: an `eth_subscribe` held across `dropSocket()` and released leaves `node.subscriptions` empty. As the finding recommends, `wsOwner.test.ts` case (4) now asserts `sc.node.subscriptions` is `[]` again, replacing its workaround that counted only open sockets. `chain.ts` is ESLint-clean (50 problems before) and index-clean (14 before). Non-null assertions became `must()`. Void arrows got braces. The unused constructor parameters and the `this` alias are gone. `String()` over unknown RPC parameters became `scalarText()`, which gives the same text for a string, number, bigint or boolean. The reorg and detach loops became filter-and-splice, and their order is kept.

**Task 2, AUD-TESTI-028, -029, -034 and legacy launches, 3f377a1e.**
- -028: `setup.ts` no longer has an `afterEach`. Its first `beforeEach` registers the whole teardown with `onTestFinished`: listener check, `disposeScenarios`, strays, faults, capture violations and `resetTestState`. Vitest runs that after every `afterEach` (as the old last-running afterEach did), and it runs even when an earlier afterEach throws. `createScenario` refuses while `harnessState().liveScenarios` holds a scenario from an earlier test generation. Each scenario registers on create and leaves on dispose.
- -029: the teardown first bumps `harnessState().testGeneration`. `stepUntil`, `stepUntilTrue`, `stepFor` and `expectStillPending` advance time through `stepClock`, which checks the generation before and after each step. Once the test has ended it throws `<helper>: the test that started this wait has ended (timed out or torn down); its body stops here`.
- -034: `stopGraphParts` and restartGraph's "clear timers set while stopping" call `clearFakeTimersKeepingClock()`. Vitest's `clearAllTimers()` resets @sinonjs/fake-timers to its start time (`clock.now = start`). The helper reads `Date.now()` first, then steps forward by the difference, with no timer left to fire. That restores `Date.now()` and `performance.now()`, and the clock stays fake.
- Legacy launches: `FakeNode.legacyFees` (getter). `signLaunch` signs type 0 when the profile has no base fee or the node runs legacy fees.
- `setup.ts` and `world.ts` are ESLint-clean (3 and 28 problems before) and index-clean (13 in world.ts before). The changes: `must()` for non-null assertions, `Reflect.deleteProperty` for the env restores, removal of the unused `UNISWAP_V3_QUOTER_V2`, and `LazyRejection` typed as `Promise<undefined>`. The timeline `op` text is spelled out per type and is identical for every string op.
- Phase 23 deferred entry marked "Closed by 28-31 (3f377a1e...)" in 33107823.

**One-time demonstration (Task 2 acceptance).** A scratch file `test/realpath/zz-legacy-launch-demo.test.ts` ran once and was deleted, never committed. For `eth` V2 and `eth` V3 it called `createScenario`, then `sc.node.setFees({ legacy: true })`, then `fireNewPair()` / `fireNewPool()`. It asserted that the launch (`sc.node.foreign.at(-1)`) has `tx.type === 0` and `status === 'mined'`. Result: `Tests 2 passed (2)`. Before this fix, the node refused that launch as "transaction type not supported".

**Recordings:** `git diff --stat a745c2bf..HEAD -- test/realpath/recordings` prints nothing.

**Task 3, AUD-TESTI-031, -033, AUD-TESTQ-004, 7ab5109b; records 2c6006a3.**
- -031: harnessRestart's absolute outside example is `path.join(path.parse(os.tmpdir()).root, 'csb-realpath-refused', 'refused-<pid>.db')`. That is a fixed folder at the root of the temp folder's drive, which no temp folder contains. The checkout path it replaces lies inside the temp folder whenever the checkout does.
- -033: the lending describe's `settle()` waits through `stepUntilTrue(() => settled, { stepMs: 10, maxSteps: 100, what: "the case's lock calls (the lender included) all settling" })` and then takes its old `stepFor(10, 1)`. A lender that never resumes now fails there, by name, within 1 000 virtual ms.
- Q-004: `test/rails/core.cjs` `makeLoadEnvFileWrapper` puts `railLoadEnvFile` in place of `process.loadEnvFile` inside `installFsBlocks`. It runs `checkFsCall('loadEnvFile', [0], true, false, ...)` on the path, and on `./.env` when no path is given. A protected `.env` gets the same ENOENT-coded `RAIL_ENV_BLOCKED` error, with an `env-read-blocked` ledger entry. The install fails closed when the wrapper is not in place. `loadEnvFiles`/`applyEnv` (scrub, then the test/.env.test values) are untouched. One-time check: `node --require ./test/rails/preload.cjs -e "...process.loadEnvFile('.env.csb-demo-<pid>')..."` printed `wrapped: loadEnvFile` and `refused: RAIL_ENV_BLOCKED ENOENT`. That name is protected and does not exist, so no real file was touched.
- Seven findings closed (section 9). `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0`, and the plan's node check printed `all-closed`.

## IN-95 facts for the 28-51 operator list

The count was taken at 2c6006a3 with `git grep -n "\.registry\b" -- test`.

- **82 references in 47 test files.** It was 49 in 32 at 3928946a; the Phase 28 rewrites added the rest. By receiver: 71 are `sc.graph.registry` (the anti-rug registry module on the graph), 4 are `graph.registry`, and 7 are single other receivers (`sc.registry`, `scenario.registry`, and others).
- **Proof-bound: 1.** `test/realpath/triage/AUD-ANTIRUG-008.test.ts:279` (`resumedPositionRegistered: sc.graph.registry...`) sits inside the `actual` text of a `fixedBug(ctx, 'AUD-ANTIRUG-008', ...)` call. Its hash is in that finding's Phase 24 proof record, so renaming it needs one assertion-edit record (PROTOCOL.md section 10, `equivalent`, written by an independent gate agent).
- **Free: 81.** That includes 21 references in 17 files that sit inside tests holding a `fixedBug` call but outside the call's `correct`/`actual` text. Section 10 checks only those two hashes at HEAD, so those 21 need no record. The earlier figure of "about 28 proof-bound" counted this wider set.
- **Option 1, rename:** for example `sc.graph.registry` to `sc.graph.antiRugRegistry`, with `sc.registry` kept for the chain registry or renamed to `chainRegistry`. That means 82 edits in 47 files, one assertion-edit record (AUD-ANTIRUG-008), and the touched files run once at the next wave gate.
- **Option 2, keep the names:** no change. The two registries stay told apart by their receiver (`sc.registry` against `sc.graph.registry`).

## Deviations from Plan

1. **[Rule 1/plan-text conflict] AUD-TESTQ-004.** The plan says "rails/core.cjs loads test/.env.test through a small wrapper around process.loadEnvFile". Moving the rails' own sentinel load onto `process.loadEnvFile` would not close the finding: `process.loadEnvFile('.env')` would stay unrailed. It would also change how the sentinels are parsed (Node's parser in place of dotenv). The finding ("process.loadEnvFile() is not covered by the .env rail") and its source (22-REVIEW IN-01: "replace process.loadEnvFile with a function that throws the same blocked error") ask for the wrapper built here. It guards the same paths with the same error and only adds protection. The scrub-then-load order is unchanged. **This is a rail change the operator should hear of:** the rails now refuse `process.loadEnvFile` on a protected `.env`.
2. **[Finding recommendation] wsOwner.test.ts case (4)** (not in files_modified) now asserts `sc.node.subscriptions` is empty, as AUD-TESTI-032's recommendation says. Its old filter counted only open sockets.
3. **[CLAUDE.md] No harness self-tests for -028, -029 and -034.** The findings' recommendations name self-tests (a throwing afterEach, a deliberately timed-out test, a row dated across a restart). CLAUDE.md forbids a permanent self-test for a test tool, and the plan asks for none. -032's one case is the plan's own.
4. **[CLAUDE.md] No tracer-gate re-run.** Task 1's verify ran once on the committed code. Re-running it as the tracer gate would be a repeated run.
5. **Index-clean harness files.** `chain.ts`, `world.ts` and `setup.ts` were also made index-clean, so 28-43 does not reopen them.

## Checks run (each once; output to files)

- Task 1: typecheck PASS. `vitest --project realpath harness test/realpath/wsOwner.test.ts`: 13 files, 130 tests passed. ESLint (cond off): chain.ts clean. `check:realpath-mocks`: 0 violations, 48 PENDING.
- Task 2: typecheck PASS. `vitest --project realpath harness characterization/snipeNewPair scenarios/flashbots-v2`: 14 files, 140 tests passed. ESLint: setup.ts and world.ts clean. `check:realpath-mocks`: 0 violations. Index check (`tsc --noUncheckedIndexedAccess`): no error in the three harness files.
- Task 3: typecheck PASS. `vitest --project realpath harnessRestart nonceLock`: 2 files, 42 tests passed. `vitest --project unit test/unit/rails`: 155 passed, **1 failed (pre-existing, not this plan's, see below)**. `check.ts --stage triage` PASS. The closure node check printed `all-closed`.
- ESLint on the other changed test files shows only problems that predate this plan, none on changed lines: harness.test.ts 105, wsOwner.test.ts 9, harnessRestart/nonceLock 15 fixable and more, core.cjs 11 (require imports and dynamic delete). Those files belong to 28-43's lint-zero.

## Findings

- None new from this plan's code.
- **Pre-existing CI-blocking failure, logged in `deferred-items.md`:** `test/unit/rails/spawnSites.test.ts` fails on `.exec()` calls with unnamed receivers in `test/helpers/riskRows.ts:111` (28-29), `test/integration/api/risk.test.ts:163` (28-24) and `test/integration/api/trades.test.ts:207` (28-24). The W2 gate (28-34) fails on it until they are fixed.

## Known Stubs

None.

## Self-Check: PASSED

- Files: every key file above exists, and `test/realpath/zz-legacy-launch-demo.test.ts` is absent, as intended.
- Commits: d84bf3e5, 3f377a1e, 33107823, 7ab5109b and 2c6006a3 are all ancestors of HEAD.
