---
phase: 26-toolchain-esm
reviewed: 2026-12-15T03:36:51Z
depth: standard
files_reviewed: 270
files_reviewed_list:
  - .github/workflows/test.yml
  - .planning/audit/tools/assign-cards.ts
  - .planning/audit/tools/betterleaks/fixture-check.ts
  - .planning/audit/tools/check.ts
  - .planning/audit/tools/lib.ts
  - .planning/audit/tools/relay-probe-tx006.ts
  - .planning/audit/tools/render.ts
  - .planning/audit/tools/seal-verify.ts
  - .planning/audit/tools/set-ruling.ts
  - .planning/audit/tools/set-triage.ts
  - .planning/audit/tools/signing-census.ts
  - .planning/audit/tools/slice-files.ts
  - .planning/audit/tools/test-identity.ts
  - contracts/scripts/deploy-honeypot-checker.ts
  - eslint.config.mjs
  - knip.json
  - package.json
  - scripts/audit-honeypot-checker.ts
  - scripts/backup-state.ts
  - scripts/capture-baselines.ts
  - scripts/capture-launch.ts
  - scripts/check-commit-taxonomy.ts
  - scripts/check-empty-files-selftest.ts
  - scripts/check-knownbug-flips.ts
  - scripts/check-mythril-report.ts
  - scripts/check-real-db-migration.ts
  - scripts/check-realpath-mocks.ts
  - scripts/check-recordings-compared.ts
  - scripts/check-signing-census.ts
  - scripts/check-vi-mock-paths.ts
  - scripts/db-init.ts
  - scripts/db-upgrade.ts
  - scripts/deliberate-buy.ts
  - scripts/forensic-db.ts
  - scripts/fork-capture.ts
  - scripts/fork-results-extract.ts
  - scripts/in-memory-mutant-overlay.cjs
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
  - scripts/telegram-login.ts
  - scripts/triage-report.ts
  - scripts/update-recordings.ts
  - scripts/verify-prod-untouched.ts
  - scripts/vitest.in-memory-mutant.config.ts
  - src/api/routes/antiRug.ts
  - src/api/routes/chains.ts
  - src/api/routes/controls.ts
  - src/api/server.ts
  - src/bot.ts
  - src/env/loadEnv.ts
  - src/exitEngine.ts
  - src/guards/directEntry.ts
  - src/guards/singleton.ts
  - src/main.ts
  - src/preflight.ts
  - src/utils/exitAbort.ts
  - src/utils/mevStrategies/bloxroute.ts
  - src/utils/mevStrategies/flashbots.ts
  - src/utils/mevStrategies/passthrough.ts
  - src/utils/mevStrategies/reconciliation.ts
  - src/utils/mevStrategies/types.ts
  - src/utils/repoRoot.ts
  - test/fixtures/api.fixtures.ts
  - test/fork/fixtures/realLaunches/README.md
  - test/fork/helpers/redactForkUrl.ts
  - test/fork/honeypotChecker.fork.test.ts
  - test/fork/honeypotMultiAmount.fork.test.ts
  - test/fork/phase24/forkCaptureRelay.ts
  - test/fork/phase24/forkResults.ts
  - test/helpers/sourceGraph.ts
  - test/integration/anti-rug/botWiring.test.ts
  - test/integration/anti-rug/wsReconnectBackfill.test.ts
  - test/integration/backupState.test.ts
  - test/integration/dbGuards.test.ts
  - test/integration/dbInit.test.ts
  - test/integration/dbUpgrade.test.ts
  - test/integration/dbUpgradeNodeFloor.test.ts
  - test/integration/directEntryGuard.test.ts
  - test/integration/fixtures/cliDefaultUrl.ts
  - test/integration/fixtures/cliDialProbe.ts
  - test/integration/fixtures/dbGuardChild.ts
  - test/integration/fixtures/dbUpgradeChild.ts
  - test/integration/fixtures/dbUpgradeOldNodeChild.ts
  - test/integration/fixtures/dbWriteHolder.ts
  - test/integration/fixtures/loadedModulesProbe.ts
  - test/integration/fixtures/lockHolder.ts
  - test/integration/fixtures/startupFailureChild.ts
  - test/integration/killswitchCheckpoints.test.ts
  - test/integration/mainStartup.test.ts
  - test/integration/pauseCli.test.ts
  - test/integration/pauseFlow.test.ts
  - test/integration/preflightCli.test.ts
  - test/integration/processLock.test.ts
  - test/integration/txManager.test.ts
  - test/integration/v2HoneypotIntegration.test.ts
  - test/integration/v3HoneypotIntegration.test.ts
  - test/integration/wsReconnect.test.ts
  - test/rails/probes/dotenvProbe.ts
  - test/rails/probes/notifierProdPathProbe.ts
  - test/rails/probes/tsProbe.ts
  - test/rails/spawnRailedChild.ts
  - test/rails/vitest.fork-rehearsal.config.ts
  - test/realpath/buyClaim.test.ts
  - test/realpath/buyIntentKillPoints.test.ts
  - test/realpath/env/envMatrix.test.ts
  - test/realpath/env/fixtures/vitestFlagChild.ts
  - test/realpath/exitAttemptKillPoints.test.ts
  - test/realpath/exitPricing.test.ts
  - test/realpath/fixtures/buyKillChild.ts
  - test/realpath/fixtures/buyKillParent.ts
  - test/realpath/fixtures/exitKillChild.ts
  - test/realpath/fixtures/globalRejectionChild.ts
  - test/realpath/fixtures/sharedDbChild.ts
  - test/realpath/fixtures/wsSubscribeChild.ts
  - test/realpath/globalRejection.test.ts
  - test/realpath/harness.test.ts
  - test/realpath/harness/chain.ts
  - test/realpath/harness/setup.ts
  - test/realpath/harnessCapture.test.ts
  - test/realpath/harnessRestart.test.ts
  - test/realpath/operator/vitest.seeded-dashboard.config.ts
  - test/realpath/ordering/boot.test.ts
  - test/realpath/ordering/identity.test.ts
  - test/realpath/preflightKeys.test.ts
  - test/realpath/recordingsScan.ts
  - test/realpath/secretRedaction.test.ts
  - test/realpath/triage/AUD-ANTIRUG-002.test.ts
  - test/realpath/triage/AUD-API-008.test.ts
  - test/realpath/triage/AUD-BUY-002.test.ts
  - test/realpath/triage/AUD-BUY-005.test.ts
  - test/realpath/triage/AUD-BUY-011.test.ts
  - test/realpath/triage/AUD-BUY-051.test.ts
  - test/realpath/triage/AUD-DB-005.test.ts
  - test/realpath/triage/AUD-DB-006.test.ts
  - test/realpath/triage/AUD-DB-007.test.ts
  - test/realpath/triage/AUD-DB-009.test.ts
  - test/realpath/triage/AUD-DB-010.test.ts
  - test/realpath/triage/AUD-DB-015.test.ts
  - test/realpath/triage/AUD-DB-025.test.ts
  - test/realpath/triage/AUD-DB-026.test.ts
  - test/realpath/triage/AUD-DB-027.test.ts
  - test/realpath/triage/AUD-DB-030.test.ts
  - test/realpath/triage/AUD-DB-034.test.ts
  - test/realpath/triage/AUD-DB-038.test.ts
  - test/realpath/triage/AUD-DB-043.test.ts
  - test/realpath/triage/AUD-EXIT-001.test.ts
  - test/realpath/triage/AUD-EXIT-002.test.ts
  - test/realpath/triage/AUD-EXIT-004.test.ts
  - test/realpath/triage/AUD-EXIT-005.test.ts
  - test/realpath/triage/AUD-EXIT-006.test.ts
  - test/realpath/triage/AUD-EXIT-010.test.ts
  - test/realpath/triage/AUD-EXIT-014.test.ts
  - test/realpath/triage/AUD-EXIT-017.test.ts
  - test/realpath/triage/AUD-EXIT-022.test.ts
  - test/realpath/triage/AUD-EXIT-023.test.ts
  - test/realpath/triage/AUD-EXIT-030.test.ts
  - test/realpath/triage/AUD-EXIT-031.test.ts
  - test/realpath/triage/AUD-EXIT-032.test.ts
  - test/realpath/triage/AUD-SCRIPTS-015.test.ts
  - test/realpath/triage/AUD-SCRIPTS-016.test.ts
  - test/realpath/triage/AUD-SCRIPTS-017.test.ts
  - test/realpath/triage/AUD-SCRIPTS-020.test.ts
  - test/realpath/triage/AUD-TESTI-040.test.ts
  - test/realpath/triage/AUD-TX-009.test.ts
  - test/realpath/triage/AUD-TX-016.test.ts
  - test/realpath/triage/AUD-TX-021.test.ts
  - test/realpath/triage/AUD-TX-026.test.ts
  - test/realpath/triage/AUD-TX-037.test.ts
  - test/realpath/triage/AUD-TX-054.test.ts
  - test/realpath/triage/fixtures/AUD-ANTIRUG-003-split.ts
  - test/realpath/triage/fixtures/AUD-API-002-restart.ts
  - test/realpath/triage/fixtures/AUD-DB-015-bootChild.ts
  - test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts
  - test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts
  - test/realpath/triage/fixtures/AUD-SCRIPTS-020-boot.ts
  - test/realpath/triage/fixtures/AUD-SCRIPTS-020-midbackup.ts
  - test/realpath/triage/fixtures/bundleWaitCrash.ts
  - test/realpath/triage/fixtures/childCase.ts
  - test/realpath/triage/fixtures/dbImportWrites.ts
  - test/realpath/triage/fixtures/dbOpenHolder.ts
  - test/realpath/triage/fixtures/dbProbeChild.ts
  - test/realpath/triage/fixtures/deliberateLauncher.ts
  - test/realpath/triage/fixtures/deliberateLauncherEntry.ts
  - test/realpath/triage/fixtures/goplusHeldAnswer.ts
  - test/realpath/triage/fixtures/hostHeaderCrash.ts
  - test/realpath/triage/fixtures/launcherForwardSeam.cjs
  - test/realpath/triage/fixtures/logLevelOrder.ts
  - test/realpath/triage/fixtures/mudraHeldAnswer.ts
  - test/realpath/triage/fixtures/notifierFailedAlert.ts
  - test/realpath/triage/fixtures/preflightDbChild.ts
  - test/realpath/triage/fixtures/preflightLoadedChild.ts
  - test/realpath/triage/fixtures/preflightRpcFailure.ts
  - test/realpath/triage/fixtures/processLockChild.ts
  - test/realpath/triage/fixtures/scriptsStatic.ts
  - test/realpath/triage/fixtures/unhandledRejectionCrash.ts
  - test/realpath/triage/fixtures/wsReconnectRefused.ts
  - test/unit/anti-rug/detectorRegistry.test.ts
  - test/unit/anti-rug/exitTrigger.test.ts
  - test/unit/bot/deliberateBuyAffordability.test.ts
  - test/unit/bot/deliberateBuyArmMonitoring.test.ts
  - test/unit/bot/exitFailedHeldResume.test.ts
  - test/unit/bot/noDoubleBuyReconcile.test.ts
  - test/unit/bot/snipeFailClean.test.ts
  - test/unit/bot/twoStageSigint.test.ts
  - test/unit/checkEmptyFiles.test.ts
  - test/unit/commitTaxonomyGate.test.ts
  - test/unit/env/entryEnvFirst.test.ts
  - test/unit/env/fixtures/loadEnvProbe.ts
  - test/unit/env/loadEnv.test.ts
  - test/unit/ethersV6ToolboxConfig.test.ts
  - test/unit/exitEngine/antiRugBounded.test.ts
  - test/unit/exitEngine/antiRugReason.test.ts
  - test/unit/exitEngine/exitInclusionLadder.test.ts
  - test/unit/exitEngine/failedExitBalanceTruth.test.ts
  - test/unit/exitEngine/noDoubleSellReconcile.test.ts
  - test/unit/exitEngine/partialSellDecoupled.test.ts
  - test/unit/exitEngine/pollTelemetry.test.ts
  - test/unit/exitEngineSell.test.ts
  - test/unit/forkHarnessGuards.test.ts
  - test/unit/forkKit.test.ts
  - test/unit/guards/singleton.test.ts
  - test/unit/guards/tsconfigCasing.test.ts
  - test/unit/mainEntry.test.ts
  - test/unit/mevStrategies/inclusionReconciliation.test.ts
  - test/unit/positionsHelper.test.ts
  - test/unit/rails/childRails.test.ts
  - test/unit/rails/dbTripwireSetup.test.ts
  - test/unit/rails/dotenvSrcSkip.test.ts
  - test/unit/rails/forkLedgerProject.test.ts
  - test/unit/rails/spawnSites.test.ts
  - test/unit/rails/verifyProdRedact.test.ts
  - test/unit/rails/vitestEnvFile.test.ts
  - test/unit/realpathMockGate.test.ts
  - test/unit/recordingsComparedGate.test.ts
  - test/unit/safetyBank/checkTokenMetadataForChain.test.ts
  - test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts
  - test/unit/safetyBank/isLiquidityLockedForChain.test.ts
  - test/unit/safetyBank/isLiquiditySufficientForChain.test.ts
  - test/unit/safetyBank/simulateSwapForChain.test.ts
  - test/unit/signingCensusGate.test.ts
  - test/unit/thirdPartyHttpFence.test.ts
  - test/unit/updateRecordingsGate.test.ts
  - tsconfig.json
  - vitest.config.ts
  - dashboard/src/vite-env.d.ts
  - scripts/check-action-pins.ts
  - scripts/import-smoke.ts
  - scripts/lib/requireNodeFloor.ts
  - scripts/lint-report.ts
  - src/guards/nodeFloor.ts
  - src/twoStageShutdown.ts
  - test/helpers/recordLoads.ts
  - test/integration/fixtures/resolveDbPathChild.ts
  - test/rails/probes/duplicateLoadProbe.ts
  - test/rails/probes/importProbe.ts
  - test/rails/probes/moduleScopeDb.ts
  - test/realpath/harness/v2Dex.ts
  - test/realpath/operator/ctrlCEntry.ts
  - test/realpath/triage/fixtures/dbPathAnchorChild.ts
  - test/unit/botNodeFloor.test.ts
  - test/unit/ci/actionPins.test.ts
  - test/unit/rails/fixtures/ledgerRunChild.ts
findings:
  critical: 0
  warning: 3
  info: 2
  total: 5
  necessity: 0
status: issues_found
---

# Phase 26: Code Review Report

**Reviewed:** 2026-12-15T03:36:51Z
**Depth:** standard
**Files Reviewed:** 270
**Status:** issues_found

## Summary

Scope: the 270 files in `.planning/phases/26-toolchain-esm/review/review-files.txt`, each reviewed as its change from `154e85a8` to HEAD. I read the 18 new files whole. For the other 252, I read the raw `git diff` for every production, script, config, CI and audit-tool file. For the 191 test files I read a normalized hunk diff of the whole set: every test file was diffed after removing the mechanical forms the README lists, so only the real changes were left. Where the diff alone could not show the effect, I read the surrounding code: `src/main.ts` `observeStart`, `src/bot.ts` `closeAndExit`, `directEntry` `canonical`, `check-realpath-mocks` `checkVitestConfig`, the rails `syncBuiltinESMExports`, and the `@flashbots/ethers-provider-bundle` build.

I ran small, harmless checks with Node 26.15.0. I did not run the bot or any script with signing, selling or DB-writing power, and I did not run the test suite.
- `process.argv[1]`, `import.meta.filename` and `import.meta.main` in a scratch ES module, to check the new direct-entry guard against `node src/bot.ts`, a casing alias, an extensionless start and an `import()` start.
- `--env_file` versus `--env-file`, to see whether the rails' env-file check can be bypassed.
- Default and named imports from every CommonJS package `src/` imports, to confirm that interop resolves to the expected callables.
- The two offline gate functions (`check-action-pins.ts`, `checkVitestConfig`) on crafted inputs in the scratchpad.
- A TypeScript-AST scan of `src/`, `scripts/`, `test/` and `.planning/audit/tools` for top-level statements placed between imports. Under ESM, import hoisting would reorder those statements.

The production ESM conversion holds up on the focus areas:
- **Import hoisting:** no `src/` or `scripts/` file has a statement between its imports, so ESM import hoisting reorders nothing. The scan only found Vitest test files, which Vitest already ran as ESM.
- **Start order and direct-entry guards:** the bot's Node floor is imported first, then the env loader, then the lock (`src/main.ts:32-52`). `import('./bot.ts')` runs after the lock, and `observeStart` still catches a failed load. `refuseIfDirectEntry` now reads `process.argv[1]`. Node resolves that to the absolute entry path, and `canonical()` lower-cases it on win32, so `node SRC/bot.ts` is still refused. `node src/bot` and `node SRC/BOT.TS` fail before any code runs.
- **Two-stage shutdown:** `src/twoStageShutdown.ts` is byte-identical to the block it replaced in `src/bot.ts`, apart from the separator lines. The static `closeDb` import loads the same module instance as before.
- **Classes:** the conversion of parameter properties to explicit fields leaves no field initializer that reads a constructor parameter.
- **Rails:** the rails call `syncBuiltinESMExports`, so ESM named imports of built-ins still see their wraps. `spawnRailedChild` refuses every code-loading flag. Node ignores `--env_file`, so the underscore spelling is not a bypass.
- **CI:** every job has `timeout-minutes`, the token is `contents: read`, and every `uses:` line is SHA-pinned.
- **Dual ethers copies:** the Flashbots library uses no `instanceof` on ethers types. Loading two copies is a decision recorded under D-16 and AC-41.

Findings:
- Two gates that exist to block regressions this phase cared about can be passed by inputs they should refuse. Both were confirmed by running the gate:
  - The SHA-pin check passes unpinned actions written in YAML flow or quoted-key form.
  - The realpath config gate refuses any `resolve` key on the project, but only `alias` at the root.
- Operator-facing refusal messages, usage text and the "BOT STOPPED / UNMONITORED" Telegram alerts still tell the operator to restart with `npm start`. Plan 26-13 proved that command fails D-06, so D-07 applies.

No necessity findings: the guards I checked either cross a trust boundary or are deliberate fail-closed layers. The CI/CD rubric (`cicd-review-patterns.md`) and the necessity rubric (`necessity-review.md`) were both read and applied.

## Warnings

### WR-01: The action-pin gate passes unpinned actions written in YAML flow-mapping or quoted-key form

**File:** `scripts/check-action-pins.ts:26`
**Issue:** `USES_LINE = /^\s*(?:-\s+)?uses:\s*(.*)$/` only recognizes `uses:` as the first key on a line, in block form. YAML also allows `- { uses: actions/checkout@v4 }`, `- {name: x, uses: owner/repo@main}` and `- "uses": owner/repo@main`, and GitHub Actions accepts all of them. None of these lines matches, so the gate never sees them.

Reproduced with the real gate, against a scratch folder holding one flow-mapping step on `@v4`, one quoted-key step on `@main` and one pinned step: `node scripts/check-action-pins.ts --dir <scratch>` printed `PASS 1 uses: lines in 1 workflow file(s)` and exited 0.

CI-04 / AC-52 says every `uses:` must be a full SHA. This is the gate CI runs first, and the comment at `.github/workflows/test.yml:14-18` says it "fails the build on any other form". The count assertion in `test/unit/ci/actionPins.test.ts:72` (12 lines) protects only `test.yml`. A new workflow file written in flow style would pass with no error.

**Fix:** Fail closed on any `uses` key the strict form does not cover. For example, strip comments, then flag every line that contains a `uses` key in any position or quoting, and accept only the strict block form:
```ts
const ANY_USES_KEY = /(?:^|[\s{,])["']?uses["']?\s*:/;
// in scanWorkflowText, per line (after removing a ` #...` comment and skipping whole-line comments):
if (ANY_USES_KEY.test(code)) {
    const m = USES_LINE.exec(l);
    const value = m ? m[1].trimEnd() : code.trim();
    out.push({ file, line: i + 1, value, pinned: m !== null && PINNED.test(value) });
}
```
Add the three forms above to the `actionPins.test.ts` sample as `pinned: false` rows. A real YAML parse of each workflow would be stronger, but the regex keeps the gate offline and dependency-free.

### WR-02: The realpath config gate refuses any `resolve` key on the project, but only `alias` at the root

**File:** `scripts/check-realpath-mocks.ts:620-625`
**Issue:** Plan 26-10/26-11 changed the project-level check (`:657-662`) to refuse every `resolve` key: "the project must load every module as production does". The `config-empty-alias-refused` self-test case pins this with `resolve: { alias: [], conditions: ['require'] }` and expects two problems.

The root-level check still refuses only `resolve.alias`. With `extends: true`, which `vitest.config.ts` and the seeded-dashboard config both use, the realpath project inherits the root `resolve`. So `conditions`, `mainFields`, `dedupe` or `extensions` moved one level up are never checked.

Confirmed by calling `checkVitestConfig` on two scratch configs. With `resolve: { conditions: ['require'] }` at the root it returned `[]` (pass). With the same key on the project it returned `["config-alias"]`.

AC-40's point is that the realpath project resolves modules (including ethers' ESM versus CommonJS build) exactly as production does. A root-level resolve key can change that without tripping the gate.

**Fix:** Apply the project rule at the root too:
```ts
const rootResolve = root.get('resolve');
if (rootResolve) {
    const r = propsOf(rootResolve, 'the root resolve');
    for (const [k, v] of r ?? [])
        add(v, 'config-alias', `a root resolve.${k} is inherited by the realpath project (extends: true) and changes which file a specifier loads`);
}
```
Add a `config-root-resolve-refused` case to `configSelfTestCases()`, with a root `resolve: { conditions: ['require'] }` expecting `['config-alias']`.

### WR-03: Refusal messages, usage text and the "UNMONITORED" alerts still tell the operator to start with `npm start`, which the 26-13 proof ruled out

**File:** `src/guards/directEntry.ts:19`, `src/bot.ts:7009`, `src/bot.ts:4574`, `src/bot.ts:6925`, `src/bot.ts:6961`, `src/main.ts:9`, `src/main.ts:13`, `src/main.ts:64`, `scripts/deliberate-buy.ts:5`, `scripts/deliberate-buy.ts:22`, `scripts/deliberate-buy.ts:34`
**Issue:** The Ctrl+C proof (STATE.md, 26-13, 2026-12-15) found that `npm start` fails D-06 in Git Bash: the prompt returns before the bot exits. D-07 therefore applies, and the documented start and deliberate-buy command became Node 26's `node.exe` by full path on `src/main.ts`. `docs/operations/going-live.md:219`, `README.md:532` and STATE all say not to use `npm start` for real runs.

The plan says "src comments" follow the new command (AC-48). But the strings the bot shows the operator at the moments they act still name `npm start`:
- The `directEntry` refusal was rewritten in this phase from "npx ts-node src/main.ts or npm start" to "(npm start)". The `bot.ts:7009` refusal got the same rewrite.
- The bad-flag usage line at `main.ts:64` says `npm start -- --deliberate-buy ...`, on the deliberate-buy path where the runbook explicitly says not to use npm.
- The three Telegram alerts at `bot.ts:4574`, `bot.ts:6925` and `bot.ts:6961` say "Positions on X are now UNMONITORED ... until you restart the bot with npm start". In that emergency, an operator who follows the alert starts the bot the one way the phase proved can return the prompt mid-stage-1. Closing the window at that point ends the bot during its shutdown, which is the failure D-06 exists to prevent.
- `scripts/deliberate-buy.ts:34` prints "(the same as: npm start -- --deliberate-buy ...)".

**Fix:**
- **Refusal, usage and comment lines** (`directEntry.ts:19`, `bot.ts:7009`, `main.ts:9`, `main.ts:13`, `main.ts:64`, `deliberate-buy.ts:5`, `deliberate-buy.ts:22`, `deliberate-buy.ts:34`): name the D-07 form, for example `start the bot with Node 26 on src/main.ts (node src/main.ts; see docs/operations/going-live.md section 8), not npm start`. Also fold the leftover `'...' + '...'` concatenation at `directEntry.ts:19` into one literal.
- **The three alert texts:** these are runtime behavior and may appear in recordings, so under D-11 record them as one finding card with a RED-proof test. The operator then rules: either a `behavior(26-findings)` commit after the final toolchain gate, or assignment to a later phase. Do not change them inside a toolchain commit.

## Info

### IN-01: The D-12 type corrections add casts and cast-equivalents in tests (NAC-06)

**File:** `test/realpath/triage/AUD-TX-037.test.ts:40-42`, `test/unit/guards/singleton.test.ts:33-70`, `test/realpath/harnessCapture.test.ts:241-245`
**Issue:** NAC-06 bans adding casts or suppressions. These spots add them:
- `AUD-TX-037.test.ts` adds `null as string | null` and `null as boolean | null`.
- `singleton.test.ts` adds `import('../../../src/utils/NonceAuthority' as string)`, plus five more, to silence TS1149.
- `harnessCapture.test.ts` re-types `dbModule.upsertExitState` through an annotated binding that widens its parameter type. This is a cast in effect, without `as`.

None of these changes runtime behavior, but each is a new escape from the type checker that the Phase 28 type-coverage ratchet will have to count.

**Fix:**
- `AUD-TX-037`: hold the values in an object, so narrowing does not apply: `const seen: { grantChain: string | null; ethBuyStillSettling: boolean | null } = { grantChain: null, ethBuyStillSettling: null };`.
- `singleton.test.ts`: build the alias specifier at run time, as `duplicateLoadProbe.ts` does, for example `const alias: string = path.join(...); import(pathToFileURL(alias).href)`.
- Otherwise, record the remaining sites for Phase 28, as D-12 allows when the intent is unclear.

### IN-02: harnessCapture changes a test input value, not just its type

**File:** `test/realpath/harnessCapture.test.ts:284`
**Issue:** `priceAtAction: 0` became `priceAtAction: null` to satisfy `string | null`. `trades.price_at_action` is a `TEXT` column (`src/utils/dbSchema.ts:49`). SQLite's affinity stored the old number `0` as the text `'0'`, and now the row stores `NULL`. The case's assertions do not read the column, so the test still passes. Still, D-12 says that when the intent is unclear the fix keeps runtime behavior exactly, and `'0'` would have done that.

**Fix:** Use `priceAtAction: '0'`, which is type-correct and stores the same value as before.

---

_Reviewed: 2026-12-15T03:36:51Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
