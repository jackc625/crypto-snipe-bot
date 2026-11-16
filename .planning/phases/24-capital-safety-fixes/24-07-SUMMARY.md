---
phase: 24-capital-safety-fixes
plan: 07
subsystem: anti-rug / WebSocket
tags: [websocket, ethers, ws, anti-rug, reconnect, health, D-38, D-44, D-52, D-62, D-63]
status: complete

requires:
  - phase: 24-06
    provides: "boot order with stop checks, D-01 unhandledRejection backstop (090b5bb), listener-restore pattern for in-process boots"
provides:
  - "ChainWsOwner (src/utils/provider.ts): one per chain; the only WebSocket creator (error listener before the first event), one reconnect loop (1 s doubling to 60 s, jitter), opening deadline RPC_TIMEOUT_MS, serialized change queue, generations, subscribers (dex / antirug) with active/paused/unregistered states, register/unregister/pause/resume/destroy, newHeads health check, 30 s heartbeat that pings only an OPEN socket, backfill [last live + 1, head]"
  - "ctx.wsProvider is a read-only getter for the owner's current provider (createChainContext `get wsProvider()`), ctx.wsOwner"
  - "getLogsChunked (src/utils/logRange.ts) used by the DEX reconnect backfill (and by 24-11/24-19 next)"
  - "truthful anti-rug health: src/anti-rug/health.ts states, GET /health `antiRug`, chain_ws_health_change state, tile with three states"
  - "D-63: process-level uncaughtException backstop beside the D-01 rejection backstop (cf29817)"
  - "AUD-ANTIRUG-002, -026, -001, AUD-BUY-008, AUD-ANTIRUG-008, -025 fixed with valid R2 proofs; AC-42 reconnect cases"
affects: [24-08, 24-11, 24-13, 24-18, 24-19, 29]

actuals:
  tokens: 112597
  tasks: 5
  commits: 21
plan_head_before: 2ef6c2febe052e2b69c55ad9d291097c7bcfe4d0
plan_head_after: ea7a564c246c7c0f04fb48aa46db9366ba9190c5

tech-stack:
  added: []
  patterns:
    - "single WebSocket owner per chain with subscribers; consumers never cache ctx.wsProvider"
    - "owner changes serialized in one promise queue; attaches generation-tagged; opening waits and backfills run outside the queue"
    - "the owner's own newHeads subscription is registered with SocketProvider._register (rejection handled; survives removeAllListeners)"
    - "stale stream = no block for max(3 x block time, 30 s) AND the HTTP head moved past the last live block"
    - "health/alert duties driven by lifecycle events, alerts never awaited (D-33)"

key-files:
  created:
    - src/utils/logRange.ts
    - src/anti-rug/health.ts
    - test/unit/logRange.test.ts
    - test/realpath/wsOwner.test.ts
    - test/realpath/triage/AUD-ANTIRUG-008.test.ts
    - test/realpath/triage/AUD-ANTIRUG-026.test.ts
    - .planning/audit/findings/AUD-ANTIRUG-026.json
    - .planning/audit/findings/AUD-TESTI-032.json
    - .planning/audit/reviews/HEARTBEAT-REVIEW-01.json
  modified:
    - src/utils/provider.ts
    - src/chainRegistry.ts
    - src/bot.ts
    - src/anti-rug/detector.ts
    - src/anti-rug/allowlist.ts
    - src/api/routes/health.ts
    - src/api/routes/chains.ts
    - src/config.ts
    - .env.example
    - test/.env.test
    - dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx
    - dashboard/src/types/api.ts
    - test/integration/anti-rug/wsReconnectBackfill.test.ts
    - test/unit/chainRestart.test.ts
    - test/realpath/ordering/boot.test.ts
    - test/realpath/triage/fixtures/AUD-API-002-restart.ts
    - test/realpath/harness/chain.ts

key-decisions:
  - "D-62 (operator): AUD-ANTIRUG-026 owned and fixed by 24-07 in its own commit (OD-11, D-38, wave A); the WebSocket owner keeps the rule that the heartbeat pings only an open socket"
  - "D-63 (operator, amends D-01): the process-level net covers uncaughtException too, with the same once-only shutdown state, UNMONITORED alert with npm start, controlled shutdown and coverage window (containment commit cf29817, pinned proof)"
  - "24-07: the owner's health check reads a raw newHeads subscription (SocketProvider._register): an ethers 'block' listener's queued eth_subscribe rejected unhandled when a provider was destroyed before ethers drained it, and Stop's removeAllListeners would have removed it"
  - "24-07: a stream is stale only when no block came for max(3 x block time, 30 s) AND the HTTP head moved past the last live block, so a quiet chain (or Arbitrum's 250 ms block time) never triggers reconnect storms"
  - "24-07: the DEX reconnect backfill refuses a window longer than the chain's maxBackfillBlocks with an alert (dex.backfill.gap-too-large), so an old launch is never bought late"
  - "24-07: an allowlist entry the background re-check finds without code is dropped from the in-memory allowlist (it can never suppress an exit) and alerted; a start still refuses it"
  - "24-07: shutdown destroys the chain's WebSocket owner, so the closing socket starts no reconnect"

patterns-established:
  - "Subscriber registration replaces by name (the dashboard Start re-registers its DEX listeners in place)"
  - "24-18's Stop/Start use owner.pause('dex') / owner.resume('dex')"

requirements-completed: [CAP-13, CAP-05, CAP-17]

coverage:
  - id: D1
    description: "A refused WebSocket connect or reconnect no longer kills the bot; every WebSocket is built by the owner's creator with an error listener (AUD-ANTIRUG-002)"
    requirement: CAP-13
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-ANTIRUG-002.test.ts (4 claims, railed child processes; proof provedAt 001958b)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The anti-rug heartbeat never pings a socket that is not open, so a stalled handshake cannot throw out of its timer (AUD-ANTIRUG-026, D-62)"
    requirement: CAP-13
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-ANTIRUG-026.test.ts#heartbeat-pings-connecting-socket (proof provedAt 00f8dbb)"
        status: pass
    human_judgment: false
  - id: D3
    description: "An uncaught exception alerts UNMONITORED and runs the one controlled shutdown (D-63)"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/globalRejection.test.ts (4 uncaught-exception cases in a railed child boot; pinned proof pinned-cf29817.json)"
        status: pass
    human_judgment: false
  - id: D4
    description: "One WebSocket owner per chain: one reconnect loop, replaced providers destroyed, DEX and anti-rug re-attached once after each reconnect, lifecycle concurrency and opening deadline (AUD-ANTIRUG-001, AUD-BUY-008)"
    requirement: CAP-13
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-ANTIRUG-001.test.ts (4 claims), test/realpath/triage/AUD-BUY-008.test.ts, test/realpath/wsOwner.test.ts cases (1)-(5) (proofs provedAt 3fea111)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Anti-rug health is truthful, the reconnect alerts fire, an allowlist RPC failure keeps the chain monitored with alert and re-check, a skipped registration alerts (AUD-ANTIRUG-008, D-44)"
    requirement: CAP-13
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-ANTIRUG-008.test.ts (4 claims; proof provedAt 150873f, both commits reversed)"
        status: pass
    human_judgment: false
  - id: D6
    description: "The dashboard Anti-Rug Monitor tile shows connected / Armed, no positions / not connected"
    verification:
      - kind: other
        ref: "node node_modules/typescript/bin/tsc --noEmit -p dashboard/tsconfig.json; test/unit/dashboard/anti-rug/displayComponents.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tile's visual rendering of the new states is not asserted by any test; a human should look at it in the dashboard at verify-work."
  - id: D7
    description: "A boot that resumes an open position keeps its anti-rug subscription (AUD-ANTIRUG-025) and five forced reconnects keep every position armed with no leak (AC-42 reconnect half)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-ANTIRUG-025.test.ts (proof provedAt 89cb72d); test/realpath/wsOwner.test.ts AC-42 a/b; test/realpath/ordering/boot.test.ts"
        status: pass
    human_judgment: false

duration: 7h 52m (wall clock, three agents, 2026-11-16T06:37:05Z to 14:29:36Z, operator decision wait included)
completed: 2026-11-16
---

# Phase 24 Plan 07: WebSocket owner Summary

**One `ChainWsOwner` per chain now builds (error listener first), reconnects (one backoff loop with a 15 s opening deadline), health-checks (newHeads + HTTP head, 30 s heartbeat that pings only an open socket) and destroys the WebSocket, with the DEX listeners and anti-rug as generation-tagged subscribers in one serialized queue; anti-rug health says "connected" only when the held positions really have a live rug-log subscription; six WebSocket findings (AUD-ANTIRUG-002, -026, -001, -008, -025, AUD-BUY-008) are fixed with valid R2 proofs, and uncaught exceptions now get the same UNMONITORED alert and controlled shutdown as rejections (D-63).**

## Performance

- **Duration:** 7h 52m wall clock over three executor agents (first 06:37-07:2x, second ~11:50-12:45, third 12:50-14:30 UTC), including the operator's ruling on AUD-ANTIRUG-026
- **Started:** 2026-11-16T06:37:05Z
- **Completed:** 2026-11-16T14:29:36Z
- **Tasks:** 5 of 5 (plus the two ruled additions: the AUD-ANTIRUG-026 fix and the D-63 net)
- **Files modified:** 59 (38 outside .planning)
- **Commits:** 21 (measured: `git rev-list --count 2ef6c2f..ea7a564`)

## Accomplishments

- AUD-ANTIRUG-002 (S1): every WebSocket provider in src/ is built by one creator that attaches an `'error'` listener before the socket can emit; a refused connect or reconnect no longer kills the process (passes with no process handler installed, AC-19).
- AUD-ANTIRUG-026 (S1, new, D-62): the heartbeat pings, and judges liveness, only an OPEN socket and catches its own tick, so a stalled reconnect handshake cannot throw out of its timer.
- D-63: an `uncaughtException` gets the D-01 treatment (one UNMONITORED alert with `npm start`, the one-time controlled shutdown, same window), proven in a railed child boot.
- AUD-ANTIRUG-001 / AUD-BUY-008 (S1): one owner per chain; the three reconnect loops and every `ctx.wsProvider` write are gone; after a drop there is one live provider with the DEX factory subscriptions and the rug-log subscription re-sent once, replaced providers are destroyed, and the dashboard Start no longer stacks a second loop per DEX. The "11 close listeners" MaxListenersExceededWarning of hand-off 1 is gone from every run.
- AUD-ANTIRUG-008 (S2, two consecutive commits): the `[WS RECONNECT FAILED]` and `[WS DISCONNECTED >60s]` alerts fire from real attempt outcomes; health is truthful (`antiRug` on GET /health, the broadcast, the tile); an allowlist RPC failure keeps the chain monitored with the merged list, alerts once and re-checks in the background (30 s doubling to 10 min); a skipped registration alerts naming token and chain.
- AUD-ANTIRUG-025 (S1): a resume boot keeps its rug-log subscription (re-arm through the owner's queue, a live filter not re-armed, `off()` awaited before `on()`). With AUD-BUY-001 still open (24-13), the "no deliberate buy" rule stays.
- AC-42 reconnect half: five forced reconnects keep both held positions subscribed on the one live socket at the boot baseline counts; with no position nothing is subscribed and nothing leaks.

## Task Commits

| # | SHA | Type | Step |
|---|-----|------|------|
| 1 | 001958b | behavior | Task 1: owner creator with error listener; Fixes AUD-ANTIRUG-002 (OD-11, D-38, D-01) |
| 2 | dacdeca | docs | R2 proof AUD-ANTIRUG-002 |
| 3 | 12f2569 | refactor | Task 2: getLogsChunked + unit tests (no caller yet) |
| 4 | f231b3f | test | AUD-ANTIRUG-026 registered (S1, D-STOP-THE-LINE) + RED |
| 5 | 6ef9239 | docs | rulings D-62, D-63 (HEARTBEAT-REVIEW-01, 24-CONTEXT "### Rulings mid-phase", population addition) |
| 6 | 00f8dbb | behavior | Fixes AUD-ANTIRUG-026 (OD-11, D-38, D-62) |
| 7 | ef0367d | docs | R2 proof AUD-ANTIRUG-026 |
| 8 | cf29817 | behavior | D-63 uncaught-exception backstop (containment, Pinned-by globalRejection.test.ts) |
| 9 | d29142c | docs | pinned proof pinned-cf29817.json |
| 10 | 42663a6 | test | harness capability FakeNode.refuseSocketOpens (self-tested, section 4) |
| 11 | d0b53e1 | test | Task 3: AUD-ANTIRUG-008 RED, four claims |
| 12 | 3fea111 | behavior | Task 4 commit A: the owner loop; Fixes AUD-ANTIRUG-001, AUD-BUY-008, AUD-ANTIRUG-008 (OD-11, OD-51, OD-52, OD-6, D-38, D-44) |
| 13 | 150873f | behavior | Task 4 commit B: D-44 health/allowlist/registration; Fixes AUD-ANTIRUG-008 (OD-52, D-44) |
| 14 | 64f577f | docs | R2 proof AUD-ANTIRUG-001 |
| 15 | 42267e5 | docs | R2 proof AUD-BUY-008 |
| 16 | 91e915e | docs | R2 proof AUD-ANTIRUG-008 |
| 17 | 89cb72d | behavior | Task 5: Fixes AUD-ANTIRUG-025 (D-52, D-38) |
| 18 | be03727 | docs | R2 proof AUD-ANTIRUG-025 |
| 19 | 15692b1 | test | Task 5: AC-42 reconnect cases |
| 20 | d7e304d | docs | ledger re-audit row for test/.env.test (3fea111) |
| 21 | ea7a564 | docs | register AUD-TESTI-032 (S4) |

AUD-ANTIRUG-008's two fix commits (3fea111, 150873f) are adjacent (D-56, AC-14).

## R2 proofs (each run once, by its author, right after its last fix commit; D-61)

| Finding | Result | provedAt | RED x2 labelled | GREEN x2 |
|---------|--------|----------|-----------------|----------|
| AUD-ANTIRUG-002 | PROOF PASS / VALID | 001958b | all 4 claims | 4/4 |
| AUD-ANTIRUG-026 | PROOF PASS / VALID | 00f8dbb | heartbeat-pings-connecting-socket | 1/1 |
| D-63 net (pinned) | PINNED PROOF PASS / VALID | cf29817 | the 4 uncaught cases (4 of 8 failed) | 8/8 |
| AUD-ANTIRUG-001 | PROOF PASS / VALID | 3fea111 | all 4 (incl. five-reconnects-one-live-provider) | 4/4 |
| AUD-BUY-008 | PROOF PASS / VALID | 3fea111 | restart-stacks-reconnect-loop | 1/1 |
| AUD-ANTIRUG-008 | PROOF PASS / VALID | 150873f (3fea111 + 150873f reversed together) | all 4 | 4/4 |
| AUD-ANTIRUG-025 | PROOF PASS / VALID | 89cb72d | resume-drops-ws-subscription | 1/1 |

Records: `.planning/phases/24-capital-safety-fixes/proofs/wave-A/{AUD-ANTIRUG-002,AUD-ANTIRUG-026,AUD-ANTIRUG-001,AUD-BUY-008,AUD-ANTIRUG-008,AUD-ANTIRUG-025}.json`, `pinned-cf29817.json`.

## RED runs of the plain cases (guard mutations, each applied, run, restored byte for byte, sha256 checked)

wsOwner.test.ts lifecycle-concurrency and opening-deadline cases (they guard mechanisms commit A creates, so they are plain cases, section 3 step 4; against the Task 1 owner they cannot run at all, no register/pause/unregister/deadline, which is not a RED proof):

| Mutation (fix tree) | Fails |
|---|---|
| M-unregister-keeps-subscriber (unregister neither marks nor removes the subscriber) | case (1) only |
| M-reattach-ignores-state (the reconnect re-attaches regardless of state) | case (2) only |
| M-antirug-subscribes-during-reconnect (detector ignores owner.reconnecting) | case (3) only |
| M-destroy-keeps-provider (destroy() does not destroy the current provider) | case (4) only |
| M-no-opening-deadline (the deadline timer returns early) | case (5) only |
| M-owner-reattach-disabled (AC-42 check: #finishAttempt attaches nothing) | AC-42 a and AC-42 b |

## Operator rulings (verbatim; the question, labels and descriptions were the orchestrator's, "(Recommended)" is the orchestrator's recommendation)

- **D-62** — Q: "New S1 AUD-ANTIRUG-026 (the anti-rug heartbeat pings a WebSocket that hasn't finished opening; the throw kills the bot and strands every open position). Who fixes it?" Selected: "Own fix now in 24-07 (Recommended)": "Registers it in Phase 24 (card OD-11, ruling D-38, wave A) and fixes it in its own commit before Task 3: the heartbeat never pings a socket that isn't open. It gets its own proof, and its failing test is already committed. The rest of the WebSocket owner work keeps that rule. Money: the crash is closed before any other reconnect work lands; trading behavior doesn't change."
- **D-63** — Q: "The 24-06 safety net alerts 'positions UNMONITORED' and shuts down cleanly only for rejected promises. A thrown error in a timer or event handler, like AUD-ANTIRUG-026, still kills the bot silently. Should the same alert-and-shutdown also cover uncaught exceptions?" Selected: "Yes, cover them too (Recommended)": "Widens ruling D-01: an uncaught exception also alerts that positions are UNMONITORED with the restart instruction, then runs the same one-time controlled shutdown, instead of the process just dying. It lands in 24-07 as its own small commit with a test. Every crash-class test still has to pass with this net removed, so fixes stay at the source. Money: if any missed throw ever kills the bot, you're told right away instead of finding out later."

Recorded in 24-CONTEXT.md "### Rulings mid-phase", ESC-ANTIRUG-05 and `.planning/audit/reviews/HEARTBEAT-REVIEW-01.json` (6ef9239). 24-FIX-PROTOCOL.md needed no change (no line restates D-01's handler scope).

## Severity changes and new registrations

- **AUD-ANTIRUG-026 — new, S1 (STRAND), graded by the first executor** under the operator's standing instruction (2026-11-11, verbatim: "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading"). An S1 found mid-phase, so D-STOP-THE-LINE: registered with its RED (f231b3f), then the plan stopped for the operator, who ruled D-62; joined the Phase 24 population (wave A, OD-11, D-38) and fixed in 00f8dbb.
- **AUD-TESTI-032 — new, S4 (test quality, capital none), graded by this executor** under the same standing instruction, no stop: the FakeNode records a parked `eth_subscribe` released after its connection closed as a subscription of the closed connection (test/realpath/harness/chain.ts:2118-2130 vs 1656-1660). Found in wsOwner.test.ts case (4), which now counts only subscriptions on sockets that are not closed. Owner Phase 29, no card (ea7a564).
- No severity of an existing finding changed.

## Decisions Made

See key-decisions. Also:
- The opening wait of a reconnect attempt and the backfill run outside the owner's queue (a first version held register/pause up to RPC_TIMEOUT_MS); the attempt's socket listeners are attached in the same turn as its construction (a first version attached them after a queue hop and missed the 'open').
- A `'heartbeat'` lifecycle event (beyond the plan's three) keeps today's 30 s state re-broadcast, which commit B made truthful.
- `findAllowlistEntriesWithoutCode` (allowlist.ts) is the non-exiting variant of the startup check for the background re-check; the start still exits on a no-code entry.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Task 1: the owner retried its own first connection** (first executor). The boot claim needs a refused boot connect retried until the port is back, and no existing path listened for that close; at Task 1 the owner retried only a first connection that closed before opening with nobody else listening. Commit A replaced it with the single loop. Commit 001958b.

**2. [Rule 1 - Bug] Health check via a raw newHeads subscription**, not an ethers `'block'` listener: the first build produced 11 unhandled "provider destroyed; cancelled request (eth_subscribe)" rejections in harness.test.ts / harnessRestart.test.ts (an ethers listener's queued subscribe rejects with no handler when the provider is destroyed before ethers drains it). Committed in 3fea111.

**3. [Rule 2 - Missing critical] Stale-stream check confirmed by the HTTP head, with a 30 s floor.** The plan's "no block for 3 x block time -> forced reconnect" would reconnect a quiet chain (and Arbitrum every 750 ms; and every realpath test that steps time without mining). 3fea111.

**4. [Rule 2 - Missing critical] DEX backfill bounded by maxBackfillBlocks with an alert**, so a reconnect never replays (and buys) launches older than the anti-rug backfill bound. 3fea111.

**5. [Rule 2 - Missing critical] Shutdown destroys the chain's owner** instead of destroying the provider directly (which would have started a reconnect from the closing socket). Re-targeted pins: test/realpath/triage/fixtures/AUD-API-002-restart.ts endThroughSigint and boot.test.ts (no reconnect starts after the cleanup). 3fea111.

**6. [Rule 1 - Bug] chains.ts and health.ts `wsConnected`** now report the owner's open socket (was: a provider object existed). 150873f.

**7. [Rule 2 - Missing critical] Allowlist re-check drops a no-code entry from the in-memory allowlist** (it can never suppress an exit) and alerts, instead of exiting the running process. 150873f.

**8. Test edit for a finding fixed elsewhere: AUD-API-002's knownBug observed healthShown 'connected' -> 'unprotected'** (both claims), because commit B makes the broadcast truthful; its `correct` and its bug are unchanged; cited in prose in 150873f with no trailer. Without it the claims read "the failure changed".

**9. Plan detail: wsOwner case (5) uses FakeNode.hangSocketOpens** (the harness model of a server that accepts the TCP connection and never answers the upgrade) rather than a real loopback TCP server, which the in-process harness cannot route the owner's sockets to; the "late open" is emitted on the terminated socket.

**10. Ledger re-audit** of test/.env.test (d7e304d): check.ts triage required the post-base ledger row to reach 3fea111 (the RPC_TIMEOUT_MS description line), as 24-05 did for its env lines.

---

**Total deviations:** 10 (1 Rule 3, 2 Rule 1, 4 Rule 2, 3 recorded plan-detail/registry adjustments). **Impact:** each makes the owner safer or its tests truthful; no scope creep beyond D-38/D-44/D-52.

## Issues Encountered

- **"11 close listeners" MaxListenersExceededWarning** (hand-off 1, traced to AUD-BUY-008 / AUD-ANTIRUG-016: Start stacking DEX close handlers on top of the per-arm close/pong handlers): gone after commit A; no warning in any later run, the end gate included.
- **Operator-rule slips, no effect** (second executor): once a scratch node script and, in the same chained command, a Vitest start ran on Node 24 because the PATH export sat after the failing step; the script threw before writing and Vitest ran no test (better-sqlite3 cannot load). Every recorded result is Node 22.16.0.
- **D-63 test facts** (second executor): the test vehicle is a railed child booting the real startMultiChainBot (in a Vitest worker, Vitest's own uncaughtException handling and fake timers decide what a timer throw does, so an in-process test is meaningless). After the boot the child's uncaughtException listeners were Node's `domainUncaughtExceptionClear` (prepended once a dependency loads node:domain) and `onUncaughtException`; the test's count excludes Node's helper. The "rejection, then a throw" case first failed because the rejection's shutdown finished (the rails refuse the alert at once) before a 0 ms timer ran; it now registers a 300 ms shutdown drain and fires the second fault at 50 ms.
- **AUD-ANTIRUG-026 fix detail:** a socket that never opens is neither pinged nor terminated by the heartbeat; the owner's opening deadline (RPC_TIMEOUT_MS) fails such an attempt.
- **Tracer gate (Task 1):** interactive run, human_verify_mode end-of-phase, verify automated-only: re-run green, expanded.
- Mixed line endings: the scratch edit helper normalized edited files to LF (git stores LF; the autocrlf warnings are benign).

## Gates

- **End gate (one run, D-61 e):** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh 0 C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/gate-24-07` at d7e304d: **GATE_FAIL=0**; tsc x3 ok; full railed suite **253 files, 1874/1874 passed** (unit 1119, integration 267, realpath 488), verdict **untouched**, manifest **equal**, ledger **ok**, run **vpu-20261116T142336-11428-56aaf5**, **nonLoopbackAllowed 0, telegramAllowed 0**; recordings-compared, both mock gates, census, red-proof manifest, check:commits, check.ts triage and phase24 --through-wave 0 ok; src/scripts/dashboard clean; GATE-RESULT.json verdict pass (report sha256 e80a0e1f…bff67). Only docs changed after it (ea7a564, the AUD-TESTI-032 registration).
- **Flip gates:** Task 1 (`--since 2ef6c2f`) named AUD-ANTIRUG-002; Task 2 none; 026 task (`--since 12f2569`) named AUD-ANTIRUG-026; D-63 task (`--since ef0367d`) none; Task 4 (`--since d0b53e1`, run vpu-20261116T135107-16192-024bca) **FLIPS OK named=AUD-ANTIRUG-001,AUD-ANTIRUG-008,AUD-BUY-008 flipped=**; Task 5 (`--since 91e915e`, run vpu-20261116T140655-8452-6221bb) **FLIPS OK named=AUD-ANTIRUG-025 flipped=**. Every run verdict untouched, ledger ok.
- **Register:** check.ts partial, consolidation, triage PASS; phase24 --through-wave 0 PASS pending=86; **wave A stage report: `RESULT PASS stage=phase24 through=A fail=0 pending=86`** (was fail=5 at 4d19de6: every wave A finding of this plan now has a committed, valid proof record). check:commits PASS. Census: 24 signing sites, floor 24, 0 problems.
- **AC-10 repeatability:** 11 files (wsOwner, AUD-ANTIRUG-001/-002/-008/-025/-026, AUD-BUY-008, AUD-API-002, globalRejection, harness, ordering/boot) three JSON runs: 92/92 each, identical tests, statuses and claim records (17 fixedBug records, 2 knownBug tests).
- **Timing:** under the full run the plan's new or converted tests take at most 5.1 s (AUD-API-002 stop-disarms-antirug, explicit 60 s limit); wsOwner cases at most 0.9 s full-run / 1.3 s alone (explicit 60-180 s limits); AUD-ANTIRUG-001 at most 1.8 s; all far below half their limits. The railed-child files (AUD-ANTIRUG-002 up to 22.3 s, globalRejection up to 12.2 s) carry their own explicit limits from Tasks 1 and D-63.

## Limits relied on

- AUD-BUY-016 (base/Arbitrum V2 buys cannot land): every buying test here uses eth.
- AUD-TX-028: fixed by 24-06 (static network), no longer a limit.
- AUD-ANTIRUG-025: fixed here (89cb72d); tests before it accounted for it (commit A kept the registration refresh's un-awaited off()/on(), so it kept reproducing until its own fix).

## STATE.md lines changed by this plan

- Blockers/Concerns "AUD-ANTIRUG-025 (new S1, found by 23-06)": updated to say it is fixed by 24-07 (89cb72d, proof provedAt 89cb72d); the Operating Notes rule "No deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" is KEPT, because AUD-BUY-001 (24-13) is still open.
- Blockers/Concerns "AUD-ANTIRUG-018 now S1 ... (detector.ts:590-603; no path sets ctx.wsProvider to null while a WS URL is set)": still true (ctx.wsProvider is the owner's getter and is never null while a WS URL is set); left unchanged.

## User Setup Required

None.

## Next Phase Readiness

- Ready for 24-08 (Wave A gate): validate the seven records above plus every earlier wave A record; AUD-ANTIRUG-026 is a wave A population entry.
- For 24-18: Stop/Start should use `ctx.wsOwner.pause('dex')` / `resume('dex')` (paused subscribers are never re-attached by a reconnect); Stop still calls removeAllListeners today, so AUD-API-002 reproduces and its observed healthShown is now 'unprotected'.
- For 24-11 / 24-19: `getLogsChunked` is in use by the DEX reconnect backfill; the HTTP anti-rug fallback still starts one more poller per registration on a chain with no WS URL (pre-existing, AUD-ANTIRUG-018 / AUD-BUY-036 territory).
- AUD-TESTI-032 (S4) and AUD-TESTI-031 / AUD-BUY-040 / AUD-TX-006 stay with Phase 29.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-16*

## Self-Check: PASSED

Every key file created exists on disk; all 21 plan commits (001958b .. ea7a564) are ancestors of HEAD; acceptance checks re-run at the end: one WebSocketProvider construction in src/ (provider.ts), no ctx.wsProvider writer, `get wsProvider()` in createChainContext, no knownBug of AUD-ANTIRUG-008 / -001 / AUD-BUY-008 / -025 left, boot.test.ts names AUD-ANTIRUG-025 in no SUSPECT comment, wsOwner.test.ts holds the five lifecycle/deadline cases and the two AC-42 cases.
