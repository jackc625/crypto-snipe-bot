---
phase: "25"
depth: deep
reviewed: 2026-12-10
files_reviewed: 274
files_reviewed_list:
  - .dependency-cruiser.cjs
  - .env.example
  - .gitattributes
  - .git-blame-ignore-revs
  - .github/workflows/test.yml
  - .gitignore
  - .nvmrc
  - .prettierignore
  - .prettierrc.json
  - contracts/contracts/FakeToken.sol
  - contracts/contracts/honeypot/HoneypotChecker.sol
  - contracts/hardhat.config.ts
  - contracts/package.json
  - contracts/scripts/deploy-honeypot-checker.ts
  - contracts/test/fixtures/contracts/Honeypot.sol
  - contracts/test/fixtures/contracts/RugPull.sol
  - contracts/tsconfig.json
  - docs/ARCHITECTURE.md
  - docs/CONFIGURATION.md
  - docs/DEVELOPMENT.md
  - docs/GETTING-STARTED.md
  - docs/operations/going-live.md
  - docs/TESTING.md
  - eslint.config.mjs
  - knip.json
  - package.json
  - README.md
  - scripts/audit-honeypot-checker.ts
  - scripts/backup-state.ts
  - scripts/capture-baselines.ts
  - scripts/capture-launch.ts
  - scripts/check-commit-taxonomy.ts
  - scripts/check-empty-files.sh
  - scripts/check-empty-files-selftest.ts
  - scripts/check-knownbug-flips.ts
  - scripts/check-real-db-migration.ts
  - scripts/check-realpath-mocks.ts
  - scripts/check-recordings-compared.ts
  - scripts/check-signing-census.ts
  - scripts/check-vi-mock-paths.ts
  - scripts/db-init.ts
  - scripts/db-upgrade.ts
  - scripts/forensic-db.ts
  - scripts/fork-capture.ts
  - scripts/fork-results-extract.ts
  - scripts/lib/nodeFloor.ts
  - scripts/nac01-exact-value-check.ts
  - scripts/pause.ts
  - scripts/preflight.ts
  - scripts/recover-sell-ladys.ts
  - scripts/red-proof-bot-wiring.ts
  - scripts/red-proof-conversions.ts
  - scripts/resume.ts
  - scripts/revert-proof.ts
  - scripts/run-fork-suite.ts
  - scripts/signing-census-exceptions.json
  - scripts/telegram-login.ts
  - scripts/triage-report.ts
  - scripts/update-recordings.ts
  - scripts/verify-prod-untouched.ts
  - src/alphaDrop.ts
  - src/anti-rug/detector.ts
  - src/anti-rug/events.ts
  - src/anti-rug/registry.ts
  - src/api/emergencyJob.ts
  - src/api/middleware/auth.ts
  - src/api/routes/controls.ts
  - src/api/ws/broadcaster.ts
  - src/bot.ts
  - src/chainStop.ts
  - src/config.ts
  - src/env/load.ts
  - src/env/loadEnv.ts
  - src/env/loadLegacyLogOrder.ts
  - src/exitEngine.ts
  - src/main.ts
  - src/newTokenAlert.ts
  - src/preflight.ts
  - src/telegramListener.ts
  - src/utils/amounts.ts
  - src/utils/dbPath.ts
  - src/utils/dbSchema.ts
  - src/utils/envNumber.ts
  - src/utils/exitManager.ts
  - src/utils/honeypot/bytecodeScan.ts
  - src/utils/honeypot/types.ts
  - src/utils/notifier.ts
  - src/utils/positionDex.ts
  - src/utils/provider.ts
  - src/utils/redact.ts
  - src/utils/safetyProviders/lockShare.ts
  - src/utils/safetyProviders/unicrypt.ts
  - src/utils/tokenSafety.ts
  - src/utils/walletNonceScan.ts
  - test/.env.test
  - test/fixtures/api.fixtures.ts
  - test/fixtures/receipt.fixtures.ts
  - test/fixtures/tokenSafety.fixtures.ts
  - test/fork/antiRugDetector.fork.test.ts
  - test/fork/captureRehearsal.fork.test.ts
  - test/fork/deliberateBuyReplay.fork.test.ts
  - test/fork/exitStatePersistence.fork.test.ts
  - test/fork/fixtures/honeypots/README.md
  - test/fork/helpers/hardhatChildEnv.ts
  - test/fork/helpers/realMainnetGate.ts
  - test/fork/honeypotChecker.fork.test.ts
  - test/fork/honeypotDeploy.eth.fork.test.ts
  - test/fork/honeypotMultiAmount.fork.test.ts
  - test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts
  - test/fork/phase24/forkKit.ts
  - test/fork/phase24/forkResults.ts
  - test/fork/realLaunchReplay.fork.test.ts
  - test/fork/realMainnetGate.fork.test.ts
  - test/fork/setup.ts
  - test/fork/snipeLifecycle.test.ts
  - test/helpers/exitSettleStub.ts
  - test/helpers/strategyChain.ts
  - test/helpers/testOnlyEnvKeys.ts
  - test/integration/anti-rug/botWiring.test.ts
  - test/integration/anti-rug/multiSignalEnd2End.test.ts
  - test/integration/api/chains.test.ts
  - test/integration/api/health.test.ts
  - test/integration/api/wsPush.test.ts
  - test/integration/backupState.test.ts
  - test/integration/dbUpgrade.test.ts
  - test/integration/dbUpgradeNodeFloor.test.ts
  - test/integration/fixtures/cliDefaultUrl.ts
  - test/integration/fixtures/dbUpgradeOldNodeChild.ts
  - test/integration/fixtures/loadedModulesProbe.ts
  - test/integration/fixtures/tempRepo.ts
  - test/integration/honeypotDeploy.eth.test.ts
  - test/integration/killswitchCheckpoints.test.ts
  - test/integration/midRunWalletCheck.test.ts
  - test/integration/pauseCli.test.ts
  - test/integration/pauseFlow.test.ts
  - test/integration/preflightInvocation.test.ts
  - test/integration/v2HoneypotIntegration.test.ts
  - test/integration/v3HoneypotIntegration.test.ts
  - test/integration/wsReconnect.test.ts
  - test/rails/core.cjs
  - test/rails/probes/dotenvProbe.ts
  - test/rails/probes/notifierProdPathProbe.ts
  - test/rails/selfcheck.cjs
  - test/rails/spawnRailedChild.ts
  - test/realpath/antiRugArmUnbound.test.ts
  - test/realpath/buyClaim.test.ts
  - test/realpath/buyIntentKillPoints.test.ts
  - test/realpath/deliberateHeld.test.ts
  - test/realpath/env/envMatrix.test.ts
  - test/realpath/env/fixtures/vitestFlagChild.ts
  - test/realpath/fixtures/buyKillParent.ts
  - test/realpath/harness.test.ts
  - test/realpath/harness/capture.ts
  - test/realpath/harness/chain.ts
  - test/realpath/harness/fixedBug.ts
  - test/realpath/harness/knownBug.ts
  - test/realpath/harness/sentinelWalletMutex.ts
  - test/realpath/harness/serializer.ts
  - test/realpath/harness/setup.ts
  - test/realpath/harness/telegram.ts
  - test/realpath/harness/world.ts
  - test/realpath/harnessCapture.test.ts
  - test/realpath/harnessTelegram.test.ts
  - test/realpath/ordering/boot.test.ts
  - test/realpath/ordering/identity.test.ts
  - test/realpath/recordingsScan.ts
  - test/realpath/scenarios/driver.ts
  - test/realpath/triage/AUD-ANTIRUG-006.test.ts
  - test/realpath/triage/AUD-ANTIRUG-008.test.ts
  - test/realpath/triage/AUD-ANTIRUG-018.test.ts
  - test/realpath/triage/AUD-ANTIRUG-019.test.ts
  - test/realpath/triage/AUD-ANTIRUG-025.test.ts
  - test/realpath/triage/AUD-ANTIRUG-027.test.ts
  - test/realpath/triage/AUD-ANTIRUG-028.test.ts
  - test/realpath/triage/AUD-ANTIRUG-037.test.ts
  - test/realpath/triage/AUD-API-002.test.ts
  - test/realpath/triage/AUD-BUY-001.test.ts
  - test/realpath/triage/AUD-BUY-002.test.ts
  - test/realpath/triage/AUD-BUY-006.test.ts
  - test/realpath/triage/AUD-BUY-009.test.ts
  - test/realpath/triage/AUD-BUY-011.test.ts
  - test/realpath/triage/AUD-BUY-015.test.ts
  - test/realpath/triage/AUD-BUY-017.test.ts
  - test/realpath/triage/AUD-BUY-020.test.ts
  - test/realpath/triage/AUD-BUY-021.test.ts
  - test/realpath/triage/AUD-BUY-027.test.ts
  - test/realpath/triage/AUD-BUY-028.test.ts
  - test/realpath/triage/AUD-BUY-030.test.ts
  - test/realpath/triage/AUD-BUY-032.test.ts
  - test/realpath/triage/AUD-BUY-049.test.ts
  - test/realpath/triage/AUD-BUY-052.test.ts
  - test/realpath/triage/AUD-BUY-056.test.ts
  - test/realpath/triage/AUD-BUY-061.test.ts
  - test/realpath/triage/AUD-DB-003.test.ts
  - test/realpath/triage/AUD-DB-005.test.ts
  - test/realpath/triage/AUD-DB-025.test.ts
  - test/realpath/triage/AUD-EXIT-002.test.ts
  - test/realpath/triage/AUD-EXIT-004.test.ts
  - test/realpath/triage/AUD-EXIT-007.test.ts
  - test/realpath/triage/AUD-EXIT-010.test.ts
  - test/realpath/triage/AUD-EXIT-013.test.ts
  - test/realpath/triage/AUD-EXIT-014.test.ts
  - test/realpath/triage/AUD-EXIT-018.test.ts
  - test/realpath/triage/AUD-EXIT-020.test.ts
  - test/realpath/triage/AUD-EXIT-040.test.ts
  - test/realpath/triage/AUD-SCRIPTS-004.test.ts
  - test/realpath/triage/AUD-TX-002.test.ts
  - test/realpath/triage/AUD-TX-003.test.ts
  - test/realpath/triage/AUD-TX-012.test.ts
  - test/realpath/triage/AUD-TX-021.test.ts
  - test/realpath/triage/AUD-TX-028.test.ts
  - test/realpath/triage/AUD-TX-031.test.ts
  - test/realpath/triage/fixtures/AUD-API-004-emergency.ts
  - test/realpath/triage/fixtures/AUD-DB-001-limits.ts
  - test/realpath/triage/fixtures/AUD-EXIT-001-sell-path.ts
  - test/realpath/triage/fixtures/AUD-EXIT-002-position.ts
  - test/realpath/triage/fixtures/AUD-TX-002-two-tokens.ts
  - test/realpath/triage/fixtures/AUD-TX-003-second-launch.ts
  - test/realpath/triage/fixtures/AUD-TX-036-takeover.ts
  - test/realpath/triage/fixtures/childCase.ts
  - test/realpath/triage/fixtures/crashRun.ts
  - test/realpath/triage/fixtures/deliberateLauncher.ts
  - test/realpath/triage/fixtures/logLevelOrder.ts
  - test/realpath/triage/fixtures/notifierFailedAlert.ts
  - test/realpath/triage/fixtures/scriptsStatic.ts
  - test/realpath/wsOwner.test.ts
  - test/unit/anti-rug/detectorEvaluator.test.ts
  - test/unit/anti-rug/detectorRegistry.test.ts
  - test/unit/anti-rug/dryRunTimestamp.test.ts
  - test/unit/anti-rug/registryArm.test.ts
  - test/unit/bot/deliberateBuyAffordability.test.ts
  - test/unit/bot/deliberateBuyArmMonitoring.test.ts
  - test/unit/bot/exitFailedHeldResume.test.ts
  - test/unit/bot/noDoubleBuyReconcile.test.ts
  - test/unit/bot/snipeFailClean.test.ts
  - test/unit/bot/twoStageSigint.test.ts
  - test/unit/bot/watchdog.test.ts
  - test/unit/checkEmptyFiles.test.ts
  - test/unit/configEnvVar.test.ts
  - test/unit/env/entryEnvFirst.test.ts
  - test/unit/env/fixtures/loadEnvProbe.ts
  - test/unit/env/loadEnv.test.ts
  - test/unit/envExampleReadSync.test.ts
  - test/unit/ethersV6BigIntArithmetic.test.ts
  - test/unit/ethersV6ToolboxConfig.test.ts
  - test/unit/exitEngine/antiRugReason.test.ts
  - test/unit/exitEngine/exitInclusionLadder.test.ts
  - test/unit/exitEngine/exitWorker.test.ts
  - test/unit/exitEngine/exitWorkerRealPath.test.ts
  - test/unit/exitEngine/failedExitBalanceTruth.test.ts
  - test/unit/exitEngine/noDoubleSellReconcile.test.ts
  - test/unit/exitEngine/opEnrichment.test.ts
  - test/unit/exitEngine/partialSellDecoupled.test.ts
  - test/unit/exitEngine/pollTelemetry.test.ts
  - test/unit/exitEngine/sellNonceLock.test.ts
  - test/unit/forkHarnessGuards.test.ts
  - test/unit/guards/singleton.test.ts
  - test/unit/hardhatConfigIsolation.test.ts
  - test/unit/mainEntry.test.ts
  - test/unit/manifest.test.ts
  - test/unit/mevStrategies/gasMultiplier.test.ts
  - test/unit/mevStrategies/inclusionReconciliation.test.ts
  - test/unit/mevStrategies/inclusionReconciliationConfig.test.ts
  - test/unit/newTokenAlert.test.ts
  - test/unit/nodeFloor.test.ts
  - test/unit/rails/dotenvSrcSkip.test.ts
  - test/unit/rails/envExampleSync.test.ts
  - test/unit/rails/envSentinel.test.ts
  - test/unit/rails/forkShellOnly.test.ts
  - test/unit/rails/hardhatChildEnv.test.ts
  - test/unit/rails/spawnSites.test.ts
  - test/unit/safetyBank/isLiquidityLockedForChain.test.ts
  - test/unit/telegramListener.test.ts
  - tsconfig.json
findings:
  critical: 0
  warning: 15
  info: 33
  total: 48
  necessity: 5
status: issues_found
---

# Phase 25 — Code Review

Depth deep, HEAD e8f8d8b3, diff base c479c493 (merge base with main). Scope: the 274 existing files changed by Phase 25 commits other than the format-only Prettier commit 20a90da8 (format already proven neutral: W2 gate recordings 158/158; the UI audit token-compared the dashboard). Excluded: .idea/, .DS_Store (untracked junk), contracts/ignition/** (byte-identical renames, IGNITION OK 10) and the lockfiles (covered by 25-SECURITY.md). Five gsd-code-reviewer slices reviewed in parallel (A src/, B scripts/config/contracts/docs, C unit+rails tests, D integration+fork tests, E realpath tests), each with a read log; finding IDs are numbered per slice (A 01+, B 30+, C 50+, D 70+, E 90+), so the gaps are intentional. Large files with only mechanical changes were reviewed by changed hunk plus context, as each read log states.

**Result:** 0 critical, 15 warning, 33 info (5 necessity). Slice A confirms no unintended trading-behavior change: the only behavior change is CLEAN-05 (46011787), the intended alert text.

## Summary

### Slice A: src/ (34 files)

I reviewed every phase commit that touched these 34 files, leaving out the Prettier commit 20a90da8: 2b1d3e92 (env loader), 081e7eb2 (anti-rug registry leaf), ebee452c (alpha-drop handlers injected), 46011787 (CLEAN-05 alert), 8647b965 / cf065a54 / b788a777 / 5a4ce074 (25-14 deletions), 15dfae8a (knip de-exports and deletions), 77215f6b (uuid to randomUUID) and cc232149 (preflight remediation text). I also traced callers across modules: who imports the detector, the registry and the exit engine; who reaches config.ts or notifier.ts without the env loader; which modules read process.env before config.ts in the old boot order; string-based and AST-based readers of de-exported names; and mock factories of the moved registry names.

**No money-path behavior change was found outside CLEAN-05.** Checked and found neutral:
- The registry move (081e7eb2). The exit engine and the detector share one `positionRegistry` instance. The arm is bound at the detector's load, before any position can exist (bot.ts:152 imports the detector statically; detector.ts:3571 binds). The real binding is pinned on the real path: AUD-EXIT-020.test.ts:99 asserts the re-registration after a reorg restore. Removing the cycle removed nested evaluation. The only top-level side effects in the anti-rug modules are registerSingleton calls and the bind, so the new load order matters nowhere.
- The alpha-drop injection (ebee452c). It passes the same functions; the only difference is one fewer microtask hop.
- The 25-14 deletions. Every deleted name had no caller at the diff base, which I checked with `git grep` against c479c493. The legacy timer registry had no writers. tsconfig has no `verbatimModuleSyntax`, so the removed unused imports were already elided.
- The env loader (2b1d3e92). It is equivalent for every key except LOG_LEVEL (as documented). In the old bot boot order, only guards/directEntry, ethers, logger and envNumber loaded before config.ts's dotenv call. None of them reads a .env key at load, except logger reading LOG_LEVEL. All scripts that reach config.ts or notifier.ts import a loader first. VITEST in .env still refuses at main.ts:266, because the loader now copies it into process.env.
- CLEAN-05. It removes a term that was always false; skip and buy decisions are identical.

One Warning: the new central loader throws away dotenv's read error and also silences dotenv's banner, so a .env that fails to load now leaves no trace at all. The Info items are leftovers the 25-14 deletions made dead, small hardening gaps in the loader, one alert text that is wrong on a newly reachable path, and two necessity notes.

The necessity rubric ($HOME/.claude/gsd-core/references/necessity-review.md) was read and applied.

### Slice B: scripts/, root configs, contracts/ outside ignition, docs/ (61 files)

Slice B covers scripts/, the root config files, the CI workflow, contracts/ outside ignition, and docs/. For every file I listed the phase commits (`git log c479c493..HEAD`, skipping the format commit 20a90da8), read each semantic diff, and then checked the file at HEAD against the modules it calls or that call it: the env loader (`src/env/*`), `src/utils/logger.ts`, `test/fork/setup.ts`, `test/fork/helpers/hardhatChildEnv.ts`, and dotenv 17.2.0's `lib/main.js`.

No BLOCKER-class defect was found in this slice. These parts hold up:

- The Node-floor swap (1bfb61e2) keeps every tool's prefix, refusal code and exit code. In all 21 scripts the floor call is the first statement after the env loader.
- db-upgrade still refuses before any other import.
- The backup-state path move (cc232149) and the optional `.bot-state.json.bak` change (90ce32ea) are sound: `--verify` uses only the archive's own manifest, and a directory or link at the `.bak` path still fails.
- revert-proof's `mergeAwareChain` (09200b72) handles the junction, nested-merge and octopus cases. Its self-test builds real git repositories; it does not mock the git facts.
- All knip entry paths exist.
- The contracts package type-checks at HEAD (I ran `tsc --noEmit -p contracts/tsconfig.json` on Node 26.15.0: exit 0).
- All Solidity files are byte-identical renames (`git diff -M`: 100%), and their only imports are `@openzeppelin/...`, which resolves inside the package.

The findings:

1. **A behavior-neutral commit that changes behavior (WR-30).** The single loader (da7af396) silently removed the `[dotenv@17.2.0] injecting env ...` line that seven operator CLIs printed to stdout. A comment in the code says the output is unchanged.
2. **CI no longer type-checks the contracts package (WR-34).** The hardhat config was removed from the root tsconfig and no step replaced it.
3. **One necessity finding (WR-35).** A source-text check in a gate self-test repeats a runtime check that sits a few lines below it.
4. **Docs (WR-31, WR-32, WR-33).** At HEAD the docs give the wrong Node version, point at files this phase deleted, and describe env loading, tooling and dependency versions this phase changed.

### Slice C: test/unit, test/rails, test/helpers, test/fixtures, test/.env.test (59 files)

I traced every phase commit that touched these 59 files except the format-only 20a90da8. The commits were 3189cb24, 144c019d, 3597da58, d6c01145, 2c99f691, 2b1d3e92, 1f979bdf, bfd7a060, e48ec88b, 081e7eb2, b8871676, 15dfae8a, 8647b965, b788a777, 5a4ce074, cc232149, ac79bd60, b5901645, 113160f4, 7cbcde7f, 1fb65810, 5ed417f3, 18e1560f, 5f9d852d, b0cb46e1, 33293c63 and ebee452c. I then followed the call chains into src/ and node_modules where a rail or a mock depends on them: src/anti-rug/registry.ts, src/anti-rug/detector.ts, src/bot.ts, src/exitEngine.ts, src/newTokenAlert.ts, test/fork/helpers/realMainnetGate.ts, test/fork/phase24/forkKit.ts and forkResults.ts, and the installed better-sqlite3 13.2.0 at node_modules/better-sqlite3/lib.

Most of the test changes are mechanical and correct:
- Moving the registry mocks (081e7eb2) changes no mocked behaviour. bot.ts and exitEngine.ts now take from the registry exactly the names the detector mocks used to supply.
- The tokenSafety, retry, gasManager, removeWsProvider and removeClient mock keys removed by 15dfae8a, 8647b965 and b788a777 were all inert: the names no longer exist in src.
- newTokenAlert.test.ts copies the base templates byte for byte (checked against `git show c479c493:src/bot.ts` lines 2389-2391 and 2782-2784).
- test/.env.test still follows its sentinel rules, checked without printing any value: DB_PATH is empty, every *_LIVE_EXECUTE is false, every *_URL is empty or 127.0.0.1:1, and ALLOW_REAL_MAINNET is empty.

The real problems are in the SAFE-02 rails' coverage. These are the safety rails that keep tests off the real .env, the data/ folder and the network:
- WR-50: the better-sqlite3 13 bump brought a file-descriptor open route that the DB tripwire (the rail that blocks any test from opening the live database) cannot see. The 25-23 fix updated only the addon path matcher.
- WR-51: deleting keys from .env.example silently took them out of the rails' env scrub.
- WR-52: a test lost coverage when Hardhat moved into contracts/.

I found no BLOCKER.

### Slice D: test/integration, test/fork (38 files)

Slice D covers the fork harness (17 files) and the integration tests and fixtures (21 files). I checked every non-Prettier phase commit on each file (`git log c479c493..HEAD`, excluding 20a90da8) against HEAD and traced the src paths the changed assertions depend on.

**The 25-26 fork fix rounds (main focus).** I checked each edit to see whether it tightened or kept its assertion, or made it vacuous:

- **ad1cfefe (antiRugDetector db mock):** adds the five breaker stubs, the same set as `multiSignalEnd2End.test.ts:123-127`. No assertion changed and none became vacuous. `selectTrippedBreakers` used to be missing and its error was swallowed by `hydrate()`; it now returns `[]`, so the outcome is the same.
- **384e7944 (registry chain plus 10 gwei base-fee pin):** no assertion changed.
  - `...eth` now also brings in the registry-only fields `confirmDepth` (3), the sentinel `httpRpcUrl`/`wsRpcUrl` (loopback `127.0.0.1:1`), the gas ceilings and the tip floor/step.
  - The `ws` URL is read only by `bot.ts:4670` (onRestart), which the fork paths do not reach.
  - The `evm_mine` after each reset mines an empty block, so pool and token state are unchanged.
  - Verdict: preserved.
- **3f3391dc (captureRehearsal two-stage close):** stricter. It adds stage-1 checks (`sold`, row kept, `exit_status` null, exactly one `close-pending` with `watched === true`), then a bounded wait for `exit.full.final-teardown` plus the row's absence, balance still 0 at depth, and no `held-at-depth`. One caveat: the stage-1 "row KEPT" check depends on wall-clock timing (WR-70).
- **b36378f1 / 2c107622 (exitStatePersistence):** stricter. The targets column is derived from the configured tier and checked against `exitConfig`. The probe and decimals are seeded the way `startExitMonitor` builds them and are compared across the restart. Test 3 in the same file still seeds the legacy, probe-less row shape that 2c107622 identified as non-production (WR-71).
- **d73ca5c0 (snipeLifecycle):** stricter than before. The old absolute `> 9990 ETH` passed for free whenever an earlier file left account #0 at 1,000,000 ETH. The bound is now relative to a known start of 10000 ETH.
- **5a825974 (honeypotDeploy pin):**
  - The block (25133489) matches the `TRANSACTION_CONFIRM` receipt in `contracts/ignition/deployments/chain-1/journal.jsonl:7`.
  - The address matches `deployed_addresses.json` and `chainRegistry.ts:261`.
  - The code is read at the deploy block, not at the node head. After Cancun, code cannot be removed outside the creation transaction, so this proves the same thing.
  - Verdict: preserved.

**Other phase changes:**

- 25-06 fail-closed rewrite (113160f4): every `console.warn` plus `return` guard became a throw or a skip with its reason. That is a tightening, verified line by line.
- 25-10 path moves (5ed417f3, cc232149): the artifact and record paths resolve; I checked that the files exist.
- 25-03/25-08 backup changes (90ce32ea, 4b538cab): the journal removal still fails the backup, and the `CASES` list now covers a..o.
- 25-26 node-floor rewrite (36da6799): the behavioral replacement covers the dropped source-text checks. Running the accepts case on Node 26 would trip any leftover ABI-127 guard.
- 25-14/25-17/25-18/25-20 mock-key removals: every removed key names a symbol that no longer exists in src (checked by grep). The single 25-18 test addition (`preflightInvocation.test.ts:340-347`) is a tightening.

**No Critical findings in this slice.** No change weakens the rails, the chain-id gate, the Hardhat child's environment (`DROPPED_KEYS` is applied before any parent key), or secret redaction.

**Read-depth limitation:** For ten large integration files, the phase's only change was deleting mock-factory keys for symbols already gone from src. For those I read the changed hunks, the mock factories around them and the src import lists, but not every test body: botWiring, multiSignalEnd2End, chains, wsPush, killswitchCheckpoints, midRunWalletCheck, pauseCli, pauseFlow, v2HoneypotIntegration and v3HoneypotIntegration. The Read Log has the exact ranges. All other files were read in full.

### Slice E: test/realpath (82 files)

Scope: the 82 test/realpath paths in E.txt. For each one I reviewed the phase's semantic commits, which is every commit in `c479c493..HEAD` except the format commit 20a90da8. The commits touching this slice are b8871676, ebee452c, 081e7eb2, 2b1d3e92, 2c99f691, b0cb46e1, 15dfae8a, ac79bd60, cc232149, 33293c63, 46011787, f82d4a54 and d6c01145. I also followed the cross-file paths: `src/anti-rug/registry.ts`, `src/exitEngine.ts` restoreHeldAfterReorg, `test/rails/spawnRailedChild.ts` watchProcessTree, the register records, and PROTOCOL.md sections 7, 10 and 11.

Facts I checked mechanically across all 82 files, comparing the diff base with HEAD:
- **knownBug/fixedBug call counts:** unchanged everywhere except AUD-BUY-009. Its two knownBug calls (2 to 0) became plain assertions for a phase "25" fixed record. The record holds `fix_commit` 46011787, which carries `Fixes: AUD-BUY-009`. That matches PROTOCOL.md section 11.
- **Test counts:** no test was removed.
- **Skips:** no `.skip`, `.only`, `.todo`, `skipIf` or `runIf` was added.
- **`expect(` counts:** none dropped, except envMatrix (26 to 25). There, two branch-exclusive expects were merged into one stricter exact-line check.
- **Recordings:** `git diff c479c493 HEAD -- test/realpath/recordings` is empty, so the recordings are byte-unchanged.
- **Symbols made private or deleted by 15dfae8a:** I searched for remaining users, including string and dynamic references in scripts/, test/ and .planning/audit/tools. Every hit is either the declaring file or an unrelated local duplicate (AUD-TX-002's `walletPublicSends`/`FEE_PREFIX`, loopbackChain's `logMatches`).

Direct in-call edits to fixedBug `correct`/`actual` expressions (the PROTOCOL.md section 7 `assertion_edits` concern):
- **081e7eb2, AUD-ANTIRUG-008 `allowlist-rpc-failure-inconsistent`, `actual.resumedPositionRegistered`:** the only in-call edit the phase made, changing `graph.detector` to `graph.registry`. It is recorded: `triage.assertion_edits[0]`, verdict `equivalent`, reviewer `wave-W3 gate`, commits [081e7eb2]. I confirmed that the record exists and that the edit is equivalent: `getRegisteredPositions` moved body-identical and reads the same `positionRegistry` singleton.
- **f82d4a54:** restores the pre-format literal text of 30 fixedBug properties under `// prettier-ignore`. check.ts phase24 confirmed the values match their proofs (cited, not redone).

The real gap is edits made **outside** the call text. These change what a fixedBug `actual` measures, but the AST hash cannot see them (WR-90, WR-91). The AUD-DB-005 knownBug now explains its observed value with a cause that plan 25-15 made false (WR-92). I found no capital-path behavior change in this slice, and no weakened rail or isolation.

## Warnings

### WR-01: The env loader discards dotenv's read error and silences the only signal a .env failed to load

**File:** `src/env/loadEnv.ts:43`
**Commit:** 2b1d3e92 (made worse by e1b5a7b9, dotenv 18)
**Issue:** `loadEnvOnce` calls `dotenv.config({ ..., quiet: true })` and ignores the returned `{ error }`. Before this phase, config.ts called `dotenv.config()` without `quiet`. dotenv 17.2.0 (the version at the diff base) then printed `[dotenv@17.2.0] injecting env (N) from .env` on every load, including `(0)` when the file was missing or unreadable (envMatrix.test.ts asserted that banner before this commit). The phase removed that banner and still does not look at the error, so an unreadable `.env` produces no output at all. Examples: EBUSY or EACCES from a sync client or an editor lock on Windows, EISDIR, or a garbled encoding (see IN-01).

Consequences:
- The bot refuses with `MAIN_NO_WALLET: PRIVATE_KEY is missing ... Set it in .env` (main.ts:228), which is misleading because the key is in `.env`.
- Worse, the scripts that use the same loader run on built-in defaults without telling anyone. For example, `npm run db:upgrade` / `db:init` (scripts/db-upgrade.ts:78, db-init.ts:28) would resolve DB_PATH to the default `<repo>/data/bot.db` instead of the operator's configured DB_PATH. pause and resume would send to the default DASHBOARD_URL.

On a database-upgrade and fund-handling tool, a silent fallback to defaults is a fail-open in observability. The loader is now the single choke point, so this is the right place to fix it.
**Fix:**
```ts
const res = dotenv.config({ path: envPath, processEnv: fromFile, override: false, quiet: true, encoding: 'utf8', debug: false });
if (res.error) {
    const code = (res.error as NodeJS.ErrnoException).code;
    // A missing .env is legitimate (shell-only config); anything else must never pass silently.
    process.stderr.write(
        code === 'ENOENT'
            ? `env: no .env at ${envPath}; using the shell environment only\n`
            : `env: .env at ${envPath} could not be read (${code ?? res.error.message}); using the shell environment only\n`,
    );
}
```
(Write to stderr, not the logger: the loader must stay ahead of logger.ts. If the recordings capture stderr, decide whether this line belongs in them before landing the fix.)

### WR-30: The single env loader removed the dotenv stdout line from seven operator CLIs; the code says the output is unchanged

**File:** `scripts/preflight.ts:37-41` (same change in `scripts/pause.ts:28`, `scripts/resume.ts:25`, `scripts/db-init.ts:28`, `scripts/capture-launch.ts:54`, `scripts/telegram-login.ts:16`, `scripts/recover-sell-ladys.ts:15`, `scripts/audit-honeypot-checker.ts:11`). Commit da7af396 (25-16); the loader itself is `src/env/loadEnv.ts:43` (25-15).

**Issue:** When da7af396 landed, the root dotenv was 17.2.0 (bumped to 18 later, in e1b5a7b9). dotenv 17.2.0's `configDotenv` logs by default. `contracts/node_modules/dotenv/lib/main.js:299` reads `if (debug || !quiet) { ... _log(\`injecting env (${keysCount}) from ...\`) }`, and `_log` calls `console.log`, which writes to stdout.

- Before the commit, preflight, pause, resume, db-init, capture-launch, telegram-login and recover-sell-ladys each called `dotenv.config()` with no `quiet` option. audit-honeypot-checker used `import 'dotenv/config'`, which also logs by default. So every run with a `.env` present wrote `[dotenv@17.2.0] injecting env (N) from .env (tip: ...)` to stdout.
- The shared loader passes `quiet: true` (`src/env/loadEnv.ts:43`), so all eight now print nothing.
- This is an output change visible to the operator, and it is undocumented. That includes `npm run preflight -- --json`, whose stdout used to start with a line that is not JSON.
- The commit's own comment says the opposite: `preflight.ts:40-41` reads "a LOG_LEVEL set only in .env is honored here, as it was before ..., so preflight's output is unchanged". The 25-16 commit body lists the VITEST and LOG_LEVEL differences but not this one.
- The change itself is harmless, arguably an improvement. But it breaks the phase's behavior-neutral contract. It also removes the one signal that told the operator how many keys `.env` supplied. Inference: `src/config.ts` lost the same line at bot start, so slice A should check whether its old `dotenv.config()` call was unguarded by `quiet` too.

**Fix:** Record it as a known behavior change in the phase record (25-16 SUMMARY / 25-VERIFICATION). Correct the comment in `scripts/preflight.ts:40-41`, for example:

```ts
// It is the plain variant: a LOG_LEVEL set only in .env is honored here, as it was before. One output
// change: dotenv 17's default "[dotenv@17.2.0] injecting env (N) from .env" stdout line is gone (the
// loader passes quiet: true), so --json output now starts with JSON.
```

If the operator wants the signal back, print one line from `loadEnvOnce` with the count of keys it applied, on stderr so `--json` stays clean.

### WR-31: The docs give Node 22 as the runtime and CI version; HEAD runs Node 26.15.0 and every gate script refuses Node 22

**File:** `README.md:154`, `README.md:215`, `docs/DEVELOPMENT.md:33`, `docs/GETTING-STARTED.md:112-113`

**Issue:** 1bfb61e2 set `.nvmrc` to `26.15.0` and `engines.node` to `>=26.15.0`, pointed every CI setup-node step at `node-version-file: '.nvmrc'`, and added `assertNodeFloor` (major 26) to 21 scripts. Its message says "Usage text and comments naming Node 22.16 ... reworded in src/, scripts/, .github/". The docs were not reworded:

- `README.md:154`: "The runtime is a single Node 22 process"
- `README.md:215`: "Node 22 (CI target via `actions/setup-node@v4`)"
- `docs/DEVELOPMENT.md:33`: "Node.js 22 is used in CI (`.github/workflows/test.yml` pins `node-version: '22'`)". This is false at `test.yml:24`, and it contradicts the same file's lines 15 and 92, which 456a8b73 updated to name `.nvmrc`.
- `docs/GETTING-STARTED.md:112-113`: prerequisites "Node.js `>=22` ... pins `node-version: '22'`" and "npm bundled with Node 22"

An operator who follows GETTING-STARTED installs Node 22. Then `npm ci` warns EBADENGINE, and db:init, db:upgrade, backup:state, check:census, check:commits and the other gates all exit with "refused: requires Node 26 or newer". The operator runbook (`docs/operations/going-live.md` §7) never names a Node version at all.

**Fix:** Replace each claim with the `.nvmrc` rule:

- GETTING-STARTED prerequisites: `Node.js | 26.15.0 (.nvmrc; engines >=26.15.0) | CI reads .nvmrc via node-version-file`; npm: `11.21.3 (packageManager)`.
- `docs/DEVELOPMENT.md:33`: "CI runs the Node version in `.nvmrc` (26.15.0)".
- `README.md:154` and `:215`: "Node 26 (.nvmrc)".
- Add a one-line "use the Node in .nvmrc, by absolute path" step to going-live.md §7.

### WR-32: Docs still name files this phase deleted

**File:** `docs/ARCHITECTURE.md:79`, `docs/ARCHITECTURE.md:117`, `docs/ARCHITECTURE.md:137`, `docs/TESTING.md:83`

**Issue:** 15dfae8a (25-20) deleted `src/utils/retry.ts`, `src/utils/safetyProviders/types.ts`, `test/fixtures/chainConfig.ts` and `test/fork/teardown.ts` (confirmed absent at HEAD; present at c479c493). 25-14 updated ARCHITECTURE.md for its own deletions (29f6fab2 for gasManager, cf065a54 for pairDiscovery), but nothing followed 25-20's:

- `ARCHITECTURE.md:79`: "Safety provider adapters — `src/utils/safetyProviders/{goplus,honeypotIs,unicrypt,mudra}.ts` with shared types in `types.ts`"
- `ARCHITECTURE.md:117`: "`retry.ts` Exponential backoff retry wrapper."
- `ARCHITECTURE.md:137`: "fork/ Mainnet-fork tests (setup.ts / teardown.ts bracket them)"
- `TESTING.md:83`: fixture table row "`chainConfig.ts` | Multi-chain configuration objects"

**Fix:** Delete the `retry.ts` row and the `chainConfig.ts` row. Change line 79 to `src/utils/safetyProviders/{goplus,unicrypt,mudra,lockShare}.ts` (the files at HEAD) with no `types.ts`. Change line 137 to "(setup.ts starts and stops the Hardhat node)".

### WR-33: Docs describe env loading, tooling and dependency versions this phase changed

**File:** `docs/CONFIGURATION.md:5`, `README.md:154`, `README.md:221-273`, `docs/ARCHITECTURE.md:97`, `docs/DEVELOPMENT.md:51`, `docs/DEVELOPMENT.md:60`, `docs/operations/going-live.md:174`, `docs/operations/going-live.md:182`

**Issue:** Each claim below is false at HEAD because of a phase commit:

- **Env loading (25-15/25-16):** `src/config.ts` no longer imports dotenv. At c479c493 it had `if (!process.env.VITEST) dotenv.config();`; at HEAD the only loader is `src/env/loadEnv.ts:43`. Yet:
  - `CONFIGURATION.md:5` says variables are "loaded via `dotenv` in `src/config.ts`".
  - `README.md:154` says "`src/config.ts` runs env validation and `dotenv.config()` at module load".
  - `README.md:273` says "dotenv 17.2.0 — env loading at module init in `src/config.ts`". Root dotenv is now 18.0.10 (e1b5a7b9).
  - `ARCHITECTURE.md:97` says "config.ts ... dotenv loading".
- **Dependencies (25-22/25-23):**
  - `README.md:240` "uuid ^13.0.0 — session token generation": uuid was removed in 77215f6b; tokens now come from `crypto.randomUUID()`.
  - `:262` "better-sqlite3 ^12.8.0": now ^13.2.0 (N-API), the change the Node-floor redesign depends on.
  - `:221` "ethers v6.16.0": now 6.17.0.
  - `:238` "express ^5.2.1 with helmet ^8.1.0": now ^5.3.0 and ^9.0.0.
  - `:223/:239` "ws ^8.20.0": now ^8.23.2, with a global override.
  - `:253/:258` "axios 1.10.0": now 1.22.0.
  - `:257` "pino ^10.3.1": now ^10.4.0.
- **Tooling (25-12):** `DEVELOPMENT.md:51` says "There is no dedicated `lint` or `format` script" and `:60` says "No Prettier, Biome, or `.editorconfig` file is configured". 2bdb6975 added `.prettierrc.json`, `.prettierignore` and the `format` / `format:check` scripts.
- **Install command (25-25):** 25-25 moved CI and three docs to plain `npm ci` with peer checks on. The operator runbook still says `npm install` (`going-live.md:174`) and `cd dashboard && npm install` (`:182`), which can rewrite a lockfile instead of installing exactly the committed one.

**Fix:**

- Point the env-loading claims at `src/env/loadEnv.ts` (loaded first by `src/main.ts` and each script through `src/env/load.ts` or `src/env/loadLegacyLogOrder.ts`).
- Regenerate the README dependency list from `package.json` and drop the uuid line.
- In DEVELOPMENT.md, document `npm run format` / `npm run format:check` and `.prettierrc.json`.
- In going-live.md §7, use `npm ci` and `npm ci --prefix dashboard`, matching `.github/workflows/test.yml:26` and `:115`.

### WR-34: CI no longer type-checks anything in the contracts package

**File:** `tsconfig.json:15`, `.github/workflows/test.yml:108-117` and `:156-173` (commits cc232149 and 6e01dd29)

**Issue:**

- **Before:** at c479c493 the root tsconfig had `"include": ["src/**/*", "hardhat.config.ts"]` and `"types": ["node", "hardhat", "chai"]`. The CI step `npx tsc --noEmit -p tsconfig.json` (`test.yml:109`) therefore type-checked the Hardhat config, which holds the D-DEPLOY-KEY network gating.
- **What changed:** cc232149 narrowed the root include to `src/**/*`. 25-09 added `contracts/tsconfig.json`, which covers the config, the deploy CLI and the Ignition module. But no CI job runs `tsc -p contracts/tsconfig.json`.
- **Why the compile job does not cover it:** the `hardhat-compile` job only runs `npx hardhat compile`. Hardhat loads its config through ts-node in transpile-only mode, so type errors do not fail it.
- **Result:** a type regression in `contracts/hardhat.config.ts`, `contracts/scripts/deploy-honeypot-checker.ts` or `contracts/ignition/modules/HoneypotChecker.ts` now passes CI. It passes locally too unless someone remembers the fourth tsc. It does pass at HEAD: I ran it.
- **Fix complication:** `contracts/scripts/deploy-honeypot-checker.ts:37` imports `../../src/utils/logger`, which imports `pino` from the root `node_modules`. A tsc step in the contracts-only `hardhat-compile` job (`test.yml:168-170` installs only contracts/) would fail to resolve `pino`. The step needs the root install too, as the mythril job already does.

**Fix:** Add a type-check step to a job that has both installs. For example, in the `test` job after the dashboard type-check:

```yaml
      - name: Install the contracts package
        working-directory: contracts
        run: npm ci
      - name: TypeScript check (contracts/tsconfig.json)
        working-directory: contracts
        run: npx tsc --noEmit -p tsconfig.json
```

Alternatively, add a root `npm ci` plus that tsc step to `hardhat-compile`. Also update the "three type checks" wording at `test.yml:14`, `:132` and README.md:465.

### WR-35: Already defended elsewhere: the serializer record-folder source-text check repeats the runtime folder check below it

**File:** `scripts/check-recordings-compared.ts:614-639` and `:784-785` (commit 15dfae8a)
**Category:** necessity

**Issue:** 25-20 dropped the `COMPARED_RECORD_DIRNAME` export from `test/realpath/harness/serializer.ts` so that knip would stay clean. In its place it added `serializerRecordDirname()`, which parses the serializer's source with the TypeScript compiler API to read the constant's literal. Line 785 compares that literal with `RECORD_DIRNAME`.

That comparison cannot catch anything the same case does not already catch at run time:

- The case has just driven the real, compiled serializer (`loadSerializer`) with `TEMP/TMP/TMPDIR` pointed at `m.tmp`.
- Lines 786-790 then require exactly one record file at `path.join(m.tmp, RECORD_DIRNAME, runId)`.
- The serializer writes to `path.join(os.tmpdir(), COMPARED_RECORD_DIRNAME, runId)` (`serializer.ts:410`).
- So a different folder name already fails the case with "record files [], expected one matching ...".

The runtime check is strictly stronger. It also catches a serializer that builds the folder some other way while the constant keeps its old value, which the source parse would pass. The added code is a second source-text inspection inside a gate. CHAR-06 / AC-37 bans exactly that pattern in tests, as 36da6799 had to fix in another file.

**Fix:** Delete `serializerRecordDirname()` and the line 784-785 comparison, and rely on the runtime record-file check that follows. If a named diagnostic is wanted, make the record-file failure message say "the serializer did not write under <RECORD_DIRNAME>; its record folder name differs from the check's".

### WR-50: The DB tripwire does not check better-sqlite3 13's file-descriptor open route (commit 3597da58, with the 25-22 bump 5fd187c8)

**File:** `test/rails/core.cjs:1028-1035` (wrapped `Database`), `test/rails/core.cjs:967-976` (`checkDbFilenameOrThrow`)
**Issue:** The installed better-sqlite3 13.2.0 can open a database from a file descriptor. `new Database(fd, { journalFd })` replaces the filename with the literal `fd:<n>` (node_modules/better-sqlite3/lib/database.js:19-24). It then passes the real descriptors as the ninth and tenth native arguments (lib/database.js:69; src/objects/database.cpp:152-171, `FdVfs::Open`). The rail's wrapped constructor checks only `args[0]` and `args[1]`, both `'fd:<n>'`. `dbFilenameCandidates('fd:12')` resolves that against the cwd, so `protectedDataHit` never matches and the open goes through.

The only remaining control is the fs-layer block on `fs.open`, and that block is fast-pathed. `maybeData(abs)` at core.cjs:437-439 checks the path only when its spelled form contains "data". So a descriptor opened through a junction or symlink alias whose spelled path lacks "data" reaches the live DB with neither layer firing.

The rails header (core.cjs:30-32, 43-44) promises that the DB tripwire "is NOT fast-pathed" and still covers the DB. That promise no longer holds for this route. Commit 3597da58 updated `isBetterSqliteAddonPath` for the 13.x prebuild location and states "The rail's behaviour is unchanged", but it never considered the new open signature.

Inference, not proven: I could not confirm that 12.8 lacked the fd route, because no 12.x copy is installed. If 12.8 had it, this is a pre-existing gap that 3597da58 left in place, not a new one.

No src/ or test code uses `journalFd` or a numeric filename today (grep over src, scripts and test), so this is a coverage gap in a capital-safety rail, not a live breach.
**Fix:** In the wrapped constructor, refuse descriptor opens. No production path uses them, and the rails fail closed:
```js
const wrapped = function Database(...args) {
    if (!new.target) return Reflect.apply(orig, this, args);
    checkDbFilenameOrThrow(args[0], 'open');
    checkDbFilenameOrThrow(args[1], 'open');
    // better-sqlite3 13: (…, buffer, fd, journalFd). A descriptor carries no path the rail can check.
    if ((args[8] !== null && args[8] !== undefined) || (args[9] !== null && args[9] !== undefined)) {
        ledgerAppend({ kind: 'db-tripwire', target: { via: 'open by file descriptor', path: '<fd>' } });
        throw dbBlockedError('by file descriptor (only a path can be checked)', dataDirForMessage());
    }
    return Reflect.construct(orig, args, new.target === wrapped ? orig : new.target);
};
```
Add a case to test/unit/rails/dbTripwireSetup.test.ts that opens a temp file by fd and expects RAIL_DB_TRIPWIRE. The fd route is also open in the `nativeBinding` hole listed under Pre-existing below.

### WR-51: Deleting keys from .env.example silently took them out of the rails' env scrub (commit 144c019d)

**File:** `test/rails/core.cjs:1359-1366` (`applyEnv`), with `core.cjs:135` (`EXTRA_SCRUB_KEYS`) and `core.cjs:137` (`SCRUB_PREFIX_RE`)
**Issue:** `applyEnv` deletes only these keys:
- keys listed in .env.example (`st.exampleKeys`);
- keys in test/.env.test;
- keys in `STATIC_SOURCE_ENV_KEYS` or `EXTRA_SCRUB_KEYS`;
- keys matching `^(ETH|BSC|BASE|ARB|SEPOLIA|TELEGRAM|DASHBOARD|MEV|DELIBERATE_BUY|EXIT|CAPTURE|ANTIRUG)_`.

Commit 144c019d removed `BSCSCAN_API_KEY`, `BASESCAN_API_KEY` and `ARBISCAN_API_KEY` from both env files. None of the three matches the prefix pattern: `BSCSCAN_` is not `BSC_`, `BASESCAN_` is not `BASE_`, `ARBISCAN_` is not `ARB_`. None is in the static lists. So from this phase on, a real explorer API key the operator has exported in the shell or OS environment survives into every railed Vitest worker and every railed child. That includes the non-Node PowerShell watch child added by d6c01145, which inherits `process.env`.

The rails header says the rails "delete every app key" (core.cjs:12, 19). Nothing pins the scrub set against keys leaving .env.example: envSentinel.test.ts covers only keys the code reads, and these are now read nowhere. Real impact is limited because no code reads these keys. The risk is a secret-shaped value reaching test logs, recordings or child environments.

The two `MEV_*_COINBASE_BRIBE_ENABLED` keys removed by the same commit are still scrubbed by the `MEV_` prefix.
**Fix:** Keep keys that left the env files on the scrub list. Either add them to `EXTRA_SCRUB_KEYS`:
```js
const EXTRA_SCRUB_KEYS = Object.freeze([
    'STOP_LOSS_PERCENT', 'MEV_STRATEGY', 'TEST_WALLET_PRIVATE_KEY', ...FORK_SHELL_KEYS,
    // Plan 25-11 removed these from .env.example/test/.env.test; an old shell may still export them.
    'BSCSCAN_API_KEY', 'BASESCAN_API_KEY', 'ARBISCAN_API_KEY',
]);
```
Or widen the scrub to any `*_API_KEY` / `*_PRIVATE_KEY` / `*_TOKEN` name. Also add an envSentinel case that plants each removed key and asserts it is gone after `installRails`.

### WR-52: The legacy-package checks in ethersV6ToolboxConfig still read only the root manifest after Hardhat moved to contracts/ (commit cc232149)

**File:** `test/unit/ethersV6ToolboxConfig.test.ts:64-82`
**Issue:** Commit cc232149 pointed the toolbox and hardhat-ethers version checks at `contracts/package.json`, because Hardhat and its plugins now live there (lines 42-62). The two checks that guard against the ethers-v5 Hardhat stack, "no @nomiclabs/* packages" and "ethereum-waffle is not installed", were left on the root `package.json`. That is the one manifest where those plugins can no longer appear, since manifest.test.ts:72-73 already bans the Hardhat scopes at the root. In their current form both tests cannot fail for the case they exist to catch: someone adding `@nomiclabs/hardhat-ethers` or `ethereum-waffle` to contracts/package.json.
**Fix:** Run both checks over both manifests:
```ts
for (const manifest of ['package.json', 'contracts/package.json']) {
    const pkg = readJson(manifest) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    expect(names.filter((n) => n.startsWith('@nomiclabs/')), manifest).toEqual([]);
    expect(names, manifest).not.toContain('ethereum-waffle');
}
```

### WR-70: captureRehearsal's stage-1 "exit_state KEPT" check passes only because the read falls inside the finality re-check's 12 s sleep

**File:** `test/fork/captureRehearsal.fork.test.ts:533-561` (read at 537-538, assertions at 548-555)
**Issue:** Stage 1 reads `exit_state` once, after `waitForSellRow` returns. `waitForSellRow` polls every 2.5 s (lines 324-325), and interval mining keeps running at 500 ms per block. The row is deleted by `finishClose` when the depth re-check fires:
- `startInclusionRecheck` (`src/utils/mevStrategies/reconciliation.ts:465-480`) checks `head >= base + depth - 1` at once, then sleeps `blockTimeMs` (12 000 ms on eth) between checks.
- When the passthrough settle starts the re-check at 1 confirmation (the run-3 trace in 25-26-FORK-DIAGNOSIS.md:35-36), the row survives about 12 s. The stage-1 read lands inside that window only because of how the timing happens to fall.
- Nothing in the test controls this window. If the re-check is started later (the settle deciding at 2+ confirmations), or the test's RPC/DB reads are slow, the delete happens first. Then the "must be KEPT until the sell is final" check fails even though src behaved correctly.
- The usual response to such a flake on a money-path test is to loosen it, which is the failure mode this project has had before.

The snapshot can be made deterministic. `beginPendingClose` sets the buy row to `sold` synchronously before the `exit.full.close-pending` log (`src/exitEngine.ts:4251-4293`). With `watched` true, the re-check's first await prevents any delete before that log line. So a synchronous read inside the recording logger is exact.
**Fix:**
```ts
// in buildForkChainContext's record():
let closePendingSnapshot: { row: unknown; buyStatus: unknown } | null = null;
const record = (obj: unknown) => {
    if (obj && typeof obj === 'object' && 'op' in obj) {
        const fields = obj as Record<string, unknown>;
        opLog.push({ op: String(fields.op), fields });
        if (fields.op === 'exit.full.close-pending' && typeof fields.tradeId === 'number') {
            closePendingSnapshot = {
                row: readDb.prepare('SELECT trade_id, exit_status FROM exit_state WHERE trade_id = ?').get(fields.tradeId),
                buyStatus: readDb.prepare('SELECT status FROM trades WHERE id = ?').get(fields.tradeId),
            };
        }
    }
};
// stage 1 then asserts on closePendingSnapshot (row present, exit_status null, status 'sold'),
// not on a read taken whenever waitForSellRow happened to return.
```

### WR-71: exitStatePersistence Test 3 still seeds the legacy, probe-less row shape, so the failed-held restart case runs the pre-schema-13 re-baseline path, not the production one

**File:** `test/fork/exitStatePersistence.fork.test.ts:659-670` (seed), `:794` (resume)
**Issue:**
- 2c107622 established that every HEAD write path stores `probe_amount_raw`, and that a row without it is treated as pre-schema-13 and re-baselined on resume. It fixed Test 1 for that reason.
- Test 3 ("a restart resumes an exit_failed_held row ... the LADYS-class crown-jewel invariant") still calls `serializeExitState` with no `probeAmountRaw`/`tokenDecimals`. So `resumeExitMonitor` at `:794` takes `rebaselineLegacyState` (`src/exitEngine.ts:2551` → `:2137-2151`).
- That path sets entry, HWM and trailing to null/false and empties the samples (`src/utils/db.ts:448-453`), and sends a "stop-loss history reset" alert.
- The seeded `highWaterMark: 1_500_000` / `trailingActivated: true` are therefore discarded on resume, and the test never notices: it asserts only the timer, the anti-rug registration, `exit_status` and `exit_failure_count`.
- Result: the money-path claim "the keep-monitoring state is genuinely RESUMABLE from disk end-to-end" (lines 772-773) is proven only for a row shape production no longer writes. A regression that drops HWM or trailing when a HEAD-shape failed-held row is resumed would pass this test.
- Test 1 covers the non-legacy resume, but only for a row that is not failed-held.
**Fix:** Seed Test 3 as Test 1 now does, and assert that the strategy state survives the failed-held resume:
```ts
const originalTokenAmount = 1_000_000_000_000_000_000_000n;
dbMod.upsertExitState.run(exitEngine.serializeExitState({
    tradeId, entryPrice, highWaterMark: 1_500_000, trailingActivated: true,
    completedTierIndices: new Set<number>(), originalTokenAmount,
    urgencyStartTs: Date.now() - 30_000, volatilityTracker: tracker,
    probeAmountRaw: exitEngine.probeAmountFor(originalTokenAmount) as bigint, tokenDecimals: 18,
}));
// ...after the resume loop:
expect(postResume!.probe_amount_raw).not.toBeNull();
expect(postResume!.high_water_mark).toBe(1_500_000);
expect(postResume!.trailing_activated).toBe(1);
```

### WR-90: The AUD-BUY-032 fixedBug measured value changed meaning (behavioral call to file-existence check), with no assertion_edits record

**File:** `test/realpath/triage/AUD-BUY-032.test.ts:58-74` (commit 15dfae8a)
**Issue:** Before 15dfae8a, `honeypotIsAdapter` was measured by importing `src/utils/safetyProviders/honeypotIs` and, if `honeypotIsCheck` existed, calling it on the partial honeypot.is body (`await verdict(honeypotIs?.honeypotIsCheck, ...)`). Now it is `honeypotIsPresent ? 'module-present' : 'absent'`, a bare `fs.existsSync` over four file names. The fixedBug call itself is byte-identical (`actual,` is a bare identifier at line 74), so the proof hash in `.planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-BUY-032.json` still matches. That means `check.ts --stage phase24` can never flag this edit. The register (`findings/AUD-BUY-032.json`, status `verified`) has no `assertion_edits` entry, and no wave gate judged the new measurement stricter or equivalent. 25-20-SUMMARY:153 only says "the fixedBug call is byte-identical", which is exactly the check this edit sidesteps.

The new check is mostly stricter: a present module that lacks the export now fails where it used to pass as `'absent'`. It is narrower in one way. Vitest/Vite resolution, which the old import used, also resolves `.mts`, `.mjs`, `.tsx`, `.jsx`, `.json` and their `index.*` forms. A re-added `honeypotIs.mts` would now read `'absent'` and pass the claim. The claim is also no longer a real-path behavioral measurement of "partial response read as safe". It is a static presence check.
**Fix:** Have an independent gate reviewer judge the edit and record it (a note in the AUD-BUY-032 triage, or a gate record in the phase dir, since the four-hash `assertion_edits` schema cannot express an out-of-call change). Also make the presence check cover every extension the old import could resolve:
```ts
// Vite's default resolve.extensions (what the old dynamic import resolved), plus index files.
const EXTS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
const honeypotIsPresent = EXTS.some((ext) => fs.existsSync(honeypotIsBase + ext) || fs.existsSync(path.join(honeypotIsBase, `index${ext}`)));
```

### WR-91: fixedBug `actual` values are fed by helpers and locals that the phase edited, and the assertion-edit gate cannot see those edits (081e7eb2, 46011787)

**File:** these locals and helpers feed a fixedBug `actual` and were edited in this phase:
- `test/realpath/triage/AUD-BUY-020.test.ts:119`: `registered` feeds `actual.secondRegisteredFor` at line 125.
- `test/realpath/triage/AUD-EXIT-013.test.ts:180`: `registered` feeds `actual.antiRugDex` at line 186.
- `test/realpath/triage/AUD-BUY-002.test.ts:179`: `armed()` feeds `actual` at line 543.
- `test/realpath/triage/AUD-TX-012.test.ts:61`: `registeredWithAntiRug` feeds `actual.antiRugRegistered` at line 269.
- `test/realpath/triage/AUD-EXIT-040.test.ts:55`: the same helper, at line 86.
- `test/realpath/triage/AUD-ANTIRUG-027.test.ts:41`: `registered()`, at lines 97 and 134.
- `test/realpath/triage/AUD-TX-031.test.ts:72`: the same helper, feeding `observedState` at lines 310, 317, 374, 385 and 427.
- `test/realpath/triage/AUD-BUY-028.test.ts:222-223`: `otherGatesPassed` (46011787) feeds `...result` in four fixedBug calls at lines 266, 286, 312 and 334.

**Issue:** The proof and assertion-edit rule (PROTOCOL.md section 10, "Assertion edits") hashes only the TypeScript printer output of the `correct`/`actual` expressions inside the call. An edit to a local or helper that feeds `actual` changes the measured value without changing the hash.

081e7eb2 made exactly this edit, `graph.detector.getRegisteredPositions` to `graph.registry.getRegisteredPositions`, in 8 such places. 46011787 changed AUD-BUY-028's measurement from `c.isHoneypot === false` to `c.honeypot?.verdict === 'safe'`. Only AUD-ANTIRUG-008, where the identical swap happens inside the call, got an `equivalent` gate record. The others, including AUD-BUY-020 where the swap sits six lines above the call, were never judged.

By inspection each edit is equivalent. The registry function moved body-identical and reads the same singleton. For AUD-BUY-028, the old field was a constant `false`, and the new field can only be `'safe'` because the handler returns early on any other verdict before the skip log (src/bot.ts snipeNewPair/snipeNewV3Pool). So I am not claiming any assertion got weaker. The defect is that the gate meant to catch post-proof edits structurally misses this class, and the phase relied on "no fixedBug expression changes" (46011787 message, 25-20 SUMMARY) as if it were sufficient.
**Fix:** Either extend `fixed-bug-scan` to hash, alongside each call, the declarations of the identifiers its `correct`/`actual` reference (in-file locals and helpers, one level deep), so these edits show up as hash changes needing `--assertion-edit`. Or, as a minimum for this phase, have the W-gate reviewer record an `equivalent` judgment for each listed (ID, claim) in the same form as AUD-ANTIRUG-008's note.

### WR-92: The AUD-DB-005 knownBug and its register record name a cause that plan 25-15 made false, so the Phase 29 fix reading is now wrong

**File:** `test/realpath/triage/AUD-DB-005.test.ts:80` (describe title), `:119` (`actualPlain`); `.planning/audit/findings/AUD-DB-005.json` `triage.note`
**Issue:** After 2b1d3e92/2c99f691, `src/main.ts` imports `src/env/loadLegacyLogOrder.ts` first, so .env is now loaded **before** the logger. The observed `loggerLevel: 'info'` holds only because the loader deliberately holds LOG_LEVEL back (`loadEnvOnce({ holdBack: ['LOG_LEVEL'] })`, D-03). The test's own precondition now asserts this (`levelInProcessEnv` is null, line 110).

Two kept texts still give the old cause:
- The knownBug `actualPlain` says "the logger is created before .env is loaded, so the bot always logs at info", and the describe title says "because the logger is created before .env is loaded".
- The register note still says src/config.ts:5 calls dotenv.config(), that main.ts reads .env into a private object (main.ts:39-42), and, most importantly, that the Phase 29 fix is "loading .env before the logger's first import ... flips the claim to looks fixed". That fix is already in place and does **not** flip the claim. The real flip is removing the hold-back.

The file header was updated (lines 13-32), but the operator-facing `actualPlain` and the register record that Phase 29 (OD-10) will act on were not.
**Fix:** Update `actualPlain` to name the hold-back, for example: `'LOG_LEVEL in .env does nothing: the entry point loads .env but holds LOG_LEVEL back (D-03, src/env/loadLegacyLogOrder.ts), so the bot always logs at info.'`. Rewrite the register note through the one writer (same outcome, which merges the note): `set-triage.ts --id AUD-DB-005 --outcome confirmed --test-id AUD-DB-005 --note "<hold-back mechanism; Phase 29 reading: main.ts importing src/env/load.ts instead of loadLegacyLogOrder, or a lazy level, flips the claim>"`. Leave the describe title alone unless the triage run-evidence tuples (which carry the title) are regenerated with it.

## Info

### IN-01: The loader still honors shell DOTENV_ENCODING / DOTENV_FAST / DOTENV_DEBUG (and the DOTENV_CONFIG_* forms)

**File:** `src/env/loadEnv.ts:19-22, 43`
**Issue:** The header says the options are passed explicitly "so DOTENV_PATH / DOTENV_OVERRIDE in a shell cannot redirect the load". That is true for path, override and quiet. But dotenv 18's `optionsFromEnv` (node_modules/dotenv/dist/index.cjs, function `U`) also reads ENCODING, FAST and DEBUG from `DOTENV_*` / `DOTENV_CONFIG_*`. The loader does not pin these, so a stray shell `DOTENV_ENCODING=utf16le` silently produces zero keys, and with WR-01 nothing reports it. `DOTENV_FAST` switches parsers, and `DOTENV_DEBUG` prints key names to stdout.
**Fix:** Pass `encoding: 'utf8', debug: false, fast: false` explicitly, and extend the comment to list all six env-derived options.

### IN-02: "Shell wins" uses `in`, which also matches Object.prototype names; dotenv's populate used an own-property check

**File:** `src/env/loadEnv.ts:47`
**Issue:** `if (!(key in process.env))` treats a .env key such as `constructor`, `toString` or `valueOf` as already set by the shell, because `in` walks the prototype chain. dotenv's `populate` (the behavior being preserved) used `Object.prototype.hasOwnProperty.call(processEnv, key)`. Unrealistic key names, but it is a needless divergence from the documented rule.
**Fix:** `if (!Object.prototype.hasOwnProperty.call(process.env, key)) process.env[key] = value;`. This is case-insensitive on Windows, as dotenv's check was.

### IN-03: tokenSafety's module logger is now unused

**File:** `src/utils/tokenSafety.ts:2, 11`
**Commit:** 8647b965
**Issue:** `const log = logger.child({ module: 'tokenSafety' })` was used only by the deleted legacy functions. Every remaining function logs through `ctx.log`, and `grep '\blog\.'` finds no use. The `logger` import exists only for it. knip does not flag unused locals.
**Fix:** Delete line 11 and the `logger` import.

### IN-04: A stale comment points at a function this phase deleted

**File:** `src/utils/tokenSafety.ts:206-210`
**Commit:** 8647b965
**Issue:** "The single-chain variant at isLiquiditySufficient (line ~169) reads BOTH and is unaffected": 25-14 deleted `isLiquiditySufficient`.
**Fix:** Drop the last two sentences of that comment.

### IN-05: The legacy no-argument path of getProvider has no production caller left

**File:** `src/utils/provider.ts:984-990, 1013-1014, 1023, 1027`
**Commit:** 8647b965, cf065a54 (made dead)
**Issue:** The comment says the legacy no-argument `getProvider()` serves "pair discovery, the old token-safety helpers". Both were deleted in 25-14. Every remaining caller in src/ and scripts/ passes `(chain.name, chain.httpRpcUrl, chain.chainId)` (bot.ts:4385-4386, chainRegistry.ts:1011, scripts/preflight.ts:79-80). The `network || CONFIG.network` default, the `CONFIG.rpc` lookup and `LEGACY_NETWORK_CHAIN_IDS` are reached only by test/unit/provider.test.ts:106-149.
**Fix:** Either make `network`, `rpcUrl` and `chainId` required and delete the legacy fallback with its test cases (a scope call for Phase 29 HYG), or at least correct the comment so it does not name deleted callers.

### IN-06: Legacy CONFIG addresses now have no src/scripts reader, and their comment names callers that do not exist

**File:** `src/config.ts:586-594`
**Commit:** 8647b965, cf065a54 (and scripts/addLiquidity.ts deleted in this phase)
**Issue:** At the diff base, `CONFIG.factoryAddress`, `routerAddress`, `wethAddress` and `snipeAmountETH` were read only by the deleted pairDiscovery.ts, the deleted legacy tokenSafety functions and the deleted scripts/addLiquidity.ts. At HEAD there are 0 readers in src/ and scripts/; only test/realpath/triage/AUD-BUY-007.test.ts:97-98 reads two of them. The comment "Used by backward-compatible singleton functions (handleNewPair, executeSell, etc.)" is false. knip cannot see unused object properties.
**Fix:** Remove the four fields (and update AUD-BUY-007's two equality assertions to the scenario's own addresses), or rewrite the comment to say they are kept only for that test.

### IN-07: A failed re-arm after a reorg restore is alerted as "no LP baseline", now including the new ANTIRUG_ARM_UNBOUND path

**File:** `src/exitEngine.ts:2764-2779`; `src/anti-rug/registry.ts:15-17`
**Commit:** 081e7eb2 (makes the path newly reachable)
**Issue:** When `armAntiRugPosition` rejects (a registration that threw, or since 25-17 `ANTIRUG_ARM_UNBOUND`), the restore's single alert reads `anti-rug NOT re-armed (no LP baseline; inspect by hand)`. In that branch the LP baseline exists (`lp?.pair_or_pool_address` was truthy). The registry header calls this path "never silent", and it is not, but the operator is told the wrong cause. test/realpath/antiRugArmUnbound.test.ts only checks the substring `anti-rug NOT re-armed`.
**Fix:** Keep the failure reason and use it in the text:
```ts
let antiRugWhy = 'no LP baseline';
...
} catch (err) { antiRugWhy = `re-registration failed: ${(err as { code?: string }).code ?? (err instanceof Error ? err.message : String(err))}`; ... }
... `anti-rug ${antiRug ? 're-armed' : `NOT re-armed (${antiRugWhy}; inspect by hand)`}`
```

### IN-08: Generality without instantiation: the alert's `failed` / `unknown` wording and the verdict-checking guards can never be reached at either call site

**File:** `src/newTokenAlert.ts:16-36`; `src/bot.ts:2662, 2685, 3123, 3143`
**Category:** necessity
**Issue:** Both callers send the New-Token alert only after the early return on `honeypotResult.verdict !== 'safe'` (bot.ts:2564-2591 V2, 3032-3058 V3). TypeScript narrows `honeypotResult` to the safe variant from there on. So:
- `VERDICT_WORD.unsafe` / `.unknown` and the `null` arm of `honeypotSection`'s ternary are never reached from production.
- The `honeypotResult.verdict === 'safe' ? ... : null` ternaries at bot.ts:2662/3123 guard an impossible state. The phase's own comment at 3119-3120 says "only a safe result reaches here".
- The skip log's `honeypot.verdict` (2685, 3143) always reads `'safe'`. That is the same shape of constant field that CLEAN-05 removed as `isHoneypot`; only `method` carries information.

This rests on operator ruling D-04 (which names the three words), so it is Info.
**Fix:** None required. Optionally type the builders' `honeypot` as the safe variant (`Extract<HoneypotResult, { verdict: 'safe' }>`) and log only `method`, so the type system records the invariant. Keep the three-word mapping only if D-04 wants it for a future caller.

### IN-09: Phantom requirement: the loader's once-guard covers a double load that no production process performs

**File:** `src/env/loadEnv.ts:38-40`
**Category:** necessity
**Issue:** No production process loads two loader modules:
- In src/, only main.ts imports a loader (main.ts:30), and nothing imports main.ts in production (scripts/deliberate-buy.ts:45 spawns it).
- Each script imports exactly one loader.

Node's module cache already runs each loader's body once. A repeated `loadEnvOnce` is also idempotent by construction, since it only fills keys that are still unset. The one observable effect of the guard is to keep LOG_LEVEL held back when the legacy variant is followed by the plain one, and no process does that. AC-14 requires the guard, so this is judgment, not proof.
**Fix:** None required. If AC-14 is revisited, the guard can go; keep the duplicate-instance test only if the Symbol.for global stays.

### IN-30: check-empty-files.sh uses `:$f` as the object name and silently skips any `cat-file` failure

**File:** `scripts/check-empty-files.sh:54` (commit 0c9eb281)

**Issue:**

- **Ambiguous name:** `git cat-file -s ":$f"` reads `:N:<path>` as index stage N. On a POSIX filesystem, a staged empty file named like `2:notes.txt` resolves to stage 2 of `notes.txt` and fails.
- **Fail-open:** any `cat-file` failure is skipped with `|| continue`, which the comment justifies only for submodules. The empty file is therefore allowed through.
- **Reach:** on this operator's Windows/NTFS machine, `:` is not a valid filename character. I confirmed this: `git add` refuses the name. So this case is reachable only on Linux or macOS clones.
- **Self-test gap:** the self-test (`scripts/check-empty-files-selftest.ts`) has no case for the new "failed listing refuses" path.

**Fix:** Use `git cat-file -s ":0:$f"`; an explicit stage makes the rest of the name a literal path. Skip only real gitlinks, for example by reading the mode with `git ls-files -s -z -- "$f"` and skipping `160000`. Fail closed on any other error.

### IN-31: run-fork-suite trusts whatever report file sits at its pid path, and has no Node floor

**File:** `scripts/run-fork-suite.ts:71-72` and `:93-99` (commit 500afcf9)

**Issue:**

- **Stale report:** the report path is `os.tmpdir()/csb-fork-report-<pid>.json`. The `finally` block removes it after a run, but nothing removes it before Vitest starts. Suppose an earlier run was killed before its `finally` (SIGKILL, closed terminal) and Windows later reuses the pid. If Vitest then exits 0 without writing the JSON, the wrapper judges the stale report, which could be a passing one. This is the gate whose purpose is "a fork pass means the fork tests ran".
- **No floor:** unlike every other gate script, this one has no `assertNodeFloor`, even though its header (line 22) says "Node 26 or newer".

**Fix:** Call `fs.rmSync(reportPath, { force: true })` before `spawnSync`, or put a random suffix in the path (`crypto.randomUUID()`). Add `assertNodeFloor('run-fork-suite')` as the first statement.

### IN-32: The Node floor is major 26 while engines and .nvmrc require 26.15.0; the comment says they are equal

**File:** `scripts/lib/nodeFloor.ts:7-8` and `:19`

**Issue:**

- The comment says "NODE_FLOOR_MAJOR equals .nvmrc's major and the floor of package.json engines.node". But `engines.node` is `>=26.15.0`, chosen in 1bfb61e2 specifically as the 2026-12-07 security release.
- The scripts accept Node 26.0.0 through 26.14.x, the pre-security-release builds, and any future major (27, 28 and so on) without a warning.
- The old guard pinned one runtime exactly. The new one is open-ended upward, which loosens the guard on db-upgrade, backup-state and the gates. This is a deliberate D-10/OD-13 design choice, so it is info only.

**Fix:** Either compare the full version against `26.15.0` (read from `.nvmrc`, or a second constant pinned equal to it by `test/unit/nodeFloor.test.ts`), or correct the comment to say the floor is the major only. Consider a stderr warning when the running major is above the tested one.

### IN-33: `@types/node` is still on 22 while the runtime is Node 26

**File:** `package.json:63`, `contracts/package.json:25`

**Issue:** The root has `"@types/node": "^22.19.15"` and contracts has `"22.19.15"`, while `.nvmrc` and engines name 26.15.0. Node 23-26 APIs and changed signatures are typed as Node 22. Nothing fails today, but the type check no longer describes the runtime the scripts run on.

**Fix:** Move both to `@types/node` 26.x in a deps commit, or record the deferral with an owner phase.

### IN-34: `.prettierignore` lists the removed root `ignition/` folder

**File:** `.prettierignore:3`

**Issue:** 67607944 moved `ignition/` to `contracts/ignition/`, which line 2 (`contracts/`) already covers. The `ignition/` line now matches nothing, and it suggests a root Ignition folder still exists.

**Fix:** Delete line 3.

### IN-35: The "standalone" contracts package needs the root `node_modules` for its deploy CLI

**File:** `contracts/scripts/deploy-honeypot-checker.ts:37`; `README.md:227`

**Issue:** README.md:227 calls `contracts/` "the standalone `contracts/` npm package ... install it with `cd contracts && npm ci`". But the deploy CLI imports `../../src/utils/logger`, which needs `pino` from the root install. `contracts/package.json` does not declare pino. A contracts-only install, such as the `hardhat-compile` CI job, cannot run or type-check the deploy CLI. 25-09 kept this import on purpose (RESEARCH Open Question 3), but the README does not mention the dependency.

**Fix:** Say in README.md:227 and going-live.md:412/611 that the root `npm ci` must also be done before running the deploy CLI. Or give the CLI its own pino child logger from a contracts dependency.

### IN-50: The AC-29 static check proves the gate call exists, not that it runs first; realMainnetGate.ts claims more

**File:** `test/unit/forkHarnessGuards.test.ts:218-241` (`gateProblems`); claim at `test/fork/helpers/realMainnetGate.ts:18-21`
**Issue:** `gateProblems` accepts any file with at least one awaited call of `requireRealMainnetGate` or `prepareFork` that sits outside a try-with-catch. The call can be anywhere: in one test of several, or after the provider has already been used. It does not check that the gate is in a before-hook, or that it comes before the file's first send.

realMainnetGate.ts:18-21 says every node-talking file calls the gate "in its before-hook" and that forkHarnessGuards "checks every file statically". In fact:
- phase24/ufv09-price-probe.fork.test.ts:120-121 calls `pinFork` (a `hardhat_reset`) before `prepareFork`;
- the d34, od14 and ufv07 files call `prepareFork` inside individual tests, not in a before-hook.

Each of these still gates before any transaction, so nothing is unsafe today. But the check would also pass a file that sends first and gates later.
**Fix:** Either correct the helper's comment to say what the test enforces, or tighten `gateProblems`. One option: require the gate call to be inside a `beforeAll`/`beforeEach` body, or to come before the first `sendTransaction`/`send('eth_sendRawTransaction'…)`/`hardhat_*` call in the same function.

### IN-51: watchProcessTree's PowerShell wait for "GO" has no limit, and an empty watch reports exited: true

**File:** `test/rails/spawnRailedChild.ts:585`, `:616`, `:692-710` (commit d6c01145)
**Issue:** The `$capMs` limit (line 585) applies only to `WaitForExit`. `[Console]::In.ReadLine()` at line 616 has no limit. If a caller never calls `waitForExit`, the PowerShell child stays until the Vitest worker's stdin pipe closes, still holding handles to the killed processes. That happens, for example, when `killProcessTree` throws at deliberateLauncher.ts:331. The comment at line 584 says the watch "can never outlive a lost parent by more than ten minutes".

Separately, if the root pid is already gone when the CIM table is read, the script prints a bare `READY`. `watched` is then `[]`, and `waitForExit` returns `exited: true`, even though orphaned descendants of that root were never looked for. The function's doc says the watch is "Never a silent pass".
**Fix:** Bound the ReadLine wait, for example with `[Console]::In.ReadLineAsync().Wait($capMs)`, and exit when it times out. Have `watchWin32Tree` return `failedWatch('the root process was not in the process table')` when READY lists no pid.

### IN-52: The new antiRugRegistry singleton is missing from the duplicate-load guard test

**File:** `test/unit/guards/singleton.test.ts:26-55`
**Issue:** Plan 25-17 added `registerSingleton('antiRugRegistry', …)` (src/anti-rug/registry.ts:153). This is the state leaf the exit engine and the detector now share: a duplicate instance would split position state between `unsubscribeAntiRug` in exitEngine and the detector's registry. `GUARDED_MODULES` still lists only nonceAuthority, exitManager, exitEngine and antiRugDetector, even though 15dfae8a edited this file in the same phase. The plan's T-25-40 mitigation names only identity.test.ts, which proves identity in the realpath graph but runs none of the casing-alias, junction or require.cache-delete probes. src/chainStop.ts is also missing from the list, which predates this phase.
**Fix:** Add `{ name: 'antiRugRegistry', relPath: 'src/anti-rug/registry.ts', aliasBase: 'Registry.ts', … }` to `GUARDED_MODULES`.

### IN-53: Necessity: already-defended-elsewhere. Empty detector mocks guard a module nothing in these tests imports

**File:** `test/unit/exitEngine/{antiRugReason,exitInclusionLadder,exitWorker,exitWorkerRealPath,failedExitBalanceTruth,noDoubleSellReconcile,opEnrichment,partialSellDecoupled,pollTelemetry,sellNonceLock}.test.ts` and `test/unit/bot/watchdog.test.ts` (each at its `vi.mock('../../../src/anti-rug/detector', () => ({}))` line, e.g. antiRugReason.test.ts:207, watchdog.test.ts:216)
**Category:** necessity
**Issue:** Since 081e7eb2, `src/bot.ts` is the only src module that imports the detector (`grep -rln "anti-rug/detector'" src` → `src/bot.ts`). None of these 11 files loads `src/bot`: their dynamic imports are exitEngine, exitManager, nonceAuthority, txSettle, reconciliation and notifier. So the empty mock never stands in for anything. The comment "The real detector stays unloaded" describes a state the import graph already guarantees. Whether to keep it as a tripwire for cycle 1 coming back is a judgment call.
**Fix:** Remove the empty mocks, or say in one line that they are a deliberate tripwire for cycle 1 coming back. Either way, the depcruise cycle check already owns that concern.

### IN-54: ethersV6BigIntArithmetic's header and section comment describe tests that no longer exist

**File:** `test/unit/ethersV6BigIntArithmetic.test.ts:2`, `:12-15`
**Issue:** Commit b788a777 deleted the runtime part and rewrote line 3. Line 2 still says the file "Verifies that financial/wei arithmetic uses BigInt correctly". The "Part A: Static analysis — scan for dangerous Number() conversions…" heading (12-15) introduces two BigNumber-name scans, and no Number() scan exists. The wording overstates what the file proves.
**Fix:** Reword line 2 and the Part A heading to "no ethers v5 BigNumber class or method chain remains", and drop the "Part A" label now that there is no Part B.

### IN-55: envExampleReadSync's call-site resolution over-matches, which can hide an unread .env.example key

**File:** `test/unit/envExampleReadSync.test.ts:225-233` (`callsTo`)
**Issue:** For a function declaration, a method or a property function, every `x.<name>(…)` call anywhere in src/, scripts/ or contracts/ counts as a call site (line 233). That happens whatever `x` is. Literal arguments of unrelated same-named methods therefore become "read keys". That can make a key listed in .env.example look read when no env helper reads it. The current helper names are distinctive (`readEnvNumber`, `readChainGweiWei`, `bootDbPath` and others), so I found no false match today. The weakness is latent.
**Fix:** For a property-access callee, resolve the receiver's symbol with the checker. Accept the call only when the receiver is a namespace import of the declaring module, or the object literal that owns the property function.

### IN-56: The .env.test lock-step rule is written three times, with different key-case handling

**File:** `test/rails/selfcheck.cjs:181-192`, `test/unit/rails/envExampleSync.test.ts:46-58`, `test/unit/envExampleReadSync.test.ts:679` (`lockStepProblems`)
**Issue:** Commit 144c019d and 3189cb24 encode the same rule three times: the example keys, less ESSENTIAL_ENV_KEYS, plus TEST_ONLY_KEYS. Only `lockStepProblems` compares essential keys case-insensitively on win32, as core.cjs `keyEq` (1322-1324) and `applyEnv` do. envExampleSync.test.ts:54-55 and selfcheck.cjs:187 use case-sensitive `includes`/`indexOf`. A sentinel spelled `node_env` would therefore be refused by the rails at install on Windows, but reported differently by the two copies. The failure is still closed, just harder to diagnose.
**Fix:** Have envExampleSync.test.ts call `lockStepProblems` (exported from envExampleReadSync.test.ts or moved to test/helpers), and make the selfcheck compare with `keyEq` semantics.

### IN-70: The three replay files stop interval mining only inside the test body; the afterAll guard 25-26 added to captureRehearsal is missing from them

**File:** `test/fork/deliberateBuyReplay.fork.test.ts:164-175` (stop at `:329`), `test/fork/realLaunchReplay.fork.test.ts:191-203` (stops at `:482`, `:518`), `test/fork/exitStatePersistence.fork.test.ts:180-192` (stop at `:549`)
**Issue:**
- 3f3391dc added a best-effort `evm_setIntervalMining [0]` to captureRehearsal's afterAll so that a failed assertion does not leave 500 ms mining running on the shared node.
- The three sibling files edited in the same round (384e7944) have the same in-body-only stop, so a failing assertion leaves interval mining on for every later file.
- 25-06's single-invocation `test:fork` made this cross-file leak reachable. The 25-26 diagnosis classifies this class (state leaking between files) as the cause of failures D and E.
**Fix:** Add the same guard to each file's afterAll: `try { await provider?.send('evm_setIntervalMining', [0]); } catch { /* best-effort */ }`.

### IN-71: The ".bak was created" check in the legacy-JSON upgrade case cannot fail, because tempRepo writes `.bot-state.json.bak` before the run

**File:** `test/integration/dbUpgrade.test.ts:325`, `test/integration/fixtures/tempRepo.ts:130`
**Issue:**
- `makeTempRepo` always writes `.bot-state.json.bak` (`{"fixture":true}`). That was needed when the backup required it.
- Since 25-03 (90ce32ea) the file is optional; tempRepo's own header (lines 79-80) now says so.
- So `expect(fs.existsSync(`${json}.bak`)).toBe(true)` held before the upgrade ran. The rename to `.bak` (`src/utils/dbSchema.ts:854-858`, which silently replaces the fixture file) is proven only by `json` being gone and by the output string.
**Fix:** Stop writing `.bot-state.json.bak` in `makeTempRepo`, which is no longer needed after 25-03. Or, in this case, assert that the `.bak` content equals the imported JSON rather than only that the file exists.

### IN-72: The honeypots README's "Test wiring" step contradicts the corrected header

**File:** `test/fork/fixtures/honeypots/README.md:129-133`
**Issue:**
- 25-06 rewrote the header to say that only `eth-v3-honeypot.json` is read and that the two V2 fixtures are read by no test.
- Step 6 still says each fixture needs a matching `.each()` entry, and that deleting a fixture JSON without removing its entry makes the suite "fail to start".
- `honeypotChecker.fork.test.ts` has no fixture `.each()`; it reads one file by name (`:199-200`). Phase 28, which owns pinning or deleting these fixtures, would be misled.
**Fix:** Rewrite step 6 to describe the single by-name read (and its reason-carrying skip), or say that wiring a new fixture means adding a case that reads it.

### IN-73: honeypotDeploy.eth.test.ts skips silently if the Ignition record path moves, which goes against the fail-closed policy 25-06 applied to the fork files

**File:** `test/integration/honeypotDeploy.eth.test.ts:33-35`
**Issue:**
- `it.skipIf(!hasIgnitionArtifact || ...)` decides from `fs.existsSync(ignitionPath)`.
- 25-10 (cc232149) moved exactly this path. Had the edit been missed, the T-18-25 drift check would have turned into a quiet skip, not a failure.
- I verified the path is correct at HEAD (`contracts/ignition/deployments/chain-1/deployed_addresses.json` exists), so this is about robustness, not a current bug.
**Fix:** Throw when the committed record is missing (`if (!fs.existsSync(ignitionPath)) throw new Error(...)`), and keep the skip only for the `ETH_RPC_URL` environment condition.

### IN-74: Impossible-state guard: artifact re-checks in test bodies after beforeAll has already thrown

**File:** `test/fork/captureRehearsal.fork.test.ts:363`, `test/fork/exitStatePersistence.fork.test.ts:474`, `test/fork/realLaunchReplay.fork.test.ts:283`
**Category:** necessity
**Issue:**
- Since 25-06 (113160f4), each file's beforeAll throws when the HoneypotChecker artifact is missing (`captureRehearsal:182-184`, `exitStatePersistence:154-156`, `realLaunchReplay:172-174`) before `checkerArtifact` is assigned.
- A beforeAll that throws stops every test in the suite from running its body. So `if (!checkerArtifact) throw ...` in the body cannot fire.
- It survives mainly to narrow the `| null` type. Whether that is worth a runtime branch is a judgment call.
**Fix:** Declare `let checkerArtifact: { abi: unknown[]; bytecode: string };` (no `| null`), as `honeypotChecker.fork.test.ts:69` does, and drop the body re-checks.

### IN-90: The arm-unbound test does not pin the cause it claims, and the alert it accepts gives the wrong reason

**File:** `test/realpath/antiRugArmUnbound.test.ts:79-81`; `src/exitEngine.ts:2766-2778`
**Issue:** The test claims "the unbound arm failed loudly". It asserts only that `exit.sell.reorged-restore-antirug-failed` was logged and that some alert contains `anti-rug NOT re-armed`. It never checks that the logged `err.code` is `ANTIRUG_ARM_UNBOUND`, so any re-registration failure would pass it. The alert it accepts reads "anti-rug NOT re-armed (no LP baseline; inspect by hand)". For the new unbound-arm path that 25-17 routes into this catch, that reason is wrong: the LP baseline exists, and the arm is what is missing.
**Fix:** Assert the logged error, for example `recordedLogs().slice(fromLog).find((l) => l.obj?.op === 'exit.sell.reorged-restore-antirug-failed')?.obj?.err` carries code `ANTIRUG_ARM_UNBOUND`. Consider making the alert reason name the caught error's code rather than always saying "no LP baseline".

### IN-91: The identity test header says there are five guarded modules; there are six

**File:** `test/realpath/ordering/identity.test.ts:5-8, 160` (header rewritten by 081e7eb2)
**Issue:** `registerSingleton` is called in six src modules: detector, registry, chainStop (`src/chainStop.ts:33`, since 24-18), exitEngine, exitManager and nonceAuthority. The phase rewrote the header to "The five guarded modules", which leaves out chainStop, and `GUARDED` still has no chainStop entry. So "in the new epoch a second copy is still refused, for every guarded module" does not cover it. The missing entry predates the phase; the wrong count is new.
**Fix:** Correct the count, and add a `chainStop` entry to `GUARDED` with `load` and `loadSecond` (`?realpath-second-copy`).

### IN-92: "FakeWebSocket matches ws" dropped its version pin, but the test still checks hardcoded expectations, not the ws library

**File:** `test/realpath/harness.test.ts:1375-1386`; `test/realpath/harness/chain.ts:373-375` (ac79bd60)
**Issue:** The describe title went from "matches ws 8.17.1" to "matches ws". Every assertion is a literal expectation, such as `'WebSocket is not open: readyState 0 (CONNECTING)'`, that was written against 8.17.1 and re-checked by hand against 8.23.2. Nothing ties the fake to the installed ws, so a later ws bump that changes these paths would leave this test green while its title says it matches.
**Fix:** Keep the reviewed version in the title or comment, and add a guard such as `expect(createRequire(import.meta.url)('ws/package.json').version).toBe('8.23.2')`. A ws bump then forces a re-review of the fake.

### IN-93: An empty section header was left behind in scriptsStatic.ts

**File:** `test/realpath/triage/fixtures/scriptsStatic.ts:130-132`
**Issue:** 15dfae8a deleted the AUD-SCRIPTS-001 helpers but kept the "AUD-SCRIPTS-001: relative imports and the compiler's module resolution" banner, which now has nothing under it. The file header (lines 592-594 of the diff) already records the removal.
**Fix:** Delete the three banner lines.

### IN-94: The env matrix lists loader variables under the config module, and its failure message points to the wrong file

**File:** `test/realpath/env/envMatrix.test.ts:192-193, 640`
**Issue:** The loader's literal names are merged into `astNames.config`. The coverage loop's message at line 640 then reports a loader name as `a literal read in ${files.config}` (src/config.ts). The worker never imports the loader (config no longer imports it), so the loader's reads are listed from the AST only and never observed at run time. The header (lines 11-14) says the read "is counted under the config label", which overstates this.
**Fix:** Keep a separate `loader` entry in `files` and `astNames` for the message, or reword the header and message to say the loader names are inventoried statically under the config label.

### IN-95: `sc.registry` and `sc.graph.registry` are two different registries

**File:** `test/realpath/harness/world.ts:234-235, 389` (081e7eb2) vs `:699, 1459`
**Issue:** `Scenario.registry` is the chain registry (`Map<string, ChainConfig>`, passed as `startDexListener(sc.ctx, dex, sc.registry)`). The new `Graph.registry` is the anti-rug position registry module. Both are read as `sc.registry` and `sc.graph.registry` in the same tests (for example AUD-TX-003.test.ts:104 and :124), which invites a wrong-object edit in a capital-safety test.
**Fix:** Rename the graph key to `antiRugRegistry`, matching its singleton name and the `identity.test.ts` key. This is a mechanical rename over the files 081e7eb2 touched.

## Pre-existing (not counted)

**Slice A:**

- `src/api/middleware/auth.ts:40,50`: `apiKey` is never type-checked. A JSON body with a non-string `apiKey` reaches `.length` / `Buffer.from`, and a non-ASCII key whose UTF-16 length matches but whose byte length differs makes `timingSafeEqual` throw RangeError (an unhandled 500). There is no auth bypass. Only the import line changed in this phase.
- `src/bot.ts:2663-2700`: the V2 New-Token alert ("Honeypot check: passed", "Locked: Yes/No") is sent before the safety bank's verdict, so an alert can be followed by "Safety checks failed, skipping". This was already true before CLEAN-05; the phase only changed the honeypot line.

**Slice B:**

These are outside the phase's changed lines, but worth knowing:

- **Docs say tests load `.env`:** `docs/TESTING.md:16` ("`vitest.config.ts` calls `dotenv.config()` at module load, so any variable defined in `.env` ... is available to the test runtime") and `docs/CONFIGURATION.md:227` say this. Neither `vitest.config.ts` at c479c493 nor at HEAD loads dotenv, and the SAFE-02 rails exist to block `.env` from tests. The docs describe the opposite of a capital-safety rail.
- **Wrong `npm test` scope:** `docs/DEVELOPMENT.md:44` and `docs/TESTING.md:269` say `npm test` runs "unit + integration + fork". `package.json:13` runs unit, integration and realpath.
- **Missing session helper:** `docs/operations/going-live.md:109` tells the operator to run `npx ts-node gen-session.ts`. No such file exists; the helper is `scripts/telegram-login.ts`.
- **Stale migration claim:** `README.md:154` says `src/utils/db.ts` "runs schema migrations at module load". Since Phase 24 the bot refuses an older schema and only `npm run db:upgrade` migrates.

**Slice C:**

- **Missing exports in the bot-test mocks (unchanged by the 081e7eb2 move).** The registry and detector mocks in deliberateBuyAffordability, deliberateBuyArmMonitoring, noDoubleBuyReconcile, exitFailedHeldResume and inclusionReconciliation (installBotMocks) do not supply `getRegisteredPositions`, `rebindAntiRugPosition` or `stopAntiRugHttpPollers`, all of which src/bot.ts imports (bot.ts:152-154). Vitest throws when a missing mock export is accessed, so any of these tests that reaches `ensureArmedWithRetry` (bot.ts:5483), `rebaselineAtRestart` (6199), the resume retry (6382) or shutdown (6943) takes a contained catch/retry path instead of the real logic. Before the phase the same names were missing from the detector mocks, so nothing got worse.
- **DB tripwire bypass through `nativeBinding`.** better-sqlite3's `nativeBinding` option (lib/binding.js:9-15) loads an addon from any path. A copied addon whose path matches neither `better_sqlite3.node` nor `better-sqlite3/prebuilds/*.node` is never wrapped (core.cjs:1048-1054, 1066-1074), and an addon object passed directly bypasses the wrapper entirely.
- **contracts/.env is not protected.** `protectedEnvHit` (core.cjs:422-434) blocks `.env*` only directly under a protected root, so `contracts/.env` is not covered. The fork Hardhat config guards its own dotenv call with the rails-present check, so the risk depends on an operator creating that file.

---

**Slice D:**

- `test/fork/realLaunchReplay.fork.test.ts:75` sets `STOP_LOSS_PERCENT`, but config reads `STOP_LOSS_PCT` (`src/config.ts:607`). The comment at `:364-365` ("fixedStopPrice = entryPrice * 0.70") describes a setting that never takes effect. Present since d22a4ebc (21-03).
- `test/fork/setup.ts:34`: `spawn('npx', ['hardhat','node','--fork', rpcUrl, ...], { shell: true })` puts the archive URL, API key included, on a `cmd.exe` command line. It is visible in the OS process list, and a shell metacharacter in a URL (for example `&` in a query string) would break or inject on Windows. The phase only added `cwd`.
- `test/fork/honeypotChecker.fork.test.ts:135-148,186` and `test/fork/honeypotMultiAmount.fork.test.ts:120-132,184`: a failed `addLiquidityETH` is caught and logged, and the case still asserts only `verdict !== 'safe'`. With no pool, any revert passes, so the mode-specific claim is never exercised.
- `test/integration/wsReconnect.test.ts:108-188`: the backoff and HTTP-fallback cases re-implement the logic inside the test and assert on their own copy, so they cannot fail on a src change.

---

**Slice E:**

- `test/realpath/triage/fixtures/deliberateLauncher.ts:343-355`: on a launcher world fault (tree not fully exited, or database not released), `withLauncher` throws before `takeCaseLedger(ledgerRunId)`. The child's rail ledger folder under the OS temp dir is never collected or removed. This is not new in 25-08 (the database-release branch already had it), but 25-08 adds a second branch that skips it.

---

## Read Log

### Slice A

Files opened (full unless a range is given):
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/common.md, A.txt
- src/alphaDrop.ts (1-150)
- src/anti-rug/detector.ts: the full 081e7eb2 hunk set via git show, plus HEAD 85-118, the import-usage greps, line 228, line 3571
- src/anti-rug/events.ts (1-113)
- src/anti-rug/registry.ts: the full file via the 081e7eb2 diff (new file); `git diff 081e7eb2 HEAD` is empty
- src/api/emergencyJob.ts (1-358)
- src/api/middleware/auth.ts (1-106)
- src/api/routes/controls.ts (1-317)
- src/api/ws/broadcaster.ts (1-43)
- src/bot.ts: 1-171 (imports via grep), 2540-2739, 3058-3162, 4752-4781, and greps for honeypotResult/safeEvidence/getProvider
- src/chainStop.ts (1-185)
- src/config.ts (1-623)
- src/env/load.ts, src/env/loadEnv.ts, src/env/loadLegacyLogOrder.ts (full, via the 2b1d3e92 diff, unchanged since)
- src/exitEngine.ts: 79-90 (import hunk), 2700-2809 (restoreHeldAfterReorg and restoreHeldOrAlert), line 5510
- src/main.ts (1-316)
- src/newTokenAlert.ts (full, via the 46011787 diff)
- src/preflight.ts (1-1097)
- src/telegramListener.ts (1-281)
- src/utils/amounts.ts (1-137)
- src/utils/dbPath.ts: 105-135, 315-350 (hunks and surrounding code)
- src/utils/dbSchema.ts: 738-800 (hunks and surrounding code)
- src/utils/envNumber.ts: 755-1204 (all hunks and surrounding code)
- src/utils/exitManager.ts (1-376)
- src/utils/honeypot/bytecodeScan.ts: hunks 85-125 and 300-310 via the 15dfae8a diff, plus internal-use greps
- src/utils/honeypot/types.ts (1-76)
- src/utils/notifier.ts (1-192)
- src/utils/positionDex.ts (1-70)
- src/utils/provider.ts: 940-1057, plus lifecycle greps (release/destroy/wsOwners)
- src/utils/redact.ts (1-240)
- src/utils/safetyProviders/lockShare.ts (1-136)
- src/utils/safetyProviders/unicrypt.ts (1-89)
- src/utils/tokenSafety.ts (1-317)
- src/utils/walletNonceScan.ts (1-41)
- Cross-reference reads: src/guards/directEntry.ts (1-50), src/guards/singleton.ts (1-80), src/utils/processLock.ts (120-140, 315-340), contracts/package.json, contracts/scripts/deploy-honeypot-checker.ts (greps), contracts/hardhat.config.ts (greps), package.json, tsconfig.json, node_modules/dotenv/dist/index.cjs (the config, populate and optionsFromEnv functions), node_modules/dotenv/dist/index.d.ts (option greps), test/unit/anti-rug/registryArm.test.ts, test/realpath/antiRugArmUnbound.test.ts, test/realpath/triage/AUD-EXIT-020.test.ts (greps), test/unit/env/loadEnv.test.ts (1-60), test/unit/newTokenAlert.test.ts (1-120), test/unit/envExampleReadSync.test.ts (600-619, 725-760, 860-890), dashboard/src/pages/ChainControls.tsx and dashboard/src/lib/emergencyJob.ts (imports)

git commands run:
- `git log --format='%h %s' c479c493..HEAD -- <file>` for all 34 files
- `git show 2b1d3e92 -- src/` (and `--stat`); `git show 2b1d3e92 --format= -- test/realpath/env/envMatrix.test.ts`
- `git show cc232149 -- src/preflight.ts` (and `--stat`)
- `git show 081e7eb2 -- src/` (and `--stat`); `git show 081e7eb2 --format= -- test/realpath/ordering/boot.test.ts test/realpath/ordering/identity.test.ts`; `git diff 081e7eb2 HEAD -- src/anti-rug/registry.ts`
- `git show ebee452c -- src/` (and `--stat`)
- `git show 46011787 -- src/` (and `--stat`)
- `git show 8647b965 -- src/bot.ts src/utils/tokenSafety.ts`
- `git show cf065a54 -- src/bot.ts`; `git show b788a777 -- src/bot.ts` (and both `--stat`)
- `git show 5a4ce074 -- src/` (and `--stat`)
- `git show 15dfae8a -- src/` (and `--stat`)
- `git show 77215f6b -- src/` (and `--stat`)
- `git grep` at c479c493 for: destroyWsOwner, removeWsProvider, findWsOwner, stoppedChainNames, removeClient, _resetPositionDexForTesting, registerStopLoss/TakeProfit/TimedSell, the tryAcquireSellLock/releaseSellLock/clearAllTimersForToken callers, CONFIG.factoryAddress/routerAddress/wethAddress/snipeAmountETH
- `git show c479c493:package.json` (dotenv 17.2.0); `git log c479c493..HEAD -- package.json`; `git log -G dotenv` (e1b5a7b9)

Nothing was modified, committed or run beyond read-only git, grep and one `node -e` read of a dotenv dist file.

### Slice B

**Full reads (cat -n or Read, whole file at HEAD):** `.nvmrc`, `.git-blame-ignore-revs`, `.gitattributes`, `.prettierignore`, `.prettierrc.json`, `knip.json`, `.dependency-cruiser.cjs`, `tsconfig.json`, `contracts/tsconfig.json`, `eslint.config.mjs`, `contracts/package.json`, `package.json`, `.gitignore`, `scripts/signing-census-exceptions.json`, `contracts/hardhat.config.ts`, `contracts/scripts/deploy-honeypot-checker.ts`, `.github/workflows/test.yml`, `scripts/lib/nodeFloor.ts`, `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`, `docs/TESTING.md`, `docs/ARCHITECTURE.md`, `scripts/db-init.ts`, `scripts/db-upgrade.ts`, `scripts/check-empty-files.sh`, `scripts/check-empty-files-selftest.ts`, `scripts/telegram-login.ts`, `scripts/recover-sell-ladys.ts`, `scripts/audit-honeypot-checker.ts`, `scripts/preflight.ts`, `contracts/contracts/FakeToken.sol`, `scripts/run-fork-suite.ts` (whole file via its new-file diff in 500afcf9 plus the 1bfb61e2 header hunk).

**Partial reads:**

- `.env.example`: lines 1-120 (Read), plus every key line 120-347 (grep).
- `README.md`: grep for commands, paths and versions over the whole file; lines 150-156, 236-242, 270-275; diffs.
- `docs/CONFIGURATION.md`: lines 1-12 and 220-231; grep for commands and paths.
- `docs/operations/going-live.md`: lines 165-198; grep for commands, paths and Node.
- `scripts/backup-state.ts`: lines 560-689; grep of all path constants; full diffs of 90ce32ea, cc232149 and 1bfb61e2.
- `scripts/check-recordings-compared.ts`: lines 595-700 and 740-810; diffs of 15dfae8a and 1bfb61e2.
- `scripts/revert-proof.ts`: lines 1830-1989; full diffs of 09200b72 and 1bfb61e2; c7463497 stat and body.
- `contracts/contracts/honeypot/HoneypotChecker.sol`, `contracts/test/fixtures/contracts/Honeypot.sol`, `contracts/test/fixtures/contracts/RugPull.sol`: import and pragma lines (grep). Contents were verified byte-identical renames (`git diff -M --summary`, 100%), so the Solidity bodies have no phase change.
- Floor-only and loader-only scripts (`capture-baselines`, `capture-launch`, `check-commit-taxonomy`, `check-knownbug-flips`, `check-real-db-migration`, `check-realpath-mocks`, `check-signing-census`, `check-vi-mock-paths`, `forensic-db`, `fork-capture`, `fork-results-extract`, `nac01-exact-value-check`, `pause`, `resume`, `red-proof-bot-wiring`, `red-proof-conversions`, `triage-report`, `update-recordings`, `verify-prod-untouched`): every changed hunk with git's context, from 1bfb61e2, da7af396, b0cb46e1 and da8930f5, plus a grep of each script's first module-level statements to confirm the floor and loader order.

**Cross-file reads:** `src/env/loadEnv.ts`, `src/env/load.ts`, `src/env/loadLegacyLogOrder.ts`, `src/utils/logger.ts` (lines 1-10), `test/fork/setup.ts` (lines 1-45), `test/fork/helpers/hardhatChildEnv.ts` (grep), `tsconfig.bot.json`, `contracts/ignition/.gitignore`, `contracts/node_modules/dotenv/lib/main.js` (lines 18-36, 132-136, 226-320, grep), `contracts/node_modules/dotenv/package.json` (version), `src/config.ts` (grep), `src/chainRegistry.ts` (grep), `test/realpath/harness/serializer.ts` (grep), the c479c493 versions of `src/config.ts`, `vitest.config.ts`, `package.json`, `docs/TESTING.md`, `docs/operations/going-live.md` and `scripts/db-upgrade.ts` (grep).

**git show (semantic commits):** 1bfb61e2, 5f9d852d, cc232149, a382a6f9, 67607944 (stat), 144c019d (body), 36da6799, 15dfae8a, 500afcf9, 4a66e715, 22896539, 2bdb6975, aee2721c, 6e01dd29, 456a8b73, 3653e509, 29f6fab2, cf065a54, da7af396, 90ce32ea, 09200b72, c7463497 (stat), 0c9eb281, b0cb46e1, da8930f5, 6cb4be82, fbe7a0b0 (stat), 00040bdc (stat), 5fd187c8, e1b5a7b9, cea738a7, 665fad19, 980427ba, ac79bd60, 77215f6b, 1fb65810. Also `git log` per file for all 61 paths.

**Commands run (read-only):** `tsc --noEmit -p contracts/tsconfig.json` on Node 26.15.0 (exit 0); `git check-ignore` / `git status --ignored` on contracts/; `git ls-files --eol`; existence checks for every knip entry; a throwaway git repo under the scratchpad to try the `:N:` object-name case (refused by NTFS).

### Slice C

Files opened (full unless a range is given):
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/common.md, C.txt
- test/.env.test: key names, comment lines and rule checks only (awk tests on DB_PATH, *_LIVE_EXECUTE, *_URL and ALLOW_REAL_MAINNET emptiness); no value printed
- test/fixtures/api.fixtures.ts, receipt.fixtures.ts, tokenSafety.fixtures.ts (full)
- test/helpers/exitSettleStub.ts, strategyChain.ts (full); testOnlyEnvKeys.ts (full, via its creating diff; unchanged since except format)
- test/rails/core.cjs: 1-170, 206-285, 384-487, 740-1089, 1318-1531
- test/rails/probes/dotenvProbe.ts, notifierProdPathProbe.ts (full)
- test/rails/selfcheck.cjs: 1-200
- test/rails/spawnRailedChild.ts: the d6c01145 hunks (lines 53-58 and 490-752 at HEAD), with grep for line anchors
- test/unit/anti-rug/registryArm.test.ts (full); detectorEvaluator.test.ts, detectorRegistry.test.ts, dryRunTimestamp.test.ts (phase hunks)
- test/unit/bot/deliberateBuyArmMonitoring.test.ts: 1-60, plus grep of mock and assert sites and the phase hunk; deliberateBuyAffordability, exitFailedHeldResume, noDoubleBuyReconcile, snipeFailClean, twoStageSigint, watchdog (phase hunks, plus grep)
- test/unit/checkEmptyFiles.test.ts, manifest.test.ts, nodeFloor.test.ts, newTokenAlert.test.ts, ethersV6BigIntArithmetic.test.ts, ethersV6ToolboxConfig.test.ts, forkHarnessGuards.test.ts, hardhatConfigIsolation.test.ts, guards/singleton.test.ts (full)
- test/unit/env/entryEnvFirst.test.ts, env/loadEnv.test.ts, env/fixtures/loadEnvProbe.ts (full)
- test/unit/envExampleReadSync.test.ts (full, via its creating diff 3189cb24; HEAD differs only by format; HEAD line anchors via grep)
- test/unit/rails/envExampleSync.test.ts, envSentinel.test.ts, hardhatChildEnv.test.ts (full); forkShellOnly.test.ts 1-160 plus phase hunks; dotenvSrcSkip.test.ts, spawnSites.test.ts (phase hunks)
- test/unit/configEnvVar.test.ts, mainEntry.test.ts, telegramListener.test.ts, safetyBank/isLiquidityLockedForChain.test.ts, mevStrategies/gasMultiplier.test.ts, inclusionReconciliation.test.ts, inclusionReconciliationConfig.test.ts (phase hunks)
- test/unit/exitEngine/{antiRugReason,exitInclusionLadder,exitWorker,exitWorkerRealPath,failedExitBalanceTruth,noDoubleSellReconcile,opEnrichment,partialSellDecoupled,pollTelemetry,sellNonceLock}.test.ts (phase hunks, plus grep of dynamic imports)
- Cross-file: src/anti-rug/registry.ts 290-345 plus export grep; src/bot.ts 5425-5495, 6185-6215, 6365-6435 plus import grep; src/newTokenAlert.ts (full); src/utils/exitManager.ts (grep); test/fork/helpers/realMainnetGate.ts 1-58; test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts 20-60; test/fork/phase24/ufv09-price-probe.fork.test.ts 100-160; test/fork/phase24/forkResults.ts 67-95; test/fork/phase24/forkKit.ts 95-110; test/helpers/sourceGraph.ts (grep); node_modules/better-sqlite3/lib/binding.js 1-60, lib/database.js 1-72, lib/index.js, lib/win32-x64.js, package.json exports, src/objects/database.cpp (grep); .prettierrc, .prettierignore; contracts/package.json and package.json (grep); .planning/phases/25-.../25-17-PLAN.md and 25-22-SUMMARY.md (grep)

git commands run:
- `git log --format='%h %s' c479c493..HEAD -- <each of the 59 files>`
- `git show 3597da58 -- test/rails/core.cjs`
- `git show 3189cb24 -- test/rails/core.cjs test/helpers/testOnlyEnvKeys.ts test/unit/envExampleReadSync.test.ts`
- `git show 144c019d --stat`; `git show 144c019d -- test/rails/selfcheck.cjs test/unit/rails/envExampleSync.test.ts test/unit/rails/envSentinel.test.ts`; `git show 144c019d -- test/.env.test` (values redacted by sed)
- `git show 081e7eb2 --stat`; `git show 081e7eb2 -- test/unit/`; `git show 081e7eb2 -- src/bot.ts src/exitEngine.ts`
- `git show 15dfae8a -- test/fixtures test/helpers test/unit/anti-rug/dryRunTimestamp.test.ts test/unit/bot test/unit/guards/singleton.test.ts test/unit/mevStrategies/inclusionReconciliation.test.ts test/unit/safetyBank/isLiquidityLockedForChain.test.ts`
- `git show 8647b965 -- test/fixtures/tokenSafety.fixtures.ts`
- `git show b788a777 -- test/unit/ethersV6BigIntArithmetic.test.ts test/unit/bot/exitFailedHeldResume.test.ts test/unit/mevStrategies/inclusionReconciliation.test.ts`; `git show 5a4ce074 -- test/unit/bot/exitFailedHeldResume.test.ts`
- `git show cc232149 -- test/unit/ethersV6ToolboxConfig.test.ts`; `git show ac79bd60 -- test/unit/ethersV6ToolboxConfig.test.ts`
- `git show d6c01145 --stat`; `git show d6c01145 -- test/rails/spawnRailedChild.ts`
- `git show 2c99f691 --stat`; `git show 2c99f691 -- test/rails/probes test/unit/configEnvVar.test.ts test/unit/mainEntry.test.ts test/unit/rails/dotenvSrcSkip.test.ts`
- `git show 1f979bdf -- test/unit/env/fixtures/loadEnvProbe.ts test/unit/rails/spawnSites.test.ts`
- `git show bfd7a060 -- test/unit/rails/dotenvSrcSkip.test.ts`; `git show e48ec88b -- test/unit/env/entryEnvFirst.test.ts`
- `git show 1fb65810 -- test/unit/rails/forkShellOnly.test.ts`; `git show 5ed417f3 -- test/unit/rails/forkShellOnly.test.ts test/unit/hardhatConfigIsolation.test.ts test/unit/rails/hardhatChildEnv.test.ts`
- `git show b0cb46e1 -- test/unit/mevStrategies`; `git show ebee452c -- test/unit/telegramListener.test.ts`
- `git show 46011787 --stat`; `git show 46011787 -- src/bot.ts` (first 150 lines)
- `git show c479c493:src/bot.ts` (alert template lines and 2340-2390); `git show c479c493:package.json` (grep better-sqlite3); `git show c479c493:src/utils/exitManager.ts`, `src/utils/nonceAuthority.ts` (import lines); `git show c479c493:test/unit/ethersV6BigIntArithmetic.test.ts` (describe/it lines)
- `git diff c479c493 HEAD --stat -- test/unit/forkHarnessGuards.test.ts`

No test suite was run, no repo file was modified, and the real .env, data/ and the live database were not opened.

### Slice D

**Files opened (full):**
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/common.md
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/D.txt
- test/fork/setup.ts (1-110)
- test/fork/helpers/hardhatChildEnv.ts (1-70)
- test/fork/helpers/realMainnetGate.ts (1-58)
- test/fork/phase24/forkResults.ts (1-184)
- test/fork/honeypotDeploy.eth.fork.test.ts (1-88)
- test/fork/snipeLifecycle.test.ts (1-194)
- test/fork/captureRehearsal.fork.test.ts (1-625)
- test/fork/deliberateBuyReplay.fork.test.ts (1-349)
- test/fork/exitStatePersistence.fork.test.ts (1-819)
- test/fork/antiRugDetector.fork.test.ts (1-763)
- test/fork/realLaunchReplay.fork.test.ts (1-527)
- test/fork/honeypotChecker.fork.test.ts (1-328)
- test/fork/honeypotMultiAmount.fork.test.ts (60-211; lines 1-59 seen in the 113160f4/5ed417f3 diffs)
- test/fork/realMainnetGate.fork.test.ts (1-70)
- test/fork/phase24/forkKit.ts (1-929)
- test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts (1-140)
- test/fork/fixtures/honeypots/README.md (1-170)
- test/integration/honeypotDeploy.eth.test.ts (1-41)
- test/integration/backupState.test.ts (1-31)
- test/integration/fixtures/tempRepo.ts (1-60)
- test/integration/dbUpgrade.test.ts (1-355)
- test/integration/dbUpgradeNodeFloor.test.ts (1-102)
- test/integration/fixtures/dbUpgradeOldNodeChild.ts (1-22)
- test/integration/fixtures/loadedModulesProbe.ts (1-76)
- test/integration/fixtures/cliDefaultUrl.ts (1-98)
- test/integration/wsReconnect.test.ts (1-255)
- .planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-FORK-DIAGNOSIS.md (1-188)
- .planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-FORK-DIAGNOSIS-1.md (1-33)
- ~/.claude/gsd-core/references/necessity-review.md (1-80)

**Files opened (partial):**
- test/integration/api/health.test.ts (1-80; the 15dfae8a hunk at 2-5, 80-83)
- test/integration/anti-rug/botWiring.test.ts (1-120; hunks via 15dfae8a, 081e7eb2, 5a4ce074, b788a777 at ~167-172, 293-333, 365-370, 415-420)
- test/integration/preflightInvocation.test.ts (140-200, 290-347; the ebee452c and 15dfae8a hunks)
- test/integration/anti-rug/multiSignalEnd2End.test.ts (081e7eb2 and 15dfae8a hunks only: ~127-131, 379-790 import lines)
- test/integration/api/chains.test.ts, test/integration/api/wsPush.test.ts, test/integration/killswitchCheckpoints.test.ts, test/integration/midRunWalletCheck.test.ts, test/integration/pauseCli.test.ts, test/integration/pauseFlow.test.ts, test/integration/v2HoneypotIntegration.test.ts, test/integration/v3HoneypotIntegration.test.ts (changed hunks of 15dfae8a and 8647b965 only)
- src/exitEngine.ts (391-540, 2137-2151, 4250-4309, 6518-6617)
- src/utils/mevStrategies/reconciliation.ts (446-506, 1200-1260)
- src/utils/mevStrategies/passthrough.ts (280-360)
- src/utils/txManager.ts (240-270, 390-410)
- src/utils/dbSchema.ts (850-870)
- src/utils/db.ts (448-453 via grep)
- src/bot.ts (14-30, 6185-6205, 6360-6435, 4655-4690)
- vitest.config.ts (55-110)
- contracts/ignition/deployments/chain-1/journal.jsonl (lines 6-7 via grep), deployed_addresses.json (full)
- test/.env.test (lines 25, 26, 187, 195 via grep only)
- test/fixtures/api.fixtures.ts (export lines via grep)
- test/fork/fixtures/honeypots/*.json (tokenAddress/forkBlockNumber via grep)

**git commands run:**
- `git log --format='%h %s' c479c493..HEAD -- <file>` for each of the 38 files
- `git show ad1cfefe -- test/fork/`
- `git show 384e7944 -- test/fork/`
- `git show 3f3391dc b36378f1 2c107622 -- test/fork/`
- `git show d73ca5c0 5a825974 -- test/`
- `git show 500afcf9 113160f4 5ed417f3 1fb65810 -- test/fork/setup.ts test/fork/helpers/`
- `git show 15dfae8a -- test/integration/ test/fork/` (saved to scratchpad D-15df.diff and read in full)
- `git show 15dfae8a -- test/fixtures/api.fixtures.ts`
- `git show 113160f4 --stat` and `git show 113160f4 -- <fork test files>` (two invocations)
- `git show 081e7eb2 -- test/fork/ test/integration/`
- `git show 5ed417f3 -- <fork test files>`
- `git show 4b538cab 90ce32ea cc232149 -- test/integration/`
- `git show 36da6799 --stat` and `git show 36da6799 -- test/integration/`
- `git show 1f979bdf -- test/integration/`
- `git show ebee452c 5a4ce074 b788a777 8647b965 -- test/integration/`
- `git log -S"STOP_LOSS_PERCENT" -- test/fork/realLaunchReplay.fork.test.ts`

---

_Reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Slice E

Git commands run:
- `git log --format=%h c479c493..HEAD -- <file>` for all 82 files
- `git show --stat` for: b8871676, ebee452c, 081e7eb2, 2b1d3e92, 15dfae8a, ac79bd60, cc232149, 33293c63, f82d4a54, 46011787, 2c99f691, d6c01145, b0cb46e1
- `git show <c> -- test/realpath` (full diff) for: 081e7eb2, ebee452c, 15dfae8a, f82d4a54, d6c01145, ac79bd60, cc232149, 2b1d3e92, 2c99f691, b0cb46e1, 33293c63
- `git show 46011787` (full, src and test)
- `git diff --stat c479c493 HEAD -- test/realpath/recordings` and `git log c479c493..HEAD -- test/realpath/recordings` (both empty)
- `git log -S"registerSingleton('chainStop'" -- src/chainStop.ts`
- Scripted base-vs-HEAD comparisons over all 82 files using `git show c479c493:<f>`: knownBug/fixedBug call counts, it/test counts, skip/only/todo counts and `expect(` counts.
- A TypeScript AST scan of the fixedBug/knownBug `actual` properties in AUD-BUY-020, AUD-EXIT-013, AUD-BUY-002, AUD-TX-012, AUD-TX-031, AUD-EXIT-020, AUD-EXIT-040, AUD-ANTIRUG-027, AUD-BUY-061, AUD-EXIT-014, AUD-EXIT-007 and AUD-TX-003.

Files opened (full unless a range is given):
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/common.md
- C:/Users/jackc/AppData/Local/Temp/claude/s/566241840066/scratchpad/cr/E.txt
- test/realpath/env/envMatrix.test.ts (1-746, full)
- test/realpath/antiRugArmUnbound.test.ts (full)
- test/realpath/harness/telegram.ts (1-75)
- test/realpath/harness/world.ts (360-392, plus grep of registry/ForTesting references)
- test/realpath/harness/setup.ts (130-175)
- test/realpath/harness.test.ts (1386-1420, plus grep)
- test/realpath/ordering/identity.test.ts (100-175)
- test/realpath/triage/AUD-BUY-032.test.ts (40-110)
- test/realpath/triage/AUD-BUY-028.test.ts (190-300)
- test/realpath/triage/AUD-DB-005.test.ts (80-130)
- test/realpath/triage/AUD-ANTIRUG-008.test.ts (267-287)
- test/realpath/triage/fixtures/deliberateLauncher.ts (225-355)
- test/realpath/triage/fixtures/scriptsStatic.ts (125-140)
- grep-only: test/realpath/buyClaim.test.ts; test/realpath/triage/{AUD-BUY-020, AUD-EXIT-013, AUD-BUY-002, AUD-TX-012, AUD-TX-031, AUD-EXIT-020, AUD-EXIT-040, AUD-ANTIRUG-027, AUD-TX-002, AUD-EXIT-004, AUD-BUY-006}.test.ts
- Cross-file: test/rails/spawnRailedChild.ts (520-753); src/anti-rug/registry.ts (295-350, plus grep); src/exitEngine.ts (2761-2779 via grep context); src/env/loadLegacyLogOrder.ts (1-40); src/bot.ts (grep of alphaDropHandlers); src/telegramListener.ts and src/alphaDrop.ts (grep); test/integration/preflightInvocation.test.ts (335-347); test/realpath/fixtures/exitKillChild.ts (45-75); test/realpath/triage/fixtures/loopbackChain.ts (grep)
- Register and protocol: .planning/audit/PROTOCOL.md (203-272, 341-353, plus a heading grep); .planning/audit/findings/{AUD-ANTIRUG-008, AUD-BUY-032, AUD-BUY-009, AUD-BUY-028, AUD-DB-005}.json (triage blocks); a grep of .planning/phases/25-behavior-neutral-cleanup-dependencies/*.md for AUD-BUY-032
- $HOME/.claude/gsd-core/references/necessity-review.md

Coverage note (honest scope): for the 82 files, every hunk of every non-format phase commit was read in the `git show` output above, which includes each hunk's surrounding diff context. The files listed with ranges were also read at HEAD around those hunks. The rest of each file was covered by the scripted whole-file checks (bug-call, test, skip and expect counts against the base) rather than a line-by-line read. The phase changed only comments and the 20a90da8 formatting in those regions, and formatting is out of scope by the brief.
