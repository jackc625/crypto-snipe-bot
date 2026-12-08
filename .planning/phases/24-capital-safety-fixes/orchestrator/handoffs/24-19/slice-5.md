# 24-19 slice 5 hand-off: Task 10 (AUD-DASH-003) fixed with schema 17; plan SUMMARY written. PLAN COMPLETE

## Commits
- ab0ce40e test(24-19): AUD-DASH-003 RED the server keeps no dry-run detection and measures no outcome after one
- 284d784a behavior(24-19): every anti-rug dry-run detection is recorded on the server with its signals and probe price, and its outcome an hour later (Fixes: AUD-DASH-003)
- 26bbfd70 behavior(24-19): the dashboard's dry-run review lists the server-recorded detections and their outcome after an hour (Fixes: AUD-DASH-003; adjacent to 284d784a)
- 950e1db4 docs(24-19): R9 schema v17 (dry-run evidence)
- 6ed88854 docs(24-19): record AUD-DASH-003 fixed
- 1f87d496 docs(24-19): register AUD-DASH-011 (the Anti-Rug Monitor tile's dry-run and suppressed counts always read 0), S3
- (this file) docs(24-19), then the plan SUMMARY

## Findings fixed
- AUD-DASH-003 (fix 284d784a, panel 26bbfd70). Schema 17 adds `antirug_dryrun_events`. The dry-run path (exitTrigger) writes one row per rug event: signals with measured values, verdict, trades row, pool, the rug event's block, and the exit monitor's probe price (null when the probe fails). `src/anti-rug/dryRunOutcomes.ts` `recordDryRunOutcomes` writes each row's outcome once it is an hour old: held or sold (with the sell time), the price then, change_pct and late_ms. startMultiChainBot runs it once after the anti-rug resume, then every 5 minutes; the shutdown cleanup clears the interval. `GET /api/anti-rug/dry-run-events/:chain` serves the rows. The panel is now the dry-run review table with the five counts. The placeholder charts, the inert filter and the live-switch advice are gone. R9 v17: pass.
- `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0 after the record and after the new registration.

## Decisions and deviations (D-206 onward)
- D-206: the table has 5 columns beyond the plan's list, plus 3 indexes. `rug_event_id` gives one row per (chain, rug event), so a rug that the boot's backfill re-detects after a restart is not counted twice. `dex_name`, `fee_tier`, `probe_amount_raw` and `token_decimals` hold the probe the detection price was taken with, so the 1-hour price is measured the same way even after the position closed and its exit_state row is gone.
- D-207: the detection price comes from probePricePerToken on the position's own probe (live exit state, else its exit_state row), bounded by RPC_TIMEOUT_MS. The dry-run path awaits the recording, so the row exists when the dispatch returns; the recording never throws.
- D-208: the rug event's block and pool are passed from detector to escape to dispatch (`eventBlock`, `pool` in the new AntiRugDispatchOptions). When a later rug event takes over an escape, its block replaces the earlier one.
- D-209: how the position is read: buy row 'pending' means held. Any other status means sold, with the last sell row's time in ms. No trades row (an intent position, or a missing row) means 'unknown'.
- D-210: `recordDryRunOutcomes(contexts, now)`, not the plan's `(now)`: it cannot quote without the chain contexts. A run while another is still in flight does nothing. A chain or DEX that is not running is retried at later starts and written price-unavailable after 24 h. A row with no probe basis is written price-unavailable at once.
- D-211: the boot run is not awaited, so its quotes never hold up the boot. The interval is unref'd, kept in the shutdown resources and cleared by the cleanup.
- D-212: a price at detection of 0 or not finite (a drained pool) gives change_pct null with change_reason 'zero-price-at-detection'. This follows the same rule as a missing price: no change is invented.
- D-213: the route answers 404 for a chain that is not running (as the other anti-rug routes do) and 400 for a limit that is not a whole number of 1 or more. A limit above 1000 is capped.
- D-214: the panel's refresh signal is a new useWebSocket counter, `antiRugActivity`. It moves on antirug_state_update (what the dry-run path broadcasts), on antirug_event and on each connect. The panel also refetches once a minute, so outcomes written later appear. WebSocketContext.tsx (the context type) and Overview.tsx (the panel no longer takes `events`) changed outside the plan's file list.
- D-215: AUD-DASH-003 was recorded with `--fix-commit 284d784a`, the commit whose claims flip. 26bbfd70 is the adjacent second fix commit and is named in the note. The finding was already status confirmed, so only `fixed` was recorded (as D-204).
- D-216: the RED test boots the real startMultiChainBot in process, because claims 2 and 3 need the boot's own job. The old route fell through to the SPA catch-all (dashboard/dist exists here: AUD-API-018), so the test reads "no events" from any answer that is not JSON. The test answers the token's allowance read as the chain would after approve-at-buy, because past the 30-minute urgency deadline the exit monitor starts its routine sale.
- D-217: the test's restarts keep the clock from the stop. restartGraph rewinds the fake clock to the scenario start (AUD-TESTI-034).
- D-218: `connectDashboard` is now exported from test/realpath/triage/fixtures/AUD-BUY-011-dashboard.ts, a triage fixture outside harness/**.
- D-219 (deviation): the plan has `fixed` recorded inside commit B. Under D-120 it is a separate docs commit. The end-of-plan R2 proofs, the flip gate and the signing census were not run (D-120).
- D-220: AUD-DASH-011 registered as S3 candidate. The Anti-Rug Monitor tile's "Dry-run events today" and "Suppressed today" counted pushes that no server code sends, so they always read 0. This was part of AUD-DASH-003's evidence but not of Task 10's scope, and it is now the remaining part. Suggested for Phase 29.
- Root-pin guard: the card's script, extracted verbatim to the scratchpad and run before the first edit and before every commit. PIN-OK each time.

## Tests run
- RED at ab0ce40e: AUD-DASH-003.test.ts 3/3 knownBug, 0 unhandled.
- After the fix: AUD-DASH-003.test.ts 7/7, migrations 29/29.
- Unit + integration: 166 files, 1524 tests; 1518 passed, 0 unhandled. The 6 failures were the old panel source pins, read mid-run from the working-tree panel; they were re-pinned in 26bbfd70. After that: test/unit/dashboard 3 files, 93/93.
- Unit runs after the fix: antiRugBounded and twoStageSigint 8/8.
- Realpath, every file that reaches the dry-run path, the boot or the anti-rug dispatch, plus migrations (flashbots scenarios excluded): 44 files, 298 tests, 0 failed.
- flashbots-v2 + flashbots-v3 + recordingsGuard, run alone: 3 files, 24/24. No re-record needed.
- tsc --noEmit (root and dashboard): 0 errors. check-real-db-migration --self-test: 20/20. R9 v17 under verify-prod-untouched: pass, verdict untouched, manifest equal, no r9-work folder left.
- Panel greps: ANTIRUG_LIVE_EXECUTE 0, `data: [0, 0, 0]` 0, dry-run-events present.

## New and converted test files
- New: test/realpath/triage/AUD-DASH-003.test.ts. Its 3 claims went from RED to fixedBug. 4 plain cases: one row per re-detected rug; a position sold within the hour reads 'sold' with its sell time; no price at detection gives change_pct null (never 0); a failing quote stays pending, then reads price-unavailable after 24 h. Claim 1 also checks the row fields and the route's limit.
- New: test/realpath/migrations/fixtures/schema-v17.json. migrations.golden.test.ts gains a version 17 block (3 cases), and the v16 block drops the newer table.
- Changed: test/unit/bot/twoStageSigint.test.ts (counts the cleared outcome interval), test/unit/exitEngine/antiRugBounded.test.ts (mocks dryRunOutcomes), test/unit/db/exitFailedHeldMigration.test.ts (schema 17), test/unit/dashboard/anti-rug/displayComponents.test.ts (re-pinned for the review), test/realpath/triage/fixtures/AUD-BUY-011-dashboard.ts (export).

## What the next plan needs
- Schema is 17 (r9/schema-v17.json committed). For 24-20's operator checklist: the breaker banner (since-when, reset), and the dry-run review panel on a seeded test database after a page reload: the seven columns, the counts, no placeholder charts, no inert filter, no live-switch advice.
- AUD-DASH-011 (tile counts) and AUD-API-018 (SPA catch-all on unknown /api paths) are open for Phase 29.
