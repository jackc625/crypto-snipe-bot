---
phase: 28-lint-zero-real-path-test-quality
plan: 25
subsystem: testing
tags: [real-path, wiring, kill-switch, pause, preflight, operator-cli, test-rewrite]
status: complete
requires:
  - phase: 28-24
    provides: the gate's PENDING map at 80 entries, the dashboard fixtures on the real path
  - phase: 28-19
    provides: test/realpath/wiring/inProcessBoot.ts (the whole bot booted in process)
provides:
  - test/realpath/wiring/killswitchCheckpoints.test.ts (CP1, CP2, CP3 and not paused, on V2 and V3, through the whole bot)
  - test/realpath/wiring/pauseFlow.test.ts (pause and resume through the bot's own dashboard; a pause persisted across a restart)
  - test/realpath/modules/app/preflightInvocation.test.ts (the boot's real preflight, failed and passed)
  - test/realpath/modules/app/midRunWalletCheck.test.ts (the mid-run wallet check's interval and undercut pause)
  - test/integration/pauseCli.test.ts and preflightCli.test.ts rewritten in place as railed children
affects: [28-34 wave gate, 28-51 (AUD-TESTQ-010, AUD-TESTQ-028)]
actuals:
  tokens: 19240
  tasks: 3
  commits: 7
plan_head_before: 4874273a8be17415f4beb07370f070b78a10eb08
plan_head_after: 2b388aee74a1ef2e0b5669ca7692c4e6d017ea47
tech-stack:
  added: []
  patterns:
    - "The operator's own controls on a booted bot: connectDashboard on the port of the server withBootedBot observed, the real login, then POST /api/controls/pause or /resume while a buy's quote is parked at the node or its bundle sits at the relay"
    - "A boot whose preflight fails: vi.spyOn(process, 'exit') throwing (a real exit ends the process there), the boot's rejection awaited with stepUntil"
    - "Database writes a step makes: the timeline's db entries between two op lines (the owner claim and the watchdog)"
    - "An operator CLI against a loopback stand-in: spawnRailedChildAsync while the test process serves (a JSON-RPC stand-in answering batches, or the bot's own routes mounted on the file's temporary database)"
key-files:
  created:
    - test/realpath/wiring/killswitchCheckpoints.test.ts
    - test/realpath/wiring/pauseFlow.test.ts
    - test/realpath/modules/app/preflightInvocation.test.ts
    - test/realpath/modules/app/midRunWalletCheck.test.ts
  modified:
    - test/integration/pauseCli.test.ts
    - test/integration/preflightCli.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTI-009.json
    - .planning/audit/findings/AUD-TESTI-014.json
    - .planning/audit/findings/AUD-TESTI-015.json
  deleted:
    - test/integration/killswitchCheckpoints.test.ts
    - test/integration/pauseFlow.test.ts
    - test/integration/midRunWalletCheck.test.ts
    - test/integration/preflightInvocation.test.ts
key-decisions:
  - "28-25: the plan's '(paused, stopped, circuit breaker)' checkpoints: the old file tested only the pause checkpoints, which are rewritten. A chain stopped from the dashboard is already pinned on the real path by triage/AUD-BUY-011.test.ts. The circuit breaker halts only anti-rug exits and deliberate buys (triage/AUD-SCRIPTS-004.test.ts); a snipe never reads it. No case was added for either"
  - "28-25: V3 CP1 is asserted as 'no quote after the checkpoint line' because the V3 safety bank quotes the pool before CP1 (the V2 bank does not)"
  - "28-25: pauseCli Test 5 (the pause_state_change broadcast on pause and resume) merged into the pauseFlow wiring test, where the harness broadcaster records it. No broadcaster fake was added to the integration file"
requirements-completed: [TEST-06, TEST-07]
duration: 23min
completed: 2026-12-22
---

# Phase 28 Plan 25: The operator stop controls on the real path Summary

The tests for the kill switch, pause, mid-run wallet check, preflight invocation and preflight CLI now drive the real code. The kill-switch and pause tests boot the whole bot in process. A launch reaches the bot through its own DEX listener, and the operator pauses through the bot's own dashboard. The pause and preflight CLIs now run as railed children, with specific output lines asserted. AUD-TESTI-009, AUD-TESTI-014 and AUD-TESTI-015 are closed. No new finding.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) preflightInvocation | b5d15dbd | Moved to realpath (2 cases). In the first case the HoneypotChecker has no code: that one check FAILs in the boot's summary, with one FATAL line, one `*PREFLIGHT FATAL*` alert and exit 1. No watchdog, chain context or listener starts, and nothing is written. In the second case preflight passes: every ETH check passed, "Preflight passed" is logged, nothing is written between the owner claim and the watchdog, the chain context's MEV check runs after it, and an alpha drop reaches the bot's own V2 handler through the boot's Telegram listener |
| 2 pauseCli | b8961a6a | Rewritten in place. `scripts/pause.ts` and `resume.ts` run as railed children against the bot's own login route, auth middleware and control routes, on the file's temporary database. Each case asserts that the login comes first with no cookie, then the action carries the cookie the login set. It also asserts the script's "Bot paused/resumed via CLI" line and the pause row. The env goes through `vi.stubEnv` |
| 2 preflightCli | aca78383 | Rewritten in place, every run on a temporary database. On the sentinel env: FAIL rpc-chainid and the failed total, exit 1. With a loopback stand-in RPC whose getCode answers 0x: PASS rpc-chainid, then FAIL honeypot-checker-code naming the address the CLI asked the stand-in for. Neither run prints a bot-startup line. The load invariant is kept |
| 2 midRunWalletCheck | c452bdf4 | Moved to realpath (4 cases). The booted bot reads its wallet once per 300 s, and once per 60 s with `MID_RUN_CHECK_INTERVAL_SEC=60` set through the scenario overrides; the time between two reads is measured. An undercut pauses: paused_by preflight, the floor reason, the broadcast, the fatal line and the `*BOT PAUSED*` alert. When already paused, an undercut tick changes, broadcasts and alerts nothing |
| 3 killswitch | 68f3ba57 | Moved to `test/realpath/wiring/`: 4 cases looped over V2 and V3. CP1: a pause row persisted before the boot. CP2: the dashboard's Pause while the quote is parked at the node; the quote was asked and nothing is signed. CP3: the Pause after the bundle reached the relay; the landed buy is still recorded, its intent landed, and it is armed. Not paused: the buy is sent, lands, is recorded and armed. Every V3 assertion is unconditional, with the fee tier on each line. `Fixes: AUD-TESTI-009` |
| 3 pauseFlow | 56b111a4 | Moved to `test/realpath/wiring/` (2 cases). First: a running bot is paused with a hostile reason. The reason is stored and broadcast as its 120 sanitized characters, a launch is refused at CP1 with nothing signed, and the resume clears the row and is broadcast. An alpha drop of the same token is then bought and armed. Second: a pause row persists across a restart with an open position. The bot boots still paused (the row and `GET /api/controls/pause`), with one factory subscription per DEX and the position's exit monitor resumed and quoting. `Fixes: AUD-TESTI-014`, `Fixes: AUD-TESTI-015` |
| 3 close | 2b388aee | set-triage `--phase 28 --outcome fixed`: AUD-TESTI-009 at 68f3ba57, AUD-TESTI-014 and -015 at 56b111a4. `check.ts --stage triage` RESULT PASS |

## Case account (the five Table B files, 37 cases, plus preflightCli)

- preflightInvocation 3 → 2 rewritten. The call-order case is covered by `test/realpath/ordering/boot.test.ts`, which checks the boot's lines in order.
- pauseCli 13 → 10:
  - Tests 1 and 2 are rewritten as the two script cases, and Test 3 is merged into them.
  - Test 4 is covered by the same file's T-20-05 empty-key case.
  - Test 5 is merged into the pauseFlow wiring test.
  - The T-20-05 and 20-09 cases (8) are unchanged.
- midRunWalletCheck 4 → 4 rewritten.
- killswitchCheckpoints 8 → 4 static cases × 2 DEX types, all rewritten.
- pauseFlow 9 → 2:
  - Test 5 → the pause and resume case, Test 9 → the restart case.
  - Tests 1, 2, 3, 6, 7 and 8 are merged.
  - Test 4 (the CHECK constraint) is covered by `migrations.golden.test.ts` AC-04, the recorded schema.
- preflightCli 5 → 3. This file is not in Table B. Tests 2 and 4 are merged.
- 28-PRUNE-LIST.md has 13 rows and 6 notes for these. Tally: integration deleted 134 (now 146), realpath added 219 (now 1482).
- PENDING map: 80 → 75 entries.

## Findings

- Closed: AUD-TESTI-009, AUD-TESTI-014, AUD-TESTI-015. AUD-TESTI-015's other files were done in 28-20, 28-23 and 28-24.
- Not closed here (by plan): AUD-TESTQ-010 and AUD-TESTQ-028 wait for the 28-51 list.
- No new finding. Every rewritten case passed on the real code, and no assertion was weakened to pass.

## Deviations from Plan

1. **The plan's "(paused, stopped, circuit breaker)" checkpoints.** The old killswitch file tested only the pause checkpoints (CP1, CP2 and CP3 on V2 and V3), and all of them are rewritten.
   - A chain stopped from the dashboard is already pinned through the real dashboard by `test/realpath/triage/AUD-BUY-011.test.ts` (http-poller-buys-after-stop, telegram-routes-to-stopped-chain, queued-buy-signs-after-stop).
   - The anti-rug circuit breaker halts only anti-rug exits (`src/anti-rug/exitTrigger.ts` gate 2) and deliberate buys (`test/realpath/triage/AUD-SCRIPTS-004.test.ts`, guard-changed-during-confirmation-breaker). A snipe never reads it, so there is no snipe refusal to test.
   - No case was added for either.
2. **V3 CP1 and the quote.** The plan's CP1 says "before any quote". On V3 the safety bank quotes the pool before CP1 (`snipeV3.ts`: honeypotGateV3 and safetyBankV3 run before the CP1 check), so both DEX types assert that no quote reached the node after the CP1 line. The V2 "no quote at all" claim stays pinned by `characterization/snipeNewPair.test.ts`.
3. **pauseCli commit amended once, before any later commit.** Its first version also removed midRunWalletCheck's PENDING entry while that old file was still in the tree. The amend put the entry back, so each commit's gate state is consistent. The entry left with the midRunWalletCheck commit.
4. **ESLint `--fix` on old lines.** pauseCli's `loginRefuser` / `closedPort` callbacks and preflightCli's promise callbacks now have braces (`no-confusing-void-expression`). This is a mechanical change in test helpers.
5. **preflightCli load invariant.** It now runs on a temporary database (the plan's "on a temporary database"), and its exit is asserted as exactly 1 instead of "< 2", since the sentinel RPC always fails.
6. **Undercut cases at module level.** The midRunWalletCheck undercut cases call the real `startMidRunWalletCheck` over the scenario's chain context. The two interval cases boot the whole bot, because the interval is read at boot.
7. **Tracer gate and re-runs.** Task 1's tracer re-run was skipped: its checks had passed just before the commit, and CLAUDE.md forbids repeated runs. Test files changed after their run were re-run once each. The reasons:
   - preflightInvocation: the summary's check list. `stale-data` reports one row per stale trade, and no `global` summary is logged when every cross-env rule passes.
   - pauseCli + preflightCli: the ESLint fix.
   - killswitch: the V3 quote, above.
   - pauseFlow: a resumed monitor logs `exit.monitor.resumed`, not `exit.monitor.started`.
8. **Gate script.** Only PENDING entries changed in `scripts/check-realpath-mocks.ts` (80 → 75).

## Checks run

- Test files:
  - preflightInvocation 2 pass (third run)
  - pauseCli + preflightCli 17 pass (second run, after the lint fix)
  - midRunWalletCheck 4 pass
  - killswitchCheckpoints 8 pass (second run)
  - pauseFlow 2 pass (second run)
- `npm run typecheck` passed for each task. `npm run check:realpath-mocks`: 0 violations and 0 stale entries, 75 PENDING files at the end.
- ESLint (with `no-unnecessary-condition` off) is clean on `test/realpath/wiring`, `test/realpath/modules/app`, pauseCli and preflightCli.
- The `--noUncheckedIndexedAccess` typecheck finds 0 errors in the plan's paths.
- `check.ts --stage triage`: RESULT PASS. The three finding records are status fixed with a phase-28 triage record. The four old integration files are absent.

## Known Stubs

None.

## Self-Check: PASSED

- Files: test/realpath/wiring/{killswitchCheckpoints,pauseFlow}.test.ts and test/realpath/modules/app/{preflightInvocation,midRunWalletCheck}.test.ts are present. test/integration/{killswitchCheckpoints,pauseFlow,midRunWalletCheck,preflightInvocation}.test.ts are absent.
- Commits b5d15dbd, b8961a6a, aca78383, c452bdf4, 68f3ba57, 56b111a4, 2b388aee are ancestors of HEAD.
