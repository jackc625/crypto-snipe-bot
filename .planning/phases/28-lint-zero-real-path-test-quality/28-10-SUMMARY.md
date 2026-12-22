---
phase: 28-lint-zero-real-path-test-quality
plan: 10
subsystem: money-path lint (submission, exit, execution)
tags: [eslint, typescript-eslint, lint, money-path, QUAL-01]
status: complete

requires:
  - phase: 28-09
    provides: number exception for templates, promise sites, no inline config in src/
provides:
  - src/submission, src/exit and src/execution at zero ESLint problems apart from no-unnecessary-condition (28-42)
affects: [28-12, 28-13, 28-42]

actuals:
  tokens: 15600
  tasks: 3
  commits: 3
plan_head_before: d8684e74ea89e746fe0faf6d12fc22d19197e976
plan_head_after: ba9f043b2481644f4797b08861da723bd65de64a

tech-stack:
  added: []
  patterns:
    - "A decoded or JSON value is read through a small helper that takes unknown and keeps the old throw (argText, argLower, textOr, amountOutOf)"
    - "A non-constant contract write goes through getFunction(name).send(...), which is what the direct call runs"

key-files:
  created: []
  modified:
    - src/submission/receiptDecoder.ts
    - src/submission/mev/bloxroute.steps.ts
    - src/submission/mev/passthrough.steps.ts
    - src/exit/pricing.ts
    - src/exit/sellFloor.ts
    - src/execution/submitBuy.ts
    - eslint.config.mjs

key-decisions:
  - "28-10: no-unsafe-assignment is off for src/exit/strategyMath.ts only (VolatilityTracker.fromJSON keeps stored samples as stored; a per-element check would change which rows restore)"
  - "28-10: approve writes go through getFunction('approve').send(...); the census still counts 17 sites"
  - "28-10: index-access errors already in the changed files stay with 28-12 Task 2, which owns every src/ index error; only the lines this plan had to change were made index-clean"

duration: 18min
completed: 2026-12-22
---

# Phase 28 Plan 10: Money-path lint (submission, exit, execution) Summary

**The three money-path folders now lint clean apart from no-unnecessary-condition. Typed relay replies, decoded log arguments and getAmountsOut answers go through unknown-taking helpers that keep the old throws, and the recordings are unchanged.**

## Performance

- Duration: about 18 min (2026-12-22T01:16:44Z to 01:34:58Z)
- Tasks: 3 of 3
- Files modified: 45 (15 submission, 17 exit, 13 execution) plus eslint.config.mjs

## Accomplishments

- **submission (Task 1, b1ea8887):**
  - The bloXroute relay replies are typed as `RelayReply`.
  - The WETH log arguments go through `argText`/`argLower`. A missing argument still throws inside the existing try, so that log is still skipped.
  - The approval goes through `.send`.
  - Unknown-to-text comparisons go through `textOr`, which gives the same text as `String(x ?? fallback)`.
  - Void arrows are braced only where the caller's type is void, and no-op casts and conversions of ethers-typed values are removed.
- **exit (Task 2, 523d1e1f):**
  - `amountOutOf` replaces `BigInt(amounts[1])` in pricing (2 sites) and sellFloor.
  - The fallback approvals go through `.send`.
  - The `!` assertions are replaced by a captured value (partialSell), a checked `shift()` (worker) and an else-return (reorg).
  - `return void f()` is now split into a call and a `return`.
- **execution (Task 3, ba9f043b):**
  - Void arrows are braced, and optional template texts go through `String()`.
  - `capBuyGasLimit`'s return type now says `gasLimit: bigint`, which is always true.
  - Unused metadata names are dropped from the destructuring only. All three reads stay, so the requests are the same.

## Money-path guards (execution rules section 5)

- `src/exit/pricing.ts` `amountOutOf`, used in `queryPrice`, `probePricePerToken` and `sellFloor.ts` (getAmountsOut quote): a short answer throws a TypeError, as `BigInt(undefined)` did before. The callers' existing catch returns null, so the outcome is the same; only the debug/warn error text differs. No new guard; it is the old throw made explicit.
- No fallback for an always-set value was removed. No missing amount, price, fee, nonce or decimals value gets a default.

## Deviations from Plan

**1. [Rule 3 - Blocking] Config exception for strategyMath.ts (AC-2 block in eslint.config.mjs)**
- **Issue:** `VolatilityTracker.fromJSON` assigns `JSON.parse` output (any[]) to `number[]`. Making it honest needs either a cast, which NAC-3 forbids, or a per-element check, which would change which stored rows restore (NAC-5).
- **Fix:** `@typescript-eslint/no-unsafe-assignment` is off for that one file, in its own block. The block's comment names the rule, the file and the `Array.isArray` guard. **This changes the lint config; reported to the orchestrator.**
- **Observation (not a finding):** a non-number stored sample would make the multiplier NaN. The bot writes only finite numbers there (`pollStrategy.ts:195` keeps only a finite quote), so only a hand-corrupted row could reach it.
- **Commit:** 523d1e1f

**2. [Scope] Pre-existing index-access errors left to 28-12**
- **Issue:** the execution rules ask for changed `src/` files to be written index-clean. 28-12 Task 2, however, owns every `src/` index-access error, with a defined outcome for each site (floor quotes, bundle elements, the nonce queue head). That plan text is more specific, so it wins.
- **What this plan did:** made index-clean only the lines it had to change (pricing x2, sellFloor). The `--noUncheckedIndexedAccess` run shows 3 fewer errors in the three folders and no new ones. Left for 28-12 in files this plan touched:
  - snipeV2.steps:225
  - intentCommon:82/163
  - deliberateConfirm:278
  - attempts:113
  - worker:187
  - bloxroute.ts:216-248
  - bloxroute.steps:330
  - flashbots.steps:234-364
  - txSettle.steps:120

**3. [Process] Tracer gate not re-run**
- Task 1's verify passed once before its commit. The tracer gate's second run of the same verify was skipped under CLAUDE.md (no repeated runs).

## Findings registered

None. No S0/S1, no rail change, no trading-behavior change.

## Checks run (once each)

- Typecheck (`npm run typecheck`): clean after each task.
- ESLint with the cond rule off, per folder: src/submission, src/exit, src/execution and eslint.config.mjs are all clean.
- Realpath tests:
  - Task 1 list plus AUD-TX: 58 files, 270 tests passed.
  - Task 2 list plus AUD-EXIT: 55 files, 207 tests passed.
  - Task 3 list plus AUD-BUY: 56 files, 202 tests passed.
- Unit tests:
  - receiptDecoder, inclusionReconciliationConfig, broadcastQuotes and monitorArm passed.
  - inclusionReconciliation.test.ts failed 1 case (D-RECORD-REAL-HASH). That file is on W1-ALLOWED-FAILURES.txt, and it fails because its ethers StubContract has no getFunction (the known reason).
- `npm run check:census`: 17 signing sites (locked 15, unlocked 2), floor 17, 0 problems, after each task.
- `git diff --stat a745c2bf..HEAD -- test/realpath/recordings`: empty.
- `npm run lint` total: 6328 errors across 1040 files. The run is sound (report-only).

## Known Stubs

None.

## Next Phase Readiness

- 28-12 still owns the index-access errors listed under deviation 2.
- 28-42 still owns no-unnecessary-condition in these folders.

## Self-Check: PASSED

- Commits found in history: b1ea8887, 523d1e1f, ba9f043b.
- Files present: the SUMMARY, src/exit/pricing.ts (`amountOutOf`), and eslint.config.mjs (28-10 block).
