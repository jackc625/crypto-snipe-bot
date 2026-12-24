---
phase: 28-lint-zero-real-path-test-quality
reviewed: 2026-12-22T22:54:58Z
depth: deep
files_reviewed: 222
files_reviewed_list:
  - src/anti-rug/detector.ts
  - src/anti-rug/escape.ts
  - src/anti-rug/eventState.ts
  - src/anti-rug/events.ts
  - src/anti-rug/httpPoll.ts
  - src/anti-rug/lifecycle.ts
  - src/anti-rug/lpBaseline.ts
  - src/anti-rug/registry.ts
  - src/anti-rug/rugEvents.ts
  - src/anti-rug/signals/confirmGate.ts
  - src/anti-rug/signals/evaluate.ts
  - src/anti-rug/signals/rules.ts
  - src/api/emergencyJob.ts
  - src/api/helpers/positions.ts
  - src/api/init.ts
  - src/api/middleware/auth.ts
  - src/api/routes/antiRug.ts
  - src/api/routes/chains.ts
  - src/api/routes/controls.ts
  - src/api/routes/trades.ts
  - src/api/server.ts
  - src/api/ws/handler.ts
  - src/app/boot.ts
  - src/app/main.ts
  - src/app/nodeFloor.ts
  - src/app/orchestrator.ts
  - src/app/periodicChecks.ts
  - src/app/resumeAntiRug.ts
  - src/app/resumeExit.ts
  - src/app/shutdown.ts
  - src/chain/positionDex.ts
  - src/chain/registry.ts
  - src/config/crossKeyRules.ts
  - src/config/envNumber.ts
  - src/config/envParse.ts
  - src/config/envRules.ts
  - src/config/errors.ts
  - src/config/schema/base.ts
  - src/config/schema/fields.ts
  - src/detection/alphaDrop.ts
  - src/detection/dexAlert.ts
  - src/detection/dexListener.ts
  - src/detection/httpPolling.ts
  - src/detection/telegramListener.ts
  - src/execution/armPosition.ts
  - src/execution/buyFinality.ts
  - src/execution/buyState.ts
  - src/execution/closedRecords.ts
  - src/execution/deliberateBuy.steps.publicleg.ts
  - src/execution/deliberateBuy.steps.ts
  - src/execution/deliberateBuy.ts
  - src/execution/deliberateConfirm.ts
  - src/execution/deliberateExecute.ts
  - src/execution/deliberateGuards.ts
  - src/execution/deliberateRecord.ts
  - src/execution/intentArm.ts
  - src/execution/intentCommon.ts
  - src/execution/intents.ts
  - src/execution/snipeV2.steps.ts
  - src/execution/snipeV2.ts
  - src/execution/snipeV3.steps.ts
  - src/execution/snipeV3.ts
  - src/execution/submitBuy.ts
  - src/exit/attemptRecord.steps.ts
  - src/exit/attemptRecord.ts
  - src/exit/attempts.steps.ts
  - src/exit/attempts.ts
  - src/exit/fullSell.steps.fallback.ts
  - src/exit/fullSell.steps.private.ts
  - src/exit/fullSell.steps.record.ts
  - src/exit/fullSell.steps.ts
  - src/exit/fullSell.ts
  - src/exit/monitor.ts
  - src/exit/nonClosing.ts
  - src/exit/partialSell.steps.record.ts
  - src/exit/partialSell.steps.sell.ts
  - src/exit/partialSell.steps.ts
  - src/exit/partialSell.ts
  - src/exit/pollStrategy.steps.ts
  - src/exit/pollStrategy.ts
  - src/exit/positionMemory.ts
  - src/exit/pricing.ts
  - src/exit/publicFallbackV2.steps.ts
  - src/exit/publicFallbackV2.ts
  - src/exit/publicFallbackV3.steps.ts
  - src/exit/publicFallbackV3.ts
  - src/exit/reorg.ts
  - src/exit/sellFloor.ts
  - src/exit/sellTx.ts
  - src/exit/strategyMath.ts
  - src/exit/worker.ts
  - src/infra/abis.ts
  - src/infra/amounts.ts
  - src/infra/boundedRequest.ts
  - src/infra/concurrency/exitManager.ts
  - src/infra/concurrency/nonceAuthority.ts
  - src/infra/concurrency/nonceLockQueue.ts
  - src/infra/contractRead.ts
  - src/infra/db/connection.ts
  - src/infra/db/dbPath.ts
  - src/infra/db/dbSchema.ts
  - src/infra/db/dbUpgrade.ts
  - src/infra/db/exitAttempts.ts
  - src/infra/db/legacyDataUpgrade.ts
  - src/infra/guardReads.ts
  - src/infra/logRange.ts
  - src/infra/logger.ts
  - src/infra/notifier.ts
  - src/infra/providers/wsBackfill.ts
  - src/infra/providers/wsHealth.ts
  - src/infra/providers/wsOwner.ts
  - src/infra/redact.ts
  - src/infra/repoRoot.ts
  - src/infra/timers.ts
  - src/infra/twoStageShutdown.ts
  - src/infra/withTimeout.ts
  - src/ops/preflight/checks/antiRugGate.ts
  - src/ops/preflight/checks/crossEnv.ts
  - src/ops/preflight/checks/rpc.ts
  - src/ops/preflight/checks/staleData.ts
  - src/ops/preflight/runner.ts
  - src/risk/affordability.ts
  - src/safety/honeypot/checkerContract.ts
  - src/safety/honeypot/index.ts
  - src/safety/honeypot/proxyProof.ts
  - src/safety/honeypot/sanitize.ts
  - src/safety/honeypot/simulator.ts
  - src/safety/liquidity.ts
  - src/safety/providers/goplus.ts
  - src/safety/providers/lockShare.ts
  - src/safety/providers/mudra.ts
  - src/safety/providers/unicrypt.ts
  - src/safety/tokenSafety.ts
  - src/submission/mev/bids.ts
  - src/submission/mev/bloxroute.steps.ts
  - src/submission/mev/bloxroute.ts
  - src/submission/mev/bloxrouteCancel.ts
  - src/submission/mev/flashbots.steps.ts
  - src/submission/mev/flashbotsBundle.ts
  - src/submission/mev/gasMath.ts
  - src/submission/mev/inclusion.ts
  - src/submission/mev/passthrough.steps.ts
  - src/submission/mev/passthrough.ts
  - src/submission/mev/reconcileConfig.ts
  - src/submission/mev/reconciliation.steps.attempt.ts
  - src/submission/mev/reconciliation.ts
  - src/submission/minOut.ts
  - src/submission/privateApproval.ts
  - src/submission/receiptDecoder.ts
  - src/submission/settleTakeover.ts
  - src/submission/txManager.ts
  - src/submission/txSettle.steps.replace.ts
  - src/submission/txSettle.steps.ts
  - dashboard/src/components/ErrorBoundary.tsx
  - dashboard/src/components/ExposureDonut.tsx
  - dashboard/src/components/FilterChips.tsx
  - dashboard/src/components/Layout.tsx
  - dashboard/src/components/LoginForm.tsx
  - dashboard/src/components/PauseBanner.tsx
  - dashboard/src/components/PositionTable.tsx
  - dashboard/src/components/TimeRangeSelector.tsx
  - dashboard/src/components/TradeTable.tsx
  - dashboard/src/components/anti-rug/AntiRugExitDetailModal.tsx
  - dashboard/src/components/anti-rug/AntiRugStateBadge.tsx
  - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx
  - dashboard/src/components/anti-rug/CircuitBreakerResetModal.tsx
  - dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx
  - dashboard/src/hooks/useApi.ts
  - dashboard/src/hooks/useWebSocket.ts
  - dashboard/src/lib/antiRugSurfaces.ts
  - dashboard/src/lib/emergencyJob.ts
  - dashboard/src/lib/positionRows.ts
  - dashboard/src/lib/restHydration.ts
  - dashboard/src/lib/withoutKey.ts
  - dashboard/src/main.tsx
  - dashboard/src/pages/ChainControls.tsx
  - dashboard/src/pages/Login.tsx
  - dashboard/src/pages/Overview.tsx
  - dashboard/src/pages/TradeHistory.tsx
  - dashboard/src/utils/formatters.ts
  - dashboard/tsconfig.json
  - .github/workflows/test.yml
  - eslint.config.mjs
  - vitest.config.ts
  - lefthook.yml
  - package.json
  - tsconfig.json
  - scripts/check-coverage-floors.ts
  - scripts/check-type-coverage.ts
  - scripts/coverage-floors.json
  - scripts/type-coverage-floors.json
  - scripts/lint-report.ts
  - scripts/check-empty-files.sh
  - scripts/check-realpath-mocks.ts
  - scripts/check-recordings-compared.ts
  - scripts/check-commit-taxonomy.ts
  - scripts/check-sizes.ts
  - scripts/check-vi-mock-paths.ts
  - scripts/lib/must.ts
  - scripts/lib/requireNodeFloor.ts
  - scripts/backup-state.ts
  - scripts/db-init.ts
  - scripts/db-upgrade.ts
  - scripts/deliberate-buy.ts
  - scripts/pause.ts
  - scripts/preflight.ts
  - scripts/resume.ts
  - scripts/recover-sell-ladys.ts
  - scripts/verify-prod-untouched.ts
  - scripts/run-fork-suite.ts
  - scripts/signing-census-exceptions.json
  - test/realpath/modules/exit/exitInclusionLadder.test.ts
  - test/realpath/modules/exit/antiRugBounded.test.ts
  - test/realpath/modules/exit/attemptBudget.test.ts
  - test/realpath/modules/exit/antiRugReason.test.ts
  - test/realpath/contractResult.test.ts
  - test/realpath/properties/claims.property.test.ts
  - test/unit/properties/nonceLock.property.test.ts
  - test/unit/properties/minOut.property.test.ts
  - test/unit/properties/feeCeiling.property.test.ts
  - test/unit/properties/priceMultiple.property.test.ts
  - test/unit/properties/seed.ts
findings:
  critical: 1
  warning: 2
  info: 4
  total: 7
status: issues_found
---

# Phase 28: Code Review Report

**Reviewed:** 2026-12-22T22:54:58Z
**Depth:** deep
**Range:** 5d46fb62..a472fbef
**Status:** issues_found

## Summary

All 153 changed `src/` files were read hunk by hunk. Outside commit 2edc37ed I found no change in what the bot does on a money path: no guard loosened, no `||`/`??` swap that matters, no signing call moved out of its lock scope. The 26 D-12 removals hold: `src/chain/registry.ts:308` is the only place a ChainConfig is built, every template sets `blockTimeMs`, and the one path that can carry an undefined value (`txSettle.ts:104`) kept its fallback.

The raw-answer check itself works as ruled, but it exposes one wrong type in the ABI text. The bot reads PancakeSwap V3's `slot0()` with a field that is too narrow. Before the check that did not matter. Now the whole read is refused, and that read is the anti-rug baseline (CR-01).

CI will also fail on the first push: the unit suite needs packages that the job installs later (WR-01).

## Critical Issues

### CR-01: On PancakeSwap V3 the anti-rug baseline read is now always refused, so a position there is never armed

**File:** `src/infra/abis.ts:67`, reached from `src/anti-rug/lpBaseline.ts:147`; refused at `src/infra/contractRead.ts:112`
**Introduced by this phase** (2edc37ed; the wrong type was there before, but harmless).

- `V3_POOL_ABI` declares `slot0()` with `uint8 feeProtocol`. That is right for Uniswap V3. PancakeSwap V3 pools declare `uint32 feeProtocol` and set it to large values when the pool is created (209718400 on the 0.25% and 1% tiers).
- `pancakeswap-v3` is a configured BSC DEX (`src/chain/templates.ts:101`), and the listener starts for every configured DEX.

**Before (5d46fb62):** `Promise.all([pool.liquidity(), pool.slot0()])`. ethers cut `feeProtocol` to its low byte without an error. The bot uses only `slot0[1]` (the tick), so the baseline was correct.

**After:** `readContract(... fn: 'slot0')` compares the raw answer with the re-encoded one, finds the `feeProtocol` word different, and throws `ContractResultError`. Checked offline on a hand-built answer with `feeProtocol` 209718400: plain ethers returns the right tick, and the re-encoding does not equal the raw bytes.

**Effect:** `readLpBaseline` always throws for these pools.
- After a buy, both baseline attempts fail and `registerAntiRugPosition` is skipped. The position has no anti-rug protection. The exit monitor still runs and the `[ANTI-RUG NOT ARMED]` alert is sent, so it is not silent.
- At a restart, `rebaselineAtRestart` retries every block (3 s) and never succeeds.
- No test can see this: the harness answers `feeProtocol` 0 for every V3 pool (`test/realpath/harness/world.ts:1124`).

**How sure this is:**
- The refusal is proven. The PancakeSwap field type and values are from my knowledge of the deployed contracts; nothing in the repository states them, and I made no network call.
- It may not be reachable today. As I know it, the configured router `0x1b81D678...` is PancakeSwap's older-style router, whose `exactInputSingle` takes a `deadline` field. The bot and the honeypot checker both call the version without it, so a buy there would be refused before signing. That is also not confirmable from the repository (see Question 1). If it is right, no such position can be opened now, and this becomes live as soon as the router is corrected.

I graded it critical because the code treats this DEX as live, and the only thing that may prevent the harm is a separate, unconfirmed fault.

**Fix:** declare the field as `uint32 feeProtocol` in `V3_POOL_ABI`. Uniswap's `uint8` values also fit, and the selector and request do not change. Do it before the operator's fork run (28-56), because it changes code.

## Warnings

### WR-01: CI runs the dashboard render tests before the dashboard's packages are installed, so the job fails at its first test step

**File:** `.github/workflows/test.yml:50` (unit step) and `:182` (`npm ci --prefix dashboard`)
**Introduced by this phase** (the render tests came with 28-32; the step order is unchanged).

- `test/unit/dashboard/pauseBanner.test.ts` renders `PauseBanner.tsx`, which imports `lucide-react` (line 39). `anti-rug/interactiveComponents.test.ts` renders `CircuitBreakerBanner.tsx`, which imports it too (line 23).
- `lucide-react` is only in `dashboard/node_modules`. It is not in the root `node_modules` or the root lockfile.

**Before:** these tests read the components' source as text, so the order did not matter.
**After:** on a fresh runner the import cannot be resolved, `npm run test:unit` fails, and none of the later gates run. It passes locally because `dashboard/node_modules` exists there. CI has not run on this branch yet (28-54-SUMMARY says so).

**Fix:** move the "Install dashboard dependencies" step above the unit test step.

### WR-02: The stand-in cast rule silently skips any test file that is not in the root tsconfig

**File:** `scripts/check-realpath-mocks.ts:1091`; the exclusions are in `tsconfig.json`
**Introduced by this phase.**

- `checkStandInCasts` builds its program from the root `tsconfig.json` and does `if (!sf) continue;` for a file that program does not hold. Phase 28 excluded four test files from it (`pauseBanner`, `antiRugPushTypes`, `displayComponents`, `interactiveComponents`).
- A hand-built object cast to a bot type in one of those files passes the gate. So would one in any test file added to `exclude` later.
- 28-32-SUMMARY discloses the four files. I searched them: none has such a cast today, so nothing is hidden now. The gate's output does not say that files were skipped.

**Fix:** fail when a TypeScript file under `test/` is in neither the root program nor `test/unit/dashboard/tsconfig.json`, and run the cast check on that second program too.

## Info

- **IN-01** `src/infra/contractRead.ts:353` (introduced, 2edc37ed): `parseRevert` reports only `ContractResultError`. A cut-short honeypot-checker result makes ethers throw `BUFFER_OVERRUN`, so it gets no `contract-read.bad-result` log or alert, unlike other undecodable answers. The probe still fails and the buy is still refused. Fix: report that error there as well.
- **IN-02** `src/api/helpers/positions.ts:84` (introduced): `numberList` now shows an empty list when a stored list holds anything but numbers; before, the raw list was shown. Dashboard display only, and the bot writes only numbers there.
- **IN-03** (introduced): new helpers were inserted between a function and its doc comment, so the comment now describes the wrong function: `positions.ts:78`, `api/routes/antiRug.ts:56`, `detection/httpPolling.ts:36`, `safety/honeypot/proxyProof.ts:119`, `safety/honeypot/sanitize.ts:51`, `submission/mev/flashbots.steps.ts:151`. In `goplus.ts:58` an interface separates them.
- **IN-04** `eslint.config.mjs:6-7` (stale since 28-43): the header still says lint does not block the build until Phase 31. It blocks now.

## Questions

1. **PancakeSwap V3 router (existed at 5d46fb62).** Is `0x1b81D678ffb9C0263b24A97847620C99d213eB14` (`src/chain/templates.ts:103`) a router whose `exactInputSingle` has no `deadline` field, as `V3_SWAP_ROUTER_ABI` and `HoneypotChecker.sol` assume? I believe it is not, which would mean no PancakeSwap V3 buy can succeed. I found no register entry for it. Its contract page on BscScan answers this.

## Sampled tests

**Prune list (D-09).** I read the covering test for 40 rows (line numbers in 28-PRUNE-LIST.md) and compared result and condition:
- Sell and exit: 22-26, 32-38, 41-45, 53, 54, 56, 75.
- Buy and nonce: 57, 58, 62-65.
- Submission: 94, 96, 97, 112.
- Anti-rug: 121, 122, 129-134, 136.

All match: the covering test asserts the same outcome under the same condition, on signed transactions, database rows, alerts or logs. For rows 54 and 56 I read the call to the shared assertion helper, not the helper's body. No risk-management row was sampled.

**Rewritten money-path tests (NAC-1).**
- Read in full: `exitInclusionLadder`, `antiRugBounded`, `attemptBudget`, `antiRugReason`, `contractResult`.
- Read in large part: `exitEngineSell`, `watchdog`, `detectorEvaluator`.
- Selected cases: `buyNonceLock`, `deliberateBuyAffordability`, `inclusionReconciliation`, `txManager`, `exitTrigger`.
- Assertion lines only: `sellFloor`, `multiSignalEnd2End`.

I found no weakened or empty assertion.

**Property tests.** The claims, nonce lock, minimum output, fee ceiling and price multiple files were read. They pass async functions to `fc.property`, so I confirmed offline that fast-check 5.0.1 does catch a late async failure.

**knownBug and fixedBug.** The markers of AUD-EXIT-054, AUD-EXIT-056, AUD-BUY-073, AUD-ANTIRUG-047 and AUD-TX-077 state the correct behavior as `correct`. No existing marker was removed or changed in the triage, characterization, scenario and ordering folders.

**Assertion counts.** I compared counts for every modified test file and searched the four real-path folders above for removed assertions. 28 files have fewer. In the real-path tree only AUD-BUY-003 does, and what it lost is an unused helper. For the other 27 I looked into a few; `api/trades` (41 to 25) and `pauseCli` (50 to 34) are recorded as rewrites, but I did not confirm each lost assertion.

## Not reviewed

- Most of the 740 changed test files, including the fork suite, the test rails and most harness changes.
- `scripts/check-signing-census.ts`: about the first two thirds of its diff was read, plus the changed exclusion order, which is sound. In `check-realpath-mocks.ts` I did not read the config-parsing code or the self-test cases.
- `scripts/coverage-unreachable.json`: all 389 entries are marked approved, which fits the ruling (396, less the seven that tests now cover). I did not check the reasons against the code.
- Diffs of the remaining scripts: `audit-honeypot-checker`, `capture-*`, `check-action-pins`, `check-empty-files-selftest`, `check-knownbug-flips`, `check-mythril-report`, `check-real-db-migration`, `forensic-db`, `fork-*`, `import-smoke`, `revert-proof`, `telegram-login`, `update-recordings`. The deleted scripts were not checked for leftover references.
- `envParsers.property.test.ts`, and the lockfile.
- Whether any code is unnecessary (the reviewer role's "necessity" check) was not assessed; D-11 keeps the guards by ruling.
- No test suite, gate or lint was run. Findings rest on reading the code plus two small offline checks (the `slot0` decoding and the fast-check behavior).

---

_Reviewed: 2026-12-22T22:54:58Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
