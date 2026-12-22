# Phase 28: the fake list (AC-23)

Started by 28-14. Each of the 83 files Table B of 28-RESEARCH.md names (81 that fake a module, measured by the fake-ban gate at 28-14, plus the 2 gate self-tests) and its outcome: rewritten, merged into a named test, deleted, or not a fake. A rewrite plan updates its file's row in the same commit that rewrites it and removes the file's entry from `PENDING` in `scripts/check-realpath-mocks.ts` (28-EXECUTION-RULES.md section 7). Outcome values: pending, rewritten, merged into <file>, deleted, not a fake.

Columns: cases (static `it`/`test` count, Table B) · banned modules (what the file fakes, from the gate's PENDING reason: `src/` paths without the `src/` prefix, packages by name; spy and cast counts where the gate also flags those) · open findings that name the file · planned destination (28-EXECUTION-RULES.md section 7: **RP** = needs the fake chain, so `test/realpath/modules/<domain>/` or, for a whole-bot wiring test, `test/realpath/wiring/`; **stay** = pure logic or database, fakes removed in place) · owning plan · outcome · new path.

## The 83 files

| Old path | Cases | Banned modules | Findings | Planned destination | Plan | Outcome | New path |
|---|---:|---|---|---|---|---|---|
| test/fork/antiRugDetector.fork.test.ts | 3 | anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts; cast: 14 | AUD-TESTI-018 AUD-TESTI-020 AUD-TESTI-022 AUD-TESTQ-016 | stay in fork (I-022: use the fork, real Contract) | 28-30 | pending | – |
| test/integration/anti-rug/botWiring.test.ts | 10 | anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, chain/index.ts, config/requiredEnv.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 7 | AUD-TESTI-006 | test/realpath/wiring/ (D-08); RP (wiring; drive the whole bot) | 28-22 | pending | – |
| test/integration/anti-rug/multiSignalEnd2End.test.ts | 9 | anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts; cast: 39 | AUD-TESTI-005 | test/realpath/modules/<domain>/ (D-07); RP | 28-22 | pending | – |
| test/integration/anti-rug/wsReconnectBackfill.test.ts | 9 | anti-rug/exitTrigger.ts, anti-rug/lpBaseline.ts, ethers, infra/db/index.ts; cast: 10 | AUD-TESTI-004 | test/realpath/modules/<domain>/ (D-07); RP (`wsOwner.test.ts` exists; check D-09) | 28-22 | pending | – |
| test/integration/api/auth.test.ts | 7 | infra/db/index.ts, risk/riskManager.ts | AUD-TESTI-015 AUD-TESTQ-021 | stay (real DB) | 28-23 | pending | – |
| test/integration/api/chains.test.ts | 18 | exit/exitEngine.ts, risk/riskManager.ts | AUD-TESTI-008 AUD-TESTQ-022 | test/realpath/modules/<domain>/ (D-07); RP (stop/start needs a provider) | 28-23 | pending | – |
| test/integration/api/controls.test.ts | 11 | exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts | AUD-TESTI-007 AUD-TESTQ-023 | test/realpath/modules/<domain>/ (D-07); RP (`characterization/controlRoutes.test.ts` exists; check D-09) | 28-23 | pending | – |
| test/integration/api/health.test.ts | 8 | infra/db/index.ts, risk/riskManager.ts | AUD-TESTI-012 AUD-TESTQ-024 | stay | 28-23 | pending | – |
| test/integration/api/positions.test.ts | 8 | api/helpers/positions.ts | AUD-TESTI-012 AUD-TESTQ-025 | test/realpath/modules/<domain>/ (D-07); RP (live price) | 28-23 | pending | – |
| test/integration/api/risk.test.ts | 8 | infra/db/index.ts, risk/riskManager.ts | AUD-TESTI-012 AUD-TESTQ-026 | stay | 28-24 | pending | – |
| test/integration/api/trades.test.ts | 9 | infra/db/index.ts | AUD-TESTI-012 AUD-TESTQ-027 | stay | 28-24 | pending | – |
| test/integration/api/wsPush.test.ts | 5 | api/helpers/positions.ts, api/middleware/auth.ts, api/routes/auth.ts, api/routes/controls.ts, api/routes/risk.ts, api/routes/trades.ts, api/ws/handler.ts, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts | AUD-TESTI-015 AUD-TESTI-016 | test/realpath/modules/<domain>/ (D-07); RP | 28-24 | pending | – |
| test/integration/exitMonitor.test.ts | 22 | config/requiredEnv.ts, exit/config.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/txManager.ts | AUD-TESTI-010 | test/realpath/modules/<domain>/ (D-07); RP (`characterization/pollExitStrategy.test.ts` exists) | 28-26 | pending | – |
| test/integration/killswitchCheckpoints.test.ts | 8 | anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts | AUD-TESTI-009 AUD-TESTI-016 | test/realpath/wiring/ (D-08); RP (wiring) | 28-25 | pending | – |
| test/integration/mevStrategies.test.ts | 12 | @flashbots/ethers-provider-bundle, config/requiredEnv.ts, ethers, infra/db/index.ts | AUD-TESTI-002 AUD-TESTI-003 | test/realpath/modules/<domain>/ (D-07); RP (`characterization/*Strategy.test.ts` exist) | 28-20 | pending | – |
| test/integration/midRunWalletCheck.test.ts | 4 | anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1 | AUD-TESTI-015 | test/realpath/modules/<domain>/ (D-07); RP | 28-25 | pending | – |
| test/integration/pauseCli.test.ts | 13 | exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts | AUD-TESTI-014 AUD-TESTI-015 AUD-TESTQ-010 | stay (children via spawnRailedChild) | 28-25 | pending | – |
| test/integration/pauseFlow.test.ts | 9 | anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts | AUD-TESTI-014 AUD-TESTI-015 AUD-TESTQ-028 | test/realpath/wiring/ (D-08); RP (wiring) | 28-25 | pending | – |
| test/integration/preflightInvocation.test.ts | 3 | anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-25 | pending | – |
| test/integration/txManager.test.ts | 14 | @flashbots/ethers-provider-bundle, config/requiredEnv.ts, ethers, infra/db/index.ts, submission/mev/bloxroute.ts, submission/mev/flashbots.ts, submission/mev/passthrough.ts | AUD-TESTI-002 AUD-TESTI-015 | test/realpath/modules/<domain>/ (D-07); RP | 28-20 | pending | – |
| test/integration/v2HoneypotIntegration.test.ts | 3 | ethers, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-26 | pending | – |
| test/integration/v3HoneypotIntegration.test.ts | 3 | ethers, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-26 | pending | – |
| test/integration/v3LiquidityWait.test.ts | 1 | ethers, infra/db/index.ts; cast: 1 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-26 | pending | – |
| test/integration/wsReconnect.test.ts | 9 | config/requiredEnv.ts, ethers | AUD-TESTI-002 AUD-TESTI-013 | test/realpath/modules/<domain>/ (D-07); RP (`wsOwner.test.ts`) | 28-22 | pending | – |
| test/unit/anti-rug/detectorEvaluator.test.ts | 20 | anti-rug/exitTrigger.ts, anti-rug/lpBaseline.ts, ethers, infra/db/index.ts; cast: 84 | AUD-TESTU-013 | test/realpath/modules/<domain>/ (D-07); RP | 28-21 | pending | – |
| test/unit/anti-rug/detectorRegistry.test.ts | 11 | anti-rug/lpBaseline.ts, infra/db/index.ts; cast: 35 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-21 | pending | – |
| test/unit/anti-rug/dryRunTimestamp.test.ts | 4 | anti-rug/lpBaseline.ts, infra/db/index.ts, infra/providers/index.ts; cast: 7 | AUD-TESTU-010 | stay (real statement, temp DB) | 28-21 | pending | – |
| test/unit/anti-rug/exitTrigger.test.ts | 6 | anti-rug/circuitBreaker.ts, exit/exitEngine.ts, infra/concurrency/exitManager.ts; cast: 14 | – | test/realpath/modules/<domain>/ (D-07); RP (`characterization/dispatchAntiRugExit.test.ts`) | 28-21 | pending | – |
| test/unit/anti-rug/lpBaseline.test.ts | 9 | ethers, infra/db/index.ts; cast: 12 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-21 | pending | – |
| test/unit/api/antiRug.test.ts | 15 | anti-rug/circuitBreaker.ts, api/helpers/positions.ts, api/routes/controls.ts, exit/exitEngine.ts, infra/db/index.ts, risk/riskManager.ts | AUD-TESTQ-029 | stay/RP (circuit breaker + DB; exitEngine faked) | 28-24 | pending | – |
| test/unit/api/broadcastQuotes.test.ts | 4 | exit/pricing.ts, infra/db/index.ts; cast: 4 | – | test/realpath/modules/<domain>/ (D-07); RP (exit/pricing) | 28-24 | pending | – |
| test/unit/app/periodicChecks.test.ts | 8 | infra/db/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 1 | – | test/realpath/modules/<domain>/ (D-07); RP (txManager, preflight; spies on the bot logger) | 28-19 | rewritten (8 cases: the real MEV strategy against the BSC relay, the real wallet check and pause row, the chain context's own WebSocket owner; the skip lines read from the bot's own log capture, no spy) | test/realpath/modules/app/periodicChecks.test.ts |
| test/unit/bot/buyNonceLock.test.ts | 3 | submission/txManager.ts; cast: 2 | AUD-TESTQ-017 AUD-TESTU-004 | test/realpath/modules/<domain>/ (D-07); RP | 28-18 | rewritten (1 case; the "exposes submitBuyTx" and "returns the real hash" cases merged, 28-PRUNE-LIST.md) | test/realpath/modules/buy/buyNonceLock.test.ts |
| test/unit/bot/deliberateBuyAffordability.test.ts | 5 | anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txManager.ts, submission/txSettle.ts; cast: 10 | – | test/realpath/modules/<domain>/ (D-07); RP (`characterization/deliberateBuyBody.test.ts`) | 28-18 | rewritten (4 cases; the HI-01 calm-gas case covered by characterization/deliberateBuyBody.test.ts, 28-PRUNE-LIST.md) | test/realpath/modules/buy/deliberateBuyAffordability.test.ts |
| test/unit/bot/deliberateBuyArmMonitoring.test.ts | 6 | anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txSettle.ts; cast: 12 | AUD-TESTU-006 | test/realpath/modules/<domain>/ (D-07); RP | 28-18 | rewritten (6 cases; driven through the in-bot startup step runDeliberateBuy, AUD-TESTU-006) | test/realpath/modules/buy/deliberateBuyArmMonitoring.test.ts |
| test/unit/bot/exitFailedHeldResume.test.ts | 6 | anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, app/exitWatchdog.ts, chain/index.ts, config/requiredEnv.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 6 | AUD-TESTU-005 | test/realpath/wiring/ (D-08); RP (resume wiring) | 28-19 | rewritten as a wiring test (1 case: two failed-held positions on two V2 DEXes and a sold one, a restart with a new snipe amount and the real boot; 3 merged, 2 covered, 28-PRUNE-LIST.md) | test/realpath/wiring/exitFailedHeldResume.test.ts |
| test/unit/bot/noDoubleBuyReconcile.test.ts | 13 | anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, submission/mev/reconciliation.ts, submission/txSettle.ts; cast: 26 | AUD-TESTQ-019 | test/realpath/modules/<domain>/ (D-07); RP | 28-18 | rewritten (7 cases; 6 covered by real-path tests, 28-PRUNE-LIST.md) | test/realpath/modules/buy/noDoubleBuyReconcile.test.ts |
| test/unit/bot/snipeFailClean.test.ts | 2 | anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/mev/reconciliation.ts, submission/txManager.ts | AUD-TESTU-014 | test/realpath/modules/<domain>/ (D-07); RP | 28-18 | rewritten (2 cases: the never-broadcast case, with the old fail-clean log case merged into it, and a new AUD-BUY-002 case, AUD-TESTU-014) | test/realpath/modules/buy/snipeFailClean.test.ts |
| test/unit/bot/twoStageSigint.test.ts | 5 | anti-rug/allowlist.ts, anti-rug/detector.ts, api/server.ts, chain/index.ts, detection/telegramListener.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, submission/txManager.ts; cast: 4 | – | test/realpath/wiring/ (D-08); RP (startup wiring) | 28-19 | rewritten as a wiring test (2 cases on the real startMultiChainBot and its real cleanup; the first-signal and one-timer cases merged, 28-PRUNE-LIST.md) | test/realpath/wiring/twoStageSigint.test.ts |
| test/unit/bot/watchdog.test.ts | 5 | anti-rug/registry.ts, config/requiredEnv.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 2 | AUD-TESTU-002 | test/realpath/modules/<domain>/ (D-07); RP | 28-16 | rewritten (2 cases; 3 merged, 28-PRUNE-LIST.md) | test/realpath/modules/exit/watchdog.test.ts |
| test/unit/chainRegistry.test.ts | 16 | infra/providers/index.ts; cast: 1 | AUD-TESTU-015 | stay (provider factory only) | 28-29 | pending | – |
| test/unit/chainRegistry/antiRugConfig.test.ts | 28 | infra/providers/index.ts; cast: 2 | AUD-TESTU-015 | stay | 28-29 | pending | – |
| test/unit/chainRestart.test.ts | 5 | ethers, submission/txManager.ts | AUD-TESTU-020 | test/realpath/modules/<domain>/ (D-07); RP or delete (U-020) | 28-19 | rewritten (1 case, on the real onRestart through the booted bot's dashboard Start; 3 covered, 1 deleted: it tested its own copy of the code, 28-PRUNE-LIST.md) | test/realpath/modules/app/chainRestart.test.ts |
| test/unit/configEnvVar.test.ts | 12 | infra/concurrency/exitManager.ts, infra/db/index.ts; cast: 2 | AUD-TESTU-015 AUD-TESTU-023 | stay | 28-29 | pending | – |
| test/unit/exitEngine.test.ts | 35 | config/requiredEnv.ts, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/txManager.ts | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | rewritten in place (35 cases; pure logic, so it stays per D-07: fakes removed, real modules) | test/unit/exitEngine.test.ts |
| test/unit/exitEngine/antiRugBounded.test.ts | 3 | anti-rug/circuitBreaker.ts, anti-rug/dryRunOutcomes.ts, exit/exitEngine.ts, infra/concurrency/exitManager.ts; cast: 6 | AUD-TESTU-002 AUD-TESTU-015 | test/realpath/modules/<domain>/ (D-07); RP | 28-16 | rewritten (1 case; 1 merged, 1 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/antiRugBounded.test.ts |
| test/unit/exitEngine/antiRugReason.test.ts | 10 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 9 | AUD-TESTU-003 AUD-TESTU-012 | test/realpath/modules/<domain>/ (D-07); RP | 28-16 | rewritten (8 cases; 2 merged, 28-PRUNE-LIST.md) | test/realpath/modules/exit/antiRugReason.test.ts |
| test/unit/exitEngine/attemptBudget.test.ts | 7 | submission/txSettle.ts; cast: 3 | AUD-TESTU-015 | stay (txSettle only) or RP | 28-17 | rewritten (3 cases; 1 merged, 3 covered, 28-PRUNE-LIST.md; RP: the real settle needs the fake chain) | test/realpath/modules/exit/attemptBudget.test.ts |
| test/unit/exitEngine/exitInclusionLadder.test.ts | 8 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 11 | AUD-TESTU-003 | test/realpath/modules/<domain>/ (D-07); RP | 28-16 | rewritten (5 cases; 3 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/exitInclusionLadder.test.ts |
| test/unit/exitEngine/exitWorker.test.ts | 4 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 3 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | merged into test/realpath/modules/exit/exitWorker.test.ts (3 cases rewritten; the CR-01 case merged, 28-PRUNE-LIST.md) | test/realpath/modules/exit/exitWorker.test.ts |
| test/unit/exitEngine/exitWorkerRealPath.test.ts | 2 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 3 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | merged into test/realpath/modules/exit/exitWorker.test.ts (2 cases rewritten) | test/realpath/modules/exit/exitWorker.test.ts |
| test/unit/exitEngine/failedExitBalanceTruth.test.ts | 6 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 10 | AUD-TESTU-015 AUD-TESTU-016 | test/realpath/modules/<domain>/ (D-07); RP | 28-17 | rewritten (21 cases: one per false-returning branch of executeFullSell, AUD-TESTU-016; 5 old cases rewritten, the dust boundary as two cases; 1 merged, 28-PRUNE-LIST.md) | test/realpath/modules/exit/failedExitBalanceTruth.test.ts |
| test/unit/exitEngine/noDoubleSellReconcile.test.ts | 4 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txSettle.ts; cast: 5 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-17 | rewritten (2 cases; 1 merged, 1 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/noDoubleSellReconcile.test.ts |
| test/unit/exitEngine/opEnrichment.test.ts | 10 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 12 | AUD-TESTU-007 | test/realpath/modules/<domain>/ (D-07); RP | 28-17 | rewritten and renamed (test/unit/exitEngine/opEnrichment.test.ts → test/realpath/modules/exit/exitLogOps.test.ts; 4 cases: 2 rewritten, the first-quote case renamed to what it proves, a positive exit.monitor.started case and the AUD-EXIT-002 case added; 8 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/exitLogOps.test.ts |
| test/unit/exitEngine/partialSellDecoupled.test.ts | 2 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts, submission/txSettle.ts; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP (`characterization/executePartialSell.test.ts`) | 28-15 | rewritten (2 cases) | test/realpath/modules/exit/partialSellDecoupled.test.ts |
| test/unit/exitEngine/pollTelemetry.test.ts | 8 | anti-rug/registry.ts, config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 5 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | rewritten (8 cases) | test/realpath/modules/exit/pollTelemetry.test.ts |
| test/unit/exitEngine/sellNonceLock.test.ts | 3 | anti-rug/registry.ts, config/requiredEnv.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts; cast: 2 | AUD-TESTU-004 | test/realpath/modules/<domain>/ (D-07); RP | 28-16 | rewritten (2 cases; the "exposes submitPrivateSell" case merged, 28-PRUNE-LIST.md) | test/realpath/modules/exit/sellNonceLock.test.ts |
| test/unit/exitEngineSell.test.ts | 5 | config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/concurrency/nonceAuthority.ts, infra/db/index.ts, submission/mev/reconciliation.ts, submission/receiptDecoder.ts, submission/txManager.ts | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | rewritten (3 cases; 2 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/exitEngineSell.test.ts |
| test/unit/exitEngineZeroBalance.test.ts | 7 | config/requiredEnv.ts, ethers, infra/concurrency/exitManager.ts, infra/db/index.ts, submission/receiptDecoder.ts, submission/txManager.ts | – | test/realpath/modules/<domain>/ (D-07); RP | 28-15 | rewritten (1 case; 6 covered, 28-PRUNE-LIST.md) | test/realpath/modules/exit/exitEngineZeroBalance.test.ts |
| test/unit/honeypotDispatch.test.ts | 3 | safety/honeypot/checkerContract.ts, safety/honeypot/simulator.ts | – | stay (dispatch logic; real checker module) or RP | 28-26 | pending | – |
| test/unit/mevStrategies/flashbotsBundleHash.test.ts | 3 | @flashbots/ethers-provider-bundle, ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-20 | pending | – |
| test/unit/mevStrategies/flashbotsMultiBuilder.test.ts | 7 | @flashbots/ethers-provider-bundle, ethers; cast: 2 | AUD-TESTU-015 | test/realpath/modules/<domain>/ (D-07); RP | 28-20 | pending | – |
| test/unit/mevStrategies/inclusionReconciliation.test.ts | 18 | @flashbots/ethers-provider-bundle, anti-rug/allowlist.ts, anti-rug/detector.ts, anti-rug/lpBaseline.ts, anti-rug/registry.ts, api/server.ts, detection/telegramListener.ts, ethers, exit/exitEngine.ts, infra/db/index.ts, infra/providers/index.ts, ops/preflight/index.ts, risk/affordability.ts, risk/riskManager.ts, safety/honeypot/bytecodeScan.ts, safety/honeypot/index.ts, safety/honeypot/sanitize.ts, safety/tokenSafety.ts, submission/txManager.ts; cast: 3 | AUD-TESTU-004 AUD-TESTU-009 AUD-TESTU-013 | test/realpath/modules/<domain>/ (D-07); RP (`characterization/submitWithReconciliation.test.ts`) | 28-20 | pending | – |
| test/unit/positionsHelper.test.ts | 11 | exit/exitEngine.ts, infra/db/index.ts | – | test/realpath/modules/<domain>/ (D-07); RP (exitEngine) | 28-19 | rewritten (6 cases; the parallel-quote case merged, 4 covered, 28-PRUNE-LIST.md) | test/realpath/modules/api/positionsHelper.test.ts |
| test/unit/preflight/antiRugLiveGate.test.ts | 5 | infra/db/index.ts, submission/txManager.ts; cast: 5 | AUD-TESTU-015 | stay (txManager fake removable) | 28-28 | pending | – |
| test/unit/preflight/crossEnvRules.test.ts | 10 | infra/db/index.ts, submission/txManager.ts | – | stay | 28-28 | pending | – |
| test/unit/preflight/exitAffordability.test.ts | 15 | infra/db/index.ts, submission/txManager.ts; cast: 22 | – | stay or RP (fee reads) | 28-28 | pending | – |
| test/unit/preflight/honeypotCheckerCode.test.ts | 3 | infra/db/index.ts, submission/txManager.ts; cast: 3 | – | test/realpath/modules/<domain>/ (D-07); RP (getCode) | 28-28 | pending | – |
| test/unit/preflight/mevHealth.test.ts | 4 | infra/db/index.ts, submission/txManager.ts; cast: 4 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-28 | pending | – |
| test/unit/preflight/rpcHealth.test.ts | 6 | infra/db/index.ts, submission/txManager.ts; cast: 6 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-28 | pending | – |
| test/unit/preflight/staleData.test.ts | 4 | infra/db/index.ts, submission/txManager.ts | – | stay | 28-28 | pending | – |
| test/unit/preflight/walletBalance.test.ts | 6 | infra/db/index.ts, submission/txManager.ts; cast: 9 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-28 | pending | – |
| test/unit/provider.test.ts | 8 | config/requiredEnv.ts, ethers | – | test/realpath/modules/<domain>/ (D-07); RP | 28-22 | pending | – |
| test/unit/realpathMockGate.test.ts | – | – | – | – | 28-14 | not a fake (gate self-test strings) | – |
| test/unit/riskManager.test.ts | 8 | infra/db/index.ts | AUD-TESTU-015 AUD-TESTU-017 | stay (real statements, temp DB) | 28-29 | pending | – |
| test/unit/safetyBank/checkTokenMetadataForChain.test.ts | 3 | ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP (reads; AC-10 neighbours) | 28-27 | pending | – |
| test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts | 3 | ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-27 | pending | – |
| test/unit/safetyBank/isLiquidityLockedForChain.test.ts | 5 | ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-27 | pending | – |
| test/unit/safetyBank/isLiquiditySufficientForChain.test.ts | 3 | ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-27 | pending | – |
| test/unit/safetyBank/simulateSwapForChain.test.ts | 3 | ethers; cast: 2 | – | test/realpath/modules/<domain>/ (D-07); RP | 28-27 | pending | – |
| test/unit/telegramListener.test.ts | 8 | detection/alphaDrop.ts | AUD-TESTU-021 | stay (fakes `detection/alphaDrop`; telegram client allowed) | 28-27 | pending | – |
| test/unit/v3Abis.test.ts | 22 | infra/providers/index.ts | AUD-TESTU-015 | stay (provider fake removable) | 28-27 | pending | – |
| test/unit/viMockGate.test.ts | – | – | – | – | 28-14 | not a fake (gate self-test strings) | – |

Totals: 81 files to rewrite (661 static cases, Table B), 2 not a fake.

## Cast-only files

Files the gate holds in `PENDING` only for the D-10 cast rule (a hand-built object, array, function or `vi.fn()` cast to a type from `src/`, ethers or `@flashbots/*`, or to `never`). They fake no module, so they are not among the 83; each leaves `PENDING` in the plan that cleans its folder. Count = stand-in casts the gate flagged at 28-14.

| File | Casts | Plan | Outcome | Note |
|---|---:|---|---|---|
| test/fixtures/api.fixtures.ts | 3 | 28-41 | pending | also edited by 28-23; the plan that clears its casts removes the entry |
| test/fork/rails/forkRails.fork.test.ts | 1 | 28-30 | pending | – |
| test/fork/realMainnetGate.fork.test.ts | 1 | 28-30 | pending | – |
| test/helpers/botModules.ts | 1 | 28-41 | pending | – |
| test/integration/fixtures/startupFailureChild.ts | 1 | 28-41 | pending | – |
| test/integration/rails/notifierRefusalIntegration.test.ts | 1 | 28-41 | pending | – |
| test/realpath/buyClaim.test.ts | 1 | 28-39 | pending | – |
| test/realpath/buyIntentKillPoints.test.ts | 1 | 28-39 | pending | – |
| test/realpath/characterization/deliberateBuyBody.test.ts | 1 | 28-39 | pending | – |
| test/realpath/env/envMatrix.test.ts | 1 | 28-39 | pending | – |
| test/realpath/fixtures/buyKillChild.ts | 2 | 28-39 | pending | – |
| test/realpath/fixtures/globalRejectionChild.ts | 1 | 28-39 | pending | – |
| test/realpath/harness/world.ts | 1 | 28-39 | pending | also edited by 28-15, 28-19, 28-23; the plan that clears its casts removes the entry |
| test/realpath/harnessAlertFail.test.ts | 1 | 28-39 | pending | – |
| test/realpath/harnessAlertHold.test.ts | 1 | 28-39 | pending | – |
| test/realpath/operator/seededDashboard.serve.ts | 3 | 28-39 | pending | – |
| test/realpath/ordering/boot.test.ts | 1 | 28-39 | pending | – |
| test/realpath/triage/AUD-ANTIRUG-037.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-API-004.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-BUY-030.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-BUY-043.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-BUY-045.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-BUY-050.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-BUY-054.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-DASH-003.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-DB-001.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-DB-033.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-DB-042.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-DB-051.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-EXIT-045.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-SCRIPTS-004.test.ts | 2 | 28-38 | pending | – |
| test/realpath/triage/AUD-SCRIPTS-018.test.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/AUD-TX-002.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/AUD-TX-028.test.ts | 1 | 28-37 | pending | – |
| test/realpath/triage/fixtures/AUD-ANTIRUG-017-boot.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/AUD-API-002-restart.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/AUD-DB-001-limits.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/AUD-SCRIPTS-020-boot.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/goplusHeldAnswer.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/mudraHeldAnswer.ts | 1 | 28-38 | pending | – |
| test/realpath/triage/fixtures/notifierFailedAlert.ts | 2 | 28-38 | pending | – |
| test/unit/anti-rug/allowlist.test.ts | 6 | 28-40 | pending | – |
| test/unit/anti-rug/circuitBreaker.test.ts | 24 | 28-40 | pending | – |
| test/unit/botNodeFloor.test.ts | 2 | 28-40 | pending | – |
| test/unit/logRange.test.ts | 1 | 28-40 | pending | – |
| test/unit/mevStrategies/gasMultiplier.test.ts | 4 | 28-40 | pending | – |
| test/unit/mevStrategies/gasPriceCeiling.test.ts | 14 | 28-40 | pending | – |
| test/unit/mevStrategies/inclusionReconciliationConfig.test.ts | 3 | 28-40 | pending | also edited by 28-20; the plan that clears its casts removes the entry |
| test/unit/nodeFloor.test.ts | 1 | 28-40 | pending | – |
| test/unit/rails/notifierRefusal.test.ts | 1 | 28-40 | pending | – |
| test/unit/thirdPartyHttpFence.test.ts | 1 | 28-40 | pending | – |

Totals: 51 cast-only files. With the 81 above, `PENDING` holds 132 entries at 28-14; 28-41 empties it.
