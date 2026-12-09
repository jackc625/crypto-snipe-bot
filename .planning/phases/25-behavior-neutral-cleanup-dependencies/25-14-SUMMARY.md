---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 14
subsystem: cleanup
tags: [dead-code, clean-02, knip-prep, vi-mock, exit-locks, tokenSafety]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "W2 gate passed (25-13, GATE_FAIL=0 at 57dc14cf); Prettier and format:check (25-12)"
provides:
  - "gasManager, raceTelemetry (OD-9/D-53), pairDiscovery, the six legacy single-chain tokenSafety functions, getV3Price, the dead checkHoneypotForChain mock entries, the three dead registrars and the single-argument lock/timer overloads are deleted (AC-09)"
  - "Fix commits for 25-21 to record: AUD-TX-013 b788a777, AUD-ANTIRUG-014 e689c7f5, AUD-BUY-026 8647b965, AUD-EXIT-012 5a4ce074, and AUD-BUY-024 cf065a54 (not in 25-21's list; see Next Phase Readiness)"
  - "One key space for sell locks and timers: tryAcquireSellLock / releaseSellLock / clearAllTimersForToken take (chainName, tokenAddress) only"
affects: [25-20, 25-21, 26, 27, 28, 29]

actuals:
  tokens: 19400
  tasks: 3
  commits: 7
plan_head_before: aaf36193a2c77873362f16da7beef7e3a2cc0ae7
plan_head_after: 0aa394dc1f6137c5688d930d3489789f1f447bd6

tech-stack:
  added: []
  patterns:
    - "A deletion commit also updates docs/ARCHITECTURE.md where it presents the deleted module (as 25-07 did)"
    - "Before a deletion, search the finding register too: a module knip lists as unused may already have a confirmed finding (AUD-BUY-024 for pairDiscovery), whose fix commit then needs its Fixes: line"

key-files:
  created: []
  modified:
    - src/bot.ts
    - src/utils/tokenSafety.ts
    - src/utils/exitManager.ts
    - test/fixtures/tokenSafety.fixtures.ts
    - test/integration/v2HoneypotIntegration.test.ts
    - test/integration/v3HoneypotIntegration.test.ts
    - test/integration/anti-rug/botWiring.test.ts
    - test/unit/bot/exitFailedHeldResume.test.ts
    - test/unit/mevStrategies/inclusionReconciliation.test.ts
    - test/unit/ethersV6BigIntArithmetic.test.ts
    - docs/ARCHITECTURE.md
  deleted:
    - src/utils/gasManager.ts
    - src/anti-rug/raceTelemetry.ts
    - test/unit/anti-rug/raceTelemetry.test.ts
    - src/utils/pairDiscovery.ts
    - test/unit/tokenSafety.test.ts

key-decisions:
  - "The pairDiscovery commit carries Fixes: AUD-BUY-024. The plan said 'no finding', but AUD-BUY-024 (SC-20, confirmed, S4) is exactly that module and recommends the deletion and the two comment fixes. The just-made, unpushed commit was amended to add the line, so 25-21 can record it under the phase-25 rule"
  - "test/unit/tokenSafety.test.ts deleted whole: every case in it exercised one of the six deleted functions (its other sections were already notes for earlier deletions). The live ...ForChain functions are tested in test/unit/safetyBank/. Its three fixtures used nowhere else were removed"
  - "The legacy timer registry in exitManager (TokenTimers / timerRegistry) was deleted with the three registrars. They were its only writers, and its exitMonitorInterval field was never set, so it was always empty and clearing it did nothing. Removing it changes no timer that was ever armed"
  - "tokenSafety lost six imports only the deleted functions used (axios, ../config, ./retry, ./provider, ./boundedRequest, ./withTimeout). None has an import-time side effect beyond a silent logger.child call, and each is still loaded through tokenSafety's other imports or later bot.ts imports. The realpath ordering tests passed (3 files, in Task 3's single run)"

patterns-established:
  - "Remove a dead mock factory key when the comment beside it has become false; otherwise record inert keys for the knip/test-quality pass instead of widening the plan"

requirements-completed: [CLEAN-02]

coverage:
  - id: D1
    description: "gasManager deleted with its bot.ts import, its runtime test cases and its four mocks; check:vi-mock and check:realpath-mocks pass; src/ and test/ name gasManager nowhere (AUD-TX-013)"
    requirement: CLEAN-02
    verification:
      - kind: other
        ref: "Task 1 <automated> as written (re-run for the tracer gate): module absent, check:vi-mock 0 violations, check:realpath-mocks 0 violations, tsc --noEmit, unit 3 files 26/26, integration botWiring 10/10, git grep gasManager -- src test empty -> VERIFY_EXIT=0"
        status: pass
    human_judgment: false
  - id: D2
    description: "raceTelemetry and its test deleted (OD-9, D-53, AUD-ANTIRUG-014); pairDiscovery deleted and its two bot.ts comments reworded (AUD-BUY-024); the six legacy tokenSafety functions, getV3Price and the dead checkHoneypotForChain mock entries deleted (AUD-BUY-026); census unchanged"
    requirement: CLEAN-02
    verification:
      - kind: other
        ref: "Task 2 <automated> with test/unit/helpers.smoke.test.ts in place of the deleted test/unit/tokenSafety.test.ts: files absent, 0 legacy exports, 0 getV3Price, tsc, check:vi-mock 0 violations, check:census 17 sites floor 17 0 problems, unit 11/11, integration v2/v3 honeypot 6/6, 0 checkHoneypotForChain mentions -> VERIFY_EXIT=0"
        status: pass
      - kind: unit
        ref: "test/unit/safetyBank (5 files, 17/17) and test/unit/thirdPartyHttpFence.test.ts (4/4): tests of the changed tokenSafety module"
        status: pass
    human_judgment: false
  - id: D3
    description: "exitManager: one-argument overloads and the three dead registrars deleted (with the always-empty registry they filled); one (chain, token) key space; census unchanged; realpath ordering unchanged (AUD-EXIT-012)"
    requirement: CLEAN-02
    verification:
      - kind: integration
        ref: "Task 3 <automated> as written: 0 registrar exports, 0 one-argument signatures, tsc, check:vi-mock, check:census 17/17, vitest unit+integration+realpath exitFailedHeldResume, exitMonitor, botWiring, test/realpath/ordering -> 6 files 52/52, VERIFY_EXIT=0"
        status: pass
    human_judgment: false
  - id: D4
    description: "Format scope and commit taxonomy still green after the plan (no recording touched)"
    verification:
      - kind: other
        ref: "npm run format:check -> all files use Prettier style; npm run check:commits -> RESULT PASS, 0 violations; git diff test/realpath/recordings empty"
        status: pass
    human_judgment: false

duration: 14min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 14: CLEAN-02 Dead-Code Deletions Summary

**Deleted 1,158 lines of audited dead code in five fix commits: gasManager, raceTelemetry (OD-9/D-53), pairDiscovery, the six legacy single-chain tokenSafety functions with getV3Price and the dead checkHoneypotForChain mocks, and exitManager's token-only lock/timer overloads with the three dead registrars. Sell locks and timers now have one `chain:token` key space. The signing census is unchanged (17 sites, floor 17), no recording changed, and the realpath ordering tests pass. The pairDiscovery commit also completes AUD-BUY-024, which the plan had missed.**

## Performance

- **Duration:** 14 min
- **Started:** 2026-12-09T19:13:28Z
- **Completed:** 2026-12-09T19:27:53Z
- **Tasks:** 3
- **Files modified:** 17 (5 deleted, 12 changed, including docs/ARCHITECTURE.md and deferred-items.md)

## Accomplishments

- **AUD-TX-013 (b788a777):** gasManager deleted. Its bot.ts import was already elided by TypeScript, so evaluation order is unchanged. The runtime getGasOptions cases of ethersV6BigIntArithmetic.test.ts were deleted (its static BigNumber cases stay), and the four vi.mock / vi.doMock / vi.doUnmock lines were removed. docs/ARCHITECTURE.md was updated (29f6fab2).
- **AUD-ANTIRUG-014 (e689c7f5):** raceTelemetry.ts and its unit test deleted under OD-9 / D-53. The test was the only caller of any export.
- **AUD-BUY-024 (cf065a54):** pairDiscovery.ts deleted. The two bot.ts comments now cite alphaDrop.ts alone, and ARCHITECTURE.md no longer lists the file.
- **AUD-BUY-026 (8647b965):** isLiquidityLocked (with fallbackCheckBurned and UNICRYPT_API), checkTokenMetadata, simulateSwap, isLiquiditySufficient, isKnownBadToken and hasMaxWalletOrTxLimits deleted, with the six imports only they used. The legacy bot.ts import block and getV3Price are gone. The dead checkHoneypotForChainMock entries (declaration, factory key, mockReset) and the legacy keys of the v2/v3 honeypot factories are removed. test/unit/tokenSafety.test.ts is deleted, since none of its cases tested a live function. The 24-11 history comments in bot.ts and AUD-BUY-032.test.ts are unchanged.
- **AUD-EXIT-012 (5a4ce074):** tryAcquireSellLock, releaseSellLock and clearAllTimersForToken now have a single (chainName, tokenAddress, ...) signature, and sellLockKey always builds `chain:token`. registerStopLoss, registerTakeProfit and registerTimedSell are deleted, with the always-empty registry they filled. registerSingleton('exitManager', ...) is unchanged.
- AC-11: each deletion was preceded by a search of src, scripts and test (plus dashboard for the module files), including vi.mock / vi.doMock factories and dynamic imports. No caller was found outside the item's own test and mock keys. check:vi-mock passes: 650 mock calls, 0 violations.

## Task Commits

1. **Task 1 (tracer): gasManager out, end to end:** `b788a777` (refactor), docs follow-up `29f6fab2` (docs)
2. **Task 2: raceTelemetry, pairDiscovery, legacy tokenSafety and the dead buy-slice code:** `e689c7f5`, `cf065a54`, `8647b965` (refactor)
3. **Task 3: exitManager single-argument overloads and the three dead registrars:** `5a4ce074` (refactor)
4. Deferred items record: `0aa394dc` (docs)

Tracer gate (Task 1): interactive mode, end-of-phase, automated-only verify. The verify was re-run as written on the final content (VERIFY_EXIT=0) before Task 2 began. No checkpoint.

## Files Created/Modified

- `src/utils/gasManager.ts`, `src/anti-rug/raceTelemetry.ts`, `src/utils/pairDiscovery.ts`, `test/unit/anti-rug/raceTelemetry.test.ts`, `test/unit/tokenSafety.test.ts`: deleted
- `src/bot.ts`: gasManager import, the legacy tokenSafety import block and getV3Price removed; two pairDiscovery comments reworded
- `src/utils/tokenSafety.ts`: per-chain functions only, plus one DELETED note
- `src/utils/exitManager.ts`: two-argument lock/timer API only; the legacy registry and registrars removed
- `test/fixtures/tokenSafety.fixtures.ts`: three fixtures used only by the deleted test removed
- `test/integration/v2HoneypotIntegration.test.ts`, `v3HoneypotIntegration.test.ts`: dead checkHoneypotForChain and legacy mock entries removed
- `test/integration/anti-rug/botWiring.test.ts`, `test/unit/bot/exitFailedHeldResume.test.ts`: gasManager mock and registrar keys removed
- `test/unit/mevStrategies/inclusionReconciliation.test.ts`: gasManager doMock/doUnmock removed
- `test/unit/ethersV6BigIntArithmetic.test.ts`: runtime getGasOptions cases removed, header reworded
- `docs/ARCHITECTURE.md`: gasManager and pairDiscovery no longer presented
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md`: two open items

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Record accuracy] AUD-BUY-024 completed by the pairDiscovery deletion**
- **Found during:** Task 2(b). The finding's sibling note (in AUD-BUY-026) pointed at it.
- **Issue:** the plan said pairDiscovery had "no finding", but AUD-BUY-024 (confirmed, S4) is exactly this module. Without a `Fixes:` line, 25-21 could not record it as fixed.
- **Fix:** amended the just-made, unpushed commit (3408bb06 -> cf065a54) to end with `Fixes: AUD-BUY-024` and explain why.
- **Committed in:** cf065a54

**2. [Rule 3 - Blocking] test/unit/tokenSafety.test.ts deleted rather than trimmed; Task 2 verify adapted**
- **Found during:** Task 2(c)
- **Issue:** the plan expected live-function cases to remain in the file, but all of its cases tested deleted functions. A test file with no tests fails Vitest, and the verify's `vitest run ... test/unit/tokenSafety.test.ts` cannot pass once the file is gone, because a filter that matches no file exits 1.
- **Fix:** deleted the file and removed its three fixtures that nothing else uses. The verify was run with `test/unit/helpers.smoke.test.ts` (the remaining user of the edited fixtures) in that slot. All other steps ran as written. The changed module's own tests were also run once: safetyBank (5 files, 17/17) and thirdPartyHttpFence (4/4).
- **Committed in:** 8647b965

**3. [Rule 1 - Dead code made dead by the task] exitManager's legacy timer registry removed with its only writers**
- **Found during:** Task 3
- **Issue:** after the three registrars are deleted, nothing writes `timerRegistry`, so the branches that clear it in registerExitMonitor, clearAllTimersForToken and clearAllTimers would be dead code that looks live.
- **Fix:** deleted TokenTimers, timerRegistry and those clear branches. Behavior is unchanged because the registry was always empty.
- **Committed in:** 5a4ce074

**4. [Rule 2 - Accuracy] Docs and stale comments kept true**
- docs/ARCHITECTURE.md no longer presents gasManager (29f6fab2) or pairDiscovery (cf065a54), following 25-07's precedent. In the v2/v3 honeypot factories, the "Legacy single-chain APIs ... still re-exported" block was removed because the deletion made it false. The registrar keys in the two exitManager factories were removed as well. Other inert mock keys are recorded in deferred-items.md, not changed.

**5. [Rule 1 - Own error, caught by the verify] gasManager named in a new test comment**
- The first Task 1 verify failed (exit 1) because my new header comment in ethersV6BigIntArithmetic.test.ts named gasManager. I reworded it, and the verify passed as written.

---

**Total deviations:** 5 (1 register-record fix, 1 blocking test-file/verify adaptation, 1 dead-code consequence, 1 docs/comment accuracy, 1 self-caught wording error)
**Impact on plan:** deletions and comments only. No behavior change, no recording touched, census unchanged, and no assertion of a live function was loosened.

## Issues Encountered

- **D-STOP-THE-LINE check:** no file under test/realpath/recordings/, contracts/ or the Ignition record changed. check:commits RESULT PASS with 0 violations. Census: 17 sites, floor 17, 0 problems, before and after every deletion. None of the deleted functions held a counted signing site (simulateSwap was a staticCall), so no floor change and no removed-site list for the W3 record.
- No test/realpath/triage file was touched, so `check.ts --stage phase24` was not needed. Every proof-hashed `// prettier-ignore` line is unchanged.
- `git add -- <deleted path>` refused a path already removed by `git rm`. The commit pathspec still included it, and the retry committed correctly. Nothing was committed by the failed attempt.

## Known Stubs

None.

## Threat Flags

None. Deletions only, with no new surface.

## User Setup Required

None.

## Next Phase Readiness

- **25-21 should also record AUD-BUY-024** (`set-triage.ts --id AUD-BUY-024 --phase 25 --outcome fixed --fix-commit cf065a5446e47dcdde8549439ecb3913ee4b5d0e`). Its Task 1 lists only AUD-TX-013, AUD-ANTIRUG-014, AUD-BUY-026 and AUD-EXIT-012 (+ AUD-BUY-009). Fix commits (each message has the exact `Fixes: <ID>` line): AUD-TX-013 `b788a77720cc46a55b123feee09884df16b6b85e`, AUD-ANTIRUG-014 `e689c7f53ad5343b63083c103c4075f556fbfb4c`, AUD-BUY-024 `cf065a5446e47dcdde8549439ecb3913ee4b5d0e`, AUD-BUY-026 `8647b9651c4c4683fce965ebfef4ec77f2cc373b`, AUD-EXIT-012 `5a4ce07486fb8d2447a655fbfcb4733e11b51a0a`.
- For knip at zero (25-20): every file, export and mock this plan made dead was removed. The inert mock-factory keys in botWiring, killswitchCheckpoints and pauseFlow are listed in deferred-items.md. knip does not read them.
- W3 continues with 25-15.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND (ancestors of HEAD): b788a777, 29f6fab2, e689c7f5, cf065a54, 8647b965, 5a4ce074, 0aa394dc, 71eee7c4
- GONE: src/utils/gasManager.ts, src/anti-rug/raceTelemetry.ts, src/utils/pairDiscovery.ts, test/unit/anti-rug/raceTelemetry.test.ts, test/unit/tokenSafety.test.ts (every deletion intended)
- Exact `Fixes:` lines found for AUD-TX-013, AUD-ANTIRUG-014, AUD-BUY-024, AUD-BUY-026 and AUD-EXIT-012
- Task 1 and Task 3 verify exit 0 as written; Task 2 verify exit 0 with helpers.smoke.test.ts in place of the deleted test (deviation 2); format:check and check:commits pass
