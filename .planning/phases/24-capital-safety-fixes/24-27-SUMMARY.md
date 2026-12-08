---
phase: 24-capital-safety-fixes
plan: 27
subsystem: exits (G2): exit watchdog, public fallback floor, sell escalation, exit accounting and alerts
tags: [exit-engine, watchdog, public-fallback, min-out, anti-rug, approvals, fork-replay, capital-safety]
status: complete
requires:
  - phase: 24-22
    provides: the G2 exit findings registered from the code review (CR-05..CR-09, WR-10..WR-16, IN-09..IN-14)
  - phase: 24-26
    provides: one wallet nonce lock per chain, the hardened settle ladder and the takeover race rules the exit path runs on
provides:
  - each exit's watchdog gives up at its own ladder bound (WATCHDOG_BUDGET_MS is the floor), so a missed private attempt still reaches the public fallback
  - the V2 public fallback floors at the net-of-tax quote and refuses a 0 floor for every exit reason (D-250); WR-17's clamps gone with computePublicMinOut
  - boot refuses Base and Arbitrum (passthrough strategy) until D-28 is revisited (D-258)
  - one Emergency slippage for both legs, boot refuses MEV_SELL_ANTIRUG_SLIPPAGE_PCT below 0.01
  - every later sell attempt rebuilt with its own deadline; the no-double-sell guard under the private sell's lock hold
  - the anti-rug retry window counts only between attempts (D-453)
  - 24-FORK-GAPFIX.json, the operator's fork replay of the changed sell code (both runs 10/10, data untouched)
affects: [24-28, 24-29]
requirements: [CAP-03, CAP-05, CAP-07, CAP-15, CAP-17]
key-files:
  created:
    - test/realpath/triage/AUD-EXIT-030.test.ts .. AUD-EXIT-047.test.ts (18 files)
    - test/realpath/triage/AUD-ANTIRUG-038.test.ts
    - test/realpath/triage/AUD-TESTI-038.test.ts
    - test/realpath/triage/fixtures/deliberateLauncherEntry.ts
    - test/realpath/triage/fixtures/launcherForwardSeam.cjs
    - test/realpath/harnessAlertFail.test.ts
    - .planning/phases/24-capital-safety-fixes/24-FORK-GAPFIX.json
  modified:
    - src/exitEngine.ts
    - src/utils/exitBudget.ts
    - src/utils/exitWatchdog.ts
    - src/utils/exitManager.ts
    - src/utils/privateApproval.ts
    - src/utils/txManager.ts
    - src/utils/mevStrategies/reconciliation.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/db.ts
    - src/utils/envNumber.ts
    - src/anti-rug/exitTrigger.ts
    - src/anti-rug/detector.ts
    - src/bot.ts
    - src/config.ts
    - .env.example
    - test/fork/phase24/forkCaptureRelay.ts
    - test/fork/phase24/production-sell-replay.fork.test.ts
    - test/fork/phase24/od14-sell-floor-replay.fork.test.ts
decisions: [D-440..D-498 (executor), operator ruling D-453; IN-13 decided by D-48]
metrics:
  completed: 2026-11-21
  slices: 9
actuals:
  tokens: 230700
  tasks: 7
  commits: 90
plan_head_before: bc14d9cd2ca251f37b727db1781194a8a6c4bcde
plan_head_after: 483cc30b
---

# Phase 24 Plan 27: Exits (G2) Summary

A missed private exit sell now always reaches its public fallback. The fallback never sells with a 0 floor and
uses the net-of-tax quote, and it re-signs every later attempt with a fresh deadline. The bot refuses to boot on
the passthrough chains. 20 findings are fixed: the 17 planned (AUD-EXIT-030..046), plus AUD-ANTIRUG-038,
AUD-EXIT-047 and AUD-TESTI-038. The operator's mainnet-fork replay of the changed sell code passed both runs, 10/10,
with data/ untouched (24-FORK-GAPFIX.json).

`actuals.commits` is 90, measured with `git rev-list --count bc14d9cd..483cc30b` (the parent of the first 24-27
commit through the fork record), before this SUMMARY's commit. 8 of them are the orchestrator's docs(24) notes and
rulings, so 82 are this plan's own. `actuals.tokens` is the chars/4 of that diff's text (the 175 KB fork record
included).

## Findings fixed (fix commit)

| Finding | Review | Sev | Fix |
|---|---|---|---|
| AUD-EXIT-032 | CR-07 each exit's watchdog at its own ladder bound | S1 | 4af8da9f |
| AUD-EXIT-045 | IN-13 one Emergency slippage, under 0.01 refused (D-48) | S3 | a7a74616 |
| AUD-EXIT-044 | IN-11 boot refuses passthrough chains (D-258) | S2 | 5e52c53a |
| AUD-ANTIRUG-038 | new: retry window counts only between attempts (D-453) | S2 | 325a3117 |
| AUD-EXIT-030 | CR-05 V2 fallback refuses a 0 floor, every reason (D-250) | S1 | 10c6d854 |
| AUD-EXIT-031 | CR-06 V2 fallback floors at the net-of-tax quote | S1 | 10c6d854 |
| AUD-EXIT-033 | CR-08 refused force-sell during a partial re-arms the poll | S1 | 613e826d |
| AUD-EXIT-040 | WR-15 partial at dust closes the position (pending close) | S3 | 98d12abc |
| AUD-EXIT-043 | IN-10 pending close drops memory; boot clears orphan exit_state | S3 | b2ae8ab2 |
| AUD-EXIT-034 | CR-09 no-double-sell guard under the private sell's lock hold | S1 | d2660f2d |
| AUD-EXIT-042 | IN-09 lock-wait-ended after signing counted as itself | S4 | e7e5876c |
| AUD-EXIT-036 | WR-11 a landed held sale resets the failure count | S2 | abf2f4c4 |
| AUD-EXIT-035 | WR-10 every later attempt rebuilt with its own deadline | S2 | 8ec028df |
| AUD-EXIT-037 | WR-12 promotion during the fallback sells on the anti-rug leg | S2 | 182aa4d6 |
| AUD-EXIT-038 | WR-13 live dispatch takes an aborted upgrade's handoff | S2 | 93be4b7d |
| AUD-EXIT-039 | WR-14 preempted reset approval cancels the exit | S2 | 57860741 |
| AUD-EXIT-041 | WR-16 takeover approval resets first over a short allowance | S2 | 89ffec25 |
| AUD-EXIT-046 | IN-14 fire-and-forget exit alerts through alertNoWait | S2 | 9c04d2c5 |
| AUD-EXIT-047 | new: one truthful private-miss alert per streak | S3 | 94800291 |
| AUD-TESTI-038 | re-surfaced: fork capture relay forwards once per node state | S4 | 29f6c028 |

Every finding has its RED commit before its fix and its triage `fixed` record with the fix commit.
`check.ts --stage triage` gives `RESULT PASS stage=triage fail=0 pending=0 warn=0`. `--stage phase24` is the
orchestrator's to run. Follow-up behavior commits pinned by tests: 53de0b6b (a poll re-arm that throws is
logged and alerted) and ec93afc7 (only a held landed sale resets the count). WR-17 needs no register entry: it is
gone with computePublicMinOut (D-460).

## Operator rulings of this plan

- D-453: AUD-ANTIRUG-038's retry window counts blocks only while no escape attempt is running, so every failed
  attempt still gets retries. The defaults are unchanged.
- IN-13 was decided by D-48: both Emergency legs use the setting as set.

## Decisions (one line each; detail in the hand-offs orchestrator/handoffs/24-27/slice-1..9.md)

- D-440: the takeover allowance counts toward the ladder bound for every reason (a promoted routine exit can take over).
- D-441: `exitGiveUpMs` falls back to the WATCHDOG_BUDGET_MS floor, with an error log, when the bound cannot be computed.
- D-442: `makeExitWatchdog` takes `budgetFor(item)` and does not import exitEngine.
- D-443: D-93's run hold is unchanged (it ends at the earlier of the abort and WATCHDOG_BUDGET_MS).
- D-444, D-452: an unfinished fix was kept as a patch in the hand-off, never as uncommitted work.
- D-445: AUD-ANTIRUG-004's first escape is dropped at the 150 s lock bound, not at the watchdog.
- D-446: AUD-TX-002's stuck-nonce case raises both lock bounds for the 597 s wait.
- D-447: AUD-EXIT-014's failed upgraded sell now asserts one revert, one alert and the position held.
- D-448: AUD-TX-002's missed takeover bundle: the next attempt is the exit's own anti-rug fallback.
- D-449: AUD-TX-040's `correct` claim values changed (they were CR-07's outcome).
- D-450: IN-13 per D-48; anti-rug fallbacks keep max(setting, 10, routine).
- D-451: the passthrough refusal sits right after assertEnvRules, before the database claim and preflight.
- D-454: the launcher worlds reach the relay through a test entry and a forwarding seam (no rails edit).
- D-455: each launcher block holds the bundles the relay accepted; an unminable block is a world fault.
- D-456: AUD-ANTIRUG-038 is placed under OD-47 (wave D, S2).
- D-457: AUD-ANTIRUG-038's RED is built on a long retry (attempt 2 runs about 400 s).
- D-458: the fix counts a block only after the in-flight check in onEscapeBlock.
- D-459: four boot fakes named eth as passthrough; they now say flashbots (357ed6ff).
- D-460: computePublicMinOut and its unit file are deleted; its properties live in floorFromQuote.
- D-461: the V2 fallback passes the reason's slippage unclamped; floorFromQuote refuses out-of-range values.
- D-462: AUD-EXIT-030 reaches each of the four reasons through its real entry, with two cases per reason.
- D-463: AUD-EXIT-031's RED fails at the gas estimate (INSUFFICIENT_OUTPUT_AMOUNT), not a mined revert.
- D-464: a fallback quote that throws ends as a `v2-fallback-no-floor` refusal, as on V3.
- D-465: a sell-lock refusal re-arms the poll unless a partial sell holds the lock.
- D-466: other wallet ops wait behind a missed private sell's guard (up to the confirm window).
- D-467: a partial sell at dust is a pending close, finalized at the confirmation depth.
- D-468: the orphan exit_state cleanup is a boot-time cleanup with no schema change (no R9 step).
- D-469: `_positionMemoryForTesting`, a read-only accessor, backs AUD-EXIT-043's in-memory claim.
- D-470: AUD-EXIT-042's trigger is the caller's give-up signal.
- D-471: a landed held sale resets the failure count, clears the marker and lifts the routine pause.
- D-472: `rearmPollOrAlert`: a throwing re-arm is logged and alerted and never changes the outcome.
- D-473: sibling corrections in AUD-EXIT-008, -017, -022 and antiRugReason Test 7.
- D-474: the rebuild applies to every send without its own rebuild (partials, approvals).
- D-475: AUD-EXIT-037's open window was the fallback itself; a failed anti-rug requote keeps the routine floor.
- D-476: only an aborted pending upgrade requester is replaced, and only by a live one.
- D-477: AUD-EXIT-039's RED is on Base with a 1-unit leftover allowance.
- D-478: a shared `needsResetCheck` serves the normal and takeover approval paths.
- D-479: harness `failAlerts()` added (additive, self-tested, d383693c).
- D-480: AUD-EXIT-047 registered as S3 (OD-40, wave D).
- D-481: AUD-TX-029 and three txManager handle pins updated for the rebuild.
- D-482: the fork replay takes the fallback's floor decision from its exported production pieces.
- D-483: the fork relay drives later attempts by withholding transactions (no interval mining).
- D-484: GAPFIX-LADYS-withheld approves at buy before its snapshot.
- D-485: the fork records hold no wall-clock values.
- D-486: the OD-14 anti-rug fork assertions say "ran and recorded" (D-59).
- D-487: the new fork case is GAPFIX-LADYS-withheld; existing ids kept.
- D-488: the operator line runs both files twice (AC-53).
- D-489: the failed fork run 1 is test-side (AUD-TESTI-038), proven from equal approval hashes.
- D-490: AUD-TESTI-038 is fixed in Phase 24, not worked around.
- D-491: the relay detects a replaced node state from the sender's nonce being open again.
- D-492: AUD-TESTI-038's fix commit is typed test(24-27).
- D-493: the quick check runs POSTFIX-LADYS-routine and POSTFIX-APPROVAL.
- D-494: the second line's reports are named gapfix2-*, so the failed report stays.
- D-495: GAPFIX's rows come from the AC-53 pair only; the quick check is named in `runsNote`.
- D-496: GAPFIX keeps POSTFIX's keys and adds note, runsNote, operatorVerdict, history and notExercised.
- D-497: the quick and failed reports' sha256 are 16-character prefixes in the record (the extractor's rule refuses longer hex runs).
- D-498: the D-100 hash move was applied with POSTFIX's rule, and the record passes the extractor's `scanForSecrets`.

## Tests

- New, each RED by knownBug and then converted to fixedBug: the 20 triage files in key-files. AUD-EXIT-030 has 8
  claims, AUD-EXIT-032, -043, -044 and -045 have 2 each, and the others have 1 each.
- New harness self-test: test/realpath/harnessAlertFail.test.ts. New unit cases in
  test/unit/forkCaptureRelay.test.ts (withholdNext, and the stub nonce for once-per-state).
- Deleted: test/unit/exitEngine/computePublicMinOut.test.ts (7 tests, D-460).
- Updated, by slice and why:
  - Slice 2: nonceLock, AUD-ANTIRUG-004, AUD-EXIT-014, AUD-TX-002, -040, -050, -051. Their worlds were built on the
    60 s give-up that CR-07 removes.
  - Slice 3:
    - AUD-BUY-001, AUD-SCRIPTS-004 and deliberateLauncher.ts: the launcher worlds moved to eth.
    - midRunWalletCheck, pauseFlow, preflightInvocation and twoStageSigint: their eth fakes said passthrough.
  - Slice 4: botWiring, snipeFailClean and inclusionReconciliation: the stale computePublicMinOut mock key.
  - Slice 5: AUD-EXIT-008, -017 and -022 (sibling corrections, D-473), plus 14 unit files for mock keys and
    Test 7's balance.
  - Slice 6: AUD-TX-029 and test/integration/txManager.test.ts (the rebuild).
  - Slices 7 and 8: the two fork files and the capture relay (the 24-26/24-27 sell path, withholdNext,
    once-per-state forwarding).
- Re-recordings: f634cc97 re-recorded the 12 golden-master sell scenarios. Only their timestamps moved (the
  AUD-EXIT-040 and -043 decimals re-read). With the `at` field removed, every file equals the committed one.
- Last full runs: unit + integration 165 files, 1515/1515, 0 unhandled (slice 8). The whole realpath project:
  238 files, 961/961, 0 unhandled (slice 6). Slices 7 and 8 changed no realpath file other than the new
  AUD-TESTI-038 file, which passed 1/1.

## Fork replay (Task 7, 24-FORK-GAPFIX.json)

- The operator's second line passed on 2026-11-21:
  - Quick check (gapfix2-quick): 2 passed, 5 skipped.
  - Run 1 and run 2: 2 files, 10/10 each, every case at its pinned block.
  - data/ equals the 2026-11-14 manifest after all three runs (verdict untouched, ledger ok).
  - Every report passed the secret check (clean).
- With the hashes moved, all 17 case items match byte for byte across the two runs. The 45 swap hashes differ
  only by their wall-clock deadline. The 32 approval hashes are identical.
- Every fallback in the drained pools refuses (HORSE V2, the three V3 rugs: no-quote): nothing is sent and the
  position is held. The one quoted fallback floors at 8499270302956640 wei. No 0 floor appears anywhere.
- The approvals now land on their first attempt (POSTFIX recorded second attempts). This comes from the
  AUD-TESTI-038 relay fix, not from a bot change.
- The first run (gapfix-run1, 9/10, POSTFIX-APPROVAL failed) is kept in the record's `history` with its cause
  and the fixes 26ae5dd8/29f6c028.
- 24-FORK-POSTFIX.json is superseded by a note in GAPFIX and was not edited.
- Not exercised on the fork:
  - AUD-TX-039's bloXroute cancel (BSC only).
  - AUD-EXIT-047's alert text.
  - The fallback's actual public send (D-482). The realpath AUD-EXIT-030/031 files prove it.

## Deviations

- Slice 1 stopped with CR-07's fix as a patch (six pinned cases needed new worlds). Slice 2 committed it.
- Slice 2 kept IN-11's fix as a patch (five launcher cases ran on Base). Slice 3 committed it.
- 4e3724c0, a test commit, carries a `Pinned-by:` line. This is harmless.
- Slice 3 started `check.ts --stage phase24` without being asked and stopped it. Nothing came from it. Unit +
  integration ran twice that slice.
- Slice 4: the first draft returned a bare hash on success, and tsc caught it. The fix commit added success-path
  pins.
- Slice 5: the RED file d6d36520 does not parse (a title edited after the RED run; e7e5876c corrects it).
  Commits 613e826d..abf2f4c4 left some unit cases red until 53de0b6b, which D-260's end-of-slice run allows.
- Slice 6:
  - The AUD-EXIT-035 fix left AUD-TX-029 and three integration pins red until 70f75075/1b0dd242.
  - A test file was briefly overwritten from a stale copy during a debug. It was restored before the RED run.
- Slice 8 changed the StubNode in test/unit/forkCaptureRelay.test.ts, which the fix needs.
- Slice 9: none. The GAPFIX record was written from the reports; no code or test changed.

## User Setup

- Exits now give up at their own ladder bound: 657 s for an ETH anti-rug exit and 813 s for a routine exit at the
  test values. WATCHDOG_BUDGET_MS is the floor.
- The bot refuses to boot with Base or Arbitrum enabled (passthrough strategy, D-258). Disable them until D-28 is
  revisited.
- The V2 public fallback refuses a 0 floor (D-250): a drained or unquotable pool leaves the position held and
  alerted instead of sold for nothing.
- Boot refuses MEV_SELL_ANTIRUG_SLIPPAGE_PCT below 0.01. Both Emergency Sell All legs use it as set.

## Self-Check: PASSED

- The 20 fix commits, f634cc97, 26ae5dd8 and 483cc30b are ancestors of HEAD.
- 24-FORK-GAPFIX.json exists, and Task 7's verify exits 0 (34 results).
- Triage gives RESULT PASS.
