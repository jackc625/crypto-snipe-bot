---
phase: 24-capital-safety-fixes
plan: 09
subsystem: risk limits, settings, accounting, dashboard
tags: [envNumber, riskManager, canSnipe, wei, cost-basis, schema-9, schema-10, schema-11, R9, dashboard, D-19, D-20, D-21, D-22, D-23, D-64, D-65]
status: complete

requires:
  - phase: 24-02
    provides: "the shared parser src/utils/envNumber.ts (readEnvNumber, readChainEnvNumber, readOptionalEnvNumber), fixedBug, set-triage, revert-proof, R9 tool, wave gate"
  - phase: 24-05
    provides: "updateTradeStatusById, deleteTradeById (REORG-REVIEW-01), the CONFIRM_DEPTH / NONCE_LOCK keys"
  - phase: 24-06
    provides: "schema 8 (db_meta owner), the D-01 / D-63 process nets, boot escalation of EnvNumberError"
  - phase: 24-08
    provides: "the Wave A gate (e8cc1a7) this plan builds on"
provides:
  - "every numeric risk, config, dashboard, exit and anti-rug key through the one strict parser (boot refuses abc, 10abc, NaN, Infinity, 60s, out-of-range; empty = default); test/unit/envNumberScan.test.ts sweep with one ALLOW entry left"
  - "getRiskLimits(chains?) in src/riskManager.ts: the limits canSnipe enforces, and per chain dailyLoss { lossWei, thresholdWei, pct }"
  - "D-23 one meaning of open: schema 9 (trades.close_kind; landed failed buys back to pending), closeZeroBalancePosition, resume selects pending only, exit-failed badge"
  - "D-21 wei units: schema 10, src/utils/amounts.ts (buyCostWei, sellProceedsWei, soldTokenUnits, gasWei, buyGasWei, positionTokenUnits, weiToEth, SELL_SIDE_ACTIONS)"
  - "D-21 cost basis: schema 11 (trades.buy_gas_wei, position_token_units, buy_trade_id, backfilled), positionCostShares, dailyRealizedLossWei / exposureWeiByChain / exposureWeiByCurrency / exposureWeiCountedFor / pnlEvents in src/riskManager.ts, positionsForRisk in src/utils/db.ts"
  - "canSnipe Check 6: per-chain max capital as a deployment cap (reason max-capital); exposure cap per currency"
  - "dashboard: honest position value (valueWei / valueReason, no high-water-mark fallback), per-chain daily-loss gauges"
  - "src/utils/nativeCurrency.ts leaf module (the one chain -> currency table)"
  - "12 findings fixed with valid R2 proof records in proofs/wave-B/; R9 reports r9/schema-v9.json, schema-v10.json, schema-v11.json"
affects: [24-10, 24-11, 24-12, 24-13, 24-14, 24-15, 24-17, 24-18, 24-19, 24-20, 29]

actuals:
  tokens: 134535
  tasks: 12
  commits: 55
plan_head_before: 50727670717e4f98ccaebe2249e17c1d49da92d4
plan_head_after: 2af85f3461c04fdce3db4b1121ecd09e20f38b7e

tech-stack:
  added: []
  patterns:
    - "one strict parser per numeric key with a spec row (default, range, reason); boot refuses a bad value naming the key"
    - "action- and column-specific amount readers; sums in BigInt over rows, never SQL SUM over wei text"
    - "one share function over rows that survive a close (buy row + buy_trade_id-linked sell-side rows); the closing row takes the remainder; unknown totals fail closed"
    - "a schema step's R9_ASSERTIONS entry recomputes its backfill rule in TypeScript from rows captured before the migration"
    - "statement wrappers (insertTrade, upsertExitState) that keep their .run shape for every caller while adding a column or a same-transaction write"

key-files:
  created:
    - src/utils/amounts.ts
    - src/utils/nativeCurrency.ts
    - test/unit/envNumberScan.test.ts
    - test/realpath/triage/AUD-API-003.test.ts
    - test/realpath/triage/AUD-ANTIRUG-017.test.ts
    - test/realpath/triage/AUD-EXIT-016.test.ts
    - test/realpath/triage/AUD-EXIT-022.test.ts
    - test/realpath/triage/AUD-DB-013.test.ts
    - test/realpath/triage/AUD-DB-014.test.ts
    - test/realpath/triage/AUD-API-016.test.ts
    - test/realpath/triage/AUD-API-017.test.ts
    - test/realpath/triage/fixtures/AUD-ANTIRUG-017-boot.ts
    - test/realpath/triage/fixtures/AUD-DB-013-shares.ts
    - test/realpath/amountReaders.test.ts
    - test/realpath/migrations/fixtures/schema-v9.json
    - test/realpath/migrations/fixtures/schema-v10.json
    - test/realpath/migrations/fixtures/schema-v11.json
    - test/realpath/migrations/fixtures/v11-backfill.ts
    - .planning/phases/24-capital-safety-fixes/r9/schema-v9.json
    - .planning/phases/24-capital-safety-fixes/r9/schema-v10.json
    - .planning/phases/24-capital-safety-fixes/r9/schema-v11.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/ (12 records)
    - .planning/audit/reviews/ENVSENTINEL-REVIEW-01.json
    - .planning/audit/reviews/EXIT017-REVIEW-01.json
    - .planning/audit/findings/AUD-TESTI-034.json
  modified:
    - src/utils/envNumber.ts
    - src/riskManager.ts
    - src/config.ts
    - src/chainRegistry.ts
    - src/preflight.ts
    - src/anti-rug/exitTrigger.ts
    - src/exitEngine.ts
    - src/bot.ts
    - src/utils/dbSchema.ts
    - src/utils/db.ts
    - src/api/server.ts
    - src/api/routes/risk.ts
    - src/api/routes/chains.ts
    - src/api/routes/trades.ts
    - src/api/routes/health.ts
    - src/api/helpers/positions.ts
    - scripts/check-real-db-migration.ts
    - scripts/red-proof-conversions.ts
    - dashboard/src/components/PositionTable.tsx
    - dashboard/src/components/RiskGauge.tsx
    - dashboard/src/pages/Overview.tsx
    - dashboard/src/pages/RiskExposure.tsx
    - dashboard/src/types/api.ts
    - .env.example
    - test/.env.test
    - test/unit/rails/envSentinel.test.ts (D-64, the one authorized rail edit)
    - test/realpath/recordings/ (env snapshot and golden masters, inside their behavior commits)

key-decisions:
  - "D-64 (operator): the rail scrub-coverage test counts the shared parser's settings too (47 -> 124 keys); the only rail edit"
  - "D-65 (operator): AUD-EXIT-017's sold-position-resumed-as-failed claim gets a stricter correct (sold AND the landed sale recorded from chain truth); stays confirmed, owned by 24-17"
  - "Daily loss stays losing-rows-only (a profitable sell-side row does not offset a losing one), now charged on cost basis per row"
  - "A chain whose currency is not known counts against every currency's exposure cap (fail closed)"
  - "Buy gas is recorded from the buy receipt after the position is armed (never delays arming; a failed read leaves NULL, counted 0, op buy.gas.unrecorded)"
  - "The risk formulas moved from src/utils/db.ts into src/riskManager.ts (one share function); db.ts loads rows"
  - "The dashboard position value has no fallback: valueWei null with valueReason quote-failed or position-amount-unknown"

patterns-established:
  - "Wrapper statements keep .run(params) for every caller while adding defaults or a same-transaction write"
  - "An R9 schema step recomputes its backfill from pre-migration rows held in a WeakMap, never written to the report"

requirements-completed: [CAP-06, CAP-17]

coverage:
  - id: D1
    description: "Every numeric risk, config, dashboard, exit and anti-rug key through the one strict parser; boot refuses a bad value naming the key (AUD-DB-001, AUD-API-003, AUD-ANTIRUG-017, AUD-EXIT-016)"
    requirement: CAP-06
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-001.test.ts, AUD-API-003.test.ts, AUD-ANTIRUG-017.test.ts, AUD-EXIT-016.test.ts (fixedBug); test/unit/envNumberScan.test.ts; test/realpath/env/envMatrix.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Decimals-aware dust threshold (AUD-EXIT-022)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-EXIT-022.test.ts#fixed-dust-floor-ignores-decimals"
        status: pass
    human_judgment: false
  - id: D3
    description: "One meaning of open: held positions stay pending, zero-balance resume close, resume and dashboard sells see failed-held positions (AUD-DB-003, AUD-API-001), schema 9 with R9"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-003.test.ts, AUD-API-001.test.ts; test/realpath/migrations/migrations.golden.test.ts; r9/schema-v9.json"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every stored native amount in wei through one amount module (AUD-DB-002), schema 10 with R9"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-002.test.ts; test/realpath/amountReaders.test.ts; r9/schema-v10.json"
        status: pass
    human_judgment: false
  - id: D5
    description: "Cost-basis, per-currency daily loss and exposure with recorded buy gas over rows that survive close (AUD-DB-013), schema 11 with R9"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-013.test.ts (8 claims); migrations.golden.test.ts version 11 describe; r9/schema-v11.json"
        status: pass
    human_judgment: false
  - id: D6
    description: "Per-chain max capital enforced as a deployment cap (AUD-DB-014)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-014.test.ts#max-capital-not-enforced"
        status: pass
    human_judgment: false
  - id: D7
    description: "Dashboard position value honest (AUD-API-016) and per-chain daily-loss gauges (AUD-API-017): API behavior"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-API-016.test.ts, AUD-API-017.test.ts"
        status: pass
    human_judgment: false
  - id: D8
    description: "Dashboard visuals: the amber 'Exit failed — still held' badge and Overview count (Task 7), 'value unavailable (quote failed)' (Task 11), one daily-loss gauge per enabled chain with amber from 75% and red from 100% (Task 12)"
    verification: []
    human_judgment: true
    rationale: "Visual rendering of the dashboard; carried to the operator's verify-work UAT through 24-20's proofs/wave-C/DASHBOARD-CHECKS.md (the plan's <human-check> items, not stops in this autonomous plan); the API behavior behind them is D3 and D7"

duration: 596min
completed: 2026-11-17
---

# Phase 24 Plan 09: Risk Limits and Settings Summary

**Every numeric setting through one strict parser, one meaning of "open", wei everywhere through one amount module, and cost-basis, per-currency risk formulas over rows that survive a close (schemas 9, 10 and 11, each proven on a real-DB copy), with the per-chain capital cap enforced and the dashboard showing only true numbers; 12 findings fixed, each with a valid R2 proof at its own commit.**

## Performance

- **Duration:** 596 min across four executor agents (plan start 2026-11-16T15:35:24Z, end 2026-11-17T01:32Z)
- **Tasks:** 12 of 12
- **Commits:** 55 (5072767..2af85f3, measured from the plan ledger)
- **Files changed:** 76 outside the golden-master recordings and migration fixture JSON (165 with them)

## Accomplishments

- D-19/D-20/D-22 settings: every numeric risk, config, dashboard, exit and anti-rug key is read through `readEnvNumber` / `readChainEnvNumber` / `readOptionalEnvNumber`; `abc`, `10abc`, `NaN`, `Infinity`, `60s` and out-of-range values refuse boot naming the key; empty means the documented default; the dashboard asks `getRiskLimits()` (AUD-DB-001, AUD-API-003, AUD-ANTIRUG-017, AUD-EXIT-016); the dust floor scales with token decimals (AUD-EXIT-022).
- D-23 lifecycle: a held position stays `pending` after a failed exit; resume closes a zero-balance position as `sold` with one zero-proceeds `close_kind 'zero-balance'` row and an alert; the dashboard and resume see failed-held positions with no union (AUD-DB-003, AUD-API-001; ESC-PRE-04 closed).
- D-21 units and formulas: every stored native amount is wei read through `src/utils/amounts.ts` (AUD-DB-002); daily loss on cost basis per row, exposure as the unsold cost, recorded buy gas, per-currency caps, every sell linked to its own buy (AUD-DB-013); `<PREFIX>_MAX_CAPITAL` enforced (AUD-DB-014); honest position value (AUD-API-016); per-chain daily-loss gauges (AUD-API-017).

## Task Commits

| Task | Finding | RED | Fix commit(s) | Proof record | provedAt |
|------|---------|-----|---------------|--------------|----------|
| 1 | AUD-DB-001 | (Phase 23 test) | 8eca3c8 | 369b57c | 8eca3c8 |
| 2 | AUD-API-003 | 33e167d | e65185d | 8f701e2 | e65185d |
| 3 | AUD-ANTIRUG-017 | 24d4ebc | 54535c9 | f1d4995 | 54535c9 |
| 4 | AUD-EXIT-016 | 0b6f2d3 | c024483 | 98662b5 | c024483 |
| 5 | AUD-EXIT-022 | 79a7f5f (+39674a0) | b80f065 | 4ebb9c2 | b80f065 |
| 6 | AUD-DB-003 | (Phase 23 test) | 4355e1b | b1feae1 | 4355e1b |
| 6-7 | AUD-API-001 | (Phase 23 test) | 4355e1b, 65fbf53 (adjacent, AC-14) | 7ab569e | 65fbf53 |
| 8 | AUD-DB-002 | (Phase 23 test) | 1120ee3 | 4f0ed27 | 1120ee3 |
| 9 | AUD-DB-013 | e70bdb8 (+ace1b20) | d72b2dc, e0b56c6, 4ff0e96 (consecutive) | 28e088b | 4ff0e96 |
| 10 | AUD-DB-014 | 06b7901 (+a6b7372) | 20b11a3 | b1eba5a | 20b11a3 |
| 11 | AUD-API-016 | 3a8241f (+682e8eb) | b5949b4 | 23f6b79 | b5949b4 |
| 12 | AUD-API-017 | 5100597 (+ae9f476) | 468bdbe | 6ced5d1 | 468bdbe |

Every proof: RED twice on the finding's labelled assertions only, GREEN twice; `revert-proof.ts --validate` prints PROOF VALID for all 12 at 6ced5d1 (re-validated after the last proof).

Other commits: d86db26, 3e02652, 1f335a4, 4deac5c, 8ca59d3 (ledger re-audit rows); a6ce846 (D-64 ruling), 1fbad69 (the D-64 rail-test edit), 14decd2 / 8bd2104 / bde18bc (D-65 ruling, the stricter claim, its record); 318e63b, fcebd9f, dffc0aa (R9 reports v9, v10, v11); ff96217 and 2af85f3 (test-only repairs, see Deviations); e586ce5 (AUD-TESTI-034 registered).

Flip gates (one per task, D-61): every task `FLIPS OK`, each naming only its own finding (T6-7 named AUD-DB-003 and AUD-API-001), every run untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0. T9 `--since 4deac5c` vpu-20261117T002523-10948-21a43a; T10 `--since 8ca59d3` vpu-20261117T003959-3192-691457; T11 `--since b1eba5a` vpu-20261117T005144-21808-e59917; T12 `--since 23f6b79` vpu-20261117T010402-23372-bad291 (earlier tasks in hand-offs 1-4, all OK).

## End gate (D-61 (e), the plan's one full railed run)

`bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>`, foreground, at 2af85f3:

- outdir: `C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/p09/gate-A-0909b` (GATE-RESULT.json there)
- **GATE_FAIL=0**, verdict pass, head 2af85f3
- files 263 passed of 263 (unit 123, integration 35, realpath 105); tests 1936/1936 (unit 1144, integration 267, realpath 525); no Vitest error
- verify-prod-untouched: verdict untouched, manifest equal, ledger ok, run vpu-20261117T012451-20716-8038f8, nonLoopbackAllowed 0, telegramAllowed 0
- every step ok: tsc x3, check-recordings-compared --run-log, both mock gates, census, red-proof manifest, check:commits, check.ts triage and phase24 --through-wave A (fail=0 pending=74), src/scripts/dashboard clean
- The first end-gate run (at 6ced5d1, outdir `.../p09/gate-A-0909`) was GATE_FAIL=1: 1936/1936 passed but Vitest reported one unhandled rejection; diagnosed and fixed in 2af85f3 (Deviations 7), then the gate was run again (above). Only docs changed after 2af85f3.

## Settings moved to the parser (default, range, reason)

Keys this plan moved (Task 1 risk/config/dashboard, Task 3 anti-rug and the watchdog budget, Task 4 exit); `SIGINT_GRACE_MS`, `RPC_TIMEOUT_MS`, `NONCE_LOCK_*` and `<PREFIX>_CONFIRM_DEPTH` were registered by 24-02 / 24-05 and are listed because 24-09 reads `SIGINT_GRACE_MS` and the bot.ts numerics through the parser now. Ranges are the spec rows of `src/utils/envNumber.ts` (`>0` = 0 refused); no default changed (D-20); `.env.example` and `test/.env.test` carry each key with `(default: X)`.

| Key | Default | Range | Reason (spec description) |
|-----|---------|-------|---------------------------|
| `MAX_OPEN_POSITIONS` | 10 | 0..1000 int | most positions held open at once across all chains; 0 stops every new buy |
| `MAX_TOTAL_EXPOSURE` | 10 | 0..1000000 | most native currency held in open positions at once (per currency from Task 9) |
| `DAILY_LOSS_PCT` | 10 | >0..100 | daily-loss breaker percent of the chain max capital |
| `SNIPE_COOLDOWN_MS` | 30000 | 0..86400000 int | least time between two buys on one chain; 0 means no cooldown |
| `MAX_POSITION_SIZE` | none (optional, `readOptionalEnvNumber`) | >0..1000 | hard cap on native currency per buy; unset = no extra cap |
| `DASHBOARD_PORT` | 8080 | 0..65535 int | 0 lets the OS pick a free port (the start log shows the bound port) |
| `MID_RUN_CHECK_INTERVAL_SEC` | 300 | 10..2147483 | periodic mid-run wallet re-check interval |
| `STALE_WARN_SEC` / `STALE_ERROR_SEC` | 120 / 600 | >0..31536000 | stale-position thresholds |
| `EXIT_GATE_SELL_GAS_BUFFER` / `DELIBERATE_BUY_GAS_BUFFER` | 2 / 2 | >0..100 | base-fee multipliers of the affordability gates |
| `DELIBERATE_BUY_SLIPPAGE_PCT` | 5 | >0..100 | deliberate public buy slippage |
| `DELIBERATE_BUY_PRIVATE_ATTEMPTS` | 2 | 1..10 int | private attempts before the public fallback |
| `WATCHDOG_BUDGET_MS` | 60000 | 1..2147483647 int | watchdog budget per exit submit |
| `SIGINT_GRACE_MS` (24-02 row) | 8000 | 1..2147483647 int | two-stage SIGINT grace |
| `TRAILING_STOP_PCT` / `TRAILING_MIN_PCT` / `TRAILING_MAX_PCT` | 15 / 5 / 40 | >0..99 (MIN <= MAX checked at load) | trailing stop and its adjustment bounds |
| `STOP_LOSS_PCT` | 25 | >0..99 | fixed stop-loss below entry |
| `MEV_SELL_FALLBACK_ATTEMPTS` | 2 | 0..10 int | routine private sell attempts before the public fallback |
| `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` | 15 | >0..99 | anti-rug public-fallback slippage |
| `EXIT_DUST_THRESHOLD_BPS` | 1 | 0..100 int | relative dust term of the original amount |
| `EXIT_ROUTINE_MAX_FAILURES` | 5 | 1..1000 int | failed routine exits before the routine pause |
| `<PREFIX>_SNIPE_AMOUNT` | eth 0.01, bsc 0.05, base 0.005, arb 0.005 | >0..1000 | native currency per buy |
| `<PREFIX>_MAX_CAPITAL` | eth 1, bsc 5, base 0.5, arb 0.5 | >0..1000000 | deployment cap (from Task 10) and daily-loss base |
| `<PREFIX>_MIN_LIQUIDITY` | eth 0.5, bsc 1, base 0.1, arb 0.1 | >0..1000000 | V3 pool liquidity floor |
| `<PREFIX>_GAS_BUFFER` | eth 0.005, bsc 0.003, base 0.0005, arb 0.0005 | 0..1000 | preflight wallet-floor gas buffer |
| `<PREFIX>_BLOCK_AGE_TOLERANCE_SEC` | eth 300, bsc 60, base 30, arb 30 | >0..1e12 | preflight block-age tolerance |
| `<PREFIX>_MAX_BUY_TAX_BPS` / `<PREFIX>_MAX_SELL_TAX_BPS` | 1000 / 1000 | 0..10000 int | buy-gate tax ceilings |
| `<PREFIX>_ANTIRUG_LP_REMOVAL_PCT` | 50 | >0..100 | signal 1 threshold (empty now means 50, never 0) |
| `<PREFIX>_ANTIRUG_CONFIRM_BLOCKS` | 1 | 1..1000 int | confirm blocks before an anti-rug exit |
| `<PREFIX>_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS` / `_WINDOW_HOURS` | 3 / 1 | 1..1000 int / 1..168 int | anti-rug circuit breaker |
| `<PREFIX>_ANTIRUG_GAS_MULTIPLIER` | 2 | 1..5 | anti-rug fee multiplier, with a ceiling |
| `<PREFIX>_ANTIRUG_BACKFILL_CAP_BLOCKS` | eth 10, others 500 | 1..100000 int | getLogs chunk of the backfill |
| `<PREFIX>_ANTIRUG_MAX_BACKFILL_BLOCKS` | 7200 | 1..10000000 int | backfill ceiling before the gap alert |

`.env.example` text corrections and the full spec rows are in the Task 1, 3 and 4 commit bodies (8eca3c8, 54535c9, c024483). `PARTIAL_SELL_TARGETS` is parsed strictly by `parsePartialSellTargets` (whole entry `<n>x:<1..99>`, multiple above 1). `envNumberScan` ALLOW list: one entry left, `src/utils/mevStrategies/flashbots.ts` `MEV_BUY_TARGET_BLOCKS` (a buy-submission knob owned by TH-TX-11 / OD-27 and the Phase 27 typed env schema, OD-63 / AUD-DB-016); no `pendingTask` entry remains. The reconciliation.ts `MEV_*` knobs are read through an env parameter, not literal reads, and stay D-17 (24-12) and Phase 27 territory.

## Schema versions and R9 (each on a copy of the 2026-11-14 baseline backup under verify-prod-untouched, manifest equal, live data/ untouched)

| Version | Change | R9 report | Values before / after on the live copy (2 trades, 0 exit_state rows) |
|---------|--------|-----------|------------------------------------------------------------------------|
| 9 | trades.close_kind; landed 'failed' buys (with an exit_state row) back to 'pending' | r9/schema-v9.json PASS (vpu-20261116T223136-19552-73c523) | no landed failed buy: open positions, exposure and realized loss unchanged; close_kind NULL on every row |
| 10 | every buy amount_in through parseEther (keyed on version, action, column) | r9/schema-v10.json PASS 7 -> 10 (vpu-20261116T231912-13456-389f80) | wei exposure and realized loss equal the pre-migration values converted by hand; sell-side amounts byte-identical |
| 11 | trades.buy_gas_wei, position_token_units, buy_trade_id; backfilled links and totals | r9/schema-v11.json PASS 7 -> 11 (vpu-20261117T001606-11456-7bf2e8), versions asserted 8, 9, 10, 11 | links after: 1 sell-side row linked to its buy, 1 landed buy with its position total, 1 buy row with no recorded gas (an old row, counted 0), nothing unlinked; the pre-version-11 risk facts unchanged |

Each: rows equal, kill switch unchanged, second migration a no-op, the previous build refuses the copy (DB_REFUSED_NEWER_SCHEMA), work folder removed. R9 self-test 15/15.

## RED and mutation runs (section 3 step 4)

- AUD-API-003 RED on the tree after Task 1: 1/1 (routes 4/7/20, canSnipe 3/5/10). AUD-EXIT-022 RED before its fix: 1/1. AUD-DB-013 RED on 4deac5c's code: 8/8 (each claim 0.2 to 2.1 s alone). AUD-DB-014, AUD-API-016, AUD-API-017 RED on their task bases: 1/1, 2/2, 1/1.
- Task 1: red-proof `--group sigint` RED-OK x5 after the grace-knob row moved to `return readEnvNumber('SIGINT_GRACE_MS');`.
- Task 5 plain case decimals-unknown-not-dust: RED under "a failed decimals read falls back to the 6-decimal floor" (line 162, received one exit.failed.but-closed entry).
- Task 7: on 4355e1b's src the two plain AUD-API-001 cases fail (exitStatus absent; a second zero-proceeds close of a sold position); mutations "the resume query keeps the exit_failed_held union" and "the zero-balance close accepts a non-open row" RED; red-proof-bot-wiring Test 31 RED-OK.
- Task 8: amountReaders RED on the parent tree 4/4 (the buy row stores '0.01', expected '10000000000000000').
- Task 9 (golden test): "the backfill links failed buys too" -> expected [17, 16] to equal [17, 15]; "the backfill drops buy.id < sell.id" -> expected [19, 20] to equal [19, 18]; dbSchema.ts restored by sha256.
- Repeatability (AC-10): the 12 triage files and amountReaders.test.ts run three times with the JSON reporter: 38 tests, 31 fixedClaims records, identical each time.

## Decisions Made

- assertEnvNumbers() at boot reads every global key once; readChainEnvSetting keeps the operator's accepted text for parseEther amounts; maxDecimals 18; EnvNumberError reads "KEY (set to v) is not valid" (the old "KEY=v" tripped the recording guard's .env-line rule).
- SNIPE_COOLDOWN_MS keeps 0 as "no cooldown" (tests and fork rehearsals use it), against the plan's "allowZero false where 0 disables the limit".
- envMatrix attributes reads made inside the parser to the calling module; `<PREFIX>_MIN_LIQUIDITY` documented in .env.example / test/.env.test.
- Task 5: a failed decimals read gives threshold 0 (no balance above 0 is dust), logged exit.dust.decimals-unknown, alerted once per streak, not cached; decimals cached per chain:tradeId and forgotten at teardown; the 18-decimal floor rises from 1000 to 1e14 raw units (still below the relative term of any real position).
- Task 6: the exit_state row is the stored evidence a buy landed (buy rows store no received amount); closeZeroBalancePosition refuses a non-pending row (Task 7).
- Task 8: getPnL keeps its ETH field names and adds *_wei text fields; getPnL order timestamp DESC, id ASC; ethNumberToWei converts MAX_TOTAL_EXPOSURE from its shortest decimal text; DAILY_LOSS_PCT kept to six decimals; the CSV export's leading-apostrophe formula guard on negatives is existing behavior.
- Task 9: daily loss stays losing-rows-only per row, now on cost basis; a sell-side row linked to no buy is charged no cost; an unknown total or unknown units take the remainder (fail closed); the closing row of a 'sold' buy takes the remainder; exposure cap per currency, a chain of unknown currency counts against every currency (fail closed); getPortfolioExposure keeps `total` as the display sum of every chain and adds `byCurrency` (no risk check reads `total`); the exposure_cap details text is unchanged; buy gas recorded after arming by recordBuyGas; position_token_units written inside the exit_state upsert's transaction; insertTrade stores buyTradeId NULL for callers that pass none; the risk formulas moved from db.ts to riskManager.ts; the R9 script keeps the pre-v11 formulas (R9_ASSERTIONS[10] compares them) and R9_ASSERTIONS[11] recomputes the backfill from PRE_ROWS; schema-v11.json is the schema recording and the U/V/W rows with their expected values live in fixtures/v11-backfill.ts (as Tasks 6 and 8 kept rows in the test).
- Task 10: Check 6 comes after the five existing rules (risk-gate-refused.jsonl unchanged); reason `max-capital` as the plan names it; getRiskLimits is not given a separate copy of the chain cap: the chains route already reports ctx.chain.maxCapital, the value canSnipe is called with.
- Task 11: the held amount comes from getPnL's held_token_units (position_token_units minus linked sold units); a held amount of 0 is worth 0 without a quote; unrealizedPnl = value + realized_pnl (which counts buy gas).
- Task 12: pct rounds down to two decimals so it reads 100 exactly when the breaker trips; the summed `dailyLoss.used` is gone from /api/risk/limits.

## Deviations from Plan

### Auto-fixed Issues

1. **[Rule 3 - Blocking] chains route integration test (ff96217).** e65185d made test/integration/api/chains.test.ts fail to load (the route now asks the risk manager); repaired test-only, AUD-API-003 cited in prose. Lesson: compare test FILE counts, not only tests.
2. **[Rule 3 - Blocking] TESTU ledger re-audit row for the D-64 rail-test edit (3e02652).** check.ts partial/triage required it.
3. **Task 5 RED token.** The plan's example is a 2-decimal token, but the snipe path refuses decimals < 6 (tokenSafety.ts checkTokenMetadata), so the claim uses a 6-decimal token (50000 raw, 2x:99 leaves 500 raw; fixed floor 1000 vs decimals-aware 100). 10 golden masters re-recorded there changed only `at` times; two unit mocks gained decimals().
4. **[Rule 1 - Bug] Task 7 interim state.** With Task 6's tree and the resume union still in place, a restart while a sold-after-failed-exit position was close-pending resumed it, read zero balance and wrote a second zero-proceeds sell row with a false "drained outside the bot" alert. Closed in 65fbf53 (no union; closeZeroBalancePosition refuses a non-pending row) with a plain case and two mutation REDs.
5. **[Rule 2 - Missing critical] Task 8 fail-closed risk gate.** canSnipe refuses with reason `risk_data_unreadable` (error log) when a stored amount cannot be read, instead of throwing out of the snipe listener into the D-01 net.
6. **[Rule 1 - Bug] Task 9 follow-ups found by the task's flip gate (4ff0e96, the third consecutive AUD-DB-013 fix commit).** d72b2dc made riskManager import chainRegistry (for the currency), which imports the config module, so the risk gate's load exited with the config module (envMatrix AC-28); the currency table moved to the leaf module src/utils/nativeCurrency.ts (CHAIN_TEMPLATES reads it too). The env matrix probes use chain names of unknown currency, which d72b2dc gave their own currency; the fail-closed rule above replaced it, and the daily-loss probe's sell now carries its buy link as every writer does; the env snapshot stayed unchanged. harnessCapture WR-05 expectations list the upsert's position_token_units write. e0b56c6 (the second fix commit) adds the link facts to the R9 report.
7. **[Rule 1 - Bug] Unhandled rejection in the zero-balance resume unit case (2af85f3, test-only).** The first end gate reported "Errors 1": vitest's mockReset cleared Test C's closeZeroBalancePosition and sendCtxAlert mocks, so reading the close's result threw, the resume step rejected and escalate's `.catch` ran on undefined. Present since 4355e1b; earlier task gates read only the Tests and Test Files lines. The production path is unaffected (both functions always return their values). Test C now sets the results and asserts the alert; the gate was re-run (GATE_FAIL=0).
8. **AUD-TESTI-034 workaround.** restartGraph rewinds the fake clock (below), so AUD-DB-013's restart claims step the clock past the pre-restart time (restartKeepingTime).
9. **Tests of earlier findings edited to follow moved readers (prose only, no Fixes:).** AUD-DB-002 (its daily-loss pin counts the buy gas, its exposure pin the unsold share), fixtures/AUD-DB-002-risk.ts (risk manager first; async), AUD-DB-001 + fixtures/AUD-DB-001-limits.ts (async facts), AUD-DB-003, AUD-TX-031 (moneyReaders), amountReaders, harness.test.ts and unit exitFailedHeldMigration (schema 11), unit riskManager and positionsHelper, integration risk.test. No converted `correct` or `actual` text changed.

**Total deviations:** 9 (3 Rule 1, 1 Rule 2, 2 Rule 3, 3 documented adaptations). **Impact:** all required for correctness or to keep the suite honest; no scope creep.

## New finding registered (operator standing instruction 2026-11-11: "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading")

- **AUD-TESTI-034** (S3, capital none, test, owner Phase 29, off-card; e586ce5): `restartGraph` calls `vi.clearAllTimers()`, which in Vitest 4.1.1 is the fake clock's `reset()`, so a restart rewinds Date.now() to the scenario start (measured 1767225612250 before, 1767225600000 after) although its contract says the clock stays. No committed test reads a false result today (sibling check of every caller). No severity change to any other finding.

## Operator rulings recorded this plan

- **D-64** (ENVSENTINEL-REVIEW-01, a6ce846): the rail scrub-coverage test counts the shared parser's settings; 1fbad69 made the key set the union of the literal scan and the parser tables (47 -> 124 keys; 78 parser keys at ff96217, 86 with Task 4) with two self-checks; the only rail edit.
- **D-65** (EXIT017-REVIEW-01, 14decd2): AUD-EXIT-017's `sold-position-resumed-as-failed` claim's `correct` became stricter (8bd2104, recorded bde18bc as a same-outcome confirmed merge citing D-65); it still fails on its label after Tasks 6-12.

## For 24-17

- D-65: the claim passes only when, after a crash right after the bot's own full sell landed, the restart records the buy 'sold' AND a sell row with the landed sell's tx_hash and amount_out equal to the WETH its receipt paid the wallet. D-36's chain-truth records must reconcile a landed sell before the resume falls back to Task 6's zero-balance close, and the alert must then not claim an outside sale.
- Every sell-side row it writes (chain-truth sell rows) must carry `buy_trade_id`; an exit_state rebuild must keep (or write itself) the buy row's `position_token_units` in the same transaction as the first exit_state insert (today the upsertExitState wrapper does it). queryPrice's contract ("total WETH wei out for the given raw token amount") is unchanged; the dashboard depends on it.

## For 24-10 and later plans

- Landed-buy writers record buy gas through recordBuyGas after arming; 24-10's one post-buy transaction must keep position_token_units written with the exit_state seed, and its closed-before-row records must carry buy_trade_id.
- Former 'failed' writers: exitEngine catch path (still held) -> no status write; resume zero-balance -> closeZeroBalancePosition; reorged-out buy (by id) -> unchanged, 'failed' is right; snipe fail-clean / preempted (updateTradeStatus by token+chain WHERE pending) -> unchanged, AUD-BUY-002/-010's (24-10, D-12).
- Task 8 reader inventory (in 1120ee3's body): db.ts getPnL / exposure / daily loss / chart rows, riskManager canSnipe and getPortfolioExposure, risk.ts /pnl and /limits, positions.ts, trades.ts, health.ts; Task 9 moved the formulas to riskManager.ts.
- The exposure cap is per currency; `getPortfolioExposure().total` stays a display sum of every chain (the donut and the Overview card); a per-currency display of that card is left for the dashboard plans (24-18/24-20 UAT can note it).
- Harness limits this plan's tests relied on: AUD-BUY-016 (every landed buy uses eth V2); AUD-TESTI-034 (restart clock).

## Known Stubs

None.

## Threat Flags

None: no new endpoint or trust boundary; /api/risk/limits and /api/positions changed response fields only (behind the existing dashboard auth).

## Issues Encountered

- The Bash tool rejects some quoted heredocs with apostrophes; scripts and commit messages were written with the Write tool.
- Working copies are CRLF for many files; edits used a CRLF-safe helper.

## User Setup Required

None.

## STATE.md fact updates

- The Blockers/Concerns line "ESC-PRE-04 (D-STOP-THE-LINE record, routed to Phase 24)" is updated: fixed by this plan (AUD-API-001 and AUD-DB-003, 4355e1b + 65fbf53, proofs 7ab569e and b1feae1).

## Next Phase Readiness

Ready for 24-10 (buy records and exclusivity). Wave B continues; through-wave stays A until the Wave B gate (24-15).

## Self-Check: PASSED

- Files: src/utils/amounts.ts, src/utils/nativeCurrency.ts, test/realpath/triage/AUD-DB-013.test.ts, AUD-DB-014.test.ts, AUD-API-016.test.ts, AUD-API-017.test.ts, test/realpath/migrations/fixtures/schema-v11.json, fixtures/v11-backfill.ts, r9/schema-v9.json, schema-v10.json, schema-v11.json and the 12 proofs/wave-B records exist.
- Commits 8eca3c8 .. 2af85f3 are ancestors of HEAD (55 measured from the plan ledger).
- All 12 proof records PROOF VALID; end gate GATE_FAIL=0; `git status --porcelain src scripts dashboard test` empty.
