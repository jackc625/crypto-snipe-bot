# 24-25 slice 5 hand-off (Task 7, the plan's last slice)

## Result

- Task 7 done: T-24-11016's hard-kill variant is built and passes. It is a test only, with no src change and no finding.
- The case: `KP-closed-before-row (SIGKILL)` in test/realpath/buyIntentKillPoints.test.ts, in a new describe block `T-24-11016`.
- No new finding, no STOP. Nothing was changed under test/rails/**, test/unit/rails/** or test/realpath/harness/**. The existing fixtures (buyKillChild in kill mode, buyKillParent, the AUD-EXIT-001 sell-path helpers) were enough.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=61 pending=0 warn=0`. This is the expected count: 77 at 24-24's end, minus the 16 planned fixes; AUD-BUY-058 was added and fixed. None of the 61 is a 24-25 ID.
- The plan SUMMARY is written: .planning/phases/24-capital-safety-fixes/24-25-SUMMARY.md.

## Commits

- 9bc87fac test(24-25): T-24-11016 KP-closed-before-row as a SIGKILL of a railed child (the case)
- (this file and the SUMMARY) docs(24-25)

## What the case does

1. An eth V2 scenario runs on a temp-file database. A SQLite trigger in that file refuses every trades insert (the AUD-BUY-002 fault), so the fault also holds in the child.
2. The railed child (buyKillChild.ts, kill mode) calls the real handleNewPairForChain. The buy bundle is accepted and mined. The trades row is refused, so the position is armed under its intent (`buy.intent.armed-in-memory`, `exit.monitor.started`).
3. Once the monitor has polled once, this process installs the sell side. Another wallet then dumps 30 percent of the pool's tokens (the price falls about 41 percent, past STOP_LOSS_PCT=25).
4. The child's real 5 s exit poll sells. This process mines a block every 2 s of real time, holding every accepted wallet transaction (a bundle only in a block it targets).
5. The sell lands and its row is refused. The intent becomes `landed` with reason `closed-before-row: <sell hash>`, and the closed-record writer fails (`buy.intent.closed-records-retry`).
6. The child is killed with killProcessTree: SIGKILL on POSIX; on Windows, taskkill /F /T, which calls TerminateProcess.
7. Checked before the restart:
   - one ETH-spending buy and one mined sell;
   - the intent as above, with trade_id NULL;
   - 0 trades rows;
   - the child was killed (not CHILD_NOT_KILLED, CHILD_ERROR or HANDLER_THREW);
   - loopback only.
8. The trigger is dropped, and the real startMultiChainBot boots in this process on the same file.
9. Checked after the restart:
   - exactly two trades rows: the buy (`sold`, the buy hash) and the sell (`sold`, the sell hash, linked by buy_trade_id);
   - the intent linked to the buy row;
   - no counted intent;
   - nothing tracked or armed (no pending row, no exit timer, no anti-rug registration, no recovery alert);
   - one `buy.intent.closed-before-row.boot` and one `buy.intent.closed-records-written` log line;
   - one `[CLOSED POSITION RECORDED]` alert;
   - no `landed-not-ours`;
   - `dailyRealizedLossWei('eth', 0) < 0`, so the loss counts;
   - no wallet send after the restart, and still exactly one buy.

## For the next slice (24-26 onward, and 24-29)

- T-24-11016 is verified. 24-VERIFICATION.md's behavior_unverified item can be closed. Its `expected` wording, "the position is armed", should be read through D-385 (operator item below).
- The 24-25 operator items are in the SUMMARY's User Setup section: D-376 (UUPS), AUD-BUY-051 / D-380 (one bounded lock-API attempt) and the T-24-11016 result with D-385.
- .planning/intel/API-SURFACE.md is still unstaged (card rule). Slice 4 added exports, so the orchestrator should regenerate it.
- `check:recordings-compared` still needs a full realpath run (not run, D-120).

## Decisions

- D-385: the expected result is 24-10 Task 4's design: one sold buy row with its sell row linked, and nothing armed.
  - The plan's acceptance text ("one tracked, armed position") follows 24-VERIFICATION.md's `expected`. That wording does not fit this kill point: the position was sold before the kill.
  - Arming it would point the exit monitor at tokens the wallet no longer holds.
  - The case reads "exactly one position" as one position on record for the buy, with no duplicate buy.
  - This is not a change to what the bot does. The code has done this since 24-10, and the in-process AUD-BUY-002 case asserts the same.
  - To be mentioned to the operator at 24-29.
- D-386: the kill is not placed on a held request. The trades trigger keeps the closed-record writer failing, so killing after its first logged failure leaves the state a crash anywhere in that window leaves.
- D-387: the dump waits for the monitor's first `exit.poll.cycle`. The first two runs dumped the price between `buy.intent.armed-in-memory` and `exit.monitor.started`. The monitor took the dumped price as its entry price, and no stop-loss fired in 120 s. That was a race in the test, not a bot fault: the entry price is the price at arming.
- D-388: the case is a plain test, with no knownBug or fixedBug, because there is no finding. It also checks the daily loss (riskManager.dailyRealizedLossWei), which is the harm T-24-11016 names.

## Deviations

- [Rule 1, test only] The first version raced the monitor's entry price (D-387). It was fixed before the commit.
- For two debugging runs, a temporary line wrote the child's output to scratchpad/t7-child.txt. It was removed before the commit (`grep -c TEMP-DEBUG` = 0).
- The root-pin guard ran from scratchpad/pin5.sh: the card's bash block extracted verbatim, plus `echo PIN OK`. It ran before the first edit and before every commit, and printed PIN OK each time.
- No stash, no temporary worktree.
- Git printed an LF-to-CRLF notice at the commit. It comes from core.autocrlf=true; the blob in the repository stays LF (checked: 0 CR in HEAD's blob).

## New and converted test files

- Modified: test/realpath/buyIntentKillPoints.test.ts. It has the new case and its helpers `walletEthBuys`, `walletSellHashes` and `driveChainReal`, and imports childOp, realSleep and the AUD-EXIT-001 sell-path helpers.
- Converted: none.

## Tests run

- The case alone (`-t SIGKILL`):
  - runs 1 and 2 failed on the D-387 race (no stop-loss within 120 s);
  - run 3: 1 passed, 11 skipped, 27 s, 0 unhandled.
- The plan's verify, the whole file with `--reporter=verbose`: 1 file, 12 tests, 0 failed, 0 unhandled. The output lists "KP-closed-before-row (SIGKILL) ...".
- check-realpath-mocks: 0 violations. tsc -p tsconfig.json is clean (no src change).
- check.ts --stage phase24: fail=61, as expected (see Result).
- Unit+integration once: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The only error-level lines are the known `No "selectPendingDryRunEvents" export` (9).
- Last, test/realpath/scenarios alone, with no other Vitest run: 4 files, 22 tests, 0 failed, exit 0. No recording changed.
- check.ts --stage triage: RESULT PASS stage=triage fail=0 pending=0 warn=0. check:commits: RESULT PASS (0 violations).
