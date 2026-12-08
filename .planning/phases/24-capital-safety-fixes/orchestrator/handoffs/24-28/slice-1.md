# 24-28 slice 1 hand-off (AUD-TESTI-039 first, then Tasks 1-2)

Executor: sequential, main working tree, Node 22.16.0. Base 661ac3de. Not the plan's last slice: no SUMMARY.

## Commits (661ac3de..)

AUD-TESTI-039 (extra item):
- 8f261940 test(24-28): AUD-TESTI-039 RED (shared helper test/integration/fixtures/cliDefaultUrl.ts, triage test, moved into Phase 24, triage confirmed)
- a9e89a2a test(24-28): the CLI default-URL case runs through a dial probe (Fixes: AUD-TESTI-039) — the fix commit
- a9eac04f docs(24-28): AUD-TESTI-039 fixed
- 871028a0 test(24-28): the CLI dial probe loads pause.ts or resume.ts by literal specifier (see "Late fix" below)

Task 1 (tracer):
- 12771982 test AUD-API-019 RED; 66bf7244 test AUD-API-020 RED; 19329046 test AUD-API-030 RED; 7f246499 test AUD-API-021 (fixedBug from the start, see D-507)
- 9b8979b9 behavior AUD-API-019 (runPositionSafe; the job catch finalizes queued, blocked, waiting rows); e72e59c2 docs
- caaa4dd0 behavior AUD-API-020 (a press while the job runs merges new pending rows, addedCount); 2309690c docs
- 84dbf255 behavior AUD-API-021 (empty commit closing it against 248eab01, D-507); 2c1c6166 docs
- 8478a91b behavior AUD-API-030 (waiting-for-wallet read from the exit run's ticket); cfa8bd9b docs

Task 2:
- 083b363e test AUD-API-031 RED; 1375433e behavior (second press keeps the pause); 810c87eb docs
- 6a0eff8d test AUD-API-023 RED; 27fc51a2 test AUD-API-023 RED correction (D-511); ded0ed06 behavior (socket error listener first); 10cd103b docs
- 27e36c7e test AUD-API-026 RED; 1cde0e76 behavior (/api/health/detail); 85a407b3 docs
- 6a807a94 test AUD-API-022 RED; abfb6fa2 behavior (budget re-check before any send; late writer always writes); 2104dcf6 docs
- 58c3e437 docs register AUD-API-032 (new, S3, candidate)
- a9b068c5 docs register AUD-TESTI-040 (new, S4, confirmed, owner 29)
- this hand-off, docs(24-28)

## Findings

- Fixed (triage fixed, fix_commit = the behavior/test commit above): AUD-TESTI-039 (a9e89a2a), AUD-API-019 (9b8979b9), AUD-API-020 (caaa4dd0), AUD-API-021 (84dbf255), AUD-API-030 (8478a91b), AUD-API-031 (1375433e), AUD-API-023 (ded0ed06), AUD-API-026 (1cde0e76), AUD-API-022 (abfb6fa2). check.ts --stage triage RESULT PASS after each.
- New: AUD-TESTI-040 (S4, capital none, confirmed, owner 29): test/unit/realpathMockGate.test.ts's whole-tree scan test timed out once (64.2 s against its 60 s limit) in the first unit+integration run; 10.2 s alone; passed in the second full run. Load only, no defect in the gate; the limit no longer keeps the margin its comment promises (scan grows with test/realpath, now 331 files).
- New: AUD-API-032 (S3, capital none, candidate, owner 24): a dashboard exit's public fallback sell checks its budget only when its locked body starts; its fee and populate reads can outlast the budget, so the fallback can still sign and broadcast after the job gave the row up. The same window WR-39 closed on the private sell. Not reproduced yet; the recommendation in the file names the fix (a beforeSend hook in both fallbacks, plain and takeover path) and the test (park the fallback's eth_getTransactionCount across the budget end, as AUD-API-022.test.ts does). Not in any slice's task list: the orchestrator places it (D-512).

## AUD-TESTI-039 RED evidence (the run before the change, Docker Desktop on 127.0.0.1:8080, PID 9744)

`vitest run --project integration test/integration/pauseCli.test.ts` at 661ac3de: 1 file, 17 tests, 15 passed, 2 failed, 0 unhandled. Both failures "scripts/pause.ts|resume.ts no longer hardcodes the 'http://localhost:3000' default": `AssertionError: {"level":60,...,"module":"pause-cli","status":400,"body":"","msg":"Login failed"}: expected 1 to be 2` (resume-cli the same). After the fix, with Docker still on 8080: 17/17.

## For slice 2 (Tasks 3-4: positions helper, risk route, chains route, IN-39's chain Stop schema step)

- src/api/emergencyJob.ts: `startEmergencyJob` now returns `{ job, reused, addedCount }`; a press while a job runs calls `select()` and appends every pending trade the job does not hold as `queued` (addedCount = how many; 0 for a press that starts a new job). runJob is one loop: run the first queued row, else stop when nothing is active, else sleep 1 s and retry blocked rows whose mark cleared. Every row runs through `runPositionSafe` (a throw leaves it failed-held `position error: ...`); the job-level catch finalizes queued, blocked and waiting-for-wallet rows (`job error: ...`). A row given up at budget-expired always gets the exit's final outcome written in (late) when the exit ends. viewOf reads waiting-for-wallet from `budget.ticket` through nonceAuthority `ticketLockWait(ticket)` (holder op as the reason), falling back to the old `!bodyEntered && nonceLockHolderOp(...)` only while no ticket is attached.
- src/utils/exitBudget.ts: ExitBudget has `ticket` and `attachTicket(t)`; executeFullSell attaches its run ticket right after creating it.
- src/utils/nonceAuthority.ts: new read-only `ticketLockWait(ticket): { holderOp: string | null } | null`.
- src/exitEngine.ts: the private sell's onSigned hook (passed to submitPrivateSell) calls `budget?.check()` first, so a dashboard sell whose budget ended during the strategy's nonce/fee reads throws ExitAbort('budget-expired') before anything is sent (inside the sell's wallet lock). The public fallback is not covered (AUD-API-032).
- src/api/routes/controls.ts: the emergency-sell reply carries `addedCount`; `pauseForEmergency` reads `getPauseState` first and keeps a pause already set by `emergency-sell` as it is (no write, no broadcast, op operator.emergency.already-paused). A unit/integration mock of src/utils/db that lacks `getPauseState.get` would now throw inside pauseForEmergency (caught there, reply `paused: false`); every current mock has it.
- src/api/routes/health.ts and server.ts: `/health` rows no longer carry `antiRug` and the body no longer carries `stuckWallets`; new `healthDetailRoutes(contexts)` mounted as `apiRouter.use('/health', ...)` serves GET `/api/health/detail` → `{ chains: [{ name, displayName, antiRug }], stuckWallets }` behind authMiddleware. No dashboard page read either field (dashboard/src HealthResponse never had them), so no dashboard change. Readers moved: test/integration/api/health.test.ts, test/realpath/txSettle.test.ts (9), test/realpath/triage/AUD-ANTIRUG-008.test.ts healthRow (now logs in; its fixedBug values unchanged).
- src/api/ws/handler.ts: the upgrade handler attaches `socket.on('error', onSocketError)` (op api.ws.upgrade-socket-error) before anything, and removes it in handleUpgrade's callback; nothing else changed.
- The chains route (Task 4, IN-39) was not touched. A realpath test that logs an op without loading test/realpath/harness/world.ts makes the harness logger throw ("no timeline when an op log arrived"): import world.ts in any route test that calls a route logging an op (AUD-API-023.test.ts does).
- New fixture test/realpath/triage/fixtures/AUD-API-019-job.ts: markBlocked/clearBlocked (graph's own markWalletStuck, takeoverBlocked), stuckMarks, secondPendingRow (a copy of a pending buy row), pressed, driveFor, jobOf. Reusable for the risk/positions route tests.

## Decisions and deviations

- D-506: AUD-TESTI-039 recorded the way AUD-TESTI-038 was (a RED triage test plus triage confirmed, then the fix commit with Fixes:), because set-triage's D-120 judge needs a test( commit citing the ID before the first Fixes commit; the card's "no separate RED commit" path would have been refused. The RED test holds an HTTP listener on 127.0.0.1:8080 (its own 400 stand-in, or the program already there) and runs the shared case.
- D-507: AUD-API-021 (WR-38) was already fixed in code by 248eab01 (24-26, D-257: blockingMark matches chain and wallet). Its real-path test was written as a fixedBug from the start (it cannot be RED at HEAD) and committed as test( before an empty behavior commit carrying `Fixes: AUD-API-021` that names 248eab01; no Ratifies line (248eab01 carries an ID, so there is nothing to ratify). No deliberate-break run (D-120).
- D-508: AUD-API-019's real-path throw is a malformed MEV_CONFIRM_WINDOW_MS during the job's retry (the sell budget's confirm-window read fails closed), restored right after; the second open position is a copy of the first's buy row (secondPendingRow). Same copy used for AUD-API-020's "position opened since".
- D-509: AUD-API-020 fix is the review's first option (merge newly selected rows as queued, addedCount), not a cap on the blocked wait.
- D-510: AUD-API-030 is read from the ticket (ExitBudget.ticket + nonceAuthority.ticketLockWait), which also covers the sell acquisition after an approval body, rather than another bodyEntered heuristic.
- D-511: AUD-API-023's first RED stand-in socket called the write callback with the error, which Node discards once the handler destroys the socket, so no error was emitted at all; a second test( commit (27fc51a2) made it destroy itself with the write error as net.Socket does, recorded the emitted ECONNRESET in the claim, and was run RED before the fix (patch kept aside, no stash). The test drives the real handleUpgrade with a real ws WebSocketServer(noServer) and that stand-in socket, not a TCP reset through the real server (a loopback RST is not deterministic on Windows).
- D-512: AUD-API-032 registered, not fixed in this slice (not S0/S1; outside Tasks 1-2's sites); owner 24 so the orchestrator can place it.
- D-513: AUD-API-022's fix uses the strategies' existing onSigned hook ("a throw from the hook stops the attempt before anything is sent", types.ts) as the pre-send budget check: the build (baseBuilder) does no RPC; the window is the strategy's own reads after it. The late writer now always writes the exit's outcome (review's second point).
- D-514: AUD-TESTI-039 was moved into Phase 24 by owner_phase "24" and a rationale line; no phase24-population additions row (no decided card lists it; AUD-TESTI-030 is the precedent of an owner-24 test finding outside the population).
- D-515: the root-pin guard ran as a scratch copy of the card's block before every commit; the very first Write (cliDefaultUrl.ts) came a moment before the first guard run, which then passed.
- Late fix: the first unit+integration run failed test/unit/rails/spawnSites.test.ts on cliDialProbe.ts's non-literal require; the probe now requires scripts/pause or scripts/resume by literal specifier (test commit after the AUD-TESTI-039 docs commit).

## New and converted test files

- New: test/realpath/triage/AUD-TESTI-039.test.ts, AUD-API-019, -020, -021, -022, -023, -026, -030, -031 .test.ts (each a fixedBug with its closes-finding marker); test/realpath/triage/fixtures/AUD-API-019-job.ts; test/integration/fixtures/cliDefaultUrl.ts, cliDialProbe.ts.
- Changed: test/integration/pauseCli.test.ts (default case through the probe, plus the socket-target assertion), test/integration/api/health.test.ts, test/realpath/txSettle.test.ts, test/realpath/triage/AUD-ANTIRUG-008.test.ts.

## Results

- Each finding's own test file after its fix: 1 file, 1 test, 0 failed, 0 unhandled (AUD-TESTI-039, AUD-API-019/-020/-021/-022/-023/-026/-030/-031); RED runs matched their recorded observed values. Task 1 tracer verify (the four Task 1 files together): 4/4. test/integration/pauseCli.test.ts with Docker Desktop still on 127.0.0.1:8080: 17/17 (twice).
- Unit tests mocking src/utils/db, src/exitEngine or src/api (52 files incl. test/unit/emergencyJob.test.ts) after every fix: 52 files, 427/427, 0 failed, 0 unhandled each time. check-signing-census: 27 sites (locked 15, unlocked 12), 0 problems.
- Pinned set (every AUD-API-*, AUD-DASH-*, AUD-EXIT-* triage file, AUD-ANTIRUG-002/-003/-004/-018/-038, exitAttemptKillPoints, AUD-TX-002/-032/-036..-051 present): 84 files, 225 tests, 0 failed, 0 unhandled. (No file is named privateApproval; the private-approval cases live in AUD-EXIT-004/-024/-039/-041 and AUD-TX-002, all in the pinned set, and test/unit/exitEngine/exitInclusionLadder.test.ts, in unit.)
- test/realpath/scenarios alone, nothing else running: 4 files, 22/22, no recording changed.
- unit+integration (D-260): first run 165 files, 1513 passed, 2 failed, 0 unhandled: test/unit/rails/spawnSites.test.ts (cliDialProbe.ts's non-literal require, fixed in 871028a0) and test/unit/realpathMockGate.test.ts (60 s timeout under load, AUD-TESTI-040). Second run after the fix: 165 files, 1515/1515, 0 failed, 0 unhandled, with Docker still on 8080 (AUD-TESTI-039 fixed).
- Whole realpath project once, in the background, alone: 248 files, 971/971, 0 failed, 0 unhandled (377 s).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json: all exit 0. scripts/check-commit-taxonomy.ts after every behavior commit and at the end: 0 violations. check.ts --stage triage: RESULT PASS fail=0 pending=0 warn=0. check-realpath-mocks: 0 violations.
- No dashboard/src/**/*.js, STATE.md, ROADMAP.md, config.json, state.json or API-SURFACE.md staged. No fork test, no background run left, no worktree created.
