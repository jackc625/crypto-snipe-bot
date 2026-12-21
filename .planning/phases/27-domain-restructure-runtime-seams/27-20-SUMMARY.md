---
phase: 27-domain-restructure-runtime-seams
plan: 20
subsystem: infra
tags: [timers, disposables-registry, shutdown, fake-timers, typescript-ast, vitest]

requires:
  - phase: 27-19
    provides: explicit init everywhere (initConfig/initLogger/initDb, test/rails/initSetup.ts), the import-side-effect proof
provides:
  - src/infra/timers.ts, the disposables registry (once, every, immediate, delay, clear, disposeAll, liveCount, liveNames, isDisposed, backstop, armedBackstops)
  - every src/ timer created and cleared through the registry, each under a dotted name
  - shutdown order drain -> disposeAll -> closeDb, with 'shutdown.grace' as the one named backstop (D-17)
  - test/unit/timerBan.test.ts (AC-40 AST ban; 27-21 adds AC-36 to it)
  - test/unit/infra/timers.test.ts, test/realpath/shutdownTimers.test.ts (AC-41, AC-42)
affects: [27-21 (in-flight guards and the AC-36 rule in timerBan), 27-22 (W3 gate), size-gate owners of bloxroute.ts and txSettle.ts]

actuals:
  tokens: 29800
  tasks: 3
  commits: 20
plan_head_before: aa14df4a51c3ffe254a9ec404169c7c0c1dea434
plan_head_after: 7848ad6b27672e316d5509730f9cdd8a4294250d

tech-stack:
  added: []
  patterns:
    - "Timer registry: named once/every/immediate/delay; globals looked up on globalThis at each call (Pitfall 12); unref per handle via { unref: true }"
    - "Named backstop: a timer disposeAll leaves armed and liveCount does not count, excluded by name (D-17)"
    - "AST ban located by directory and exported symbols, never a named src/ file (AC-37)"

key-files:
  created:
    - src/infra/timers.ts
    - test/unit/infra/timers.test.ts
    - test/realpath/shutdownTimers.test.ts
    - test/unit/timerBan.test.ts
  modified:
    - src/infra/twoStageShutdown.ts
    - src/app/shutdown.ts
    - src/app/boot.ts
    - src/app/orchestrator.ts
    - src/app/exitWatchdog.ts
    - src/app/resumeAntiRug.ts
    - src/app/resumeExit.ts
    - src/api/emergencyJob.ts
    - src/api/server.ts
    - src/api/init.ts
    - src/anti-rug/detector.ts
    - src/anti-rug/httpPoll.ts
    - src/anti-rug/lifecycle.ts
    - src/detection/httpPolling.ts
    - src/execution/buyFinality.ts
    - src/execution/buyState.ts
    - src/execution/closedRecords.ts
    - src/execution/intentArm.ts
    - src/execution/intents.ts
    - src/exit/monitor.ts
    - src/exit/attempts.ts
    - src/exit/reorg.ts
    - src/exit/fullSell.ts
    - src/exit/partialSell.ts
    - src/infra/boundedRequest.ts
    - src/infra/withTimeout.ts
    - src/infra/concurrency/exitManager.ts
    - src/infra/concurrency/nonceAuthority.ts
    - src/infra/concurrency/nonceLockQueue.ts
    - src/infra/concurrency/nonceLockTypes.ts
    - src/infra/providers/wsOwner.ts
    - src/ops/preflight/runner.ts
    - src/safety/liquidity.ts
    - src/submission/mev/bloxroute.ts
    - src/submission/mev/flashbots.ts
    - src/submission/mev/flashbotsBundle.ts
    - src/submission/mev/reconcileConfig.ts
    - src/submission/receiptDecoder.ts
    - src/submission/txSettle.ts
    - test/unit/envNumber.test.ts
    - test/unit/rails/childRails.test.ts
    - test/unit/rails/forkRehearsalParity.test.ts
    - test/rails/vitest.fork-rehearsal.config.ts
    - test/unit/realpathMockGate.test.ts
    - test/unit/bot/twoStageSigint.test.ts
    - test/realpath/ordering/boot.test.ts

key-decisions:
  - "27-20: the timer registry is src/infra/timers.ts (plan placement over ARCHITECTURE §6.2's infra/concurrency/timerRegistry); exitManager keeps its per-position exit-monitor map, whose handles are registry handles cleared through clear()"
  - "27-20: the ban covers the clear functions too (clearTimeout/clearInterval/clearImmediate), because a registry handle cleared around the registry would stay counted live and break AC-41's liveCount"
  - "27-20: disposeAll runs inside closeAndExit, after the drains settle or reach their deadline and right before closeDb and exit (all synchronous); clearAllTimers keeps clearing the exit monitors at its old place before the drains, so no exit poll runs during the drain window (unchanged)"
  - "27-20: a backstop is armed even after disposeAll (a safety net is never refused); a once/every/immediate/delay after disposeAll logs timers.after-dispose at warn and gets an inert handle"
  - "27-20: 27-14's unrefDelay is gone; each caller names its wait through delay(name, ms, { unref: true }) (AC-3, one copy)"

patterns-established:
  - "Dotted timer names <area>.<purpose> (D-ALERTS op style), listed below per site"

requirements-completed: [QUAL-05]

coverage:
  - id: D1
    description: "Disposables registry: kinds fire as the raw globals would under fake timers installed after load; unref per handle; disposeAll and liveCount; after-dispose warn; the backstop survives disposeAll unref'd and uncounted"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/infra/timers.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Shutdown drains, then disposes the registry, then closes the database; after a real in-process boot and SIGINT shutdown, liveCount is 0, shutdown.grace is the only backstop, the fake clock holds only it, and no real Timeout/Immediate was added (AC-41, AC-42, D-17)"
    requirement: QUAL-05
    verification:
      - kind: integration
        ref: "test/realpath/shutdownTimers.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/ordering (boot.test.ts cleanup lines unchanged)"
        status: pass
      - kind: integration
        ref: "test/realpath/buyShutdownDrain.test.ts (drain before closeDb)"
        status: pass
      - kind: unit
        ref: "test/unit/bot/twoStageSigint.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every src/ timer goes through the registry with unchanged delays, unref, callbacks and order; recordings unchanged"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/timerBan.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/scenarios (golden-master recordings, run at every domain commit)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The AST timer ban (AC-40) with non-empty guards, RED on the pre-migration base"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/timerBan.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "The 7 test expectations left red by 27-17/27-18 are green again with nothing weakened"
    verification:
      - kind: unit
        ref: "test/unit/envNumber.test.ts; test/unit/rails/childRails.test.ts; test/unit/rails/forkRehearsalParity.test.ts; test/unit/realpathMockGate.test.ts"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 20: Disposables Registry for Every Timer Summary

**Every timer in src/ now goes through one registry, `src/infra/timers.ts`. Each timer has a dotted name and looks up the timer globals when it is called, so fake timers still work. Shutdown now waits for in-flight work (drain), then stops every registry timer (dispose), then closes the database. The force-exit timer is the one named exception, `shutdown.grace`: it stays armed. An AST unit test (the ban test) fails if any bare timer call comes back.**

## Performance

- **Duration:** 35 min (2026-12-17T10:55:55Z to 2026-12-17T11:30:58Z)
- **Tasks:** 3 of 3, plus the 7 red-test fixes done first
- **Files:** 50 under src/ and test/ (4 created), plus deferred-items.md
- **Commits:** 20 (measured from `aa14df4a`)

## Red tests fixed first (no assertion weakened)

| Test | Commit | Fix |
|------|--------|-----|
| test/unit/envNumber.test.ts (4 cases of `collectEnvProblems`) | `a9c49b6a` | The shared base env now sets placeholder values for PRIVATE_KEY, ETH_RPC_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and DASHBOARD_API_KEY (OD-63), so each case again tests only the setting its title names. The assertions are unchanged. 42/42 pass. |
| test/unit/rails/childRails.test.ts and forkRehearsalParity.test.ts | `7bcb389f` | Every project still lists its rails setup first. The init setup now comes after it in unit, integration and fork. The fork rehearsal config also loads `test/rails/initSetup.ts`, so the parity test (whose purpose is that the two configs match) holds again. I found no reason for the rehearsal to leave it out. 39/39 pass. |
| test/unit/realpathMockGate.test.ts (sibling-file case) | `8681b89e` | The case mocks `src/infra/redact` (in the logger's folder, extensionless, not on the AC-02 list), and the gate reports `forbidden-mock` again. 11/11 pass. |

The deferred-items.md entries are marked resolved (`ef563254`). None of the three hid a src/ or rail problem.

## Shutdown order (AC-42, D-17)

| Step | File | Function |
|------|------|----------|
| Arm the backstop `shutdown.grace` (unref'd, before any cleanup) | src/infra/twoStageShutdown.ts | `createTwoStageShutdown` → `begin` → `backstop('shutdown.grace', graceMs, …)` |
| Unchanged stages: API close, Telegram disconnect, `clearAllTimers` (exit monitors), dry-run interval `clear`, `stopAllChainPollers`, `stopAntiRugHttpPollers`, WS teardown | src/app/shutdown.ts | `runShutdownCleanup` |
| **Drain**: the registered drains (`in-flight-buys`) and the shutdown's pending alert, bounded by `shutdown.drain-deadline` (75 % of grace, unref) | src/app/shutdown.ts | `runShutdownCleanup` (waits, then `proceed`) |
| **disposeAll** | src/app/shutdown.ts → src/infra/timers.ts | `closeAndExit` → `disposeAll()` |
| **closeDb**, then `exit(code)` | src/app/shutdown.ts | `closeAndExit` → `closeDb()`, `process.exit(b.exitCode)` |

disposeAll, closeDb and exit run synchronously in one block, so no in-flight work can see the disposal before the process exits. The shutdown logs exactly the same lines as before; disposeAll logs nothing. test/realpath/ordering and AUD-API-002 still pin all seven cleanup lines.

## Every migrated timer site, with its registry name

| Domain | File | Name | Kind | unref |
|--------|------|------|------|-------|
| infra | twoStageShutdown.ts | `shutdown.grace` | backstop | yes (always) |
| app | shutdown.ts | `shutdown.drain-deadline` | once | yes |
| app | boot.ts | `antirug.dry-run-outcomes` | every | yes |
| app | orchestrator.ts | `mev.health-check` | every (5 min) | no |
| app | orchestrator.ts | `wallet.mid-run-check` | every | no |
| app | exitWatchdog.ts | `exit.watchdog-budget` | once | yes |
| app | resumeAntiRug.ts | `antirug.allowlist-recheck` | once | yes |
| app | resumeAntiRug.ts | `antirug.resume-retry` | once | yes |
| app | resumeExit.ts | `antirug.rebaseline-retry` | once | yes |
| api | emergencyJob.ts | `api.emergency-sell-tick` | delay | yes |
| api | server.ts | `api.positions-broadcast` | every (5 s) | no |
| api | init.ts | `api.session-sweep` | every (1 h) | yes |
| anti-rug | httpPoll.ts | `antirug.http-poll` | every | no |
| anti-rug | lifecycle.ts | `antirug.ws-disconnect-alert` | once | no |
| detection | httpPolling.ts | `dex.http-poll` | every (2 s) | no |
| execution | buyFinality.ts | `buy.finality-row-wait` | once (120 s) | yes |
| execution | buyState.ts (`sleepMs`) | `buy.block-wait` | delay | no |
| execution | closedRecords.ts | `buy.closed-record-retry` | once | yes |
| execution | intentArm.ts | `buy.arm-retry` | once | yes |
| execution | intents.ts | `buy.intent-watch` | once | yes |
| exit | monitor.ts (start and resume) | `exit.poll` | every | no |
| exit | attempts.ts | `exit.attempt-watch` | once | yes |
| exit | reorg.ts | `exit.reorg-watch` | delay | no |
| exit | fullSell.ts | `exit.full-sell-row-wait` | delay (120 s) | yes |
| exit | partialSell.ts | `exit.partial-sell-row-wait` | delay (120 s) | yes |
| infra | boundedRequest.ts (`withinRpcTimeout`) | `rpc.answer-timeout` | once | no |
| infra | boundedRequest.ts (`boundedGetUrl`) | `rpc.transport-timeout` | once | yes |
| infra | withTimeout.ts | `rpc.call-timeout` | once | yes |
| infra | concurrency/nonceAuthority.ts | `nonce.lock.run-hold-bound` | once | yes |
| infra | concurrency/nonceLockQueue.ts | `nonce.lock.wait-bound` | once | yes |
| infra | providers/wsOwner.ts | `ws.first-open-deadline`, `ws.open-deadline`, `ws.reconnect-delay` | once | no |
| infra | providers/wsOwner.ts | `ws.heartbeat`, `ws.stale-check` | every | no |
| ops | preflight/runner.ts | `preflight.alert-timeout` | once (5 s, never cleared, as before) | no |
| safety | liquidity.ts | `safety.mint-wait` | once (30 s) | no |
| submission | mev/bloxroute.ts | `mev.bloxroute-takeover-poll` | delay | yes |
| submission | mev/flashbots.ts | `mev.flashbots-takeover-poll` | delay | yes |
| submission | mev/flashbotsBundle.ts | `flashbots.bundle-wait-poll` | delay | no |
| submission | mev/reconcileConfig.ts (`sleep`) | `mev.inclusion-wait` | delay | no |
| submission | receiptDecoder.ts | `tx.receipt-retry` | delay (2 s) | no |
| submission | txSettle.ts (3 waits) | `tx.settle-poll` | delay | yes |

All clears also go through `clear()`: exitManager (exit monitors, per position, unchanged), detector, httpPoll, lifecycle, httpPolling, server, wsOwner, nonce queue and authority, boundedRequest, withTimeout, exitWatchdog, resumeAntiRug, liquidity and shutdown. Each `ReturnType<typeof setTimeout|setInterval>` type became `TimerHandle`.

## Task Commits

1. **Task 1 (tracer): registry, backstop, shutdown order.** `acb1cbe8` (feat: registry and timers.test), then `040589e7` (refactor: drain, disposeAll, closeDb; backstop; drain deadline, dry-run, MEV health and mid-run intervals; shutdownTimers). The tracer gate re-ran the automated verify and it passed, so the expansion went ahead.
2. **Task 2: every remaining timer, one commit per domain.** `c417a3dc` infra, `81a837e9` app, `1429a54c` api, `cbe4698e` anti-rug, `e46164f6` detection, `e729c543` execution, `9b98ed06` exit, `ba62333e` ops, `9b298c60` safety, `f6f8c3a2` submission (unrefDelay removed). Then `58455eb9`: shutdownTimers also asserts that the fake clock holds only the backstop.
3. **Task 3: AST timer ban.** `63c95d41`.
4. **End-check fixes:** `d7f6afc6` (domainLayout AC-3 found two identical firing callbacks, now one `fire()` helper; knip `@public` on `immediate`).
5. **Docs:** `ef563254` and `7848ad6b` (deferred-items).

## Verification

- At every domain commit: typecheck, check:deps (0 violations of the blocking rules), prettier, the domain's unit and integration tests, and its real-path tests. test/realpath/scenarios (the golden-master recordings, under fake timers) passed at every commit, so no recording changed. test/realpath/ordering and shutdownTimers also passed at every commit.
- Task 2 verify, exactly as the plan states it: unit+integration (exitEngine, anti-rug, mevStrategies, bot, exitMonitor, wsReconnect) 45 files / 361 tests pass; realpath ordering, wsOwner and shutdownTimers 5 files / 27 tests pass.
- test/integration/importSideEffects.test.ts and test/unit/initGuards.test.ts passed after Task 1 and again at the end. buyShutdownDrain (the drain runs before closeDb) passed after Task 1 and at the execution commit.
- End checks: format:check clean; knip clean (after `d7f6afc6`); domainLayout 4/4; check:smoke 43/43; check:census 17 sites, 0 problems; check:commits PASS.

## TDD evidence

- **timers.test / registry:** I wrote the test with the module (commit `acb1cbe8`). No RED run was made against a missing module, because that would only be a load failure.
- **shutdownTimers:** RED on the tree with the registry but before the shutdown change. It failed with `live registry handles before the signal: expected 0 to be greater than 0`, because the boot started no registry timer. It was GREEN after `040589e7`.
- **timerBan:** RED on the plan base `aa14df4a` (temporary worktree, removed afterwards). The guard failed with `the src/infra/ file exporting disposeAll, backstop, liveCount: expected [] to have a length of 1`, and the ban listed 82 references in 34 files. GREEN on this tree.
- No deliberate-break or mutation checks were run (D-02).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] The ban and the registry also cover the clear functions.**
- **Found during:** Task 1 design.
- **Issue:** The plan bans only `setTimeout`, `setInterval` and `setImmediate`. A registry handle cleared with a bare `clearTimeout` would leave the registry counting it as live, so `liveCount()` (AC-41) would be wrong.
- **Fix:** Every clear goes through `clear()`, and the ban includes clearTimeout, clearInterval and clearImmediate. This makes the ban stricter, not looser.

**2. [Rule 1 - Bug] Duplicate function body found by domainLayout AC-3.**
- **Found during:** end checks.
- **Issue:** The one-shot's and the immediate's firing callbacks had the same two-statement body. This was in the registry commit; domainLayout was not run at that commit.
- **Fix:** One `fire()` helper. The callback still runs synchronously in the same turn.
- **Commit:** `d7f6afc6`

**3. [Scope] The tracer moved four timers, not one.**
- **What:** The plan's tracer asked for "one timer". The tracer commit moved the shutdown module's own drain deadline and the three boot intervals: the dry-run outcomes interval (which the shutdown clears), the MEV health check and the mid-run wallet check.
- **Why:** These are the shutdown and boot timers that the new order disposes. Moving them together kept twoStageSigint's timer-count expectation valid at that commit.

**4. [Test-only] twoStageSigint only gains the backstop assertion.**
- **What:** The test's mocked boot cleanup throws partway through. Its detector mock has no `stopAntiRugHttpPollers`, which is the caught "cleanup error" the test describes; I confirmed this from the recorded boot logs.
- **Why:** Because of that throw, disposeAll never runs in that unit test. Its existing count expectation (the dry-run interval is cleared and the grace timer added) still holds, and I added `armedBackstops() === ['shutdown.grace']`. The real disposal is proven on a real-path boot by shutdownTimers.

**Total deviations:** 2 auto-fixed (1 Rule 2, 1 Rule 1), plus 2 scope/test notes. **Impact:** none on trading behavior. All recordings are unchanged.

## Findings and notes (graded by me, none capital-relevant)

- **Premise check (no STOP):** The plan says "drain in-flight buys and sells (today's waits)". Today's only registered drain is `in-flight-buys` (orchestrator.ts). No drain exists for in-flight sells, and I added none, because that would change shutdown behavior beyond the plan. This does not change what happens to a sell: disposeAll → closeDb → exit run synchronously, so a sell's own timeout can neither fire nor be starved in between. A sell in flight at shutdown ends with the process exit, exactly as before (D-PERSIST-FAILED-HELD resumes it at restart). shutdownTimers asserts that no buy is in flight and no sell lock is held at disposal for its boot. **Non-capital; recorded for 27-22's review.**
- **Pre-existing real-path reds** (confirmed red at `aa14df4a` in a temporary worktree; recorded in deferred-items.md, `7848ad6b`, owner 27-22):
  - recordingsGuard has 3 cases red: the env recordings `*_WS_URL.json` from 27-17's re-record hold `invalid` documents whose URL host the guard reads as `,`.
  - AUD-TX-019 has 1 case red: the 27-17 OD-63 settings validation now refuses with exit 1, the same class as AUD-DB-001.
- **Size gate:** The same 8 files and 29 functions are over the limits as at the base. bloxroute.ts went from 404 to 405 code lines and txSettle.ts from 698 to 699, each because of the added registry import. Their split owners should count these lines.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path, file access or schema change. T-27-42 is covered by D2 (drain → dispose → close, and nothing in flight at disposal). T-27-43 is covered by `shutdown.grace` (unref'd and left armed by disposeAll). T-27-44 is covered by call-time global lookup, plus the scenario recordings passing at every commit. T-27-SC: no package was installed.

## Next Phase Readiness

Ready for 27-21: in-flight guards on the four unguarded loops (`mev.health-check`, `wallet.mid-run-check`, `api.positions-broadcast`, `ws.stale-check`), and the AC-36 rule added to test/unit/timerBan.test.ts.

## Self-Check: PASSED

- FOUND: src/infra/timers.ts, test/unit/infra/timers.test.ts, test/realpath/shutdownTimers.test.ts, test/unit/timerBan.test.ts
- FOUND (ancestors of HEAD): a9c49b6a, 7bcb389f, 8681b89e, ef563254, acb1cbe8, 040589e7, c417a3dc, 81a837e9, 1429a54c, cbe4698e, e46164f6, e729c543, 9b98ed06, ba62333e, 9b298c60, f6f8c3a2, 58455eb9, 63c95d41, d7f6afc6, 7848ad6b
