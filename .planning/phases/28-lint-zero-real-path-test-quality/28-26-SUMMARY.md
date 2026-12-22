---
phase: 28-lint-zero-real-path-test-quality
plan: 26
subsystem: testing
tags: [real-path, exit-monitor, poll-loop, honeypot, liquidity-wait, test-rewrite]
status: complete
requires:
  - phase: 28-25
    provides: the gate's PENDING map at 75 entries
provides:
  - test/realpath/modules/exit/exitMonitor.test.ts (the real 5 s exit poll of a held position, stepped with the fake clock)
  - test/realpath/modules/safety/v3LiquidityWait.test.ts (a V3 launch whose Mint arrives 5 s after its PoolCreated block)
  - test/realpath/modules/safety/honeypotDispatch.test.ts (the real dispatch and checker module against the scenario's checker)
  - test/realpath/modules/safety/v2HoneypotIntegration.test.ts and v3HoneypotIntegration.test.ts (the handlers' honeypot gates on mined launches)
affects: [28-34 wave gate]
actuals:
  tokens: 44168
  tasks: 3
  commits: 6
plan_head_before: fc4e074eb4f1b8fea9a6317aa3e78b7bef6ac827
plan_head_after: 9cafa8203a8ca4afda4fb375063a17e0d433adf5
tech-stack:
  added: []
  patterns:
    - "A V3 launch in two blocks: the scenario deployer's createAndInitializePoolIfNecessary (PoolCreated, no Mint), then its NPM mint with the pool's Mint log, each a signed foreign transaction"
    - "An unknown honeypot verdict on the real path: the chain context spread with honeypotChecker.deployedAddress null (a plainly wrong value, D-10), no cast"
    - "A transport outage of the exit quote: failNext on getAmountsOut with an HTTP 502 gateway answer"
key-files:
  created:
    - test/realpath/modules/exit/exitMonitor.test.ts
    - test/realpath/modules/safety/v3LiquidityWait.test.ts
    - test/realpath/modules/safety/honeypotDispatch.test.ts
    - test/realpath/modules/safety/v2HoneypotIntegration.test.ts
    - test/realpath/modules/safety/v3HoneypotIntegration.test.ts
  modified:
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTI-010.json
  deleted:
    - test/integration/exitMonitor.test.ts
    - test/integration/v2HoneypotIntegration.test.ts
    - test/integration/v3HoneypotIntegration.test.ts
    - test/integration/v3LiquidityWait.test.ts
    - test/unit/honeypotDispatch.test.ts
key-decisions:
  - "28-26: the pure-function cases of the old exitMonitor file are logged as covered by test/unit/exitEngine.test.ts, which calls the same real functions with the same inputs and nothing faked (D-07 keeps pure logic as unit tests); there is no path below a pure function for a real-path test to add"
  - "28-26: the plan's 'unknown fails closed' is one case per handler (V2 and V3), since each handler has its own honeypot gate; the dispatch-level unknown is in honeypotDispatch.test.ts"
  - "28-26: honeypotDispatch moved to realpath: the real checker module sends its round trips through the chain context's provider, so it cannot run in place without the fake chain"
requirements-completed: [TEST-06, TEST-07]
duration: 25min
completed: 2026-12-22
---

# Phase 28 Plan 26: Exit poll loop and pre-buy honeypot checks on the real path Summary

The exit monitor tests now step the bot's real 5 s exit poll with the fake clock. They assert the quotes it requests, the decisions it logs and the sells the wallet signs. The honeypot and liquidity-wait tests run the real checker module and the real Mint wait against the fake chain. AUD-TESTI-010 is closed. No new finding.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) v3LiquidityWait | f17df2e2 | New realpath case. The launch is mined in two blocks: PoolCreated with no Mint, then the pool's Mint 5 s later. The bot's V3 handler is called for the PoolCreated block. Its same-block eth_getLogs finds no Mint, and its Mint watch subscribes on the WebSocket. Nothing is signed during the wait. When the Mint is pushed, the watch is stopped and the buy bundle is signed to SwapRouter02 and recorded (fee tier, pending). The old 30 s timeout case is covered by snipeNewV3Pool.test.ts pins 118:4 |
| 2 honeypotDispatch | fbf5b797 | Moved to realpath, 3 cases. The V2 dispatch sends checkV2 eth_calls (router, token) to the deployed checker, and its RoundtripResult(100, 200) decodes as safe with those taxes. The V3 dispatch sends checkV3 calls carrying fee tier 10000 and the quoter, and the result is safe. A null checker address answers unknown (no-deployed-address) with no eth_call |
| 2 v2HoneypotIntegration | 1d88cfab | All 3 old cases are covered: unsafe by snipeNewPair pins 122:70, safe by its bought path, mutable by newTokenAlertAfterSafety v2. New case: on a mined launch with the checker address null, the V2 handler fails closed. The skip is logged and alerted, the checker gets no call, and nothing is signed or recorded |
| 2 v3HoneypotIntegration | f7811fb6 | Moved to realpath, 2 cases. Test 3 is rewritten on a 1% pool: every checkV3 call carries fee 10000, and the checker's SellFailed answer is skipped and alerted with nothing signed. New case: unknown fails closed on the V3 handler. Test 4 is covered by harness.test.ts route bundle (checkV3 fee 3000, buy sent), and Test 5 by newTokenAlertAfterSafety v3 |
| 3 exitMonitor | 308a62c2 | Moved to realpath, 4 cases. (1) In-band prices (about 1.2x, then 0.85x): at least 6 polls quote the router and log exit.poll.cycle, the peak is persisted, nothing is triggered or signed. (2) Three quotes fail with a gateway 502: nothing is triggered or signed, the exit_state row is unchanged and the timer stays. The first good quote past the stop-loss then triggers it, and the full sell of the bought amount is signed. (3) A sell lock for the same token on bsc and one for another token on eth do not block the stop-loss sell (no exit.sell-lock.held). (4) clearAllTimersForToken stops the quotes, the bot's resumeMultiChainMonitoring restarts them, and clearAllTimers stops them again. `Fixes: AUD-TESTI-010` |
| 3 close | 9cafa820 | set-triage `--phase 28 --outcome fixed --fix-commit 308a62c2`. `check.ts --stage triage` RESULT PASS |

## Case account (5 files, 32 cases)

- v3LiquidityWait 1 → 1 covered (row), 1 new case
- honeypotDispatch 3 → 3 rewritten (unit to realpath)
- v2HoneypotIntegration 3 → 3 covered (rows), 1 new case (unknown)
- v3HoneypotIntegration 3 → Test 3 rewritten, 2 covered (rows), 1 new case (unknown)
- exitMonitor 22 → 4 rewritten, 6 merged into them, 12 covered (rows):
  - the trailing-stop and stop-loss cases are in-test arithmetic and are deleted with that reason; their real decisions are in pollExitStrategy.test.ts
  - the 4 pure-function cases are in test/unit/exitEngine.test.ts
  - the 6 acquire/refuse/release sell-lock cases are in controlRoutes.test.ts (held-lock force sell)
- 28-PRUNE-LIST.md: 24 rows and 5 notes. Tally: unit deleted 247 (now 1088), integration deleted 163 (now 117), realpath added 230 (now 1493)
- PENDING map: 75 → 70 entries

## Findings

- Closed: AUD-TESTI-010. Its recommended case (the first quote fails) already exists as triage/AUD-EXIT-002.test.ts, and AUD-EXIT-002 is fixed.
- No new finding. Every rewritten case passed on the real code, and no assertion was weakened to pass.

## Deviations from Plan

1. **ECONNRESET.** The harness has no TCP reset for HTTP, so the failed exit quote is a gateway HTTP 502 (`failNext` with `http`, ethers SERVER_ERROR). That is the harness's transport outage, and it reaches the same catch in the price read. The old case never sent a reset either: its provider was `{}`.
2. **Pure-function cases covered by a unit test.** D-09 names a real-path covering test. For the four pure exit-math functions, the covering tests are the unit cases that call the same real function with the same inputs and nothing faked (D-07). See key-decisions.
3. **New cases beyond the old files.** The plan names "unknown fails closed" and a delayed Mint. Neither was in the old files, so they are new cases: unknown on V2 and V3, plus the dispatch-level unknown, which is a rewrite of the unit Test 3.
4. **Lint fixes in my own new files only:** an explicit `createScenario<'v3'>` type argument, `must()` for an index read, `toMatchObject` in place of `expect.objectContaining` inside an object literal, and no `String()` around a string.
5. **Tracer gate:** Task 1's checks had all passed after its last edit, so its verify was not re-run (CLAUDE.md: no repeated runs). Test files changed after their run were re-run once each: v3LiquidityWait (a wrong DEX field), honeypotDispatch (the unknown case narrowed to eth_call, since a WebSocket keepalive call also lands in the call log), and v3HoneypotIntegration and exitMonitor (lint and comment edits).
6. **Gate script:** only PENDING entries changed in `scripts/check-realpath-mocks.ts` (75 → 70).

## Known Stubs

None.

## Deferred Issues

- Stale prose mentions of the deleted files remain outside this plan's files: the README line 383 mention of `exitMonitor.test.ts`, a comment in test/unit/riskManager.test.ts:191, and comments in test/fork/realLaunchReplay.fork.test.ts:58 and its eth-v3-trailing.json fixture note. These are comments and docs only and were not changed.

## Checks run

- Per commit: the new or rewritten test files only (realpath project): v3LiquidityWait 1/1, honeypotDispatch 3/3, v2HoneypotIntegration 1/1, v3HoneypotIntegration 2/2, exitMonitor 4/4. Also `npm run typecheck` exit 0, `npm run check:realpath-mocks` with 0 violations and 0 stale PENDING (70 files left), ESLint `--max-warnings=0` (no-unnecessary-condition off) on the changed files with 0 problems, and `tsc --noUncheckedIndexedAccess` with 0 errors in test/realpath/modules/(exit|safety)/.
- Closing: `set-triage.ts` once, `check.ts --stage triage` RESULT PASS, and the plan's node check that AUD-TESTI-010 is fixed with a phase-28 triage record.
- No full suite or full real-path run (the W2 gate, 28-34).

## Self-Check: PASSED

The 5 new files exist, the 5 old files are gone, and the 6 commits are ancestors of HEAD.
