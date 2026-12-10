---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 06
subsystem: testing
tags: [fork-harness, vitest, hardhat, chainid-tripwire, typescript-ast, rails, json-reporter]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 (wave 1 base); 25-05 (Hardhat child isolation, AUD-TESTI-017)"
  - phase: 21-exit-live
    provides: "test/fork/helpers/realMainnetGate.ts requireRealMainnetGate (EXIT-LIVE-08)"
provides:
  - "scripts/run-fork-suite.ts: npm run test:fork wrapper; judgeForkReport + NODE_FREE_FORK_FILES; fails with FORK RUN EXECUTED ZERO TESTS"
  - "test/unit/forkHarnessGuards.test.ts: AST rules over test/fork/**/*.test.ts, judgeForkReport cases, the gate against a loopback chainId-1 node"
  - "every node-talking fork file awaits requireRealMainnetGate outside any try-catch; no inline chainId predicate; isHardhatFork deleted"
  - "fork tests fail closed: missing ETH_FORK_RPC_URL, artifact or fixture throws; unpinned fixtures are reasoned Vitest skips"
affects: [25-08 gate (records AUD-TESTI-021 and AUD-TESTI-024 fixed), R11 contracts relocation (AC-30 order), 25-26 operator fork run (AC-28/29 live), Phase 28 (honeypot fixture pins)]

actuals:
  tokens: 21360
  tasks: 3
  commits: 3
plan_head_before: c64f9416882c29a5026536d7f7bc029a419e26d6
plan_head_after: 113160f4959f66336ecfc3cd89cdaf2aeac3c630

tech-stack:
  added: []
  patterns:
    - "Vitest run judged from its JSON report by a wrapper script (a reporter cannot be relied on to set the exit code, RESEARCH A6)"
    - "Fork preconditions: mandatory ones throw from the before-hook; any other condition is ctx.skip(<condition>, '<reason>')"
    - "AST guard tests carry a named exemption list (NODE_FREE) that is itself checked both ways"

key-files:
  created:
    - scripts/run-fork-suite.ts
    - test/unit/forkHarnessGuards.test.ts
  modified:
    - package.json
    - test/fork/setup.ts
    - test/fork/helpers/realMainnetGate.ts
    - test/fork/antiRugDetector.fork.test.ts
    - test/fork/captureRehearsal.fork.test.ts
    - test/fork/deliberateBuyReplay.fork.test.ts
    - test/fork/exitStatePersistence.fork.test.ts
    - test/fork/honeypotChecker.fork.test.ts
    - test/fork/honeypotDeploy.eth.fork.test.ts
    - test/fork/honeypotMultiAmount.fork.test.ts
    - test/fork/realLaunchReplay.fork.test.ts
    - test/fork/snipeLifecycle.test.ts
    - test/fork/realMainnetGate.fork.test.ts
    - test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts
    - test/fork/fixtures/honeypots/README.md

key-decisions:
  - "25-06: the warn-guard rule refuses every console.warn in a fork test file (the plan's HEAD count of 26 is every console.warn); the two non-guard diagnostics became console.log"
  - "25-06: isHardhatFork deleted from realMainnetGate.ts with its three meta-test cases: its only caller was its own test, and it resolved false instead of throwing (D-ROLLBACK)"
  - "25-06: the gate rule refuses requireRealMainnetGate inside a try that has a catch; a try/finally (antiRug's probe provider cleanup) lets the throw out and is accepted"
  - "25-06: the V3 honeypot real-fixture case skips while tokenAddress or forkBlockNumber is null (both are needed to run), reason naming Phase 28 and AUD-TESTI-021"

patterns-established:
  - "test:fork = ts-node scripts/run-fork-suite.ts; a fork pass requires at least one executed test in a node-talking file"

requirements-completed: [HH-01]

coverage:
  - id: D1
    description: "test:fork judges the JSON report: zero executed tests in node-talking files fails with FORK RUN EXECUTED ZERO TESTS, even when the node-free files passed; a non-zero Vitest exit is passed through"
    requirement: "HH-01"
    verification:
      - kind: unit
        ref: "test/unit/forkHarnessGuards.test.ts#AC-28 zero-executed: (5 cases)"
        status: pass
    human_judgment: false
  - id: D2
    description: "npm run test:fork with no ETH_FORK_RPC_URL exits non-zero naming the variable, before any Hardhat process starts"
    requirement: "HH-01"
    verification:
      - kind: other
        ref: "env -u ETH_FORK_RPC_URL npm run test:fork (exit 1; error from test/fork/setup.ts:16 resolveForkRpcUrl; no hardhat compile or node line)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every fork test file: no console.warn guard or silent early return, every skip a context skip with a reason, the shared gate awaited outside any try-catch in every node-talking file, no inline chainId predicate, exact NODE_FREE list"
    requirement: "HH-01"
    verification:
      - kind: unit
        ref: "test/unit/forkHarnessGuards.test.ts#AC-28 static: / AC-29 static: (7 cases)"
        status: pass
    human_judgment: false
  - id: D4
    description: "requireRealMainnetGate throws against a loopback node answering chainId 1 and passes against 31337"
    requirement: "HH-01"
    verification:
      - kind: unit
        ref: "test/unit/forkHarnessGuards.test.ts#AC-29 gate: (2 cases)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The honeypots README says which fixture is read and that the two V2 fixtures are read by no test; Phase 28 owns pinning or deleting the three"
    verification:
      - kind: other
        ref: "grep -q 'read by no test' test/fork/fixtures/honeypots/README.md"
        status: pass
    human_judgment: false
  - id: D6
    description: "On a live fork run the fork files execute, the wrapper prints the executed count, and no file passes without running"
    verification: []
    human_judgment: true
    rationale: "No fork node may be started in this plan; the operator's single fork run in 25-26 proves AC-28/AC-29/AC-37 on a live fork."

duration: 18min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 06: Fork harness fails closed and uses one tripwire (AUD-TESTI-021, AUD-TESTI-024) Summary

**`npm run test:fork` now runs `scripts/run-fork-suite.ts`. The wrapper fails a run in which no node-talking fork test executed, and passes any Vitest failure through. Every fork file that talks to the node awaits the shared `requireRealMainnetGate` outside any try-catch, and all 26 warn-and-return guards are gone. A failing test commit came first.**

## Performance

- **Duration:** about 18 min
- **Started:** 2026-12-09T07:49:16Z
- **Completed:** 2026-12-09T08:07:27Z
- **Tasks:** 3
- **Files modified:** 17 (2 created, 15 modified)

## Accomplishments

- **Zero-executed check (AC-28, empty edge).** `judgeForkReport` counts passed plus failed tests outside `NODE_FREE_FORK_FILES` and lists each node-talking file's count. When that total is zero the run fails with `FORK RUN EXECUTED ZERO TESTS`, so a run where only forkRails and the stub-provider gate test passed still fails. The wrapper passes a non-zero Vitest exit through unchanged. It prints `fork run: executed <n> node-talking tests` and names each file that executed nothing, then removes its temp report.
- **Fail-closed preconditions (AC-28, adjacency edge).** A missing `ETH_FORK_RPC_URL` fails in globalSetup, naming the variable, before any Hardhat spawn (checked by running it). A missing compiled artifact or fixture file throws from the hook or test. The one remaining condition, an unpinned fixture, is a `ctx.skip` with its reason. That covers honeypotChecker's V3 real fixture and realLaunchReplay's null pin.
- **One tripwire (AC-29, concurrency edge).** The inline predicates are gone from antiRugDetector, honeypotChecker and honeypotMultiAmount. The gate was added to snipeLifecycle, honeypotDeploy.eth and phase24/d42. The four try/catch-wrapped gates (captureRehearsal, deliberateBuyReplay, exitStatePersistence, realLaunchReplay) now throw out of their hook. setup.ts and the helper now describe the global layer accurately. It checks only the node this run spawned. A busy 8545 fails the spawn with EADDRINUSE, and each node-talking file's own gate throws on a chainId-1 node.
- **README correction.** Only `eth-v3-honeypot.json` is read, and that case skips with its reason while unpinned. `eth-sell-revert.json` and `eth-max-wallet.json` are read by no test. Phase 28 owns pinning or deleting the three.

## Task Commits

1. **Task 1 (tracer): RED, guard tests fail on today's fork files:** `b5901645` (test)
2. **Task 2: GREEN part 1, the test:fork wrapper and fail-closed global setup:** `500afcf9` (fix)
3. **Task 3: GREEN part 2, every fork file fails closed and uses the shared tripwire:** `113160f4` (fix, ends `Fixes: AUD-TESTI-021` and `Fixes: AUD-TESTI-024`)

## TDD record

- **RED (`b5901645`).** The plan's verify ran: inner exit 1, the file loaded, and its node check exited 0.
  - **Static group:** three tests failed on their target assertions. The guard rule found 47 sites: all 26 console.warn calls plus 21 silent `if (...) return` guards. The gate rule found 10 problems: 4 gates inside try/catch, and 6 files with no gate (antiRug, honeypotChecker, honeypotDeploy, honeypotMultiAmount, d42, snipeLifecycle). The predicate rule found 8 sites: getNetwork calls, chainId-to-1 comparisons and local `isHardhatFork` definitions.
  - **Zero-executed group:** all five tests failed on `Cannot find module '/scripts/run-fork-suite'`, the planned reason.
  - **Gate group:** both tests passed, since the helper already throws.
  - Four static tests passed: scan sanity, the skip rule (no skips existed), NODE_FREE, and forkKit's prepareFork.
  - Semantic assessment: valid RED. Every failure is a target assertion failing for the intended reason, with no load, syntax or fixture fault. `gsd_run check tdd-red-evidence` was not run, because `workflow.tdd_mode` is false and this is not a `type: tdd` plan (the 25-05 precedent).
- **Tracer gate.** Auto mode was off, `human_verify_mode` end-of-phase, and the verify automated-only. The RED run used the exact committed content and satisfied the gate; it was not run again (D-01: no added runs).
- **GREEN (`500afcf9`, `113160f4`).** Task 2 verify exit 0: zero-executed and gate tests 7/7, the no-URL run exited 1 naming the variable, and `test:fork` runs the wrapper. Task 3 verify exit 0: forkHarnessGuards 14/14, README phrase present, both Fixes lines present.
- **Change-surface checks (Task 3).**
  - forkShellOnly, spawnSites, sourceTextGate, viMockGate and forkKit tests all pass (75/75, run together with the guard file).
  - `tsc -p tsconfig.fork24.json` exits 0.
  - A scratch tsconfig over all of test/fork, the new script and the new test shows only pre-existing errors on untouched lines: `unknown[]` ABI arguments and forkRails' `import.meta`. Those files are in no CI tsconfig.
- **REFACTOR:** none.

## Files Created/Modified

- `scripts/run-fork-suite.ts`: the test:fork wrapper (judgeForkReport, NODE_FREE_FORK_FILES, ZERO_EXECUTED); Node built-ins only
- `test/unit/forkHarnessGuards.test.ts`: the three test groups
- `package.json`: `"test:fork": "ts-node scripts/run-fork-suite.ts"`
- `test/fork/setup.ts`: the missing-URL throw stated; global layer re-documented
- `test/fork/helpers/realMainnetGate.ts`: single source of truth documented; `isHardhatFork` deleted
- `test/fork/{antiRugDetector,captureRehearsal,deliberateBuyReplay,exitStatePersistence,honeypotChecker,honeypotMultiAmount,realLaunchReplay}.fork.test.ts`: guards removed; the gate awaited in beforeAll; artifacts and fixtures throw when missing; reasoned skips
- `test/fork/snipeLifecycle.test.ts`, `test/fork/honeypotDeploy.eth.fork.test.ts`, `test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts`: the gate added
- `test/fork/realMainnetGate.fork.test.ts`: the `isHardhatFork` cases removed
- `test/fork/fixtures/honeypots/README.md`: opening paragraph and Outstanding section corrected (text only; no fixture JSON changed)

## Decisions Made

See key-decisions in the frontmatter. Also:

- The gate rule accepts forkKit's `prepareFork` as reaching the gate, and a separate static test checks that `prepareFork` awaits the gate outside any try-catch. That covers every phase24 file except d42 (see deviation 1).
- The NODE_FREE list is checked both ways. A listed file must build no fork provider, and an unlisted file that builds none fails as "talks to no fork node but is not in the NODE_FREE list". The list cannot drift silently.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] phase24/d42-v3-lock-prevalence had no gate**
- **Found during:** Task 1 (RED listed it among files with no gate)
- **Issue:** d42 builds `localForkProvider()` and reads the fork node, but never calls `prepareFork`, so it never reached the gate. AC-29 says every fork file that talks to the node uses the shared tripwire.
- **Fix:** its beforeAll awaits `requireRealMainnetGate(provider)`.
- **Files modified:** test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts (not in the plan's files_modified)
- **Verification:** AC-29 static gate test passes; fork24 tsc exit 0
- **Committed in:** `113160f4`

**2. [Rule 3 - Blocking] realMainnetGate.fork.test.ts imported isHardhatFork**
- **Found during:** Task 3
- **Issue:** the plan deletes `isHardhatFork` once no caller needs it. Its only caller was its own meta-test, which would then fail to import.
- **Fix:** removed the three `isHardhatFork` cases and the import. The four `requireRealMainnetGate` cases and the FORK_ONLY_TEST_KEY case stay.
- **Files modified:** test/fork/realMainnetGate.fork.test.ts (not in files_modified)
- **Committed in:** `113160f4`

**3. [Rule 1 - Bug] Two guard-rule false positives, one fixed before RED and one in GREEN**
- **Before the RED commit:** the first draft of the early-return rule flagged phase24's od14 and production-sell-replay acknowledged-gap branches. Those branches record a result and `expect` it before returning, so they are real cases. The rule now flags only a branch that asserts nothing before its bare return.
- **In Task 3:** the gate rule refused antiRug's `try { await requireRealMainnetGate(probe) } finally { probe.destroy() }`, but a try/finally lets the throw out. The rule now refuses only a try with a catch, and the test titles say "outside any try-catch".
- **Files modified:** test/unit/forkHarnessGuards.test.ts
- **Committed in:** `b5901645` (first), `113160f4` (second)

**4. [Rule 1 - Consistency] Two diagnostic console.warn lines became console.log**
- **Found during:** Task 3
- **Issue:** honeypotChecker (mode-specific LP-add failure) and honeypotMultiAmount (`deployMode4Honeypot`) each have a `console.warn` that is a diagnostic, not a guard. The plan's HEAD count of 26 includes them, and the AST rule refuses every console.warn in a fork test file.
- **Fix:** both now use `console.log`; the behavior is unchanged.
- **Committed in:** `113160f4`

---

**Total deviations:** 4 auto-fixed (1 missing-critical, 1 blocking, 2 bug or consistency)
**Impact on plan:** all four were needed for AC-29's "every file" and for the test rules to be accurate. No scope creep. No recording, src/ file, Ignition file or contract changed.

## Issues Encountered

- **"No test files found" in the no-URL run (diagnosed, not a fault).** In `env -u ETH_FORK_RPC_URL npm run test:fork`, Vitest printed `No test files found, exiting with code 1` before the globalSetup error. Read from vitest 4.1.1 `cli-api` and `index` chunks:
  - `start()` found the fork specifications. Had it found none, it would have thrown `FilesNotFoundError` and never run globalSetup.
  - `runFiles` then called `initializeGlobalSetup`, which threw.
  - Its `finally` ended the test run with zero modules and no recorded errors, and the reporter's `onTestRunEnd` prints that line for exactly that case.
  - The thrown error is then printed as the Unhandled Error naming `ETH_FORK_RPC_URL`.

  So the line comes from how Vitest reports a globalSetup failure; the files are collected. The run still exits 1 and the wrapper passes that through.
- `honeypotChecker` and `realLaunchReplay` already declare a bot-context `const ctx` inside the test bodies, so the Vitest test-context parameter is named `testCtx`. It is typed `TestContext` so the `skip(note): never` overload narrows.

## Known Stubs

None. The honeypotChecker V3 real-fixture case is a deliberate reasoned skip while `eth-v3-honeypot.json` is unpinned. It is recorded in `.planning/WINDOWS.md` as a skipped-test entry, owned by Phase 28.

## Threat Flags

None. T-25-14 and T-25-15 are mitigated as planned. The wrapper reads only its own temp report under `os.tmpdir()`, spawns only `process.execPath` on the local vitest entry, and reads no `.env` and no `data/`.

## User Setup Required

None. The operator's fork command is unchanged: `ETH_FORK_RPC_URL=<archive RPC url> npm run test:fork`. It now ends with a `fork run: executed <n> node-talking tests` line.

## Next Phase Readiness

- AC-28 and AC-29 hold in code before the R11 relocation (AC-30). AUD-TESTI-021 and AUD-TESTI-024 are completed by `113160f4`, to be recorded fixed by gate plan 25-08. Pinning or deleting the three honeypot fixtures goes to Phase 28.
- The live proof is the operator's single fork run in 25-26.
- HH-01 is shared with other Phase 25 plans; `requirements.ready-ids` marks it complete only after the last declaring plan finishes.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: scripts/run-fork-suite.ts, test/unit/forkHarnessGuards.test.ts, and every modified file listed
- FOUND: `b5901645` (test, RED), `500afcf9` and `113160f4` (fix, GREEN), all ancestors of HEAD; RED precedes GREEN
- Acceptance re-run: Task 1 verify exit 0 (at RED), Task 2 verify exit 0, Task 3 verify exit 0; console.warn guards across test/fork 26 to 0 (AST rule); 'read by no test' 2 lines; both Fixes lines on `113160f4`
- Measured: `git rev-list --count c64f9416..HEAD` = 3
