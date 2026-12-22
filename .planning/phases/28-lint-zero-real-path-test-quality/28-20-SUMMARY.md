---
phase: 28-lint-zero-real-path-test-quality
plan: 20
subsystem: testing
status: complete
tags: [realpath, flashbots, bloxroute, passthrough, txManager, reconciliation, fake-ban]

requires:
  - phase: 28-19
    provides: the W2 rewrite pattern (real-path module tests, PENDING removal, list updates)
provides:
  - test/realpath/modules/submission/ (six test files, 28 cases, and the shared sendRun.ts helpers)
  - relay call HTTP headers on the harness RelayEntry (test/realpath/harness/chain.ts)
  - AUD-TESTI-003, AUD-TESTU-004, AUD-TESTU-009, AUD-TESTU-011 closed
affects: [28-21, 28-22, 28-34]

actuals:
  tokens: 69700
  tasks: 3
  commits: 7
plan_head_before: 8d82dfd0b6182e1cce49af851bd69e821410fa85
plan_head_after: 77f9bb0f3393dacc497d82223c9d5e4796ad8ef9

tech-stack:
  added: []
  patterns:
    - "Submission module tests send through createMevStrategy(sc.ctx.chain) or sendTxWithRetry inside the graph's real withNonceLock and read what the node or relay recorded"

key-files:
  created:
    - test/realpath/modules/submission/sendRun.ts
    - test/realpath/modules/submission/flashbotsBundleHash.test.ts
    - test/realpath/modules/submission/flashbotsMultiBuilder.test.ts
    - test/realpath/modules/submission/inclusionReconciliation.test.ts
    - test/realpath/modules/submission/inclusionReconciliationConfig.test.ts
    - test/realpath/modules/submission/mevStrategies.test.ts
    - test/realpath/modules/submission/txManager.test.ts
  modified:
    - test/realpath/harness/chain.ts
    - test/unit/mevStrategies/inclusionReconciliationConfig.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/23-test-safety-net-harness-triage-characterization/deferred-items.md
  deleted:
    - test/unit/mevStrategies/flashbotsBundleHash.test.ts
    - test/unit/mevStrategies/flashbotsMultiBuilder.test.ts
    - test/unit/mevStrategies/inclusionReconciliation.test.ts
    - test/integration/mevStrategies.test.ts
    - test/integration/txManager.test.ts
    - test/helpers/passthroughWallet.ts

key-decisions:
  - "The sell-ceiling assertion of AUD-TESTU-011 is a real-path case (test/realpath/modules/submission/inclusionReconciliationConfig.test.ts); the unit config file cannot reach a real strategy without fakes"
  - "The harness keeps a relay call's HTTP headers on its RelayEntry so the X-Flashbots-Signature check of the old multi-builder file survives the rewrite"
  - "AUD-TESTI-003's never-mined case asserts the bounded step today's code takes (a replacement on the same nonce within PUBLIC_TX_WAIT_MS, then the replacement reconciled), not a time-out: since Phase 24 a never-mined public transaction is replaced, not given up"
  - "The Flashbots missing-bundleTransactions case is deleted as unreachable on the real path (the library builds that list from the bundle it signed); the guard stays in src"

patterns-established:
  - "Count signed attempts by the library's own eth_sendBundle calls (no builders field), not by distinct hashes: a later send at the same nonce and tip signs the same bytes"

requirements-completed: [TEST-06, TEST-07]

duration: 15min
completed: 2026-12-22
---

# Phase 28 Plan 20: submission tests on the real path

**Five fake-based MEV strategy, bundle, reconciliation and txManager test files (54 cases) are now six real-path files in test/realpath/modules/submission/. The real Flashbots, bloXroute and passthrough strategies, the real V2/V3 snipe handlers and sendTxWithRetry run against the fake node and relay, including never-mined, status-0, replaced and reorged cases. Four findings closed.**

## Performance

- Started 2026-12-22T05:09:16Z, finished 2026-12-22T05:24:28Z (about 15 min)
- 3 tasks, 7 commits; PENDING went from 106 to 101 entries (the five Table B files)

## Accomplishments

- **flashbotsBundleHash** (1 case): the logged `flashbots.bundle.included` bundle hash equals keccak256 of the signed transaction hashes the relay recorded. The mined hash and block are logged. The log text carries neither the raw transaction nor the auth key.
- **flashbotsMultiBuilder** (4 cases):
  - the fan-out wire bodies: the default and overridden builders, head+1..head+3, and the one signed transaction
  - the X-Flashbots-Signature header, verified against the auth key's address
  - the stats log
  - WR-01: the handle is written before a relay error on the second fan-out call
- **inclusionReconciliation** (8 cases):
  - the real V2 snipe and the real V3 snipe run to a landed buy, and the trades row holds the signed hash. The V3 snipe signs nothing while another op holds the real wallet lock.
  - the V2 safety simulation is an eth_call only. tokenSafety does not export hasHighTransferTaxForChain, and no src/ code names it.
  - CR-01 on all three strategies: the signed fee stays at the buy ceiling even when the market rate is far above it.
  - sendTxWithRetry: a bundle mined reverted, and a buy that cannot be afforded.
- **inclusionReconciliationConfig** (1 new real-path case): a real private sell signs at MEV_SELL_MAX_PRIORITY_FEE_GWEI (7 gwei), not at the 30 gwei buy ceiling. In the unit file, the header is corrected, env goes through vi.stubEnv, two needless casts are gone, and its 25 cases stay.
- **mevStrategies** (7 cases):
  - each strategy is built by createMevStrategy from the scenario chain, and its health is checked with and without its key or header
  - the Flashbots nonce and head+1 target
  - the bloXroute relayed body and hash
  - passthrough: mined, never mined (replaced, then reconciled), and status 0
- **txManager** (7 cases):
  - the returned hash
  - maxRetries + 1 attempts, with an explicit value and with the default
  - the same re-read nonce on every attempt
  - the gas multiplier on the signed tip
  - a relay refusal and a simulated revert, neither resent
  - a landed send reorged out: `mev.inclusion.reorged` (reorged-out) is logged and alerted
- 28-PRUNE-LIST.md accounts for all 54 cases: unit −28, integration −26, realpath +28. Merged and covered cases have one row each. 28-FAKES-LIST.md rows are updated.

## Task Commits

1. Task 1: `4f65bf9d` test(28-20): flashbotsBundleHash on the real library
2. Task 2: `c40bbb7a` test(28-20): flashbotsMultiBuilder on the real path; `8b17a20f` test(28-20): inclusionReconciliation on the real path (Fixes: AUD-TESTU-009, AUD-TESTU-004); `714b0801` test(28-20): inclusionReconciliationConfig on the real path (Fixes: AUD-TESTU-011)
3. Task 3: `7d777753` test(28-20): mevStrategies on the real path (Fixes: AUD-TESTI-003); `7f0271a0` test(28-20): txManager on the real path; `77f9bb0f` docs(28-20): close AUD-TESTI-003, AUD-TESTU-004, AUD-TESTU-009, AUD-TESTU-011

## Findings

- Closed (section 9; set-triage `--phase 28 --outcome fixed`; `check.ts --stage triage` RESULT PASS): AUD-TESTI-003 (7d777753), AUD-TESTU-004 (8b17a20f; its V2 and sell halves are 28-18's buyNonceLock and sellNonceLock), AUD-TESTU-009 (8b17a20f), AUD-TESTU-011 (714b0801).
- Noted, not closed here: AUD-TESTI-002 closes in 28-22 with wsReconnect, and test/helpers/mockProvider.ts stays until wsReconnect and test/unit/helpers.smoke.test.ts stop importing it. AUD-TESTU-013 closes in 28-21; its two headers are fixed here.
- No new finding: every rewritten case passed on the real code.

## Deviations from Plan

1. **[Rule 3 - Blocking] Harness records relay request headers.** The old multi-builder case checked the X-Flashbots-Signature header, and the harness kept only the JSON body. `test/realpath/harness/chain.ts` now passes the FetchRequest headers through `Via` to an optional `RelayEntry.headers` field (12 lines). The timeline record is unchanged. This change is a test-harness edit, not a gate or checker script.
2. **[Rule 3] The sell-ceiling assertion is a real-path file.** The plan put the AUD-TESTU-011 assertion in the unit config file. A unit test cannot reach a real strategy without the fakes the phase removes, so the case is `test/realpath/modules/submission/inclusionReconciliationConfig.test.ts`. The unit file's header points to it.
3. **[Rule 3] Lint-clean the unit config file.** The plan's verify lints `test/unit/mevStrategies/inclusionReconciliationConfig.test.ts`, which had 9 errors before this plan: two needless `as never` casts, dynamic env deletes, and `void` statements. They are fixed by env through vi.stubEnv/vi.unstubAllEnvs (section 7), dropping the casts, and filtering the gas object. No assertion changed. Its one remaining stand-in cast (a chain with no tip schedule) and its PENDING entry are 28-40's.
4. **test/fixtures/txManager.fixtures.ts is kept**, because test/unit/helpers.smoke.test.ts imports it. test/helpers/passthroughWallet.ts was used only by the deleted integration file, so it is deleted.

## Checks run

- Each new or rewritten test file ran once: flashbotsBundleHash 1/1, flashbotsMultiBuilder 4/4, inclusionReconciliation 8/8, inclusionReconciliationConfig realpath 1/1 and unit 25/25, mevStrategies 7/7, txManager 7/7. Re-runs were limited to a file or case edited after its run: inclusionReconciliation once after its simulation-target and lint fixes; the mevStrategies health cases after they moved from scenario overrides to vi.stubEnv; the txManager retry case and revert case after their edits.
- `npm run typecheck` exit 0. `--noUncheckedIndexedAccess` gives 0 errors in test/realpath/modules/submission and the unit config file.
- ESLint (`no-unnecessary-condition` off) is clean on test/realpath/modules/submission and the unit config file. The changed lines of chain.ts add no problem; the harness's pre-existing problems belong to 28-43.
- `npm run check:realpath-mocks`: 0 violations, 101 PENDING, 0 stale.
- `check.ts --stage triage`: RESULT PASS.

## Known Stubs

None.

## Self-Check: PASSED
