# 24-26 slice 4 hand-off (AUD-TX-051): registered and fixed, both windows

AUD-TX-051 is registered (finding, OD-54 `findings`, phase24 `additions` row, ESC-TX-05), RED-proven in both
windows, fixed and triaged `fixed`. Under D-411 I looked for further "late lender read as not ours" siblings
and found none (list below). There was no STOP and no new S0/S1.

## Commits (0d0ce953..)

- 90e3f64e test(24-26): AUD-TX-051 RED, both windows. Registered in the same commit: finding, OD-54
  `findings`, phase24 `additions` row `{AUD-TX-051, D-58, OD-54, D, S1}`, ESC-TX-05; triage `confirmed`.
- bb14b3a6 behavior(24-26): the fix (Fixes: AUD-TX-051). Both claims converted to fixedBug in this commit,
  each with `// closes-finding: AUD-TX-051`.
- 9fa24e6b docs(24-26): AUD-TX-051 triage fixed (fix bb14b3a6).
- 29b9fbf5 test(24-26): midRunWalletCheck's db mock exports `selectPendingDryRunEvents`.
- 857c260d test(24-26): preflightInvocation's db mock exports `selectPendingDryRunEvents` (the same gap).

## Findings fixed

AUD-TX-051 (S1 STRAND). Triage RESULT PASS after its fixed record. `--check-manifest`: MANIFEST-OK, rows 36,
files 11, guards 1.

What the fix does:
- `BroadcastHandle.lenderHashes` (types.ts) is new. The helper (reconciliation.ts) writes it with
  `signedTxHash`/`submittedNonce` on every attempt: the attempt's lender hashes, else unset. The
  `decided-not-landed` path clears it with the hash.
- `PrivateSellResult.lastLenderHashes` (txManager.ts escalatePrivateSell) is new. It carries the handle's
  hashes on both not-landed returns.
- The exit guard (exitEngine.ts executeFullSell) passes them to its `reconcileInclusion`.
  - A `'lost-race'` result logs `exit.fallback.lost-race` and falls through to the balanceOf guard (2b), then
    the public fallback, on the next nonce.
  - The guard's other outcomes are unchanged.
- flashbots.ts submit's `ended` branch returns `{ ...result, lenderHashes: tk.priorHashes }` (the 3acc1f02
  mechanism). The helper's window after the bundle's last target block then reads a late lender as a lost
  race and re-signs inside the same lock hold (AUD-TX-050's handling).

## What the next slice needs

- AUD-EXIT-032 (24-27 Task 1) blocks the guard window's sell under the default 60 s watchdog. On BSC the
  guard's window starts about two confirm windows after the taker signed: the taker's 45 s, then the helper's
  45 s.
  - The watchdog's abort then refuses the public fallback's own lock acquisition: `nonce.lock.wait-aborted
    ... before queueing`, then `exit.full.failed`, then `exit.failed.held`. Nothing is sold in that dispatch.
    Seen in a probe on the fixed code.
  - This applies to every missed private attempt, late lender or not, so it is not a new finding:
    AUD-EXIT-032 (S1, confirmed) is exactly this, and 24-27 Task 1 owns it.
  - So the guard-window case of AUD-TX-051.test.ts boots with `WATCHDOG_BUDGET_MS=300000` (D-412). When 24-27
    makes the watchdog max(WATCHDOG_BUDGET_MS, ladder bound + margin), the test stays valid as written.
  - For 24-27's ladder sizing ("as 24-26 left it"): an anti-rug exit with a takeover now runs the taker's
    window, the helper's window, the guard's window and then the fallback. A lost race in the helper adds one
    re-signed attempt outside the budget (D-409).
- The new log op `exit.fallback.lost-race` (warn) is the guard's lost-race record. It sends no alert: the
  public fallback that follows alerts as usual.
- The Flashbots taker and the bloXroute taker now both return `lenderHashes` on an unsettled takeover
  attempt. The passthrough taker settles through txSettle and never returns one unsettled.

## Decisions and deviations

- D-412: the guard-window case boots with `WATCHDOG_BUDGET_MS=300000` (fixture `heldT('bsc', overrides)`).
  This makes the claim "the anti-rug sell goes out on the next nonce and lands" reachable past AUD-EXIT-032.
  - The RED commit ran with the default watchdog. The override went in with the fixedBug conversion.
  - The guard's lost-race and the skipped fallback do not depend on the watchdog. I did not re-run the old
    code with the override (D-120: no revert proofs).
  - The Flashbots case keeps the default: its re-sign happens inside the private lock hold, so it lands after
    `antirug.exit.bounded-abort` (D-406).
- D-413: the guard-window claim's lost-race field reads `exit.fallback.lost-race`, the guard's own op, not
  `tx.takeover.lost-race`.
  - Reason: the grant comes back to the lender when the private acquisition ends (`tx.takeover.returned`).
    The fallback's acquisition then has no grant to settle, so `tx.takeover.lost-race` is not logged there.
- D-414: the lender hashes reach the guard through the broadcast handle, per attempt. I did not use the
  exit's `takeoverFirst.priorHashes` (slice 3's sketch).
  - Reason: only the attempt that carried the lender hashes passes them on. An attempt re-signed on the next
    nonce passes none, so a lender mined earlier can never turn a later nonce's advance into a false lost
    race.
- D-415: claim names: `guard-window-lender-mined-read-inconclusive` and
  `flashbots-after-last-target-lender-read-landed-not-ours`. The first draft name was over the 64-character
  claim limit.
- D-416: ESC-TX-05 follows ESC-TX-04's shape.
  - operator_response quotes D-411's option label and description word for word from the slice notes. The
    notes gave no question text, so none is quoted.
  - ruling `fix-in-plan-24-26`, citing D-411. It names no phase above 24.
- D-417: the same mock gap was in test/integration/preflightInvocation.test.ts (2 caught
  `[vitest] No "selectPendingDryRunEvents" export` boot errors in the end-of-slice run). I fixed it like
  midRunWalletCheck, in its own test commit, with no claim changed.
  - It was found in the one unit+integration run. Its own file was re-run after the fix (3/3, 0 such errors).
    The full run was not repeated.
- Sibling search under D-411 (late lender read as not ours), none found:
  - reconciliation.ts: the boundary and preempt reconciles serve buys and routine sell escalations, never a
    taker. The next attempt's nonce-advanced check already passes `prevLenderHashes`.
  - flashbots.ts: the in-attempt decide (`reconcileInclusion` at window 0) falls to `raceUntilCannotLand`,
    which reads `priorHashes`.
  - passthrough.ts: the takeover settles through txSettle with `priorHashes`, and the nonce is always settled.
  - bot.ts: the buy guard reconciles a buy, which never takes a nonce over.
- Seen, not registered (test-only, pre-existing):
  - test/unit/mevStrategies/gasMultiplier.test.ts logs `tx.settle.read-failed` warnings, because its provider
    mock has no `getBlockNumber`.
  - test/unit/mevStrategies/waitPastTargetBlock.test.ts logs `flashbots.wait.head-error` warnings, which it
    injects on purpose.
  - Both files pass.

## New and converted test files

- New: test/realpath/triage/AUD-TX-051.test.ts. It has two claims, committed as knownBug in 90e3f64e and
  converted to fixedBug in bb14b3a6.
- Changed: test/integration/midRunWalletCheck.test.ts and test/integration/preflightInvocation.test.ts (one
  mock export each).

## Tests run

- check-realpath-mocks before the RED: 0 violations (287 files).
- RED: AUD-TX-051, 2/2 (knownBug observed exactly).
  - BSC: `{ guardLostRace: false, soldOnNextNonce: false, fallbackSkipped: 1, landedNotOurs: 0 }`.
  - ETH: `{ lostRace: false, soldOnNextNonce: false, fallbackSkipped: 1, landedNotOurs: 1 }`.
- After the fix: AUD-TX-051 2/2 (fixedBug).
- tsc --noEmit (tsconfig.json): exit 0.
- The tests that pin the takeover, plus AUD-TX-051:
  - Files: AUD-TX-002 (holds AUD-EXIT-009 and AUD-BUY-025), -032, -036, -037, -038, -048, -050, -051, and
    txSettle.
  - Result: 9 files, 54/54, 0 failed, 0 unhandled.
- midRunWalletCheck 4/4 and preflightInvocation 3/3, each with 0 caught dry-run errors.
- Unit+integration once: 166 files, 1521/1521, 0 failed, 0 unhandled.
- test/realpath/scenarios run alone and last: 4 files, 22/22. No recording differed, so nothing was
  re-recorded.
- Triage check: RESULT PASS stage=triage fail=0 pending=0 warn=0.
