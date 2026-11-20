# 24-17 slice 4 hand-off (KP-E-takeover, Task 11, the carry item, the SUMMARY), under D-120

Plan 24-17 is complete; this was its last slice. The next work is 24-18. The full suite and the Wave C gate
run at 24-20.

## Commits

- e5b050a behavior(24-17): a closed position's exit work does nothing, and the genuine close writes the buy row
  and exit_state in one transaction (Fixes: AUD-EXIT-023)
- 3fce640 docs(24-17): AUD-EXIT-023 recorded fixed (fix commit e5b050a)
- dcfa0e6 test(24-17): KP-E-takeover (routine attempt preempted-by-antirug, taker's attempt landed, T sold once,
  U pending and monitored)
- 65dd634 docs(24-17): register AUD-EXIT-028 (the carry item; S2, EXPOSURE, legacy data only)
- 3699d34 docs(24-17): plan SUMMARY
- this hand-off (docs(24-17))

## Findings fixed

- AUD-EXIT-023 (fix e5b050a; set-triage fixed 3fce640; claim closed-trade-state-rewritten converted to fixedBug in
  the fix commit). `check.ts --stage triage` RESULT PASS fail=0 after 3fce640 and after 65dd634.
- AUD-EXIT-020 was not touched: 24-05 had already fixed it (wave A).

## What the next slice needs

- Nothing more for 24-17. STATE.md, ROADMAP and REQUIREMENTS are not updated (D-120: once, at phase end).
- 24-20 (Wave C gate): add e5b050a's 30 unit/integration db mock edits (a runInTransaction pass-through stub, 34
  sites) to the assertion-edit review list. The SUMMARY's "For the Wave C gate" heading has every item.
- AUD-EXIT-023's queued-exit and partial-sell drops (ops exit.queued.closed-skip and exit.partial.closed-skip) have
  no dedicated real-path test. Task 11 asks for none. A real one would need a worker kept busy by another token's
  exit while the position closes, plus a re-entry trade of the token, so the queued exit's money effect can be seen.
- AUD-EXIT-028 (Phase 29). The record-side fix is in its recommendation. Whether a trigger on one trade sells only
  that trade's units or the token's whole balance is the operator's decision.

## Decisions (D-131 onward) and deviations

- D-131: KP-E-takeover runs in process (restartGraph on a temp-file database), like 24-12's KP-takeover (D-68 item 4).
  FakeNode.hold cannot filter by hash, so the kill is at the first receipt read of any hash once the takeover is
  mined. The attempts and rows are read after the restart and before the reconcile, so a live resolution before the
  kill fails the case.
- D-132: the closed mark is per monitor: a WeakSet of ExitStateData objects. markMonitorClosed runs in
  teardownGenuineClose (intent closes included), in the close pending at the sell's block, and in
  stopMonitoringReorgedBuy. A restore at depth re-arms a fresh, unmarked state.
  - A queued exit carries `monitor` and is checked in executeFullSell with the sell lock held.
  - A partial sell is checked once it holds the lock.
  - Every exit_state write from a monitor goes through persistMonitorState, which skips a closed monitor.
  - liveExitState no longer returns a closed monitor's state.
  - The genuine close's two writes run through the new db.ts `runInTransaction`.
- D-133: AUD-EXIT-023 got no new RED commit: 24-03's triage test was already a knownBug claim, and it held at HEAD
  before the fix. The fixedBug conversion went in the fix commit, so no commit has a red test.
- D-134: the carry item was registered as AUD-EXIT-028 and graded S2, capital EXPOSURE, without a stop:
  - Not S1: D-70 means no current path can create the state, and the copy of the real database holds no open
    position.
  - Effect: the second trade's cost never reaches the daily realized loss or the P&L, and its proceeds show under
    the trigger trade.
  - No selling change was made.
- Deviation: KP-E-takeover's T does not refuse its approve-at-buy (24-12's world refused it). With the refusal, the
  transaction that took the stuck nonce was T's approval, which has no exit attempt (D-121). Without it, that
  transaction is T's sell, as the plan's case requires.
- Deviation: the guard was run from a scratchpad copy of the card's script, with identical content
  (`guard.sh`, written with the Write tool so the backslash comparator survives).

## Tests run

- AUD-EXIT-023 before the fix (knownBug): 1 passed, so the bug reproduced. After the fix (fixedBug): 1 passed.
- KP-E-takeover alone: 1 passed, 5 skipped, 0 failed, 0 unhandled. The first run failed on its own setup
  (the takeover was T's approval), which the deviation above corrects.
- unit + integration: 165 files, 1513 tests, 0 failed, 0 unhandled.
- realpath scenarios, AUD-EXIT-*, AUD-ANTIRUG-*, AUD-TX-002/012/031, exitAttemptKillPoints, exitPricing:
  48 files, 182 tests, 0 failed, 0 unhandled. Recordings unchanged.
- tsc -p tsconfig.json / tsconfig.bot.json / tsconfig.fork24.json: clean.

## New and converted test files

- New: KP-E-takeover in test/realpath/exitAttemptKillPoints.test.ts (its own describe block and helpers).
- Converted: test/realpath/triage/AUD-EXIT-023.test.ts (knownBug -> fixedBug; also checks exit.poll.closed-skip).
- Changed setup: 30 unit/integration files gained the runInTransaction stub in their utils/db mock.
