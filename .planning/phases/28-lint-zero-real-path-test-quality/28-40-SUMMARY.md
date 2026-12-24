---
phase: 28-lint-zero-real-path-test-quality
plan: 40
subsystem: test/unit
status: complete
tags: [lint, noUncheckedIndexedAccess, stand-in-casts, must, real-path]
requires: [28-39]
provides: [test/unit lint-clean (cond rule aside), test/unit index-clean, no test/unit PENDING entry]
affects: [28-41, 28-43, 28-45]
tech-stack:
  added: []
  patterns:
    - "must(value, '<what>') for every index read and non-null assertion"
    - "a real chain context (buildChainRegistry, createChainContext) instead of a hand-built one cast to ChainContext or any"
    - "test/helpers/loopbackRpc.ts: a loopback JSON-RPC node behind a real JsonRpcProvider for unit code that reads the chain"
key-files:
  created:
    - test/helpers/loopbackRpc.ts
    - test/realpath/modules/anti-rug/allowlist.test.ts
    - test/realpath/modules/submission/gasMultiplier.test.ts
    - test/realpath/modules/submission/gasPriceCeiling.test.ts (moved from test/unit/mevStrategies/)
    - test/realpath/triage/AUD-TX-077.test.ts
    - .planning/audit/findings/AUD-TX-077.json
  modified:
    - test/unit/** (rails, ci, anti-rug, config, env, exitEngine, fixtures, guards, infra, mevStrategies, utils, top level)
    - test/fixtures/receipt.fixtures.ts
    - scripts/check-realpath-mocks.ts (PENDING entries removed only)
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
decisions:
  - "Stand-in casts are replaced by real values: the real chain context, a real JsonRpcProvider on a loopback node (unit) or the scenario's fake node (realpath); cases whose code needs a signing wallet and fee market moved to test/realpath/modules/ (D-07)"
  - "A typed rewrite that shows an assertion was wrong is a finding: AUD-TX-077 (S4) registered with a knownBug triage test, owner phase 29"
metrics:
  duration: "about 3 h"
  completed: 2026-12-22
actuals:
  tokens: 46959
  tasks: 3
  commits: 8
plan_head_before: f4f51fbcbf99331d551db1479e03311ff744f15f
plan_head_after: 0374f9a235a99d1b9044212a6062582d0cfc30bd
---

# Phase 28 Plan 40: test/unit lint, index and cast clean-up Summary

Every file under test/unit now reports no ESLint problem apart from no-unnecessary-condition and no error under `tsc --noUncheckedIndexedAccess`. The 10 test/unit cast-only PENDING entries are gone. Each stand-in cast was replaced by a real value: the real chain context, a real ethers provider or Log, or the real-path harness. One assertion that only passed on a hand-built provider turned out to be wrong, and it is registered as AUD-TX-077.

## Counts (test/unit)

| | Before (f4f51fbc) | After (0374f9a2) |
|---|---:|---|
| ESLint problems, cond rule off | 403 | 0 |
| tsc --noUncheckedIndexedAccess errors | 168 | 0 |
| PENDING entries / stand-in casts | 10 / 57 | 0 / 0 |

PENDING now holds 3 entries, all for 28-41: test/helpers/botModules.ts, test/integration/fixtures/startupFailureChild.ts and test/integration/rails/notifierRefusalIntegration.test.ts.

## Tasks

| Task | Commit | What |
|---|---|---|
| 1 (tracer) rails, ci | 686ea6c2 | Lint and index fixes. notifierRefusal now uses the real eth chain context. The tracer verify passed once, then the work expanded to the other folders. |
| 2 subfolders | d1d830f3, eec61314, 389d37d0, 8ad6336a | anti-rug + mevStrategies (casts, see below), config, env, then exitEngine/fixtures/guards/infra/utils. api, app and bot no longer exist. |
| 3 top level | e38044a7, 60a292b3, 0374f9a2 | Stand-ins in botNodeFloor, nodeFloor, logRange, thirdPartyHttpFence, bytecodeScan, honeypotTaxThreshold and receiptDecoder replaced. AUD-TX-077 registered. Then the rest of the top-level files, and ESLint plus flagged tsc run over all of test/unit. |

## Casts replaced (28-FAKES-LIST rows marked)

- **circuitBreaker:** the real eth/bsc chain context, spread with the breaker's two settings.
- **notifierRefusal:** the real eth chain context.
- **inclusionReconciliationConfig:** the shipped Base gas settings with the two tip-schedule keys deleted. This is the same missing-key condition as before, with no cast.
- **botNodeFloor, nodeFloor:** the process.exit spies are typed without a stand-in cast, using the `undefined as never` return already used in 28-37/28-38.
- **logRange:** real `ethers.Log` objects on a provider that is never contacted.
- **thirdPartyHttpFence, bytecodeScan, honeypotTaxThreshold, receiptDecoder:** a real JsonRpcProvider on the new loopback node (test/helpers/loopbackRpc.ts), with the real eth chain context where the code takes one. bytecodeScan's logger is a real pino logger whose lines are kept. These last three were cast to `any`, which the gate does not list, but the lint required the fix.
- **Moved to the real-path suite (D-07), 14 cases:**
  - allowlist's 5 verifyAllowlistAtStartup cases;
  - gasMultiplier's 5 strategy cases (7, 8, 9, 9b, 10);
  - all 4 gasPriceCeiling cases.

  The expected values did not change, and all of them pass on the real provider, wallet and strategies. The 28-PRUNE-LIST tally and notes are updated: unit 959→958, realpath 1556→1557 after the receiptDecoder move.

## Deviations from Plan

1. **[Rule 1 - Bug] Autofix and assertion pitfalls under the index flag.**
   - `String()` on argv was kept by reading argv with `.at(2)` (readTimingChild, initLoggerChild).
   - A `ts.isX(must(...))` guard does not narrow the value used after it, so the guard and the use were restructured around a local (forkShellOnly, entryEnvFirst).
   - One cast I removed by mistake (`HDNodeWallet` as `Wallet`) was replaced by a real `ethers.Wallet` (forkCaptureRelay).
2. **thirdPartyHttpFence uses real timers.** The fake clock's runAllTimersAsync fired the real provider's request timeout before the loopback answer arrived. The lock gate makes one attempt per provider, so nothing needs the fake clock.
3. **receiptDecoder's two retry cases wait the decoder's real 2 s.** The receipts come over a real socket, so the fake clock cannot drive them.
4. **Fixture inputs a real provider cannot carry:**
   - The malformed-WETH-log fixture's data changed from the non-hex `'0xnotvalidhexdata'` to `'0x1234'`. The topic is still unknown. A real provider rejects non-hex data before the decoder sees it.
   - bytecodeScan Test 5 answers upper-case digits after a lower-case `0x`. ethers' hexlify refuses a `0X` prefix.
5. **New shared helper test/helpers/loopbackRpc.ts,** used by four unit files. It is a test fixture, not a gate or checker, and has no self-test.
6. **Gate and checker scripts:** only PENDING entries were removed from scripts/check-realpath-mocks.ts.

## Findings

- **AUD-TX-077 (S4, capital none, owner phase 29):** decodeReceipt's null-gas-price guard never fires through ethers 6.17. ethers fills a missing gas price with 0n, so a receipt with no effective gas price, whose transaction also has none, is recorded with gas cost "0" and no warning.
  - The unit case asserting null passed only on a hand-built provider. It moved to test/realpath/triage/AUD-TX-077.test.ts as a knownBug.
  - Recorded with set-triage (confirmed); `check.ts --stage triage` passes (RESULT PASS, fail=0).
  - No S0 or S1 was found.

## Checks run (each once per commit, output to files)

| Check | Result |
|---|---|
| Changed test files | All pass: Task 1 20 files / 170 tests; Task 2 16 unit / 299 tests plus the 3 new realpath files / 14 tests; Task 3 cast set 7 files, then 20 files / 290 tests. The AUD-TX-077 triage test passes. |
| `npm run typecheck` | Exit 0 at every commit |
| `npm run check:realpath-mocks` | 0 violations, 0 stale entries |
| ESLint `--max-warnings=0`, cond rule off | 0 over test/unit and over the new helper and realpath files |
| `tsc --noUncheckedIndexedAccess` | 0 errors under test/unit |

No full suite was run (that is the W3 gate, 28-45).

## Known Stubs

None.

## Self-Check: PASSED

- All 8 commits (686ea6c2, d1d830f3, eec61314, 389d37d0, 8ad6336a, e38044a7, 60a292b3, 0374f9a2) are ancestors of HEAD.
- test/helpers/loopbackRpc.ts, test/realpath/modules/anti-rug/allowlist.test.ts, test/realpath/modules/submission/gasMultiplier.test.ts, test/realpath/modules/submission/gasPriceCeiling.test.ts, test/realpath/triage/AUD-TX-077.test.ts and .planning/audit/findings/AUD-TX-077.json exist and are tracked.
- scripts/check-realpath-mocks.ts holds no PENDING entry under test/unit.
