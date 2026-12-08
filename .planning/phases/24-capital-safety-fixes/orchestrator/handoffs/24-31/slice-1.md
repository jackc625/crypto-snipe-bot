# 24-31 slice 1 hand-off (Task 1, the RT-1 tracer: AUD-EXIT-049 and AUD-TX-053 registered and fixed, the T-24-11213 backstop added)

Executor: sequential, main working tree, Node 22.16.0. Base 362528c6 (the orchestrator's slice 1 notes). No STOP. Step 0 found Emergency Sell All the only budgeted lender, and it is never lent, so D-635's premise holds. No new S0/S1 bug. Nothing the bot buys or sells changed beyond the plan and D-635. No change under test/rails/**, test/unit/rails/** or existing test/realpath/harness/** files; one additive harness file, self-tested, in its own commit.

## Commits (362528c6..)

- 5f58bca1 test(24-31): harness dbWriteLock, a real SQLite write lock on a scenario temp database (self-tested)
- d68c763f test(24-31): AUD-EXIT-049 and AUD-TX-053 RED (registered: findings S2 and S3, OD-54, phase24 additions wave D; triage confirmed)
- 0911b807 behavior(24-31): an anti-rug taker still sends when its lender cannot record the taker's hash, and a taker hash that never reached the network is taken back from the lender (Fixes: AUD-EXIT-049, AUD-TX-053; carries the T-24-11213 backstop, its test file and the fixedBug conversions)
- f6239de1 docs(24-31): record AUD-EXIT-049 and AUD-TX-053 fixed
- d028f416 docs(24-31): disposition ledger: WR-66, WR-75 (AUD-EXIT-049) and WR-73 (AUD-TX-053) fixed, open 83 -> 80
- this hand-off: docs(24-31)

## Step 0: the lender routes at HEAD 5f58bca1 (also in AUD-EXIT-049.test.ts's header)

| Route | Where | Result |
|---|---|---|
| Budgeted lender | `createExitBudget(` has one caller: src/api/emergencyJob.ts:207 (Emergency Sell All). Every other executeFullSell caller passes no budget: controls.ts:141-150 `{ report }` (D-628), exitTrigger.ts:340 `{ signal }`, exitEngine.ts:4328 `{ signal, monitor }`. Reason operator-emergency maps to the 'antirug-sell' leg (exitLegForReason :680-684). Every settle of that exit is on that leg: the private sell's handle (txManager.ts:223), the bloXroute cancel (bloxroute.ts:437), a passthrough settle (passthrough.ts:276), and the fallback and approvals through exitSettleLeg (:690-692) | settleUnderLock never lends an 'antirug-sell' settle (txSettle.ts:308): NOT REACHABLE |
| Fallback sellSigned + beforeSend | exitEngine.ts:1298-1301, :1504-1508. It runs on the fallback's own signature (:1443, :1622) and when the fallback is the taker (:1423, :1607, a plain record). As a lender the fallback uses rec?.onSettleSigned (:1463, :1637), which has no beforeSend | NOT REACHABLE as a lender hook |
| Full private sell hook, as a lender | exitEngine.ts:3275-3291. Reached through the bloXroute cancel (leg 'sell') or a passthrough settle | reachable, but no routine exit has a budget: no refusal at HEAD |
| Partial take-profit recorder (failClosed) | exitEngine.ts:4743, lent through its bloXroute cancel (:4755, then settleOpenNonce) or a passthrough settle; the recorder rethrows at :3896 | REACHABLE (WR-66) |
| Buy intent hooks | bot.ts:487-499 (snipe; bloXroute cancel leg 'buy' or a passthrough settle) and the deliberate buy's intentHook through its public-leg settle (bot.ts:1914-1921) | REACHABLE (WR-75) |
| Forwarding | txSettle.ts:569-573 payloadFor().recordSigned, no catch; bloxroute.ts:64-66 cancelOnSigned. Every taker relay goes through them | both reachable routes |

## T-24-11213 record line for Task 26 (24-SECURITY.md)

T-24-11213 as recorded (a budgeted lender whose budget ran out refuses a D-57 taker through budget.check() or beforeSend) is not reachable at HEAD 5f58bca1 (Step 0 above). Its live cases, WR-66 and WR-75, are fixed under AUD-EXIT-049 by 0911b807. Per D-635 the backstop is also written: the exit hooks no route reaches are now the builders `privateSellSignedHook` and `fallbackSellSignedHook` in src/exitEngine.ts. Both exempt a takeover-tagged record from the budget check and the sell mark. They are proven by the direct hook test test/realpath/exitTakeoverBackstop.test.ts, cases (a)-(d).

## Findings

- AUD-EXIT-049 (S2, LOSS; WR-66 and WR-75; ruling D-57, card OD-54), fixed in 0911b807. Claims (e) partial-recorder-refuses-taker, (f) snipe-intent-refuses-taker and (g) deliberate-intent-refuses-taker are now fixedBug. The fix works in layers:
  - ExitAttemptRecorder.record never rethrows a takeover-tagged record. It logs `exit.attempt.write-failed` (now with a `takeover` field) and sends the one EXIT RECORD alert. Its text now says whose transaction it was: the sell, the nonce cancel, or the takeover transaction of an op.
  - Both buy intent hooks (bot.ts `takeoverAppendFailed`) catch a failed takeover append. They log `tx.takeover.record-failed` (where: buy-intent) and send `[TAKEOVER NOT RECORDED]` once per buy. A plain record still throws (D-12).
  - payloadFor().recordSigned catches too. It logs `tx.takeover.record-failed` (where: settle) and alerts once per settle through the settle's non-blocking alert.
  - cancelOnSigned catches too. It logs (where: bloxroute-cancel) and alerts once per cancel through broadcast.finality.alert. It now takes the lock op as a third argument.
- AUD-TX-053 (S3, STRAND; WR-73; ruling D-05, card OD-54), fixed in 0911b807. Claim reverted-taker-hash-closes-lender-ladder is now fixedBug.
  - `withdrawSigned(hash)` is a required member of TakeoverPayload (txSettle.ts) and TakeoverInput (types.ts). The three adapters forward it: exitEngine takeoverInput, exitEngine sendDueTakeover, and privateApproval takeoverInputOf. It logs `tx.takeover.withdrawn`.
  - bloXroute now records the taker's hash only after its simulation passes, and withdraws it on a `bloXroute error:` refusal.
  - Passthrough withdraws on a node refusal that broadcastMayHaveLanded reads as unambiguous.
  - Flashbots withdraws in the simulate catch, which comes before sendBundle, and on `'error' in bundle`. It never withdraws after the non-timeout sendBundle throw, the missing-hash guard or a fan-out throw.
- No other finding registered. Register changes: the two finding files, OD-54's findings list, two phase24 additions rows, and their triage records. SEAL-24d (Task 26) covers them.

## Harness capability added

- test/realpath/harness/dbWriteLock.ts: `holdDbWriteLock(file)` and `isSqliteBusy(err)`. It opens a second better-sqlite3 connection to a createTempDbFile database, refused by assertTempDbFile for anything outside the OS temp folder, and runs BEGIN IMMEDIATE. The bot's writes then wait their 5 s busy timeout and throw SQLITE_BUSY. `release()` is idempotent, and a disposer releases the lock before the scenario's database closes. Self-test: test/realpath/harnessDbWriteLock.test.ts (2 tests).

## New and converted test files

- New: test/realpath/triage/AUD-EXIT-049.test.ts (3 claims, fixedBug), test/realpath/triage/AUD-TX-053.test.ts (1 claim, fixedBug), test/realpath/exitTakeoverBackstop.test.ts (2 tests, cases a-d), test/realpath/harnessDbWriteLock.test.ts (2 tests).
- The 049 claims take 8-20 s of real time each, because every write that fails under the lock waits the 5 s busy timeout.

## Decisions and deviations (one line each)

- D-637: The SQLITE_BUSY comes from the new additive harness capability dbWriteLock (a real second-connection write lock), in its own self-tested commit, not from any mock.
- D-638: The lock is taken at the taker's last read before it signs: the wallet's eth_getBalance on bloXroute, eth_getTransactionCount on Flashbots. That read is parked by a node hold, armed while a lend is outstanding and exit.full.submitted has been logged. The lock is released once the taker's transaction reaches the node or a relay, or after 20 s of fake time. The taker's own attempt insert fails under it too (logged, protective exit); each claim asserts that failure to prove the lock was in force.
- D-639: In claim (e) the lender is the scenario token T's 2x partial take-profit (PARTIAL_SELL_TARGETS 2x:25, pumped by foreignTrade, which moves only the scenario pool) and the taker is U's anti-rug sell. "An anti-rug sell of another token" still holds.
- D-640: Grades: AUD-EXIT-049 S2/LOSS (a rug exit sends nothing); AUD-TX-053 S3/STRAND (the wallet nonce stays blocked with no alert while gas is above the bid).
- D-641: Before the fix, the phase24 check failed only on the expected 6 rules (2 AC-02, 4 AC-49), as D-602 did. After the fix it reads RESULT PASS fail=0.
- D-642: AUD-TX-053's correct outcome is "the ladder acted": the lender replaced its transaction or sent [WALLET STUCK] within three settle bounds after gas rose to 1.5x its bid.
- D-643: A temporary exploration test that traced the takers' RPC order was deleted and never committed. No refusal by the secret-read hook; test/.env.test was not needed.

## Tests run (all 0 failed, 0 unhandled errors)

- RED, on HEAD source after the last edit: AUD-EXIT-049 + AUD-TX-053, 2 files, 4 tests passed as knownBug.
- Task 1 verify list (fixed): 8 files, 13 tests. check-realpath-mocks: 0 violations.
- Pinned set: every triage AUD-EXIT-*, AUD-TX-002, -032, -036..-053, exitAttemptKillPoints, buyIntentKillPoints, buyClaim, txSettle, nonceLock, AUD-ANTIRUG-004, the backstop, AUD-API-022, AUD-API-032: 74 files, 253 tests.
- test/realpath/scenarios, last and alone: 4 files, 22/22. No recording changed.
- unit + integration once: 165 files, 1515 tests.
- tsc: tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json all clean.
- check-commit-taxonomy: 0 violations (RESULT PASS). check-signing-census: 0 problems (27 sites, locked 15, unlocked 12, unknown 0).
- check.ts --stage triage and --stage phase24 --through-wave D: RESULT PASS fail=0, both run after f6239de1.

## For slice 2

- Final HEAD: this hand-off's docs(24-31) commit, on d028f416.
- Next: Task 2 (CR-27 per D-636, R9 row by row).
- Gate run F (Task 24) should expect 4 more realpath files than gate run E: the 2 triage files, the backstop and the harness self-test. AUD-EXIT-049's three claims each spend 10-20 s of real time in busy timeouts.
- Behaviour a later slice should know:
  - A takeover-tagged record never throws out of any lender hook.
  - recordSigned in bloXroute now comes after the simulation.
  - TakeoverInput has a required `withdrawSigned`, so any new adapter must forward it.
- Disposition ledger: open is 80.
