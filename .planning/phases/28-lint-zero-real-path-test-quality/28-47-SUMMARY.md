---
phase: 28-lint-zero-real-path-test-quality
plan: 47
subsystem: testing
tags: [stryker, mutation-testing, TEST-09]
status: complete
requires: [28-46]
provides:
  - stryker/run.sh, which runs Stryker 10.2.0 on named modules in a throwaway clone
  - first-run reports for the six calculation modules
  - 28-MUTATION.md, one classified row per change no test noticed
affects: [28-48, 28-49]
tech-stack:
  added: []
  patterns:
    - "Stryker is installed only in the clone at C:/Users/jackc/AppData/Local/Temp/csb-28-stryker, never in package.json"
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/vitest.config.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/{minOut,amounts,affordability,gasMath,strategyMath,sellFloor}.json
    - .planning/phases/28-lint-zero-real-path-test-quality/stryker/reports/
    - .planning/phases/28-lint-zero-real-path-test-quality/28-MUTATION.md
  modified: []
key-decisions:
  - "28-47: Stryker's timeoutMS is 60000 in every module file; at the default 5000, 20 changes no test noticed were counted as detected by timeout"
  - "28-47: the Stryker runs set CI=1, so the property tests use their fixed seed and the results can be repeated"
  - "28-47: alert wording and log ops count as 'needs a test'; wording of thrown errors, log messages and timeout labels is 'cannot matter'"
requirements-completed: [TEST-09]
coverage:
  - id: D1
    description: "One Stryker run per calculation module, each with mutants, from a clone without .env or data/ (AC-32, AC-34)"
    requirement: TEST-09
    verification:
      - kind: other
        ref: "bash .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh minOut; run.sh amounts affordability gasMath strategyMath sellFloor"
        status: pass
    human_judgment: false
  - id: D2
    description: "28-MUTATION.md has one classified row with an owning plan per survived or no-coverage mutant"
    requirement: TEST-09
    verification:
      - kind: other
        ref: "rows per module equal survived plus no coverage in its report (12, 46, 6, 108, 71, 79)"
        status: pass
    human_judgment: false
duration: 47 min
completed: 2026-12-22
estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 400000 # 384000 of it is Stryker's generated reports; the rest of the diff is 16000
  tasks: 3
  commits: 4
plan_head_before: 20724290b74bea2c1cfb882ff36eb26ae34b085f
plan_head_after: f7221c1e46123a87b4a203f4754612b031a4ea12
---

# Phase 28 Plan 47: First mutation run Summary

Stryker made 896 small breaks in the six calculation modules. The tests caught 574. `28-MUTATION.md` lists the other 322: 259 need a test and 63 cannot matter, each with its reason.

- **minOut:** 60 mutants, 48 killed, 0 timeout, 6 survived, 6 no coverage. Score 80.00. 5 need a test.
- **amounts:** 121 mutants, 75 killed, 0 timeout, 39 survived, 7 no coverage. Score 61.98. 30 need a test.
- **affordability:** 66 mutants, 60 killed, 0 timeout, 5 survived, 1 no coverage. Score 90.91. 4 need a test.
- **gasMath:** 274 mutants, 166 killed, 0 timeout, 82 survived, 26 no coverage. Score 60.58. 87 need a test.
- **strategyMath:** 180 mutants, 109 killed, 0 timeout, 50 survived, 21 no coverage. Score 60.56. 67 need a test.
- **sellFloor:** 195 mutants, 116 killed, 0 timeout, 63 survived, 16 no coverage. Score 59.49. 66 need a test.

No survivor shows wrong code, so no finding was registered. `src/` and `test/` are unchanged.

## What 28-48 and 28-49 should know

- **Gaps in money decisions:**
  - `gasPriceCeiling`'s refusal of a missing ceiling
  - the tip clamp and the zero gas limit guard in `computeAffordablePriorityFee`
  - the whole-number pattern in `amounts.ts`
  - the zero and negative guards in `sellQuoteForFloor`
  - the stored sell tax, token decimals and trailing flag in `deserializeExitState`
- **Code no listed test runs:** `v2QuoteOut` (minOut), `markTargetsCompleted` (strategyMath), the failed `eth_gasPrice` refusals (gasMath), the anti-rug requote failure (sellFloor).
- **Re-running:** `bash .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh <module>...`. It deletes and re-clones the one fixed folder, and the clone is of HEAD, so commit new tests first. Add new test files to the module's list in `run.sh`. sellFloor took 16 minutes, the other five 14 together.
- The clone is still on disk.

## AC-34

`run.sh` checks the clone before the install and before each module, and stops if `.env` or `data/` exists. Every check printed "no .env and no data/". The tests ran under `test/rails/setup.cjs`. `grep -c stryker package.json` is 0, and there is no `stryker-setup` file in the repository.

## Task commits

1. `3f308c25` chore: run script and config
2. `1030ddc7` docs: minOut report
3. `12c3c63e` docs: the other five modules, their configs and reports
4. `f7221c1e` docs: `28-MUTATION.md`

## Deviations from Plan

1. **[Rule 3 - Blocking] A second run of three modules, for a setup reason.** With Stryker's default 5 s timeout, amounts, affordability and gasMath reported 20 timeouts, which count as detected. A mutant no test notices has to run every covering test, and that took longer than the limit under six processes. I stopped the run during strategyMath, set `timeoutMS` to 60000 and ran the five modules again. All 20 were really undetected, among them the ceiling guard at `gasMath.ts:61`. minOut had no timeout and was not run again; its config has the new value for 28-49.
2. **More test files than the plan lists**, where an existing file is about the module:
   - amounts: AUD-DB-002
   - affordability: riskAndFees
   - gasMath: riskAndFees, exitAffordability, AUD-TX-019, AUD-BUY-029
   - sellFloor: contractResult, exitPricing, AUD-API-004, AUD-EXIT-002, -007, -037
3. **CI=1 in `run.sh`.** The property tests otherwise draw a fresh seed, which would make the results unrepeatable. It also stops a mutant from writing recordings. Ordinary local runs still use a fresh seed (D-17).
4. **The test lists are in `run.sh`**, not in the module JSON files, because the Vitest config reads them from the environment.

No change to what a gate or checker accepts.

## Checks

The three plan verify commands pass. No test suite was run outside Stryker. Typecheck and ESLint were not run, because no file they cover changed.

## Self-Check: PASSED
