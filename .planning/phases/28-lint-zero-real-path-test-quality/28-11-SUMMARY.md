---
phase: 28-lint-zero-real-path-test-quality
plan: 11
subsystem: lint for the rest of src/ (anti-rug, safety, infra, detection, app, api, ops, config, chain, risk)
tags: [eslint, typescript-eslint, lint, QUAL-01]
status: complete

requires:
  - phase: 28-10
    provides: submission, exit and execution lint-clean; the unknown-taking helper pattern
provides:
  - all of src/ at zero ESLint problems apart from no-unnecessary-condition (28-42)
affects: [28-12, 28-13, 28-42]

actuals:
  tokens: 38800
  tasks: 3
  commits: 10
plan_head_before: 201de6a3b218d4170948e38bacbf690358798596
plan_head_after: b0c7ff9cdcd24583992551cfb15b4d5a63233bab

tech-stack:
  added: []
  patterns:
    - "A value that can be anything at run time goes through a small helper that takes unknown and does what the old code did (textOf, reasonText, queryText, addressArg, chainIdQuantity, packageName, httpStatusOf)"
    - "A `!` on a value that is always there becomes an explicit throw inside the existing try, so it takes the same failed path as the old TypeError"

key-files:
  created: []
  modified:
    - eslint.config.mjs
    - src/safety/honeypot/sanitize.ts
    - src/safety/honeypot/proxyProof.ts
    - src/detection/dexListener.ts
    - src/detection/httpPolling.ts
    - src/app/main.ts
    - src/app/shutdown.ts
    - src/app/boot.ts
    - src/api/helpers/positions.ts
    - src/ops/preflight/checks/rpc.ts

key-decisions:
  - "28-11: no exception for sanitize.ts. no-control-regex is not on in this config (print-config shows it undefined), so the control-character regex stays as it is and lints clean"
  - "28-11: the plan's one guard exception is used for errorMiddleware. no-unused-vars ignores `_next` in src/api/middleware/errorHandler.ts only, because Express treats a handler as error-handling only when it has four parameters"
  - "28-11: startDexListener(ctx, dex) and handleUpgrade(wss) drop parameters they never read. The 66 test call sites and AUD-API-023 drop the argument"

duration: 22min
completed: 2026-12-22
---

# Phase 28 Plan 11: Lint for the rest of src/ Summary

**ESLint now reports no problem in any part of src/ except no-unnecessary-condition (checked with that rule off).**
- Values that can be anything at run time go through small helpers that take `unknown` and do what the old code did.
- `!` on values that are always there became explicit throws inside the existing try.
- One named config exception keeps the API's error handler at four parameters.

## Performance

- Duration: about 22 min (2026-12-22T01:36:54Z to 01:59:05Z)
- Tasks: 3 of 3; 10 commits
- Files: 115 (66 of them are test call sites of startDexListener)

## Accomplishments

- **anti-rug (c17ce604):**
  - Void arrows are braced, and the confirm gate's returns of void calls are split into a call and a return.
  - `retryRugEvent` takes the retry state that its one caller has already narrowed (was `ev.retry!`).
- **safety (ede2f03f):**
  - sanitize.ts keeps its `String()` through `textOf(unknown)`, and the regex is unchanged.
  - proxyProof's `popWord` throws on an empty stack (every caller checks the depth first).
  - Relay answers (GoPlus, Mudra, Unicrypt) and lock maps are typed.
  - The simulator stub takes no arguments.
- **infra (65e2e891):**
  - The nonce-lock and exit-manager edits are braces and a typed Map only.
  - wsBackfill and wsHealth throw inside their existing try where they called through `!`.
  - The notifier reads the HTTP status through `httpStatusOf`.
  - logger, timers and withTimeout now have types that match their values.
- **detection (1a0cde54):**
  - Decoded factory addresses go through `addressArg`, which uses `String()` as httpPolling already did.
  - `eventTopic` throws by name where the code used `getEvent(name)!`.
  - startDexListener drops its unused registry. boot.ts and 66 test call sites drop the argument.
  - boot.ts reports a queued failure through `restartFailed`, the same warning and line, instead of rethrowing.
- **app (50da0cf5):**
  - observeStart handles a synchronous throw one microtask later through the same handler, as the rejection was handled before.
  - main.ts has its own `packageName`, because SAFE-04 lets the entry import nothing stateful.
  - The preflight registry is typed.
  - Shutdown wraps a non-Error in an Error of its text. The one reader logs `String(e)` either way.
- **api (53ea953f):**
  - Route handlers are braced, and catch callbacks take `unknown`.
  - positions reads its stored lists through `numberList`.
  - The limit query text goes through `queryText`.
  - handleUpgrade drops its unused sessions.
  - The errorMiddleware exception lives in eslint.config.mjs.
- **ops (60b1f278):** `chainIdQuantity`; `Number()` dropped before a subtraction; Promise.race infers void.
- **config (bf8780d6):** A missing schema field or env rule now throws by name.
- **chain (8138d22d)** and **risk (b0c7ff9c):** a braced arrow; an unused constant and a no-op assertion removed.

## Money-path guards and removed conversions (execution rules section 5)

- **Explicit throws where the code had a `!`, each on the existing failed path:**
  - proxyProof `popWord`
  - liquidity's Mint fragment
  - `eventTopic` (dexListener x2, httpPolling x2)
  - wsBackfill's backfill (x2) and wsHealth's `readHead`. These throws are inside the existing try, so they take the old TypeError's path.
  - envNumber's schema field, and envRules' rule and mode.
- **`Number()` removed:**
  - exitAttempts: COUNT and id. better-sqlite3 returns numbers. `safeIntegers` is never switched on: `src/infra/db/connection.ts:70` only passes it through, and nothing calls it.
  - antiRugGate, staleData, rpc: a subtraction applies the same ToNumber. A bigint never arrives there.
- **No fallback removed.** No missing amount, price, fee, nonce or decimals value gets a default.
- **Signing:** `npm run check:census` gives 17 sites (15 locked, 2 unlocked), floor 17, 0 problems. Every signing call stays in its withNonceLock scope.

## Deviations from Plan

1. **[Plan-text conflict] No no-control-regex exception for sanitize.ts.**
   - `--print-config` shows that no-control-regex is not on: strictTypeChecked does not include eslint:recommended.
   - The regex is untouched and lints clean, so an exception would turn off a rule that is already off. That is against AC-2's "differs only by needed exceptions" and section 5's "only where that cannot work".
   - The guard's `String()` stays through `textOf`.
2. **[Rule 2 - guard] Config exception for errorMiddleware (eslint.config.mjs). This is a lint config change; reported to the orchestrator.**
   - Dropping `_next` would make Express treat the handler as plain middleware, and API errors would go to the default handler.
   - The block sets `argsIgnorePattern: '^_next$'` for that one file. Every other unused name there is still reported.
   - This is the plan's one guard exception.
3. **[Rule 3 - blocking] Test call sites edited.**
   - startDexListener: 66 sites in 49 realpath files drop `sc.registry` or `registry`.
   - AUD-API-023 drops the `new Map()` argument to handleUpgrade.
   - Typecheck covers these. The files were not run one by one; the W1 gate runs them. The ones in the task lists ran and passed.
4. **[Rule 1 - caught by own test] main.ts import.**
   - Importing `packageName` from repoRoot broke `mainEntry.test.ts` (4), which allows the entry SAFE-04 imports only.
   - main.ts now has a local copy, and mainEntry was re-run once after that change.
5. **[Display only, for the operator] positions `numberList`.**
   - A stored tier or volatility list that is JSON but not a list of numbers now shows `[]` through the existing catch. Before, it was passed to the dashboard as stored.
   - The bot writes these columns only from number arrays (`NOT NULL DEFAULT '[]'`), so only a hand-corrupted row is affected. Trading is not affected.
6. **[Process]**
   - The tracer gate's second run was skipped under CLAUDE.md, as in 28-10.
   - The two Task 1 unit files ran twice: the first run's summary line was cut off in the output.

## Findings registered

None. There was no S0 or S1 finding, no rail change and no trading-behavior change.

## Checks run

- **Typecheck** (`npm run typecheck`): clean after each task. The `--noUncheckedIndexedAccess` run shows 115 src index errors. 29 are in files this plan changed, and 0 are on lines it wrote. All belong to 28-12.
- **ESLint with the cond rule off:**
  - Per folder: clean.
  - All of `src` plus eslint.config.mjs: clean.
- **Task 1 tests:**
  - Realpath list plus AUD-ANTIRUG: 82 tests passed.
  - Unit: honeypotTaxThreshold and bytecodeScan (19 passed), honeypotDispatch and lockShare (16 passed).
  - Integration: honeypotDispatch and v3LiquidityWait (3 passed).
- **Task 2 tests:**
  - Realpath: nonceLock, wsOwner, ordering/boot, shutdownTimers and factoryRescan (51 passed).
  - Unit: mainArgs and mainEntry (8 passed after the fix).
  - Integration: mainStartup (3 passed).
- **Task 3 tests:**
  - Realpath: controlRoutes, AUD-API and preflightKeys (26 files, 63 passed).
  - Unit: emergencyJob, positionsHelper, envNumber and preflight antiRugLiveGate, rpcHealth, staleData, crossEnvRules and exitAffordability (102 passed).
- **Census:** `npm run check:census`: 17 sites, floor 17, 0 problems.
- **Recordings:** `git diff --stat a745c2bf..HEAD -- test/realpath/recordings` prints nothing.
- **Lint total:** `npm run lint` reports 6154 errors in 1040 files. The run is sound.

## Known Stubs

None.

## Next Phase Readiness

- 28-12 owns the 29 index-access errors that were already in the files this plan touched.
- 28-42 owns no-unnecessary-condition.

## Self-Check: PASSED

- Commits found: c17ce604, ede2f03f, 65e2e891, 1a0cde54, 50da0cf5, 53ea953f, 60b1f278, bf8780d6, 8138d22d, b0c7ff9c.
- Files present: this SUMMARY; eslint.config.mjs (28-11 block); src/safety/honeypot/sanitize.ts (regex unchanged).
