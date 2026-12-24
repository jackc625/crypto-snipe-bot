---
phase: 28-lint-zero-real-path-test-quality
plan: 22
subsystem: testing
tags: [real-path, anti-rug, websocket, reconnect, provider, wiring, test-rewrite]
status: complete
requires:
  - phase: 28-21
    provides: anti-rug module tests on the real path (detectorEvaluator, exitTrigger, lpBaseline, detectorRegistry)
  - phase: 28-19
    provides: test/realpath/wiring/inProcessBoot.ts (whole-bot boot in process)
provides:
  - test/realpath/modules/infra/provider.test.ts (real getProvider over the harness transport)
  - test/realpath/modules/infra/wsReconnect.test.ts (owner provider, delay function, DEX reconnect and backfill)
  - test/realpath/modules/anti-rug/wsReconnectBackfill.test.ts (heartbeat, reconnect, chunked backfill, refused attempts, fail-closed gap)
  - test/realpath/modules/anti-rug/multiSignalEnd2End.test.ts (exit that throws, real partial-sell and full-close paths)
  - test/realpath/wiring/botWiring.test.ts (second-dex resume on a whole-bot boot; snipe arming)
  - FakeNode.withholdPongs in test/realpath/harness/chain.ts
affects: [28-34 wave gate, 28-43 test lint]
tech-stack:
  added: []
  patterns:
    - "A hung peer on the harness transport: FakeNode.withholdPongs(true) keeps the socket OPEN and answers no ping"
    - "The owner's backfill needs one live block before a drop (node.mine and wait for owner.lastLiveBlock)"
key-files:
  created:
    - test/realpath/modules/infra/provider.test.ts
    - test/realpath/modules/infra/wsReconnect.test.ts
    - test/realpath/modules/anti-rug/wsReconnectBackfill.test.ts
    - test/realpath/modules/anti-rug/multiSignalEnd2End.test.ts
    - test/realpath/wiring/botWiring.test.ts
  modified:
    - test/realpath/harness/chain.ts
    - test/unit/helpers.smoke.test.ts
    - test/realpath/modules/submission/mevStrategies.test.ts
    - test/realpath/modules/submission/txManager.test.ts
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/audit/findings/AUD-TESTI-002.json
    - .planning/audit/findings/AUD-TESTI-004.json
    - .planning/audit/findings/AUD-TESTI-005.json
    - .planning/audit/findings/AUD-TESTI-006.json
    - .planning/audit/findings/AUD-TESTI-013.json
  deleted:
    - test/unit/provider.test.ts
    - test/integration/wsReconnect.test.ts
    - test/integration/anti-rug/wsReconnectBackfill.test.ts
    - test/integration/anti-rug/multiSignalEnd2End.test.ts
    - test/integration/anti-rug/botWiring.test.ts
    - test/helpers/mockProvider.ts
decisions:
  - "botWiring Tests 22-26 were mocked call-order checks since 23-18, not source text: each is logged as rewritten or covered by a named real-path test instead of deleted as source text"
  - "AUD-TESTI-005's exit-returns-false, exit-pending and one-dispatch-per-rug cases already exist on the real path (triage/AUD-ANTIRUG-004, -003); the rewrite adds only the exit that throws plus the real partial-sell and full-close paths, with no duplicates"
  - "After a full close the chain's rug-log subscription stays open with no position (src/anti-rug/registry.ts unregisterAntiRugPosition, by design); the full-close case asserts the registry and that a later rug is not evaluated"
metrics:
  duration: 30min
  completed: 2026-12-22
estimate:
  tokens: 115000
  tasks: 3
actuals:
  tokens: 83000
  tasks: 3
  commits: 4
plan_head_before: 6640b46c45a7dcf306422163b80b7ce7afc82418
plan_head_after: 6228371034b67b77b334d9f6d357f7434bd5ec58
---

# Phase 28 Plan 22: Anti-rug wiring, WebSocket reconnect and provider on the real path Summary

The five files (45 cases) now run the real provider factory, the chain WebSocket owner, the anti-rug pipeline and a whole-bot boot over the harness transport. They cover a refused, dropped or hung connection with exactly one reconnect, chunked and fail-closed backfills, an exit that throws, and a second-DEX position resumed on its own DEX. test/helpers/mockProvider.ts is gone, and AUD-TESTI-002, -004, -005, -006 and -013 are closed.

## Tasks

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | b8ea6512 | test/unit/provider.test.ts → test/realpath/modules/infra/provider.test.ts (8 cases, 1:1) |
| 2 | 21a358c8 | wsReconnect → modules/infra/wsReconnect.test.ts (7); wsReconnectBackfill → modules/anti-rug/ (4); multiSignalEnd2End → modules/anti-rug/ (3); harness `withholdPongs`. Fixes AUD-TESTI-004, -013, -005 |
| 3 | ef557605 | botWiring → test/realpath/wiring/botWiring.test.ts (4); mockProvider.ts and its 2 smoke cases deleted. Fixes AUD-TESTI-002, -006 |
| close | 62283710 | Five findings set to fixed (phase 28); `check.ts --stage triage` PASS |

Tracer gate: Task 1's verify (typecheck, fake-ban gate, the new file, ESLint, old file gone) passed before expansion.

## Case accounting (45 old cases)

- provider (8): all rewritten.
- wsReconnect (9): 3 getWsProvider cases and 3 wsReconnectDelayMs cases rewritten (the delay cases already called the owner's real function and are kept as they were). The 3 disconnect cases are deleted because they tested only the mock provider; the new DEX reconnect case (AUD-TESTI-013) replaces them.
- wsReconnectBackfill (9): Tests 21, 22, 27 and 24 are rewritten, Tests 23 and 29 merged, and Tests 25, 26 and 28 covered (AUD-ANTIRUG-005, -018, -008).
- multiSignalEnd2End (9): Tests 22 and 23 are rewritten on the real partial-sell and stop-loss paths. Tests 15-21 are covered (exitTrigger, detectorEvaluator, scheduleConfirmBlocksGate, dispatchAntiRugExit). The watchdog-abort case is new.
- botWiring (10): Tests 22, 24, 25 and 27 are rewritten, Tests 28 and 29 merged into 27, and Tests 23, 26, 30 and 31 covered (ordering/boot.test.ts, AUD-ANTIRUG-008, AUD-ANTIRUG-027, wiring/exitFailedHeldResume.test.ts).
- helpers.smoke (unit): 2 cases deleted because they tested a deleted helper.

Tally after this plan: unit 1102, integration 217, realpath 1447. 28-PRUNE-LIST.md has one row per deleted, merged or covered case. PENDING map: 96 → 91 entries.

## Listener-count assertions (AC-6)

| Old (wsReconnectBackfill Test 21) | Rewritten (modules/anti-rug/wsReconnectBackfill.test.ts › heartbeat case) |
|---|---|
| `wsProvider.websocket.listenerCount('pong') > 0` | `socket.listenerCount('pong') > 0` on the owner's live harness socket before the hang, and `fresh.listenerCount('pong') > 0` on the socket of the one reconnect |
| `wsProvider.websocket.listenerCount('close') > 0` | `socket.listenerCount('close') > 0` before, and `fresh.listenerCount('close') > 0` after the reconnect |

## Deviations from Plan

1. **[Rule 1 - plan text vs code] botWiring Tests 22-26 were not "source text".** The plan said to delete them with the reason "source text". Plan 23-18 had already turned them into mocked call-order checks, so each one is now rewritten (22's failed-read arming, 24, 25 V3) or covered by a named real-path test (23, 26). The PRUNE-LIST note explains why.
2. **AUD-TESTI-005 cases not duplicated.** The exit that returns false (AUD-ANTIRUG-004 › failed-escape-not-retried), the pending exit (AUD-ANTIRUG-003 › breaker-counts-dispatches-not-rugs) and one dispatch for a rug made of several logs (AUD-ANTIRUG-003 › split-removal-logs-dispatch-twice) were already proven on the real path. They are cited in the new file's header, its FAKES row and the finding's note. Only the exit that throws was missing, and it is added.
3. **[Rule 3] Harness addition.** `FakeNode.withholdPongs` (test/realpath/harness/chain.ts) models a peer that stops answering pings, which the heartbeat case needs. It is not a gate or checker script and has no self-test. The pre-existing ESLint and index-access problems in chain.ts are unchanged (50 before and after), and none are on the new lines.
4. **[Rule 3] test/unit/helpers.smoke.test.ts.** The ESLint run on this changed file reported 6 pre-existing `any` problems in the createTestDb case. They are fixed with typed row shapes and `must`, and the assertions are unchanged.
5. **Comments.** Comments in test/realpath/modules/submission/mevStrategies.test.ts and txManager.test.ts (from 28-20) no longer name the deleted helper, so `git grep -n mockProvider -- test` prints nothing.
6. **Full-close case scope.** My first draft also required the pair's node subscription to go away after a close. src/anti-rug/registry.ts leaves it running with no position by design, and the old test never asserted it, so the case now asserts the registry and that a later rug on the pair is not evaluated or dispatched.
7. **set-triage.** `--test-id` takes a finding ID. The first attempt passed paths and was refused before anything was written, so the closures carry the test path in `--note`.

## Deferred Issues

- src/infra/providers/index.ts:89 comment still says "only test/unit/provider.test.ts reaches it" (the legacy no-argument getProvider path). The file is now test/realpath/modules/infra/provider.test.ts. src/ is unchanged by this plan, so it is left for a src-touching plan.

## Findings

- Closed: AUD-TESTI-002 (ef557605), AUD-TESTI-004 (21a358c8), AUD-TESTI-005 (21a358c8), AUD-TESTI-006 (ef557605), AUD-TESTI-013 (21a358c8).
- Registered: none. Every rewritten test passed on the real code. The two first-run failures were test-setup errors: the owner needs one live block before a drop to backfill, and the escape retries only on new blocks, so the test drives with `driveFor`.

## Checks run

- Per task: each new or rewritten test file run once, plus a re-run of only the cases that changed after a failure. `npm run typecheck` PASS. `npm run check:realpath-mocks` 0 violations, 0 stale entries. ESLint (no-unnecessary-condition off) clean on every new or rewritten file. `tsc --noUncheckedIndexedAccess` showed 0 errors in test/realpath/{wiring,modules/infra,modules/anti-rug}.
- `node .planning/audit/tools/check.ts --stage triage`: RESULT PASS fail=0.
- No full suite was run; the 28-34 wave gate owns that.

## Known Stubs

None.

## Self-Check: PASSED
