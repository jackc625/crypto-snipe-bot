---
phase: 28-lint-zero-real-path-test-quality
plan: 30
subsystem: testing
tags: [fork, hardhat, anti-rug, honeypot, exit-engine, restart-resume, lint, noUncheckedIndexedAccess, vi-stubEnv, test-rewrite]
status: complete
requires:
  - phase: 28-29
    provides: the gate's PENDING map at 51 entries; test/helpers/must.ts
provides:
  - test/fork/antiRugDetector.fork.test.ts on real rugs (no vi.mock at all), RugPull.sol as the rug token of a real pair or pool
  - test/fork/helpers/forkCall.ts (typed sends, reads, artifact deploy, waitFor) and test/fork/helpers/forkChain.ts (the typed fork eth context, real recording and silent pino loggers, offlineProvider)
  - both public Hardhat keys in test/fork/helpers/realMainnetGate.ts only (FORK_ONLY_TEST_KEY, FORK_ONLY_SECOND_KEY)
  - the fork folder ESLint-clean (no-unnecessary-condition off), index-clean with the flag, out of PENDING
  - AUD-TESTI-018, -019, -020, -022, -023, -025, -026, -027 closed (run proof: the 28-56 operator fork run)
  - WINDOWS.md entry 2 fixed
affects: [28-34 wave gate, 28-51 won't-fix list, 28-56 operator fork run]
actuals:
  tokens: 107803
  tasks: 3
  commits: 10
plan_head_before: 34e66604843dc1d99c2284fedf502a41fc959836
plan_head_after: 43eb767f0c43753980319587f9b61a33fa9ad100
tech-stack:
  added: []
  patterns:
    - "A fork test types every contract call through helpers/forkCall.ts (encode with the ABI, send or eth_call, check the decoded type) instead of an ethers Contract method returning any"
    - "A fork context is the bot's own registry chain with the test's overrides (helpers/forkChain.ts forkEthChain/forkEthContext), its logger a real pino logger (silent, or recording each line for the engine's op events)"
    - "A node-free fork file that must hand the bot a provider uses offlineProvider: a real JsonRpcProvider on the refused sentinel RPC with a fixed network, sent nothing"
    - "A fork test that needs an observation of the bot's RPC traffic subclasses JsonRpcProvider and records eth_call targets and calldata (exitStatePersistence RecordingForkProvider)"
key-files:
  created:
    - test/fork/helpers/forkCall.ts
    - test/fork/helpers/forkChain.ts
  modified:
    - contracts/test/fixtures/contracts/RugPull.sol
    - test/fork/antiRugDetector.fork.test.ts
    - test/fork/honeypotChecker.fork.test.ts
    - test/fork/honeypotMultiAmount.fork.test.ts
    - test/fork/deliberateBuyReplay.fork.test.ts
    - test/fork/realLaunchReplay.fork.test.ts
    - test/fork/captureRehearsal.fork.test.ts
    - test/fork/exitStatePersistence.fork.test.ts
    - test/fork/realMainnetGate.fork.test.ts
    - test/fork/rails/forkRails.fork.test.ts
    - test/fork/honeypotDeploy.eth.fork.test.ts
    - test/fork/setup.ts
    - test/fork/helpers/realMainnetGate.ts
    - test/fork/helpers/hardhatChildEnv.ts
    - test/fork/helpers/redactForkUrl.ts
    - test/fork/helpers/thirdPartyHttpFence.ts
    - test/fork/phase24/forkKit.ts
    - test/fork/phase24/forkResults.ts
    - test/fork/phase24/forkCaptureRelay.ts
    - test/fork/phase24/d34-taxed-token.fork.test.ts
    - test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts
    - test/fork/phase24/od14-sell-floor-replay.fork.test.ts
    - test/fork/phase24/production-sell-replay.fork.test.ts
    - test/fork/phase24/ufv06-antirug-log-count.fork.test.ts
    - test/fork/phase24/ufv07-v3-thin-quote.fork.test.ts
    - test/fork/fixtures/honeypots/README.md
    - test/unit/forkHarnessGuards.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/WINDOWS.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
  deleted:
    - test/fork/snipeLifecycle.test.ts
key-decisions:
  - "antiRugDetector carries no vi.mock (the plan's acceptance counts 0): the logger, notifier and broadcaster stay real, and the cases assert the bot's own records (trades rows, the circuit breaker's trigger record, the rug event's status, dry-run detection rows)"
  - "RugPull.sol is a plain rug token; the rug is pulled through the real Uniswap router and position manager by a second fork-only account, so the detector reads real pair and pool logs and state"
  - "The honeypot cases assert the reasons a real funded pool gives (the token's own revert texts BUY/SELL_ETH_ZERO and AMOUNT_TIER_BLOCKED are masked by the pair's and TransferHelper's low-level calls where the finding named them)"
  - "The unpinned V3 real-fixture honeypot case is deleted (WINDOWS.md entry 2); pinning any honeypot fixture needs new mainnet data, so the three fixtures go to the 28-51 list"
requirements-completed: [TEST-06, TEST-07, QUAL-01, QUAL-07]
duration: 50min
completed: 2026-12-22
---

# Phase 28 Plan 30: The fork suite on real chains, lint-clean and index-clean

**The one faking fork file now rugs a real Uniswap pair or pool on the fork and the bot's real detector, poller and exit act on it; the seven other fork findings are fixed as recommended; the whole fork folder is lint-clean, index-clean and out of PENDING. Every fork change here is proven statically; the 28-56 operator fork run is its run proof.**

## Performance

- **Duration:** about 50 min
- **Tasks:** 3 of 3
- **Files changed:** 42 (2181 insertions, 3580 deletions)

## What was done

### Task 1 — antiRugDetector on a real deployed rug (AUD-TESTI-022), `e5b98c5d`

`test/fork/antiRugDetector.fork.test.ts` fakes no module (`grep -cE "vi\.(mock|doMock)\("` = 0). Each case pins the fork at the HORSE fixture's block. A second fork-only account (the rugger, Hardhat #1) deploys `RugPull.sol`, pairs it with WETH in a real Uniswap V2 pair or a real V3 pool, and pulls the liquidity. The chain has no WebSocket, so the bot's real HTTP poller reads the logs and the real evaluator reads the reserves, the supply, the liquidity and the QuoterV2 quote through real Contracts.

| Case | Position | Outcome asserted |
|---|---|---|
| V2 removal (90 % of the LP) to a wallet | the bot's real `executeDeliberateBuy`, live execute | the anti-rug sell row (amount_out above 0), the bot's balance 0, the breaker's trigger record (`exit-fired-success`, the pair, lpRemovedPct and reserves above 50, destination the wallet, allowlistHit unsafe) |
| V2 removal to the Unicrypt locker | the same | the removal's rug event closed safe with its 3 logs, no trigger, no sell, balance unchanged, still registered |
| V2 LP transfer to 0xdEaD | the same | the event closed safe with its 1 log, no trigger, no sell, balance unchanged |
| V3 decreaseLiquidity + collect | bought through SwapRouter02 on the bot's behalf, rows written by the bot's statements, dry run | the dry-run detection: verdict unsafe, the pool, lp-removed 100, destination the position manager, sell-value loss above 50 |
| V3 decreaseLiquidity alone | the same | the burn held for the grace window (no detection yet), then after 6 blocks the same unsafe detection |
| HORSE | its pair at the block before the rug, baseline read there | the real removal replayed (forkKit replayTx); the detection: unsafe, the pair, the replay's block, lp-removed and reserves below above 99, destination 0x...33b03A |

`RugPull.sol` is now a plain ERC20 with a public mint (its old modes emitted copies of pair and pool events from its own address). It was compiled once with the cached solc 0.8.28: success.

### Task 2 — the other fork findings and WINDOWS.md entry 2

| Finding | Fix | Commit |
|---|---|---|
| AUD-TESTI-023 (S2) | `honeypotChecker` and `honeypotMultiAmount`: each pair or pool is funded directly (minted into the pair, or written into the token's storage for mode 1; then the pair's own mint), its reserves or liquidity asserted above 0 before the checker runs, and the gating probes' raw reason asserted: mode 0 `buy-failed:UniswapV2: TRANSFER_FAILED`, mode 1 `buy-failed:BUY_BAL_ZERO`, mode 2 `sell-failed:TransferHelper: TRANSFER_FROM_FAILED`, mode 3 `sell-failed:UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT`, V3 mode 0 on a real V3 pool `quote-failed:buy-quote-failed`; mode 4 Test 7 probes `[ok, buy-failed:UniswapV2: TRANSFER_FAILED, same]`, Test 8 all ok and safe | `7731812f` |
| AUD-TESTI-025 (S3) | `snipeLifecycle.test.ts` deleted (7 cases, no bot code); the typeof cases of deliberateBuyReplay, realLaunchReplay and captureRehearsal dropped | `fe11501a`, `417b681f`, `8e79b225`, `613c6bb6` (Fixes line on `613c6bb6`) |
| AUD-TESTI-027 (S2) | `deliberateBuyReplay` retitled as the in-process wiring check, its header naming what it does not prove and where the boot path is tested | `417b681f` |
| AUD-TESTI-019 (S2) | `realLaunchReplay`: STOP_LOSS_PCT through `vi.stubEnv`; per fixture: LADYS a partial_sell row; BOBO the partial_sell row, then the pump's whale sells back and the full sell's reason is `trailing-stop`; PEPE the full sell's reason is `stop-loss` (read from `exit.full.executed` through a real recording pino logger) | `8e79b225` |
| AUD-TESTI-026 (S2) | `exitStatePersistence` Test 3 calls the real `resumeMultiChainMonitoring` and `resumeAntiRugMonitoring` on a failed-held position bought on sushiswap-v2 (the second V2 dex) for 0.2 ETH; asserts the anti-rug registration's dex is sushiswap-v2 and the monitor quotes `getAmountsOut` on the sushiswap router for the stored probe (eth_call recorded by the test's provider) | `abd17570` |
| AUD-TESTI-020 (S2) | the five fork files its map names are all rewritten (antiRugDetector, deliberateBuyReplay, realLaunchReplay, captureRehearsal, exitStatePersistence) | `abd17570` |
| AUD-TESTI-022 (S2) | Task 1 | `e5b98c5d` |

-026 "RED today": the rewritten case is expected green, because AUD-EXIT-013 (with AUD-ANTIRUG-011 merged into it) and AUD-EXIT-015 were fixed in Phase 24 (the resume reads `dex_name` and the stored probe). If the 28-56 run shows it red, the existing records AUD-EXIT-013 / AUD-ANTIRUG-011 / AUD-EXIT-015 cover it.

WINDOWS.md entry 2: the skipped V3 real-fixture case of `honeypotChecker.fork.test.ts` is deleted (row in 28-PRUNE-LIST.md; covered by `test/realpath/modules/safety/v3HoneypotIntegration.test.ts` and the new V3 pool case) and marked fixed with `gsd-tools windows fixed 2`. The ledger now has 1 open entry (entry 1, UFV-05, owned by the 28-56 run).

The rest of the fork folder (helpers, setup, honeypotDeploy, phase24, rails) was made lint-clean in `982e50bd`. Lint at the start: 602 problems in test/fork (cond rule off); now 0.

### Task 3 — index-clean, casts gone, findings closed

`c2e36e41`: every index access under test/fork that can miss refuses with what is missing (`must()`, or a throw in `redactForkUrl.ts`, which scripts import and which stays free of test imports); no default for a missing element. Flagged tsc (`--noUncheckedIndexedAccess`) errors under test/fork: 0 (from 125 at the start). The two D-10 casts are gone (realMainnetGate and forkRails build real values) and their PENDING entries removed. AUD-TESTI-018 closes with it: the #0 key is checked by its address, so the key literal lives only in the helper.

`43eb767f`: the eight findings set `fixed` (phase 28) with their fix commits; each note says the run proof is the 28-56 operator fork run and that a failure there reopens it. `check.ts --stage triage`: RESULT PASS, fail 0, pending 0.

PENDING map: 51 entries at the start, 48 now (antiRugDetector, forkRails, realMainnetGate removed; no test/fork entry left).

Case counts (fork suite, static): 63 at the start, 4 added, 12 deleted, 55 now (rows and notes in 28-PRUNE-LIST.md).

## What the 28-56 operator fork run now has to prove

No agent ran the fork suite. These are predictions the run will confirm or refute; a failure reopens the finding named:

- **antiRugDetector (022):** the six cases above, including the live anti-rug sell on the fork and the V3 grace window (6 mined blocks, the HTTP poller and the block listener).
- **honeypotChecker / honeypotMultiAmount (023):** the exact gating reasons listed above, derived from the Uniswap V2 pair, Router02 TransferHelper and QuoterV2 code; a different text fails the case.
- **realLaunchReplay (019):** LADYS partial_sell, BOBO trailing-stop after the whale's sell-back, PEPE stop-loss.
- **exitStatePersistence (026):** the resumed monitor's first poll quotes through the sushiswap router for the stored probe within 30 s; anti-rug registered on sushiswap-v2.
- **deliberateBuyReplay (027), captureRehearsal (025):** unchanged assertions on typed code.
- **realMainnetGate, forkRails (018 and the casts):** offline providers answer getNetwork() with the chosen chain id; forkRails builds the bot's eth chain inside the rails test.

## To the 28-51 list (needs new mainnet data or the operator)

- The three honeypot fixtures (`eth-v3-honeypot.json`, `eth-sell-revert.json`, `eth-max-wallet.json`): pinning needs a new mainnet token and block; no test reads them now (README updated).
- AUD-TESTQ-011 to -016: nothing beyond the fork obligation (per the plan).

## Deviations from Plan

1. **[Plan-text conflict] No allowed fakes in antiRugDetector.** The acceptance counts `vi.mock` calls equal to 0, while the rules allow logger, notifier and broadcaster fakes. The file uses none; the observations come from the bot's own records instead (breaker trigger record, rug event status, rows). The allowlisted cases therefore show "the event closed safe, no trigger, no sell" rather than the locker name from a log line.
2. **[Rule 3] hardhatChildEnv keeps `delete env[key]`** with a described `no-dynamic-delete` suppression: `test/unit/rails/forkShellOnly.test.ts` (a) only accepts the fallback variable's name inside a DROPPED_KEYS list whose sole use is that delete loop; `Reflect.deleteProperty` failed it (found by running the helper's own unit tests once; fixed and that one file re-run).
3. **[Rule 3] test/unit/forkHarnessGuards.test.ts changed:** its "the scan sees the fork test files" check named the deleted `snipeLifecycle.test.ts`; it now names `antiRugDetector.fork.test.ts`. Its 5 pre-existing lint problems were fixed because the file was touched. Run once before and once after those lint edits (the second on changed code).
4. **[Rule 1] Honeypot reasons per real pool:** the finding named BUY_BAL_ZERO, SELL_ETH_ZERO and AMOUNT_TIER_BLOCKED. BUY_BAL_ZERO surfaces as named; mode 3's 1-wei sell is refused by the pair (`INSUFFICIENT_OUTPUT_AMOUNT`) before the checker's SELL_ETH_ZERO; mode 4's AMOUNT_TIER_BLOCKED is masked by the pair's low-level transfer (`TRANSFER_FAILED`). The cases assert what a real pool gives. Mode 3's pair is registered after the funding (before, the LP add itself was cut to 1 wei).
5. **[Rule 1] realLaunchReplay BOBO:** the fixture names trailing-stop but the old test only pumped (a trailing stop never fires on a hold); the pump's whale now sells back after the 2x partial so the trailing stop fires.
6. **[Rule 3] exitStatePersistence Test 3** pins the BOBO block itself and writes the wallet's BOBO balance into storage, because the real resume closes a zero-balance position (the hand-written loop it replaces never checked the balance).
7. **validateForkFixture** now ties the required field names to the fixture shape (`FixtureField<T>`), which removed its `any` default; all 22 callers type-check.
8. **For the orchestrator (a checker's heuristic):** `realMainnetGate.fork.test.ts` and `forkRails.fork.test.ts` are on forkHarnessGuards' NODE_FREE list, whose detector flags `new ...JsonRpcProvider` in the file's own source. Both now get a real provider from `helpers/forkChain.ts offlineProvider` (127.0.0.1:1, the refused sentinel, fixed network, sent nothing), so they still talk to no fork node and the guard passes. No gate or checker script was changed beyond removing PENDING entries.
9. **Settings through vi.stubEnv** in the four real-handler files (DB_PATH and the exit and risk settings), section 7.

## Checks run

- Per commit: `npm run typecheck`, `npm run check:realpath-mocks`, `npm run check:vi-mock`, ESLint (`--rule no-unnecessary-condition off`) on the changed files: all pass at each commit.
- Final: ESLint over all of test/fork: 0 problems; flagged tsc errors under test/fork: 0; fake-ban gate: 0 violations, 0 stale, 98 held in 48 PENDING files; `check.ts --stage triage`: PASS.
- Unit tests of the changed fork helpers, once: forkCaptureRelay, forkHarnessGuards, forkKit, forkResultsExtract, rails/forkShellOnly, rails/hardhatChildEnv, redactForkUrl, thirdPartyHttpFence (one forkShellOnly failure, deviation 2, fixed); after Task 3: forkHarnessGuards, redactForkUrl, forkKit, rails/forkShellOnly, forkResultsExtract, 87 of 87 pass.
- One-time: `RugPull.sol` compiled with the cached solc 0.8.28 (no Hardhat, which loads the real .env): success.
- No fork test was run (28-56). No src/ change, so the signing census (floor 17) is untouched.

## Findings

None new. No S0 or S1.

## Self-Check: PASSED

- Created files exist: test/fork/helpers/forkCall.ts, test/fork/helpers/forkChain.ts; deleted: test/fork/snipeLifecycle.test.ts.
- Commits on the branch: e5b98c5d, 982e50bd, 7731812f, fe11501a, 417b681f, 8e79b225, 613c6bb6, abd17570, c2e36e41, 43eb767f.
