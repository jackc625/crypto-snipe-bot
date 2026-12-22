---
phase: 28-lint-zero-real-path-test-quality
plan: 16
subsystem: testing
tags: [real-path, exit-engine, nonce-lock, watchdog, anti-rug, vitest]
status: complete

requires:
  - phase: 28-15
    provides: the first exit rewrites (test/realpath/modules/exit/), the PENDING map at 125 entries
provides:
  - test/realpath/modules/exit/ files for sellNonceLock, watchdog, antiRugBounded, antiRugReason, exitInclusionLadder
  - test/realpath/modules/exit/stuckFallback.ts (a chain that never includes the wallet's transactions)
  - test/realpath/triage/AUD-EXIT-054.test.ts and the AUD-EXIT-054 register record (S2, owner phase 29)
  - AUD-TESTU-002, AUD-TESTU-003, AUD-TESTU-012 closed (phase-28 fixed records)
affects: [28-20 (AUD-TESTU-004 buy half), 28-29 (AUD-TESTU-015), 28-32 (sourceTextGate), phase 29 (AUD-EXIT-054)]

actuals:
  tokens: 45000
  tasks: 3
  commits: 7
plan_head_before: 149ca4ac2af53b0c6298efdbd00740f4e4f98959
plan_head_after: e5645553bab5946e388914938074ce7b4812efcf

tech-stack:
  added: []
  patterns:
    - "Hold the graph's own withNonceLock from outside with a test op whose body awaits a promise the test controls; assert nothing of the wallet is sent while held"
    - "A sell that never settles: every private bundle misses and every public transaction of the wallet stays pending, so the settle helper keeps the wallet lock"

key-files:
  created:
    - test/realpath/modules/exit/sellNonceLock.test.ts
    - test/realpath/modules/exit/watchdog.test.ts
    - test/realpath/modules/exit/antiRugBounded.test.ts
    - test/realpath/modules/exit/antiRugReason.test.ts
    - test/realpath/modules/exit/exitInclusionLadder.test.ts
    - test/realpath/modules/exit/stuckFallback.ts
    - test/realpath/triage/AUD-EXIT-054.test.ts
    - .planning/audit/findings/AUD-EXIT-054.json
  modified:
    - scripts/check-realpath-mocks.ts
    - test/unit/sourceTextGate.test.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-002.json
    - .planning/audit/findings/AUD-TESTU-003.json
    - .planning/audit/findings/AUD-TESTU-012.json

key-decisions:
  - "AUD-EXIT-054 (S2, STRAND, owner phase 29): the V2 public fallback signs its swap on its own approval's nonce when the approval's receipt is seen within ethers' 250 ms request cache; registered and confirmed with a knownBug test, not fixed (section 8)"
  - "AUD-EXIT-054 confirmed with set-triage --phase 24 --outcome confirmed, the form check.ts accepts without a Phase 23 run-evidence tuple (the AUD-BUY-069 precedent)"

duration: 23min
completed: 2026-12-21
---

# Phase 28 Plan 16: Exit lock, watchdog and anti-rug tests on the real path Summary

Five exit test files (29 cases) now run the real executeFullSell, the real wallet lock held from outside, a sell that never settles and the signed anti-rug fee; AUD-TESTU-002, -003 and -012 are closed, and the ladder rewrite found and registered AUD-EXIT-054.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) sellNonceLock | e2f007d9 | Held position's sell waits on the held lock (nothing sent for 30 s), then one private sell signed and mined; submitPrivateSell returns the landed hash |
| 2 watchdog | e6e6bfac | Worker exit whose fallback is never mined: watchdog.abort at exitGiveUpMs, one alert, buy row pending, the stuck sell still holds the lock (exit.sell), next queued exit runs; a fast exit leaves no budget timer and no abort |
| 2 antiRugBounded | 6da5b787 | Anti-rug dispatch on the same stuck sell: false at its bound, bounded-abort log and alert, exit-fired-failure, position held, lock held (antirug.sell). `Fixes: AUD-TESTU-002` |
| 3 exitInclusionLadder | 69fd1a51 | Sell-only-held, per-reason attempts and fallback floor, fallback approval and swap under the held lock, AUD-EXIT-011 requote; AUD-EXIT-054 knownBug test |
| 3 register | 79cf955f | AUD-EXIT-054 record |
| 3 antiRugReason | 4216e655 | Anti-rug fee off the signed sell (2.0 and 3.5), routine reasons at the raw fee, registration on each close/failure, approval and sell under the held lock. `Fixes: AUD-TESTU-003`, `Fixes: AUD-TESTU-012` |
| 3 close | e5645553 | AUD-TESTU-002, -003, -012 phase-28 fixed records; `check.ts --stage triage` PASS |

## Cases (29)

- Rewritten: 18 (sellNonceLock 2, watchdog 2, antiRugBounded 1, antiRugReason 8, exitInclusionLadder 5).
- Merged into a rewritten case: 7 (sellNonceLock "exposes submitPrivateSell"; watchdog abort log+alert, next queued exit, no timer leak; antiRugBounded breaker; antiRugReason Test 1 and Test 3b).
- Covered elsewhere (D-09): 4 (antiRugBounded fast submit by dispatchAntiRugExit characterization; ladder Test 1 by fullSellLocked 828:69, Test 3 by exitEngineSell's zero re-read case, AUD-EXIT-024 by the AUD-EXIT-024 triage test plus publicFallbackV2 151:27).
- Each merged or covered case has its row in 28-PRUNE-LIST.md. Tally: unit 1278 (deleted 29), realpath 1301 (added 14: 13 rewritten cases and the AUD-EXIT-054 knownBug case).
- PENDING map: 125 → 120 entries.

## Checks run (once each per commit)

- Changed test files: sellNonceLock 2/2, watchdog 2/2, antiRugBounded 1/1, exitInclusionLadder 5/5, antiRugReason 8/8, AUD-EXIT-054 1/1, unit sourceTextGate 7/7.
- `npm run typecheck`, `npm run check:realpath-mocks` (0 violations, 0 stale), ESLint on the new files: clean.
- The plan's index-access typecheck (`--noUncheckedIndexedAccess`): 0 errors in test/realpath/modules/exit/ and the triage file.
- `check.ts --stage triage`: PASS; the three closed findings are `fixed` with phase-28 records.

## Findings

- **AUD-EXIT-054 (new, S2, STRAND, owner phase 29).** The inclusion ladder's lock case failed on the real code: after the held lock was released, the fallback's approval was mined and seen at the settle helper's first read, and the swap was signed on the approval's nonce. The node log showed one `eth_getTransactionCount(wallet, 'pending')` for two sends: ethers 6.17.0 answers an identical request from its 250 ms request cache. The node refused the swap (`nonce too low: next nonce 3, tx nonce 2`) and the exit failed held (exit.full.failed NONCE_EXPIRED, exit.failed.held). It fails closed (nothing double-sent), and the next cycle sells. A chain whose receipt is ready at the first read (Arbitrum, 250 ms blocks) can hit it; ETH at 12 s blocks cannot. The V2 reset-first approvals and the V3 fallback have the same shape and were not reproduced. Registered per section 8 with `test/realpath/triage/AUD-EXIT-054.test.ts` (knownBug `fallback-swap-signed-on-approval-nonce`, asserting the correct behavior). The lock case itself now drives public transactions at 12 s blocks (as on ETH), and its assertions are unchanged.
- **Closed:** AUD-TESTU-002 (fix commit 6da5b787), AUD-TESTU-003 (4216e655), AUD-TESTU-012 (4216e655).
- **Not closed here, as planned:** the sell half of AUD-TESTU-004 is done (sellNonceLock) and it closes in 28-20; AUD-TESTU-015 closes in 28-29.

## Deviations from Plan

1. **[Rule 3 - Blocking] sourceTextGate.test.ts listed the deleted antiRugReason.test.ts** as an example source reader, so it would fail to read a missing file. The entry was removed in the antiRugReason commit and that unit file was run (7/7). Its two `restrict-template-expressions` errors at lines 502-503 were already there before this change (checked on HEAD); 28-32 owns that file.
2. **Env through createScenario overrides, not vi.stubEnv.** The plan's Task 2 says "env through vi.stubEnv". The real-path tests write no process.env themselves. The keys they need (ETH_ANTIRUG_LIVE_EXECUTE, ETH_ANTIRUG_GAS_MULTIPLIER, PARTIAL_SELL_TARGETS) go through the harness's createScenario overrides, the real-path convention, which snapshots and restores env. AUD-TESTU-015 is still owned by 28-29.
3. **Tracer gate.** Task 1's verify ran once, at commit time, after its final content (CLAUDE.md: no repeated runs). It was not run a second time as a separate tracer gate.
4. **A stuck-sell helper file.** test/realpath/modules/exit/stuckFallback.ts is shared by watchdog.test.ts and antiRugBounded.test.ts (the never-included chain drive, the held position, the lock-holder read). No triage fixture covered a never-mined public fallback.
5. **AUD-EXIT-054's confirmed record uses `--phase 24`.** check.ts takes a phase "28" record only as fixed or operator-wont-fix, and a plain confirmed record needs a Phase 23 run-evidence tuple that only plan 23-16's tool writes. The phase-24 confirmed form follows the AUD-BUY-069 precedent (Phase 27). Its note says it was registered in Phase 28.
6. **Two first-run assertion fixes in my own new tests:** `signed_hashes` holds `{hash, nonce, lastTargetBlock}` objects, not strings. The confirmation-depth wait needed empty blocks mined, because driveChain mines only when something is pending. Neither touched the product claim.

No assertion was weakened to pass. No src/ file was changed.

## Notes for later plans

- Stale comments in src/ still name the deleted tests: src/app/exitWatchdog.ts:9 (test/unit/bot/watchdog.test.ts), src/exit/sellTx.ts:416 (sellNonceLock.test.ts), src/exit/partialSell.steps.sell.ts:178 (antiRugReason.test.ts). These are comment-only and were left alone because tests change no src/ here.
- driveChain mines a wallet's public transaction in the next 50 ms step. With an approval followed by a swap, that timing reproduces AUD-EXIT-054. Exit tests that need a fallback approval should mine public transactions at 12 s blocks, as the ladder's lock case does, unless they target that bug.

## Self-Check: PASSED

- All seven created test/fixture files and the AUD-EXIT-054 record exist; the five old unit files are gone.
- Commits e2f007d9, e6e6bfac, 6da5b787, 69fd1a51, 79cf955f, 4216e655, e5645553 are in HEAD's history.
