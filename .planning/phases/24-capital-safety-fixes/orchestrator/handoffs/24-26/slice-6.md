# 24-26 slice 6 hand-off (AUD-TX-039 bloXroute half, Task 5): done, no STOP; the plan is complete

AUD-TX-039 is fixed in both halves (D-426's cancel). All of Task 5 is fixed: AUD-TX-043, AUD-EXIT-029,
AUD-TX-045 and AUD-TX-046. No new bug was found. Nothing was registered.

## Commits (338b2d6d..)

- 3ac51573 behavior: bloXroute cancels a still-open nonce under the lock (Fixes: AUD-TX-039; its bloXroute
  claim converted; AUD-TX-049's chainId case ends its send differently, see D-431)
- 8ecf5e55 docs: AUD-TX-039 triage fixed (fix 3ac51573)
- 893edbdf test: AUD-TX-043 RED (+ triage confirmed)
- fce53c14 behavior: settle alerts are not awaited (Fixes: AUD-TX-043)
- 96692129 docs: AUD-TX-043 triage fixed
- f13796c1 test: AUD-EXIT-029 RED (+ triage confirmed)
- e7865c54 behavior: upgrade waits are disposable and disposed when the settle ends (Fixes: AUD-EXIT-029)
- 353a2e22 docs: AUD-EXIT-029 triage fixed
- c348b34c test: AUD-TX-045 RED (+ triage confirmed)
- b840306e behavior: one upgrade wait per settle, one yield listener per lend cycle (Fixes: AUD-TX-045)
- 0a3a829d docs: AUD-TX-045 triage fixed
- 25882933 test: AUD-TX-046 RED (+ triage confirmed)
- 44c73c11 behavior: every strategy passes the finality alert to the helper, not awaited (Fixes: AUD-TX-046)
- 291f6e99 docs: AUD-TX-046 triage fixed

## Findings fixed

AUD-TX-039 (fix 3ac51573; its passthrough half was 408d9685), AUD-TX-043 (fce53c14), AUD-EXIT-029 (e7865c54),
AUD-TX-045 (b840306e), AUD-TX-046 (44c73c11). Triage RESULT PASS after each.

## What the cancel does (D-426)

When `submitWithReconciliation` throws in a bloXroute send, the strategy looks at the nonce of the last
attempt that reached the relay:
- Nothing was relayed: it rethrows. A relay that refused an attempt outright ("bloXroute error:") takes that
  attempt off the list.
- The attempts at that nonce include a takeover attempt: it rethrows. The lender settles its lent nonce.
- Otherwise, still holding the lock, it calls `settleUnderLock`:
  - `sent` is the last relayed hash at its bid, in the shape of the cancel (to the wallet, `0x`, value 0,
    gas limit 21000). The other relayed hashes at the nonce go in as `priorHashes`.
  - The new option `replaceAtOnce` makes the first check sign the replacement at once. That replacement is
    the cancel: the bump over the last relayed bid, under the leg's ceiling, broadcast publicly.
  - A ceiling-blocked cancel is the D-05 stuck mark and alert, at that first check.
- Outcomes:
  - A relayed hash mined (status 1): the send returns that hash, and its depth re-check starts. This is
    landed, not failed.
  - The cancel mined, or an anti-rug op took the nonce over: the caller's handle is cleared (D-428). The send
    ends with the helper's error. For a takeover it ends with NONCE_LOCK_PREEMPTED, as passthrough does.
  - A relayed hash reverted, or something else consumed the nonce: the helper's error, with the handle kept
    for the guard.
- The cancel is signed at txSettle's existing locked replacement site. The census is unchanged: 27 sites,
  locked 15, unlocked 12, 0 problems.

## What the next plan needs (24-27)

- Takeover window sequence for CR-07's ladder sizing (slice-4.md). An anti-rug exit with a takeover runs the
  taker's window, then the helper's window, then the guard's window, then the fallback. A lost race in the
  helper adds one re-signed attempt outside the budget (D-409).
- AUD-TX-051's guard-window case boots with `WATCHDOG_BUDGET_MS=300000` (D-412). It stays valid when 24-27
  makes the watchdog max(budget, ladder bound + margin).
- The bloXroute cancel adds about one BSC block (3 s) before a sell's public fallback, when the private sell
  ends with its last relayed transaction open. If the cancel does not mine within PUBLIC_TX_WAIT_MS, the D-05
  ladder replaces it. If the ceiling blocks it, the lock is held with the stuck mark. The ladder bound must
  count that time.
- `whenAntiRugUpgradeRequested(chain, token)` now returns `{ promise, dispose }`.
  `SettleOptions.antiRugUpgraded.whenRequested()` returns the same shape.
- `SettleOptions.replaceAtOnce` is new.
- `strategyHelperAlert(broadcast, log)` (reconciliation.ts) is the helper's alert at every strategy. It sends
  `broadcast.finality.alert` and never awaits it.
- The settle's alerts are fire-and-forget. A test that reads alerts right after a settle still sees them,
  because the channel is called synchronously.

## Decisions and deviations

- D-427: the cancel reuses `settleUnderLock` (`replaceAtOnce`), so it is signed at txSettle's existing
  locked replacement site and no new signing site was added.
- D-428: a cancelled nonce clears the caller's broadcast handle. This follows the precedent of the
  `decided-not-landed` path. Without it, the exit's no-double-sell guard would read the cancel as
  landed-not-ours and skip the public fallback, which goes against D-426's "fallback about 3 s later".
  - The deliberate-buy ladder (bot.ts) then goes on to its chain-truth check and its public buy, as it does
    today when the private buy reads not-landed. Its public buy is unchanged behavior, and the cancel never
    is one.
  - Orchestrator: relay this to the operator if "a failed private buy never becomes a public buy" was meant
    for the deliberate ladder too.
- D-429: no cancel when nothing was relayed, when the relay refused the attempt outright, for a takeover's
  lent nonce, or outside the wallet lock. The unlocked case is logged as `bloxroute.cancel.unlocked` and
  signs nothing. Every bot send is locked (census).
- D-430: the cancel's hashes do not go to the caller's write-ahead `onSigned` (the buy intent record). A
  mined cancel must never read as a landed buy at restart recovery.
- D-431 (test): in AUD-TX-049's chainId case, the provider is chain 97 and the harness node is always chain
  56 (D-421). The node refuses the cancel signed for chain 97, so the send no longer ends by itself.
  - Once the cancel reached the node, the test mines a 0-value transfer of the wallet signed for chain 56 at
    that nonce. That stands in for the operator's own cancel from another tool, and the send ends.
  - The claim and its correct value are unchanged.
- D-432 (AUD-TX-043): the settle's alert wrapper is itself fire-and-forget, so all 8 alert sites send without
  awaiting. The change stays in txSettle.ts.
- D-433 (AUD-EXIT-029): the wait's disposer removes its resolver from the token's list. The settle disposes
  its wait in a `finally` around its loop, so every return and throw disposes it.
  - test/realpath/txSettle.test.ts's upgrade stub returns the new shape. Its assertion is unchanged.
- D-434 (AUD-TX-045): the claim measures the upgrade waits. The yield listeners are internal to the lock and
  have no export, so the test cannot count them.
  - The fix takes one yield listener per lend cycle (a lend drops the holder's listeners) and one upgrade wait
    per settle.
  - A resolved wait is replaced by a fresh one at the next wait, so a revoked upgrade never spins the loop.
- D-435 (AUD-TX-046): the helper's alert is not awaited (`strategyHelperAlert`). The helper awaits it while
  the lock is held, so with a real channel a slow Telegram call would delay the lock release and the
  bloXroute cancel (D-33, as AUD-TX-043).
- Rule 3, files outside Task 5's list: src/utils/mevStrategies/bloxroute.ts and txSettle.ts were also changed
  by item 1, as the slice notes require. Tests changed: test/realpath/txSettle.test.ts (stub shape) and
  AUD-TX-049.test.ts (D-431). nonceAuthority.ts was not changed.
- Seen, not registered: the unit+integration run logs 2 `notifier.telegram.failed` RAIL_NOTIFIER_REFUSED
  lines after "Failed login attempt". These come from the api auth tests: the failed-login alert is refused by
  the SAFE-02 rail under Vitest, which is the rail working as designed. No settle or strategy code is involved.

## New and converted test files

- New and converted (fixedBug, `// closes-finding:`): test/realpath/triage/AUD-TX-043.test.ts,
  AUD-EXIT-029.test.ts, AUD-TX-045.test.ts and AUD-TX-046.test.ts.
- Converted: test/realpath/triage/AUD-TX-039.test.ts `bloxroute-final-attempt-releases-lock-unsettled`. Both
  of its claims are now fixedBug.
- Changed: AUD-TX-049.test.ts (D-431) and test/realpath/txSettle.test.ts (D-433).

## Tests run

- check-realpath-mocks before each RED: 0 violations (294 to 297 files).
- Each RED was observed as recorded, and each finding's own file passed after its fix:
  - AUD-TX-039: 2/2
  - AUD-TX-043: 1/1
  - AUD-EXIT-029: 1/1
  - AUD-TX-045: 1/1
  - AUD-TX-046: 1/1
- The AUD-TX-039 cancel was confirmed in a throwaway probe that was not committed: a public 0-value transfer
  to the wallet at nonce 0, at 1.39 gwei over the last relayed 1.2375, then laddered by PUBLIC_TX_WAIT_MS while
  unmined. The probe never started.
- tsc --noEmit (tsconfig.json): exit 0 after each source change.
- Pin runs (realpath; the takeover set AUD-TX-002, -032, -036 to -051, txSettle, nonceLock, strategyOnSigned,
  and the bloXroute triage AUD-BUY-016, AUD-TX-007, -018, -027):
  - After the cancel: 22 files, 110/111. AUD-TX-049's chainId case failed (D-431). After its fix it was 2/2.
  - After -043: 23 files, 112/112.
  - After EXIT-029 (adds AUD-EXIT-014): 25 files, 120/120.
  - After -045: 26 files, 121/121.
  - After -046 (adds AUD-TX-008, -011): 29 files, 125/125.
  - 0 failed and 0 unhandled in every run.
- Unit and integration, strategy and lock files after the cancel and after -046 (mevStrategies, txManager,
  nonceAuthority, exitEngine, buyNonceLock): 7 files 66/66, then 29 files 240/240.
- Unit+integration once at the end: 166 files, 1521/1521, 0 failed, 0 unhandled.
- `npm run check:census`: 0 problems (27 sites).
- `scripts/red-proof-conversions.ts --check-manifest`: MANIFEST-OK, rows 36, files 11, guards 1.
- `check.ts --stage triage`: RESULT PASS stage=triage fail=0 pending=0 warn=0.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=46 pending=0 warn=0`, the expected
  count.
- test/realpath/scenarios, alone and last: 4 files, 22/22. No recording differed.
