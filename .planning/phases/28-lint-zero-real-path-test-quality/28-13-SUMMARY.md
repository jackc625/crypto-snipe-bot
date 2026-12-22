---
phase: 28-lint-zero-real-path-test-quality
plan: 13
subsystem: testing
tags: [wave-gate, vitest, recordings, dependency-cruiser, check-sizes]

requires:
  - phase: 28-lint-zero-real-path-test-quality
    provides: "28-05..28-12 typed contract reads, OD-20 check, src lint, src/dashboard index access"
provides:
  - "W1 wave gate record (gate/W1-GATE-RESULT.json) passed under the operator's 39-file ruling"
  - "Six defects from this wave fixed (env-read scan, stale NOT_SETTINGS entry, duplicate textOr, R-FRAGMENT import, two size limits, telegram listener test timing)"
  - "Validation map rows QUAL-02, QUAL-03, QUAL-07 (src/dashboard) green"
affects: [28-14, 28-15..28-29, 28-34]

actuals:
  tokens: 7000
  tasks: 2
  commits: 8
plan_head_before: 181d9b0c3caf092e23f00042b18949293ae0d323
plan_head_after: d8e0b187cf5f2db9bdd1624066fa577a742e158b

tech-stack:
  added: []
  patterns:
    - "A test that drives a void listener wrapping an async handler waits one real setImmediate (captured before fake timers) before asserting"

key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/gate/W1-GATE-RESULT.json
  modified:
    - src/chain/registry.ts
    - src/anti-rug/registry.ts
    - src/anti-rug/detectorLog.ts
    - src/anti-rug/detector.ts
    - src/anti-rug/rugEvents.ts
    - src/anti-rug/signals/evaluate.ts
    - src/submission/mev/bids.ts
    - src/submission/mev/passthrough.steps.ts
    - src/submission/mev/reconciliation.ts
    - src/infra/concurrency/nonceAuthority.ts
    - src/exit/partialSell.steps.ts
    - test/unit/envExampleReadSync.test.ts
    - test/unit/telegramListener.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md

key-decisions:
  - "W1 judged under the operator ruling (2026-12-21, Allow those 39): every failed file is on gate/W1-ALLOWED-FAILURES.txt and every other step exited 0 or null, so gate_fail_after_ruling 0; wave-gate.sh not edited"
  - "offBlockListener moved into src/anti-rug/registry.ts (its log has the same antiRug:detector bindings), not re-exported through detectorLog.ts"

patterns-established:
  - "Wave gate record carries allowed_failures, allowed_failures_ruling and gate_fail_after_ruling when an operator ruling allows failures"

requirements-completed: [QUAL-02, QUAL-03, QUAL-07]

coverage:
  - id: D1
    description: "W1 wave gate passed under the operator's allowed-failures ruling (recordings compared, commits, census, smoke, deps, sizes, format, lint, CI checks)"
    requirement: QUAL-01
    verification:
      - kind: other
        ref: "bash .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh W1 /c/Users/jackc/AppData/Local/Temp/csb-28-W1-r2"
        status: pass
    human_judgment: false
  - id: D2
    description: "QUAL-03 contract-result tests green at W1"
    requirement: QUAL-03
    verification:
      - kind: unit
        ref: "test/unit/infra/contractRead.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/contractResult.test.ts"
        status: pass
    human_judgment: false

duration: 29min
completed: 2026-12-22
status: complete
---

# Phase 28 Plan 13: W1 Wave Gate Summary

**W1 passed on its second run (head `eacca1b3`) under the operator's 39-file ruling. All 114 failed tests are in 25 of the allowed files, recordings compared equal, census 17. The first run (`181d9b0c`) failed six checks outside the ruling; each was traced to a commit from this wave and fixed in its own commit.**

## Performance

- **Duration:** 29 min
- **Started:** 2026-12-22T02:22:17Z
- **Completed:** 2026-12-22T02:51:01Z
- **Tasks:** 2
- **Files modified:** 15

## Gate runs

| Run | Head | Suite (files / tests / passed / failed / skipped) | Wall | Steps failed | Result |
|-----|------|------|------|------|------|
| 1 | `181d9b0c` | 530 / 3353 / 3235 / 118 / 0 | 455 s | suite, check:deps, check:sizes --files, check:sizes --functions | 3 failed files outside the list plus 3 failed steps: fixed |
| 2 | `eacca1b3` | 530 / 3353 / 3239 / 114 / 0 | 448 s | suite only (allowed files) | `gate_fail` 1 as the script computes it, `gate_fail_after_ruling` 0 |

Run 2 detail: verify-prod-untouched verdict `untouched`, ledger ok. check-recordings-compared, check-realpath-mocks, check-vi-mock-paths, both census checks, check-commit-taxonomy, check:smoke (36 of 36), check.ts triage, check:deps (0 violations), both size checks, format:check, lint (report mode), check:pins, .todo ban, root-docs ban, contracts tsc and the clean check all exited 0. check:type-coverage (until 28-44) and check-coverage-floors (W4/W4R only) are null. Census line: `check-signing-census: 17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 20 by census; message-signing 1; files src 256, scripts 35; 0 problem(s)`.

**Allowed files that failed (25, 114 tests):** detectorEvaluator 18, noDoubleBuyReconcile 13, exitInclusionLadder 8, multiSignalEnd2End 7, antiRugReason 7, lpBaseline 6, deliberateBuyArmMonitoring 6, exitEngineSell 5, exitEngineZeroBalance 5, opEnrichment 5, botWiring 4, killswitchCheckpoints 4, deliberateBuyAffordability 4, v3HoneypotIntegration 3, exitFailedHeldResume 3, failedExitBalanceTruth 3, noDoubleSellReconcile 3, snipeFailClean 2, isLiquidityLockedForChain 2, v2HoneypotIntegration 1, exitWorkerRealPath 1, partialSellDecoupled 1, pollTelemetry 1, inclusionReconciliation 1, simulateSwapForChain 1. The per-file record is in `gate/W1-GATE-RESULT.json` `allowed_failures`.

**Allowed files that passed (14):** wsReconnectBackfill, mevStrategies (integration), pauseFlow, txManager, v3LiquidityWait, chainRestart, exitWorker, helpers.smoke, flashbotsBundleHash, flashbotsMultiBuilder, provider, checkTokenMetadataForChain, hasMaxWalletOrTxLimitsForChain, isLiquiditySufficientForChain.

**Unhandled errors (2, both runs):** `TypeError: Cannot read properties of undefined (reading 'catch')` at `src/infra/escalate.ts:43` via `src/app/resumeExit.ts:143`, from `test/unit/bot/exitFailedHeldResume.test.ts`. That file is on the allowed list, and its notifier fake returns undefined where `sendCtxAlert` returns a promise. It is rewritten in 28-15..28-29. The fault is in the test's fake, not in `src/`.

## Accomplishments

- W1 recorded: `gate/W1-GATE-RESULT.json` (run 2) with `allowed_failures`, `allowed_failures_ruling` and `gate_fail_after_ruling` 0.
- Six defects from this wave fixed. Each is graded as a gate failure caused by this wave (sections 4 and 8 of 28-EXECUTION-RULES.md): none changes what the bot does, and none is S0/S1.
- 28-VALIDATION.md: QUAL-02, QUAL-03 (both rows) and QUAL-07 (src/dashboard) are green with their commits, and a W1 line is under Sampling Rate.

## Task Commits

1. **Task 1: run the W1 gate.** Fixes `4c63907f`, `382d7365`, `0ff562ce`, `6f37e30f`, `3c9ae377`, `eacca1b3`; record `8cf74afd` (docs)
2. **Task 2: record W1 in the validation map.** `d8e0b187` (docs)

## Deviations from Plan

### Auto-fixed Issues (run 1 failures outside the ruling)

**1. [Rule 1 - Bug] Env-read scan could not resolve the chain registry's template reads (28-12)**
- **Found during:** Task 1, run 1, `test/unit/envExampleReadSync.test.ts` reported "src/config/envRead.ts:14 readEnvText: process.env[key]" as unresolved.
- **Cause:** 49d52226 changed `for (const chainName of VALID_CHAIN_NAMES) { const template = CHAIN_TEMPLATES[chainName]` to `for (const [chainName, template] of Object.entries(CHAIN_TEMPLATES))`. The scan cannot resolve a destructured entry. Iteration order is the same (`VALID_CHAIN_NAMES = Object.keys(CHAIN_TEMPLATES)`).
- **Fix:** the loop reads the template by name again. A missing template throws by name; it is always set, and VALID_CHAIN_NAMES is the one place that guarantees it.
- **Commit:** `4c63907f` typing(28-13)

**2. [Rule 1 - Bug] Stale NOT_SETTINGS entry CSB_MUTANT_SPEC (28-03)**
- **Cause:** 417f69b0 deleted the red-proof scripts that read it, and the test entry stayed behind.
- **Fix:** the entry is removed. **Commit:** `382d7365` test(28-13)

**3. [Rule 1 - Bug] Same function body twice under src/ (domainLayout AC-3, from 28-10)**
- **Cause:** b1ea8887 wrote an identical `textOr` in `mev/bids.ts:98` and `mev/passthrough.steps.ts:37`.
- **Fix:** bids.ts exports it, reconciliation.ts re-exports it with the other bids helpers, and passthrough.steps imports it. **Commit:** `0ff562ce` lint(28-13)

**4. [Rule 1 - Bug] check:deps fragment-detector violation (28-09)**
- **Cause:** b35caa60 had `src/anti-rug/registry.ts` import `offBlockListener` from `detectorLog.ts`, which is a piece of the detector's split (R-FRAGMENT).
- **Fix:** offBlockListener moved into registry.ts. Its `log` has the same `antiRug:detector` bindings, so the log line is unchanged. detector, rugEvents and signals/evaluate now import it from the registry. **Commit:** `6f37e30f` lint(28-13)

**5. [Rule 1 - Bug] Size limits exceeded after the formatter expanded braced arrows (28-11, 28-05)**
- **Cause:** `nonceAuthority.ts` was at 401 code lines (limit 400), and `partialFinalityHandler` at 125 (limit 120).
- **Fix:** the run-hold bound callback is now a named const (same call, same arguments). Both balanceOf reads call `walletTokenBalance`, which returns the same `readContract` promise, so the await count is unchanged. **Commit:** `3c9ae377` lint(28-13)

**6. [Rule 1 - Bug] telegramListener multi-chain routing test failed (28-09)**
- **Cause:** since ea038990 the client's listener returns void and runs the async handler behind it, so the test's `await eventHandler(...)` stopped waiting for routing. Production behavior is unchanged: gramjs 2.26.22 `_handleUpdate` calls `_dispatchUpdate` without awaiting it.
- **Fix:** `dispatch()` delivers the message, then waits one real `setImmediate` (captured before the file fakes the timers) at all five call sites, so the negative assertions also see the finished handler. ESLint problem count on the file is the same as HEAD (28; test/ is not cleaned yet).
- **Commit:** `eacca1b3` test(28-13)

Per-commit checks for the fixes: own test files (7 unit and 2 realpath files, all passed), `npm run typecheck` exit 0, ESLint on the changed files (clean apart from the telegram test's existing 28), plus check:deps and check:sizes, the two checks being fixed.

### Other deviations

**7. Verify one-liner adapted to the ruling (orchestrator note 1).** The plan's `<automated>` check requires `gate_fail===0` and `suite.failed===0`, which the 39-file ruling makes impossible at W1. The check used instead: wave W1, `gate_fail_after_ruling===0`, `suite.tests>0`, `suite.failed` equal to the sum of `allowed_failures`, and every `allowed_failures` file on `W1-ALLOWED-FAILURES.txt`. It printed "verify ok". The acceptance criterion holds: check-recordings-compared, check-commit-taxonomy, check-signing-census and check:smoke each exited 0.

**8. Second gate run.** The plan allows exactly one re-run after a fix. Run 2 used outdir `csb-28-W1-r2` so the run 1 outputs stay as evidence. No third run.

**Total deviations:** 6 auto-fixed (Rule 1), 2 process notes. **Impact:** each fix restores a check this wave broke, and none changes bot behavior. The real-path recordings compared equal in both runs.

## Issues Encountered

- None beyond the run 1 failures above.

## User Setup Required

None.

## Next Phase Readiness

- W2 (28-34) requires zero failures: the 25 failing allowed files (and the 14 that already pass) are rewritten in 28-15..28-29. That includes exitFailedHeldResume's notifier fake, which causes the 2 unhandled errors.

---
*Phase: 28-lint-zero-real-path-test-quality*
*Completed: 2026-12-22*

## Self-Check: PASSED
