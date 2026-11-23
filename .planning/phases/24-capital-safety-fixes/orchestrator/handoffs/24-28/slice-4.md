# 24-28 slice 4 hand-off (Tasks 7-8, plus AUD-TESTI-042 and AUD-TESTI-043)

Executor: sequential, main working tree, Node 22.16.0. Base 0c045f1b (the orchestrator's slice 4 notes, on 00a0230e). Not the plan's last slice: no SUMMARY.

## Commits (0c045f1b..)

Extras (done first):
- 718da891 test AUD-TESTI-042 RED; c5913820 test(24-28) fix (four cases declare { timeout: 60_000 }; the recordings scan stops repeating work), Fixes: AUD-TESTI-042; 9b57402f docs
- fbf953a7 test AUD-TESTI-043 RED; 5da1c082 test(24-28) fix (the kill-point cases wait, bounded, for each child log line they then expect), Fixes: AUD-TESTI-043; 454adc44 docs

Task 7:
- daeee032 test AUD-DASH-016 RED (with the new fixture test/realpath/triage/fixtures/AUD-DASH-016-dashboard-eval.ts); fc63c045 AUD-DASH-017 RED; 891263f7 AUD-DASH-024 RED; 82f76cbb AUD-DASH-022 RED
- 1a19c6f1 behavior (Fixes AUD-DASH-016, -017, -024, -022); 2c5f9fec docs

Task 8:
- 0cc40f6f test AUD-DASH-015 RED; adae6ed9 AUD-DASH-025 RED; bd7b4f6f AUD-DASH-023 RED; 3e261cef AUD-DASH-027 RED
- f3abf74e behavior (Fixes AUD-DASH-015, -025, -023, -027); 1e8c2341 docs
- df8368c3 test(24-28): AUD-DASH-025's server tradeId fact checked at the type level (the AC-37 source-text gate failed on my read of src/api/helpers/positions.ts as text), AUD-DASH-015's scenario typed V2 (strict tsc); measurements unchanged

This hand-off: docs(24-28).

## Findings

- Fixed (triage fixed, fix_commit): AUD-TESTI-042 (c5913820), AUD-TESTI-043 (5da1c082), AUD-DASH-016, -017, -024, -022 (1a19c6f1), AUD-DASH-015, -025, -023, -027 (f3abf74e). check.ts --stage triage RESULT PASS fail=0 pending=0 warn=0 after each. No new finding.
- AUD-TESTI-042 measurements. Alone, this slice, before the fix: AUD-API-001 force-sell 3.05 s, AUD-API-016 quote-fail 2.88 s, AUD-API-017 daily-loss 2.96 s, recordingsGuard first case 3.27 s (slice 3 alone: 5.99, 5.45, 5.73, 5.7 s; slice 3 under load: 15.05 to 15.17 s timed out, and 16.7 s timed out in the whole run). After, the five files together: 4.56, 3.83, 4.21, 1.30 s. After, in the whole realpath run: 7.48, 4.99, 6.78, 3.70 s. Limit 60 s each (four times the worst loaded time; the project default untouched; no assertion changed). Avoidable work cut: the recordings scan derived the key sentinels' addresses once per file (about a tenth of the scan) and recovered each signed transaction's signer about five times per file (ethers recomputes tx.hash and tx.from on every read); now once per sentinel set and once per distinct text per file: the scan alone 3.0 s to 1.2 s; the facts of all 158 recordings compared file by file against the old scan: identical; the guard's own bad and good cases pass. The three API cases' time is their first scenario's module load (no avoidable work in the case).
- AUD-TESTI-043: KP-E3 (and KP-E1, KP-E2, KP-E4, the same shape) now waits up to 10 s (untilChildOp: ends when the line is here or the child ended, never throws) for each child log line it then expects as present; the expectations are unchanged; negative ones (exit.partial.executed false, KP-E4's decoded false) unchanged. Alone after: 6/6 (KP-E1 15.1 s, E2 9.7, E2-lag 11.1, E3 9.8, E4 9.9, takeover 1.5); whole realpath run: passed (KP-E3 15.3 s, limit 240 s). The RED is a static check of the case's statement order (as AUD-TESTI-041's) plus slice 3's recorded failure; no forced-order reproduction.

## For slice 5 (Task 9: the rebuild; Task 10: the operator's checks)

Dashboard source files changed in 24-28 slices 1-4 (from the plan's first commit d091a7f3 to HEAD) that have a stale .js copy beside them (each .js shadows its .ts/.tsx until Task 9 removes it):
- dashboard/src/App.tsx (App.js)
- dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx, CircuitBreakerBanner.tsx, FrontrunDistributionPanel.tsx (each .js)
- dashboard/src/components/ConfirmDialog.tsx, ExposureDonut.tsx, PauseBanner.tsx, PnLChart.tsx, PositionTable.tsx (each .js)
- dashboard/src/hooks/useWebSocket.ts, WebSocketContext.tsx (each .js)
- dashboard/src/pages/ChainControls.tsx, Overview.tsx, RiskExposure.tsx (each .js)
- dashboard/src/types/api.ts (api.js)
New files with no .js copy: dashboard/src/components/EmergencyJobPanel.tsx, ErrorBoundary.tsx; dashboard/src/lib/antiRugSurfaces.ts, copyText.ts, currencyFigures.ts, dryRunRows.ts, emergencyJob.ts, forceSellDialog.ts, pauseState.ts, positionRows.ts, restHydration.ts, socketLoop.ts, stopNote.ts. The lib modules are pure: dryRunRows.ts and positionRows.ts import dashboard/src/utils/formatters.ts (no imports of its own; formatters.js is stale beside it, unchanged in 24-28); the rest import types only.

What the operator should see at Task 10, page by page:
- Pause banner (every page, PauseBanner): three variants: paused with reason unknown (the pause read answered 503: heading UNKNOWN_PAUSE_HEADING from dashboard/src/lib/pauseState.ts), paused by emergency-sell, paused otherwise. Resume reads "Resume" again as soon as the POST answers 200; a failure reads "Resume failed (HTTP <status>: <reason>). Try again or run npm run resume on the host."; a new pause always shows it enabled.
- Chain Controls, Emergency job panel: a press starts or reuses the job; "Buying was NOT paused (<why>)" when the pause write failed; a reload re-attaches a running job (GET /api/controls/jobs/current); Close always shown, reading "Hide (the job keeps running)" while it runs; 5 consecutive 404s end polling with the job-gone message.
- Chain Controls, Stop note: before the positions load "Stopped: no new buys."; none held: "No positions held on this chain."; protection claimed only for anti-rug 'connected': "... Anti-rug still protects 1 held position."; otherwise "<n> held position(s); anti-rug is <state, or 'not reported yet'> on this chain: check the Anti-Rug Monitor." (anti-rug state comes only from pushes, so a fresh page shows "not reported yet" until the first chain_ws_health_change).
- Overview stat cards: Total P&L, Total Exposure and 24h P&L each per currency (ETH and BNB never added together); Risk Exposure has one P&L chart per currency.
- Overview anti-rug tiles (new this slice): one Anti-Rug Monitor tile and one Anti-Rug Dry-Run Review per enabled chain, in GET /api/chains order (then any other chain heard of); "Anti-rug: waiting for the list of enabled chains." before /api/chains answers. A tile with no events reads, by the chain's state: "Anti-rug monitoring is active on <CHAIN>." only when connected; "Anti-rug is armed on <CHAIN>, with no open position to watch."; "Anti-rug is reconnecting on <CHAIN>."; "Anti-rug is NOT protecting positions on <CHAIN>." (disconnected or unprotected); "Anti-rug status on <CHAIN> has not been received yet." (no state yet). The breaker banner (when tripped): "ANTI-RUG HALTED ON <CHAIN> — <n> triggers within <w> h when it tripped" (several: "ANTI-RUG HALTED ON <k> CHAINS"), body "Anti-rug exits are halted on this chain (these chains): a confirmed rug signal will not sell a position until you review the triggers and reset the breaker." A dry-run row whose stored signals do not parse shows "--", an unreadable outcome "outcome unreadable"; the copy button reads "copied" only when the browser took it, "copy failed" otherwise. If any panel cannot render, a red box "The <CHAIN> Anti-Rug Monitor (or dry-run review) failed to render." with Try again replaces just that panel; a render error elsewhere shows "This page failed to render." instead of a blank page.
- Overview position table (new this slice): a position whose value cannot be quoted shows "value unavailable (quote failed)" in Current and "P&L unavailable" (amber, with a tooltip) in P&L, and sorts after every position with a P&L; two positions in one token are two rows, each expanding on its own; the failed-held badge reads "Exit failed — still held (n attempt(s))", or "Exit failed — still held" with no count when none was recorded.
- Overview force-sell dialog (new this slice): pressing Force Sell turns Confirm into "Selling…" with both buttons disabled until the server answers; a second press sends nothing; success closes the dialog; a failure ("Force sell failed: <reason>. The position may still be open. Check the bot logs.") shows inside the dialog, and the old banner at the bottom of the page is gone.
- App.tsx still wraps each route in its own AuthGuard and WebSocketProvider (unchanged in this slice): each page navigation reconnects the socket and re-reads REST.

## Decisions and deviations

- D-541: Task 7's four findings share one behavior commit (Overview.tsx, CircuitBreakerBanner.tsx and FrontrunDistributionPanel.tsx carry several), and Task 8's four share one (Overview.tsx, FrontrunDistributionPanel.tsx), as D-533.
- D-542: A dashboard RED runs the component's own expression with the TypeScript transpiler (fixtures/AUD-DASH-016-dashboard-eval.ts: one expression; JSX becomes the text React would print; a component tag prints nothing), and the fixedBug runs the same expression with the new lib functions bound, so both measure the component's own output; AUD-DASH-024's tile count and AUD-DASH-027's dialog check the wiring in the page's source and drive the module. Real server inputs where the bug's input is a server answer: AUD-DASH-015 (a real failed quote on a real held position) and AUD-DASH-022 (a corrupt row stored in antirug_dryrun_events, answered by the real route); the others use the dashboard's type contracts.
- D-543: AUD-DASH-022's observed outcome text is ", change unknown": the review's "undefined, change unknown" is the JSX source; React prints an undefined child as nothing.
- D-544: ErrorBoundary at the top (around the routes in App.tsx) and around each anti-rug panel on the Overview, so a panel's render error leaves the positions table and Force Sell on screen (the review asked for the top-level one).
- D-545: WR-48's "show the realized part separately" was not added: for an unsold position the pnl field is -(cost + gas), not a realized P&L, so any label would repeat the misleading number.
- D-546: Position.tradeId is number | null; a row with no trade id has no Force Sell button ("No trade id: use Emergency Sell on Chain Controls.") and no anti-rug detail link. Today the server's buy_id is always a number (src/utils/db.ts), so no real row has null; every reader is checked by tsc on dashboard/tsconfig.json.
- D-547: Force Sell: both dialog buttons are disabled while the request runs (closing would hide its outcome); the in-flight state lives in a ref beside the React state, so a second press in the same frame sees the first.
- D-548: The breaker body says what a trip does (src/anti-rug/exitTrigger.ts gate 2 suppresses anti-rug exits until the reset); the old "New positions will open without anti-rug coverage" is dropped. The Telegram alert at trip time ("triggers in last <w>h") is server text, true when sent, unchanged.
- D-549: The anti-rug chains are GET /api/chains' enabled chains, then any chain seen in positions, events or states; with none known, a placeholder (was: a tile for 'eth').
- D-550: AUD-TESTI-042: 60 s per case from the measurements above; the recordings scan's two caches are behavior-neutral (the facts of every recording compared against the old scan).
- D-551: AUD-TESTI-043: the bounded wait is applied to every expectation of a present child log line after a parked request in the file (KP-E1, KP-E2, KP-E3, KP-E4; the finding's recommendation), not to KP-E3 alone; no harness change.
- D-552: The AUD-TESTI-042 and -043 fixes are test(24-28) commits with Fixes: lines (test-only, as slice 2's AUD-TESTI-041), not behavior:.
- Deviation: unit+integration ran twice. The first run: 165 files, 1514/1515: test/unit/sourceTextGate.test.ts (AC-37) failed on my AUD-DASH-025 RED, which read src/api/helpers/positions.ts as text; fixed in df8368c3 (a type-level check); the rerun 1515/1515.
- Deviation: unit source checks that pinned moved text read it from the new modules: test/unit/dashboard/anti-rug/displayComponents.test.ts (Test 36b, the dry-run columns test) and interactiveComponents.test.ts (Test 31), in 1a19c6f1.
- Root-pin guard: run as a scratch copy of the card's block before the first edit and before every commit; it passed every time.

## New and converted test files

- New (each claim a fixedBug with its closes-finding marker): test/realpath/triage/AUD-TESTI-042.test.ts (four claims), AUD-TESTI-043.test.ts, AUD-DASH-016.test.ts, AUD-DASH-017.test.ts, AUD-DASH-024.test.ts, AUD-DASH-022.test.ts, AUD-DASH-015.test.ts, AUD-DASH-025.test.ts, AUD-DASH-023.test.ts, AUD-DASH-027.test.ts.
- New fixture: test/realpath/triage/fixtures/AUD-DASH-016-dashboard-eval.ts (runs one expression of a dashboard component's source).
- Changed: test/realpath/triage/AUD-API-001.test.ts, AUD-API-016.test.ts, AUD-API-017.test.ts, test/realpath/recordingsGuard.test.ts (a limit and its measurements on one case each), test/realpath/recordingsScan.ts (the two caches), test/realpath/exitAttemptKillPoints.test.ts (untilChildOp), test/unit/dashboard/anti-rug/displayComponents.test.ts and interactiveComponents.test.ts.

## Results

- Each finding's own test files, 0 failed, 0 unhandled: AUD-TESTI-042 with the four subject files: 5 files 25/25; AUD-TESTI-043 with exitAttemptKillPoints.test.ts: 2 files 7/7; Task 7's four with test/unit/dashboard: 6 files 96/96 with AUD-DASH-024 not loading (a parse error in my conversion, an unescaped quote), then AUD-DASH-024 alone 1/1 after the fix, both before the commit; Task 8's four with test/unit/dashboard: 7 files 97/97. Each RED matched its recorded observed values before its commit (AUD-TESTI-042 and -043: 2 files 5/5; Task 7: 4/4; Task 8: 4/4).
- check-realpath-mocks: 0 violations (378 files). scripts/check-commit-taxonomy.ts after each behavior commit: RESULT PASS, 0 violations.
- Pinned set (every test/realpath/triage/AUD-API-* and AUD-DASH-* file, 39 files, plus recordingsGuard.test.ts, exitAttemptKillPoints.test.ts and test/unit/dashboard), nothing else running: 44 files, 190/190, 0 failed, 0 unhandled (58 s).
- test/realpath/scenarios alone: 4 files, 22/22, no recording changed.
- unit+integration (D-260), after the last src change: 165 files, 1515/1515, 0 failed, 0 unhandled (212 s; the first run's one failure above).
- Whole realpath project, alone, in the background: 274 files, 1009/1009, 0 failed, 0 unhandled (371 s). This closes slice 3's 994/996 gate.
- tsc --noEmit on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json, one after another: all exit 0. The new and changed realpath test files and fixtures, checked with a scratch strict tsconfig: one error (AUD-DASH-015 routerAddress on the scenario union), fixed in df8368c3; none left.
- check.ts --stage triage: RESULT PASS stage=triage fail=0 pending=0 warn=0.
- No dashboard/src/**/*.js, STATE.md, ROADMAP.md, config.json, state.json or API-SURFACE.md staged. No fork test. No git stash in any form. No temporary worktree. No background run of mine is left.
