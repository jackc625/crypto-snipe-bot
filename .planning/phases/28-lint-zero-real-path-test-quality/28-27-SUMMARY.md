---
phase: 28-lint-zero-real-path-test-quality
plan: 27
subsystem: testing
tags: [real-path, safety-bank, token-safety, telegram, allow-mode, test-rewrite]
status: complete
requires:
  - phase: 28-26
    provides: the gate's PENDING map at 70 entries
provides:
  - test/realpath/modules/safety/ checkTokenMetadataForChain, hasMaxWalletOrTxLimitsForChain, isLiquidityLockedForChain, isLiquiditySufficientForChain and simulateSwapForChain tests (the real checks on the scenario's chain context; contract answers from sc.node.setRead, lock data from the scenario's provider routes)
  - test/unit/telegramListener.test.ts on the real alphaDrop and the D-10 allow-mode rule (AUD-TESTU-021)
  - test/unit/v3Abis.test.ts without its provider fake, env through vi.stubEnv
affects: [28-29 (AUD-TESTU-015 closes there), 28-34 wave gate]
actuals:
  tokens: 26943
  tasks: 3
  commits: 8
plan_head_before: 84d10c71477e1f8d7905e0db009363f99f861f3a
plan_head_after: 1c6b18d3181217fe7d360380a5aeb01190e2fd91
tech-stack:
  added: []
  patterns:
    - "A safety-bank check called directly on the scenario's real chain context through stepUntil; the token, pair or router answer replaced with sc.node.setRead (REVERT_EMPTY for a missing method, '0x' for an empty answer, a 31-byte word for an answer outside its type)"
    - "Lock providers answered per case by replacing the scenario's own Unicrypt and GoPlus route handlers (harnessState().httpRoutes)"
    - "A unit test of the Telegram allowlist with a real chain context whose chain is stopped from the dashboard: an accepted message ends at buy.skip.chain-stopped before any chain call, a rejected one at telegram.rejected"
key-files:
  created:
    - test/realpath/modules/safety/checkTokenMetadataForChain.test.ts
    - test/realpath/modules/safety/hasMaxWalletOrTxLimitsForChain.test.ts
    - test/realpath/modules/safety/isLiquidityLockedForChain.test.ts
    - test/realpath/modules/safety/isLiquiditySufficientForChain.test.ts
    - test/realpath/modules/safety/simulateSwapForChain.test.ts
  modified:
    - test/unit/telegramListener.test.ts
    - test/unit/v3Abis.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-021.json
  deleted:
    - test/unit/safetyBank/checkTokenMetadataForChain.test.ts
    - test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts
    - test/unit/safetyBank/isLiquidityLockedForChain.test.ts
    - test/unit/safetyBank/isLiquiditySufficientForChain.test.ts
    - test/unit/safetyBank/simulateSwapForChain.test.ts
key-decisions:
  - "28-27: telegramListener stays a unit test (the plan). Its accepted messages are observed on a real ETH chain context (createChainContext over the real registry) whose chain is stopped from the dashboard, so the real listener logs buy.skip.chain-stopped and no RPC request or contract read is made; no hand-built context is cast (D-10)"
  - "28-27: the old telegramListener multi-chain routing case is logged as covered (D-09) by harnessTelegram.test.ts (no code: getCode asked, nothing routed) and preflightInvocation.test.ts (code: the drop reaches the bot's own V2 handler through the real alphaDrop). Its contract reads need the fake chain, which hosts one chain per scenario"
  - "28-27: 'over range' for a uint256 limit probe is a 31-byte answer: every 32-byte word is in range for uint256, so the only answer outside the type is one ethers cannot decode (BAD_DATA), which readContract logs (role optional) and never alerts"
requirements-completed: [TEST-06, TEST-07]
duration: 17min
completed: 2026-12-22
---

# Phase 28 Plan 27: Safety-bank checks, V3 ABIs and the Telegram allowlist on real code Summary

The five safety-bank checks now run on the scenario's real chain context, with the token, pair, router and lock answers coming from the fake chain and the scenario's provider routes. The Telegram listener test runs the real alphaDrop and covers the four D-10 allow modes and the empty-list rule. The V3 ABI test no longer fakes the provider. AUD-TESTU-021 is closed. No new finding.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) checkTokenMetadataForChain | 4c381138 | Moved to realpath, 3 cases. A reverting symbol() is refused (false). The four metadata eth_calls reach the token, and "Metadata check failed" is logged with check metadata. decimals 99 is refused. A token without tradingEnabled() still passes: both a revert and an empty answer return true, and the empty answer is not reported (D-06) |
| 2 hasMaxWalletOrTxLimitsForChain | 54a5bb7c | Moved to realpath, 4 cases. A reverting totalSupply() is refused (true) with its maxLimits warn. maxWalletAmount 100 of 1,000,000 is refused, with "Anti-bot limit detected". Probes that answer empty are skipped silently: false, no bad-result log, no alert. A probe answer outside its type is logged as contract-read.bad-result (role optional), is never alerted, is skipped, and the result is false |
| 2 isLiquidityLockedForChain | 218783a4 | Moved to realpath, 5 cases on the real Unicrypt and GoPlus providers and the pair's LP reads. (1) Both providers fail (503) and totalSupply reverts: false. (2) An empty answer with nothing burned: false. (3) A Unicrypt 504 logs its warn line with check unicrypt. (4) A 90 percent lock held by the registry locker: true. The same lock with the locker holding half: false. (5) An expired lock: false. 80 percent burned with no lock: true |
| 2 isLiquiditySufficientForChain | affa40b3 | Moved to realpath, 2 cases. A reverting getReserves() is refused with its liquidity warn. A reverting token0() is refused |
| 2 simulateSwapForChain | 6f09a4ce | Moved to realpath, 3 cases. A TRANSFER_FROM_FAILED revert is refused. A gateway HTTP 502 is refused (the fault fired once). One eth_call to the router carries the snipe amount as value, amountOutMin 0, path [WETH, token] and the wallet as recipient. Nothing is sent, and the check passes |
| 3 v3Abis | b24cb96f | Rewritten in place, 22 cases. The provider fake is removed, the env goes through vi.stubEnv and vi.unstubAllEnvs, and non-null assertions go through must |
| 3 telegramListener | ffcba24f | Rewritten in place, 8 cases, with only the Telegram client and the logger faked. Three start cases: env missing, connect fails, connects with one handler. One case per mode over four sources: sender, channel, both, either. An empty-list case. `Fixes: AUD-TESTU-021` |
| 3 close | 1c6b18d3 | set-triage `--phase 28 --outcome fixed --fix-commit ffcba24f`. `check.ts --stage triage` RESULT PASS |

## Case account (7 files, 47 cases)

- checkTokenMetadataForChain: 3 cases became 3. Two are rewritten, one is merged, and the tradingEnabled case is new because the plan names it
- hasMaxWalletOrTxLimitsForChain: 3 cases became 4. Two are rewritten, one is merged, and the empty-probe and out-of-type probe cases are new because the plan names them
- isLiquidityLockedForChain: 5 cases became 5, all rewritten
- isLiquiditySufficientForChain: 3 cases became 2. Two are rewritten and one is merged
- simulateSwapForChain: 3 cases became 3, all rewritten
- v3Abis: 22 cases, all rewritten in place
- telegramListener: 8 cases became 8. Seven are rewritten, the mode both case is new, and the multi-chain routing case is covered (D-09 row)
- 28-PRUNE-LIST.md: 4 rows and 7 notes. Tally: unit added 1 and deleted 265, so 1071 now. Realpath added 247, so 1510 now
- PENDING map: 70 entries became 63
- test/unit/safetyBank/ is removed

## Findings

- Closed: AUD-TESTU-021. The rewritten cases assert the D-10 rule. An unlisted sender in a listed channel is rejected in modes sender and both, which is the finding's recommended case. An empty list that the mode uses allows no one.
- AUD-TESTU-015 also names v3Abis. That finding closes in 28-29, so it stays open here (section 9). The v3Abis part of it is done.
- No new finding. Every rewritten case passed on the real code, and no assertion was weakened to pass.

## Deviations from Plan

1. **test/fixtures/tokenSafety.fixtures.ts stays.** The plan says to delete it once the safety-bank files stop importing it. None of them imported it, and test/unit/helpers.smoke.test.ts still does. This is recorded in the PRUNE-LIST note.
2. **Over range for a uint256 probe.** Every 32-byte word is in range for a uint256, so the out-of-type probe answer is 31 bytes, which ethers refuses as BAD_DATA. That is the D-06 path the plan names: a failed read that is logged and never alerted.
3. **telegramListener observation.** A unit test has no fake chain. Accepted messages therefore reach the real chain routing on a real ETH context whose chain is stopped, and they stop at the listener's own buy.skip.chain-stopped. The plan says "else the case asserts the earlier refusal". The old multi-chain routing case needs contract reads, so it is logged as covered (key-decisions).
4. **Commit subjects.** v3Abis and telegramListener are separate commits, with the `Fixes:` line on telegramListener, which is the one that completes AUD-TESTU-021.
5. **set-triage.** `--test-id` takes a finding ID, so the test path is in the note instead.
6. **Lint and type fixes in my own new files only:** `Scenario<'v2'>` for the router address, and class fields instead of parameter properties (erasableSyntaxOnly) in the Telegram session and event fakes.
7. **Tracer gate:** Task 1's checks had all passed, so its verify was not re-run (CLAUDE.md: no repeated runs). Files changed after their run were re-run once each: simulateSwapForChain (a type fix) and telegramListener (the lint and type fixes).
8. **Gate script:** only PENDING entries changed in `scripts/check-realpath-mocks.ts` (70 became 63).

## Known Stubs

None.

## Checks run

- Per commit, only the new or rewritten test files were run:
  - realpath: checkTokenMetadataForChain 3/3, then the four other safety files 14/14
  - unit: v3Abis and telegramListener 30/30
- Also per commit:
  - `npm run typecheck` exit 0
  - `npm run check:realpath-mocks`: 0 violations, 0 stale PENDING, 63 files left
  - ESLint `--max-warnings=0` (no-unnecessary-condition off) on the changed files: 0 problems
  - `tsc --noUncheckedIndexedAccess`: 0 errors in test/realpath/modules/safety/ and the two unit files
- Closing: `set-triage.ts` once, then `check.ts --stage triage` RESULT PASS, then the plan's node check that AUD-TESTU-021 is fixed with a phase-28 triage record.
- No full suite or full real-path run. The W2 gate (28-34) does that.

## Self-Check: PASSED

The 5 new files exist, the 5 old files are gone (test/unit/safetyBank/ removed), and the 8 commits are ancestors of HEAD.
