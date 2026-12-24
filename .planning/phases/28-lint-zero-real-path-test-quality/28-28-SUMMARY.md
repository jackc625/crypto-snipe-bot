---
phase: 28-lint-zero-real-path-test-quality
plan: 28
subsystem: testing
tags: [real-path, preflight, wallet-floor, entry-gate, mev-health, rpc-health, test-rewrite]
status: complete
requires:
  - phase: 28-27
    provides: the gate's PENDING map at 63 entries
provides:
  - test/realpath/modules/preflight/ exitAffordability, honeypotCheckerCode, mevHealth, rpcHealth and walletBalance tests (the real preflight checks on a scenario's chain context; balance, base fee, priority fee, code, chain ID and block answers from the fake node; the bloXroute ping to the harness relay route)
  - test/unit/preflight/staleData, crossEnvRules and antiRugLiveGate rewritten in place with nothing banned faked (the file's temporary database, vi.stubEnv)
affects: [28-29 (AUD-TESTU-015 closes there), 28-34 wave gate]
actuals:
  tokens: 36630
  tasks: 3
  commits: 8
plan_head_before: 217a077a8ca76c51c0f5d7b6785256fd39236314
plan_head_after: bf1f74e70e5e9f4002b4d261d0ca3bc5e1e0d086
tech-stack:
  added: []
  patterns:
    - "A preflight check called directly on the scenario's chain context as a typed PreflightChain ({ ...sc.ctx.chain, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet }, no cast) through stepUntil"
    - "A balance change between two reads steps the clock 1 s: ethers' JsonRpcProvider answers the same request within 250 ms from its cache"
    - "A block age measured exactly: mine an empty block at a whole second of the virtual clock, then step the age"
key-files:
  created:
    - test/realpath/modules/preflight/exitAffordability.test.ts
    - test/realpath/modules/preflight/honeypotCheckerCode.test.ts
    - test/realpath/modules/preflight/mevHealth.test.ts
    - test/realpath/modules/preflight/rpcHealth.test.ts
    - test/realpath/modules/preflight/walletBalance.test.ts
  modified:
    - test/unit/preflight/staleData.test.ts
    - test/unit/preflight/crossEnvRules.test.ts
    - test/unit/preflight/antiRugLiveGate.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
  deleted:
    - test/unit/preflight/exitAffordability.test.ts
    - test/unit/preflight/honeypotCheckerCode.test.ts
    - test/unit/preflight/mevHealth.test.ts
    - test/unit/preflight/rpcHealth.test.ts
    - test/unit/preflight/walletBalance.test.ts
key-decisions:
  - "28-28: exitAffordability moved to the real path (its balance and fee reads go through the chain's provider; a provider stand-in would be a D-10 cast). Its pure computeWorstCasePublicExitGas case moved with the file"
  - "28-28: the Flashbots false case of mevHealth passes a chain config whose mevConfig.authKey is no private key: the boot refuses a malformed FLASHBOTS_AUTH_KEY (src/config/schema/mev.ts format privateKey) before any check runs, so that is the only way to reach the strategy's false answer (D-10: a plainly wrong value)"
  - "28-28: rpcHealth's two wrong-chain cases are covered (D-09) by test/realpath/triage/AUD-TX-028.test.ts (an RPC on another chain: one eth_chainId, 'chainId mismatch: expected 1, got 56'); the unreachable case is the gateway's HTTP 502 (the harness cannot refuse a TCP connection)"
  - "28-28: 'assert each check's PASS/FAIL line' is read as each check's returned verdict (passed and the reason the CLI's FAIL line prints); the CLI's own PASS/FAIL printing is test/integration/preflightCli.test.ts"
requirements-completed: [TEST-06, TEST-07]
duration: 15min
completed: 2026-12-22
---

# Phase 28 Plan 28: The preflight checks on real code Summary

All eight preflight check files (53 cases) now run the real checks with no banned fake. Five checks moved to `test/realpath/modules/preflight/` and run on a scenario's chain context, where the fake node answers the balance, fee, code, chain ID and block reads and the harness relay route answers the bloXroute ping. The stale-data, cross-variable settings and anti-rug live-gate tests stay unit tests. They now use the file's temporary database and `vi.stubEnv`. No new finding. No finding closed: AUD-TESTU-015 names antiRugLiveGate.test.ts, which is now fixed, but the finding closes in 28-29.

## Tasks

| Task | Commit | Files |
|------|--------|-------|
| 1 (tracer) staleData on real rows | 964feb7f | test/unit/preflight/staleData.test.ts |
| 2 crossEnvRules | 821c4e7d | test/unit/preflight/crossEnvRules.test.ts |
| 2 antiRugLiveGate | bb23c91c | test/unit/preflight/antiRugLiveGate.test.ts |
| 2 exitAffordability on the real path | 561fc1ff | test/realpath/modules/preflight/exitAffordability.test.ts (unit file deleted) |
| 3 honeypotCheckerCode on the real path | 8ede48bb | test/realpath/modules/preflight/honeypotCheckerCode.test.ts (unit file deleted) |
| 3 mevHealth on the real path | 35e4f3a2 | test/realpath/modules/preflight/mevHealth.test.ts (unit file deleted) |
| 3 rpcHealth on the real path | 7ff92273 | test/realpath/modules/preflight/rpcHealth.test.ts (unit file deleted) |
| 3 walletBalance on the real path | bf1f74e7 | test/realpath/modules/preflight/walletBalance.test.ts (unit file deleted) |

Each commit removes its file's PENDING entry and updates its 28-FAKES-LIST.md row and 28-PRUNE-LIST.md.

## Case accounting (53)

- staleData 4, crossEnvRules 10, antiRugLiveGate 5: rewritten in place, with the same cases.
- exitAffordability 15, honeypotCheckerCode 3, mevHealth 4, walletBalance 6: moved and rewritten, with the same cases.
- rpcHealth 6: 4 rewritten, 2 covered by test/realpath/triage/AUD-TX-028.test.ts (rows in 28-PRUNE-LIST.md).
- Tally: unit lost 34 cases (1071 to 1037), realpath gained 32 (1510 to 1542). PENDING went from 63 to 55 files.

## Checks run

- Each new or rewritten test file ran once: staleData 4/4, crossEnvRules 10/10, antiRugLiveGate 5/5, honeypotCheckerCode 3/3, walletBalance 6/6, rpcHealth 4/4. Two files ran again after a fix to the test code: exitAffordability 15/15 (the first run failed 2 cases on ethers' request cache, see Deviations) and mevHealth 4/4 (the first run failed 2 cases, see Deviations).
- `npm run typecheck`: passed. Typecheck with `--noUncheckedIndexedAccess`: 0 errors in test/realpath/modules/preflight/ and test/unit/preflight/.
- `npm run check:realpath-mocks`: 0 violations and 0 stale PENDING entries after each commit.
- ESLint (`no-unnecessary-condition` off) on every changed test file: 0 problems.
- No full suite was run (W2, 28-34). The tests write nothing outside the file's temporary or in-memory database. They do not touch data/ or the real .env, and preflight's read-only behavior is unchanged (no src/ edit).

## Deviations from Plan

1. [Rule 1 - test bug] **exitAffordability: ethers' request cache.** The first run failed "uses bigint precision" and "Test 8": after the case changed the balance, the second gate call still read the old one. The cause is ethers' JsonRpcProvider, which answers an identical request within 250 ms from its cache, and the virtual clock had not moved. This is real provider behavior, not a bot bug. The test's `fund()` now steps the clock 1 s after setting the balance. walletBalance uses the same helper. Commit 561fc1ff.
2. [Rule 3 - blocking] **mevHealth Flashbots false case.** A malformed FLASHBOTS_AUTH_KEY set through the scenario overrides makes the boot exit (the settings schema checks the key's format), so the case passes the bad key in the chain config's mevConfig instead, as a plainly wrong value (D-10). In the passthrough case, the chain context's own WebSocket subscription (eth_subscribe) landed inside the measured window. The case now steps 1 s before taking its "no request" snapshot. Commit 35e4f3a2.
3. exitAffordability's Test 3b (a failed fee read): the real gate's first fee read is the latest block (latestFeeMarket), so the failure is the node's error on eth_getBlockByNumber. The gate then refuses through its FeeMarketUnavailableError branch (op mev.fee.basefee-unavailable). In ethers, a failed eth_maxPriorityFeePerGas falls back to a default and does not throw, so it cannot trigger this refusal.

No gate or checker script changed, apart from removing the eight PENDING entries.

## Findings

None new. No rewritten test failed on the real code.

## Known Stubs

None.

## Self-Check: PASSED
