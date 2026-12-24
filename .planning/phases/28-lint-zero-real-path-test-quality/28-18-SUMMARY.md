---
phase: 28-lint-zero-real-path-test-quality
plan: 18
subsystem: testing
tags: [real-path, buy-path, deliberate-buy, nonce-lock, no-double-buy, fail-clean, vitest]
status: complete

requires:
  - phase: 28-17
    provides: the exit-path rewrites; the PENDING map at 116 entries
provides:
  - test/realpath/modules/buy/buyNonceLock.test.ts (the snipe's buy submit on the real wallet lock)
  - test/realpath/modules/buy/deliberateBuyAffordability.test.ts (CR-01 and HI-01 on real fee and balance reads)
  - test/realpath/modules/buy/deliberateBuyArmMonitoring.test.ts (arming and monitoring through the in-bot startup step)
  - test/realpath/modules/buy/noDoubleBuyReconcile.test.ts (the no-double-buy guard with chain-made outcomes)
  - test/realpath/modules/buy/snipeFailClean.test.ts (never-broadcast fail-clean and AUD-BUY-002's correct behavior)
  - AUD-TESTU-006 and AUD-TESTU-014 closed (phase-28 fixed records)
affects: [28-20 (AUD-TESTU-004 closes there), 28-34 (W2 gate), 28-51 (AUD-TESTQ-017, -019 won't-fix list)]

actuals:
  tokens: 19400
  tasks: 3
  commits: 6
plan_head_before: 5ea826b44ea9fe30cf5c3df276b7354f18bfd50f
plan_head_after: da39b3420379f4faf2f9eb691ea8c05316021b2b

tech-stack:
  added: []
  patterns:
    - "The deliberate buy driven through runDeliberateBuy with a typed DeliberateBuyIo that answers the confirmation line, so arming is read from the running bot"
    - "A genuine landed-not-ours at the guard: hold the guard's nonce read after buy.private.not-landed, mine the wallet's own transaction at the attempt's nonce, release"
    - "A mined-reverted private attempt reaching the guard: revert the router swap, mine it, hide its receipt through the strategy's reads, then show it"

key-files:
  created:
    - test/realpath/modules/buy/buyNonceLock.test.ts
    - test/realpath/modules/buy/deliberateBuyAffordability.test.ts
    - test/realpath/modules/buy/deliberateBuyArmMonitoring.test.ts
    - test/realpath/modules/buy/noDoubleBuyReconcile.test.ts
    - test/realpath/modules/buy/snipeFailClean.test.ts
  modified:
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTU-006.json
    - .planning/audit/findings/AUD-TESTU-014.json
  deleted:
    - test/unit/bot/buyNonceLock.test.ts
    - test/unit/bot/deliberateBuyAffordability.test.ts
    - test/unit/bot/deliberateBuyArmMonitoring.test.ts
    - test/unit/bot/noDoubleBuyReconcile.test.ts
    - test/unit/bot/snipeFailClean.test.ts

key-decisions:
  - "The arm-monitoring cases run the deliberate buy through the bot's startup step runDeliberateBuy (where it lives since Phase 24) and read the running bot's monitor timer, its exit_state poll, the LP baseline, the anti-rug registration and the restart scan (AUD-TESTU-006)"
  - "The arm-monitoring (d2) case uses a genuine landed-not-ours (the wallet's own transaction took the nonce) instead of a hidden receipt, so 'arms nothing' is asserted only where nothing of the buy landed"
  - "The plan's 'concurrent triggers' for noDoubleBuyReconcile had no case in the old file; a snipe of the same token while the deliberate buy is in flight is already test/realpath/triage/AUD-SCRIPTS-004.test.ts's race case, so no case was added"

duration: 19min
completed: 2026-12-21
---

# Phase 28 Plan 18: Buy-path unit files rewritten on the real path Summary

**The five buy-path unit files now run the real snipe and deliberate buy on the simulated chain: the real wallet lock, real fee and balance reads, chain-made reconcile outcomes and the in-bot arming step. AUD-TESTU-006 and AUD-TESTU-014 are closed.**

## Performance

- Duration: about 19 min
- Tasks: 3 (6 commits)
- Files: 5 test files created, 5 deleted, 5 planning or register files changed

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 3b01d08f | buyNonceLock on the real lock |
| 2 | 70800e86 | deliberateBuyAffordability on the real path |
| 2 | c5e572b6 | deliberateBuyArmMonitoring on the real path (`Fixes: AUD-TESTU-006`) |
| 3 | 5eac7261 | noDoubleBuyReconcile on the real path |
| 3 | 8b0837b9 | snipeFailClean on the real path (`Fixes: AUD-TESTU-014`) |
| 3 close | da39b342 | AUD-TESTU-006 and AUD-TESTU-014 phase-28 fixed records; `check.ts --stage triage` PASS |

## Cases (29 old cases)

- **buyNonceLock (3):** 1 rewritten. A snipe waits while the graph's real `withNonceLock` is held from outside: no intent row and nothing signed for 30 s. After the release, one bundle buy is signed and mined, and the buy row records its hash. The "exposes submitBuyTx" and "returns the real hash" cases were merged into it.
- **deliberateBuyAffordability (5):** 4 rewritten. CR-01: a 0.05 buy on a wallet 1 wei short of its own floor is refused. The refusal's details show mode `deliberate`, snipe value 0.05 and the expected floor. The same balance passes for 0.01, and an affordable 0.05 buy lands for 0.05. HI-01: a 50x base-fee rise after the private attempt misses aborts the public buy at the live re-check. The calm-gas case is covered by `deliberateBuyBody.test.ts`.
- **deliberateBuyArmMonitoring (6):** 6 rewritten, all through `runDeliberateBuy`. For the public-fallback, private and late landings, each case checks:
  - the buy row for 0.01
  - the live exit-monitor timer
  - the exit_state row with the tokens bought, and the next poll's write
  - the stored LP baseline
  - the anti-rug registration on the pair
  - for (a), the restart scan's resume sets

  On a chain-truth abort or a genuine landed-not-ours, nothing is armed. When the LP baseline read fails, the exit monitor stays armed and polling, `antirug.baseline-snapshot-failed` is logged, and nothing is registered.
- **noDoubleBuyReconcile (13):** 7 rewritten:
  - a mined-reverted private attempt (the guard fails closed with `reverted`)
  - tokens received after a not-landed reconcile
  - a clean miss (exactly one public buy for the amount, mined and recorded)
  - WR-02 already-held allowed
  - WR-02 delta abort
  - WR-02 nonce-consumed abort
  - WR-03 reverting public quote

  Each case counts the token's executed buys (at most one). Six cases are covered by existing real-path tests (D-09, rows in 28-PRUNE-LIST.md).
- **snipeFailClean (2):** 2 cases.
  - **Never broadcast:** the relay refuses every simulation, so nothing leaves the bot. The snipe fails clean with the structured log and no secret, and there is no row. The intent is resolved `never-sent` and the claim is released. The old fail-clean log case is merged into this one.
  - **AUD-BUY-002, new:** the strategy throws after its first-block bundle was sent. That bundle is included, and the bot keeps one row and arms it, with no fail-clean.

Counts: unit 1243 → 1222 after this plan's deletions (113 deleted in total so far); realpath 1351 (88 added in total so far). The fake-ban gate's PENDING map went from 116 to 111 entries.

## Findings

- **Closed:** AUD-TESTU-006 (fix commit c5e572b6) and AUD-TESTU-014 (fix commit 8b0837b9). Both are `fixed` with phase-28 records, and `check.ts --stage triage` PASS.
- **Noted:** AUD-TESTU-004. Its buy half is done here (buyNonceLock); it closes in 28-20.
- **Left for 28-51:** AUD-TESTQ-017 and AUD-TESTQ-019 (their recommendation is "none; the edit stands").
- **New findings:** none. Every rewritten case passed on the real code at its first run.

## Checks run

- Each new file ran once: `vitest run --project realpath <file>`. Two files were re-run once each after a type-only edit made after their run (buyNonceLock: a removed redundant assertion; deliberateBuyArmMonitoring: a typed resume-row read). The affordability file was re-run once after its ESLint fixes. Final results: 1, 4, 6, 7 and 2 cases passed.
- `npm run typecheck`: PASS. `npm run check:realpath-mocks`: 0 violations, 0 stale entries, 111 PENDING files.
- ESLint on `test/realpath/modules/buy` with `--max-warnings=0` and `no-unnecessary-condition` off: 0 problems.
- Index-access typecheck (`--noUncheckedIndexedAccess`): 0 errors in `test/realpath/modules/buy/`.
- `check.ts --stage triage`: PASS.
- Tracer gate (Task 1): the verify line passed once. Per CLAUDE.md, the test was not run a second time.

## Deviations from Plan

1. **No concurrent-trigger case in noDoubleBuyReconcile.** The plan's one-line action mentions "concurrent triggers", but the old file has no such case. Its 13 cases are all about the deliberate guard's outcomes. A same-token snipe during an in-flight deliberate buy is already covered by `test/realpath/triage/AUD-SCRIPTS-004.test.ts`'s race case, so nothing was added (CLAUDE.md: no extra cases). The "one buy per chain:token" property is asserted in every rewritten case through the count of executed buys.
2. **Arm-monitoring (d2) uses a genuine landed-not-ours.** The old case's "arms nothing" would be wrong for a buy that actually landed but whose receipt is hidden; the intent watch arms that one later. So the case makes another transaction of the wallet take the nonce. Only that way is "arms nothing" the correct behavior.
3. **Merged cases.** Three cases were merged into the rewritten case that calls the same seam: buyNonceLock ×2 and snipeFailClean's log case. All three are logged in 28-PRUNE-LIST.md.

No gate or checker script was changed beyond removing the five PENDING entries.

## Known Stubs

None.

## Notes

- `src/exit/sellTx.ts:417` names `buyNonceLock.test.ts` in a comment. The file still exists under that name at its new path, so the comment was left alone: tests change no src/ code.
- `test/helpers/strategyChain.ts` is still used by other files, so it was kept.

## Self-Check: PASSED

- The five created files exist, and the five old files are gone.
- Commits 3b01d08f, 70800e86, c5e572b6, 5eac7261, 8b0837b9 and da39b342 are ancestors of HEAD.
