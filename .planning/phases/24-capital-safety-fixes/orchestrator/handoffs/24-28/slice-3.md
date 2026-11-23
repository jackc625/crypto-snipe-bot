# 24-28 slice 3 hand-off (Tasks 5-6, plus AUD-API-033)

Executor: sequential, main working tree, Node 22.16.0. Base dd8b7d02 (the orchestrator's slice 3 notes, on 4eb744e4). Not the plan's last slice: no SUMMARY.

## Commits (dd8b7d02..)

Task 5:
- e84d1343 test AUD-DASH-012 RED (with the new source-reading fixture test/realpath/triage/fixtures/AUD-DASH-012-dashboard-source.ts); f32ebb52 test AUD-DASH-021 RED; 9bb8da44 test AUD-DASH-014 RED; 1bccd67c test AUD-DASH-026 RED
- 695caca7 behavior AUD-DASH-012 (startOrReuse.pauseFailed; Chain Controls says "Buying was NOT paused (<why>)"); 1eabc374 docs
- a82fd731 behavior AUD-DASH-014 + AUD-DASH-021 (dashboard/src/lib/pauseState.ts; the hook applies the 503; the banner's unknown heading and its Resume button); ff909627 docs
- d510350e behavior AUD-DASH-026 (dashboard/src/lib/restHydration.ts; snapshots never replace a newer push); bdb4b52c docs

AUD-API-033 (extra item):
- 5681a670 test RED; ba7e8ad8 behavior (positions name their currency, Total P&L per currency, /api/risk/pnl seriesByCurrency); a7a23151 docs

Task 6:
- 86422620 test AUD-DASH-019 RED (two claims); 8422dc7c test AUD-DASH-020 RED (two claims); ccb8aaf5 test AUD-DASH-013 RED
- c90b2368 behavior AUD-DASH-020 (dashboard/src/lib/socketLoop.ts; Chain Controls on useWs()); 741a76a3 docs
- 9feb0636 behavior AUD-DASH-013 (dashboard/src/lib/stopNote.ts; positionsLoaded in the hook); 935f1f91 docs
- b4ca708e behavior AUD-DASH-019 (5 404s stop the panel; Close always; unmount stops polling; GET /api/controls/jobs/current read on mount); 67960aa0 docs
- 9c6837bf test(24-28): AUD-DASH-019's re-attach check tests the view for null first (a strict-tsc type error in the test; the run is unchanged)

Also: b16950a2 docs register AUD-TESTI-042 (new, S4, candidate); 7844c69e docs register AUD-TESTI-043 (new, S4, candidate) and add recordingsGuard's first case to AUD-TESTI-042; this hand-off, docs(24-28).

## Findings

- Fixed (triage fixed, fix_commit): AUD-DASH-012 (695caca7), AUD-DASH-014 and AUD-DASH-021 (a82fd731), AUD-DASH-026 (d510350e), AUD-API-033 (ba7e8ad8), AUD-DASH-020 (c90b2368), AUD-DASH-013 (9feb0636), AUD-DASH-019 (b4ca708e). check.ts --stage triage RESULT PASS fail=0 pending=0 warn=0 after each.
- New: AUD-TESTI-042 (S4, capital none, candidate, owner 24): AUD-API-001 "force-sell-skips-failed-held", AUD-API-016 "quote-fail-shows-hwm" and AUD-API-017 "daily-loss-gauge-mixed-units" have no limit of their own (realpath default 15 s). In my first pinned-set run, with my own tsc runs on the machine at the same time, all three timed out at 15 s; with nothing else running they took 9.96 s, 5.39 s and 6.62 s (5.5 to 6 s alone). In the whole realpath run (below) a fourth case of the same class timed out: test/realpath/recordingsGuard.test.ts "every recording ... passes AC-21, AC-22, AC-26 and AC-51" (16.7 s; 5.7 s alone), added to the finding. Not fixed here: the orchestrator places it (60 s each, as AUD-TESTI-041, or a survey of the realpath first cases near the default).
- New: AUD-TESTI-043 (S4, capital none, candidate, owner 24): test/realpath/exitAttemptKillPoints.test.ts KP-E3 checks the child's stdout for exit.receipt.decoded as soon as the child's balanceOf read is parked; the log line and the RPC travel on different channels with no order, and in the whole realpath run (under memory pressure) the line had not arrived ('expected false to be true', line 260). Alone: 6/6. Recommendation in the finding: wait for the line itself. Not fixed here.

## For slice 4 (Tasks 7-8)

- Overview page (dashboard/src/pages/Overview.tsx): every stat card is per currency now. Total P&L is `totalPnLCardText(positions)` from dashboard/src/lib/currencyFigures.ts (new export, with `PositionPnL`); formatPnL is no longer imported there. Position (dashboard/src/types/api.ts) has a required `currency` ('ETH', 'BNB'), published by GET /api/positions and the positions_update push (src/api/helpers/positions.ts LivePosition.currency = nativeCurrencyOf(chain)).
- GET /api/risk/pnl answers `{ seriesByCurrency: Record<currency, {time,value}[]>, range }` (no `dataPoints`); each enabled chain's currency is listed, empty with no event. Type PnLSeriesResponse. RiskExposure renders one PnLChart per currency; PnLChart has an optional `title` prop.
- The WebSocket context (useWs(), dashboard/src/hooks/WebSocketContext.tsx) has a new `positionsLoaded: boolean` (false until the REST positions or a positions_update arrive). useWebSocket's socket is dashboard/src/lib/socketLoop.ts startSocketLoop (one socket, reconnect 3 s after a drop, stop() in the effect cleanup detaches the handlers before close). Its REST hydration goes through dashboard/src/lib/restHydration.ts: a push stamps its key ('positions', 'chains', 'pause', tripKey(chain) for cb_tripped/cb_reset), and a snapshot is applied only where no push arrived since its request. A new push type or a new REST hydration should stamp/guard the same way. The anti-rug pushes (antirug_state_update, antirug_event, chain_ws_health_change) are not stamped: none of them has a REST snapshot.
- App.tsx: each route wraps its page in its own AuthGuard and so its own WebSocketProvider: every page navigation unmounts one provider (its socket now stops for good) and mounts a new one (a new socket and a new REST hydration). Unchanged by this slice; if Task 7 or 8 moves the provider above the routes, the per-page reconnect goes away (and positionsLoaded / pauseState no longer reset per page).
- dashboard/src/lib after this slice: currencyFigures.ts (+totalPnLCardText), emergencyJob.ts (StartDecision.pauseFailed; JobView.missedPolls and JobView.gone; MAX_MISSED_POLLS, JOB_GONE_MESSAGE, initialJobView, currentJobView), pauseState.ts (pauseStateFromRest, pauseBannerVariant, UNKNOWN_PAUSE_HEADING, the Resume button: RESUME_IDLE, resumePressed, resumeAnswered, resumeButton, pauseKey), restHydration.ts, socketLoop.ts, stopNote.ts. All pure (type imports only), no stale .js copies; a realpath test can import each.
- PauseState.pausedBy includes 'unknown' (the 503); PauseBanner has three variants (unknown, emergency-sell, other), its Resume state from pauseState.ts.
- Chain Controls (dashboard/src/pages/ChainControls.tsx) reads useWs() (chainStatuses, positions, positionsLoaded, chainWsHealth). Its mount effect reads GET /api/controls/jobs/current (`{ job: JobView | null }`, the running job; src/api/emergencyJob.ts getRunningEmergencyJob) and re-attaches the panel; the unmount clears pollingJobId; closeJobPanel stops the page's polling (the panel's button reads "Hide (the job keeps running)" while the job runs). handleEmergencySell shows the pause failure. The Stop note is stopNote(chainName, positions, positionsLoaded, chainWsHealth).
- Anti-rug components (dashboard/src/components/anti-rug/*): not touched. chainWsHealth still comes only from pushes (no REST hydration), which is why the Stop note reads "anti-rug is not reported yet" on a page that has received no chain_ws_health_change; a REST read of the anti-rug state (GET /api/health/detail has each chain's antiRug, behind auth, slice 1) would fill it at connect if a later task wants that.
- Stale .js copies: none staged. New .js copies were not created; dashboard/src still holds the old ones (Task 9).

## Decisions and deviations

- D-529: The dashboard REDs whose decision had no pure function yet read the component or hook source with the TypeScript parser (fixtures/AUD-DASH-012-dashboard-source.ts), measuring the bug's own signature (the `pauseRes.ok` guard, `setResuming(false)` only in a catch, Close under `!view.keepPolling &&`, the onclose reconnect with no guard); the fixedBug conversions drive the new pure module with the real server's answers and check that the page or hook calls it. AUD-DASH-013's RED ran the page's own stoppedNote, transpiled from its source, on the real inputs.
- D-530: AUD-DASH-012's pause write was refused by a trigger on pause_state (as buyIntentKillPoints.test.ts faults trades), AUD-DASH-014's read by renaming pause_state for the one request; both real database failures on the real route.
- D-531: pauseStateFromRest applies a 200 and the 503 (as paused by 'unknown', whatever its body); any other answer keeps the state shown (a 401 or a network failure is not read as "unknown, paused").
- D-532: The Resume button returns to "Resume" as soon as the POST answers 200 (the push then hides the banner; a second press is harmless) and is tied to the pause it was pressed on (a new pause always shows it enabled); a failure shows "Resume failed (HTTP <status>: <server's reason>). Try again or run npm run resume on the host."
- D-533: AUD-DASH-014 and AUD-DASH-021 share one behavior commit (pauseState.ts and PauseBanner.tsx carry both), as D-520.
- D-534: The REST-versus-push order is a counter, not a clock (two events in one millisecond still have an order); the breaker trips are merged chain by chain, so a push for one chain does not drop the standing trips the snapshot has for another. antirug_state_update is not a 'positions' push (a partial merge: stamping it would discard the first full snapshot).
- D-535: AUD-API-033: the server publishes each position's currency (the dashboard has no currency table); a position with no currency is named by its chain, never added into another currency. /api/risk/pnl's mixed `dataPoints` was removed, not kept beside seriesByCurrency (as D-520). test/integration/api/risk.test.ts and test/realpath/amountReaders.test.ts read the new shape (the old pin summed the bsc event into the eth line).
- D-536: AUD-DASH-020: the socket loop is a module with the socket and timer handed in, so the fixedBug drives it on the real dashboard server's /ws with the ws client (a network drop by terminate(), then stop()). The browser WebSocket is passed as LoopSocket through one cast (its handler types are the DOM's event types). stop() leaves a no-op onerror (closing a connecting ws-client socket emits an error).
- D-537: The Stop note: no count before the positions load; "No positions held on this chain." with none; protection is claimed only for 'connected' (not 'armed-no-positions', which with held positions means nothing is watched); otherwise "<n> held position(s); anti-rug is <state, or 'not reported yet'> on this chain: check the Anti-Rug Monitor."
- D-538: AUD-DASH-019: 5 consecutive 404s mean gone (a network error or another status resets the count and keeps retrying). GET /api/controls/jobs/current answers the running job only (null when none or finished), registered before /jobs/:jobId. Hiding a running job's panel stops only this page's polling; a reload or a press re-attaches. The RED's real 404 came from a real press then a real restartGraph on the database file.
- D-539: AUD-TESTI-042 and AUD-TESTI-043 registered, not fixed (test hygiene, outside this slice's tasks; each failing case passes alone, and the pinned set's clean rerun passed 162/162).
- D-540: The whole realpath run was not repeated: during it Claude Code reaped an idle background shell of mine because the machine was critically low on memory (3.6 GB free just after), and its notice says not to restart work on my own while memory may be short. Both failures are the two findings above (no file of this slice is on either path: the exit engine's kill points and the recordings scan; the scenarios' recordings are unchanged, 22/22). The orchestrator decides the rerun.
- Deviation: the card's per-bug rule says "no extra edge-case tests": an extra case I added to AUD-DASH-012 while converting was removed before its commit.
- Deviation: my first pinned-set run had my own tsc runs going at the same time; three cases timed out (AUD-TESTI-042). The pinned set was rerun with nothing else running (below). tsc runs since then were not overlapped with any Vitest run.
- Root-pin guard: run as a scratch copy of the card's block before the first edit and before every commit; it passed every time.

## New and converted test files

- New (each claim a fixedBug with its closes-finding marker): test/realpath/triage/AUD-DASH-012.test.ts, AUD-DASH-021.test.ts, AUD-DASH-014.test.ts, AUD-DASH-026.test.ts, AUD-API-033.test.ts (two claims), AUD-DASH-019.test.ts (two claims), AUD-DASH-020.test.ts (two claims), AUD-DASH-013.test.ts.
- New fixture: test/realpath/triage/fixtures/AUD-DASH-012-dashboard-source.ts (parsed dashboard source helpers).
- Changed: test/unit/emergencyJob.test.ts (pauseFailed in the decision), test/integration/api/risk.test.ts and test/realpath/amountReaders.test.ts (seriesByCurrency).

## Results

- Each finding's own test file after its fix, 0 failed, 0 unhandled: AUD-DASH-012 1/1, AUD-DASH-014 1/1 and AUD-DASH-021 1/1 (run together), AUD-DASH-026 1/1, AUD-API-033 2/2 (with amountReaders, AUD-API-025 and AUD-API-027: 4 files 9/9), AUD-DASH-020 2/2, AUD-DASH-013 1/1, AUD-DASH-019 2/2 (again 2/2 after 9c6837bf). Each RED run matched its recorded observed values before its commit (AUD-DASH-012 1/1; -021, -014, -026 3/3; AUD-API-033 2/2; AUD-DASH-019 2/2; -020 and -013 3/3).
- Unit and integration tests touching the changed code after the src changes: 14 files 198/198 (integration/api, positionsHelper, unit/api, unit/dashboard, emergencyJob) after AUD-API-033; the 51 files mocking src/utils/db, src/api or src/exitEngine plus integration/api, emergencyJob and unit/dashboard: 55 files 520/520 after AUD-DASH-019. check-realpath-mocks: 0 violations (360 files). scripts/check-commit-taxonomy.ts after every behavior commit and the test commit: RESULT PASS, 0 violations.
- Pinned set (every test/realpath/triage/AUD-API-* and AUD-DASH-* file, 31 files, plus test/unit/dashboard): first run 34 files, 159 passed, 3 failed (AUD-TESTI-042, with my tsc runs overlapping it); rerun with nothing else running: 34 files 162/162, 0 failed, 0 unhandled (69 s).
- test/realpath/scenarios alone, nothing else running: 4 files, 22/22, no recording changed.
- unit+integration (D-260), once, after the last src change: 165 files, 1515/1515, 0 failed, 0 unhandled (270 s).
- Whole realpath project, alone, in the background: 264 files, 994 passed, 2 failed, 0 unhandled (486 s): recordingsGuard.test.ts's first case timed out (AUD-TESTI-042) and exitAttemptKillPoints.test.ts KP-E3 (AUD-TESTI-043), while the machine was critically low on memory; both files alone right after: 2 files 20/20. NOT the 0-failed result the card asks for; not rerun (D-540).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json: all exit 0. The new realpath test files and fixture, checked with a scratch tsconfig in strict mode: one error (AUD-DASH-019 'possibly null'), fixed in 9c6837bf; none left. check.ts --stage triage: RESULT PASS stage=triage fail=0 pending=0 warn=0.
- No dashboard/src/**/*.js, STATE.md, ROADMAP.md, config.json, state.json or API-SURFACE.md staged. No fork test. No git stash in any form. No temporary worktree. No background run of mine is left.
