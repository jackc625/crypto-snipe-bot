# Phase 28: prune list and per-suite case counts (AC-26, AC-27)

Started by 28-03. Every plan that deletes, merges or adds test cases updates the tables below in the same commit (28-EXECUTION-RULES.md section 7).

## Start counts

Copied from `28-CASE-COUNTS.json` (measured at `f71004cc`, 2026-12-21; method in that file).

| Suite | Cases | Files |
|-------|------:|------:|
| unit | 1335 | 152 |
| integration | 280 | 37 |
| realpath | 1263 | 339 |
| fork | 63 | 19 |

## Deleted cases

One row per deleted case: suite, old file › case, and the covering test file › case (D-09) or the reason.

| Suite | Old file › case | Covering test or reason | Plan |
|-------|-----------------|-------------------------|------|
| unit | test/unit/exitEngineZeroBalance.test.ts › returns true when balance is zero (position already gone) | test/realpath/characterization/fullSellLocked.test.ts › pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed (`toBe(true)`) | 28-15 |
| unit | test/unit/exitEngineZeroBalance.test.ts › marks status as sold when balance is zero | test/realpath/characterization/fullSellLocked.test.ts › pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed (buy row `sold`) | 28-15 |
| unit | test/unit/exitEngineZeroBalance.test.ts › deletes exit state from DB when balance is zero | test/realpath/characterization/fullSellLocked.test.ts › pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed (no exit_state row) | 28-15 |
| unit | test/unit/exitEngineZeroBalance.test.ts › does NOT call sendTxWithRetry when balance is zero (no on-chain sell needed) | test/realpath/characterization/fullSellLocked.test.ts › pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed (nothing submitted to the node) | 28-15 |
| unit | test/unit/exitEngineZeroBalance.test.ts › does NOT record a trade row when balance is zero | test/realpath/characterization/fullSellLocked.test.ts › pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed (no sell row) | 28-15 |
| unit | test/unit/exitEngineZeroBalance.test.ts › non-zero balance still proceeds to on-chain sell (control case) | test/realpath/scenarios/flashbots-v2.test.ts › flashbots-v2-trailing: a V2 Flashbots buy rises past 2x, falls back past the trailing stop, and the private sell is mined (the private sell mined, its sell row written) | 28-15 |
| unit | test/unit/exitEngineSell.test.ts › submits sell tx and inserts a sell row when invoked with reason="stop-loss" | test/realpath/scenarios/flashbots-v2.test.ts › flashbots-v2-stop-loss: a V2 Flashbots buy falls about 41 percent, past the 25 percent stop-loss, and the private sell is mined (exit.full.executed with reason stop-loss, the private sell mined, its sell row with the receipt amount out) | 28-15 |
| unit | test/unit/exitEngineSell.test.ts › insertTrade is called with action="partial_sell" and non-null amountOut from decodeReceipt | test/realpath/modules/exit/exitEngineSell.test.ts › a landed partial sell records the receipt amount out, gas cost and block, and returns true (the old file duplicated its own "executePartialSell — receipt decoding integration" case, rewritten there) | 28-15 |
| unit | test/unit/exitEngine/exitWorker.test.ts › does NOT wrap the submit in an OUTER withNonceLock (the re-entrant-deadlock fix) | test/realpath/modules/exit/exitWorker.test.ts › a REAL worker→executeFullSell→approval exit RESOLVES (no deadlock) and releases the sell-lock (merged: with the real executor and the real wallet lock, the exit signs its approval and its sell through the worker and completes, which an outer worker-level lock would deadlock) | 28-15 |
| unit | test/unit/exitEngine/sellNonceLock.test.ts › exposes submitPrivateSell (the nonce-locked sell-submit seam) | test/realpath/modules/exit/sellNonceLock.test.ts › submitPrivateSell returns the landed result of the sell it submitted (merged: that case calls the seam and checks its result) | 28-16 |
| unit | test/unit/bot/watchdog.test.ts › emits op:watchdog.abort pino log + sendCtxAlert with a remediation pointer | test/realpath/modules/exit/watchdog.test.ts › a worker exit whose fallback sell is never mined is given up at its bound with watchdog.abort and an alert, the position stays held, and the next queued exit runs (merged: the same hung exit's watchdog.abort log and its alert text) | 28-16 |
| unit | test/unit/bot/watchdog.test.ts › processes the next queued exit after the first submit is watchdog-aborted | test/realpath/modules/exit/watchdog.test.ts › a worker exit whose fallback sell is never mined is given up at its bound with watchdog.abort and an alert, the position stays held, and the next queued exit runs (merged: the next queued exit closes after the abort, while the stuck sell still holds the wallet lock) | 28-16 |
| unit | test/unit/bot/watchdog.test.ts › leaks no timer after a fast submit (finally clearTimeout) | test/realpath/modules/exit/watchdog.test.ts › a worker exit that lands under its bound passes through: sold, no watchdog.abort or alert even past the bound, and no budget timer left (merged: the 'exit.watchdog-budget' timer is gone from the live timer registry after the settled submit) | 28-16 |
| unit | test/unit/exitEngine/antiRugBounded.test.ts › a timed-out anti-rug exit still records toward the circuit breaker (a consumed trigger slot) | test/realpath/modules/exit/antiRugBounded.test.ts › a stalled anti-rug exit is freed at its bound: false, the bounded-abort log and alert, a failure toward the breaker, and the position still held (merged: the same stalled exit records exit-fired-failure in the breaker's recent triggers) | 28-16 |
| unit | test/unit/exitEngine/antiRugBounded.test.ts › a FAST anti-rug submit (resolves under budget) passes its value straight through (no false-abort) | test/realpath/characterization/dispatchAntiRugExit.test.ts › pins 218:128, 368:39, 383:68, 285:4 — live, an intent position: a dispatch the watchdog aborts while the alert fails, a dispatch that sells, then the tripped breaker (step 2: the live dispatch that sells returns 'sold', success true, and the breaker records exit-fired-success) | 28-16 |
| unit | test/unit/exitEngine/exitInclusionLadder.test.ts › Test 1 (LADYS no-double-sell — CANONICAL): private reported not-included but reconcileInclusion finds it INCLUDED → public fallback ABORTED | test/realpath/characterization/fullSellLocked.test.ts › pins 828:69, 886:23, 887:29, 949:12, 1154:20, 1154:58, 1176:54 — a private sell the strategy could not see (receipt index lagging) is found included by the guard once the receipt shows: no fallback, closed, watched on its own nonce (relanded, alerted, then final) | 28-16 |
| unit | test/unit/exitEngine/exitInclusionLadder.test.ts › Test 3 (abort on zero balance): re-fetched balanceOf returns 0 → public fallback aborts (no swap submitted) | test/realpath/modules/exit/exitEngineSell.test.ts › a close with no new transaction (the guard re-reads 0 after the private sell missed, so no fallback) decodes nothing and records nulls (exit.fallback.aborted.zero-held, no fallback sent, true) | 28-16 |
| unit | test/unit/exitEngine/exitInclusionLadder.test.ts › AUD-EXIT-024: with a reset-required token over a short non-zero allowance, the private-leg and the public-fallback approvals each reset to 0 first | test/realpath/triage/AUD-EXIT-024.test.ts › nonzero-allowance-replaced-directly (the exit-time approval resets to 0 first) and test/realpath/characterization/publicFallbackV2.test.ts › pins 151:27 (the else: reset first) (the fallback's approval resets to 0 first, settled, then approves) | 28-16 |
| unit | test/unit/exitEngine/antiRugReason.test.ts › Test 1: the reason parameter type includes 'anti-rug' | test/realpath/modules/exit/antiRugReason.test.ts › an anti-rug private sell is signed at ETH_ANTIRUG_GAS_MULTIPLIER times the priority fee (2.0 and 3.5), and its attempt row is an anti-rug attempt (merged: its typed executeFullSell(..., 'anti-rug', ...) calls compile under npm run typecheck and run; the old case's temp-directory check of its own type query is not kept) | 28-16 |
| unit | test/unit/exitEngine/antiRugReason.test.ts › Test 3b: gasMultiplier is threaded into the private escalation (Gap-1 closure + Finding A) | test/realpath/modules/exit/antiRugReason.test.ts › an anti-rug private sell is signed at ETH_ANTIRUG_GAS_MULTIPLIER times the priority fee (2.0 and 3.5), and its attempt row is an anti-rug attempt (merged: the multiplier is read off the signed private sell's fees, on the anti-rug leg's attempt row) | 28-16 |
| unit | test/unit/exitEngine/attemptBudget.test.ts › anti-rug budget (1) → exactly 1 private submission (NOT 2 — the WR-05 off-by-one) | test/realpath/modules/exit/exitInclusionLadder.test.ts › a anti-rug exit whose private sells miss makes one private attempt, then a fallback floored at the wider anti-rug slippage (one distinct signed private sell from escalatePrivateSell's anti-rug budget 1) | 28-17 |
| unit | test/unit/exitEngine/attemptBudget.test.ts › routine budget (2) → exactly 2 private submissions (NOT 3) | test/realpath/modules/exit/exitInclusionLadder.test.ts › a trailing-stop exit whose private sells miss makes MEV_SELL_FALLBACK_ATTEMPTS (2) private attempts, then a fallback floored at the routine 5% slippage (two distinct signed private sells from the routine budget 2) | 28-17 |
| unit | test/unit/exitEngine/attemptBudget.test.ts › budget 0 → ZERO private submissions (straight to public; NOT promoted to 3+1 via the `\|\| 3` bug) | test/realpath/characterization/submitWithReconciliation.test.ts › pins 715:4: a private budget of 0 signs nothing and ends the escalation with no alert (escalatePrivateSell budget 0: no bundle sent) | 28-17 |
| unit | test/unit/exitEngine/attemptBudget.test.ts › explicit retries=0 → exactly 1 submission (0 retries honored, NOT promoted to 3 → 4) | test/realpath/modules/exit/attemptBudget.test.ts › submitWithReconciliation runs maxRetries+1 attempts: an explicit retries=0 (the anti-rug budget 1 after the budget-1 mapping) signs exactly 1 attempt, not 3+1 (merged: the old layer-1 maxRetries=0 case and this one are the same sendTxWithRetry call on the real path) | 28-17 |
| unit | test/unit/exitEngine/failedExitBalanceTruth.test.ts › Test 5: a failed ANTI-RUG exit on a still-held position re-arms the poll timer AND keeps anti-rug (BOTH present) | test/realpath/modules/exit/failedExitBalanceTruth.test.ts › a thrown anti-rug exit with the position still held: false, exit_failed_held counted, the poll re-armed and anti-rug kept (merged: the same failed anti-rug exit, its poll re-armed after the caller cleared it and its anti-rug registration kept; the old Test 1 rewritten there) | 28-17 |

## Added / deleted tally

| Suite | Start | Added | Deleted | Now |
|-------|------:|------:|--------:|----:|
| unit | 1335 | 0 | 70 | 1265 |
| integration | 280 | 0 | 0 | 280 |
| realpath | 1263 | 62 | 0 | 1325 |
| fork | 63 | 0 | 0 | 63 |

## Notes

- 28-03 (operator answer to the old-scripts list, AC-40): the eight deleted scripts had no test that only tested them, so no case was deleted. `test/unit/env/entryEnvFirst.test.ts` lost list entries (data), not cases.
- 28-15: a case moved to another suite counts as deleted in its old suite and added in its new one; a case covered by a real-path test (D-09) counts as deleted only, with its row above.
- 28-15: test/unit/exitEngine.test.ts (35 cases) tests pure functions only, so it stays in the unit suite with its fakes removed (D-07); no case moved or deleted.
- 28-16: the inclusion ladder's old reason-aware attempts and slippage cases are rewritten per reason (a routine exit and an anti-rug exit, each with its private attempt count and its fallback floor). test/realpath/triage/AUD-EXIT-054.test.ts (1 case) is new: the knownBug test of the finding the ladder rewrite found (section 8).
- 28-17: test/realpath/modules/exit/failedExitBalanceTruth.test.ts has one case per false-returning branch of executeFullSell (AUD-TESTU-016): 15 branch cases are new, beside the 6 cases rewritten from the old file's 5 (its dust boundary is two cases, one per side).
