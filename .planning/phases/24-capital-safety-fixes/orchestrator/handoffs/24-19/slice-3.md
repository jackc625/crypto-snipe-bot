# 24-19 slice 3 hand-off: Task 8 done (AUD-ANTIRUG-019, -020 fixed); Task 7 (AUD-ANTIRUG-006) STOPPED for an operator decision

## Commits
- 939f6506 behavior(24-19): a V3 Collect consumes only the pending Burn of its own position (pool, owner, tick range) (Fixes: AUD-ANTIRUG-019)
- 65165911 docs(24-19): record AUD-ANTIRUG-019 fixed
- 27f5eba6 behavior(24-19): repeated V3 Burns of one position extend the grace window at most to 15 blocks after the first Burn (Fixes: AUD-ANTIRUG-020)
- 7e184cfd docs(24-19): record AUD-ANTIRUG-020 fixed
- (this file) docs(24-19)

## Findings fixed
- AUD-ANTIRUG-019 (fix 939f6506): pending V3 Burns are keyed by (pool, owner, tickLower, tickUpper), read from topics[1..3] of the Burn and the Collect. A Collect consumes only the pending Burn with its own key; a Collect of another position leaves it pending (op `antirug.v3-collect-unpaired`, with the pending Burn blocks) and is evaluated as its own event.
- AUD-ANTIRUG-020 (fix 27f5eba6): the pending entry keeps the first pending Burn's block; a later Burn of the same key sets the timeout to min(its block + 5, first Burn + 15). Bound 15 = 3 x the 5-block grace (the plan's value), stated with its reason in the commit body.
- `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after each record.

## Task 7 (AUD-ANTIRUG-006): STOPPED, nothing changed
The finding is confirmed and the D-42 fork premise agrees (0 of 42 V3 positions locker-held). But the plan's mechanism and the finding's own real-path claim disagree, and the two have different money outcomes:
- The plan: signal 3 = WETH out for a fixed reference amount (held / 1000) now, divided by the WETH out for the same amount at baseline (stored in four new lp_baseline columns, a one-way schema step).
- The claim (`v3-signal3-compares-raw-units`, AUD-ANTIRUG-006.test.ts, from 24-03): `correct` = a sale that barely moves the price does not trip signal 3 (state A: price crashed 10,000x, pool deep), and a rug that would cost most of the held value does (state B: 99.9 percent pulled at the same price).
- Under the plan's mechanism, state A trips (the reference quote fell to 1/10,000 of baseline) and state B does not (held / 1000 is about 0.2 percent of the remaining reserve, so its quote barely moves). That is exactly the claim's recorded `observed`, so the claim cannot be converted to fixedBug and the "fix" would read as still buggy.
- Money: with signal 2 dropped and all three signals ANDed, the plan's version fires on V3 only when the token's price has halved since the buy (or the pool cannot quote at all). A pull of most, but not all, of the liquidity at an unchanged price does not fire. A full drain fires under every option.

The options, the money effect of each, and a recommendation are in the executor's return message. The orchestrator should put them to the operator.

## Decisions and deviations (D-182 onward)
- D-182: order Task 8, then Task 7. Task 8 is independent and fully specified; Task 7 stopped (above). No money effect.
- D-183: the pending-Burn key uses the raw indexed topics, lower-cased, without decoding them. Burn and Collect index owner, tickLower and tickUpper the same way, so equal positions give equal topics.
- D-184: new info op `antirug.v3-collect-unpaired`. It is logged only when the pool has a pending Burn of another position.
- D-185: the AUD-ANTIRUG-020 claim's observation window grows from 10 blocks to first Burn + 18 (bound 15 + confirm 1 + margin), with Burns continuing past the bound. The 24-03 test chose 10 for observation only; the plan sets the bound at 3 x grace. `correct` is unchanged.
- D-186: the processed checkpoint (fullyEvaluatedThrough) is held below the FIRST pending Burn's block, not the latest. After a restart the replay therefore re-reads the first Burn, its timeout is already past, and it is evaluated at the next block. Holding below the latest Burn would restart the bound after a restart.
- D-187: AUD-ANTIRUG-020 is recorded with `--test-id AUD-ANTIRUG-019`, the file that holds its claim and the test_id in its 24-03 triage block.
- D-188: `_getPendingV3BurnForTesting(pool)` now returns the newest pending entry on the pool, so unit Test 10d and the fork test keep working with per-position keys.
- D-189: the V3 anti-rug recording (flashbots-v3-anti-rug.jsonl) was re-recorded in the 020 commit. One line changed: the grace-window log gained `firstBurnBlock` and `boundBlock`. The guard passed on all 154 files.
- Root-pin guard: the card's script, extracted verbatim to the scratchpad and run before the first edit and before every commit. PIN-OK each time.

## AUD-ANTIRUG-012 (not fixed, Phase 29)
Keying by bot position is now trivial. Prefix the key with the position (its ref, e.g. `trade:N|`) inside v3PositionKey's callers. Both handlers already receive `position`, and the three readers iterate values. Two bot positions on one pool would then each keep their own pending Burn and watcher. This looks safe, but it was not done or tested here.

## Note for test runs
Running test/realpath/scenarios/flashbots-v3.test.ts while unit + integration ran in parallel gave 4 golden-master diffs (`at` +10 ms on line 2) and one 15 s timeout. Run alone, they pass (5/5 after the re-record). Do not run the scenarios alongside another Vitest run.

## Tests run
- AUD-ANTIRUG-019.test.ts: 4/4 (two fixed claims plus two new cases); with AUD-ANTIRUG-006.test.ts (still knownBug): 5/5.
- After each fix: unit + integration 166 files, 1524 tests, 0 failed, 0 unhandled.
- flashbots-v3 scenarios + recordingsGuard: 2 files, 19 tests, 0 failed. tsc --noEmit: 0 errors.
- Not run (D-120): flip gate, full realpath suite.

## New and converted test files
- Converted: test/realpath/triage/AUD-ANTIRUG-019.test.ts. `unrelated-collect-consumes-pending-burn` and `repeated-burns-extend-grace` are now fixedBug.
- New cases in the same file: `matching-collect-pairs-with-its-burn` (a same-key Collect still pairs; the same owner on another range does not) and `single-burn-grace-unchanged` (one Burn is still evaluated at its own 5-block timeout).
- Re-recorded: test/realpath/recordings/flashbots-v3-anti-rug.jsonl.

## What the next slice needs
- Task 7 waits on the operator's decision. If it lands in a later slice, AUD-ANTIRUG-006.test.ts is unchanged (knownBug). The plan's schema step for the baseline-quote columns has not been taken, so the current schema version is unchanged (15).
- Tasks 9-10 and the SUMMARY are next. The SUMMARY must name Task 7's outcome (the decision taken), D-182..D-189, and the two new test cases.
