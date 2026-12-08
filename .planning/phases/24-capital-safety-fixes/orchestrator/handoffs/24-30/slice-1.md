# 24-30 slice 1 hand-off (Tasks 1-3 done: AUD-EXIT-048 and AUD-TX-052 registered and fixed, the T-24-10515 re-arm case added)

Executor: sequential, main working tree, Node 22.16.0. Base 98856b18 (the orchestrator's slice 1 notes). No STOP: no new S0/S1, no money-behaviour change beyond the plan and D-598..D-601, no change under test/rails/**, test/unit/rails/** or test/realpath/harness/**.

## Commits (98856b18..)

- a9ced62a test(24-30): AUD-EXIT-048 RED (registered: finding S2, OD-54, phase24 addition wave D; triage confirmed)
- b1f370b8 behavior(24-30): an exit attempt whose nonce is used with no visible receipt is decided from the wallet's transaction found on chain at that nonce (Fixes: AUD-EXIT-048)
- 98bcd56a docs(24-30): record AUD-EXIT-048 fixed
- 34001ad6 test(24-30): AUD-TX-052 RED (registered: finding S3, OD-54, phase24 addition wave D; triage confirmed)
- d030327b behavior(24-30): the bloXroute nonce cancel records an anti-rug taker's hash and its own transfer, tagged, in the send's write-ahead record (Fixes: AUD-TX-052)
- d898067a docs(24-30): record AUD-TX-052 fixed
- 1e83722d test(24-30): the exit poll is re-armed after the anti-rug dispatch's watchdog gives up an upgrade (Pinned-by: test/realpath/triage/AUD-EXIT-014.test.ts)
- this hand-off: docs(24-30)

## Findings

- AUD-EXIT-048 (T-24-11711), fixed in b1f370b8. decideExitAttempt no longer resolves `not-landed` from "nonce used + no own receipt + head past every bundle's lastTargetBlock". It scans the blocks from the attempt's created_block for the wallet's transaction at the nonce, using the same bounded, resumable scan as decideIntent: 64 blocks per check, now shared in src/utils/walletNonceScan.ts, with bot.ts switched to it and no behaviour change there. If the transaction is any of the attempt's own, takeover, contested or cancel hashes, the attempt stays open until its receipt decides it. Any other transaction resolves it `not-landed` / `nonce-used-by-other` and records that hash. A search that has not finished stays open and keeps the `[EXIT UNRESOLVED]` by-hand alert; a failed block read is inconclusive and also stays open.
- AUD-TX-052 (T-24-11214), fixed in d030327b. settleOpenNonce now passes `cancelOnSigned` to the cancel's settle:
  - A D-57 takeover is forwarded to `broadcast.onSigned` tagged takeover. A failure to record it reaches the taker, which then sends nothing.
  - Each 0-value transfer the settle signs is forwarded tagged `cancel: true`, never as a plain buy or sell hash. If it cannot be recorded it is still sent and the bridge logs `bloxroute.cancel.record-failed`.
  - The two buy hooks write `{hash, nonce, cancel: true}`. The new `ownIntentHashes` leaves out takeovers and cancels at every bot.ts reader that treats a hash as the buy: the deliberate outcome, the deliberate public leg's priorHashes, closedRecordsFromChain, holdWhileBuyCanLand and signedAttempts. This means a cancel's status-1 receipt can never become a trades row or a lost-race "private landing".
  - decideIntent resolves a cancel receipt `not-landed` with reason `cancelled: <hash>` (op `buy.intent.cancelled`). Its nonce scan counts every recorded hash as ours.
  - On the exit side, ExitAttemptRecorder records a cancel tagged (not in `own`, never fail-closed), and decideExitAttempt resolves a cancel receipt `not-landed` / `cancelled`. The private-sell hook and both fallback `sellSigned` hooks record a cancel with no budget check, no beforeSend and no markSigned.
  - Census: 0 problems; every signing site is still under withNonceLock.
- No other finding registered. The only register changes are the two finding files, OD-54's findings list, the two phase24 additions rows and their triage records. SEAL-24c (slice 3) covers them.

## Tests run (all 0 failed, 0 unhandled errors)

- Task 1 verify: AUD-EXIT-048 + AUD-EXIT-034 + exitAttemptKillPoints: 3 files, 8 tests.
- Task 2 verify: AUD-TX-052 + AUD-TX-039 + buyIntentKillPoints: 3 files, 17 tests; check-signing-census 0 problems.
- Task 3: AUD-EXIT-014: 1 file, 8 tests (the new case takes about 23 s of real time).
- Pinned set, run after all three tasks: every test/realpath/triage/AUD-EXIT-* file (44), exitAttemptKillPoints, the AUD-TX takeover set (AUD-TX-002, -032, -036..-052), buyIntentKillPoints, buyClaim, txSettle, nonceLock and AUD-ANTIRUG-004: 69 files, 245 tests passed, 167 s.
- test/realpath/scenarios, last and alone: 4 files, 22/22. Nothing was re-recorded and no recording changed.
- Unit + integration, once: 165 files, 1515 tests passed.
- tsc: tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json all exit 0.
- check-commit-taxonomy: RESULT PASS (0 violations) after each behavior commit and at the end.
- check-realpath-mocks: 0 violations (386 files). check-vi-mock-paths: 0 violations. red-proof-conversions --check-manifest: MANIFEST-OK.
- check.ts --stage triage: RESULT PASS fail=0 after each fix record. check.ts --stage phase24 --through-wave D: RESULT PASS fail=0 pending=0 warn=0 after each fix (b1f370b8 record, d030327b record).

## Decisions and deviations (numbered from D-602)

- D-602: After each registration, before its fix, the phase24 check failed only on the new entry's own expected rules: the finding is confirmed but not closed (AC-02), and its knownBug lines sit at the final stage (AC-49). That was 2 fails for AUD-EXIT-048 and 4 for AUD-TX-052, with no placement failure. After each fix it read RESULT PASS fail=0. No check can pass between a registration and its fix.
- D-603: Grades. AUD-EXIT-048 is S2 / LOSS, the same grade AUD-EXIT-017 got for a partial tier re-sold. AUD-TX-052 is S3 / none, because 24-SECURITY.md T-24-11214 found no money path: the record and the alert are wrong, nothing is bought, and the anti-rug sell goes through. The additions rows cite D-04 and D-57, which are in OD-54's ruling_ids; D-599 and D-600 are not on the card, and check.ts requires the row's ruling to be one of them.
- D-604: The nonce scan is shared code (src/utils/walletNonceScan.ts) rather than a copy in exitEngine. bot.ts calls it with its own cursor map, so the buy behaviour is unchanged. The exit side keeps its own cursor (exitAttemptScanCursor).
- D-605: AUD-EXIT-034.test.ts now also asserts that the outcome's hash is B's buy (resolved from the found transaction). Its header was updated to match.
- D-606: AUD-EXIT-048.test.ts uses only harness capabilities that already exist (hideReceipt and block reads), so no harness change. The case mines an empty block every 12 s while no bundle of the wallet waits, because the head has to pass the bundle's last target block. It hides every receipt read at the first partial's nonce from the first read, then reveals them.
- D-607: AUD-TX-052 dispatches T's anti-rug exit once U's 4th and last relayed attempt is accepted. The helper budget is maxRetries 3, with one attempt every 48 s, and the anti-rug waits at most NONCE_LOCK_PRIORITY_WAIT_MS (150 s), so it is still queued when the cancel's settle runs and takes the nonce over (D-58). A first draft dispatched right away; its wait timed out and the "taker" it read was really the cancel. The fix run exposed this before the RED commit. The committed RED asserts that the taker is not a transfer to the wallet. It was run on the pre-fix source: the 5 fix files were restored with `git checkout -- <file>` and then copied back from a scratch backup (no stash), and all 3 RED claims reproduced.
- D-608: AUD-TX-052 has three claims. The two takeover claims (live, and at boot) are the task's failing case. The cancel claim is there because the task's fix names it ("not-landed (cancelled) for the cancel"), and it also asserts that U has no trades row. The at-boot claim runs reconcileBuyIntents and then startBuyIntentWatchers, as boot does, because the boot pass scans only 64 blocks per check.
- D-609: The exit-attempt side of AUD-TX-052 (cancel and takeover on a BSC private sell) is fixed in code, with no new test. The task's failing case is the buy intent, and the pinned AUD-TX and AUD-EXIT sets passed.
- D-610: Task 3 is reachable on today's code with no behaviour change, so no STOP. On this path the poll is re-armed first by handleNonClosingExit's failed-held re-arm (`Re-arming the routine poll timer for a still-held position (was cleared before the exit)`). The finally's `rearmPollIfHeld` then runs on `upgrade-cancelled`, finds the timer and returns. The case asserts the re-arm as observed: after upgrade-cancelled a poll timer is registered, it was re-armed exactly once since the watchdog's `antirug.exit.bounded-abort`, the poll runs again, and the next stop-loss sells the position once sells execute. It does not assert which of the two calls armed it. This is not a finding.
- Note: `.planning/phases/24-capital-safety-fixes/24-UI-REVIEW.md` shows as modified in the working tree. I did not make that change, and I did not stage or touch it. config.json and state.json were not staged either.

## New and converted test files

- New: test/realpath/triage/AUD-EXIT-048.test.ts (fixedBug lagging-receipt-flashbots-partial-resold).
- New: test/realpath/triage/AUD-TX-052.test.ts (fixedBug takeover-read-landed-not-ours, takeover-read-landed-not-ours-at-boot, cancel-read-landed-not-ours).
- Changed: test/realpath/triage/AUD-EXIT-034.test.ts (outcome hash assertion, header) and test/realpath/triage/AUD-EXIT-014.test.ts (new plain case watchdog-gave-up-upgrade-rearms-poll).

## For slice 2

- Final HEAD before this hand-off: d898067a. The hand-off commit follows it.
- Pinned set: 69 files, 245/245. Scenarios: 22/22 with no recording change. Unit + integration: 165 files, 1515/1515. tsc clean on all three.
- What gate run E should see, relative to gate run D (441 files, 2526 tests): 2 new realpath files (AUD-EXIT-048, AUD-TX-052) and 5 new tests (1 + 3 + the AUD-EXIT-014 case). That is 443 files and 2531 tests if nothing else changed. Recordings: 158 tracked, none changed. check.ts --stage triage and --stage phase24 --through-wave D both PASS at d898067a.
- AUD-EXIT-014's new case drives about 11 minutes of fake time (exitGiveUpMs on ETH plus the sale). Its real time was 23 s alone; leave room for it in the full run.
- No background run of mine is left going, and no worktree was created.
