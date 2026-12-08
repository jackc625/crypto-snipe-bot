---
phase: 24-capital-safety-fixes
plan: 28
subsystem: api, dashboard
tags: [emergency-sell, websocket, health, risk, chain-stop, schema-18, dashboard, react, vite]

requires:
  - phase: 24-capital-safety-fixes
    provides: 24-26 and 24-27 (blockingMark per chain and wallet, the exit engine's poll re-arm, the nonce authority)
provides:
  - Emergency Sell All job that survives a throwing position, merges positions bought since, reports waiting-for-wallet, and never signs after its budget
  - /api/health/detail (authenticated) for stuck wallets and anti-rug state; per-currency risk and health shapes
  - schema 18 (chain_stop): a chain Stop survives a restart
  - the rebuilt Phase 24 dashboard (noEmit, no stale .js shadows) with the WR-40..WR-53 and IN-41..IN-51 fixes
  - the seeded dashboard, an operator-only tool for checking the dashboard by hand
affects: [24-29, phase-29]

actuals:
  tokens: 122600   # chars/4 over the realized code and test diff 4444567d..HEAD (.planning excluded)
  tasks: 10
  commits: 127     # git rev-list --count 4444567d..54013bca (121 of them tagged (24-28); the rest are the orchestrator's docs(24) slice notes); this SUMMARY's commit is one more
plan_head_before: 4444567de1d56b26d6e276801102138bc600c83c
plan_head_after: 54013bca8c1f3c578d184747d7d88e738621e246

tech-stack:
  added: []
  patterns:
    - "Dashboard decisions as pure functions in dashboard/src/lib/, driven by real-path tests without a renderer"
    - "A dashboard RED runs the component's own expression (TypeScript transpiler); the fixedBug binds the new lib function"
    - "REST hydration guarded by push stamps (an older snapshot never overwrites a newer push)"

key-files:
  created:
    - src/chainStop.ts persistence (table chain_stop, schema step 18)
    - dashboard/src/lib/{antiRugSurfaces,copyText,currencyFigures,dryRunRows,emergencyJob,forceSellDialog,pauseState,positionRows,restHydration,socketLoop,stopNote}.ts
    - dashboard/src/components/EmergencyJobPanel.tsx, ErrorBoundary.tsx
    - test/realpath/operator/seededDashboard.serve.ts, vitest.seeded-dashboard.config.ts, seededDashboardMain.ts
    - .planning/phases/24-capital-safety-fixes/r9/schema-v18.json
  modified:
    - src/api/emergencyJob.ts, src/api/routes/{controls,health,risk,chains}.ts, src/api/server.ts, src/api/ws/handler.ts, src/api/helpers/positions.ts
    - src/exitEngine.ts, src/utils/{db,dbSchema,exitBudget,nonceAuthority}.ts
    - scripts/check-commit-taxonomy.ts, scripts/check-realpath-mocks.ts
    - dashboard/tsconfig.json ("noEmit": true), dashboard/src pages and components

key-decisions:
  - "D-499 (operator ruling): the commit check's Ratifies extends to a behavior commit that cites no ID; 53de0b6b ratified for AUD-EXIT-033 by 5d8be6e9"
  - "D-259: each chain's Stop is persisted (chain_stop) and fails closed when it cannot be read"
  - "D-564..D-568: AUD-DASH-028 through a lib helper; the post-approval rebuild changed only that tooltip (proven by a byte-identical rebuild of the approved source and an unminified diff)"

requirements-completed: [CAP-05, CAP-12, CAP-17]

duration: 2026-11-23 to 2026-12-05 (seven slices; Task 10 on 2026-11-23 and 2026-12-05)
completed: 2026-12-05
status: complete
---

# Phase 24 Plan 28: API and dashboard capital-safety fixes (G6) Summary

**37 findings fixed across the Emergency Sell All job, the API's health/risk/positions/chains routes, a persisted chain Stop (schema 18), and the dashboard (pure lib decisions, per-currency figures, a truthful pause/Stop/anti-rug UI, a rebuild with no stale .js shadows). The operator checked every item by hand on a seeded dashboard and approved.**

## Findings fixed (fix commit)

API: AUD-API-019 `9b8979b9` · -020 `caaa4dd0` · -021 `84dbf255` (an empty commit closing it against 248eab01, D-507) · -022 `abfb6fa2` · -023 `ded0ed06` · -024 `d051c217` · -025 `c770d13f` · -026 `1cde0e76` · -027 `c770d13f` · -028 `335230fa` (completed by `8d59dda0`, D-527) · -029 `10dfa2af` · -030 `8478a91b` · -031 `1375433e` · -032 `82c7e43e` · -033 `ba7e8ad8`.

Dashboard: AUD-DASH-012 `695caca7` · -013 `9feb0636` · -014 `a82fd731` · -015 `f3abf74e` · -016 `1a19c6f1` · -017 `1a19c6f1` · -018 `03d30997` · -019 `b4ca708e` · -020 `c90b2368` · -021 `a82fd731` · -022 `1a19c6f1` · -023 `f3abf74e` · -024 `1a19c6f1` · -025 `f3abf74e` · -026 `d510350e` · -027 `f3abf74e` · -028 `d3d4a381`.

Tests: AUD-TESTI-039 `a9e89a2a` · -040 `1915555a` · -041 `77ef53ca` · -042 `c5913820` · -043 `5da1c082`.

AUD-API-032, AUD-API-033, AUD-DASH-028 and AUD-TESTI-039..-043 were found during this plan and fixed in it. All 37 records read status fixed, with their fix commit in triage. `check.ts --stage triage`: RESULT PASS fail=0 pending=0 warn=0.

## Operator ruling and decisions

- **D-499 (operator ruling):** an exact `Ratifies: <sha>` line on a later behavior commit can now also withdraw a judged ancestor's `behavior-without-id` violation, when the ratifier cites an ID registered in both trees. 53de0b6b is ratified for AUD-EXIT-033 by 5d8be6e9. check:commits passes with 0 violations.
- D-500 53de0b6b's exitEngine change belongs to AUD-EXIT-033. D-501 a withdrawal is keyed by (sha, violation code). D-502 the Ratification record keeps its shape. D-503 self-test case (c) is kept as a fail-closed guard. D-504 AUD-TESTI-039 registered. D-505 the root-pin guard runs as a scratch script.
- D-506 AUD-TESTI-039 recorded RED-then-fix like AUD-TESTI-038. D-507 AUD-API-021 was already fixed by 248eab01: its test was a fixedBug from the start, closed by an empty behavior commit. D-508 AUD-API-019's real throw is a malformed MEV_CONFIRM_WINDOW_MS during retry. D-509 AUD-API-020 merges newly selected rows as queued (addedCount). D-510 waiting-for-wallet is read from the exit's ticket. D-511 AUD-API-023's RED stand-in socket was corrected to destroy itself as net.Socket does. D-512 AUD-API-032 registered. D-513 the pre-send budget check uses the strategies' onSigned hook. D-514 AUD-TESTI-039 moved into Phase 24.
- D-516 AUD-TESTI-040's claim reads the case's AST. D-517 one shared tree scan with a parse cache; limit 180 s. D-518 AUD-API-024's second position is bought a minute later. D-519 queryPrice returns exact bigint; a DEX that cannot be resolved shows as quote-failed on display only. D-520 AUD-API-025 and -027 share one commit, and the mixed totals were removed. D-521 AUD-API-032 is reached only when the private leg signed nothing. D-522 the fallback's budget check runs after signing, before the send. D-523 AUD-API-028 fails closed. D-524 a stand-in WebSocket owner whose pause rejects. D-525 Chain Controls shows the Stop warning. D-526 the db and logger mocks gained the chain_stop statements. D-527 an unreadable chain_stop throws the read's error at the caller. D-528 AUD-TESTI-041 measured against its base.
- D-529 the dashboard REDs read the component source. D-530 real database faults (trigger, renamed table). D-531 pauseStateFromRest applies 200 and 503 only. D-532 the Resume button rules. D-533 AUD-DASH-014 and -021 share one commit. D-534 push order is a counter. D-535 positions publish their currency, and /api/risk/pnl is per currency. D-536 the socket loop is injectable. D-537 the Stop note wording. D-538 5 consecutive 404s mean the job is gone, and GET /api/controls/jobs/current re-attaches. D-539 AUD-TESTI-042 and -043 registered. D-540 slice 3's whole realpath run was not repeated while memory was low (it was closed by slice 4's 1009/1009).
- D-541 Task 7 and Task 8 each use one shared commit. D-542 the dashboard RED and fixedBug run the component's own expression. D-543 AUD-DASH-022's observed text. D-544 ErrorBoundary at the top and around each anti-rug panel. D-545 no "realized part" label. D-546 tradeId is number | null. D-547 Force Sell's in-flight ref. D-548 the breaker body says what a trip does. D-549 the anti-rug chains come from GET /api/chains. D-550 AUD-TESTI-042 gets 60 s per case plus scan caches. D-551 bounded waits for every child-log expectation in the kill-point file. D-552 the test-only fixes are test( commits with Fixes:.
- D-553 AUD-DASH-018's claim reads the tsconfig through TypeScript's parser. D-554 the seeded dashboard has its own Vitest config and a .serve.ts file. D-555 bsc is a stand-in on the eth simulated node. D-556 the real broadcaster in that file only. D-557 Ctrl+C is held for teardown. D-558 a stand-in onRestart. D-559 anti-rug state comes only from the control page. D-560 the pause-write failure is a TEMP trigger. D-561 a sixth position for "waiting for wallet". D-562 AUD-DASH-028 registered. D-563 the fake clock starts at wall-clock time.
- D-564 AUD-DASH-028's RED runs PositionTable.tsx's own `antiRugTooltips.halted` entry. The fix puts the wording in `dashboard/src/lib/antiRugSurfaces.ts haltedBadgeTooltip`, which the fixedBug binds only when the component imports it from there. D-565 the new wording is the finding's recommendation in the banner's words: "Circuit breaker tripped on <CHAIN>. Anti-rug exits are halted until you review the triggers and reset the breaker." D-566 the rebuild after the operator's approval was proven to change only that tooltip (see Rebuild). D-567 the control page's position map shows the address as the table prints it (first 6 ... last 4, lower case) and in full. D-568 "triggers within" counts 2 occurrences on 1 bundle line: slice 5's 1 counted lines, and the second occurrence is the reset dialog's unchanged sentence.

## Schema step (IN-39, D-259)

Version 18 creates `chain_stop (chain TEXT PRIMARY KEY, stopped_at INTEGER NOT NULL)`. The record is `r9/schema-v18.json` (result pass, versions 8..18 asserted).
- `R9 PASS schema 7 -> 18 (expect 18); tables 12, rows equal true, risk facts equal false, kill switch unchanged true, second migration unchanged true, older build refused; trades rows with no dex_name 0 (0 still held); open positions 0; work folder removed true` ("risk facts equal false" is the 7 -> N wei conversion, as in schema-v17).
- `verify-prod-untouched: verdict: untouched | run vpu-20261123T151534-9304-461645 | child exit 0 | manifest: equal | ledger: not required`

## The seeded dashboard (operator tool)

This is the real API server on 127.0.0.1, serving dashboard/dist over a throwaway seeded database at schema 18, inside the railed real-path harness. The login key is made at start. Two chains are seeded (eth, and bsc as a stand-in), with six positions, a tripped bsc breaker and dry-run rows. A control page sets anti-rug states, trips the breaker, fails pause writes, stops the tool, and (since `54013bca`) lists the seeded positions: trade id, chain, address, symbol, and what each row is for. It never starts the bot, never reads .env, never opens data/, and makes no non-loopback connection. No normal run includes it: it is a `.serve.ts` file under its own config. It stays up until Ctrl+C or the Stop button, then deletes its temp database. The one line:

```
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"; cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && node node_modules/vitest/vitest.mjs run --config test/realpath/operator/vitest.seeded-dashboard.config.ts
```

## Task 10: the operator's dashboard checks: APPROVED, every check passed

On 2026-12-05 the orchestrator walked the operator through slice 5's checklist one step at a time on the seeded dashboard. The operator confirmed every check in their own words ("yes i see that", "worked", "it worked", "both as exxpected", "worked as expected", "they all matched"):
1. The served UI is the Phase 24 build (index-BxjcjVEJ.js; the ETH tile's "has not been received yet").
2. Stop and Start, and the Stop note in its three states (connected, reconnecting, not reported yet). Both chains came back to running.
3. The breaker banner "ANTI-RUG HALTED ON BSC — 3 triggers within 1 h when it tripped" and the reset dialog (Reset stays disabled until all three boxes are ticked and RESET is typed; the banner is gone after).
4. The dry-run panel with the corrupt row ("--", "outcome unreadable", "pending", "held, -41.46%"), and the BSC rows.
5. "copied" shows only after a real copy.
6. Per-currency cards, and one P&L chart per currency.
7. Every Anti-Rug Monitor tile state on ETH (armed-no-positions, reconnecting, disconnected, unprotected, connected).
8. The position table (the quote-failed row last with "P&L unavailable", two rows for one token, "Exit failed — still held (3 attempts)").
9. Force Sell ("Selling…"; a second press sends nothing; success closes the dialog; a failure shows in the dialog).
10. Emergency Sell All twice: one job; waiting for wallet, then selling, then sold; failed (still held) for the unquotable row; AUD-EXIT-028's sold-without-a-sale row as known; Hide, then Close; a reload re-attached the same job.
11. Resume twice.
12. The pause failure is shown ("Buying was NOT paused (...)", no banner, and the job still ran).

Deviations of the run:
- (a) Claude Code's low-memory guard stopped the first seeded run after check 6. Checks 1-6, and the ETH "connected" tile state, ran on that first run on 2026-11-23. The tool was restarted fresh on 2026-12-05, and checks 7-12 ran on the second run. The temp database was deleted when it stopped; the first run's leftover temp folder is deleted by the next start, which slice 5 built in.
- (b) The checklist named tokens by their seeded symbols (RPLT, SDB, SDC, SDD, SDE), but the position table shows only addresses, so the orchestrator gave the operator an address-to-trade map during the run. The control page now shows that map (`54013bca`, test-only), so a later run needs no lookup.

## Rebuild after the operator's check (AUD-DASH-028)

`npm --prefix dashboard run build` (Node 22.16.0) built 1681 modules: `dist/assets/index-ClFuXwq3.js` (640 123 bytes, sha256 f124ec51...), `index-CQyK9WZW.css` unchanged. It replaces the approved `index-BxjcjVEJ.js` (640 052 bytes). `git ls-files --others --ignored --exclude-standard dashboard/src` lists nothing (noEmit holds). Vite's chunk-size advisory (over 500 kB) is the bundle's size, unchanged since slice 5.
- Bundle strings: "Anti-rug exits are halted until you review the triggers and reset the breaker." 1; "monitoring is paused" 0; "Buying was NOT paused" 1; "P&L unavailable" 1; "triggers within" 1 line (2 occurrences: the headline and the reset dialog); "has not been received yet" 1.
- Only this tooltip changed. The approved source (7026bc18), rebuilt in the session scratchpad, reproduced the operator-checked bundle byte for byte (sha256 93066363c92131b5..., equal to slice 5's). Unminified builds of the approved source and of 684a8e00 differ only in the `"halted"` tooltip line (`Circuit breaker tripped on ... Anti-rug monitoring is paused until manual reset.` became `haltedBadgeTooltip(chain)`) and the new `haltedBadgeTooltip` function. The unchanged antiRugSurfaces module only moved within the bundle.

## New and converted test files

- New real-path triage tests (each claim a fixedBug with its closes-finding marker): AUD-API-019..-033, AUD-DASH-012..-028, AUD-TESTI-039..-043 (`test/realpath/triage/<ID>.test.ts`).
- New fixtures: test/realpath/triage/fixtures/AUD-API-019-job.ts, AUD-DASH-012-dashboard-source.ts, AUD-DASH-016-dashboard-eval.ts; test/integration/fixtures/cliDefaultUrl.ts, cliDialProbe.ts; test/realpath/migrations/fixtures/schema-v18.json.
- New operator-only files: test/realpath/operator/seededDashboard.serve.ts, vitest.seeded-dashboard.config.ts, seededDashboardMain.ts.
- Changed: pauseCli, health, risk integration tests; txSettle, exitPricing, amountReaders, harness, recordingsGuard (and recordingsScan.ts), exitAttemptKillPoints, migrations golden; AUD-ANTIRUG-005/-008, AUD-SCRIPTS-013, AUD-API-001/-016/-017; unit realpathMockGate, positionsHelper, emergencyJob, commitTaxonomyGate (5 D-499 self-test cases), dashboard anti-rug display/interactive tests; and the 22 db/logger mock files (D-526).
- Harness, rails and test/unit/rails: unchanged.

## Other deviations

- AUD-API-028's fix was written before its RED. It was saved as a patch, the files were restored, the RED was committed, and the patch was re-applied (slice 2).
- A read-only `git stash list` was typed once (slice 2); nothing was stashed.
- Gate re-runs whose cause was found: slice 1 spawnSites (non-literal require, fixed); slice 3's whole realpath run under low memory (AUD-TESTI-042/-043, fixed in slice 4); slice 4 AC-37 source-text gate (fixed in df8368c3).
- Task 10 ran on the seeded test database through the operator tool, never on data/ (as the plan asks).

## Gate results (this slice)

- AUD-DASH-028 alone: 1/1 (RED matched observed; fixedBug after). Every AUD-DASH-* triage file (18) plus test/unit/dashboard: 21 files, 119/119, 0 failed, 0 unhandled.
- unit+integration once: 165 files, 1515/1515, 0 failed, 0 unhandled (207 s).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json: all exit 0. The operator files and the new test also pass a scratch strict tsconfig.
- check-commit-taxonomy RESULT PASS (0 violations); check-realpath-mocks 0 violations (383 files); check.ts --stage triage RESULT PASS.
- Whole realpath project: not run in this slice (the orchestrator runs it next). Slice 5: 275 files, 1010/1010.

## User Setup Required

1. **Live database upgrade to schema 18:** with the bot stopped, run `npm run db:upgrade` (it backs up first). 24-29 records when.
2. **Port 8080:** Docker Desktop holds 127.0.0.1:8080, the dashboard's default port. Before a live run, set DASHBOARD_PORT in .env or quit Docker (AUD-TESTI-039 context).
3. **API shape changes:** /health no longer carries `stuckWallets` or `antiRug`; they are at the authenticated `/api/health/detail`. `/api/risk/exposure`, `/api/risk/limits`, `/api/risk/pnl` and `/health` now publish per-currency shapes. Anything outside the dashboard that read the old fields must change.

## Next

24-29: the operator's live `npm run db:upgrade` to schema 18, plus STATE.md and ROADMAP (not updated here, D-120).

## Self-Check: PASSED

Every fix commit above, 5d8be6e9, df8368c3 and this slice's 7026bc18, d3d4a381, 684a8e00 and 54013bca are ancestors of HEAD. r9/schema-v18.json, the three operator files and test/realpath/triage/AUD-DASH-028.test.ts exist.
