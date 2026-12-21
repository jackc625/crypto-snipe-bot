---
phase: 27-domain-restructure-runtime-seams
plan: 21
subsystem: runtime-loops
tags: [timers, in-flight-guard, od-80, aud-api-012, dashboard-broadcast, typescript-ast, vitest]
status: complete

requires:
  - phase: 27-20
    provides: "src/infra/timers.ts registry (every, once, clear), test/unit/timerBan.test.ts (AC-40)"
provides:
  - "src/app/periodicChecks.ts: the MEV health and mid-run wallet loops, guarded (D-33 skip rule)"
  - "WebSocket health check guarded per socket generation (D-18)"
  - "AC-36 async-interval ban in test/unit/timerBan.test.ts (type-aware, Pitfall 16)"
  - "ExitStateData.lastQuote + lastExitQuote(tradeId) on the exit surface; broadcast reuses fresh exit prices (D-22)"
  - "AUD-API-012 recorded fixed (Phase 27 closure record)"
affects: [27-22 W3 gate, 27-27/27-28 break-ups (wsOwner.ts, pollStrategy.ts over 400 lines)]

actuals:
  tokens: 23851
  tasks: 3
  commits: 17
plan_head_before: 97835e098de096396b8b4dd1b5a5f18c28154361
plan_head_after: 826f8e8ce8e45398de08a2239d5a76ea80d8c07d

tech-stack:
  added: []
  patterns:
    - "D-33 skip rule at every repeating async loop: early return on the flag (debug log, dotted op), flag set, try/finally clearing it"
    - "Type-aware ban (ts.createProgram over src/) that follows inline, named, factory and sync-starts-Promise callbacks"

key-files:
  created:
    - src/app/periodicChecks.ts
    - test/unit/app/periodicChecks.test.ts
    - test/unit/api/broadcastQuotes.test.ts
  modified:
    - src/app/orchestrator.ts
    - src/infra/providers/wsOwner.ts
    - src/api/server.ts
    - src/api/helpers/positions.ts
    - src/exit/strategyMath.ts
    - src/exit/pollStrategy.ts
    - src/exit/liveState.ts
    - src/exit/exitEngine.ts
    - test/unit/timerBan.test.ts
    - test/integration/api/wsPush.test.ts
    - test/realpath/exitPricing.test.ts
    - test/realpath/recordingsScan.ts
    - test/realpath/recordingsGuard.test.ts
    - test/realpath/triage/AUD-TX-019.test.ts
    - test/realpath/triage/fixtures/AUD-DB-001-limits.ts
    - .planning/audit/findings/AUD-API-012.json

key-decisions:
  - "A6 checked per await: the MEV check's strategy.healthCheck() gets a new RPC_TIMEOUT_MS bound (withTimeout; bloXroute's is an axios socket-idle timeout and the interface has no bound); the wallet getBalance and the WS head read already have the HTTP provider's wall-clock RPC_TIMEOUT_MS transport bound (buildHttpProvider, boundedGetUrl), so no new bound; alerts keep the notifier's RPC_TIMEOUT_MS axios timeout"
  - "The WS health check's in-flight flag lives in the loop of one socket generation, so a replaced socket's check still in flight never blocks the new socket's loop"
  - "D-22 reuse is the broadcast's option only (buildPositionsWithLivePrices(contexts, { reuseExitQuotes: true })); GET /api/positions quotes every position exactly as before, as test/realpath/exitPricing.test.ts pins"
  - "lastQuote carries the decimals the poll used ({ pricePerToken, decimals, at }), because the probe price is per whole token and the held amount is raw units"
  - "The read lives on src/exit/exitEngine.ts (the exit surface rule M11 lets api import); src/exit/index.ts does not exist"
  - "The AC-36 ban was committed failing on exactly one loop (the broadcast), as the test-first commit of the Task 3 guard"

patterns-established:
  - "Repeating async loop: wrap the tick in the D-33 guard; bound each await (RPC_TIMEOUT_MS or an existing provider/notifier bound, named at the call site)"

requirements-completed: [QUAL-05]

coverage:
  - id: D1
    description: "MEV health, mid-run wallet and WebSocket health loops skip a tick while in flight (debug op), flag cleared in finally, a rejecting tick never sticks, a never-answering call ends at RPC_TIMEOUT_MS and the next tick runs (AC-33 to AC-35, NAC-9)"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/app/periodicChecks.test.ts (8 cases)"
        status: pass
      - kind: integration
        ref: "test/integration/midRunWalletCheck.test.ts, test/integration/wsReconnect.test.ts"
        status: pass
      - kind: other
        ref: "test/realpath/wsOwner.test.ts, test/realpath/ordering, test/realpath/scenarios"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-36: no repeating async loop in src/ without an in-flight guard; the ban follows () => void asyncFn(), named references and factories (Pitfall 16)"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/timerBan.test.ts#AC-36"
        status: pass
    human_judgment: false
  - id: D3
    description: "AUD-API-012: the broadcast is guarded, reuses fresh exit probe prices with no RPC, bounds other quotes, sends a timed-out quote as the failed quote, message shape and order unchanged (AC-37, AC-38)"
    requirement: QUAL-05
    verification:
      - kind: unit
        ref: "test/unit/api/broadcastQuotes.test.ts (4 cases), test/unit/positionsHelper.test.ts"
        status: pass
      - kind: integration
        ref: "test/integration/api/wsPush.test.ts"
        status: pass
      - kind: other
        ref: "test/realpath/exitPricing.test.ts#the exit poll keeps its probe price in memory"
        status: pass
    human_judgment: false
  - id: D4
    description: "The two 27-20 real-path reds green again with nothing weakened"
    verification:
      - kind: other
        ref: "test/realpath/recordingsGuard.test.ts (14), test/realpath/triage/AUD-TX-019.test.ts + AUD-DB-001/003/014, AUD-EXIT-016 (15)"
        status: pass
    human_judgment: false

duration: 91min
completed: 2026-12-17
---

# Phase 27 Plan 21: Repeating Loops Skip While In Flight, Bounded Awaits, AUD-API-012 Summary

**Four repeating async loops (MEV health, mid-run wallet, WebSocket health, dashboard broadcast) now drop a tick while their previous tick runs, logged at debug. Every await in them has a wall-clock bound. A type-aware AC-36 rule in the timer ban fails any new unguarded async interval. The dashboard broadcast values a position at the exit poll's in-memory probe price while that price is fresh, and bounds every other quote, which closes AUD-API-012.**

## Performance

- **Duration:** about 91 min (2026-12-17T10:37Z to 12:08Z)
- **Tasks:** 3 of 3, plus the 2 red-test fixes done first (3 commits: one test had a second, separate cause)
- **Files:** 20 (3 created)
- **Commits:** 16 before this SUMMARY (measured from `97835e09`); 17 with it

## Red tests fixed first (no assertion weakened, no src/ problem hidden)

| Test | Commit | Fix |
|------|--------|-----|
| recordingsGuard, cases 1 and 2 (16 findings `URL host ,`) | `7ec0da19` | `URL_RUN` skips a `scheme://` followed only by sentence punctuation up to whitespace or the end (the refusal "expected a ws://, wss://, http:// or https:// URL" prints no URL; NAC-8 holds). Anything else after `://` is still checked under the unchanged rules. One bad case was added to the existing table: a real host after a scheme mention is still flagged. Refusal text and recordings unchanged (D-06). |
| recordingsGuard, case 3 ("each listed public host appears in src/") | `276f0e6a` | **Different cause from the one recorded**: 27-17's `6fa08d5c` removed the dead `honeypotCheckURL`, which was the last src/ literal of `api.honeypot.is`. The host is dropped from `PUBLIC_HOSTS` (stricter; no recording holds such a URL). The two test uses moved to `api.gopluslabs.io`. 14/14. |
| AUD-TX-019, cross-key boot case | `0a6aada8` | The AUD-DB-001 fixture exports `bootRefusal` (the same throwing exit spy and refusal check as `reloadAndCheck`, which now takes a list of keys). `bootWith` counts the exit only as the validation's refusal that names both keys. Any other failure or exit is rethrown, which is stricter than before (it used to return any failure's message). 15/15 with the fixture's other users. |

deferred-items.md entries marked resolved (`e6aa05b9`).

One-time strictness check of the guard (scratchpad script over `scanRecordingText`):

```
refusal-only -> []
real-public-non-loopback -> ["... URL host mainnet.example-rpc.io is neither loopback nor a public host src/ names"]
comma-host -> ["... URL host ,evil.example.com is neither loopback nor a public host src/ names"]
loopback -> []
loopback-userinfo -> ["... a URL with a user name or password", "... URL on 127.0.0.1 carries a username or password"]
```

## Every repeating loop in src/ (AC-36), as the ban reads it

| File:line | Name | Interval | Callback form | Guard |
|-----------|------|----------|---------------|-------|
| src/anti-rug/httpPoll.ts:99 | antirug.http-poll | HTTP_POLL_INTERVAL_MS | inline async | `tickRunning` (existing) |
| src/api/init.ts:37 | api.session-sweep | 1 h | inline sync | none needed (starts no Promise) |
| src/api/server.ts:195 | api.positions-broadcast | 5 s | inline async | `broadcasting` (**new**, `6a94a8a9`) |
| src/app/boot.ts:118 | antirug.dry-run-outcomes | DRY_RUN_OUTCOME_INTERVAL_MS | named sync, starts `recordDryRunOutcomes` | `running` (existing) |
| src/app/periodicChecks.ts:63 | mev.health-check | 5 min | factory `mevHealthTick` | `inFlight` (**new**, `be280cad`) |
| src/app/periodicChecks.ts:125 | wallet.mid-run-check | MID_RUN_CHECK_INTERVAL_SEC | factory `midRunWalletTick` | `inFlight` (**new**, `b5829cb4`) |
| src/detection/httpPolling.ts:242 | dex.http-poll | 2 s | `() => void tick(gen)` | `polling` (existing) |
| src/exit/monitor.ts:170, :278 | exit.poll | exitConfig.pollIntervalMs | factory `pollTick` | `inFlight` (existing, D-33) |
| src/infra/providers/wsOwner.ts:789 | ws.heartbeat | 30 s | inline sync, starts `this.#retryOwed` | `this.#retryingOwed` (existing) |
| src/infra/providers/wsOwner.ts:825 | ws.stale-check | max(3 x block time, 30 s) | inline async | `checking` per generation (**new**, `3a4dbf19`) |
| src/infra/timers.ts:97 | (registry `setInterval`) | caller's | opaque `() => unknown` | none needed (type returns no Promise) |

## Each await in the guarded ticks and its bound (NAC-9, RESEARCH A6)

| Tick | Await | Bound |
|------|-------|-------|
| MEV health | `createMevStrategy` | synchronous |
| MEV health | `strategy.healthCheck()` | **added**: `withTimeout(..., RPC_TIMEOUT_MS, 'MEV health check')`. Flashbots and passthrough do no I/O; bloXroute's axios `timeout: 5000` is a socket-idle timeout, and the interface carries no bound. A timeout is escalated as a failed check, like any other failure. |
| MEV health | `sendCtxAlert` | existing: the notifier's RPC_TIMEOUT_MS axios timeout per Telegram request (AUD-EXIT-021), at most 2 requests |
| Mid-run wallet | `checkWalletBalance` → `ctx.httpProvider.getBalance` | existing: `buildHttpProvider` bounds every request by RPC_TIMEOUT_MS of wall-clock time (`boundedGetUrl`). A timeout fails the check closed, as any failed read does today (the bot pauses, once). |
| Mid-run wallet | `sendCtxAlert` | existing notifier bound; the pause read/write, WAL checkpoint and broadcast are synchronous |
| WS health | `this.#readHead()` = `httpProvider.getBlockNumber()` | existing: the same provider transport bound; a timeout logs `ws.health.check-failed` as today |
| Broadcast | `buildPositionsWithLivePrices` → `queryPrice` | **added** (D-22): `withTimeout(..., RPC_TIMEOUT_MS, 'dashboard.quote')` on every quote not served by a fresh exit price |

No bound was added on a money-path await (the exit poll, settle, MEV reconcile and anti-rug awaits are untouched; the poll gained one in-memory write).

## Behavior commits, their citations, and recordings

| Commit | Cites | Recordings changed |
|--------|-------|--------------------|
| `be280cad` MEV health loop skips while in flight | OD-80 | none (scenarios + ordering green) |
| `b5829cb4` mid-run wallet loop skips while in flight | OD-80 | none |
| `3a4dbf19` WebSocket health check skips while in flight | OD-80, D-18 | none (wsOwner, ordering, scenarios green) |
| `6a94a8a9` dashboard broadcast reuses fresh exit prices and bounds other quotes | AUD-API-012, OD-80; `Fixes: AUD-API-012` | none (scenarios, ordering, exitPricing green; the env recordings hold settings, and no setting was added) |

check:commits: RESULT PASS after every commit. Closure record `826f8e8c` (set-triage --phase 27, fix commit `6a94a8a9`); `check.ts --stage triage`: RESULT PASS fail=0.

## Task Commits

1. **Task 1 (tracer): MEV health loop.** `a3c990f4` (refactor: move to periodicChecks.ts, no behavior change), `d9b4dbe2` (test, failing), `be280cad` (behavior). Tracer gate: the automated verify was re-run and passed (periodicChecks, ordering, check:commits), so the expansion went ahead.
2. **Task 2: wallet and WS loops; AC-36 ban.** `412ec0c5` (refactor: wallet move), `65b72722` (test, failing), `8959a3c7` (test: typecheck fix in the fake socket), `b5829cb4` and `3a4dbf19` (behavior), `34adc409` (test: AC-36 ban).
3. **Task 3: AUD-API-012.** `c574ca94` (test, failing), `6a94a8a9` (behavior, Fixes: AUD-API-012), `826f8e8c` (closure record).

## TDD record (RED evidence under .gsd/tdd-evidence/27-21/, classifier RED_EVIDENCE_OK for each)

- MEV: the overlap case fails because the second tick checks again (2 calls). The NAC-9 case fails because the check has no bound, so no escalation happens. The rejection case passes before the fix; it pins that a rejected check never sticks the guard.
- Wallet and WS: each overlap case fails because the second tick reads again. The NAC-9 cases pass before the fix: they run the real check and the real `buildHttpProvider` provider over a transport that never answers, so they pin the existing transport bound (A6).
- Ban: fails on exactly `src/api/server.ts:190 api.positions-broadcast`, which is the RED for the Task 3 guard.
- Broadcast: the unit test fails twice: on reuse (it quotes instead) and on the timeout (the build never settles). wsPush fails twice: the overlapping tick builds again, and the interval is called without the option. Real path (exitPricing): `lastQuote` is undefined.
- Semantic note: each RED ran its target and failed on the planned assertion. Console lines from the rails banner and from pino were kept in separate files. Where TAP wrote a multi-line value as invalid YAML, the run was repeated with the JUnit reporter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The third recordingsGuard red had a different cause from the one recorded**
- **Found during:** red-test fixes (before Task 1)
- **Issue:** `api.honeypot.is` was in `PUBLIC_HOSTS`, but src/ no longer names it, because 27-17 removed the dead legacy field that held it.
- **Fix:** drop the host from the list (stricter) and move the two test uses to `api.gopluslabs.io`.
- **Committed in:** `276f0e6a`

**2. [Rule 3 - Blocking] The ban could not be green at the end of Task 2**
- **Issue:** the broadcast is guarded only in Task 3, so the AC-36 rule fails on that one loop until then.
- **Fix:** the ban was committed as that guard's failing test (`34adc409`), the same test-first pattern as the other loops. It turned green at `6a94a8a9`.

**3. [Rule 2 - Scope] D-22 reuse limited to the broadcast**
- **Issue:** the helper is shared with GET `/api/positions`, and test/realpath/exitPricing pins that route's exact held-amount quote. D-22 and AC-37 rule the broadcast only.
- **Fix:** an option (`reuseExitQuotes`) that only the broadcast passes. GET is unchanged and gets no new bound (its quotes keep the provider's transport bound).

**4. [Plan text] `src/exit/index.ts` does not exist**
- The read is exported from `src/exit/exitEngine.ts`, the exit surface the dependency matrix lets api import (rule M11). check:deps reports 0 violations.

**5. [Plan text] lastQuote shape**
- `{ pricePerToken, decimals, at }`. The decimals were added because the probe price is per whole token and the held amount is in raw units.

**6. [Rule 1 - Test] Typecheck fix in my own test**
- The fake socket's parameter property broke `erasableSyntaxOnly` (TS1294). Fixed in `8959a3c7`.

**Total deviations:** 6, none capital-relevant. **Impact:** no scope added; every behavior change sits in an OD-80 or AUD-API-012 commit.

## Issues Encountered

- The broadcast's no-client check moved inside the guarded `try` because the D-33 shape needs the flag check first. It is the same early return. A throw from `getClientCount` (a size read) would now be logged instead of being an unhandled rejection.
- ESLint (report-only, lint-report against the Phase 26 baseline) still reports the `any` cast and the template findings on the wallet tick's lines. These are the moved lines' existing findings, kept verbatim in the move.
- File sizes: `src/infra/providers/wsOwner.ts` went from 926 to 946 lines and `src/exit/pollStrategy.ts` from 402 to 405. Both were already over 400; their break-ups belong to 27-27/27-28.
- Graded findings: none new. No capital-safety issue found.

## User Setup Required

None.

## Next Phase Readiness

27-22 (the W3 gate) can run. Every repeating loop in src/ is guarded and pinned by AC-36. AUD-API-012 is closed. The deferred list has no open 27-20 entries.

## Self-Check: PASSED

- Created files present: src/app/periodicChecks.ts, test/unit/app/periodicChecks.test.ts, test/unit/api/broadcastQuotes.test.ts.
- All 16 commits from `7ec0da19` to `826f8e8c` are in HEAD's history (git rev-list 97835e09..HEAD = 16).
- End checks: format:check, knip, domainLayout + timerBan (9/9), check:smoke (43/43), check:census (0 problems), check:commits PASS, check.ts --stage triage PASS, check:deps 0 violations, both typechecks clean.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
