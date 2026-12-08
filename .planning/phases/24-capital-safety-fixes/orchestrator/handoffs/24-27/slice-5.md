# 24-27 slice 5 hand-off (Tasks 3-4)

Executor: sequential, main working tree, Node 22.16.0. Base dfe6f271.

## Commits (dfe6f271..)

- 826d712f test(24-27): AUD-EXIT-033 RED (triage confirmed)
- 613e826d behavior(24-27): partial sell re-arms the poll when it ends with none armed; a refused full sell re-arms it unless a partial holds the lock (Fixes: AUD-EXIT-033)
- fffe8346 docs(24-27): AUD-EXIT-033 triage fixed
- 9fc5e97d test(24-27): AUD-EXIT-040 RED (triage confirmed)
- 98d12abc behavior(24-27): a partial sell that leaves the wallet at or below dust closes the position, exit_state kept until the depth (Fixes: AUD-EXIT-040)
- 5e59cd70 docs(24-27): AUD-EXIT-040 triage fixed
- c1e8b186 test(24-27): AUD-EXIT-043 RED (triage confirmed; adds the read-only accessor `_positionMemoryForTesting`)
- b2ae8ab2 behavior(24-27): the pending close drops in-memory state; boot deletes closed trades' exit_state rows (Fixes: AUD-EXIT-043)
- 591b127a docs(24-27): AUD-EXIT-043 triage fixed
- 89818e72 test(24-27): AUD-EXIT-034 RED (triage confirmed)
- d2660f2d behavior(24-27): the no-double-sell guard runs under the private sell's lock hold; a used nonce with every own bundle past its last target block resolves not-landed (Fixes: AUD-EXIT-034)
- e4a72e48 docs(24-27): AUD-EXIT-034 triage fixed
- d6d36520 test(24-27): AUD-EXIT-042 RED (triage confirmed)
- e7e5876c behavior(24-27): a lock wait that ends after a signature is the counted lock-wait-ended (Fixes: AUD-EXIT-042)
- 3a53a481 docs(24-27): AUD-EXIT-042 triage fixed
- 09ae1b82 test(24-27): AUD-EXIT-036 RED (triage confirmed)
- abf2f4c4 behavior(24-27): a landed sale resets the failure count and lifts the routine pause; still-held-after-sell is not counted (Fixes: AUD-EXIT-036)
- 21ea6077 docs(24-27): AUD-EXIT-036 triage fixed
- 659fabb8 test(24-27): AUD-EXIT-022 decimals-unknown case fails the read at the partial's dust check too
- 53de0b6b behavior(24-27): a poll re-arm that throws is logged and alerted and never changes the outcome; unit db mocks gain the two new statements (Pinned-by: test/unit/exitEngineSell.test.ts)
- ec93afc7 behavior(24-27): only a landed sale that leaves the position held resets the count; a no-op reset writes nothing (Pinned-by: AUD-EXIT-036)
- f634cc97 behavior(24-27): re-record the 12 golden-master sell scenarios (timestamps only) (Pinned-by: flashbots-v2.test.ts)

## Findings fixed

AUD-EXIT-033 (613e826d), AUD-EXIT-040 (98d12abc), AUD-EXIT-043 (b2ae8ab2), AUD-EXIT-034 (d2660f2d),
AUD-EXIT-042 (e7e5876c), AUD-EXIT-036 (abf2f4c4). Triage RESULT PASS after each and at the end.

## What the next slice needs

1. Slice 6 = Tasks 5-6 as planned. HEAD is this hand-off's commit.
2. `submitPrivateSell` has a new last positional parameter `afterMiss(missed)`, run inside the lock body when
   the escalation did not land. fullSellLocked's guard (reconcile + balance re-read) lives there now; the code
   after the call reads `guard.recon` / `guard.held`. A task that touches the guard or the fallback works on
   that shape. The guard keeps the wallet lock up to one more confirm window (45 s), which exitLadderBudgetMs
   already counts (the guard window was in the bound before).
3. `decideExitAttempt` has a new resolution `not-landed` / `nonce-used-by-other` (latest > nonce, every own
   hash a bundle past its last target block, no own receipt). Public own hashes still read `open`.
4. New helpers in src/exitEngine.ts: `beginPendingClose` (teardown minus the exit_state delete),
   `landedSaleEndsFailures`, `rearmPollOrAlert`. New db exports: `resetExitFailures`,
   `deleteClosedTradeExitStates`. Any unit test that mocks src/utils/db with an explicit factory and reaches a
   landed held sale or the boot pass needs both keys (eleven files have them now).
5. `still-held-after-sell` is uncounted now; its caller sends its own alert. `nonClosingAlertText`'s case for it
   is no longer reached on the counted path (kept for the exhaustive switch).
6. New log ops: exit.partial.closed-position, exit.partial.final-teardown, exit.partial.held-at-depth,
   exit.partial.reorg-balance-failed, exit.partial.balance-reread-failed, exit.state.closed-cleared,
   exit.lock-wait.after-signature, exit.routine.unpaused, exit.rearm.failed.

## Decisions and deviations

- D-465 (AUD-EXIT-033): the sell-lock refusal re-arms the poll for any non-anti-rug reason except when a
  partial sell holds the lock. A monitor armed then would load the stored tiers without the tier in flight and
  could sell that tier again. The partial's finally re-arms instead, after its tiers are stored, unless the lock
  was handed to an anti-rug dispatch or the monitor is closed.
- D-466 (AUD-EXIT-034): the guard's reconcile and balance re-read run under the private sell's lock hold.
  Other ops of the wallet (buys, another token's anti-rug op) now wait up to the confirm window behind a missed
  private sell. In the test, B's buy queued during the guard and then signed at the freed nonce. The fallback
  went out on the next nonce, and the private attempt resolved through the new decide rule.
- D-467 (AUD-EXIT-040): the partial's close is a pending close. exit_state is deleted by the partial's own
  finality re-check at the depth. A held-at-depth or reorged-out sale with a balance above dust restores the
  position as held. An intent position, or a sale with no hash, closes at once. A failed re-read keeps the
  position open. The partial's alert names the close.
- D-468 (AUD-EXIT-043): the boot cleanup is a plain boot-time cleanup with no schema change, so it has no R9 step.
  It runs at the start of reconcileExitAttempts and deletes exit_state rows of buys that are no longer pending,
  with a landed exit attempt and none unresolved. A 'closed_zero_balance' row is kept.
- D-469 (AUD-EXIT-043): `liveExitState` never serves a closed state, so the in-memory claim reads the new
  read-only accessor `_positionMemoryForTesting` (monitor state, decimals cache, alert streak). The accessor went
  into the RED commit and changes no behavior. Side effect: the depth check reads decimals again, 10 ms later in
  the recordings.
- D-470 (AUD-EXIT-042): the trigger is the caller's give-up signal (opts.signal), aborted once B's buy holds the
  lock. The plain watchdog cannot reach this: a probe showed AUD-EXIT-032's ladder bound covers a buy's whole hold
  (4 attempts; the fallback then sold). NONCE_LOCK_WAIT_MS is at least 400 s (envNumber), above the 384 s buy
  hold. So a lock-wait end after a signature comes from a caller abort. The counted outcome's detail carries the
  error code.
- D-471 (AUD-EXIT-036): a landed sale that leaves the position held resets exit_failure_count to 0, clears the
  'exit_failed_held' marker (or the intent counter) and lifts the routine pause. That covers a full still-held
  sale, a held partial, and a sale recovered from chain truth while held. A sale that closes the position resets
  nothing: a reorg restore means the sale did not land. still-held-after-sell is not counted and alerts once per
  such sale. A reset with nothing to clear writes nothing.
- D-472: rearmPollOrAlert. A re-arm that throws after a refused sell or an ended partial is logged
  (exit.rearm.failed) and alerted, and never changes the outcome. Before it, a landed partial sale rejected.
- D-473 (sibling corrections, D-59):
  - AUD-EXIT-008 got its pause through a counted still-held sale. It now gets it through a routine exit whose
    fallback swap is refused; claims unchanged.
  - AUD-EXIT-017's still-held case waits for the uncounted outcome and pins no failure marker.
  - AUD-EXIT-022's decimals-unknown case fails the read at both dust checks (fired 2, logged twice, alerted once),
    because the partial now checks dust itself.
  - antiRugReason Test 7 holds a whole-token balance: 1000 raw units of an 18-decimal token are dust.
- D-411 sibling search, none found: the decide rule runs after the contested (lender) check, and the guard keeps
  `lastLenderHashes`. AUD-TX-050 and AUD-TX-051 pass.
- Deviation: the RED commit d6d36520's file does not parse. I edited its title after the RED run and left an
  apostrophe in a single-quoted string. The RED was observed before that edit; e7e5876c corrects the title.
- Deviation: commits 613e826d..abf2f4c4 fail some unit cases (the missing db mock keys; the re-arm that threw in
  the partial's finally with a unit ctx that has no snipeAmount). Under D-260 unit and integration run once, at the
  end; 53de0b6b fixes them.
- Seen, not registered: test/unit/exitEngineSell.test.ts's partial cases log exit.rearm.failed. Their ctx has no
  snipeAmount and no monitor, so the backstop tries to re-arm and resumeExitMonitor throws (a unit-ctx shape
  limit). A probe drive logged mev.inclusion.recheck-timeout because it mined no more blocks after the sale (a
  harness drive artifact, not in a committed test).

## New and converted test files

- New and converted:
  - AUD-EXIT-033.test.ts: force-sell-during-partial-clears-monitor
  - AUD-EXIT-040.test.ts: whole-balance-partial-leaves-position-open
  - AUD-EXIT-043.test.ts: close-pending-keeps-monitor-state, restart-before-depth-orphans-exit-state
  - AUD-EXIT-034.test.ts: buy-on-freed-nonce-skips-fallback
  - AUD-EXIT-042.test.ts: lock-wait-after-signature-counted-as-exit-error
  - AUD-EXIT-036.test.ts: failures-hours-apart-pause-routine-exits
  - All are under test/realpath/triage/, each claim is fixedBug, and each was RED by knownBug first.
- Changed:
  - test/realpath/triage/AUD-EXIT-008, -017 and -022.test.ts
  - test/unit/exitEngine/antiRugReason, exitInclusionLadder, exitWorkerRealPath, failedExitBalanceTruth,
    noDoubleSellReconcile, opEnrichment and sellNonceLock.test.ts
  - test/unit/exitEngineSell, exitEngineZeroBalance.test.ts and test/unit/bot/exitFailedHeldResume, watchdog.test.ts
  - The unit changes are mock keys, plus Test 7's balance.
  - 12 recordings under test/realpath/recordings/ (timestamps only).

## Tests run (Node 22.16.0)

- Each RED was observed at its own commit's parent: 6 files, 7 claims, every knownBug observed.
- Each fix ran its own files plus close siblings, all green:
  - 033+040; 043+020+040
  - 034+TX-051+TX-050+EXIT-007
  - 042+007+API-004
  - 036+007+017+API-001+008, then 036+017+008+040
- Pinned exit set, 68 realpath files, 202/203. The failure was AUD-EXIT-022, explained and corrected in
  659fabb8, then 2/2. The set: every AUD-EXIT, every AUD-API, AUD-ANTIRUG-002/-003/-004/-018/-038,
  exitAttemptKillPoints, and the AUD-TX takeover set that exists (-002, -032, -036..-051).
- Pinned unit exit set, 17 files, 125/125 after 53de0b6b: test/unit/exitEngine/*, exitEngine, exitEngineSell,
  exitEngineZeroBalance, bot/exitFailedHeldResume, bot/watchdog.
- test/realpath/scenarios alone: 12 recordings differed only in timestamps. I classified every changed line (with
  the at field removed, each file equals the committed one), re-recorded them in f634cc97, and the re-run passed
  4 files, 22/22.
- unit + integration: 165 files, 1514/1514, 0 unhandled.
- Whole realpath project: 230 files, 951/951, 0 unhandled (320 s).
- tsc on tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json: 0 errors. check-realpath-mocks: 0 violations.
  Triage: RESULT PASS stage=triage fail=0 pending=0.
- No fork test was run. No background run of mine is left running.
