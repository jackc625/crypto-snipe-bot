---
phase: 28-lint-zero-real-path-test-quality
plan: 21
subsystem: testing
status: complete
tags: [realpath, anti-rug, lpBaseline, detector, evaluator, fake-ban]

requires:
  - phase: 28-20
    provides: the W2 rewrite pattern (real-path module tests, PENDING removal, list updates) and the two mevStrategies header fixes of AUD-TESTU-013
provides:
  - test/realpath/modules/anti-rug/ (four test files, 24 cases)
  - test/unit/anti-rug/dryRunTimestamp.test.ts on the real statements and the temporary database (3 cases)
  - AUD-TESTU-010 and AUD-TESTU-013 closed
affects: [28-22, 28-34, 28-40]

actuals:
  tokens: 18800
  tasks: 3
  commits: 6
plan_head_before: 9305ce995f87ac297c12a23b3419a34d776e1012
plan_head_after: b73b62ac35e68c2609c3af8f8c3a95917f72c0d8

tech-stack:
  added: []
  patterns:
    - "Anti-rug evaluator cases call the real evaluateRugSignals on the registered position with real ethers Log objects (new Log(params, provider)), so the live subscription does not also dispatch them"
    - "Extra anti-rug positions are written with insertTrade and the real snapshotLpBaseline over reads the fake chain answers, then registered with the real registerAntiRugPosition"

key-files:
  created:
    - test/realpath/modules/anti-rug/lpBaseline.test.ts
    - test/realpath/modules/anti-rug/exitTrigger.test.ts
    - test/realpath/modules/anti-rug/detectorRegistry.test.ts
    - test/realpath/modules/anti-rug/detectorEvaluator.test.ts
  modified:
    - test/unit/anti-rug/dryRunTimestamp.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-010.json
    - .planning/audit/findings/AUD-TESTU-013.json
  deleted:
    - test/unit/anti-rug/lpBaseline.test.ts
    - test/unit/anti-rug/exitTrigger.test.ts
    - test/unit/anti-rug/detectorRegistry.test.ts
    - test/unit/anti-rug/detectorEvaluator.test.ts

key-decisions:
  - "dryRunTimestamp stays a unit test on the real setAntirugDryRunStarted/getAntirugDryRunStarted statements; the listener's own stamp needs a chain context only the real-path harness builds and is pinned by test/realpath/triage/AUD-ANTIRUG-024.test.ts"
  - "The evaluator is called directly (the call the dispatch makes) with real ethers Log objects, not logs mined on the held pair, so each verdict is the returned value and the live subscription adds no second evaluation"
  - "The anti-rug subscription lists a pair once per position on it; diagnosed as harmless (an address filter matches either way) and not registered as a finding"

patterns-established:
  - "Stop the held token's routine exit poll (exitManager.clearAllTimersForToken) before changing pair, pool or quoter reads for an anti-rug case"

requirements-completed: []  # TEST-06, TEST-07 stay open until their sibling plans finish (requirements.ready-ids)

duration: 21min
completed: 2026-12-22
---

# Phase 28 Plan 21: anti-rug unit files on the real path Summary

**Five anti-rug unit files rewritten: the LP baseline, the exit bridge, the registry with its subscription and backfill reads, and the multi-signal evaluator now run on the held position of a real snipe, with every read answered by the fake chain. The dry-run stamp runs the real statement on the temporary database. AUD-TESTU-010 and AUD-TESTU-013 are closed.**

## Performance

- **Duration:** about 21 min
- **Tasks:** 3
- **Files:** 4 created, 6 modified, 4 deleted

## Accomplishments

- dryRunTimestamp (AUD-TESTU-010): 3 cases on the real statements and the file's temporary database. The fake-clock case is merged into the restart case.
- lpBaseline: 4 real-path cases (the V2 and V3 snapshots of a held position, the failed read, the clear). 5 cases merged.
- exitTrigger: 2 real-path cases (dry-run; live with the real anti-rug sale). 2 cases merged, 2 covered (D-09).
- detectorRegistry: 7 real-path cases (registration and the missing baseline, unregister, one pull dispatched to every position on its pair and to none on another, the subscription's address and topic union, getLogsForBackfill's chunks, single read and refused chunk). 4 cases merged.
- detectorEvaluator (AUD-TESTU-013): 11 real-path cases (V2 allowlist short-circuit, dead address, partial signals, unsafe, the confirm gate at 2 blocks, the RPC error making the verdict unknown; V3 Collect with no lock suppression, quoter revert, grace timeout unsafe and two-of-three, last-wins pending Burn). `_getPendingV3BurnForTesting` is used unconditionally, and the header says what the file tests. 6 cases merged, 3 covered (D-09).
- All 50 cases are accounted for in 28-PRUNE-LIST.md: 27 rewritten, 18 merged, 5 covered. Per-suite tally after this plan: unit 1112 (-47), realpath 1421 (+24).
- PENDING: 101 entries before, 96 after.

## Task Commits

1. **Task 1 (tracer): dryRunTimestamp on the real statement:** `fe2f139d` (test, Fixes: AUD-TESTU-010)
2. **Task 2: lpBaseline, exitTrigger, detectorRegistry:** `8fc4833a`, `9347e207`, `43345e38` (test)
3. **Task 3: detectorEvaluator, close two findings:** `79af7817` (test, Fixes: AUD-TESTU-013), `b73b62ac` (docs)

## Deviations from Plan

### Plan-text decisions

**1. Task 3 index-access check scoped to this plan's files**
- **Issue:** Task 3's verify counts index-access errors in all of `test/unit/anti-rug/`. That directory still holds allowlist.test.ts and circuitBreaker.test.ts. Both belong to 28-40, and both have such errors today. This plan does not touch them.
- **Decision:** I ran the check on the files this plan changed, as rules section 2 says ("over the files it changed"). It reports 0 errors in test/realpath/modules/anti-rug/ and test/unit/anti-rug/dryRunTimestamp.test.ts. The plan's whole-directory grep would fail on the 28-40 files.

**2. Read errors asserted in ethers' form**
- **Issue:** The old lpBaseline and evaluator cases expected the raw RPC error text. On the real path, ethers turns a node error on an eth_call into its CALL_EXCEPTION for that call ("missing revert data").
- **Fix:** The rejection, or the unknown verdict's reason, is asserted as CALL_EXCEPTION for the getReserves call. The real error still reaches the caller. No assertion was dropped.

**3. V3 sell-impact value to the basis point**
- With a real held amount, the evaluator's integer ratio gives 90.01 for a sale that keeps 10 percent. The old fake used a round 1e18 and got exactly 90. The test asserts toBeCloseTo(90, 1).

### Auto-fixed Issues

None. No src/ change.

## Observations

- The anti-rug logs subscription lists a pair's address once per position on that pair (src/anti-rug/subscription.ts maps the registered positions). Two positions on one pair send its address twice in the eth_subscribe filter. An address filter matches either way, so no log is lost or delivered twice. I diagnosed this as having no effect on what the bot does, so I did not register it as a finding. The test compares distinct addresses.
- src/anti-rug/dispatch.ts still names test/unit/anti-rug/detectorRegistry.test.ts in the comment on `_setEvaluateRugSignalsForTesting`. No test uses that hook now. Both stay (no src/ change in this plan).

## Checks Run

- Per task: the changed test files (dryRunTimestamp 3/3; test/realpath/modules/anti-rug 13/13 for Task 2 and 11/11 for detectorEvaluator), `npm run check:realpath-mocks` (0 violations, 0 stale PENDING), `npm run typecheck` (exit 0), ESLint on the changed files (0 problems with no-unnecessary-condition off), the index-access typecheck over the changed files (0 errors).
- `check.ts --stage triage`: RESULT PASS (fail=0 pending=0 warn=0). AUD-TESTU-010 and AUD-TESTU-013 have status fixed with a phase-28 triage record.

## Known Stubs

None.

## Next Phase Readiness

- 28-22 can reuse the anti-rug helpers pattern (armed position, stopped exit poll, real Log objects) for multiSignalEnd2End and wsReconnectBackfill.

## Self-Check: PASSED

- FOUND: test/realpath/modules/anti-rug/lpBaseline.test.ts, exitTrigger.test.ts, detectorRegistry.test.ts, detectorEvaluator.test.ts; test/unit/anti-rug/dryRunTimestamp.test.ts
- GONE: test/unit/anti-rug/lpBaseline.test.ts, exitTrigger.test.ts, detectorRegistry.test.ts, detectorEvaluator.test.ts
- FOUND commits: fe2f139d, 8fc4833a, 9347e207, 43345e38, 79af7817, b73b62ac
