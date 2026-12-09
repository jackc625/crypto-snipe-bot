---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 17
subsystem: anti-rug
tags: [dependency-cruiser, import-cycle, anti-rug, registry, singleton, CLEAN-03]

requires:
  - phase: 25-16
    provides: single env loader; the tree this move starts from (HEAD 49a2aeff)
provides:
  - ".dependency-cruiser.cjs with the one D-09 rule no-circular (src/ and scripts/, type-only and dynamic imports counted)"
  - "src/anti-rug/registry.ts: the anti-rug position registry state leaf (RegisteredPosition, positionRegistry, rugEvents, pendingEscapes, escapeTickers, unregister, rebind, getRegisteredPositions, _resetRegistryStateForTesting), singleton antiRugRegistry"
  - "bindAntiRugArm / armAntiRugPosition: the detector binds registerAntiRugPosition at load; unbound, the arm rejects with code ANTIRUG_ARM_UNBOUND"
  - "import cycle 1 (detector -> exitTrigger/dryRunOutcomes -> exitEngine -> detector) removed; only the alphaDrop cycle remains for 25-18"
  - "realpath harness graph key registry (test/realpath/harness/world.ts)"
affects: [25-18, 25-21, phase-27-layering, anti-rug, exitEngine]

actuals:
  tokens: 17413
  tasks: 2
  commits: 3
plan_head_before: 49a2aeff64095bff950281e2225745b804ad6bbe
plan_head_after: b88716765a97ef3ad0924f0a01d20d57aa63f275

tech-stack:
  added: []
  patterns:
    - "State leaf + load-time binding: a module that would close a cycle exposes its state from a leaf; the one non-state call is late-bound by the owning module at load and fails loudly (coded rejection) when unbound"
    - "A late-bound call returns the bound function's own promise (no async wrapper), so callers await exactly what they awaited before"

key-files:
  created:
    - .dependency-cruiser.cjs
    - src/anti-rug/registry.ts
    - test/unit/anti-rug/registryArm.test.ts
    - test/realpath/antiRugArmUnbound.test.ts
  modified:
    - src/anti-rug/detector.ts
    - src/exitEngine.ts
    - src/bot.ts
    - test/realpath/harness/world.ts
    - test/realpath/ordering/identity.test.ts
    - "55 test files that reached a moved function (listed below)"

key-decisions:
  - "armAntiRugPosition is a plain function returning the bound registerAntiRugPosition's own promise (not async), so restoreHeldAfterReorg awaits the identical promise and no microtask tick is added; unbound it returns Promise.reject(Error code ANTIRUG_ARM_UNBOUND)"
  - "The registry takes only type imports from chainRegistry and ./types and none from lpBaseline (lpBaseline imports exitEngine, so even a type import would re-form a cycle under tsPreCompilationDeps); the arm's type is declared in the registry with the six arguments the restore passes"
  - "bindAntiRugArm(registerAntiRugPosition) is the detector's last statement, after its registerSingleton, so a refused ?query duplicate of the detector never rebinds the arm"
  - "A detector vi.mock factory left with no key after losing unregisterAntiRugPosition stays as vi.mock(detector, () => ({})) so the real detector still never loads in those tests (exactly the isolation it had); the registry mock beside it supplies the moved key"
  - "forgetRugEvents is module-private in the registry (only unregister calls it), so the detector imports nothing it does not use"
  - "The tracer feedback gate was not re-run as a second suite run: every verify step ran on the committed content (the one later edit, the forgetRugEvents tidy-up, has no runtime effect and tsc ran after it); D-02 forbids repeat runs"

requirements-completed: [CLEAN-03]

coverage:
  - id: D1
    description: "D-09 dependency-cruiser config with the single no-circular rule over src/ and scripts/ (tsPreCompilationDeps true)"
    requirement: CLEAN-03
    verification:
      - kind: other
        ref: "npx --no-install depcruise --config .dependency-cruiser.cjs src scripts (runs to 'cruised'; 125 modules, 433 dependencies)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Import cycle 1 removed: depcruise names no detector, exitTrigger, dryRunOutcomes or exitEngine module; only the alphaDrop cycle remains; exitEngine no longer imports ./anti-rug/detector"
    requirement: CLEAN-03
    verification:
      - kind: other
        ref: "25-17 Task 1 <automated> verify (depcruise greps, grep -c from './anti-rug/detector' src/exitEngine.ts == 0)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Registry state leaf with unchanged anti-rug behaviour; every unit, integration and realpath test naming a moved function, the registry or the detector passes, ordering and identity (antiRugRegistry guarded) included"
    requirement: CLEAN-03
    verification:
      - kind: integration
        ref: "vitest --project unit --project integration --project realpath <82 files naming the registry/detector/moved names> test/realpath/ordering: 83 files, 424 tests passed"
        status: pass
      - kind: other
        ref: "tsc --noEmit -p tsconfig.json and -p tsconfig.fork24.json; npm run check:vi-mock; npm run check:realpath-mocks; npm run check:census (17 sites, floor 17, 0 problems)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The unbound arm fails loudly: armAntiRugPosition rejects with ANTIRUG_ARM_UNBOUND; a real-path reorg restore with the arm unbound logs exit.sell.reorged-restore-antirug-failed and alerts anti-rug NOT re-armed"
    requirement: CLEAN-03
    verification:
      - kind: unit
        ref: "test/unit/anti-rug/registryArm.test.ts#armAntiRugPosition with nothing bound rejects with an Error whose code is ANTIRUG_ARM_UNBOUND"
        status: pass
      - kind: integration
        ref: "test/realpath/antiRugArmUnbound.test.ts#a sell reorged out with the arm unbound restores the held position without anti-rug, logs the failed re-registration and alerts anti-rug NOT re-armed"
        status: pass
    human_judgment: false
  - id: D5
    description: "check.ts --stage phase24 --through-wave D after the triage-file edits: fail=1 (AUD-ANTIRUG-008 proven assertion text changed by the planned rename); needs an independent gate reviewer's assertion_edits record"
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --stage phase24 --through-wave D -> RESULT FAIL fail=1"
        status: fail
    human_judgment: true
    rationale: "Only an independent gate reviewer may record an assertion edit (set-triage --phase 24 --assertion-edit); the executor that made the edit cannot. See Issues Encountered."

duration: 27min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 17: Anti-rug registry state leaf (import cycle 1) Summary

**src/anti-rug/registry.ts now holds the anti-rug position registry and its teardown state as a static leaf, so exitEngine imports anti-rug code only from it and import cycle 1 is gone. The reorg restore's re-arm goes through a binding the detector sets at load, and an unbound arm fails with code ANTIRUG_ARM_UNBOUND into the existing "anti-rug NOT re-armed" alert. The D-09 dependency-cruiser config is in place.**

## Performance

- **Duration:** 27 min
- **Started:** 2026-12-09T20:32:06Z
- **Completed:** 2026-12-09T20:59:23Z
- **Tasks:** 2 (Task 1 tracer: config + move; Task 2: unbound-arm pins)
- **Files modified:** 63 (4 created, 59 modified)

## Accomplishments

- `.dependency-cruiser.cjs` (D-09): one forbidden rule `no-circular` (severity error) over `^(src|scripts)/`, `tsPreCompilationDeps: true`, `tsConfig tsconfig.json`, `.d.ts` excluded. Before the move it reported the 3 known violations (124 modules); after it, 1 violation (alphaDrop → bot → telegramListener, cycle 2 for 25-18) over 125 modules / 433 dependencies.
- `src/anti-rug/registry.ts`: `RegisteredPosition`, `RugEventState`, `PendingEscape`, `positionRegistry`, `rugEvents`, `pendingEscapes`, `escapeTickers`, `isRegistered`, `stopEscapeTickerIfIdle`, `unregisterAntiRugPosition`, `rebindAntiRugPosition`, `getRegisteredPositions` and `_resetRegistryStateForTesting`, all moved unchanged. It logs through `logger.child({ module: 'antiRug:detector' })` and calls `registerSingleton('antiRugRegistry', __filename, EPOCH)`. Its imports are types plus `../utils/positionRef`, `../utils/logger` and `../guards/*`.
- `bindAntiRugArm` / `armAntiRugPosition`: the detector's last statement binds `registerAntiRugPosition`. `restoreHeldAfterReorg` calls `armAntiRugPosition` inside its existing try/catch.
- The detector imports the state from `./registry` and re-exports nothing that moved (D-ROLLBACK). `_resetRegistryForTesting` is still the full reset: it calls `_resetRegistryStateForTesting()` at the point the moved clears used to sit, so the provider `off()` order is unchanged. bot.ts takes `getRegisteredPositions` and `rebindAntiRugPosition` from the registry.
- Every test that reached a moved function moved in the same commit. The harness graph exposes `registry`, and the identity test guards `antiRugRegistry` (same-epoch duplicate refused; a restart reloads it).
- Unbound-arm pins: a unit case (rejects with code `ANTIRUG_ARM_UNBOUND`; a bound arm returns its own promise) and a real-path case (AUD-EXIT-020's reorg with the arm unbound logs `exit.sell.reorged-restore-antirug-failed`, alerts `anti-rug NOT re-armed`, and does not re-register the position).

## Task Commits

1. **Task 1a: dependency-cruiser config (D-09)**: `fbe7a0b0` (chore)
2. **Task 1b: registry state leaf + every test reach moved (CLEAN-03)**: `081e7eb2` (refactor)
3. **Task 2: unbound arm pinned**: `b8871676` (test)

## Test fallout seed list (step 2) and where each moved

`git grep -lE 'getRegisteredPositions|unregisterAntiRugPosition|rebindAntiRugPosition|RegisteredPosition' -- test` gave 55 files, all in files_modified, and no new ones turned up at execution time. Add `test/realpath/harness/world.ts` (the graph itself). Each file below was ticked off:

- **Harness:** test/realpath/harness/world.ts (graph key `registry`, loaded right after the detector; the registry was already evaluated through exitEngine and the detector, so evaluation order is unchanged).
- **Realpath, `sc.graph.detector.<moved>` → `sc.graph.registry.<moved>` (31 files, 46 reaches):** buyIntentKillPoints, deliberateHeld, wsOwner, ordering/boot, ordering/identity (+ `antiRugRegistry` guarded), triage/AUD-ANTIRUG-006, -008, -018, -019, -025, -027, -028 (multi-line reach), -037, AUD-API-002, AUD-BUY-001, -002, -020, -027, -049, -061, AUD-EXIT-002, -007, -013, -014, -018, -020, -040, AUD-TX-003, -012, -028, -031.
- **Namespace / destructured imports split into a sibling registry import:** test/integration/anti-rug/multiSignalEnd2End (9), test/unit/anti-rug/detectorEvaluator (20), test/unit/anti-rug/detectorRegistry (3), test/fork/antiRugDetector.fork (2).
- **Detector mock factories that supplied `unregisterAntiRugPosition` (17 files): the key moved to a registry mock with the same placement and kind:** test/integration/anti-rug/botWiring; test/unit/bot/deliberateBuyAffordability, deliberateBuyArmMonitoring, exitFailedHeldResume, noDoubleBuyReconcile, watchdog; test/unit/exitEngine/antiRugReason, exitInclusionLadder, exitWorker, exitWorkerRealPath, failedExitBalanceTruth, noDoubleSellReconcile, opEnrichment, partialSellDecoupled, pollTelemetry, sellNonceLock; test/unit/mevStrategies/inclusionReconciliation (`vi.doMock` inside `installBotMocks`).
- **Fork files (`detector.getRegisteredPositions` → a `registry` handle imported beside the detector):** captureRehearsal.fork, deliberateBuyReplay.fork, exitStatePersistence.fork (2). tsconfig.fork24.json type-checks clean; the operator's fork run in 25-26 runs them.
- No test drove exitEngine's reorg restore through a mocked detector `registerAntiRugPosition`. Only realpath tests (AUD-EXIT-020, AUD-TX-012, AUD-TX-031) reach it, through the real detector's binding.

## Decisions Made

See key-decisions in the frontmatter. The two that matter for behaviour:
- `armAntiRugPosition` hands back the bound function's own promise, so the restore's `await` and any ordering around it are unchanged.
- The registry takes no type import from `lpBaseline`, because lpBaseline imports exitEngine and `tsPreCompilationDeps` would count that as a new cycle.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] forgetRugEvents imported but unused in the detector after the move**
- **Found during:** Task 1, reviewing the detector imports
- **Issue:** `unregisterAntiRugPosition` was the detector's only caller of `forgetRugEvents`. Once it moved, the detector's import of that name was dead, and the registry's export of it had no outside user (knip would flag it).
- **Fix:** dropped it from the detector import and made it module-private in the registry.
- **Files modified:** src/anti-rug/detector.ts, src/anti-rug/registry.ts
- **Verification:** both tsc configs clean, prettier check clean, depcruise unchanged
- **Committed in:** 081e7eb2

**2. [Rule 3 - Blocking] A verify grep matched a stale comment**
- **Found during:** Task 1
- **Issue:** the header of test/unit/exitEngine/antiRugReason.test.ts said "re-export of detector.unregisterAntiRugPosition", which matches the plan's `detector\.(…)` zero-reach grep.
- **Fix:** both comments in that file now name the registry alias.
- **Committed in:** 081e7eb2

---

**Total deviations:** 2 auto-fixed (1 bug, 1 blocking). **Impact on plan:** none on behaviour. The plan's line numbers were stale (detector.ts is 3,792 lines at HEAD, exitEngine 6,613), so symbols were located by name.

## Issues Encountered

**check.ts `--stage phase24 --through-wave D` now FAILS, fail=1. This needs an independent gate reviewer; I did not fix it in flight.**

- `test/realpath/triage/AUD-ANTIRUG-008.test.ts` line 275: the proven `fixedBug` claim `allowlist-rpc-failure-inconsistent` (proof at 150873f) has `resumedPositionRegistered: sc.graph.detector.getRegisteredPositions('eth')…` inside its `actual` object. The plan requires that reach to become `sc.graph.registry.getRegisteredPositions('eth')…`: its verify demands zero `detector.<moved>` reaches in test/, and D-ROLLBACK forbids a detector re-export. So the plan's own acceptance criterion and the proof hash cannot both hold.
- check.ts accepts a changed proven assertion only when the finding carries an `assertion_edits` entry, recorded by an independent wave-gate reviewer (`set-triage.ts --id AUD-ANTIRUG-008 --phase 24 --outcome fixed --assertion-edit <file>`, verdict `stricter` or `equivalent`). The executor that made the edit must not record it, so I left `.planning/audit/` untouched.
- Measured (fixed-bug-scan.ts over HEAD^ vs HEAD): only that claim's actual hash changed. `correct` and the other three AUD-ANTIRUG-008 claims are byte-identical, and no other proven assertion changed (check.ts reports fail=1 only). The change is a pure rename of the reach to the same moved function and the same state, so it is a candidate for verdict `equivalent`. The entry a reviewer would verify and record:
  ```json
  {"claim":"allowlist-rpc-failure-inconsistent",
   "proof_correct_sha256":"ae7e9a9d204c2133032daed10489d77476b8fe22d0a16bf2d4e56aa69bcbf9eb",
   "proof_actual_sha256":"bd59ebf4fb2ce885898ffbde38968ce7e263e5c292e23237b203e697bb3d91a4",
   "head_correct_sha256":"ae7e9a9d204c2133032daed10489d77476b8fe22d0a16bf2d4e56aa69bcbf9eb",
   "head_actual_sha256":"4edf715fd1910efb8732acff8b71a06ba8c740058e3236e4ecf81cdd9c8c6d91",
   "commits":["081e7eb2"],"verdict":"equivalent","reviewed_by":"<independent gate reviewer>",
   "note":"sc.graph.detector.getRegisteredPositions -> sc.graph.registry.getRegisteredPositions (plan 25-17, CLEAN-03): the same function moved to the registry state leaf, same state"}
  ```
- The W3 gate (25-21) runs this check.ts stage and expects a pass. Recorded as a STATE blocker for the orchestrator.

**Rails ledger `notifier-refused 1` in the Task 1 run: diagnosed as the existing baseline.** One unit test reaches `sendCtxAlert` through the detector's `alertQuietly`, and the rail refuses it. Every earlier full run has exactly one detector-originated refusal at the same site (detector.ts:1772 before this move, 1546 after: 1772 − 243 lines removed + 17 import lines), including today's pre-plan run (vpu-20261209T184632). This change did not cause it.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change. T-25-39 is mitigated by the coded rejection and the two pins, T-25-40 by `registerSingleton('antiRugRegistry')` plus the identity test, and T-25-41 by the ordering tests passing (recordings are compared at the W3 gate).

## User Setup Required

None.

## Next Phase Readiness

- 25-18 can break cycle 2 (alphaDrop → bot → telegramListener) against this same config. depcruise must then report 0 violations.
- **Blocker for the W3 gate (25-21):** an independent reviewer must record the AUD-ANTIRUG-008 assertion edit above (or rule otherwise) so that `check.ts --stage phase24 --through-wave D` is fail=0 again.

## Self-Check: PASSED

- FOUND: .dependency-cruiser.cjs, src/anti-rug/registry.ts, test/unit/anti-rug/registryArm.test.ts, test/realpath/antiRugArmUnbound.test.ts
- FOUND commits: fbe7a0b0, 081e7eb2, b8871676 (ancestors of HEAD)
- Task acceptance re-checked: depcruise shows only alphaDrop and no anti-rug/exitEngine module; exitEngine imports from './anti-rug/detector' = 0; detector reaches by graph/namespace access in test/ = 0; detector mock factories supplying a moved key = 0; identity lists 'antiRugRegistry'; Task 1 run 83 files / 424 tests passed; Task 2 run 2 files / 3 tests passed; check:vi-mock and check:realpath-mocks 0 violations; census 17 / floor 17 / 0 problems.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
