# 24-18 slice 1 hand-off (Tasks 1-3): COMPLETE

Two agents. The first committed Task 1's fix and stopped at the register (part A, kept below as
written, its recovery section superseded). The second (part B) recorded Task 1 under the corrected
tool (639d6b6) and did Tasks 2 and 3.

## Commits (slice)
- bbabe8a2 behavior(24-18): dashboard Stop pauses only the chain's DEX subscribers, anti-rug stays armed (Fixes: AUD-API-002)
- f564fd93 docs(24-18): record AUD-API-002 fixed
- 67428554 test(24-18): AUD-BUY-011 RED queued-buy-signs-after-stop
- f81e09e9 behavior(24-18): a chain stopped from the dashboard buys nothing from any source (Fixes: AUD-BUY-011)
- 8ae2d3e6 docs(24-18): record AUD-BUY-011 fixed
- 82d2fa9d test(24-18): AC-42 Stop/Start case
- (this file) docs(24-18): slice 1 hand-off

## Findings fixed
- AUD-API-002 (fix bbabe8a2, failing-test evidence = the Phase 23 knownBug claims in
  test/realpath/triage/AUD-API-002.test.ts, accepted by 639d6b6; no history rewrite).
- AUD-BUY-011 (RED 67428554, fix f81e09e9).
- `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after each record (f564fd93, 8ae2d3e6).

## Part B: Task 2 (AUD-BUY-011), what the fix does
Every buy entry point and where it checks the stopped flag (for the SUMMARY):
- WS factory handlers, HTTP poller dispatches, alpha drops reaching a handler: the claim step of both
  handlers (src/bot.ts claimBuy), op `buy.skip.chain-stopped`.
- HTTP pollers: Stop clears the interval (src/chainStop.ts markChainStopped calls each chain:dex
  poller's stop()); a tick that still fires returns `buy.skip.chain-stopped` (source http-poller).
- Telegram routing (src/telegramListener.ts): stopped chains filtered before routing and again after
  the getCode reads, `buy.skip.chain-stopped` (source telegram); not marked processed there.
- Inside the nonce lock, both handlers (src/bot.ts submitBuyTx, intent and no-intent paths):
  refuseIfStoppedOrPaused after the last await, before the intent row and the first signature:
  `buy.skip.chain-stopped-at-sign` / `buy.skip.paused-at-sign`; the handler wrapper releases claim and
  reservation.
- Start idempotent: the route refuses a second Start (400), onRestart's resume('dex') attaches nothing
  twice (Task 1), and an HTTP poller is one per chain:dex (a running one is "already running", two
  concurrent starts share one start).
- Dashboard: ChainStatusCard shows "Stopped: no new buys. Anti-rug still protects N held positions."
  (N = the chain's rows from GET /api/positions via useWebSocket); the Stop dialog text now says what
  Stop does. The `<human-check>` is carried to 24-20's DASHBOARD-CHECKS.md (not run here).

## Part B: Task 3 (AC-42 Stop/Start)
test/realpath/wsOwner.test.ts: (AC-42 c) two held positions and (AC-42 d) zero positions, real boot
(withRealBoot) and real login; Stop, Start, Start again; facts after each step (DEX/anti-rug/newHeads
counts on the current socket, both pairs covered, one live socket, provider listener count) equal the
boot baseline (after Stop: DEX subscriptions and their listeners gone, anti-rug unchanged); second
Start refused with 400 and subscribes nothing. The named-mutation RED runs are not done (D-137).

## Tests run (part B)
- RED run at 67428554's tree: AUD-BUY-011.test.ts 1 file, 3 tests passed, 0 unhandled (knownBug matched observed
  {submissions 1, dropLogged false, claimReleased false, reservationReleased false}).
- After the fix: realpath AUD-BUY-011, AUD-API-002, buyClaim, factoryRescan, AUD-BUY-004/005/019/036,
  AUD-ANTIRUG-018: 9 files, 35 tests, 0 failed, 0 unhandled.
- unit+integration: 165 files, 1513 tests, 1 failed (killswitchCheckpoints CP3 V2: the in-lock pause
  read is now the third getPauseState read, so the test's "paused only at CP3" mock fired at sign).
  Both CP3 cases moved to `<= 3` reads; that file re-run: 8/8, 0 unhandled. (V3 CP3 still has a
  pre-existing `if (cp3)` guard that passes vacuously; not changed.)
- tsc tsconfig.json and dashboard/tsconfig.json clean.
- wsOwner.test.ts: 9 tests, 0 failed, 0 unhandled.

## New and converted test files
- Converted: test/realpath/triage/AUD-BUY-011.test.ts (3 claims fixedBug, each its own test; plus
  "Start is idempotent on an HTTP chain" and "paused-at-sign" plain cases).
- Changed: test/integration/api/chains.test.ts (shared state, reset per test),
  test/integration/killswitchCheckpoints.test.ts (CP3 read order), test/realpath/wsOwner.test.ts (AC-42 c, d).
- New src module: src/chainStop.ts (registered singleton 'chainStop').

## Decisions and deviations (part B)
- D-138: the stopped state is src/chainStop.ts (registerSingleton), the only copy; chainRoutes(contexts, onRestart) no longer takes a Set and server.ts's Set is gone, so no caller can pass a second Set nothing reads.
- D-139: the in-lock re-check checks both the chain's stop and the global pause, after submitBuyTx's last await (createdBlock read) in the same synchronous step as refuseIfTokenHeld, on the intent and the no-intent paths.
- D-140: a restarted HTTP poller reads from its restart head and never rescans below it (rescan floor = restart head + 1), so a launch made while the chain was stopped is not bought after Start; this matches the WS side, whose resume('dex') replays nothing (backfill runs only after reconnects). Its evaluated-pair set is kept across a Stop. A tick in flight across a Stop dispatches nothing (generation check).
- D-141: Telegram drops for a stopped chain are not routed and not marked processed. Residual (not a buy): a Stop pressed during handleAlphaDropForChain's factory reads is refused at the claim step, but the handler returns 'routed', so that address is marked processed on that chain and is not re-routed after Start.
- D-142: deliberate buys (scripts/deliberate-buy.ts, a separate operator process) do not read the per-chain stop; the flag is in-process state of the running bot. Not changed.
- Deviation: the AC-42 test commit carries a `Pinned-by` trailer, meant only for behavior commits without a finding; harmless, not amended.

## What the next slice needs
- Tasks 4-6 (AUD-EXIT-008, AUD-API-015, AUD-API-004). Stop/Start state is src/chainStop.ts:
  Emergency Sell All's "stop buying" can call markChainStopped per chain (it stops the HTTP pollers too)
  or the global pause (setPauseState), and both are honoured inside the nonce lock before signing.
- buy.skip.* ops added: chain-stopped, chain-stopped-at-sign, paused-at-sign.

---

# Part A (first agent, kept as written; its "Recovery" section is superseded by 639d6b6)

Status: UNCOMMITTED on purpose. Committing this file would add a commit on top of bbabe8a, and the
recommended recovery is a one-step `git reset --soft HEAD~1` of bbabe8a.

## Commits
- bbabe8a2 behavior(24-18): dashboard Stop pauses only the chain's DEX subscribers, anti-rug stays armed (Fixes: AUD-API-002)

## Why stopped
`set-triage.ts --outcome fixed` refused: the D-120 closure (.planning/audit/tools/d120.ts judgeD120Fix)
needs a `test(` commit after the Phase 24 freeze that adds or changes a test file citing AUD-API-002, placed
before the FIRST commit carrying `Fixes: AUD-API-002`. AUD-API-002's knownBug claims date from Phase 23
(a400ba8e, 945958f9, adb298f3, all before the freeze), so I treated them as the RED and committed no new one.
That broke card step 1. bbabe8a is now the first fix commit, and no later commit can come before it.
`check.ts --stage triage` at HEAD: RESULT FAIL fail=2 (the test now holds fixedBug, but the finding still says confirmed).

## Recovery (recommended: option 1) [SUPERSEDED: 639d6b6 accepts the Phase 23 knownBug test; recorded in f564fd93]
1. `git reset --soft HEAD~1` (bbabe8a is local, unpushed, and the only commit after 6666cbc6). Then commit
   alone `test(24-18): AUD-API-002 RED reconnect-undoes-stop`: a new knownBug claim in AUD-API-002.test.ts.
   On the real boot: Stop, then the node drops the socket and the owner reconnects. Correct: 0 factory
   subscriptions and 1 anti-rug subscription for the pair. Expected today, to be confirmed by the RED run:
   all 3 factory subscriptions come back, because the owner's entries stay 'active' after removeAllListeners
   and are re-attached. Then re-commit the staged fix plus this claim converted to fixedBug, and run set-triage.
2. Add a register-tool exception for AUD-API-002. Not recommended: it weakens the gate.
3. Close it through the pre-D-120 R2 proof-record path. D-120 says not to.

## Verified
- AC-44: test/realpath/triage/fixtures/AUD-API-002-restart.ts drives the real dashboard Start path, a real
  in-process startMultiChainBot whose real onRestart runs (withRealBoot), with no mirror and no closure hash.
  test/unit/sourceTextGate.test.ts ALLOW_LIST holds exactly the three dashboard tests. The slice note about a
  "source-hash-pinned mirror" is out of date (23-32 replaced the mirror).
- Tests at bbabe8a: AUD-API-002.test.ts + AUD-BUY-008.test.ts (realpath) 2 files, 4 tests, 0 failed,
  0 unhandled. unit+integration 165 files, 1513 tests, 1 failed: chains.test.ts "broadcasts chain_status_change
  after stop". Cause: my wsOwner stub had no isUp(), and buildChainStatus calls it. Fixed. chains.test.ts
  re-run: 18/18. tsc (tsconfig.json) clean. `grep -c removeAllListeners src/api/routes/chains.ts` = 0.

## Decisions
- D-135: onRestart queues resume('dex'), plus a register for any DEX missing from the owner, synchronously
  before its first await. A Stop pressed during Start is queued after them and wins. Each queued step's
  rejection is caught at once and reported per DEX.
- D-136: owner-less contexts (unit stubs only; every real WS context has an owner) get no listener removal
  on Stop. Task 2's stopped flag blocks their buys.
- D-137: under D-120, Task 3's named-mutation RED runs and the plan's flip-gate verify steps are not run.
  The card lists both as not done.
