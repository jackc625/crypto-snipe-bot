# 24-28 slice 2 hand-off (Tasks 3-4, plus AUD-API-032 and AUD-TESTI-040)

Executor: sequential, main working tree, Node 22.16.0. Base 5abc85a6. Not the plan's last slice: no SUMMARY.

## Commits (5abc85a6..)

AUD-TESTI-040 (extra item 2, moved into Phase 24):
- eb309e77 test RED (triage test reads the case's AST: limit and full-tree scans; triage confirmed, owner_phase 24)
- 1915555a test(24-28) the fix (Fixes: AUD-TESTI-040): one whole-tree scan, the CLI's own, 180 s limit
- ddd8a22a docs fixed

Task 3:
- 3f023fd0 test AUD-API-024 RED; 8cddb152 test AUD-API-029 RED; 15db0822 test AUD-API-025 RED; a9b924de test AUD-API-027 RED
- d051c217 behavior AUD-API-024 (tradeId = getPnL buy_id); 720a5be3 docs
- 10dfa2af behavior AUD-API-029 (storedPositionDex; queryPrice returns bigint); 9076735b docs
- c770d13f behavior AUD-API-025 + AUD-API-027 (24h P&L from the sell events, every figure per currency); b8b95245 docs

AUD-API-032 (extra item 1):
- e1472132 test RED; 82c7e43e behavior (budget re-checked after the fallback sell is signed, before any send); f53296e4 docs

Task 4:
- 3e42c1c9 test AUD-API-028 RED; 335230fa behavior (schema 18 chain_stop; a rejected pause still answers ok and broadcasts); 16309f32 docs R9 record r9/schema-v18.json; 5bb725fd docs fixed
- 8d59dda0 behavior (Pinned-by AUD-BUY-005.test.ts): an unreadable saved stop is the read's error at the caller, not every chain read stopped (the whole realpath run's AUD-BUY-005 failures, D-527); harness.test.ts and AUD-SCRIPTS-013.test.ts pin schema 18

AUD-TESTI-041 (new, found by the whole realpath run, fixed in this slice):
- 69886979 test RED (registered with it: finding file and triage test, triage confirmed); 77ef53ca test(24-28) the fix (Fixes: AUD-TESTI-041); 2e485d25 docs fixed

Also: 88bd8947 docs register AUD-API-033 (new, S3, candidate, owner 24); this hand-off, docs(24-28).

## Findings

- Fixed (triage fixed, fix_commit): AUD-TESTI-040 (1915555a), AUD-API-024 (d051c217), AUD-API-029 (10dfa2af), AUD-API-025 and AUD-API-027 (c770d13f), AUD-API-032 (82c7e43e), AUD-API-028 (335230fa; 8d59dda0 completes it, D-527), AUD-TESTI-041 (77ef53ca). check.ts --stage triage RESULT PASS fail=0 pending=0 warn=0 after each.
- New and fixed: AUD-TESTI-041 (S4, capital none, owner 24): test/realpath/triage/AUD-ANTIRUG-005.test.ts "failed-backfill-gap-skipped" had no limit of its own (realpath default 15 s) and takes 8.5-10.5 s alone; it timed out in both whole realpath runs of this slice. Now { timeout: 60_000 }.
- New: AUD-API-033 (S3, capital none, candidate, owner 24): the Overview "Total P&L" card adds the open positions' P&L of every chain (ETH and BNB) into one number, and GET /api/risk/pnl sums every sell event across chains into one series; the sibling of IN-38 that Task 3's per-currency fix leaves. Not in any slice's task list: the orchestrator places it.

## For 24-29 (the operator's live upgrade)

- New schema version: 18 (CURRENT_SCHEMA_VERSION; step 18 creates chain_stop (chain TEXT PRIMARY KEY, stopped_at INTEGER NOT NULL), empty at migration; R9_ASSERTIONS[18], R9_TABLES_CHANGED_BY[18] = ['chain_stop']).
- R9 result line: `R9 PASS schema 7 -> 18 (expect 18); tables 12, rows equal true, risk facts equal false, kill switch unchanged true, second migration unchanged true, older build refused; trades rows with no dex_name 0 (0 still held); open positions 0; work folder removed true` (risk facts equal false is the 7 -> N wei conversion its entries 9-11 assert, as in r9/schema-v17.json).
- verify-prod-untouched verdict line: `verify-prod-untouched: verdict: untouched | run vpu-20261123T151534-9304-461645 | child exit 0 | manifest: equal | ledger: not required | summary C:\Users\jackc\AppData\Local\Temp\crypto-snipe-bot-rail-ledger\vpu-20261123T151534-9304-461645\summary.json`
- The record: .planning/phases/24-capital-safety-fixes/r9/schema-v18.json (result pass, versions asserted 8..18). Nothing opened data/ through SQLite; npm run db:upgrade was not run.

## For slice 3 (Tasks 5-6: pause truth, job panel, socket lifecycle, Stop note)

- dashboard/src/pages/ChainControls.tsx: handleStopConfirm now reads the Stop reply's body on 200 and shows `data.warning` (a string) on the chain's card through setChainWarnings (Task 4, AUD-API-028). Task 6's Stop note (WR-42) lands in the same handler; the Start handler is unchanged.
- POST /api/chains/:name/stop answers `{ ok: true, chain, status: 'stopped' }`, plus `warning` (one string, '; '-joined) when the stop could not be saved or pause('dex') rejected; it always broadcasts chain_status_change once the chain is stopped. POST /:name/start answers 500 `{ error: 'The saved stop could not be cleared (...); the chain stays stopped' }` when the chain_stop row cannot be deleted; otherwise as before.
- src/chainStop.ts: markChainStopped returns `{ changed, saved, error? }` (was boolean), markChainStarted `{ changed, error? }`. The set is seeded from chain_stop on first read (op chain.stop.restored, warn); while the table cannot be read isChainStopped throws that read's error (op chain.stop.read-failed), Stop still stops the chain in memory, Start is refused, and the HTTP poll tick (src/bot.ts) is skipped (op dex.poll.stop-read-failed). _resetChainStopForTesting also deletes the saved rows of the test database. chainStop now imports src/utils/db: any unit/integration test that mocks src/utils/db and reaches a buy entry point, the Telegram routing or the chains route needs `listChainStops: { all: () => [] }, insertChainStop: { run }, deleteChainStop: { run }` in the mock (plain functions; without them every chain reads stopped and buys are refused), and a logger mock that loads the real db needs top-level info/warn/error/debug. Every current mock has them (22 files, in 335230fa).
- New pure module dashboard/src/lib/currencyFigures.ts (no imports): exposureCardText, dailyPnLCardText, exposureCenterLines. Overview's Total Exposure and 24h P&L cards and ExposureDonut's center text use it. A realpath test can import it (AUD-API-027.test.ts does); it has no stale .js copy.
- API shapes changed (Task 3): GET /api/risk/exposure `{ byChain, byCurrency }` (no `total`); GET /api/risk/limits `exposureLimit: { usedByCurrency, max }` (no `used`); GET /health `positions: { open, totalExposureByCurrency, dailyPnLByCurrency }` (no totalExposure, dailyPnL); dashboard/src/types/api.ts follows. GET /api/positions: tradeId is the row's own buy id; valueWei is the exact integer; a row with no dex_name (or a DEX not configured) has valueWei null, valueReason 'quote-failed'.
- src/exitEngine.ts: queryPrice returns `Promise<bigint | null>` (only the positions helper calls it). executePublicFallbackSell / executePublicFallbackSellV3 take a last `beforeSend` argument; executeFullSell passes `fallbackBeforeSend` (budget.check() then budget.markSellSigned()) for a dashboard sell.
- Dashboard rebuild (Task 9) note: dashboard/src still holds the stale .js copies (Overview.js, ChainControls.js, RiskExposure.js, components/*.js ...); none was staged. If a resolver prefers .js over .tsx, the rebuilt dashboard would serve the old pages; worth a check when Task 9 builds.

## Decisions and deviations

- D-516: AUD-TESTI-040's RED claim reads the unit case's own AST (its declared limit and the full-tree scans its body makes: collectReachedFiles, run([]) / quietRun([]), scanRealpathTree) against the recorded full-run time (64.2 s for two scans, so 32.1 s per scan); the one-scan time is measured and logged, not claimed, because the realpath project's own load changes it. A source read of a test file: the case's limit and body are the defect.
- D-517: AUD-TESTI-040's fix cuts the work three ways: one scan shared by the CLI and the case (scanRealpathTree + reportTreeScan in scripts/check-realpath-mocks.ts), each file parsed once (a parse cache shared by collectReachedFiles and checkRealpathMocks), each folder-and-specifier pair resolved once per collect. The reached list was compared file for file with the old implementation: the same 338 files. The case no longer runs the CLI's run([]) a second time; it pins the CLI's default root and config values (REALPATH_ROOT, the newly exported REALPATH_CONFIG) and checks the report line and exit code. Limit 180 s. Measured alone: before 10.1 s (the case, two scans; one scan 7.5 s in the triage test), after 6.0 to 6.4 s; under the full unit+integration run: see Results.
- D-518: AUD-API-024's second position is a copy of the first's buy row bought a minute later (getTradeIdForPendingToken orders by timestamp; a same-second copy tied and returned the older id); the ids are compared in ascending order (getPnL lists the newest buy first).
- D-519: AUD-API-029: queryPrice returns the exact bigint; currentPrice and unrealizedPnl stay Number(wei) / 1e18 (AUD-API-016's fixedBug compares that exact float). A row whose DEX storedPositionDex cannot resolve is only shown as quote-failed by the GET route: it is not alerted or marked failed-held from a display read (the sell paths do that). test/realpath/exitPricing.test.ts's float valueWei pin and the unit "falls back to first V3 dex" case pinned the bug; their counterparts assert the exact wei and no quote.
- D-520: AUD-API-025 and AUD-API-027 share one behavior commit (health.ts, api.ts and Overview.tsx carry both). The 24h P&L is also per currency (dailyPnLByCurrency, each enabled chain's currency listed at 0), since pnlEvents adds ETH and BNB as IN-38 describes; the mixed figures were removed (total, exposureLimit.used, positions.totalExposure, positions.dailyPnL), not kept beside the per-currency ones. Sibling sites fixed with it: /health's totalExposure and the exposure donut's center text. The Total P&L card and /api/risk/pnl are AUD-API-033.
- D-521: AUD-API-032 is reached only when the exit's private leg signed nothing (a not-landed escalation with no signed attempt): with a private sell signed, the job reads "settling" at its budget and does not give the row up, so a fallback after the budget is the exit still selling, not this finding (first RED attempt, recorded in the triage note). The RED refuses the private strategy's nonce read once.
- D-522: AUD-API-032's check runs right after the fallback sell is signed and before rec.onSigned and the broadcast (and inside the takeover path's onSigned), not before the signature: signing is local, and this way nothing awaits between the check, marking the sell signed and the send, as the private sell's onSigned does since AUD-API-022. The fallback's own approval (sent only when the allowance is short, by token.approve in one call) is not re-checked: it sells nothing.
- D-523: AUD-API-028 fails closed: a Stop whose row cannot be written stays stopped in this process with a warning; a Start whose saved stop cannot be read or deleted is refused; an unreadable table is handled per D-527. The boot is unchanged: a stopped chain's WebSocket DEX subscriber still attaches at boot and its launches are refused at the claim step (buy.skip.chain-stopped), its HTTP poller does not start (begin() reads isChainStopped), and Start's resume('dex') is idempotent. The restored stops are logged (chain.stop.restored), not alerted (chainStop has no chain context).
- D-524: AUD-API-028's second case drives the real route over a copy of the scenario's context with a stand-in WebSocket owner whose pause rejects: the real owner's pause cannot reject (runDetach contains detach errors). The broadcast is read from the harness broadcaster (harnessState().broadcasts).
- D-525: ChainControls.tsx (outside Task 4's file list) shows the Stop warning, so the operator sees it.
- D-527: First version (335230fa) read every chain as stopped while chain_stop could not be read. The whole realpath run then failed AUD-BUY-005's four cases: they close the database so a buy handler's first database read rejects and prove that rejection is contained, and the handler's first read is now the stopped-set seed, which swallowed the error and refused quietly. 8d59dda0 makes an unreadable seed throw the read's error at the caller instead (the same as any other failed database read there: the buy handler rejects and is contained, alerted; a deliberate buy is refused; gramjs catches a Telegram handler's throw), wraps the HTTP poll tick's check (an un-awaited tick must not reject: skipped and logged), keeps Stop stopping in memory and refuses Start. Both refuse every buy; the second is loud and keeps AUD-BUY-005's contract.
- D-528: AUD-TESTI-041 was measured against the slice's base before fixing it: the case alone took 8.5 s and 9.1 s at 5abc85a6 (a temporary detached worktree in the session scratchpad with a junction to node_modules, removed right after, junction first) and 9.4 s and 10.5 s at HEAD, so no change of this slice made it slow; it is the project default, not the code. Registered and fixed here (a small test-only change; 24-29 runs the whole realpath project) rather than left for later.
- D-526: The unit/integration database and logger mocks that reach chainStop gained the chain_stop statements and top-level logger levels (22 files, in the fix commit), since chainStop now loads the db module and reads fail closed; test/unit/db/exitFailedHeldMigration.test.ts expects schema 18.
- Deviation: AUD-API-028's fix was written before its RED test. It was saved as a patch in the session scratchpad, the four source files restored with `git checkout -- <file>`, the RED run and committed at HEAD's code (3e42c1c9), and the patch re-applied unchanged; the fix commit is 335230fa.
- Deviation: I once ran `git stash list` (a read-only listing, typed by mistake while composing a command). No stash was created, applied or dropped.
- Root-pin guard: run as a scratch copy of the card's block before the first edit and before every commit; it passed every time.

## New and converted test files

- New (each a fixedBug with its closes-finding marker): test/realpath/triage/AUD-TESTI-040.test.ts, AUD-TESTI-041.test.ts, AUD-API-024, -025, -027 (two claims), -028 (two claims), -029 (two claims), -032 .test.ts.
- New fixture: test/realpath/migrations/fixtures/schema-v18.json (generated from the real migration on an empty database with the golden test's own describeSchema; the only differences from schema-v17.json are user_version 18 and the chain_stop table).
- Changed: test/realpath/triage/AUD-ANTIRUG-005.test.ts (the gap case's own 60 s limit), test/realpath/harness.test.ts and test/realpath/triage/AUD-SCRIPTS-013.test.ts (schema 18 pins), test/unit/realpathMockGate.test.ts, test/unit/positionsHelper.test.ts, test/realpath/exitPricing.test.ts, test/realpath/amountReaders.test.ts, test/integration/api/health.test.ts, test/integration/api/risk.test.ts, test/realpath/migrations/migrations.golden.test.ts (recording v18, version 18 cases, the v15/v16 copies drop chain_stop), the 22 mock files of D-526.

## Results

- Each finding's own test file after its fix, 0 failed, 0 unhandled: AUD-TESTI-040 1/1, AUD-API-024 1/1, AUD-API-029 2/2 (with exitPricing.test.ts and AUD-API-016.test.ts: 3 files 15/15), AUD-API-025 + AUD-API-027 + amountReaders.test.ts 3 files 7/7, AUD-API-032 with AUD-API-022 2/2, AUD-API-028 2/2, AUD-TESTI-041 with AUD-ANTIRUG-005 4/4. Each RED run matched its recorded observed values before its commit.
- Task 3 verify (the four files together): 4 files, 6/6. Task 4 verify: AUD-API-028 + test/realpath/migrations 2 files, 34/34; the R9 command as written: exit 0, verdict untouched (lines above).
- Unit tests mocking src/utils/db, src/exitEngine or src/api (45 files) after each fix: 45 files, 380/380 each time; after the chain_stop mocks and D-527, with the chainStop-path files: 48 files 403/403 (unit), 13 files 108/108 (integration). check-signing-census: 27 sites (locked 15, unlocked 12), 0 problems. check-real-db-migration --self-test: PASS (25/25). check-realpath-mocks: 0 violations (346 files).
- Pinned set (every AUD-API-*, AUD-DASH-*, AUD-EXIT-* triage file, AUD-ANTIRUG-002/-003/-004/-018/-038, exitAttemptKillPoints, AUD-TX-002/-032/-036..-051 present, test/realpath/migrations, AUD-TESTI-040): 92 files, 267 tests, 0 failed, 0 unhandled (before 8d59dda0; its files rerun in the whole realpath run below).
- test/realpath/scenarios alone, nothing else running: 4 files, 22/22, no recording changed (twice: before and after 8d59dda0).
- unit+integration (D-260), final, after the last src change: 165 files, 1515/1515, 0 failed, 0 unhandled (240 s). The first run, before 8d59dda0, was also 165 files 1515/1515.
- AUD-TESTI-040 measurements of the gate case: alone 10.1 s before the fix, 6.0 to 6.4 s after; under the full unit+integration run 64.2 s before (slice 1, timed out at 60 s), 26.95 s and 22.7 s after (the two runs above), against its 180 s limit.
- Whole realpath project, alone, in the background: first run 255 files, 977 passed, 7 failed (harness.test.ts and AUD-SCRIPTS-013.test.ts pinned schema 17; AUD-BUY-005's four cases, D-527; AUD-ANTIRUG-005's gap case timed out, AUD-TESTI-041); second run after 8d59dda0: 255 files, 983 passed, 1 failed (the AUD-ANTIRUG-005 gap case timed out again at 15 045 ms); final run after AUD-TESTI-041's fix: 256 files, 985/985, 0 failed, 0 unhandled (442 s; the gap case 15.8 s under its 60 s limit).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json: all exit 0. scripts/check-commit-taxonomy.ts after every behavior commit and at the end: 0 violations. check.ts --stage triage: RESULT PASS stage=triage fail=0 pending=0 warn=0.
- No dashboard/src/**/*.js, STATE.md, ROADMAP.md, config.json, state.json or API-SURFACE.md staged. No fork test. The temporary worktree (D-528) is removed; no background run of mine is left.
