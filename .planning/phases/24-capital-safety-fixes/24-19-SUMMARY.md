---
phase: 24-capital-safety-fixes
plan: 19
subsystem: anti-rug
tags: [anti-rug, circuit-breaker, backfill, http-poller, v3-signals, dry-run, dashboard, sqlite-schema]
requires:
  - phase: 24-18
    provides: dashboard Stop keeps anti-rug armed, chain stop, the emergency job
  - phase: 24-17
    provides: exit attempts (schema 15), the decimals-aware exit probe (probePricePerToken, D-30)
  - phase: 24-07
    provides: the chain WebSocket owner, getLogsChunked, the truthful anti-rug health state
provides:
  - one rug event per removal transaction (one confirm gate, one exit, one breaker count)
  - a failed anti-rug escape retried each block within a per-chain retry window
  - anti-rug catch-up from a processed checkpoint after any gap; chunked anti-rug and DEX HTTP pollers
  - V3 Collect paired only with its own position's Burn; a bounded V3 grace window
  - V3 signal 3 as a sell-impact quote in WETH against the held amount's value (option A, D-42)
  - a persisted circuit-breaker trip (schema 16) with a boot alert and dashboard-only reset
  - server-recorded dry-run detections and their outcome after one hour (schema 17), and the review panel
affects: [24-20, 24-21, 29, 32]
actuals:
  # chars/4 over the realized diff f9e7cb5..a4195c5: 338296 with the re-recorded golden masters and
  # schema fixtures, 122508 without them.
  tokens: 338296
  tasks: 10
  commits: 44
plan_head_before: f9e7cb5fe24ba63df91864ea400575cde1f05d5c
plan_head_after: a4195c56f11378e36fab827ce84d8082515856bf
tech-stack:
  added: []
  patterns:
    - "rug event identity: position key plus the removal transaction (trade:N@0x<8 bytes>), claimed once"
    - "processed checkpoint held below anything still being evaluated; chunked catch-up advancing per chunk"
    - "server-side evidence rows with a later, once-written outcome and an explicit late_ms"
key-files:
  created:
    - src/anti-rug/dryRunOutcomes.ts
    - test/realpath/triage/AUD-ANTIRUG-010.test.ts
    - test/realpath/triage/AUD-DASH-003.test.ts
    - test/realpath/migrations/fixtures/schema-v16.json
    - test/realpath/migrations/fixtures/schema-v17.json
    - .planning/phases/24-capital-safety-fixes/r9/schema-v16.json
    - .planning/phases/24-capital-safety-fixes/r9/schema-v17.json
  modified:
    - src/anti-rug/detector.ts
    - src/anti-rug/events.ts
    - src/anti-rug/exitTrigger.ts
    - src/anti-rug/circuitBreaker.ts
    - src/bot.ts
    - src/utils/dbSchema.ts
    - src/utils/db.ts
    - src/api/routes/antiRug.ts
    - scripts/check-real-db-migration.ts
    - dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
    - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
    - dashboard/src/hooks/useWebSocket.ts
key-decisions:
  - "D-190: Task 7 done as option A under the operator's D-42; the plan's stored-baseline design is not built"
  - "D-198/D-199: a breaker trip is read lazily and at boot; a reset keeps the row with reset_at; only the dashboard resets"
  - "D-179: the DEX HTTP poller skips a gap above maxBackfillBlocks with a [DEX GAP] alert (flagged money rule)"
  - "D-206: the dry-run table also stores the rug event id (one row per rug) and the probe basis"
requirements-completed: [CAP-13, CAP-17]
duration: 5 slices
completed: 2026-11-20
status: complete
---

# Phase 24 Plan 19: Anti-rug event identity, retry, catch-up, V3 signals, persisted breaker and dry-run evidence Summary

**Anti-rug now acts once per rug and keeps retrying until the position is out. It catches up after any gap in provider-sized chunks and reads V3 pools by position and by sell value. A breaker trip survives restarts. Every dry-run detection is recorded on the server, with what happened an hour later, and the dashboard reviews it from there.**

## Findings fixed (11)

| Finding | Fix commit | What changed |
|---|---|---|
| AUD-ANTIRUG-003 | 1b2e2c33 | One rug event per removal transaction: one confirm gate, one exit, one breaker count |
| AUD-ANTIRUG-021 | c6383814 | A V2 LP Transfer is judged by the destination named in its removal's Burn |
| AUD-ANTIRUG-004 | 18d37c13 | A failed escape is retried on each new block within `<PREFIX>_ANTIRUG_RETRY_BLOCKS` |
| AUD-ANTIRUG-005 | 8de801c6 | Catch-up from the processed checkpoint after any gap; a held position is exited once through its rug event (AC-43) |
| AUD-ANTIRUG-018 | 9bdfda16 | The anti-rug HTTP poller reads in provider-sized chunks |
| AUD-BUY-036 | 4cd732c4 | The DEX HTTP poller reads in provider-sized chunks |
| AUD-ANTIRUG-019 | 939f6506 | A V3 Collect consumes only the pending Burn of its own position |
| AUD-ANTIRUG-020 | 27f5eba6 | Repeated V3 Burns extend the grace window to at most 15 blocks after the first |
| AUD-ANTIRUG-006 | 64aeddac | V3 signal 3 is a sell-impact quote in WETH against the held amount's value; V3 signal 2 is dropped |
| AUD-ANTIRUG-010 | 67a5b066 | A breaker trip is persisted (schema 16), survives a restart with one boot alert, and only the dashboard resets it |
| AUD-DASH-003 | 284d784a, 26bbfd70 | Dry-run detections and their 1-hour outcomes are persisted (schema 17) and served; the panel is the server-backed review |

Each finding is recorded fixed with its fix commit. `check.ts --stage triage` passes with fail=0. Under D-120 there are no R2 proof records. The plan's end-of-plan revert proofs, flip gate and census were not run, so the acceptance line "the SUMMARY lists each finding's proof result" is answered by the fix commits above.

## Task 7 (AUD-ANTIRUG-006): option A under the operator's ruling D-42

The plan's stored-baseline design (four new lp_baseline columns and a schema step) was replaced. Signal 3 quotes the WETH out for the whole held amount and for a reference amount (held / 1000). It scales the reference quote up to the held amount's value at the pool price, and trips below 50 percent of that value (D-190 to D-192). There is no stored baseline and no schema step.

Consequence: a liquidity pull that still lets the held amount sell for half its value or more does not trip V3 signal 3. AUD-EXIT-007's V3 anti-rug test now pulls 99.9 percent instead of 95 percent (D-195). At 95 percent the held tokens still sold for about 96 percent of their value, so that test tripped only through the unit bug.

## Schema steps and R9

- Schema 16 (Task 9): `antirug_breaker` (chain, tripped_at, reset_at, events_json). R9 on a copy of the baseline backup: pass (r9/schema-v16.json). The risk facts differ only by the version 9 to 11 steps' intended changes (D-205).
- Schema 17 (Task 10): `antirug_dryrun_events` with three indexes. R9 on a copy of the baseline backup under verify-prod-untouched: pass, verdict untouched (r9/schema-v17.json, run vpu-20261120T124717-23672-61e834). Against v16 only the new empty table and the version fields differ.

## Decisions (D-158 to D-220)

- D-158: the rug event id names the transaction by its first 8 bytes. The full hash would trip the recordings guard.
- D-159: events close on the detector's existing `httpProvider.on('block')` source.
- D-160: the latency case sets confirmBlocks 0 on the loaded config (the parser minimum is 1).
- D-161: an LP Transfer into the pair or to 0x0 waits for its Burn. At block close with no Burn, it is judged by its own `to`.
- D-162: Task order was 1, 3, 2.
- D-163: ARB_ANTIRUG_RETRY_BLOCKS defaults to 1000 (ETH 25, BSC 100, Base 150).
- D-164: a retry does not re-evaluate the signals. The window counts the blocks seen since the escape started.
- D-165: the AUD-EXIT-014 and AUD-EXIT-007 cases were updated to one dispatch per rug.
- D-166: AUD-TX-003's detail now waits for the send.
- D-167: flashbots-v3-anti-rug.jsonl was re-recorded in its own commit c2e0e19a.
- D-168: the recordings scan parses exit_attempts.outcome_json instead of masking its hash.
- D-169: AUD-ANTIRUG-005 backfill-fires-live-exit now follows D-41 (exit if held).
- D-170: the live checkpoint moves on the owner's 30 s heartbeat.
- D-171: a failed backfill is retried on the heartbeat, the reconnect and the next registration.
- D-172: one [ANTI-RUG BACKFILL FAILED] alert per failure streak.
- D-173: a gap above maxBackfillBlocks fails closed as before, now measured from the checkpoint.
- D-174: a backfilled unsafe verdict logs `antirug.backfill.unsafe`. The 'too-late' broadcast is gone.
- D-175: the backfill head is `httpProvider.getBlockNumber()`.
- D-176: the 10 flashbots golden masters were re-recorded. They gained only the checkpoint writes.
- D-177: per-poller in-flight guard on the anti-rug HTTP poller.
- D-178: the 018 and 036 tests end with a control over-range request.
- D-179: the DEX HTTP poller skips a gap above maxBackfillBlocks with a [DEX GAP] alert (flagged).
- D-180: the DEX poller dispatches each chunk's launches as it reads them.
- D-181: the harness AC-01 schema expectation was fixed in 2a295a79.
- D-182: Task order was 8, then 7.
- D-183: the pending-Burn key is the raw indexed topics (pool, owner, tick range).
- D-184: new op `antirug.v3-collect-unpaired`.
- D-185: AUD-ANTIRUG-020's observation window is first Burn + 18.
- D-186: the processed checkpoint is held below the first pending Burn's block.
- D-187: AUD-ANTIRUG-020 is recorded with --test-id AUD-ANTIRUG-019.
- D-188: `_getPendingV3BurnForTesting` returns the newest pending entry.
- D-189: the V3 anti-rug recording was re-recorded for the grace-window fields.
- D-190: Task 7 is option A (from D-42).
- D-191: the reference amount is held / 1000, at least 1 raw unit.
- D-192: a reference quote of 0 trips signal 3 (fail closed).
- D-193: on V3, allowlistHit reports 'unsafe' and ALLOWLIST_EXTRA_V3 has no effect on detection.
- D-194: no concentrated-range case (the harness models V3 as constant product).
- D-195: AUD-EXIT-007's V3 pull is now 99.9 percent.
- D-196: flashbots-v3-anti-rug.jsonl was re-recorded (one more log line; the gate runs one poll later).
- D-197: detectorEvaluator's QuoterV2 mock now depends on the amount.
- D-198: breaker trips are read lazily and at boot.
- D-199: a reset keeps the row with reset_at. A failed reset write answers 500.
- D-200: GET /api/anti-rug/circuit-breaker feeds the banner (useWebSocket.ts changed outside the file list).
- D-201: the breaker's "or CLI" reset claim was removed.
- D-202: `_resetForTesting` marks the trips as read.
- D-203: 34 db mocks gained the five breaker functions.
- D-204: AUD-ANTIRUG-010's RED was committed alone; only `fixed` was recorded.
- D-205: R9 v16 risk facts differ only by steps 9 to 11.
- D-206: the dry-run table also holds rug_event_id (one row per rug) and the probe basis (dex, fee tier, probe amount, decimals).
- D-207: the detection price comes from the position's own probe, bounded by RPC_TIMEOUT_MS. Recording is awaited and never throws.
- D-208: the rug event's block and pool are passed from the detector to the dispatch.
- D-209: buy row 'pending' means held. Any other status means sold (with the last sell's time). No trades row means 'unknown'.
- D-210: `recordDryRunOutcomes(contexts, now)`. A run while another is in flight does nothing. A missing chain is retried for 24 h. A missing probe basis is written price-unavailable at once.
- D-211: the boot run is not awaited. The interval is unref'd and cleared by the shutdown cleanup.
- D-212: a price at detection of 0 or not finite gives change_pct null ('zero-price-at-detection').
- D-213: the route answers 404 for a chain that is not running and 400 for a bad limit. The limit is capped at 1000.
- D-214: the panel refreshes on the new `antiRugActivity` counter and once a minute (WebSocketContext.tsx and Overview.tsx changed outside the file list).
- D-215: AUD-DASH-003 recorded with fix commit 284d784a. 26bbfd70 is the adjacent second fix commit.
- D-216: the AUD-DASH-003 RED boots the real startMultiChainBot in process and answers the allowance read as approve-at-buy left it.
- D-217: the test restarts keep the clock from the stop (AUD-TESTI-034).
- D-218: `connectDashboard` exported from the AUD-BUY-011 dashboard fixture.
- D-219: `fixed` recorded as a separate docs commit. The end-of-plan proofs were not run (D-120).
- D-220: AUD-DASH-011 registered (S3 candidate): the monitor tile's dry-run and suppressed counts always read 0.

## New and converted test files

- Converted to fixedBug: test/realpath/triage/AUD-ANTIRUG-003.test.ts (plus split-removal and latency cases), AUD-ANTIRUG-021.test.ts, AUD-ANTIRUG-004.test.ts (plus the stuck-nonce claim and a five-retries case), AUD-ANTIRUG-005.test.ts (plus failed-backfill-gap-skipped), AUD-ANTIRUG-018.test.ts, AUD-BUY-036.test.ts, AUD-ANTIRUG-019.test.ts (plus matching-collect and single-burn cases), AUD-ANTIRUG-006.test.ts (plus the half-value threshold and the no-lock-suppression cases).
- New: test/realpath/triage/AUD-ANTIRUG-010.test.ts (RED, then fixedBug, plus the dashboard cycle case), test/realpath/triage/AUD-DASH-003.test.ts (3 claims RED, then fixedBug, plus 4 cases), the AC-43 case in test/realpath/wsOwner.test.ts, fixtures AUD-ANTIRUG-003-split.ts and AUD-ANTIRUG-004-retry.ts, and the migrations fixtures schema-v16.json and schema-v17.json with their golden blocks.
- Changed: AUD-EXIT-014, AUD-EXIT-007 (99.9 percent pull), AUD-TX-003, harness.test.ts (schema 15), recordingsScan.ts and recordingsGuard.test.ts, the flashbots recordings, detectorEvaluator and wsReconnectBackfill, twoStageSigint, antiRugBounded, exitFailedHeldMigration (schema 17), displayComponents (panel pins), 34 db mocks.

## Deviations from Plan

- Slice 1: the v3 recording was red at 1b2e2c33 until it was re-recorded in c2e0e19a (D-167).
- Slice 2: the recordings-guard scan fix de05f5c and the harness AC-01 schema-15 fix 2a295a7 were not from this plan's tasks. D-179: the DEX HTTP poller skips a gap longer than maxBackfillBlocks with a [DEX GAP] alert (flagged money rule). AUD-ANTIRUG-005 sub-claim 5 (with confirmBlocks 0 the backfill's exit runs inside the backfill loop) was left unchanged. AUD-ANTIRUG-007 (stacked anti-rug HTTP pollers) stays open for Phase 29.
- Slice 4: Task 7 was done as option A, not the plan's design (above). useWebSocket.ts changed outside the file list. 34 mocks gained the breaker functions. There is no concentrated-range case.
- Slice 5: the dry-run table has 5 extra columns (D-206). recordDryRunOutcomes takes the contexts (D-210). WebSocketContext.tsx and Overview.tsx changed outside the file list (D-214). `fixed` was recorded in its own docs commit, and the end-of-plan R2 proofs, flip gate and census were not run (D-120). AUD-DASH-011 was registered for the tile part of AUD-DASH-003's evidence, which Task 10 did not cover.

## User Setup Required (for 24-20's operator checklist)

- Circuit-breaker banner: on a seeded test database with a tripped breaker, reload the dashboard. The banner shows the chain and since when it is tripped. The reset dialog clears it, and a restart starts the chain untripped with no alert.
- Dry-run review panel: on a seeded test database with recorded dry-run events (local dashboard on 127.0.0.1), reload the page. The panel lists the server-recorded detections with the seven columns (Detected, Token, Pool, Block, Signals, Verdict, Outcome after 1 h) and the counts strip (total, pending, held, sold, price unavailable). It shows no placeholder charts, no inert filter and no live-switch advice.

## Self-Check: PASSED

- FOUND: src/anti-rug/dryRunOutcomes.ts, test/realpath/triage/AUD-DASH-003.test.ts, test/realpath/migrations/fixtures/schema-v17.json, .planning/phases/24-capital-safety-fixes/r9/schema-v17.json, .planning/phases/24-capital-safety-fixes/orchestrator/handoffs/24-19/slice-5.md
- FOUND (ancestors of HEAD): 1b2e2c33 c6383814 18d37c13 8de801c6 9bdfda16 4cd732c4 939f6506 27f5eba6 64aeddac 67a5b066 284d784a 26bbfd70 950e1db4 6ed88854 1f87d496
