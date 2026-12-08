# 24-31 slice 3 hand-off (Tasks 3-4: CR-22 as AUD-EXIT-050 per D-625, the V5 NEW-1 cases, WR-67, WR-68, WR-71 as AUD-EXIT-051..053, IN-67 plain)

Executor: sequential, main working tree, Node 22.16.0. Base 56cba271 (the orchestrator's slice 3 notes). No STOP. No new S0/S1 bug; no new finding at all (the V5 NEW-1 cases pass on today's code). Nothing the bot buys or sells changed beyond D-625 and D-599. No change under test/rails/** or test/unit/rails/**; one additive harness capability in test/realpath/harness/chain.ts, self-tested, in its own commit (176c371e).

## Commits (56cba271..)

- 4624e867 test(24-31): AUD-EXIT-050 RED (registered: S2, OD-54 / D-04, phase24 additions wave D; triage confirmed)
- 1d8fa40d behavior(24-31): the missed private sell's guard waits only until the last bundle's last target block has passed (bounded), reconciles it once and releases the lock (Fixes: AUD-EXIT-050; carries the fixedBug conversion, case (b), and the AUD-EXIT-034 / AUD-TX-051 setup adaptations)
- 17294c56 docs(24-31): record AUD-EXIT-050 fixed
- 99f04a16 test(24-31): the V5 NEW-1 exit-sell cases in AUD-TX-052.test.ts (Pinned-by)
- 176c371e test(24-31): harness failNext and hold blockTag 'numbered' narrowing (self-tested)
- 90cf72d5 test(24-31): AUD-EXIT-051, -052, -053 RED (registered: S2, S3, S3; OD-54, OD-54, OD-42; D-04, D-04, D-36)
- 84fd641d behavior(24-31): decided per own nonce, scan never from genesis, chain-truth sale closes as the live path (Fixes: AUD-EXIT-051, AUD-EXIT-052, AUD-EXIT-053; carries the fixedBug conversions)
- 3048279a docs(24-31): record AUD-EXIT-051..053 fixed
- 5648934d behavior(24-31): IN-67 plain, per-attempt map pruning (OD-54; Pinned-by exitAttemptKillPoints)
- 815a5bf2 docs(24-31): disposition ledger: CR-22, WR-67, WR-68, WR-71 fixed, IN-67 plain; open 74 -> 69
- bcd6c462 test(24-31): AUD-EXIT-042's setup adapted to the window-0 guard (Pinned-by)
- this hand-off: docs(24-31)

## Findings

- AUD-EXIT-050 (S2, LOSS; CR-22; D-625, card OD-54, ruling D-04), fixed in 1d8fa40d. afterMiss (fullSellLocked, inside submitPrivateSell's lock hold) no longer reconciles over rcfg.confirmWindowMs. When the missed result carries `lastTargetBlock`, it waits through `waitPastTargetBlock(ctx.httpProvider, lastTargetBlock, boundMs, rcfg.pollMs)` with `boundMs = max(0, lastTargetPlannedAt + (bundleTargetBlocks() + 1) x ctx.chain.blockTimeMs + RPC_TIMEOUT_MS - now)` (anchored at the wait's start when lastTargetPlannedAt is missing), logs `exit.guard.target-wait` (end, lastTargetBlock, boundMs), then reconciles once with window 0 (lender hashes as before) and releases. BroadcastHandle gets optional `lastTargetBlock` and `lastTargetPlannedAt`; Flashbots writes both beside signedTxHash in the relay-timeout branch and before the fan-out (plannedAt = Date.now() right after the planning getBlockNumber); the decided-not-landed clear (reconciliation.ts) clears both; escalatePrivateSell's missed and upgraded results carry both. reconciliation.ts step-aside comment rewritten (cites D-625, replaces D-466); exitBudget.ts dashboardSellBudgetMs comment corrected, value unchanged. Claim second-window-delays-antirug (RED: B signed 48.3 s after A's last attempt was decided; bound one attempt window, 36 s) is fixedBug; plain case stalled-head-wait-ends-at-bound added. Acceptance greps: `rcfg.confirmWindowMs` in exitEngine.ts 0; `broadcast.lastTargetBlock` and `broadcast.lastTargetPlannedAt` in flashbots.ts 2 each; `waitPastTargetBlock(` in exitEngine.ts 1; D-625 cited in reconciliation.ts.
- V5 NEW-1 (D-609): two plain cases in AUD-TX-052.test.ts, exit-sell-cancel-resolves-cancelled and exit-sell-takeover-resolves-preempted; both pass on today's code, so no register entry.
- AUD-EXIT-051 (S2, LOSS; WR-67; D-599, OD-54 / D-04), fixed in 84fd641d. decideExitAttempt decides per own nonce: every nonce carrying an own hash must be used by an identified transaction that is none of the row's hashes (another attempt's, or one found by the scan), or be unused with every own window passed; otherwise the row stays open. One scan per nonce, cursor key `id:nonce` (scanForWalletNonce is generic over its key). The window-passed rule and the other-attempt check run per nonce. A single-nonce row's outcome object is unchanged; a multi-nonce row's is the last nonce's outcome plus `perNonce`. RED: the row resolved nonce-used-by-attempt (B's anti-rug attempt at N) while A's sale had landed at N+1.
- AUD-EXIT-052 (S3, STRAND; WR-68; D-599, OD-54 / D-04), fixed in 84fd641d. `exitAttemptScanStart`: created_block > 0 as before; created_block 0 locates the block where the wallet's nonce passed N by binary search on `getTransactionCount(wallet, block)`, kept as the scan cursor; a refused historical read starts the scan at `max(0, head - MAX_SCAN_BLOCKS)` and never retries (MAX_SCAN_BLOCKS exported from txSettle.ts, the one 256). Claims scan-from-genesis-never-resolves and historical-refused-scan-from-genesis are fixedBug (the second: no eth_getBlockByNumber below head - 256, row open, [EXIT UNRESOLVED] once).
- AUD-EXIT-053 (S3, none; WR-71; OD-42 / D-36), fixed in 84fd641d. recordAttemptFromChain's partial branch re-reads the balance; at or below dust a trade position goes to `closeRecordedSale` (an intent position: teardownGenuineClose); a failed read keeps it open. The full branch's close moved into `closeRecordedSale`, which now calls beginPendingClose before startInclusionRecheck (teardownGenuineClose at once when already final). RED: buy row pending after the boot pass; the next poll closed it through the empty-wallet branch with a second, hashless 'sell' row.
- IN-67 plain (5648934d): `forgetExitAttemptState(id)` deletes the attempt's unresolved-since, alert keys and every `id:*` scan cursor in done() and wherever watchExitAttempt drops the id.
- Register changes: four finding files, OD-54's findings (+050, 051, 052), OD-42's (+053), four phase24 additions rows, their triage records. SEAL-24d (Task 26) covers them.

## Harness capability added

- test/realpath/harness/chain.ts: `OperationMatch.blockTag: 'numbered'` narrows a fault or hold on eth_call, eth_estimateGas, eth_getBalance, eth_getCode, eth_getStorageAt or eth_getTransactionCount to reads at a block number (hex quantity or EIP-1898 object), sparing 'latest', 'pending' and the other named tags; other methods or values are refused at arming time; describe() names it. Self-test: test/realpath/harnessBlockTag.test.ts (2 tests).

## New and converted test files

- New: test/realpath/triage/AUD-EXIT-050.test.ts (claim + plain case (b)), AUD-EXIT-051.test.ts (1 claim), AUD-EXIT-052.test.ts (2 claims), AUD-EXIT-053.test.ts (1 claim), test/realpath/harnessBlockTag.test.ts (2 tests). All claims fixedBug.
- Changed: AUD-TX-052.test.ts (+2 plain cases), AUD-EXIT-034.test.ts, AUD-TX-051.test.ts, AUD-EXIT-042.test.ts (setup and detail checks, claims unchanged; D-658, D-666).

## Decisions and deviations (one line each)

- D-655: V5 NEW-1 is two plain `it`s (cancel, takeover) in one test commit, not one: each variant needs its own world (T alone; T with U).
- D-656: AUD-EXIT-050 case (b) runs with MEV_CONFIRM_WINDOW_MS=12000 (D-626's floor) so A's last attempt ends before the guard's bound and the wait really polls (asserted boundMs > 2 polls); the alternating head-read failures stop two polls before the latest bound, because a failed read at the bound would be handed by ethers' 250 ms request cache to B's sign-time head read at the same fake instant and fail B's attempt (not the wait under test).
- D-657: in fake time the guard's window-0 receipt read is the same request as the escalation's last read at the same instant, so ethers answers it from its 250 ms cache; case (b) asserts the reconcile's following 'latest' nonce read instead. Live, the cache can only serve a null under 250 ms old, the nonce read follows, and the fallback signs at the same nonce under the lock: no money effect.
- D-658: AUD-EXIT-034's detail checks accept either op first at the freed nonce (B's buy: nonce-used-by-other; the fallback: nonce-used-by-attempt), both correct under D-625; AUD-TX-051 claim 1's lender now mines at the guard's one reconcile (its 'latest' nonce read parked by a hold) instead of inside the removed guard window. fixedBug claims and correct values unchanged; both in the fix commit.
- D-659: Grades: AUD-EXIT-050 S2/LOSS (a rug exit of another position waits 45-105 s), AUD-EXIT-051 S2/LOSS (a landed sale never recorded), AUD-EXIT-052 S3/STRAND (partial take-profits held back for good), AUD-EXIT-053 S3/none (a hashless second sale row and exit_state deleted before depth).
- D-660: AUD-EXIT-052's world is BSC with the operator's own transaction (signed with the wallet, 1 wei to another address) as the nonce's user: on ETH the Flashbots planning head read follows attemptCreatedBlock in the same fake instant and gets the cached failure (no attempt row is written), and a cancel or another exit attempt as the user resolves through other branches, never reaching the scan.
- D-661: the harness narrowing is 'numbered' (state at a block number), not "every tag other than latest": the bot's own 'pending' nonce reads must keep answering, as a real non-archive node answers them.
- D-662: AUD-EXIT-053's claim reads the buy row right after the boot pass and the sale rows after two polls: under the bug the first poll (within 1 s) closes the position through the empty-wallet branch, so "pending and armed" is only visible before the resume; the hashless second row is the lasting harm.
- D-663: a recovered partial that closes the position uses the full branch's finality handler (closeRecordedSale); on a reorg it restores the exit_state saved after the tiers were marked, so the recovered tier stays completed (conservative: never sold again).
- D-664: afterMiss's window-0 reconcile keeps reconcileInclusion's uncaught after-window reads, so a failing RPC there throws out of the private sell into executeFullSell's balance-truth catch (retried), as before but with fewer in-window retries.
- D-665: check.ts --stage phase24 ran four times as D-654 allows: after 4624e867 (only AUD-EXIT-050's AC-02 and AC-49), after 17294c56/176c371e (PASS fail=0), after 90cf72d5 (only the 3 AC-02 and 4 AC-49 of 051..053), after 815a5bf2 (PASS fail=0); a fifth after bcd6c462 for the slice end (PASS fail=0). --stage triage after every registration and fix (PASS).
- D-666: the pinned set ran at 815a5bf2: 76 files, 245 tests, 1 failed (AUD-EXIT-042: its snipe launched after the escalation gave up and relied on the removed guard window to queue ahead of the fallback); fixed by launching while the last private attempt is out (bcd6c462), rerun 1/1. Not a defect of the fix.
- D-667: observation, not registered: ethers' 250 ms request cache shares a failed eth_blockNumber with every caller of the same provider in that window (seen in an early case (b) run: A's fallback and B's attempts failed on one cached failed head read). It is ordinary transient-RPC handling (the exits end failed-held and retry); no money path decides from it.
- D-668: no refusal by the secret-read hook; test/.env.test was read with the Read tool once (MEV_* and RPC defaults).

## Tests run (0 failed, 0 unhandled errors unless stated)

- REDs, each after its last edit: AUD-EXIT-050 1/1 knownBug; AUD-EXIT-051, -052, -053 3 files 4 tests knownBug.
- Task 3 verify list (fixed): AUD-EXIT-050 2/2, AUD-EXIT-034 + AUD-TX-051 3/3, AUD-TX-052 (5 tests) and exitAttemptKillPoints (6) passed; the V5 cases 2/2.
- Task 4 verify list (fixed): AUD-EXIT-051..053 3 files 4 tests; AUD-EXIT-048, -034, -040, -043, exitAttemptKillPoints, AUD-EXIT-050 6 files 13 tests; IN-67's pinned exitAttemptKillPoints 6/6.
- Harness: harnessBlockTag + harnessStorage + harness.test.ts 3 files 59 tests.
- Pinned set (every triage AUD-EXIT-*, AUD-TX-002, -032, -036..-053, exitAttemptKillPoints, buyIntentKillPoints, txSettle, nonceLock, exitTakeoverBackstop, AUD-ANTIRUG-004, harnessBlockTag): 76 files, 245 tests, 244 passed, 1 failed (AUD-EXIT-042, D-666), 0 unhandled; after bcd6c462 AUD-EXIT-042 1/1.
- test/realpath/scenarios, last and alone: 4 files, 22/22. No recording changed.
- unit + integration once: 165 files, 1521 tests.
- tsc: tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json clean.
- check-commit-taxonomy after each behavior commit and at the end: 0 violations (RESULT PASS). check-signing-census: 0 problems (27 sites, locked 15, unlocked 12, unknown 0). check-realpath-mocks: 0 violations (405 files).
- check.ts --stage triage: RESULT PASS fail=0. --stage phase24 --through-wave D at 815a5bf2: RESULT PASS fail=0; slice-end run at bcd6c462: `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0`.

## For slice 4

- Final HEAD: this hand-off's docs(24-31) commit, on bcd6c462.
- Next: Task 5.
- Gate run F should expect 5 more realpath files than after slice 2 (AUD-EXIT-050, -051, -052, -053, harnessBlockTag) and 2 more tests in AUD-TX-052. AUD-EXIT-052 mines 300 empty blocks in claim (b); AUD-EXIT-050 case (b) overrides MEV_CONFIRM_WINDOW_MS=12000.
- Sell-path change for Task 22's C-3: no change to sell calldata, floor or quote. Timing only: after a missed private sell the guard no longer waits a second confirm window, so the public fallback (same nonce, same floor rules) signs up to 45-105 s sooner, and a queued op of another position gets the wallet that much sooner. Exit-attempt decisions (no sends) now go per own nonce and never scan from genesis; a chain-truth recorded close now marks the pending close.
- Behaviour a later slice should know: `exit.guard.target-wait` is a new op (info); `exit.attempt.scan-located`, `exit.attempt.scan-bounded`, `exit.attempt.recovered-partial.closed-position` and `exit.attempt.recovered-partial.balance-failed` are new ops; a multi-nonce exit attempt's not-landed outcome carries `perNonce`; MAX_SCAN_BLOCKS is exported from txSettle.ts; scanForWalletNonce takes any key type; tests that launch a buy after `exit.private.not-landed` to beat the fallback must launch it while the last private attempt is out (D-666).
- Disposition ledger: open is 69.
